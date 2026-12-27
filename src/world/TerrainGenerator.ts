import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import alea from 'alea';
import { dominantSurface, type SurfaceType, type SurfaceWeights } from '@/world/Surface';
import { RiverConfig } from '@/world/RiverPlacement';
import { LakeConfig, LAKE_CARVE_REACH, lakesInCell, type LakeSpot } from '@/world/LakePlacement';
import { TunnelConfig, coverAt, floorAt, tunnelsInCell, type TunnelSpot } from '@/world/TunnelPlacement';
import { HouseConfig, placeHousesInCell, type HouseGround, type HouseSpot } from '@/world/HousePlacement';
import { KERB_HEIGHT, townPavements, townStreets, streetDistance, type Pavement, type Street } from '@/world/TownLayout';
import { ColonyConfig, placeColonyInCell, type ColonyGround, type ColonySite } from '@/world/ColonyPlacement';

const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Everything the terrain knows about one point, from a single evaluation. */
export interface TerrainSample {
    height: number;
    /** 0..1 — how much this point is on a dirt trail. */
    trail: number;
    /** 0..1 — how close to the bottom of a river valley. */
    valley: number;
    /** 0..1 — how mountainous this region is. */
    mountain: number;
    /** 0..1 paved road coverage; road distance and centre-line phase feed terrain shading. */
    road: number;
    roadDistance: number;
    roadPhaseSin: number;
    roadPhaseCos: number;
    roadTangentX: number;
    roadTangentZ: number;
    /**
     * Half-width (m) of the paved road painted here (0: none): ~3.5 a town street, 4.2 a two-lane
     * road, 9 a highway. The shader picks the lane markings from it.
     */
    roadWidth: number;
    /** Which side of the painted road's centre line this is (±1): the chunks store a signed distance, so the centre line survives interpolation. */
    roadSide: number;
    /**
     * World Y of a tunnel floor under this point, or NaN. Set inside a bored tunnel (and a little
     * beyond its walls): there `height` is still the mountain on top, while physics and anything
     * inside the tunnel use this floor instead.
     */
    tunnelFloor: number;
    /** 0..1 — how much this point is in a plain: wide, gentle land with few trees. */
    plains: number;
    /** 0..1 — how much this point is on the town pad (1: the flat core, then the blend back to the land). */
    town: number;
    /** Distance (m) to the middle of the nearest river (Infinity: none about), half its width (0: no river here), and the height of its water. */
    river: number;
    riverHalf: number;
    riverLevel: number;
    /** 0..1: the solid ground that carries a road over a river. */
    deck: number;
}

export function newTerrainSample(): TerrainSample {
    return { river: Infinity, riverHalf: 0, riverLevel: 0, deck: 0, height: 0, trail: 0, valley: 0, mountain: 0, road: 0, roadDistance: 0, roadPhaseSin: 0, roadPhaseCos: 1, roadTangentX: 0, roadTangentZ: 1, roadWidth: 0, roadSide: 1, tunnelFloor: NaN, plains: 0, town: 0 };
}

/**
 * Plains: wide regions of gentle land. Where the plains noise (scale `scale` m) is above `low`
 * they start, above `high` the land is fully plain. Around the world's centre (where everyone
 * spawns: `home`, see TerrainGenerator) it is always a plain, out to `homeRadius` and fading over `homeFade`.
 * In a plain the hills keep `hills` of their height, small bumps keep `bumps`, there are no
 * mountains and river valleys are `valleys` as deep.
 */
export const PlainsConfig = {
    scale: 5000,
    low: 0.05,
    high: 0.4,
    homeRadius: 1400,
    homeFade: 900,
    hills: 0.22,
    bumps: 0.12,
    valleys: 0.5,
};

/**
 * The town: one flat pad near the world's centre, on a highway (the highway is its main avenue,
 * and where you spawn; side streets from TownLayout). Level within `core` m of its centre,
 * blending back into the land over `blend` m. Trees, houses and lakes stay off it; dirt trails
 * and two-lane roads stop at it. Near the town the highway runs dead straight along `yaw`.
 */
export const TownConfig = {
    core: 110,
    blend: 100,
    /** The site is the highway point nearest the world's centre, searched within this radius on this grid (m). */
    searchRadius: 600,
    searchStep: 12,
    /** How far (m) past the pad the highway takes to curve from the town's straight line back onto its own course. */
    straighten: 500,
};

/** The town site (WORLD): centre, the level of the pad, and the avenue's direction (yaw, 0 = +Z). */
export interface TownSite {
    x: number; z: number; y: number;
    yaw: number;
    /** Along the avenue (u) and across it (v) as world directions: u = (ax, az), v = (az, −ax). */
    ax: number; az: number;
}

/**
 * Highways: wide four-lane roads, the zero lines of their own large-scale noise (like the paved
 * roads, but broader and straighter). The town sits on the one nearest the world's centre
 * (`home`). Half-width `halfWidth` (two 3.5 m lanes each way plus shoulders), a hard edge, and a
 * wide verge over which hills and ridges are cut and filled to keep the grade gentle.
 */
export const HighwayConfig = {
    scale: 6500,
    halfWidth: 9,
    edge: 3,
    verge: 120,
};

/** Where a point is in a tunnel: which one, how far along (u), how far off the centre line (v), and the floor. */
export interface TunnelHit { spot: TunnelSpot; u: number; v: number; floor: number }

/**
 * The single source of truth for the terrain shape.
 * Rendering, physics, camera, spawning and (later) vegetation all sample it, so they
 * always agree and chunk edges always line up. Pure: same seed → same world.
 *
 * All coordinates here are WORLD coordinates (64-bit JS numbers), never render space.
 *
 *   base     = fbm(5 octaves, 1/800)                  rolling hills, ±~35 m
 *   mountain = ridged(5 octaves, 1/2500) × mask       peaks and ridges, up to ~450 m
 *   mask     = smoothstep(fbm(1/6000))                where mountain ranges appear
 *   valleys  = carved along |noise| ≈ 0               wide river valleys, −55 m
 *   rivers   = winding along the bottom of those valleys (RiverPlacement), into the lakes on their way
 *   lakes    = seeded bowls in the flattest parts of those valleys, with a flat water level
 *   trails   = thin lines along another |noise| ≈ 0  flattened dirt paths between hills
 * Domain warping bends everything so nothing looks grid-aligned.
 */
/** Trails: noise scale (m), flat half-width (m) and soft edge (m). 7 m wide: the truck (2.4 m track) always fits. */
const TRAIL_SCALE = 700;
const TRAIL_HALF_WIDTH = 3.5;
const TRAIL_EDGE = 3;
/** Width (m) beyond the flat track over which the ground's bumps fade back in. */
const TRAIL_VERGE = 14;
/** Scale (m) of the noise whose zero lines are the river valleys. */
const VALLEY_SCALE = 3200;
/** A river comes level with a lake it runs into over this distance (m) from its shore. */
const LAKE_JOIN = 150;
/** Major paved routes use a broader, independent network than the dirt trails. */
const ROAD_SCALE = 2400;
const ROAD_HALF_WIDTH = 4.2;
const ROAD_EDGE = 2.5;
const ROAD_VERGE = 72;
/**
 * The steepest a simplex noise gets (per unit of its input; measured ≈ 7.3). |value| / this is a
 * lower bound on the distance to its zero line, which lets far points skip the gradient.
 */
const NOISE_MAX_GRADIENT = 7.5;
/** Soft edge (m) of the town's streets. */
const STREET_EDGE = 3;
/** House pads: flat within the house's footprint radius, blending back over this many metres. */
const HOUSE_PAD_BLEND = 6;

export class TerrainGenerator {
    private base: NoiseFunction2D;
    private warpX: NoiseFunction2D;
    private warpZ: NoiseFunction2D;
    private ridge: NoiseFunction2D;
    private mask: NoiseFunction2D;
    private valleyN: NoiseFunction2D;
    private trailN: NoiseFunction2D;
    private roadN: NoiseFunction2D;
    private mudNoise: NoiseFunction2D;
    private forestNoise: NoiseFunction2D;
    private tintNoise: NoiseFunction2D;
    private patchNoise: NoiseFunction2D;
    private plainsN: NoiseFunction2D;
    private highwayN: NoiseFunction2D;
    /**
     * Home: the point on a highway nearest the world's centre. The town is built there (and so
     * everyone spawns there), and the land around it is always a plain.
     */
    readonly home: { x: number; z: number };
    /** The town site, found on first use (see `town`). */
    private _town: TownSite | null = null;
    private townPending = false;
    /** Integer hash of the seed, for deterministic per-cell randomness (vegetation placement). */
    readonly seedHash: number;
    private _s: TerrainSample = newTerrainSample();
    private _n = { x: 0, y: 1, z: 0 };
    /** Lazily computed lakes per cell (see `cellLakes`). Deterministic, so caching is always safe. */
    private lakeCache = new Map<number, Map<number, LakeSpot[]>>();
    /** The same lakes without those on the town pad (see `lakeOnTown`), per cell. */
    private dryTownLakeCache = new Map<number, Map<number, LakeSpot[]>>();
    /** Lazily computed tunnels per cell (see `cellTunnels`). */
    private tunnelCache = new Map<number, Map<number, TunnelSpot[]>>();
    /** Lazily computed houses per cell (see `housesInCell`), placed on the land before their pads. */
    private houseCache = new Map<number, Map<number, HouseSpot[]>>();
    private _streets: Street[] | null = null;
    /** Lazily placed colonies per cell (see `colonyInCell`); null: none in that cell. */
    private colonyCache = new Map<number, Map<number, ColonySite | null>>();
    private readonly preColony: ColonyGround;
    private _colonyProbe = newTerrainSample();
    /** The terrain as house placement sees it: everything but the house pads (see `housesInCell`). */
    private readonly preHouse: HouseGround;

    constructor(seed: string) {
        // Each noise gets its own random offset: simplex noise is exactly 0 at (0, 0) for every
        // seed, which would otherwise put the same valley and trail at the origin of every world.
        const n = (salt: string): NoiseFunction2D => {
            const rng = alea(seed + ':' + salt);
            const noise = createNoise2D(rng);
            const ox = (rng() - 0.5) * 2000, oz = (rng() - 0.5) * 2000;
            return (x, z) => noise(x + ox, z + oz);
        };
        this.base = n('base');
        this.warpX = n('warpX');
        this.warpZ = n('warpZ');
        this.ridge = n('ridge');
        this.mask = n('mask');
        this.valleyN = n('valley');
        this.trailN = n('trail');
        this.roadN = n('paved-road');
        this.mudNoise = n('mud');
        this.forestNoise = n('forest');
        this.tintNoise = n('tint');
        this.patchNoise = n('grassPatch');
        this.plainsN = n('plains');
        this.highwayN = n('highway');
        this.home = this.findHome();
        let h = 2166136261;
        for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
        this.seedHash = h >>> 0;
        this.preColony = {
            seedHash: this.seedHash,
            sample: (x, z, out) => {
                this.baseSample(x, z, out);
                this.carveLakes(x, z, out);
                this.carveRiver(x, z, out);
                this.levelTown(x, z, out);
                return out;
            },
            waterLevel: (x, z) => this.waterLevel(x, z),
            townGap: (x, z) => {
                const t = this.town;
                return Math.hypot(x - t.x, z - t.z) - TownConfig.core - TownConfig.blend;
            },
        };
        const probe = newTerrainSample();
        const preHeight = (x: number, z: number) => this.preHouseSample(x, z, probe).height;
        this.preHouse = {
            seedHash: this.seedHash,
            sample: (x, z) => this.preHouseSample(x, z, newTerrainSample()),
            height: preHeight,
            waterLevel: (x, z) => this.waterLevel(x, z),
            slope: (x, z) => {
                const e = 0.75;
                const dx = preHeight(x + e, z) - preHeight(x - e, z), dz = preHeight(x, z + e) - preHeight(x, z - e);
                return Math.atan(Math.hypot(dx, dz) / (2 * e)) * 180 / Math.PI;
            },
        };
    }

    /**
     * The terrain before lakes. Lake placement calls this so it never re-enters the carve.
     * Pass `out` to avoid allocating in hot loops.
     */
    baseSample(x: number, z: number, out: TerrainSample = newTerrainSample()): TerrainSample {
        // Domain warp: bend the input so features don't line up.
        const wx = x + 140 * this.warpX(x / 1400, z / 1400);
        const wz = z + 140 * this.warpZ(x / 1400, z / 1400);

        // Rolling hills. Keep the first two octaves separately: that's the smooth shape
        // trails follow (the higher octaves are the bumps a trail is cleared of).
        let amp = 1, freq = 1 / 800, sum = 0, norm = 0, smooth = 0;
        for (let o = 0; o < 5; o++) {
            sum += this.base(wx * freq, wz * freq) * amp;
            norm += amp;
            if (o === 1) smooth = sum;
            amp *= 0.42;
            freq *= 2;
        }
        const base = sum / norm;
        const baseSmooth = smooth / norm;

        // Plains: gentle land (always around the world's centre, where everyone starts).
        const pc = PlainsConfig;
        const plains = Math.max(
            smoothstep(pc.low, pc.high, this.plainsN(x / pc.scale, z / pc.scale)),
            1 - smoothstep(pc.homeRadius, pc.homeRadius + pc.homeFade, Math.hypot(x - this.home.x, z - this.home.z)),
        );

        // Where mountain ranges are. None in a plain: gone well before its middle, since even a
        // tenth of a ridge is a steep bank.
        const maskT = smoothstep(0.25, 0.6, this.mask(x / 6000, z / 6000)) * (1 - smoothstep(0.3, 0.85, plains));
        // Ridged noise: sharp crests where |noise| ≈ 0.
        let mountain = 0;
        if (maskT > 0) {
            amp = 1; freq = 1 / 2500; norm = 0;
            for (let o = 0; o < 5; o++) {
                const r = 1 - Math.abs(this.ridge(wx * freq, wz * freq));
                mountain += r * r * amp;
                norm += amp;
                amp *= 0.45;
                freq *= 2.1;
            }
            mountain = (mountain / norm) * maskT;
        }

        // River valleys: a trench where a low-frequency noise crosses zero.
        const valleyValue = this.valleyN(wx / VALLEY_SCALE, wz / VALLEY_SCALE);
        const valley = 1 - smoothstep(0.0, 0.3, Math.abs(valleyValue));

        // Trails: lines where another noise crosses zero; not up mountains or in rivers.
        // Thresholding the raw noise would make width depend on how steep the noise is there
        // (some stretches came out narrower than the truck), so estimate the real distance in
        // metres to the zero line — value / gradient — and give every trail the same width.
        const tx = wx / TRAIL_SCALE, tz = wz / TRAIL_SCALE;
        const tn = this.trailN(tx, tz);
        const e = 0.002;
        // Far from the line (beyond every smoothstep below) skip the gradient: a lower bound will do.
        let metresToCentre = (Math.abs(tn) / NOISE_MAX_GRADIENT) * TRAIL_SCALE;
        if (metresToCentre < TRAIL_HALF_WIDTH + TRAIL_VERGE) {
            const gx = (this.trailN(tx + e, tz) - tn) / e, gz = (this.trailN(tx, tz + e) - tn) / e;
            metresToCentre = (Math.abs(tn) / Math.max(Math.hypot(gx, gz), 0.2)) * TRAIL_SCALE;
        }
        const trailLine = 1 - smoothstep(TRAIL_HALF_WIDTH, TRAIL_HALF_WIDTH + TRAIL_EDGE, metresToCentre);
        const allowed = (1 - smoothstep(0.05, 0.25, mountain)) * (1 - smoothstep(0.5, 0.8, valley));
        // Separate, broad contour routes become paved roads. As with dirt trails, estimate
        // distance in metres from the zero contour so the carriageway keeps a stable width.
        const rx = wx / ROAD_SCALE, rz = wz / ROAD_SCALE;
        const rn = this.roadN(rx, rz);
        const rgx = (this.roadN(rx + e, rz) - rn) / e, rgz = (this.roadN(rx, rz + e) - rn) / e;
        const roadGradient = Math.max(Math.hypot(rgx, rgz), 0.2);
        const roadDistance = (Math.abs(rn) / roadGradient) * ROAD_SCALE;
        const roadSide = rn < 0 ? -1 : 1;
        // Highways: the same idea at a larger scale, shifted so one passes through the world's
        // centre. Near the town the line is pulled dead straight along its avenue.
        const hc = HighwayConfig;
        const hx = wx / hc.scale, hz = wz / hc.scale;
        const hn = this.highwayN(hx, hz);
        let hwySigned = (hn / NOISE_MAX_GRADIENT) * hc.scale, hwyTX = 1, hwyTZ = 0;
        if (Math.abs(hwySigned) < hc.halfWidth + hc.verge + TRAIL_HALF_WIDTH + 2) {
            const hgx = (this.highwayN(hx + e, hz) - hn) / e, hgz = (this.highwayN(hx, hz + e) - hn) / e;
            const hGradient = Math.max(Math.hypot(hgx, hgz), 0.2);
            hwySigned = (hn / hGradient) * hc.scale;
            hwyTX = -hgz / hGradient; hwyTZ = hgx / hGradient;
        }
        let hwyAlong = wx * hwyTX + wz * hwyTZ;
        const straight = this.townStraightness(x, z);
        if (straight > 0) {
            const t = this._town!;
            const dx = x - t.x, dz = z - t.z;
            hwySigned = lerp(hwySigned, dx * t.az - dz * t.ax, straight);
            hwyAlong = lerp(hwyAlong, dx * t.ax + dz * t.az, straight);
            const tx = lerp(hwyTX, t.ax, straight), tz = lerp(hwyTZ, t.az, straight), tl = Math.hypot(tx, tz) || 1;
            hwyTX = tx / tl; hwyTZ = tz / tl;
        }
        const hwyDistance = Math.abs(hwySigned);
        // Dirt paths stop at paved roads and highways, leaving a clear junction instead of drawing
        // one track straight across the other.
        const trailApproach = Math.min(
            smoothstep(ROAD_HALF_WIDTH + ROAD_EDGE, ROAD_HALF_WIDTH + ROAD_EDGE + TRAIL_HALF_WIDTH + 2, roadDistance),
            smoothstep(hc.halfWidth + hc.edge, hc.halfWidth + hc.edge + TRAIL_HALF_WIDTH + 2, hwyDistance));
        const trail = trailLine * allowed * trailApproach;
        // The ground is cleared over a wider band than the visible track, so the bumps return
        // gradually: gentle verges instead of steep banks the truck would roll off.
        const cleared = (1 - smoothstep(TRAIL_HALF_WIDTH, TRAIL_HALF_WIDTH + TRAIL_VERGE, metresToCentre)) * allowed;
        const roadLine = 1 - smoothstep(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + ROAD_EDGE, roadDistance);
        const hwyLine = 1 - smoothstep(hc.halfWidth, hc.halfWidth + hc.edge, hwyDistance);
        const roadCleared = Math.max(
            1 - smoothstep(ROAD_HALF_WIDTH, ROAD_HALF_WIDTH + ROAD_VERGE, roadDistance),
            1 - smoothstep(hc.halfWidth, hc.halfWidth + hc.verge, hwyDistance));
        // Paint whichever road covers this point more (at a junction: the wider one wins its middle).
        const isHighway = hwyLine >= roadLine && hwyLine > 0;
        const road = isHighway ? hwyLine : roadLine;
        const tangentX = isHighway ? hwyTX : -rgz / roadGradient, tangentZ = isHighway ? hwyTZ : rgx / roadGradient;
        const roadPhase = ((isHighway ? hwyAlong : wx * tangentX + wz * tangentZ) / 12) * Math.PI * 2;

        const valleyDepth = 55 * (1 - maskT * 0.5) * lerp(1, pc.valleys, plains);
        // Hills: the smooth shape and the bumps on it, both lower in a plain. (With plains = 0
        // this is exactly base * 50, as before.)
        const hills = baseSmooth * 50 * lerp(1, pc.hills, plains);
        const bumps = (base - baseSmooth) * 50 * lerp(1, pc.bumps, plains);
        let h = hills + bumps + mountain * 450 - valley * valleyDepth;
        const flatten = Math.max(cleared, roadCleared);
        if (flatten > 0) {
            // Clear bumps along the tracks: smooth hills form the roadbed and gentle verges.
            const hSmooth = hills + mountain * 450 - valley * valleyDepth;
            h = lerp(h, hSmooth, cleared * 0.85);
            // Main roads cut through ridges: remove the mountain component under
            // the roadbed and fade the cut into the natural slope over a wide verge.
            const roadBed = hills - valley * valleyDepth;
            h = lerp(h, roadBed, roadCleared);
        }

        // Rivers: the valley floor along one is levelled, whatever hills were there (the bed is cut
        // in later, see carveRiver). None in the mountains, nor near the town.
        const rc = RiverConfig;
        out.river = Infinity;
        out.riverHalf = out.deck = 0;
        const floor = lerp(rc.wildFloor, rc.plainFloor, plains) + rc.drift * this.mudNoise(x / rc.driftScale + 40, z / rc.driftScale);
        out.riverLevel = floor - rc.bank;
        let dry = 1; // no trails into the water
        if (Math.abs(valleyValue) / NOISE_MAX_GRADIENT * VALLEY_SCALE < rc.half + rc.vary + rc.reach + rc.meander * 1.4) {
            const strength = (1 - smoothstep(rc.mountain[0], rc.mountain[1], mountain)) * this.riverOffTown(x, z);
            if (strength > 0) {
                const d = this.riverDistance(x, z);
                // (The second part: small bites out of the banks, so they're never ruler-straight.)
                const half = strength * (rc.half + rc.vary * this.tintNoise(x / rc.varyScale, z / rc.varyScale) + rc.bites * (this.mudNoise(x / 17, z / 17) + 0.5 * this.mudNoise(x / 7, z / 7)));
                h = lerp(h, floor + bumps * 0.1, strength * (1 - smoothstep(half + 14, half + rc.reach, d)));
                out.river = d;
                out.riverHalf = half > rc.least ? half : 0;
                out.deck = Math.max(
                    1 - smoothstep(ROAD_HALF_WIDTH + rc.deck[0], ROAD_HALF_WIDTH + rc.deck[1], roadDistance),
                    1 - smoothstep(hc.halfWidth + rc.deck[0], hc.halfWidth + rc.deck[1], hwyDistance));
                if (out.riverHalf > 0) dry = smoothstep(half + 6, half + 20, d);
            }
        }

        out.height = h;
        out.trail = Math.max(trail * dry, road); // keep roads clear of lakes, houses and vegetation
        out.valley = valley;
        out.mountain = mountain;
        out.road = road;
        out.roadDistance = isHighway ? hwyDistance : roadDistance;
        out.roadPhaseSin = Math.sin(roadPhase);
        out.roadPhaseCos = Math.cos(roadPhase);
        out.roadTangentX = tangentX;
        out.roadTangentZ = tangentZ;
        out.roadWidth = road > 0 ? (isHighway ? hc.halfWidth : ROAD_HALF_WIDTH) : 0;
        out.roadSide = isHighway ? (hwySigned < 0 ? -1 : 1) : roadSide;
        out.tunnelFloor = NaN;
        out.plains = plains;
        out.town = 0;
        return out;
    }

    /** Full sample at world (x, z), including the lake basins, the town pad, the tunnel cuts and the house pads. */
    sample(x: number, z: number, out: TerrainSample = newTerrainSample()): TerrainSample {
        this.preHouseSample(x, z, out);
        this.levelHouses(x, z, out);
        return out;
    }

    /** Everything but the house pads: what house placement looks at. */
    private preHouseSample(x: number, z: number, out: TerrainSample): TerrainSample {
        this.baseSample(x, z, out);
        this.carveLakes(x, z, out);
        this.carveRiver(x, z, out);
        this.levelTown(x, z, out);
        this.levelColonies(x, z, out);
        this.carveTunnels(x, z, out);
        return out;
    }

    /** The terrain with lakes but no tunnels: what tunnel placement digs through. */
    private preTunnelSample(x: number, z: number, out: TerrainSample = newTerrainSample()): TerrainSample {
        this.baseSample(x, z, out);
        this.carveLakes(x, z, out);
        this.carveRiver(x, z, out);
        this.levelTown(x, z, out);
        this.levelColonies(x, z, out);
        return out;
    }

    // --- rivers ----------------------------------------------------------------

    /** The river field: the valley noise with a smaller meander on it. A river is where it is 0. */
    private riverField(x: number, z: number): number {
        const c = RiverConfig, m = c.meanderScale;
        const wx = x + 140 * this.warpX(x / 1400, z / 1400) + c.meander * this.warpX(x / m + 31.7, z / m);
        const wz = z + 140 * this.warpZ(x / 1400, z / 1400) + c.meander * this.warpZ(x / m, z / m + 17.3);
        return this.valleyN(wx / VALLEY_SCALE, wz / VALLEY_SCALE);
    }

    /** Distance (m) to the middle of the river, from the field and its slope (good near it, rough far off). */
    private riverDistance(x: number, z: number): number {
        const e = 2, f = this.riverField(x, z);
        const gx = (this.riverField(x + e, z) - f) / e, gz = (this.riverField(x, z + e) - f) / e;
        return Math.abs(f) / Math.max(Math.hypot(gx, gz), 0.2 / VALLEY_SCALE);
    }

    /** Surely no river within `range` m of (x, z)? Cheap: no slopes, no terrain. */
    riverFurther(x: number, z: number, range: number): boolean {
        const f = this.valleyN((x + 140 * this.warpX(x / 1400, z / 1400)) / VALLEY_SCALE, (z + 140 * this.warpZ(x / 1400, z / 1400)) / VALLEY_SCALE);
        return Math.abs(f) / NOISE_MAX_GRADIENT * VALLEY_SCALE > range * 1.6 + RiverConfig.meander * 1.4;
    }

    /** 0 on and round the town, 1 away from it. */
    private riverOffTown(x: number, z: number): number {
        if (this.townPending) return 0;
        const t = this.town, r = TownConfig.core + TownConfig.blend + RiverConfig.townGap;
        return smoothstep(r, r + RiverConfig.townFade, Math.hypot(x - t.x, z - t.z));
    }

    /** Which way the river runs at (x, z): a unit vector along its line. */
    riverFlow(x: number, z: number): { x: number; z: number } {
        const e = 2;
        const gx = this.riverField(x + e, z) - this.riverField(x - e, z), gz = this.riverField(x, z + e) - this.riverField(x, z - e);
        const l = Math.hypot(gx, gz) || 1;
        return { x: -gz / l, z: gx / l };
    }

    /** The point in the middle of the river nearest (x, z), if it's within `within` m. */
    toRiver(x: number, z: number, within: number): { x: number; z: number } | null {
        const e = 2;
        let px = x, pz = z;
        for (let i = 0; i < 6; i++) {
            const f = this.riverField(px, pz);
            const gx = (this.riverField(px + e, pz) - f) / e, gz = (this.riverField(px, pz + e) - f) / e, g2 = gx * gx + gz * gz;
            if (g2 < 1e-12) return null;
            px -= f * gx / g2; pz -= f * gz / g2;
            if (Math.hypot(px - x, pz - z) > within * 1.5) return null;
            if (Math.abs(f) / Math.sqrt(g2) < 0.05) break;
        }
        return Math.hypot(px - x, pz - z) <= within ? { x: px, z: pz } : null;
    }

    /** Height of a river's water at (x, z): its own level, taking on that of a lake it runs into. `s`: the base sample there. */
    waterSurface(x: number, z: number, s: TerrainSample): number {
        let level = s.riverLevel, most = 0;
        this.forEachLake(x, z, LakeConfig.radiusMax + LAKE_JOIN, (lake) => {
            if (!lake.onRiver) return;
            const k = 1 - smoothstep(lake.radius, lake.radius + LAKE_JOIN, Math.hypot(x - lake.x, z - lake.z));
            if (k > most) { most = k; level = lerp(s.riverLevel, lake.level, k); }
        });
        return level;
    }

    /** Cut the river's bed into the valley floor, except under a road (that's a bridge). Only ever lowers ground. */
    private carveRiver(x: number, z: number, out: TerrainSample): void {
        const c = RiverConfig, half = out.riverHalf;
        if (half <= 0 || out.river > half + c.bankWidth || out.deck >= 1) return;
        const level = this.waterSurface(x, z, out), t = out.river / half;
        const bed = t < 1 ? level - c.depth * Math.min(1, half / c.half) * (1 - t ** 2.4) : level + c.bank * smoothstep(half, half + c.bankWidth, out.river);
        if (bed < out.height) out.height = lerp(bed, out.height, out.deck);
    }

    // --- the town --------------------------------------------------------------

    /**
     * The town site: the dirt-trail point nearest the world's centre that is gentle, dry and out of
     * river valleys (judged on the land before the pad), and the pad's level there: the average
     * height of the ground it covers, so it cuts as much as it fills. Found once, then kept.
     */
    get town(): TownSite {
        if (this._town) return this._town;
        this.townPending = true; // the land without the pad (and the highway's own curve) while we look
        try {
            const c = TownConfig;
            const at = this.findHighwaySite(c.searchRadius, c.searchStep);
            // The avenue's direction: along the highway there (the gradient of its signed distance,
            // turned 90°). Signed, so the straight line and the highway's own course agree on
            // which side is which where one blends into the other.
            const e = 2, d = (px: number, pz: number) => this.highwaySigned(px, pz);
            const gx = (d(at.x + e, at.z) - d(at.x - e, at.z)) / (2 * e), gz = (d(at.x, at.z + e) - d(at.x, at.z - e)) / (2 * e);
            const gl = Math.hypot(gx, gz) || 1;
            const ax = -gz / gl, az = gx / gl;
            let sum = 0, n = 0;
            const r = c.core; // the whole core: on a hillside the pad then meets the land gently all round
            for (let dx = -r; dx <= r; dx += 25) {
                for (let dz = -r; dz <= r; dz += 25) {
                    if (dx * dx + dz * dz > r * r) continue;
                    sum += this.baseSample(at.x + dx, at.z + dz, this._s).height; // no lakes: none stay on the pad
                    n++;
                }
            }
            this._town = { x: at.x, z: at.z, y: sum / n, yaw: Math.atan2(ax, az), ax, az };
        } finally {
            this.townPending = false;
            this.lakeCache.clear(); // found without the rivers, which keep clear of the town
        }
        return this._town;
    }

    /**
     * The highway point nearest `home` that is gentle, dry and out of river valleys (home itself
     * may be in a valley). Falls back to a trail.
     */
    private findHighwaySite(radius: number, step: number): { x: number; z: number } {
        let best: { x: number; z: number } | null = null, bestDist = Infinity;
        const hx = this.home.x, hz = this.home.z;
        for (let dx = -radius; dx <= radius; dx += step) {
            for (let dz = -radius; dz <= radius; dz += step) {
                const d = Math.hypot(dx, dz);
                if (d >= bestDist) continue;
                const s = this.sample(hx + dx, hz + dz, this._s);
                if (s.roadWidth >= HighwayConfig.halfWidth && s.roadDistance < step / 2 + 1 && s.valley < 0.3
                    && this.slope(hx + dx, hz + dz) < 6 && !this.isUnderwater(hx + dx, hz + dz)) {
                    best = { x: hx + dx, z: hz + dz };
                    bestDist = d;
                }
            }
        }
        return best ?? this.findSpawn(hx, hz, radius, step);
    }

    /** Signed distance (m) to the highway's own course (no straightening): the field baseSample uses. */
    private highwaySigned(x: number, z: number): number {
        const wx = x + 140 * this.warpX(x / 1400, z / 1400);
        const wz = z + 140 * this.warpZ(x / 1400, z / 1400);
        const hc = HighwayConfig, e = 0.002;
        const hx = wx / hc.scale, hz = wz / hc.scale;
        const hn = this.highwayN(hx, hz);
        const hgx = (this.highwayN(hx + e, hz) - hn) / e, hgz = (this.highwayN(hx, hz + e) - hn) / e;
        return (hn / Math.max(Math.hypot(hgx, hgz), 0.2)) * hc.scale;
    }

    /**
     * The highway point nearest the world's centre: rings outward until one comes within 20 m of
     * a highway, then a few Newton steps onto its centre line. Uses the highway field only (no
     * terrain), so it can run before anything else.
     */
    private findHome(): { x: number; z: number } {
        let at = { x: 0, z: 0 };
        search: for (let r = 0; r <= 8000; r += 25) {
            const n = Math.max(1, Math.round((2 * Math.PI * r) / 25));
            for (let k = 0; k < n; k++) {
                const x = Math.cos((k / n) * Math.PI * 2) * r, z = Math.sin((k / n) * Math.PI * 2) * r;
                if (Math.abs(this.highwaySigned(x, z)) < 20) { at = { x, z }; break search; }
            }
        }
        for (let i = 0; i < 6; i++) {
            const e = 1, d = this.highwaySigned(at.x, at.z);
            const gx = (this.highwaySigned(at.x + e, at.z) - this.highwaySigned(at.x - e, at.z)) / (2 * e);
            const gz = (this.highwaySigned(at.x, at.z + e) - this.highwaySigned(at.x, at.z - e)) / (2 * e);
            const g2 = gx * gx + gz * gz;
            if (g2 < 1e-6) break;
            at = { x: at.x - (d * gx) / g2, z: at.z - (d * gz) / g2 };
        }
        return at;
    }

    /** 1 where the highway follows the town's straight avenue, fading to 0 (its own course) past the pad. */
    private townStraightness(x: number, z: number): number {
        if (this.townPending) return 0;
        const t = this.town, c = TownConfig;
        const d = Math.hypot(x - t.x, z - t.z), r = c.core + c.blend;
        return d >= r + c.straighten ? 0 : 1 - smoothstep(r, r + c.straighten, d);
    }

    /** The town's side streets (TownLayout), in the town frame. */
    get townStreets(): Street[] {
        return this._streets ??= townStreets(TownConfig.core);
    }

    /** World (x, z) → the town frame: u along the avenue, v across it. */
    toTown(x: number, z: number): { u: number; v: number } {
        const t = this.town, dx = x - t.x, dz = z - t.z;
        return { u: dx * t.ax + dz * t.az, v: dx * t.az - dz * t.ax };
    }

    /** The town frame → world (x, z). */
    fromTown(u: number, v: number): { x: number; z: number } {
        const t = this.town;
        return { x: t.x + u * t.ax + v * t.az, z: t.z + u * t.az - v * t.ax };
    }

    /** How much (x, z) is on the town pad: 1 in the core, 0 past the blend. */
    townAt(x: number, z: number): number {
        if (this.townPending) return 0;
        const t = this.town, c = TownConfig;
        const d = Math.hypot(x - t.x, z - t.z);
        if (d >= c.core + c.blend) return 0;
        return 1 - smoothstep(c.core, c.core + c.blend, d);
    }

    /**
     * Level the ground on the town pad. On it, dirt trails and two-lane roads give way to the
     * town's streets (the highway carries on through as the avenue).
     */
    private levelTown(x: number, z: number, out: TerrainSample): void {
        const k = this.townAt(x, z);
        out.town = k;
        if (k <= 0) return;
        const t = this.town;
        out.height = lerp(out.height, t.y, k);
        const highway = out.roadWidth >= HighwayConfig.halfWidth;
        if (!highway) out.road *= 1 - k;
        out.trail = Math.max(out.trail * (1 - k), highway ? out.road : 0);
        const dx = x - t.x, dz = z - t.z;
        const u = dx * t.ax + dz * t.az, v = dx * t.az - dz * t.ax;
        for (const s of this.townStreets) {
            const { d, along } = streetDistance(s, u, v);
            // The soft edge is wider than the terrain's vertex spacing, or the edge shows the grid as a sawtooth.
            if (d > s.halfWidth + STREET_EDGE) continue;
            const cover = 1 - smoothstep(s.halfWidth - 0.5, s.halfWidth + STREET_EDGE, d);
            if (cover > out.trail) out.trail = cover;
            const tx = s.dir === 'u' ? t.ax : t.az, tz = s.dir === 'u' ? t.az : -t.ax;
            const side = (s.dir === 'u' ? v - s.at : u - s.at) < 0 ? -d : d;
            this.pave(out, cover, side, along, tx, tz, s.halfWidth);
        }
    }

    // --- colonies --------------------------------------------------------------

    /** The colony in one cell of the colony grid (ColonyPlacement), or null. Deterministic and cached. */
    colonyInCell(cx: number, cz: number): ColonySite | null {
        let row = this.colonyCache.get(cx);
        if (!row) { row = new Map(); this.colonyCache.set(cx, row); }
        let c = row.get(cz);
        if (c === undefined) {
            c = placeColonyInCell(this.preColony, cx, cz, this._colonyProbe);
            row.set(cz, c);
        }
        return c;
    }

    /** Whether a cell's colony has been worked out already (placing one takes a little time). */
    colonyKnown(cx: number, cz: number): boolean {
        return this.colonyCache.get(cx)?.has(cz) ?? false;
    }

    /** Colonies whose centre is within `range` m of (x, z). */
    coloniesNear(x: number, z: number, range: number): ColonySite[] {
        const out: ColonySite[] = [];
        const c = ColonyConfig.cellSize;
        for (let cz = Math.floor((z - range) / c); cz <= Math.floor((z + range) / c); cz++) {
            for (let cx = Math.floor((x - range) / c); cx <= Math.floor((x + range) / c); cx++) {
                const col = this.colonyInCell(cx, cz);
                if (col && Math.hypot(col.x - x, col.z - z) <= range) out.push(col);
            }
        }
        return out;
    }

    /**
     * Level each colony's pad and pave its street. The pad counts as `town` ground (no trees, lone
     * houses or roadside cars on it); the road it sits beside is left as it is.
     */
    private levelColonies(x: number, z: number, out: TerrainSample): void {
        if (this.townPending) return; // colonies are placed knowing where the town is
        const cfg = ColonyConfig, c = cfg.cellSize, reach = cfg.core + cfg.blend;
        const c0x = Math.floor((x - reach) / c), c1x = Math.floor((x + reach) / c);
        const c0z = Math.floor((z - reach) / c), c1z = Math.floor((z + reach) / c);
        for (let cz = c0z; cz <= c1z; cz++) {
            for (let cx = c0x; cx <= c1x; cx++) {
                const col = this.colonyInCell(cx, cz);
                if (!col) continue;
                const dx = x - col.x, dz = z - col.z;
                if (dx * dx + dz * dz >= reach * reach) continue;
                const k = 1 - smoothstep(cfg.core, reach, Math.hypot(dx, dz));
                out.height = lerp(out.height, col.y, k);
                if (k > out.town) out.town = k;
                const u = dx * col.ax + dz * col.az, v = dx * col.az - dz * col.ax;
                for (const st of col.streets) {
                    const { d, along } = streetDistance(st, u, v);
                    if (d > st.halfWidth + STREET_EDGE) continue;
                    const cover = 1 - smoothstep(st.halfWidth - 0.5, st.halfWidth + STREET_EDGE, d);
                    if (cover > out.trail) out.trail = cover;
                    // The turning circle is painted as a street, its centre line shrunk to a dot.
                    const circle = st.from === st.to;
                    this.pave(out, cover, circle ? d : v, along, col.ax, col.az, circle ? cfg.streetHalfWidth : st.halfWidth);
                }
            }
        }
    }

    // --- houses ----------------------------------------------------------------

    /**
     * Houses in one cell (HousePlacement), placed on the land before their own pads and cached.
     * Deterministic; every caller (the houses, the vegetation worker, tests) gets the same list.
     */
    housesInCell(cx: number, cz: number): HouseSpot[] {
        let row = this.houseCache.get(cx);
        if (!row) { row = new Map(); this.houseCache.set(cx, row); }
        let list = row.get(cz);
        if (!list) {
            list = placeHousesInCell(this.preHouse, cx, cz);
            row.set(cz, list);
        }
        return list;
    }

    /** Flatten the ground under each house to its base, so none is buried on a slope or floats. */
    private levelHouses(x: number, z: number, out: TerrainSample): void {
        if (this.townPending) return; // houses are placed knowing where the town is
        const c = HouseConfig.cellSize, reach = HouseConfig.padRadius + HOUSE_PAD_BLEND;
        const c0x = Math.floor((x - reach) / c), c1x = Math.floor((x + reach) / c);
        const c0z = Math.floor((z - reach) / c), c1z = Math.floor((z + reach) / c);
        for (let cz = c0z; cz <= c1z; cz++) {
            for (let cx = c0x; cx <= c1x; cx++) {
                const list = this.housesInCell(cx, cz);
                for (let k = 0; k < list.length; k++) {
                    const h = list[k];
                    const d = Math.hypot(x - h.x, z - h.z);
                    if (d >= reach) continue;
                    out.height = lerp(out.height, h.y + HouseConfig.sink, 1 - smoothstep(HouseConfig.padRadius, reach, d));
                }
            }
        }
    }

    // --- tunnels ---------------------------------------------------------------

    /** Tunnels in one cell, placed once from the pre-tunnel terrain and cached. */
    private cellTunnels(cx: number, cz: number): TunnelSpot[] {
        let row = this.tunnelCache.get(cx);
        if (!row) { row = new Map(); this.tunnelCache.set(cx, row); }
        let list = row.get(cz);
        if (!list) {
            const probe = newTerrainSample();
            const water = (x: number, z: number) => {
                const level = this.waterLevel(x, z);
                return level > -Infinity && level > this.preTunnelSample(x, z, probe).height;
            };
            list = tunnelsInCell(this.seedHash, (x, z, out) => this.preTunnelSample(x, z, out), water, cx, cz);
            row.set(cz, list);
        }
        return list;
    }

    /** Tunnels in one placement cell. Deterministic, and cached after the first call. */
    tunnelsInCell(cx: number, cz: number): TunnelSpot[] {
        return this.cellTunnels(cx, cz);
    }

    /**
     * Tunnels whose box comes within `range` of (x, z): for streaming their meshes. Placing a
     * cell's tunnels can take tens of ms, so at most `maxNewCells` not-yet-placed cells are
     * placed per call; the rest are skipped this time (call again next frame).
     */
    tunnelsInRange(x: number, z: number, range: number, maxNewCells = Infinity): TunnelSpot[] {
        const c = TunnelConfig.cellSize, out: TunnelSpot[] = [];
        let fresh = 0;
        for (let cz = Math.floor((z - range) / c); cz <= Math.floor((z + range) / c); cz++) {
            for (let cx = Math.floor((x - range) / c); cx <= Math.floor((x + range) / c); cx++) {
                if (!this.tunnelCache.get(cx)?.has(cz) && fresh++ >= maxNewCells) continue;
                for (const t of this.cellTunnels(cx, cz)) {
                    if (x > t.minX - range && x < t.maxX + range && z > t.minZ - range && z < t.maxZ + range) out.push(t);
                }
            }
        }
        return out;
    }

    /**
     * The tunnel bore around (x, z), if any: inside the bored stretch (a little past the portals)
     * and within the walls (plus a margin). Null elsewhere, including the open cuts.
     */
    tunnelAt(x: number, z: number): TunnelHit | null {
        const cfg = TunnelConfig, c = cfg.cellSize;
        for (const t of this.cellTunnels(Math.floor(x / c), Math.floor(z / c))) {
            if (x < t.minX || x > t.maxX || z < t.minZ || z > t.maxZ) continue;
            const rx = x - t.ax, rz = z - t.az;
            const u = rx * t.dx + rz * t.dz;
            if (u < t.u0 - 2 || u > t.u1 + 2) continue;
            const v = -rx * t.dz + rz * t.dx;
            if (Math.abs(v) >= cfg.halfWidth + 3) continue;
            return { spot: t, u, v, floor: floorAt(t, u) };
        }
        return null;
    }

    /**
     * Open cuts at both ends, a cleared verge for the approach, and the floor under the bore.
     * The mountain itself stays: `height` is still its surface over the bored stretch.
     */
    private carveTunnels(x: number, z: number, out: TerrainSample): void {
        out.tunnelFloor = NaN;
        const cfg = TunnelConfig, c = cfg.cellSize;
        const list = this.cellTunnels(Math.floor(x / c), Math.floor(z / c));
        for (let k = 0; k < list.length; k++) {
            const t = list[k];
            if (x < t.minX || x > t.maxX || z < t.minZ || z > t.maxZ) continue;
            const rx = x - t.ax, rz = z - t.az;
            const u = rx * t.dx + rz * t.dz;
            if (u < 0 || u > t.length) continue;
            const signedV = -rx * t.dz + rz * t.dx;
            const v = Math.abs(signedV);
            if (v > cfg.reach) continue;
            const floor = floorAt(t, u);
            const centre = coverAt(t, u);
            const bored = cfg.height + cfg.collar;
            // Open cut: down to the floor up to the portal, where the mountain rises in one steep face
            // round the stone front (TunnelPortals). Cut walls slope out as they get deeper.
            const inside = Math.min(u - t.u0, t.u1 - u);
            const open = 1 - smoothstep(-0.6, 2.4, inside);
            const local = out.height - floor;
            if (local > 0 && open > 0) {
                const side = 1 - smoothstep(cfg.halfWidth, cfg.halfWidth + 3 + local * 0.9, v);
                out.height -= local * open * side;
            }
            // Keep trees, grass and houses out of the approach and off the portal face.
            const clear = (1 - smoothstep(cfg.halfWidth + 2, cfg.halfWidth + 8, v)) * Math.max(1 - smoothstep(4, 8, inside), 1 - smoothstep(bored + 2, bored + 8, centre));
            if (clear > out.trail) out.trail = clear;
            // The open cut carries the road on into the portal.
            this.pave(out, (1 - smoothstep(cfg.roadHalfWidth, cfg.roadHalfWidth + cfg.roadEdge, v)) * open, signedV, u, t.dx, t.dz, cfg.roadHalfWidth);
            if (u >= t.u0 - 2 && u <= t.u1 + 2 && v < cfg.halfWidth + 3) out.tunnelFloor = floor;
        }
    }

    /**
     * Paint a road here if it covers more than the road already painted (same lines and dashes).
     * `v`: signed distance from its centre line, `u`: distance along it, (dx, dz) its direction.
     */
    private pave(out: TerrainSample, cover: number, v: number, u: number, dx: number, dz: number, halfWidth: number): void {
        if (cover <= out.road) return;
        out.roadWidth = halfWidth;
        out.roadSide = v < 0 ? -1 : 1;
        const phase = (u / 12) * Math.PI * 2;
        out.road = cover;
        out.roadDistance = Math.abs(v);
        out.roadPhaseSin = Math.sin(phase);
        out.roadPhaseCos = Math.cos(phase);
        out.roadTangentX = dx;
        out.roadTangentZ = dz;
    }

    /**
     * Ground under a point that also knows about tunnels: inside a bore (below its crown)
     * this is the tunnel floor, elsewhere the surface. For anything that can be in a tunnel:
     * the camera, the car, zombies chasing it.
     */
    groundAt(x: number, y: number, z: number): number {
        const s = this.sample(x, z, this._s);
        if (!Number.isNaN(s.tunnelFloor) && y < s.tunnelFloor + TunnelConfig.height + 2) return s.tunnelFloor;
        return s.height + this.kerbAt(x, z);
    }

    /** How far the town's pavement stands above the ground at (x, z): 0 off it. */
    kerbAt(x: number, z: number): number {
        if (this.townPending) return 0;
        const t = this.town, dx = x - t.x, dz = z - t.z;
        if (dx * dx + dz * dz > (TownConfig.core + 5) ** 2) return 0; // (the corners of the outermost pavements)
        const u = dx * t.ax + dz * t.az, v = dx * t.az - dz * t.ax;
        for (const p of this._pavements ??= townPavements(TownConfig.core)) if (u > p.u0 && u < p.u1 && v > p.v0 && v < p.v1) return KERB_HEIGHT;
        return 0;
    }
    private _pavements: Pavement[] | null = null;

    /** Height the physics heightfield uses: the tunnel floor in a bore, the surface elsewhere. */
    static colliderHeight(s: TerrainSample): number {
        return Number.isNaN(s.tunnelFloor) ? s.height : s.tunnelFloor;
    }

    // --- lakes -----------------------------------------------------------------

    /** Lakes in one cell, computed once from the pre-lake terrain and cached. */
    private cellLakes(cx: number, cz: number): LakeSpot[] {
        let row = this.lakeCache.get(cx);
        if (!row) { row = new Map(); this.lakeCache.set(cx, row); }
        let lakes = row.get(cz);
        if (!lakes) {
            lakes = lakesInCell(this.seedHash, (x, z, out) => this.baseSample(x, z, out), cx, cz);
            row.set(cz, lakes);
        }
        return lakes;
    }

    /** Visit the cell range a lake basin can reach from (x, z), without allocating. */
    private forEachLake(x: number, z: number, reach: number, fn: (l: LakeSpot) => void): void {
        const c = LakeConfig.cellSize;
        const c0x = Math.floor((x - reach) / c), c1x = Math.floor((x + reach) / c);
        const c0z = Math.floor((z - reach) / c), c1z = Math.floor((z + reach) / c);
        for (let cz = c0z; cz <= c1z; cz++) {
            for (let cx = c0x; cx <= c1x; cx++) {
                const lakes = this.cellLakesOffTown(cx, cz);
                for (let k = 0; k < lakes.length; k++) fn(lakes[k]);
            }
        }
    }

    /**
     * Lower the terrain into a smooth bowl inside each lake. The blend reaches `LAKE_CARVE_REACH`
     * past the shore, so the rim stays dry and hides the edge of the water plane. Only ever
     * lowers ground, so lakes overlapping a slope still leave their shores above the water.
     */
    private carveLakes(x: number, z: number, out: TerrainSample): void {
        const reach = LakeConfig.radiusMax * LAKE_CARVE_REACH;
        this.forEachLake(x, z, reach, (lake) => {
            const t = Math.hypot(x - lake.x, z - lake.z) / lake.radius;
            if (t >= LAKE_CARVE_REACH) return;
            if (t < 1) out.road = 0; // the lake surface takes precedence over a road through its basin
            // Bowl: deepest in the middle, exactly at the water level on the shore ring.
            const bed = lake.level - lake.depth * (1 - t * t);
            if (bed >= out.height) return;
            const blend = 1 - smoothstep(0.85, LAKE_CARVE_REACH, t);
            out.height += (bed - out.height) * blend;
        });
    }

    /** All lakes whose carved basin reaches (x, z), including the shore blend. */
    lakesNear(x: number, z: number): LakeSpot[] {
        const out: LakeSpot[] = [];
        const reach = LakeConfig.radiusMax * LAKE_CARVE_REACH;
        this.forEachLake(x, z, reach, (lake) => {
            if (Math.hypot(x - lake.x, z - lake.z) < lake.radius * LAKE_CARVE_REACH) out.push(lake);
        });
        return out;
    }

    /** Lakes in one placement cell (mostly empty). Deterministic, and cached after the first call. */
    lakesInCell(cx: number, cz: number): LakeSpot[] {
        return this.cellLakesOffTown(cx, cz);
    }

    /** A cell's lakes minus those on the town pad, filtered once and kept. (While the town is being found: all of them.) */
    private cellLakesOffTown(cx: number, cz: number): LakeSpot[] {
        if (this.townPending) return this.cellLakes(cx, cz);
        let row = this.dryTownLakeCache.get(cx);
        if (!row) { row = new Map(); this.dryTownLakeCache.set(cx, row); }
        let lakes = row.get(cz);
        if (!lakes) {
            const all = this.cellLakes(cx, cz);
            lakes = all.some((l) => this.lakeOnTown(l)) ? all.filter((l) => !this.lakeOnTown(l)) : all;
            row.set(cz, lakes);
        }
        return lakes;
    }

    /**
     * A lake whose basin would reach the town pad doesn't exist: the pad would bury its water.
     * (Lakes are placed before the town is known, so they're dropped here, where they're read.)
     */
    private lakeOnTown(lake: LakeSpot): boolean {
        const t = this.town, c = TownConfig;
        return Math.hypot(lake.x - t.x, lake.z - t.z) < c.core + c.blend + lake.radius * LAKE_CARVE_REACH;
    }

    /** Lakes whose centre is within `range` + their radius of (x, z) — for streaming water meshes. */
    lakesInRange(x: number, z: number, range: number): LakeSpot[] {
        const out: LakeSpot[] = [];
        this.forEachLake(x, z, range + LakeConfig.radiusMax, (lake) => {
            if (Math.hypot(x - lake.x, z - lake.z) < range + lake.radius) out.push(lake);
        });
        return out;
    }

    /** Water surface height at (x, z), or −Infinity on dry land. */
    waterLevel(x: number, z: number): number {
        let level = this.riverWater(x, z);
        const reach = LakeConfig.radiusMax * LAKE_CARVE_REACH;
        this.forEachLake(x, z, reach, (lake) => {
            if (lake.level > level && Math.hypot(x - lake.x, z - lake.z) <= lake.radius) level = lake.level;
        });
        return level;
    }

    private riverWater(x: number, z: number): number {
        if (this.townPending || this.riverFurther(x, z, RiverConfig.half + RiverConfig.vary + 2)) return -Infinity;
        const s = this.baseSample(x, z, this._w);
        return s.riverHalf > 0 && s.river <= s.riverHalf + 2 && s.deck < 0.5 ? this.waterSurface(x, z, s) : -Infinity;
    }
    private _w = newTerrainSample();

    /** Whether (x, z) is below the water surface of a lake or a river. */
    isUnderwater(x: number, z: number): boolean {
        return this.waterLevel(x, z) > this.height(x, z);
    }

    /** Nearest dry point to a (possibly now-underwater) position, for old saved games. */
    dryNear(x: number, z: number, radius = 800, step = 16): { x: number; z: number } {
        if (!this.isUnderwater(x, z)) return { x, z };
        for (let r = step; r <= radius; r += step) {
            for (let a = 0; a < 16; a++) {
                const angle = (a / 16) * Math.PI * 2;
                const px = x + Math.cos(angle) * r, pz = z + Math.sin(angle) * r;
                if (!this.isUnderwater(px, pz)) return { x: px, z: pz };
            }
        }
        return this.findSpawn(x, z);
    }

    /** Terrain height in metres at world (x, z). */
    height(x: number, z: number): number {
        return this.sample(x, z, this._s).height;
    }

    /** Project a nearby point onto the closest paved-road centre line. */
    nearestRoad(x: number, z: number, maxDistance = 24): { x: number; z: number } | null {
        let px = x, pz = z;
        const probe = newTerrainSample();
        for (let i = 0; i < 8; i++) {
            const distance = this.baseSample(px, pz, probe).roadDistance;
            if (distance < 2) return { x: px, z: pz };
            if (distance > maxDistance) return null;
            const e = 4;
            const gx = (this.baseSample(px + e, pz, probe).roadDistance - this.baseSample(px - e, pz, probe).roadDistance) / (2 * e);
            const gz = (this.baseSample(px, pz + e, probe).roadDistance - this.baseSample(px, pz - e, probe).roadDistance) / (2 * e);
            const magnitude = Math.hypot(gx, gz);
            if (magnitude < 0.05) return null;
            const step = Math.min(24, distance * 0.85);
            px -= gx / magnitude * step;
            pz -= gz / magnitude * step;
        }
        return this.baseSample(px, pz, probe).roadDistance < 3 ? { x: px, z: pz } : null;
    }

    /** Surface normal from central differences of the height function (seam-free). */
    normal(x: number, z: number, out: { x: number; y: number; z: number }, eps = 0.75) {
        const dx = this.height(x + eps, z) - this.height(x - eps, z);
        const dz = this.height(x, z + eps) - this.height(x, z - eps);
        const nx = -dx, ny = 2 * eps, nz = -dz;
        const len = Math.hypot(nx, ny, nz);
        out.x = nx / len; out.y = ny / len; out.z = nz / len;
        return out;
    }

    /**
     * 0..1 — how dry/yellow the grass is here: drier higher up and in the open, lusher in
     * forests and valley floors, with big soft patches of variation so meadows aren't one flat green.
     */
    dryness(x: number, z: number, height: number, valley: number): number {
        const v = this.tintNoise(x / 260, z / 260) * 0.6 + this.tintNoise(x / 60, z / 60) * 0.25;
        const d = 0.3 + smoothstep(15, 120, height) * 0.45 - this.forest(x, z) * 0.3 - valley * 0.25 + v * 0.45;
        return Math.min(1, Math.max(0, d));
    }

    /**
     * 0..1 — where tall grass grows: clumpy patches a few metres to ~20 m across, covering
     * roughly a quarter of the meadows (not a carpet over everything).
     */
    grassPatch(x: number, z: number): number {
        const n = this.patchNoise(x / 22, z / 22) * 0.75 + this.patchNoise(x / 6, z / 6) * 0.25;
        return smoothstep(0.2, 0.5, n);
    }

    /** 0..1 — how forested this area is (big patches of woodland and open meadow). */
    forest(x: number, z: number): number {
        return smoothstep(-0.15, 0.45, this.forestNoise(x / 700, z / 700));
    }

    /**
     * Surface mix from an existing sample + normal (no extra height evaluations).
     * Steep = rock, trail or medium slope = dirt, flat valley floors = mud, else grass.
     */
    surfaceWeightsFrom(s: TerrainSample, normalY: number, x: number, z: number,
        out: SurfaceWeights = { grass: 0, dirt: 0, rock: 0, mud: 0 }): SurfaceWeights {
        const slope = 1 - normalY; // 0 = flat
        const rock = Math.max(smoothstep(0.22, 0.35, slope), smoothstep(0.35, 0.6, s.mountain) * 0.8);
        // The bed and the banks of a river: bare earth and gravel.
        const shore = s.riverHalf > 0 ? 0.9 * (1 - smoothstep(s.riverHalf - 1, s.riverHalf + 5, s.river)) : 0;
        const dirt = Math.max(smoothstep(0.08, 0.18, slope), s.trail, shore) * (1 - rock);
        const flat = 1 - smoothstep(0.03, 0.1, slope);
        const patchy = smoothstep(-0.1, 0.35, this.mudNoise(x / 70, z / 70));
        const mud = smoothstep(0.55, 0.9, s.valley) * flat * patchy * Math.max(0, 1 - rock - dirt);
        out.rock = rock;
        out.dirt = dirt;
        out.mud = mud;
        out.grass = Math.max(0, 1 - rock - dirt - mud);
        return out;
    }

    /** The main surface type at (x, z) — what the tires feel. Water covers the lake bed. Pass `y` to see tunnel floors. */
    surface(x: number, z: number, y = Infinity): SurfaceType {
        if (this.isUnderwater(x, z)) return 'water';
        const s = this.sample(x, z, this._s);
        // Inside a tunnel: a paved floor.
        if (!Number.isNaN(s.tunnelFloor) && y < s.tunnelFloor + TunnelConfig.height + 2) return 'asphalt';
        if (s.road > 0.75) return 'asphalt';
        const n = this.normal(x, z, this._n);
        return dominantSurface(this.surfaceWeightsFrom(s, n.y, x, z));
    }

    /** Slope in degrees at (x, z). */
    slope(x: number, z: number): number {
        const n = this.normal(x, z, { x: 0, y: 0, z: 0 });
        return Math.acos(Math.min(1, n.y)) * 180 / Math.PI;
    }

    /** Flattest point on a grid around (x, z). */
    flattestNear(x: number, z: number, radius = 60, step = 4): { x: number; z: number } {
        let best = { x, z };
        let bestScore = Infinity;
        for (let dx = -radius; dx <= radius; dx += step) {
            for (let dz = -radius; dz <= radius; dz += step) {
                // Prefer flat, then close to the requested point.
                const score = this.slope(x + dx, z + dz) + Math.hypot(dx, dz) * 0.02;
                if (score < bestScore) {
                    bestScore = score;
                    best = { x: x + dx, z: z + dz };
                }
            }
        }
        return best;
    }

    /** A good place to start: on a gentle trail near (x, z) if there is one, else the flattest spot. */
    findSpawn(x = 0, z = 0, radius = 600, step = 8): { x: number; z: number } {
        let best: { x: number; z: number } | null = null;
        let bestDist = Infinity;
        for (let dx = -radius; dx <= radius; dx += step) {
            for (let dz = -radius; dz <= radius; dz += step) {
                const d = Math.hypot(dx, dz);
                if (d >= bestDist) continue;
                const s = this.sample(x + dx, z + dz, this._s);
                if (s.trail > 0.9 && s.valley < 0.3 && this.slope(x + dx, z + dz) < 6 && !this.isUnderwater(x + dx, z + dz)) {
                    best = { x: x + dx, z: z + dz };
                    bestDist = d;
                }
            }
        }
        return best ?? this.flattestNear(x, z);
    }

    /** Where a new game starts: the middle of the town, on the avenue (the highway). Face along `town.yaw`. */
    startPoint(): { x: number; z: number } {
        const t = this.town;
        return { x: t.x, z: t.z };
    }
}

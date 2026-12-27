import type { TerrainGenerator, TerrainSample } from '@/world/TerrainGenerator';

/**
 * Rivers run along the bottom of the river valleys: along the zero line of the valley noise, bent
 * into smaller meanders. A river has no list of its own; like the roads it is a line every point
 * can work out its distance to, so it goes on for ever and is the same in every worker.
 *
 * Water can't climb hills, so the valley floor along a river is levelled to a very smooth height
 * (`plain`) and the bed is cut into that. The water surface lies `bank` m under that floor, and
 * where a river meets a lake it takes on the lake's level.
 */
export const RiverConfig = {
    /** Half the width of the water (m): `half` ± `vary`, changing over `varyScale` m. */
    half: 12,
    vary: 5,
    varyScale: 700,
    /** How far (m) the bank wanders in and out over a few metres. */
    bites: 1.1,
    /** Deepest point of the bed under the water (m): out of your depth in the middle. */
    depth: 3.8,
    /** The valley floor stands this far above the water (m), reached this far from its edge (m). */
    bank: 2.4,
    bankWidth: 9,
    /** Height of the valley floor along a river: in the wild, in a plain, and how much it drifts over `driftScale` m. */
    wildFloor: -48,
    plainFloor: -27,
    drift: 3,
    driftScale: 9000,
    /** The land blends into that floor over this distance from the water (m). */
    reach: 150,
    /** Meanders: how far (m) the river swings off the valley's own line, and over what distance. */
    meander: 38,
    meanderScale: 420,
    /** A river rises at the foot of the mountains: gone where the land is this mountainous. */
    mountain: [0.03, 0.12] as [number, number],
    /** Narrower than this (m, half) there's no water: it peters out. */
    least: 2.5,
    /** Keeps this far from the edge of the town pad (m), and is full size this much further. */
    townGap: 20,
    townFade: 90,
    /** Roads cross on a bridge: solid ground this far (m) past the road's edge, gone by the second number. */
    deck: [2, 3.1] as [number, number],
};

/** A cross-section of a bridge, every metre along the road: the road's middle and height, its left (unit), and how much wider than `roadHalf` says each side really is there. */
export interface BridgeStation { x: number; z: number; y: number; nx: number; nz: number; wide: [number, number] }

/** One bridge, WORLD coordinates: where a road crosses a river. It bends and climbs with the road. */
export interface BridgeSpot {
    id: string;
    /** Where the middle of the road crosses the middle of the river. */
    x: number; z: number;
    /** Height of the road there, and of the water under it. */
    y: number; level: number;
    roadHalf: number;
    stations: BridgeStation[];
    /** The wall on either side (0: left): where it starts and ends, and where the water does (indices into `stations`). */
    sides: [BridgeSide, BridgeSide];
}
export interface BridgeSide { from: number; to: number; wetFrom: number; wetTo: number }

/** The middle of the side walls, past the road's edge (m): just outside the ground that carries the road. */
export const BRIDGE_WALL = 3.35;
/** Longest stretch of road a bridge can take, each way from its middle (m), and how far its walls go on over dry land. */
const REACH = 56, LANDING = 8;

/** Rivers are searched for bridges (and drawn) in squares this big (m). */
export const RIVER_TILE = 128;

/** Every bridge whose middle is in tile (tx, tz). Pure: follows the river through the tile, looking for roads over it. */
export function bridgesInTile(gen: TerrainGenerator, tx: number, tz: number, s: TerrainSample): BridgeSpot[] {
    const x0 = tx * RIVER_TILE, z0 = tz * RIVER_TILE, out: BridgeSpot[] = [];
    if (gen.riverFurther(x0 + RIVER_TILE / 2, z0 + RIVER_TILE / 2, RIVER_TILE * 0.71 + 40)) return out;
    const seen: { x: number; z: number }[] = [];
    const margin = 40, step = 3;
    const inside = (x: number, z: number, m: number) => x > x0 - m && x < x0 + RIVER_TILE + m && z > z0 - m && z < z0 + RIVER_TILE + m;
    for (let gz = 8; gz < RIVER_TILE; gz += 16) for (let gx = 8; gx < RIVER_TILE; gx += 16) {
        const start = gen.toRiver(x0 + gx, z0 + gz, 14);
        if (!start || seen.some((p) => Math.hypot(p.x - start.x, p.z - start.z) < 18)) continue;
        for (const way of [1, -1]) {
            let { x, z } = start;
            let run: { x: number; z: number }[] = [];
            for (let i = 0; i < 120; i++) {
                const on = inside(x, z, margin);
                gen.baseSample(x, z, s);
                seen.push({ x, z });
                if (on && s.deck > 0.95 && s.riverHalf > 0) run.push({ x, z });
                else {
                    if (run.length > 1) add(run);
                    run = [];
                    if (!on) break;
                }
                const f = gen.riverFlow(x, z);
                const next = gen.toRiver(x + f.x * step * way, z + f.z * step * way, 8);
                if (!next) { if (run.length > 1) add(run); break; }
                x = next.x; z = next.z;
            }
        }
    }
    return out;

    function add(run: { x: number; z: number }[]): void {
        const b = bridgeAt(gen, run[run.length >> 1], s);
        if (b && inside(b.x, b.z, 0) && !out.some((o) => Math.hypot(o.x - b.x, o.z - b.z) < 25)) out.push(b);
    }
}

/** Onto the middle of the road at (x, z), or null: no road, or not one `half` wide. */
function toRoad(gen: TerrainGenerator, x: number, z: number, s: TerrainSample, half = 0): { x: number; z: number } | null {
    for (let i = 0; i < 4; i++) {
        gen.baseSample(x, z, s);
        if (s.road < 0.3 || !s.roadWidth || (half && s.roadWidth !== half)) return null;
        if (s.roadDistance < 0.02) break;
        // Its distance grows to the right of its tangent (see baseSample).
        x -= s.roadSide * s.roadDistance * s.roadTangentZ;
        z += s.roadSide * s.roadDistance * s.roadTangentX;
    }
    return { x, z };
}

/** The bridge that carries the road near `at` over the river, or null if it takes more than a bridge (it runs along the river, or high over it). */
function bridgeAt(gen: TerrainGenerator, at: { x: number; z: number }, s: TerrainSample): BridgeSpot | null {
    // Exactly where the two middles cross.
    let m: { x: number; z: number } | null = at;
    for (let i = 0; i < 12 && m; i++) {
        m = toRoad(gen, m.x, m.z, s);
        m = m && gen.toRiver(m.x, m.z, 14);
    }
    m = m && toRoad(gen, m.x, m.z, s);
    if (!m) return null;
    const { x, z } = m;
    gen.baseSample(x, z, s);
    if (s.riverHalf <= 0 || s.river > 1.5 || s.road < 0.9) return null;
    const roadHalf = s.roadWidth, level = gen.waterSurface(x, z, s), y = gen.height(x, z);
    if (y - level > RiverConfig.bank + 1.5 || y - level < 1) return null;

    // Along the road both ways, a metre at a time.
    const tx = s.roadTangentX, tz = s.roadTangentZ;
    const walk = (way: number): BridgeStation[] => {
        const list: BridgeStation[] = [];
        let px = x, pz = z, dx = tx * way, dz = tz * way;
        for (let i = 0; i <= REACH; i++) {
            if (i) {
                const next = toRoad(gen, px + dx, pz + dz, s, roadHalf);
                if (!next) break;
                const l = Math.hypot(next.x - px, next.z - pz);
                if (l < 0.7 || l > 1.4) break;
                dx = (next.x - px) / l; dz = (next.z - pz) / l;
                px = next.x; pz = next.z;
            }
            list.push({ x: px, z: pz, y: gen.height(px, pz), nx: 0, nz: 0, wide: [1, 1] });
        }
        return list;
    };
    // The painted road isn't exactly as wide as it says where it bends: how many times as wide it is.
    const edge = (px: number, pz: number, nx: number, nz: number): number => {
        const aim = roadHalf + 1.8;
        let d = aim;
        for (let i = 0; i < 4; i++) {
            gen.baseSample(px + nx * d, pz + nz * d, s);
            d += (aim - (s.road > 0 && s.roadWidth === roadHalf ? s.roadDistance : roadHalf + 2.6)) * 0.9;
        }
        return Math.max(0.5, Math.min(2, d / aim));
    };
    const back = walk(-1), stations = [...back.slice(1).reverse(), ...walk(1)], middle = back.length - 1;
    if (stations.length < 12) return null;
    // Which way it runs: from the path itself (the road's own tangent is a few degrees off).
    stations.forEach((c, i) => {
        const p = stations[Math.max(0, i - 4)], q = stations[Math.min(stations.length - 1, i + 4)], l = Math.hypot(q.x - p.x, q.z - p.z);
        c.nx = -(q.z - p.z) / l; c.nz = (q.x - p.x) / l;
        c.wide = [edge(c.x, c.z, c.nx, c.nz), edge(c.x, c.z, -c.nx, -c.nz)];
    });

    // Each wall spans the water on its own side: a slanting river meets them at different places.
    const sides: BridgeSide[] = [];
    for (const side of [0, 1]) {
        const wet = stations.map((c) => {
            const d = (side ? -1 : 1) * (roadHalf + BRIDGE_WALL) * c.wide[side];
            gen.baseSample(c.x + c.nx * d, c.z + c.nz * d, s);
            return s.riverHalf > 0 && s.river < s.riverHalf + 0.5;
        });
        let near = -1;
        wet.forEach((w, i) => { if (w && (near < 0 || Math.abs(i - middle) < Math.abs(near - middle))) near = i; });
        if (near < 0) return null;
        let wetFrom = near, wetTo = near;
        while (wetFrom > 0 && wet[wetFrom - 1]) wetFrom--;
        while (wetTo < wet.length - 1 && wet[wetTo + 1]) wetTo++;
        const from = wetFrom - LANDING, to = wetTo + LANDING;
        if (from < 0 || to >= stations.length || wetTo - wetFrom < 5) return null;
        // On the level, and with no other road coming in through the wall.
        for (let i = from; i <= to; i++) {
            const c = stations[i], d = (side ? -1 : 1) * (roadHalf + BRIDGE_WALL) * c.wide[side];
            if (c.y - level < 1 || c.y - level > RiverConfig.bank + 3) return null;
            if (gen.baseSample(c.x + c.nx * d, c.z + c.nz * d, s).road > 0.15) return null;
        }
        sides.push({ from, to, wetFrom, wetTo });
    }
    return { id: `bridge:${Math.round(x)}:${Math.round(z)}`, x, z, y, level, roadHalf, stations, sides: [sides[0], sides[1]] };
}

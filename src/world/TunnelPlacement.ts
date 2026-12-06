import type { TerrainSample } from '@/world/TerrainGenerator';

/**
 * One tunnel bored straight through a mountain, in WORLD coordinates. Both ends are on the
 * paved road network, so a tunnel is a shortcut: through a spur a road winds around, or
 * from one road to another under a ridge.
 *
 * The floor runs in a straight, gently graded line from A to B. Along the way the tunnel is
 * either:
 *  - an open, paved cut (near the ends, where there is too little rock over the crown), or
 *  - bored (between `u0` and `u1`), where the mountain stays on top and a concrete tube
 *    forms the inside.
 *
 * `u` is the distance along the tunnel from A, `v` the sideways offset fronpm the centre line
 * (positive to the left of A→B, along n = (−dz, dx)).
 */
export interface TunnelSpot {
    id: string;
    ax: number; ay: number; az: number;
    bx: number; by: number; bz: number;
    /** Unit direction A → B (horizontal). */
    dx: number; dz: number;
    length: number;
    /** Where boring starts and ends (m from A): the two portal faces. */
    u0: number;
    u1: number;
    /** Ground above the floor on the centre line, before the tunnel, every `profileStep` m from A. */
    cover: Float32Array;
    /** Bounding box of everything the tunnel changes (cut walls included). */
    minX: number; maxX: number; minZ: number; maxZ: number;
}

export const TunnelConfig = {
    /** The world is split into cells this big; each may hold a few tunnels, kept entirely inside it. */
    cellSize: 1024,
    perCell: 3,
    /** Bore: 16 m wide, 10 m to the crown. Wide enough for two lanes, tall enough for the far chase camera. */
    halfWidth: 8,
    wallHeight: 4.5,
    height: 10,
    /** Rock over the crown where boring starts. Less than this, the tunnel is an open cut. */
    collar: 3,
    minLength: 120,
    maxLength: 900,
    /** Steepest floor (rise / run). */
    maxGrade: 0.08,
    /** Somewhere along it there must be at least this much ground above the floor: a real mountain. */
    minCover: 22,
    /** Keep the tunnel and its cut this far from the cell edges, so a point only ever needs its own cell. */
    edgeMargin: 56,
    /** Sideways reach of the tunnel's changes to the ground (cut walls, cleared verge). */
    reach: 40,
    /** Road points: scan step, how close to a road's centre line counts, and their spacing after thinning. */
    roadScanStep: 20,
    roadSnap: 8,
    roadPointSpacing: 50,
    /** Most full line checks per cell: bounds the time a cell can take (it runs on the main thread too). */
    maxLineChecks: 60,
    /** Only scan for road points where the mountains are (cheap reject for the rest of the world). */
    minMountain: 0.03,
    profileStep: 4,
    /** Away from its two ends, a tunnel keeps this far from every road (a road cut would slice it open). */
    roadClearance: 30,
    /** Length at each end allowed to run near roads: that's where it joins one. */
    roadJoin: 60,
    /** Two tunnels in one cell keep at least this far apart. */
    spacing: 70,
    /** Paved width, matching the main roads (TerrainGenerator's ROAD_HALF_WIDTH / ROAD_EDGE). */
    roadHalfWidth: 4.2,
    roadEdge: 2.5,
};

/** Samples the terrain without any tunnel (with lakes), so placement never re-enters itself. */
export type GroundAt = (x: number, z: number, out?: TerrainSample) => TerrainSample;

/** Height of the bore's ceiling above the floor at sideways offset v: vertical walls, elliptical arch. */
export function archHeight(v: number, cfg = TunnelConfig): number {
    const t = Math.min(1, Math.abs(v) / cfg.halfWidth);
    return cfg.wallHeight + (cfg.height - cfg.wallHeight) * Math.sqrt(1 - t * t);
}

/** World Y of the tunnel floor at distance u from A. */
export function floorAt(t: TunnelSpot, u: number): number {
    const k = Math.min(1, Math.max(0, u / t.length));
    return t.ay + (t.by - t.ay) * k;
}

/** Pre-tunnel ground above the floor on the centre line at distance u from A. */
export function coverAt(t: TunnelSpot, u: number, cfg = TunnelConfig): number {
    const f = Math.min(t.cover.length - 1, Math.max(0, u / cfg.profileStep));
    const i = Math.min(t.cover.length - 2, Math.floor(f));
    return t.cover[i] + (t.cover[i + 1] - t.cover[i]) * (f - i);
}

/** World (x, z) of a point given in tunnel coordinates. */
export function tunnelPoint(t: TunnelSpot, u: number, v: number): { x: number; z: number } {
    return { x: t.ax + u * t.dx - v * t.dz, z: t.az + u * t.dz + v * t.dx };
}

interface RoadPoint { x: number; z: number; y: number }

/**
 * Tunnels in one cell. Pure and seeded, like the lakes: every worker and every reload agree.
 *
 * 1. Find points on paved roads in the cell (only where there are mountains about).
 * 2. Try pairs of them, in a seeded order: a tunnel goes straight from one to the other if
 *    - the floor between them is no steeper than `maxGrade`,
 *    - the ground stays above that floor the whole way (it never comes out in mid-air),
 *    - there is at least `minCover` of mountain over it somewhere (else it's not worth a tunnel), and
 *    - it keeps clear of roads except where it joins them at its ends.
 * 3. Check that the rock covers the whole bore, sides included, between the two portals.
 */
export function tunnelsInCell(seedHash: number, groundAt: GroundAt, isWater: (x: number, z: number) => boolean,
    cx: number, cz: number, cfg = TunnelConfig): TunnelSpot[] {
    const size = cfg.cellSize, em = cfg.edgeMargin;
    const x0 = cx * size + em, z0 = cz * size + em, span = size - 2 * em;
    const s = groundAt(0, 0);

    // Cheap reject: no mountains anywhere in the cell → no tunnels.
    let mountains = false;
    for (let i = 0; i <= 4 && !mountains; i++) {
        for (let j = 0; j <= 4 && !mountains; j++) {
            if (groundAt(x0 + (span * i) / 4, z0 + (span * j) / 4, s).mountain > cfg.minMountain) mountains = true;
        }
    }
    if (!mountains) return [];

    // 1. Road points, thinned so neighbours are at least `roadPointSpacing` apart.
    const roads: RoadPoint[] = [];
    const step = cfg.roadScanStep;
    for (let z = z0; z <= z0 + span; z += step) {
        for (let x = x0; x <= x0 + span; x += step) {
            groundAt(x, z, s);
            if (s.roadDistance > cfg.roadSnap) continue;
            const p = snapToRoad(x, z, groundAt, s);
            // Snapping moves the point a little: keep it inside the margin, so the tunnel stays in this cell.
            if (!p || p.x < x0 || p.x > x0 + span || p.z < z0 || p.z > z0 + span) continue;
            if (roads.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < cfg.roadPointSpacing)) continue;
            roads.push(p);
        }
    }
    if (roads.length < 2) return [];

    // 2. Candidate pairs, quick checks first, then shuffled with the cell's seed.
    const pairs: [number, number][] = [];
    for (let i = 0; i < roads.length; i++) {
        for (let j = i + 1; j < roads.length; j++) {
            const a = roads[i], b = roads[j];
            const len = Math.hypot(b.x - a.x, b.z - a.z);
            if (len < cfg.minLength || len > cfg.maxLength) continue;
            if (Math.abs(b.y - a.y) / len > cfg.maxGrade) continue;
            // A mountain in the middle: the first thing a real tunnel needs.
            const mid = groundAt((a.x + b.x) / 2, (a.z + b.z) / 2, s).height - (a.y + b.y) / 2;
            if (mid < cfg.minCover) continue;
            pairs.push([i, j]);
        }
    }
    const order = pairs.map((p, k) => ({ p, r: hash01(cx, cz, k, seedHash) })).sort((a, b) => a.r - b.r);

    const out: TunnelSpot[] = [];
    let checks = 0;
    for (const { p: [i, j] } of order) {
        if (out.length >= cfg.perCell || checks++ >= cfg.maxLineChecks) break;
        const a = roads[i], b = roads[j];
        if (!clearLine(a, b, groundAt, cfg)) continue;
        const spot = finish(`tunnel:${cx}:${cz}:${i}:${j}`, a, b, (x, z) => groundAt(x, z, s).height, isWater, cfg);
        if (spot && out.every((o) => segmentGap(o, spot) >= cfg.spacing)) out.push(spot);
    }
    return out;
}

/** Walk down the road-distance field onto a road's centre line; null if it doesn't get there. */
function snapToRoad(x: number, z: number, groundAt: GroundAt, s: TerrainSample): RoadPoint | null {
    const e = 1.5;
    for (let i = 0; i < 4; i++) {
        const d = groundAt(x, z, s).roadDistance;
        if (d < 0.5) break;
        const gx = groundAt(x + e, z, s).roadDistance - groundAt(x - e, z, s).roadDistance;
        const gz = groundAt(x, z + e, s).roadDistance - groundAt(x, z - e, s).roadDistance;
        const g = Math.hypot(gx, gz);
        if (g < 1e-4) break;
        x -= (gx / g) * d;
        z -= (gz / g) * d;
    }
    groundAt(x, z, s);
    return s.roadDistance < 1.5 ? { x, z, y: s.height } : null;
}

/** The straight floor from a to b stays under the ground, has a mountain over it, and avoids other roads. */
function clearLine(a: RoadPoint, b: RoadPoint, groundAt: GroundAt, cfg: typeof TunnelConfig): boolean {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const s = groundAt(a.x, a.z);
    let maxCover = 0;
    for (let u = 8; u < len - 4; u += 8) {
        const k = u / len;
        groundAt(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k, s);
        const cover = s.height - (a.y + (b.y - a.y) * k);
        if (cover < -0.5) return false;
        if (u > cfg.roadJoin && u < len - cfg.roadJoin && s.roadDistance < cfg.roadClearance) return false;
        maxCover = Math.max(maxCover, cover);
    }
    return maxCover >= cfg.minCover;
}

/** Fine profile, portals and the last checks. Null if the rock doesn't cover the whole bore. */
function finish(id: string, a: RoadPoint, b: RoadPoint, h: (x: number, z: number) => number,
    isWater: (x: number, z: number) => boolean, cfg: typeof TunnelConfig): TunnelSpot | null {
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = (b.x - a.x) / length, dz = (b.z - a.z) / length;
    if (isWater(a.x, a.z) || isWater(b.x, b.z)) return null;
    const n = Math.ceil(length / cfg.profileStep) + 1;
    const cover = new Float32Array(n);
    const spot: TunnelSpot = {
        id, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, dx, dz, length, u0: 0, u1: 0, cover,
        minX: Math.min(a.x, b.x) - cfg.reach, maxX: Math.max(a.x, b.x) + cfg.reach,
        minZ: Math.min(a.z, b.z) - cfg.reach, maxZ: Math.max(a.z, b.z) + cfg.reach,
    };
    const bored = cfg.height + cfg.collar;
    let u0 = -1, u1 = -1;
    // Evenly spaced samples (the last may lie just past B), so coverAt can index them directly.
    for (let q = 0; q < n; q++) {
        const u = q * cfg.profileStep;
        const p = tunnelPoint(spot, u, 0);
        cover[q] = h(p.x, p.z) - floorAt(spot, u);
        if (cover[q] >= bored && u <= length) { if (u0 < 0) u0 = u; u1 = u; }
    }
    if (u0 < 0 || u1 - u0 < 40) return null;
    spot.u0 = u0;
    spot.u1 = u1;
    // Between the portals the rock must cover the crown on the centre line and the walls at the sides,
    // or the tube would poke out of the hillside.
    for (let u = u0; u <= u1; u += cfg.profileStep) {
        if (coverAt(spot, u, cfg) < bored - 1) return null;
        for (const side of [-1, 1]) {
            const p = tunnelPoint(spot, u, side * (cfg.halfWidth + 2));
            if (h(p.x, p.z) - floorAt(spot, u) < cfg.wallHeight + 2) return null;
        }
    }
    return spot;
}

/** Smallest distance between two tunnels' centre lines (sampled). */
function segmentGap(a: TunnelSpot, b: TunnelSpot): number {
    let best = Infinity;
    for (let u = 0; u <= a.length; u += 10) {
        const p = tunnelPoint(a, u, 0);
        const t = Math.min(b.length, Math.max(0, (p.x - b.ax) * b.dx + (p.z - b.az) * b.dz));
        const q = tunnelPoint(b, t, 0);
        best = Math.min(best, Math.hypot(p.x - q.x, p.z - q.z));
    }
    return best;
}

/** Deterministic 0..1 from integers (same family as the other placement hashes). */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x7f4a7c15);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

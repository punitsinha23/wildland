import type { TerrainSample } from '@/world/TerrainGenerator';
import { orient, overlaps, HOUSE_PICKS, type Box, type Plot, type PlotModel, type Street } from '@/world/TownLayout';

/**
 * Colonies: small groups of houses scattered over the world, each on its own flat pad beside a
 * road or trail. One short street runs from the road into the colony and ends in a turning
 * circle; the houses stand along both sides of it, facing it.
 *
 *            road ═══════════════════════════
 *                        ║ street (u, away from the road)
 *               house  ──╫──  house
 *               house  ──╫──  house
 *               house  ──╫──  house
 *                       (o)  turning circle
 *
 * Pure: a colony depends only on the seed and its cell, so every client (and the terrain worker)
 * gets the same ones. The pad is flat within `core` m of the centre and blends back to the land
 * over `blend` m; the generator marks it as `town` ground, so trees, lone houses and roadside
 * cars keep off it.
 */
export const ColonyConfig = {
    /** The world in cells this big (m); each may hold one colony. */
    cellSize: 800,
    chance: 0.8,
    /** Lines walked across each cell looking for roads, their step (m), and road-side spots tried. */
    lines: 4,
    lineStep: 6,
    tries: 8,
    /** Pads stay this share of a cell away from its edges, so neighbouring colonies never overlap. */
    margin: 0.13,
    core: 56,
    blend: 34,
    /** The street: half-width (m), the radius of the turning circle at its end, and how far (m) inside the core it ends. */
    streetHalfWidth: 3.5,
    circleRadius: 7.5,
    streetEndInset: 16,
    /** Space between the street and the house fronts (their front yards, m), deepest house (m), gap between houses (room for a driveway each, m). */
    setback: 5.5,
    depth: 20,
    gap: 7,
    /** Houses stay this far (m) inside the edge of the flat core, and this far from the turning circle. */
    coreMargin: 6,
    circleClearance: 3,
    /** Highest minus lowest ground under the pad (m), and how far the pad may sit above or below the road (m). */
    maxRelief: 9,
    maxRoadStep: 3,
    /** Not in the mountains (TerrainSample.mountain). */
    maxMountain: 0.25,
    /** Keep this far (m) from the start town's pad. */
    townClearance: 60,
    /** Parked cars: at most this many per colony, this far apart (m) along the street. */
    maxCars: 2,
    carSpacing: 14,
    /** Houses are built when a colony's centre comes within `show` m and taken down past `hide`. */
    buildings: { show: 600, hide: 720 },
};

/** One colony (WORLD). `u` runs along (ax, az), from the road into the colony; `v` across it, (az, −ax). */
export interface ColonySite {
    id: string;
    x: number; z: number;
    /** Level of the pad. */
    y: number;
    yaw: number;
    ax: number; az: number;
    /** Its street and turning circle, in the colony frame. */
    streets: Street[];
}

/** What colony placement reads: the land before colonies (lakes and the start town included). */
export interface ColonyGround {
    seedHash: number;
    sample(x: number, z: number, out: TerrainSample): TerrainSample;
    waterLevel(x: number, z: number): number;
    /** Distance (m) from (x, z) to the edge of the start town's pad (blend included); negative inside. */
    townGap(x: number, z: number): number;
}

/** The colony of one cell, if it has one. */
export function placeColonyInCell(g: ColonyGround, cx: number, cz: number, probe: TerrainSample, cfg = ColonyConfig): ColonySite | null {
    const r = (k: number) => hash01(cx, cz, k, g.seedHash);
    if (r(1) >= cfg.chance) return null;
    const size = cfg.cellSize, lo = cfg.margin, hi = 1 - cfg.margin;
    const trail = (x: number, z: number) => g.sample(x, z, probe).trail;
    // Roads and trails are thin, so look for them along a few lines across the cell, and try a
    // colony on either side of every crossing (at the verge, where `trail` is 0.5).
    const verges: [number, number][] = [];
    for (let l = 0; l < cfg.lines; l++) {
        const ox = (cx + 0.2 + 0.6 * r(20 + l * 3)) * size, oz = (cz + 0.2 + 0.6 * r(21 + l * 3)) * size;
        const angle = r(22 + l * 3) * Math.PI, dx = Math.cos(angle), dz = Math.sin(angle);
        let prevT = NaN, prevOn = false;
        for (let t = -size / 2; t <= size / 2; t += cfg.lineStep) {
            const on = trail(ox + dx * t, oz + dz * t) >= 0.5;
            if (!Number.isNaN(prevT) && on !== prevOn) {
                // Bisect to the verge between the two steps.
                let a = prevT, b = t;
                for (let i = 0; i < 6; i++) {
                    const m = (a + b) / 2;
                    if ((trail(ox + dx * m, oz + dz * m) >= 0.5) === prevOn) a = m; else b = m;
                }
                verges.push([ox + dx * (a + b) / 2, oz + dz * (a + b) / 2]);
            }
            prevT = t; prevOn = on;
        }
    }
    for (let k = 0; k < verges.length && k < cfg.tries; k++) {
        const [px, pz] = verges[k];
        let s = g.sample(px, pz, probe);
        if (s.roadWidth >= 9 || s.town > 0 || !Number.isNaN(s.tunnelFloor)) continue;
        // Away from the road: down the slope of `trail`.
        const e = 1.5;
        const gx = trail(px + e, pz) - trail(px - e, pz), gz = trail(px, pz + e) - trail(px, pz - e);
        const gl = Math.hypot(gx, gz);
        if (gl < 0.02) continue;
        const ax = -gx / gl, az = -gz / gl;
        // Back to the road's edge (fully paved / trodden), at most 10 m away.
        let edge = -1;
        for (let d = 0; d <= 10; d += 0.5) {
            if (trail(px - ax * d, pz - az * d) >= 0.98) { edge = d; break; }
        }
        if (edge < 0) continue;
        const ex = px - ax * edge, ez = pz - az * edge;
        const roadY = g.sample(ex, ez, probe).height;
        // The pad's core starts 2 m past the road's edge.
        const out = cfg.core + 2;
        const x = ex + ax * out, z = ez + az * out;
        const fx = x / size - cx, fz = z / size - cz;
        if (fx < lo || fx > hi || fz < lo || fz > hi) continue;
        if (g.townGap(x, z) < cfg.core + cfg.blend + cfg.townClearance) continue;
        // The ground under the core: dry, no other road or trail, not too uneven; the pad sits at its mean.
        let sum = 0, n = 0, min = Infinity, max = -Infinity, ok = true;
        const inner = cfg.core - 4;
        for (let dx = -inner; dx <= inner && ok; dx += 10) {
            for (let dz = -inner; dz <= inner; dz += 10) {
                if (dx * dx + dz * dz > inner * inner) continue;
                s = g.sample(x + dx, z + dz, probe);
                if (s.trail > 0.02 || s.mountain > cfg.maxMountain || s.town > 0 || !Number.isNaN(s.tunnelFloor)
                    || g.waterLevel(x + dx, z + dz) > -Infinity) { ok = false; break; }
                sum += s.height; n++;
                if (s.height < min) min = s.height;
                if (s.height > max) max = s.height;
            }
        }
        if (!ok || !n || max - min > cfg.maxRelief) continue;
        // No water anywhere on the blend either (the pad would fill a lake's shore).
        const reach = cfg.core + cfg.blend;
        for (let a = 0; a < 16 && ok; a++) {
            const t = (a / 16) * Math.PI * 2;
            if (g.waterLevel(x + Math.cos(t) * reach, z + Math.sin(t) * reach) > -Infinity) ok = false;
        }
        const y = sum / n;
        if (!ok || Math.abs(y - roadY) > cfg.maxRoadStep) continue;
        return {
            id: `colony:${cx}:${cz}`, x, z, y, yaw: Math.atan2(ax, az), ax, az,
            streets: colonyStreets(out + 2, cfg),
        };
    }
    return null;
}

/** The street from the road (`fromRoad` m behind the centre) to the turning circle, and the circle. */
export function colonyStreets(fromRoad: number, cfg = ColonyConfig): Street[] {
    const end = cfg.core - cfg.streetEndInset;
    return [
        { dir: 'u', at: 0, from: -fromRoad, to: end, halfWidth: cfg.streetHalfWidth },
        { dir: 'u', at: 0, from: end, to: end, halfWidth: cfg.circleRadius },
    ];
}

/** World (x, z) → the colony frame. */
export function toColony(c: ColonySite, x: number, z: number): { u: number; v: number } {
    const dx = x - c.x, dz = z - c.z;
    return { u: dx * c.ax + dz * c.az, v: dx * c.az - dz * c.ax };
}

/** The colony frame → world (x, z). */
export function fromColony(c: ColonySite, u: number, v: number): { x: number; z: number } {
    return { x: c.x + u * c.ax + v * c.az, z: c.z + u * c.az - v * c.ax };
}

/**
 * The houses: along both sides of the street, fronts facing it, inside the flat core, clear of
 * the turning circle and of each other. `pick(side, slot)` is a seeded 0..1 to choose models.
 */
export function colonyPlots(models: PlotModel[], pick: (side: number, slot: number) => number, cfg = ColonyConfig): Plot[] {
    const byName = new Map(models.map((m) => [m.name, m]));
    const houses = HOUSE_PICKS.map((n) => byName.get(n)).filter((m): m is PlotModel => !!m);
    const r = cfg.core - cfg.coreMargin, end = cfg.core - cfg.streetEndInset;
    const circle: Box = { u0: end - cfg.circleRadius, u1: end + cfg.circleRadius, v0: -cfg.circleRadius, v1: cfg.circleRadius };
    const placed: Box[] = [];
    const out: Plot[] = [];
    for (const side of [-1, 1]) {
        const facing = (side < 0 ? 1 : -1) as 1 | -1; // towards the street
        const near = side * (cfg.streetHalfWidth + cfg.setback);
        const fits = houses.filter((m) => orient(m, facing).depth <= cfg.depth);
        if (!fits.length) continue;
        let slot = 0, last = '';
        for (let u = -r; u < r;) {
            let done = false;
            for (let attempt = 0; attempt < 4 && !done; attempt++) {
                const m = fits[Math.floor(pick(side, slot * 4 + attempt) * fits.length)];
                if (m.name === last && attempt < 3) continue; // no twins side by side
                const o = orient(m, facing);
                const v1 = near + side * o.depth;
                const box: Box = { u0: u, u1: u + o.along, v0: Math.min(near, v1), v1: Math.max(near, v1) };
                const corners = [[box.u0, box.v0], [box.u1, box.v0], [box.u0, box.v1], [box.u1, box.v1]];
                if (!corners.every(([a, b]) => a * a + b * b < r * r)) continue;
                if (overlaps(box, circle, cfg.circleClearance) || placed.some((p) => overlaps(box, p, cfg.gap))) continue;
                placed.push(box);
                last = m.name;
                out.push({ model: m.name, u: (box.u0 + box.u1) / 2, v: (box.v0 + box.v1) / 2, du: o.along, dv: o.depth, facing, yaw: o.yaw });
                u = box.u1 + cfg.gap;
                done = true;
            }
            slot++;
            if (!done) u += 3;
        }
    }
    return out;
}

/** Where a colony's cars are parked (colony frame): at the kerb on one side of the street, `yaw` along it (0 or π). */
export function colonyCarSpots(c: ColonySite, seed: number, cfg = ColonyConfig): { u: number; v: number; yaw: number; roll: (k: number) => number }[] {
    const [cx, cz] = c.id.split(':').slice(1).map(Number);
    const r = (k: number) => hash01(cx, cz, k + 5000, seed);
    const count = 1 + Math.floor(r(1) * cfg.maxCars);
    const side = r(2) < 0.5 ? -1 : 1;
    const from = -(cfg.core - 14), to = cfg.core - cfg.streetEndInset - cfg.circleRadius - 4;
    const out: { u: number; v: number; yaw: number; roll: (k: number) => number }[] = [];
    for (let i = 0; i < 6 && out.length < count; i++) {
        const u = from + r(10 + i) * (to - from);
        if (out.some((o) => Math.abs(o.u - u) < cfg.carSpacing)) continue;
        const k = out.length;
        out.push({ u, v: side * (cfg.streetHalfWidth - 0.3), yaw: r(30 + i) < 0.5 ? 0 : Math.PI, roll: (n) => hash01(cx, cz, 6000 + k * 50 + n, seed) });
    }
    return out;
}

/** Deterministic 0..1 from integers. */
export function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x2c1b3c6d) ^ Math.imul(iz, 0x297a2d39) ^ Math.imul(salt, 0x9e3779b1) ^ 0x51ed270b;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

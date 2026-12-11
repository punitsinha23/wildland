import type { TerrainGenerator } from '@/world/TerrainGenerator';

export type HouseType = 'house1' | 'house4' | 'house5' | 'cottage';
export const HOUSE_TYPES: HouseType[] = ['house1', 'house4', 'house5', 'cottage'];

/** One house in WORLD coordinates. `yaw`: the way its front faces (0 = +Z), towards the road. */
export interface HouseSpot {
    id: string;
    type: HouseType;
    x: number;
    z: number;
    /** Base height: the lowest ground under its corners, so it never floats. */
    y: number;
    yaw: number;
}

export const HouseConfig = {
    /** The world is split into cells this big; each may hold one small group of houses. */
    cellSize: 800,
    /** Chance a cell has a group. */
    chance: 0.4,
    /** Houses per group: 1..maxPerGroup. */
    maxPerGroup: 3,
    /** Distances (m) from the road's centre to a house's centre to try (nearest first), and between neighbours. */
    setbacks: [16, 20, 25, 30],
    spacing: 17,
    /** Flat enough to build on (degrees), checked at the centre and corners. The base sits at the lowest corner. */
    maxSlope: 9,
    /** Half the footprint (m) used for the flatness check and base height (houses are ~7–11 m). */
    footprint: 5,
};

/**
 * Houses in one cell. Pure: depends only on the seed (through the generator) and the cell,
 * so every client gets the same houses, and the vegetation worker can ask the same question
 * to keep trees out of them.
 */
export function housesInCell(gen: TerrainGenerator, cx: number, cz: number, cfg = HouseConfig): HouseSpot[] {
    const seed = gen.seedHash;
    const r = (k: number) => hash01(cx, cz, k, seed);
    if (r(1) >= cfg.chance) return [];
    // 1. A point on a road somewhere in the cell (roads cover only a few % of the ground).
    let ax = 0, az = 0, found = false;
    for (let k = 0; k < 150 && !found; k++) {
        ax = (cx + 0.1 + 0.8 * r(10 + k * 2)) * cfg.cellSize;
        az = (cz + 0.1 + 0.8 * r(11 + k * 2)) * cfg.cellSize;
        found = gen.sample(ax, az).trail > 0.97;
    }
    if (!found) return lonelyFarm(gen, cx, cz, r, cfg);
    // 2. Which side of the road, and how far back: the first plot that's off the road and flat.
    const start = r(100) * Math.PI * 2;
    for (const setback of cfg.setbacks) {
        for (let d = 0; d < 12; d++) {
            const a = start + (d / 12) * Math.PI * 2;
            const nx = Math.sin(a), nz = Math.cos(a);
            const px = ax + nx * setback, pz = az + nz * setback;
            if (!buildable(gen, px, pz, cfg)) continue;
            // 3. Neighbours along the road (perpendicular to the way we stepped off it).
            const count = 1 + Math.floor(r(200) * cfg.maxPerGroup);
            const out: HouseSpot[] = [];
            const tx = nz, tz = -nx;
            for (let i = 0; i < count; i++) {
                const along = i === 0 ? 0 : (i % 2 ? 1 : -1) * Math.ceil(i / 2) * cfg.spacing;
                const hx = px + tx * along, hz = pz + tz * along;
                if (i > 0 && !buildable(gen, hx, hz, cfg)) continue;
                const type = HOUSE_TYPES[Math.floor(r(300 + i) * HOUSE_TYPES.length)];
                out.push({ id: `house:${cx}:${cz}:${i}`, type, x: hx, z: hz, y: baseHeight(gen, hx, hz, cfg), yaw: a + Math.PI });
            }
            return out;
        }
    }
    return [];
}

/** No road in this cell: maybe a single farmhouse on the flattest spot we can find. */
function lonelyFarm(gen: TerrainGenerator, cx: number, cz: number, r: (k: number) => number, cfg: typeof HouseConfig): HouseSpot[] {
    if (r(500) > 0.5) return [];
    for (let k = 0; k < 30; k++) {
        const x = (cx + 0.15 + 0.7 * r(510 + k * 2)) * cfg.cellSize, z = (cz + 0.15 + 0.7 * r(511 + k * 2)) * cfg.cellSize;
        if (!buildable(gen, x, z, cfg)) continue;
        return [{ id: `house:${cx}:${cz}:0`, type: 'cottage', x, z, y: baseHeight(gen, x, z, cfg), yaw: r(520) * Math.PI * 2 }];
    }
    return [];
}

/** Every house whose plot comes within `margin` m of (x, z) WORLD. For keeping trees and grass out. */
export function housesNear(gen: TerrainGenerator, x: number, z: number, margin: number, cfg = HouseConfig): HouseSpot[] {
    const reach = margin + cfg.setbacks[cfg.setbacks.length - 1] + cfg.spacing * cfg.maxPerGroup;
    const out: HouseSpot[] = [];
    const c0x = Math.floor((x - reach) / cfg.cellSize), c1x = Math.floor((x + reach) / cfg.cellSize);
    const c0z = Math.floor((z - reach) / cfg.cellSize), c1z = Math.floor((z + reach) / cfg.cellSize);
    for (let cz = c0z; cz <= c1z; cz++) {
        for (let cx = c0x; cx <= c1x; cx++) {
            for (const h of housesInCell(gen, cx, cz, cfg)) if (Math.hypot(h.x - x, h.z - z) < margin + cfg.footprint * 1.5) out.push(h);
        }
    }
    return out;
}

function buildable(gen: TerrainGenerator, x: number, z: number, cfg: typeof HouseConfig): boolean {
    const f = cfg.footprint;
    for (const [dx, dz] of [[0, 0], [f, f], [-f, f], [f, -f], [-f, -f]]) {
        const s = gen.sample(x + dx, z + dz);
        if (s.trail > 0.05 || s.valley > 0.5 || s.mountain > 0.1) return false; // not on the road, in a river or up a mountain
        if (s.town > 0) return false; // the town lays out its own buildings
        if (s.height < gen.waterLevel(x + dx, z + dz)) return false; // never in a lake
        if (gen.slope(x + dx, z + dz) > cfg.maxSlope) return false;
    }
    return true;
}

function baseHeight(gen: TerrainGenerator, x: number, z: number, cfg: typeof HouseConfig): number {
    const f = cfg.footprint;
    let min = Infinity;
    for (const [dx, dz] of [[0, 0], [f, f], [-f, f], [f, -f], [-f, -f]]) min = Math.min(min, gen.height(x + dx, z + dz));
    return min - 0.15;
}

/** Deterministic 0..1 from integers (same family as the other placement hashes). */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1) ^ 0x4f1bbcdc;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

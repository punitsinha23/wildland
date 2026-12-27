import type { TerrainSample } from '@/world/TerrainGenerator';

/** One lake in WORLD coordinates. */
export interface LakeSpot {
    id: string;
    /** Centre of the (round) basin. */
    x: number;
    z: number;
    /** Outer radius (m): the shore ring sampled when the lake was placed. */
    radius: number;
    /** WORLD Y of the flat water surface. */
    level: number;
    /** How far the deepest point of the bed is below `level` (m). */
    depth: number;
    /** A river runs through it (or right past): the two share a level. */
    onRiver?: boolean;
}

/** Samples the terrain *before* lake carving (so placement never re-enters itself). */
export type BaseSampleAt = (x: number, z: number, out?: TerrainSample) => TerrainSample;

/** A size of lake: how often it's picked, how big and deep, and where it may sit. */
export interface LakeSize {
    name: 'pond' | 'lake' | 'big';
    share: number;
    radius: [number, number];
    depth: [number, number];
    /** How strongly it must be in a river valley (0 = any flat ground, e.g. a meadow pond). */
    minValley: number;
    /** Reject a site whose centre is this far above its shore: that would carve a crater. */
    maxDrop: number;
}

export const LakeConfig = {
    /**
     * The world is split into cells this big; each may hold one lake. With three sizes and
     * ponds allowed on any flat ground, that's roughly one body of water per km², so you
     * pass water every minute or two of driving.
     */
    cellSize: 800,
    /** Chance a cell has a lake. */
    chance: 0.85,
    /** Candidate sites tried inside a cell (each with its own size), first that fits wins. */
    candidates: 10,
    /**
     * Tiny ponds in meadows, ordinary lakes in valleys, and now and then a really big one
     * (only in the widest valleys, where the ground is flat enough to hold it).
     */
    sizes: [
        { name: 'pond', share: 0.45, radius: [16, 40], depth: [1.5, 3.5], minValley: 0, maxDrop: 5 },
        { name: 'lake', share: 0.4, radius: [60, 140], depth: [4, 10], minValley: 0.35, maxDrop: 16 },
        { name: 'big', share: 0.15, radius: [170, 260], depth: [8, 16], minValley: 0.45, maxDrop: 24 },
    ] as LakeSize[],
    /** Smallest and largest radius over all sizes (for search ranges and tests). */
    radiusMin: 16,
    radiusMax: 260,
    /** Water surface sits this far below the lowest point of the shore ring, so it always holds. */
    lip: 1.5,
    /** Never on a trail or up a mountain. */
    maxMountain: 0.15,
    maxTrail: 0.05,
    /** Points sampled around the shore (and just outside it) when choosing the water level. */
    ringSamples: 16,
};

/** How far past the shore the carved bowl blends back into untouched terrain. */
export const LAKE_CARVE_REACH = 1.15;

/** The size class a lake of this radius belongs to. */
export function lakeSize(radius: number, cfg = LakeConfig): LakeSize {
    return cfg.sizes.find((z) => radius <= z.radius[1]) ?? cfg.sizes[cfg.sizes.length - 1];
}

/**
 * Lakes in one cell. Pure and seeded: the same seed and cell always give the same lakes, so
 * the terrain (and the water drawn over it) is identical in every worker and on every reload.
 *
 * The water level is set below the whole shore ring, and the bed is carved as a smooth bowl
 * down to `level - depth` at the centre. That guarantees two things without a solid water
 * collider: the water plane is always contained by the ground, and the truck's wheels follow
 * the real lake bed underneath it.
 *
 * A lake (with its carve) always stays inside its own cell, so lakes never overlap.
 */
export function lakesInCell(seedHash: number, sampleAt: BaseSampleAt, cx: number, cz: number,
    cfg = LakeConfig): LakeSpot[] {
    const r = (k: number) => hash01(cx, cz, k, seedHash);
    if (r(1) >= cfg.chance) return [];

    // The cell picks its size first and tries hard to fit it; only if no site works does it
    // settle for a pond (ponds fit almost anywhere, so otherwise they'd crowd out the lakes).
    const totalShare = cfg.sizes.reduce((a, z) => a + z.share, 0);
    let pick = r(2) * totalShare, wanted = cfg.sizes[0];
    for (const z of cfg.sizes) { if ((pick -= z.share) <= 0) { wanted = z; break; } }
    const tries = wanted === cfg.sizes[0] ? [wanted] : [wanted, cfg.sizes[0]];
    for (let attempt = 0; attempt < tries.length * cfg.candidates; attempt++) {
        const size = tries[Math.floor(attempt / cfg.candidates)];
        const k = attempt;
        const radius = size.radius[0] + r(30 + k) * (size.radius[1] - size.radius[0]);
        // Keep the whole carved basin inside this cell, so neighbouring lakes never overlap.
        const margin = Math.min(0.49, (radius * LAKE_CARVE_REACH) / cfg.cellSize + 0.01);
        const x = (cx + margin + (1 - 2 * margin) * r(10 + k * 2)) * cfg.cellSize;
        const z = (cz + margin + (1 - 2 * margin) * r(11 + k * 2)) * cfg.cellSize;
        const centre = sampleAt(x, z);
        if (centre.trail > cfg.maxTrail || centre.mountain > cfg.maxMountain || centre.valley < size.minValley) continue;

        // Sample the shore AND the edge of the carve blend: both must end up above the water,
        // otherwise a dry depression would sit outside the visible disc.
        const wet = (s: TerrainSample) => s.riverHalf > 0 && s.river - s.riverHalf < 14;
        const riverLevel = centre.riverLevel;
        let minRing = Infinity, maxTrail = 0, onRiver = wet(centre) || (centre.riverHalf > 0 && centre.river - centre.riverHalf < radius);
        for (const ring of [radius, radius * LAKE_CARVE_REACH]) {
            for (let n = 0; n < cfg.ringSamples; n++) {
                const a = (n / cfg.ringSamples) * Math.PI * 2;
                const s = sampleAt(x + Math.cos(a) * ring, z + Math.sin(a) * ring);
                minRing = Math.min(minRing, s.height);
                maxTrail = Math.max(maxTrail, s.trail);
                if (wet(s)) onRiver = true;
            }
        }
        if (centre.height - minRing > size.maxDrop) continue;
        if (maxTrail > 0.5) continue; // a trail runs through it: the road would end in water

        const depth = size.depth[0] + r(40 + k) * (size.depth[1] - size.depth[0]);
        // Below the lowest point of the rim: the disc edge is always buried, never floating.
        const lip = Math.min(cfg.lip, depth * 0.4);
        // On a river: the river's level, if the shore can hold that.
        if (onRiver && Math.min(centre.height, minRing) < riverLevel + 0.6) continue;
        const level = onRiver ? riverLevel : Math.min(centre.height, minRing) - lip;
        return [{ id: `lake:${cx}:${cz}`, x, z, radius, level, depth, ...(onRiver ? { onRiver } : {}) }];
    }
    return [];
}

/** Deterministic 0..1 from integers (same family as the other placement hashes). */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

import { housesNear } from '@/world/HousePlacement';
import { plannedTrees } from '@/world/SettlementPlan';
import { newTerrainSample, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';

/** What kind of thing grows at a spot. The renderer picks a concrete model per category. */
export const VegCategory = { Broadleaf: 0, Conifer: 1, Bare: 2, Rock: 3, Log: 4 } as const;
export type VegCategory = (typeof VegCategory)[keyof typeof VegCategory];

/**
 * Per instance, 8 floats: category, pick (0..1, chooses the model variant), x, y, z
 * (x, z relative to the chunk corner; y = world height), rotation about Y, size in metres
 * (trees: height, props: largest side), keep (0..1, compared with the tree-density setting).
 */
export const VEG_STRIDE = 8;

/** How thick the solid part of a tree's trunk is (radius, m), for a tree this tall: as thick as its bark looks. */
export const trunkRadius = (height: number) => Math.min(0.45, Math.max(0.15, height * 0.021));

/** Integer hash → 0..1. Deterministic per world cell, so the same tree is always in the same place. */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const smooth = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

/**
 * Decide every tree, rock and log in one chunk. Candidates sit on world-aligned grids, each
 * cell owned by exactly one chunk (by the cell's corner), so neighbouring chunks never place
 * the same thing twice and the result doesn't depend on chunk LOD or loading order.
 */
/** No vegetation within this distance (m) of a house's centre (houses are up to ~17 m long). */
const HOUSE_CLEARANCE = 13;
/** Share of trees, rocks and logs left out in a full plain. */
const PLAINS_THINNING = 0.5;
/** On the town pad: weight 1 in the core (nothing grows), falling to 0 where it blends into the land. */
const TOWN_CLEARING = 1.6;

export function placeVegetation(gen: TerrainGenerator, cx: number, cz: number, size: number): Float32Array {
    const out: number[] = [];
    const x0 = cx * size, z0 = cz * size;
    const s: TerrainSample = newTerrainSample();
    const n = { x: 0, y: 1, z: 0 };
    const w = { grass: 0, dirt: 0, rock: 0, mud: 0 };
    const seed = gen.seedHash;
    // Houses near this chunk: no trees, rocks or logs inside or right against them.
    const houses = housesNear(gen, x0 + size / 2, z0 + size / 2, size * 0.75);
    const clearOfHouses = (wx: number, wz: number) => houses.every((h) => Math.hypot(wx - h.x, wz - h.z) > HOUSE_CLEARANCE);

    const grid = (cell: number, salt: number, fn: (wx: number, wz: number, r: (k: number) => number) => void) => {
        for (let ix = Math.ceil(x0 / cell); ix * cell < x0 + size; ix++) {
            for (let iz = Math.ceil(z0 / cell); iz * cell < z0 + size; iz++) {
                const r = (k: number) => hash01(ix, iz, salt * 16 + k, seed);
                const wx = ix * cell + r(0) * cell, wz = iz * cell + r(1) * cell;
                if (houses.length && !clearOfHouses(wx, wz)) continue;
                fn(wx, wz, r);
            }
        }
    };
    const look = (wx: number, wz: number): boolean => {
        gen.sample(wx, wz, s);
        gen.normal(wx, wz, n);
        gen.surfaceWeightsFrom(s, n.y, wx, wz, w);
        // Nothing grows in a lake: the lake bed is below the water surface there.
        return s.height >= gen.waterLevel(wx, wz);
    };
    /** Plains have half the trees; the town has none in its core and few where it blends into the land. */
    const thinned = (r: (k: number) => number) => r(12) < s.plains * PLAINS_THINNING || r(13) < s.town * TOWN_CLEARING;
    const push = (cat: number, pick: number, wx: number, wz: number, sink: number, rot: number, sz: number, keep: number) =>
        out.push(cat, pick, wx - x0, s.height - sink, wz - z0, rot, sz, keep);

    // Trees: 7 m grid. Dense in forest patches, sparse in meadows; conifers take over higher up.
    grid(7, 1, (wx, wz, r) => {
        const forest = gen.forest(wx, wz);
        if (r(2) > 0.035 + 0.5 * forest) return;
        if (!look(wx, wz) || thinned(r)) return;
        if (s.trail > 0.08 || w.mud > 0.3 || w.rock > 0.45 || n.y < 0.85 || s.height > 330) return;
        if (s.valley > 0.85 && r(3) > 0.3) return;
        const coniferChance = Math.min(0.95, 0.12 + smooth(30, 190, s.height) * 0.8 + s.mountain * 0.6);
        const roll = r(4);
        let cat: number = VegCategory.Broadleaf, height = 10 + r(5) * 6;
        // A dying world: about a quarter of the trees are dead (more up high and in the plains).
        if (roll < 0.22 + 0.08 * smooth(60, 200, s.height) + 0.1 * s.plains) { cat = VegCategory.Bare; height = 9 + r(5) * 5; }
        else if (roll < coniferChance) { cat = VegCategory.Conifer; height = 13 + r(5) * 8; }
        push(cat, r(6), wx, wz, 0.15, r(7) * Math.PI * 2, height, r(8));
    });

    // Rocks: 10 m grid. Many on rocky ground and in the mountains, a few everywhere else.
    grid(10, 2, (wx, wz, r) => {
        const quick = 0.02 + 0.08 * gen.forest(wx, wz);
        if (r(2) > 0.65) return; // cheap early-out before sampling
        if (!look(wx, wz) || thinned(r)) return;
        const density = quick + 0.6 * w.rock + 0.15 * s.mountain + 0.04 * s.valley;
        if (r(3) > density || s.trail > 0.3 || w.mud > 0.4) return;
        const big = w.rock > 0.4 || s.mountain > 0.2;
        const sz = 0.5 + Math.pow(r(4), 3) * (big ? 4.5 : 2.2);
        push(VegCategory.Rock, r(5), wx, wz, 0.1 * sz, r(6) * Math.PI * 2, sz, r(7));
    });

    // Fallen logs: 16 m grid, only in forests.
    grid(16, 3, (wx, wz, r) => {
        const forest = gen.forest(wx, wz);
        if (r(2) > 0.12 * forest) return;
        if (!look(wx, wz) || thinned(r)) return;
        if (s.trail > 0.1 || n.y < 0.9 || w.mud > 0.3) return;
        push(VegCategory.Log, r(3), wx, wz, 0.05, r(4) * Math.PI * 2, 3 + r(5) * 2.5, r(6));
    });

    // The trees people planted: along the town's avenue and in the yards (always there: keep = 0).
    for (const t of plannedTrees(gen, x0, z0, size)) {
        gen.sample(t.x, t.z, s);
        push(VegCategory.Broadleaf, t.pick, t.x, t.z, 0.12, t.pick * 57, t.height, 0);
    }

    return new Float32Array(out);
}

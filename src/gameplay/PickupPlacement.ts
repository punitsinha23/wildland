import type { TerrainGenerator } from '@/world/TerrainGenerator';
import { GameplayConfig } from '@/config/GameplayConfig';

/** Seeded pickups. Fuel and repair can be carried in the inventory; rifles and grenades arm the truck. */
export type PickupType = 'fuel' | 'repair' | 'gun' | 'grenade';

/** One pickup spot in WORLD coordinates. `id` is stable: same seed + same cell → same id. */
export interface PickupSpot {
    id: string;
    type: PickupType;
    x: number;
    z: number;
    /** Ground height at (x, z). */
    y: number;
}

type Config = typeof GameplayConfig.pickups;

/**
 * Pickups in one cell of the pickup grid. Pure: depends only on the seed (through the
 * generator), the cell and the spawn point, so every client (and a server) gets the same
 * cans in the same places, and a cell can be rebuilt any time it comes back into view.
 */
export function pickupsInCell(gen: TerrainGenerator, cx: number, cz: number, spawnX: number, spawnZ: number,
    cfg: Config = GameplayConfig.pickups): PickupSpot[] {
    const out: PickupSpot[] = [];
    const size = cfg.cellSize;
    const seed = gen.seedHash;
    const dist = Math.hypot((cx + 0.5) * size - spawnX, (cz + 0.5) * size - spawnZ);
    const far = smoothstep(cfg.scarcityStart, cfg.scarcityEnd, dist);

    const tryPlace = (type: PickupType, salt: number, chance: number) => {
        if (hash01(cx, cz, salt, seed) >= chance) return;
        // Several candidate spots in the cell (away from its edges so neighbours don't bunch up);
        // keep the best one you can actually reach, preferring trails and flat ground.
        let best: PickupSpot | null = null;
        let bestScore = -Infinity;
        for (let k = 0; k < cfg.candidates; k++) {
            const x = (cx + 0.1 + 0.8 * hash01(cx, cz, salt + 1 + k * 2, seed)) * size;
            const z = (cz + 0.1 + 0.8 * hash01(cx, cz, salt + 2 + k * 2, seed)) * size;
            const slope = gen.slope(x, z);
            if (slope > cfg.maxSlope) continue;
            const smp = gen.sample(x, z);
            const score = smp.trail * cfg.trailPreference - slope / cfg.maxSlope;
            if (score > bestScore) {
                bestScore = score;
                best = { id: `${type}:${cx}:${cz}`, type, x, z, y: smp.height };
            }
        }
        if (best) out.push(best);
    };

    tryPlace('fuel', 11, cfg.fuelChanceNear + (cfg.fuelChanceFar - cfg.fuelChanceNear) * far);
    tryPlace('repair', 101, cfg.repairChance);
    tryPlace('gun', 211, cfg.gunChanceNear + (cfg.gunChanceFar - cfg.gunChanceNear) * far);
    tryPlace('grenade', 307, cfg.grenadeChance);
    return out;
}

/** Deterministic 0..1 from integers (same family of hash as vegetation placement). */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

function smoothstep(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

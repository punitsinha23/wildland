import type { TerrainGenerator } from '@/world/TerrainGenerator';
import { GameplayConfig } from '@/config/GameplayConfig';
import { FoundWeapons } from '@/config/FoundWeapons';
import { FOUND_GUN_IDS, type FoundGunId } from '@/config/OnFootConfig';
import { AMMO_TYPES, type AmmoType } from '@/config/Ammo';

/**
 * Seeded pickups. Fuel and repair can be carried in the inventory; the found guns are for your hands.
 * A box of ammo is one of four kinds: `gun` is rifle rounds (its old name, kept so saved games and
 * rivals still know it), then pistol rounds, shotgun shells and sniper rounds.
 */
export type PickupType = 'fuel' | 'repair' | 'gun' | 'pistolAmmo' | 'shells' | 'sniperAmmo' | 'grenade' | FoundGunId;

/** The pickup for each kind of ammo, and back. */
export const AMMO_PICKUP: Record<AmmoType, 'gun' | 'pistolAmmo' | 'shells' | 'sniperAmmo'> = { rifle: 'gun', pistol: 'pistolAmmo', shells: 'shells', sniper: 'sniperAmmo' };
export const AMMO_PICKUPS: readonly PickupType[] = AMMO_TYPES.map((t) => AMMO_PICKUP[t]);
export type AmmoPickup = 'gun' | 'pistolAmmo' | 'shells' | 'sniperAmmo';
export function isAmmoPickup(type: PickupType | string): type is AmmoPickup { return AMMO_PICKUPS.includes(type as PickupType); }
export function ammoOfPickup(type: AmmoPickup): AmmoType;
export function ammoOfPickup(type: PickupType | string): AmmoType | null;
export function ammoOfPickup(type: PickupType | string): AmmoType | null {
    return AMMO_TYPES.find((t) => AMMO_PICKUP[t] === type) ?? null;
}

/** Which kind a box of ammo is (`which`: random 0..1); towns have more of the rarer kinds. */
export function ammoKind(which: number, town: boolean, cfg = GameplayConfig.pickups.ammoKinds): AmmoType {
    const shares = town ? cfg.town : cfg.wild;
    let pick = which * AMMO_TYPES.reduce((sum, t) => sum + shares[t], 0);
    return AMMO_TYPES.find((t) => (pick -= shares[t]) < 0) ?? 'rifle';
}

/** The guns lying in the world (no melee weapons yet). */
const WORLD_GUNS = FOUND_GUN_IDS.filter((id) => FoundWeapons[id].kind !== 'melee');

/** Ammo, or a gun in its place: `chance` and `which` are random numbers 0..1; `town`: in a town or colony. */
export function ammoOrGun(chance: number, which: number, town: boolean, cfg = GameplayConfig.pickups.foundGuns): PickupType {
    if (chance >= (town ? cfg.share : cfg.wildShare)) return 'gun';
    const weight = (id: typeof WORLD_GUNS[number]) => {
        const weapon = FoundWeapons[id];
        // Town armories are a little more likely to contain specialist rifles and machine guns.
        const townBonus = town && (weapon.kind === 'sniper' || id === 'groza' || id === 'm249') ? 1.5 : 1;
        return weapon.share * townBonus;
    };
    let pick = which * WORLD_GUNS.reduce((sum, id) => sum + weight(id), 0);
    return WORLD_GUNS.find((id) => (pick -= weight(id)) < 0) ?? WORLD_GUNS[0];
}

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
    cfg: Config = GameplayConfig.pickups, abundance = 1): PickupSpot[] {
    const out: PickupSpot[] = [];
    const size = cfg.cellSize;
    const seed = gen.seedHash;
    const dist = Math.hypot((cx + 0.5) * size - spawnX, (cz + 0.5) * size - spawnZ);
    const far = smoothstep(cfg.scarcityStart, cfg.scarcityEnd, dist);

    // At most one pickup per cell: first whether there is one, then which kind (by share).
    // Difficulty (`abundance`) only thins them out or adds more: the ones left stay where they were.
    // Towns and colonies: something in nearly every cell, often a gun.
    const town = gen.sample((cx + 0.5) * size, (cz + 0.5) * size).town > 0.3;
    const chance = (town ? cfg.foundGuns.townChance : cfg.itemChanceNear + (cfg.itemChanceFar - cfg.itemChanceNear) * far) * abundance;
    if (hash01(cx, cz, 7, seed) >= chance) return out;
    const shares = Object.entries(cfg.itemShares) as [PickupType, number][];
    let pick = hash01(cx, cz, 13, seed) * shares.reduce((sum, [, w]) => sum + w, 0);
    let type = shares[shares.length - 1][0];
    for (const [t, w] of shares) {
        if (pick < w) { type = t; break; }
        pick -= w;
    }
    if (town && hash01(cx, cz, 15, seed) < cfg.foundGuns.armed) type = 'gun';
    // Several candidate spots in the cell (away from its edges so neighbours don't bunch up);
    // keep the best one you can actually reach, preferring trails and flat ground.
    let best: PickupSpot | null = null;
    let bestScore = -Infinity;
    for (let k = 0; k < cfg.candidates; k++) {
        const x = (cx + 0.1 + 0.8 * hash01(cx, cz, 20 + k * 2, seed)) * size;
        const z = (cz + 0.1 + 0.8 * hash01(cx, cz, 21 + k * 2, seed)) * size;
        const slope = gen.slope(x, z);
        if (slope > cfg.maxSlope) continue;
        const smp = gen.sample(x, z);
        if (smp.height < gen.waterLevel(x, z)) continue; // not in a lake
        // In a town cell, on the town itself (its streets), not in the fields around it.
        const score = smp.trail * cfg.trailPreference - slope / cfg.maxSlope + (town ? smp.town * 4 : 0);
        if (score > bestScore) {
            bestScore = score;
            // (The id keeps the first kind, so saved games still know what was taken.)
            // (The id keeps 'gun' for every box of ammo: saved games still know what was taken.)
            let kind = type === 'gun' ? ammoOrGun(hash01(cx, cz, 17, seed), hash01(cx, cz, 19, seed), town, cfg.foundGuns) : type;
            if (kind === 'gun') kind = AMMO_PICKUP[ammoKind(hash01(cx, cz, 23, seed), town, cfg.ammoKinds)];
            best = { id: `${type}:${cx}:${cz}`, type: kind, x, z, y: smp.height };
        }
    }
    if (best) out.push(best);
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

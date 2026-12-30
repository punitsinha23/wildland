import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import { GameplayConfig } from '@/config/GameplayConfig';
import { FoundWeapons } from '@/config/FoundWeapons';
import { FOUND_GUN_IDS, type FoundGunId, type LooseGunId } from '@/config/OnFootConfig';
import { housesNear } from '@/world/HousePlacement';
import { AMMO_TYPES, type AmmoType } from '@/config/Ammo';

/**
 * Seeded pickups. Fuel and repair can be carried in the inventory; the found guns are for your hands.
 * A box of ammo is one of four kinds: `gun` is rifle rounds (its old name, kept so saved games and
 * rivals still know it), then pistol rounds, shotgun shells and sniper rounds.
 */
export type PickupType = 'fuel' | 'repair' | 'gun' | 'pistolAmmo' | 'shells' | 'sniperAmmo' | 'grenade' | 'bone' | LooseGunId;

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

/** The guns lying in the world where ammo would be (melee weapons have their own places: see meleeItem). */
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
    const item = cellItem(gen, cx, cz, spawnX, spawnZ, cfg, abundance), ammo = extraAmmo(gen, cx, cz, spawnX, spawnZ, cfg, abundance);
    if (item) out.push(item);
    if (ammo) out.push(ammo);
    const melee = meleeItem(gen, cx, cz, cfg, abundance);
    if (melee) out.push(melee);
    const gun = houseGun(gen, cx, cz, cfg, abundance);
    if (gun) out.push(gun);
    return out;
}

/** Which melee weapon lies in this kind of place (`which`: random 0..1). */
export function meleeKind(which: number, place: keyof Config['melee']['kinds'], cfg: Config['melee'] = GameplayConfig.pickups.melee): FoundGunId {
    const shares = Object.entries(cfg.kinds[place]) as [FoundGunId, number][];
    let pick = which * shares.reduce((sum, [, w]) => sum + w, 0);
    return (shares.find(([, w]) => (pick -= w) < 0) ?? shares[0])[0];
}

/** A gun behind a house out in the country (its own id and spot, so nothing else in the world changes for it). */
function houseGun(gen: TerrainGenerator, cx: number, cz: number, cfg: Config, abundance: number): PickupSpot | null {
    const seed = gen.seedHash, size = cfg.cellSize, mx = (cx + 0.5) * size, mz = (cz + 0.5) * size;
    if (hash01(cx, cz, 81, seed) >= cfg.foundGuns.house * abundance || gen.sample(mx, mz).town > 0.3) return null;
    const house = housesNear(gen, mx, mz, size * 0.75).find((h) => Math.floor(h.x / size) === cx && Math.floor(h.z / size) === cz);
    if (!house) return null;
    const a = house.yaw + Math.PI + (hash01(cx, cz, 85, seed) - 0.5) * 1.6, x = house.x + Math.sin(a) * cfg.melee.yard, z = house.z + Math.cos(a) * cfg.melee.yard;
    const y = gen.sample(x, z).height;
    if (y < gen.waterLevel(x, z) || gen.slope(x, z) > cfg.maxSlope) return null;
    return { id: `house:${cx}:${cz}`, type: ammoOrGun(0, hash01(cx, cz, 83, seed), false, cfg.foundGuns), x, z, y };
}

/**
 * A melee weapon, where you'd expect one: kitchen things beside a house, tools in a colony, a bit of
 * everything in town. Its own id and spot, so nothing else in the world changes for it.
 */
function meleeItem(gen: TerrainGenerator, cx: number, cz: number, cfg: Config, abundance: number): PickupSpot | null {
    const seed = gen.seedHash, m = cfg.melee, roll = hash01(cx, cz, 61, seed), which = hash01(cx, cz, 63, seed);
    if (roll >= Math.max(m.town, m.colony, m.house, m.wild) * abundance) return null;
    const size = cfg.cellSize, mx = (cx + 0.5) * size, mz = (cz + 0.5) * size;
    const id = `melee:${cx}:${cz}`;
    if (gen.sample(mx, mz).town > 0.3) {
        const place = Math.hypot(mx - gen.town.x, mz - gen.town.z) < TownConfig.core + TownConfig.blend ? 'town' : 'colony';
        if (roll >= m[place] * abundance) return null;
        const at = bestSpot(gen, cx, cz, true, cfg, 70);
        return at && { id, type: meleeKind(which, place, m), ...at };
    }
    if (roll < m.house * abundance) {
        // Beside a house of this cell: out in the yard, on the side of its front.
        const house = housesNear(gen, mx, mz, size * 0.75).find((h) => Math.floor(h.x / size) === cx && Math.floor(h.z / size) === cz);
        if (house) {
            const a = house.yaw + (hash01(cx, cz, 65, seed) - 0.5) * 1.6, x = house.x + Math.sin(a) * m.yard, z = house.z + Math.cos(a) * m.yard, y = gen.sample(x, z).height;
            if (y >= gen.waterLevel(x, z) && gen.slope(x, z) <= cfg.maxSlope) return { id, type: meleeKind(which, 'house', m), x, z, y };
        }
    }
    if (roll >= m.wild * abundance) return null;
    const at = bestSpot(gen, cx, cz, false, cfg, 70);
    return at && { id, type: meleeKind(which, 'wild', m), ...at };
}

/** How likely a cell has an item, and whether it's in a town or colony. */
function cellChance(gen: TerrainGenerator, cx: number, cz: number, spawnX: number, spawnZ: number, cfg: Config): { town: boolean; wild: number } {
    const size = cfg.cellSize, dist = Math.hypot((cx + 0.5) * size - spawnX, (cz + 0.5) * size - spawnZ);
    const far = smoothstep(cfg.scarcityStart, cfg.scarcityEnd, dist);
    return { town: gen.sample((cx + 0.5) * size, (cz + 0.5) * size).town > 0.3, wild: cfg.itemChanceNear + (cfg.itemChanceFar - cfg.itemChanceNear) * far };
}

/** A box of ammo besides the cell's item (its own id and spot, so nothing else in the world changes for it). */
function extraAmmo(gen: TerrainGenerator, cx: number, cz: number, spawnX: number, spawnZ: number, cfg: Config, abundance: number): PickupSpot | null {
    const seed = gen.seedHash, roll = hash01(cx, cz, 41, seed);
    if (roll >= Math.max(cfg.extraAmmo.town, cfg.extraAmmo.wild) * abundance) return null; // (cheap: most cells end here)
    const { town, wild } = cellChance(gen, cx, cz, spawnX, spawnZ, cfg);
    if (roll >= (town ? cfg.extraAmmo.town : wild * cfg.extraAmmo.wild) * abundance) return null;
    const at = bestSpot(gen, cx, cz, town, cfg, 50);
    return at && { id: `ammo:${cx}:${cz}`, type: AMMO_PICKUP[ammoKind(hash01(cx, cz, 43, seed), town, cfg.ammoKinds)], ...at };
}

function cellItem(gen: TerrainGenerator, cx: number, cz: number, spawnX: number, spawnZ: number, cfg: Config, abundance: number): PickupSpot | null {
    const seed = gen.seedHash;
    // At most one per cell: first whether there is one, then which kind (by share).
    // Difficulty (`abundance`) only thins them out or adds more: the ones left stay where they were.
    // Towns and colonies: something in nearly every cell, often a gun.
    const { town, wild } = cellChance(gen, cx, cz, spawnX, spawnZ, cfg);
    if (hash01(cx, cz, 7, seed) >= (town ? cfg.foundGuns.townChance : wild) * abundance) return null;
    const shares = Object.entries(cfg.itemShares) as [PickupType, number][];
    let pick = hash01(cx, cz, 13, seed) * shares.reduce((sum, [, w]) => sum + w, 0);
    let type = shares[shares.length - 1][0];
    for (const [t, w] of shares) {
        if (pick < w) { type = t; break; }
        pick -= w;
    }
    if (town && hash01(cx, cz, 15, seed) < cfg.foundGuns.armed) type = 'gun';
    const at = bestSpot(gen, cx, cz, town, cfg, 20);
    if (!at) return null;
    // (The id keeps the first kind, and 'gun' for every box of ammo, so saved games still know what was taken.)
    let kind = type === 'gun' ? ammoOrGun(hash01(cx, cz, 17, seed), hash01(cx, cz, 19, seed), town, cfg.foundGuns) : type;
    if (kind === 'gun') kind = AMMO_PICKUP[ammoKind(hash01(cx, cz, 23, seed), town, cfg.ammoKinds)];
    return { id: `${type}:${cx}:${cz}`, type: kind, ...at };
}

/**
 * Several candidate spots in the cell (away from its edges so neighbours don't bunch up): the best one
 * you can actually reach, preferring trails and flat ground. `salt`: which set of spots.
 */
function bestSpot(gen: TerrainGenerator, cx: number, cz: number, town: boolean, cfg: Config, salt: number): { x: number; z: number; y: number } | null {
    const size = cfg.cellSize, seed = gen.seedHash;
    let best: { x: number; z: number; y: number } | null = null;
    let bestScore = -Infinity;
    for (let k = 0; k < cfg.candidates; k++) {
        const x = (cx + 0.1 + 0.8 * hash01(cx, cz, salt + k * 2, seed)) * size;
        const z = (cz + 0.1 + 0.8 * hash01(cx, cz, salt + 1 + k * 2, seed)) * size;
        const slope = gen.slope(x, z);
        if (slope > cfg.maxSlope) continue;
        const smp = gen.sample(x, z);
        if (smp.height < gen.waterLevel(x, z)) continue; // not in a lake
        // In a town cell, on the town itself (its streets), not in the fields around it.
        const score = smp.trail * cfg.trailPreference - slope / cfg.maxSlope + (town ? smp.town * 4 : 0);
        if (score > bestScore) {
            bestScore = score;
            best = { x, z, y: smp.height };
        }
    }
    return best;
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

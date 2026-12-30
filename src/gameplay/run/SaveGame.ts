import { AMMO_TYPES, Ammo, type AmmoType } from '@/config/Ammo';
import { saves, type SaveService } from '@/core/SaveService';
import { isVehicleId, VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { isWeaponId, type WeaponId } from '@/config/WeaponIds';
import { GameplayConfig } from '@/config/GameplayConfig';
import { FOUND_GUN_IDS, MELEE_IDS, type FoundGunId } from '@/config/OnFootConfig';
import { toDifficultyLevel, type DifficultyLevel } from '@/gameplay/run/Difficulty';
import { sanitizeFoundCars, type FoundCarsSave } from '@/gameplay/pickups/FoundCars';
import { newRunStats, type RunStats } from '@/gameplay/run/RunStats';
import { creditPlay } from '@/gameplay/career/Career';
import {
    creditRunCoins,
    loadProgress,
    nonNegInt,
    nonNegNum,
    saveProgress,
    type Progress,
} from '@/gameplay/career/Progression';

/**
 * A saved run: everything needed to carry on where the player left off (coins, kills,
 * nights, fuel, health, carried items, weapons, the time of day, where the truck is and
 * which pickups are already taken). One slot. It is written every
 * now and then while playing, on pausing and leaving, and when the player presses Save; it's kept until the run ends (wrecked, out of fuel, or "Restart run"), and loading it
 * puts everything back. Zombies and things lying on the ground aren't saved: the night
 * brings new ones.
 */
export interface RunSnapshot {
    stats: RunStats;
    weapons: { hasGun: boolean; ammo: number; grenades: number; bones?: number; rifleAmmo?: number; /** Rounds of each kind of ammo (missing in older saves). */ stock?: Partial<Record<AmmoType, number>>; equippedAmmo?: number; /** Guns found for your hands. */ found?: FoundGunId[]; /** How worn the melee weapons are (0 new … 1 broken; missing in older saves). */ worn?: Partial<Record<FoundGunId, number>>; /** The M4 was left behind. */ noM4?: boolean; /** What's in each box of the bag ('' empty). */ bag?: string[] };
    /** Hour of day (0–24). */
    timeOfDay: number;
    /** Truck position in WORLD coordinates and heading. */
    car: { x: number; z: number; yaw: number };
    /** Saved on foot (missing: at the wheel): where you stood, the way you looked, and your own health. */
    foot?: { x: number; z: number; yaw: number; health: number };
    /** The world's cars you've driven off, and the ones you left (missing in old saves: none). */
    cars?: FoundCarsSave;
    /** Pickup ids already taken (so cans don't come back). */
    collected: string[];
    /** Kills when tonight began (-1 by day), for the dawn summary. */
    killsAtDusk: number;
    /** The vehicle this run is being driven in (GaragePlan.md phase 2). */
    vehicleId: VehicleId;
    /** Difficulty it's played on (missing in old saves: medium). */
    difficulty?: DifficultyLevel;
    /** Weapon active when the run was saved. */
    weaponId?: WeaponId;
    /** Weapon selected for firing when the run was saved. */
    activeWeaponId?: WeaponId;
}

export interface SavedRun extends RunSnapshot {
    version: 1;
    /** The world it belongs to. */
    seed: string;
    /** When it was saved (ms since epoch). */
    savedAt: number;
    /** Stable identifier for this run across save/continue/quit cycles. */
    runId: string;
    /** Coins from this run already banked into Progress.bank at the time of this save. */
    bankedCoins: number;
}

export const SAVED_RUN_KEY = 'run.v1';

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function clamp01(v: unknown, fallback: number): number {
    if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
    return Math.max(0, Math.min(1, v));
}

/** Known guns only, once each; nothing at all when there are none. */
/** The bag's boxes: names only, at most a bagful (Bag.restore checks the names). */
function bagBoxes(v: unknown): { bag?: string[] } {
    return Array.isArray(v) ? { bag: v.slice(0, 24).map((b) => (typeof b === 'string' && b.length < 24 ? b : '')) } : {};
}

function foundGuns(v: unknown): { found?: FoundGunId[] } {
    const found = Array.isArray(v) ? FOUND_GUN_IDS.filter((id) => v.includes(id)) : [];
    return found.length ? { found } : {};
}

function wornGuns(w: Record<string, unknown> | RunSnapshot['weapons']): { worn?: Partial<Record<FoundGunId, number>>; noM4?: boolean } {
    const worn = isRecord(w.worn) ? w.worn : null;
    return {
        ...(worn ? { worn: Object.fromEntries(MELEE_IDS.filter((id) => typeof worn[id] === 'number').map((id) => [id, clamp01(worn[id], 0)])) } : {}),
        ...(w.noM4 === true ? { noM4: true } : {}),
    };
}

/** Validate and sanitize arbitrary stored JSON into a `SavedRun`, or return `null` if unusable. */
export function sanitizeSavedRun(raw: unknown): SavedRun | null {
    if (!isRecord(raw) || raw.version !== 1) return null;
    if (typeof raw.seed !== 'string' || raw.seed.trim().length === 0) return null;
    if (!isRecord(raw.car) || !isRecord(raw.stats)) return null;

    const cx = raw.car.x, cz = raw.car.z, cyaw = raw.car.yaw;
    if (typeof cx !== 'number' || !Number.isFinite(cx) ||
        typeof cz !== 'number' || !Number.isFinite(cz) ||
        typeof cyaw !== 'number' || !Number.isFinite(cyaw)) {
        return null;
    }

    const rs = raw.stats;
    const base = newRunStats();
    const inv = isRecord(rs.inventory) ? rs.inventory : {};
    const stats: RunStats = {
        distance: nonNegNum(rs.distance),
        time: nonNegNum(rs.time),
        coins: nonNegInt(rs.coins),
        kills: nonNegInt(rs.kills),
        rivals: nonNegInt(rs.rivals),
        headshots: nonNegInt(rs.headshots),
        roadkills: nonNegInt(rs.roadkills),
        bestBlast: nonNegInt(rs.bestBlast),
        slashes: nonNegInt(rs.slashes),
        doubles: nonNegInt(rs.doubles),
        triples: nonNegInt(rs.triples),
        farthest: nonNegNum(rs.farthest),
        foundCars: nonNegInt(rs.foundCars),
        battles: nonNegInt(rs.battles),
        bosses: nonNegInt(rs.bosses),
        badgeXp: nonNegInt(rs.badgeXp),
        nights: nonNegInt(rs.nights),
        fuel: clamp01(rs.fuel, base.fuel),
        health: clamp01(rs.health, base.health),
        inventory: {
            fuel: nonNegInt(inv.fuel),
            repair: nonNegInt(inv.repair),
        },
    };

    const rw = isRecord(raw.weapons) ? raw.weapons : {};
    const weapons = {
        hasGun: Boolean(rw.hasGun),
        ammo: nonNegInt(rw.ammo),
        grenades: nonNegInt(rw.grenades),
        ...(rw.bones ? { bones: nonNegInt(rw.bones) } : {}),
        ...(rw.rifleAmmo !== undefined ? { rifleAmmo: nonNegInt(rw.rifleAmmo) } : {}),
        ...ammoStock(rw.stock),
        ...(rw.equippedAmmo !== undefined ? { equippedAmmo: nonNegInt(rw.equippedAmmo) } : {}),
        ...foundGuns(rw.found),
        ...wornGuns(rw),
        ...bagBoxes(rw.bag),
    };

    const tod = typeof raw.timeOfDay === 'number' && Number.isFinite(raw.timeOfDay)
        ? ((raw.timeOfDay % 24) + 24) % 24
        : 15;

    const rf = isRecord(raw.foot) ? raw.foot : null;
    const at = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
    const foot = rf && at(rf.x) && at(rf.z) && at(rf.yaw) ? { x: rf.x, z: rf.z, yaw: rf.yaw, health: Math.max(0.1, clamp01(rf.health, 1)) } : undefined;

    const collected = Array.isArray(raw.collected)
        ? raw.collected.filter((id): id is string => typeof id === 'string' && id.length > 0)
        : [];

    const killsAtDusk = typeof raw.killsAtDusk === 'number' && Number.isFinite(raw.killsAtDusk) && raw.killsAtDusk >= -1
        ? Math.floor(raw.killsAtDusk)
        : -1;

    const vehicleId: VehicleId = isVehicleId(raw.vehicleId) ? raw.vehicleId : VEHICLE_IDS[0]; // the starter (also for a removed car, e.g. the Drifter)
    const weaponId: WeaponId = isWeaponId(raw.weaponId) ? raw.weaponId : 'rifle';
    const activeWeaponId: WeaponId = isWeaponId(raw.activeWeaponId) ? raw.activeWeaponId : weaponId;

    const savedAt = nonNegInt(raw.savedAt);
    const seed = raw.seed;
    const runId = typeof raw.runId === 'string' && raw.runId.length > 0
        ? raw.runId
        : `legacy:${savedAt}:${seed}`;
    const bankedCoins = Math.min(stats.coins, nonNegInt(raw.bankedCoins));

    return {
        version: 1,
        seed,
        savedAt,
        runId,
        bankedCoins,
        stats,
        weapons,
        timeOfDay: tod,
        car: { x: cx, z: cz, yaw: cyaw },
        ...(foot ? { foot } : {}),
        cars: sanitizeFoundCars(raw.cars),
        collected,
        killsAtDusk,
        vehicleId,
        difficulty: toDifficultyLevel(raw.difficulty),
        weaponId,
        activeWeaponId,
    };
}

export function loadSavedRun(store: SaveService = saves): SavedRun | null {
    return sanitizeSavedRun(store.load<unknown>(SAVED_RUN_KEY));
}

export function writeSavedRun(
    seed: string,
    snap: RunSnapshot,
    runId: string,
    bankedCoins: number,
    store: SaveService = saves,
): { saved: SavedRun; ok: boolean } {
    const cleanStats: RunStats = {
        distance: nonNegNum(snap.stats.distance),
        time: nonNegNum(snap.stats.time),
        coins: nonNegInt(snap.stats.coins),
        kills: nonNegInt(snap.stats.kills),
        rivals: nonNegInt(snap.stats.rivals),
        headshots: nonNegInt(snap.stats.headshots),
        roadkills: nonNegInt(snap.stats.roadkills),
        bestBlast: nonNegInt(snap.stats.bestBlast),
        slashes: nonNegInt(snap.stats.slashes),
        doubles: nonNegInt(snap.stats.doubles),
        triples: nonNegInt(snap.stats.triples),
        farthest: nonNegNum(snap.stats.farthest),
        foundCars: nonNegInt(snap.stats.foundCars),
        battles: nonNegInt(snap.stats.battles),
        bosses: nonNegInt(snap.stats.bosses),
        badgeXp: nonNegInt(snap.stats.badgeXp),
        nights: nonNegInt(snap.stats.nights),
        fuel: clamp01(snap.stats.fuel, 1),
        health: clamp01(snap.stats.health, 1),
        inventory: {
            fuel: nonNegInt(snap.stats.inventory.fuel),
            repair: nonNegInt(snap.stats.inventory.repair),
        },
    };
    const s: SavedRun = {
        ...snap,
        stats: cleanStats,
        weapons: {
            hasGun: Boolean(snap.weapons.hasGun),
            ammo: nonNegInt(snap.weapons.ammo),
            grenades: nonNegInt(snap.weapons.grenades),
            ...(snap.weapons.bones ? { bones: nonNegInt(snap.weapons.bones) } : {}),
            ...(snap.weapons.rifleAmmo !== undefined ? { rifleAmmo: nonNegInt(snap.weapons.rifleAmmo) } : {}),
            ...ammoStock(snap.weapons.stock),
            ...(snap.weapons.equippedAmmo !== undefined ? { equippedAmmo: nonNegInt(snap.weapons.equippedAmmo) } : {}),
            ...foundGuns(snap.weapons.found),
            ...wornGuns(snap.weapons),
            ...bagBoxes(snap.weapons.bag),
        },
        collected: [...snap.collected],
        vehicleId: isVehicleId(snap.vehicleId) ? snap.vehicleId : VEHICLE_IDS[0],
        weaponId: isWeaponId(snap.weaponId) ? snap.weaponId : 'rifle',
        activeWeaponId: isWeaponId(snap.activeWeaponId) ? snap.activeWeaponId : (isWeaponId(snap.weaponId) ? snap.weaponId : 'rifle'),
        version: 1,
        seed,
        savedAt: Date.now(),
        runId,
        bankedCoins: Math.min(cleanStats.coins, nonNegInt(bankedCoins)),
    };
    const ok = store.save(SAVED_RUN_KEY, s);
    return { saved: s, ok };
}

export function clearSavedRun(store: SaveService = saves): boolean {
    return store.remove(SAVED_RUN_KEY);
}

/**
 * Save the current run snapshot AND immediately bank any newly earned coins (and XP) from this run
 * into `Progress.bank`. Rolls back the run save if persisting `Progress` fails so the two
 * never go out of sync.
 */
export function saveRunAndBank(
    seed: string,
    snap: RunSnapshot,
    runId: string,
    store: SaveService = saves,
): { ok: boolean; progress: Progress; saved: SavedRun | null; added: number } {
    const previous = loadSavedRun(store);
    const latest = loadProgress(store);
    const added = creditRunCoins(latest, runId, snap.stats.coins);
    const bankedCoins = latest.credited[runId] ?? 0;
    creditPlay(latest, runId, snap.stats, toDifficultyLevel(snap.difficulty));

    const { saved, ok: runOk } = writeSavedRun(seed, snap, runId, bankedCoins, store);
    if (!runOk) {
        return { ok: false, progress: loadProgress(store), saved: previous, added: 0 };
    }

    const banked = saveProgress(latest, store);
    if (!banked && added > 0) {
        // Roll back the run save so bankedCoins doesn't claim coins that failed to persist.
        if (previous) store.save(SAVED_RUN_KEY, previous);
        else store.remove(SAVED_RUN_KEY);
        return { ok: false, progress: loadProgress(store), saved: previous, added: 0 };
    }

    return { ok: true, progress: banked ? latest : loadProgress(store), saved, added };
}

/** "Hard · Night 3 · 143 zombies · 210 coins" for the Continue button. */
export function describeRun(s: RunSnapshot): string {
    const st = s.stats;
    const night = st.nights === 0 ? 'Day 1' : `${st.nights} ${st.nights === 1 ? 'night' : 'nights'} survived`;
    return `${GameplayConfig.difficultyLevels[toDifficultyLevel(s.difficulty)].name} · ${night} · ${st.kills} zombies · ${st.coins} coins`;
}

/**
 * A co-op world to carry on later (multiplayer): the world (seed, difficulty, time of day,
 * pickups already taken) and the saving player's truck, where it stood. Kept apart from the
 * single-player save. Its coins were banked when the match was left, so they aren't restored.
 */
export const COOP_WORLD_KEY = 'coop.v1';

/** A saved co-op world, and the room it was played in (to go back into it, or open it again under the same code). */
export interface CoopWorld extends SavedRun { room: string | null }

export function saveCoopWorld(seed: string, snap: RunSnapshot, room?: string | null, store: SaveService = saves): boolean {
    const s: SavedRun & { room: string | null } = { ...structuredClone(snap), version: 1, seed, savedAt: Date.now(), runId: 'coop', bankedCoins: 0, room: room ?? null };
    return store.save(COOP_WORLD_KEY, s);
}

export function loadCoopWorld(store: SaveService = saves): CoopWorld | null {
    const raw = store.load<unknown>(COOP_WORLD_KEY);
    const s = sanitizeSavedRun(raw);
    if (!s) return null;
    s.stats.coins = 0; // already in the bank
    const room = isRecord(raw) && typeof raw.room === 'string' && /^[A-Z]{4}$/.test(raw.room) ? raw.room : null;
    return { ...s, room };
}

/** The rounds of each kind of ammo, if the save has them (only known kinds, whole numbers, capped). */
function ammoStock(raw: unknown): { stock?: Partial<Record<AmmoType, number>> } {
    if (!isRecord(raw)) return {};
    const stock: Partial<Record<AmmoType, number>> = {};
    for (const t of AMMO_TYPES) if (raw[t] !== undefined) stock[t] = Math.min(Ammo[t].max, nonNegInt(raw[t]));
    return { stock };
}

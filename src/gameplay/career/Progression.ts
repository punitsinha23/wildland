import { Upgrades, type UpgradeDef, type UpgradeId } from '@/config/UpgradeConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { OnFootConfig, type FoundGunId } from '@/config/OnFootConfig';
import { HAND_GUN_IDS, HandGunPrices, isHandGun } from '@/config/Armory';
import { isVehicleId, VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { isWeaponId, REMOVED_WEAPON_PRICES, WEAPON_IDS, type WeaponId } from '@/config/WeaponIds';
import { isBadgeId, type Career } from '@/config/Badges';
import { awardBadges, creditPlay, MAX_PLAYED, newCareer, skipPlay, type Earned } from '@/gameplay/career/Career';
import type { DifficultyLevel } from '@/gameplay/run/Difficulty';
import { saves, type SaveService } from '@/core/SaveService';
import { TESTING, TESTING_COINS } from '@/config/Testing';

/** What the Drifter cost before it was removed: refunded to anyone who bought it. */
const REMOVED_DRIFTER_PRICE = 500;
import { newRunStats, type RunStats } from '@/gameplay/run/RunStats';
import type { WorldMark } from '@/gameplay/revive/Revive';

/**
 * Progress kept between runs (M8): banked coins, upgrade levels and personal bests.
 * The rules are pure functions on plain data (easy to test, and a server could run them);
 * only load/save and applying upgrades to the live configs touch anything else.
 */

export interface Best {
    distance: number;
    time: number;
    nights: number;
    kills: number;
    coins: number;
}
export type BestKey = keyof Best;

export interface Progress {
    /** Coins in the bank, to spend in the garage. */
    bank: number;
    /** Level bought per upgrade (missing = 0). */
    upgrades: Partial<Record<UpgradeId, number>>;
    best: Best;
    /** Runs played (any run that lasted more than a moment). */
    runs: number;
    /**
     * Total coins already credited to `bank` for active/recent runs (keyed by runId).
     * Guarantees saving mid-run, continuing, or multi-tabbing can never bank the same coins twice.
     */
    credited: Record<string, number>;
    /** Run IDs whose completion (`runs++` and `best` records) was already recorded. */
    finalized: string[];
    /** Vehicles bought (the starter car, VEHICLE_IDS[0], is always owned). */
    owned: VehicleId[];
    /** The vehicle the next run starts in. */
    equipped: VehicleId;
    /** Shop weapons bought permanently; the starter rifle is always owned. */
    ownedWeapons: WeaponId[];
    /** Weapon selected for the next run. */
    equippedWeapon: WeaponId;
    /** Hand guns and melee weapons bought in the armory (config/Armory.ts). */
    ownedHandGuns: FoundGunId[];
    /** The one of them every new run and match starts with (null: none, just the M4 and pistol). */
    handGun: FoundGunId | null;
    /** Total XP: never goes down. Level and rank follow from it (config/RankConfig.ts). */
    xp: number;
    /** Ids of the badges earned (config/Badges.ts). */
    badges: string[];
    career: Career;
    /** How much of each recent run is already in `career` and `xp` (keyed by runId, like `credited`). */
    played: Record<string, Career>;
    /** Paid comebacks per world (gameplay/revive/Revive.ts). */
    worlds: Record<string, WorldMark>;
}

export const PROGRESS_KEY = 'progress.v1';
const MAX_RUN_HISTORY = 24;
const UPGRADE_MAX = new Map<UpgradeId, number>(Upgrades.map((u) => [u.id, u.costs.length]));
const STARTER_VEHICLE: VehicleId = VEHICLE_IDS[0];
const STARTER_WEAPON: WeaponId = WEAPON_IDS[0];
export function newProgress(): Progress {
    return {
        bank: 0,
        upgrades: {},
        best: { distance: 0, time: 0, nights: 0, kills: 0, coins: 0 },
        runs: 0,
        credited: {},
        finalized: [],
        owned: [STARTER_VEHICLE],
        equipped: STARTER_VEHICLE,
        ownedWeapons: [STARTER_WEAPON],
        equippedWeapon: STARTER_WEAPON,
        ownedHandGuns: [],
        handGun: null,
        xp: 0,
        badges: [],
        career: newCareer(),
        played: {},
        worlds: {},
    };
}

export function nonNegInt(v: unknown, max = Number.MAX_SAFE_INTEGER): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return 0;
    return Math.min(max, Math.floor(v));
}

export function nonNegNum(v: unknown): number {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return 0;
    return v;
}

function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function sanitizeCareer(raw: unknown): Career {
    const c = newCareer();
    if (isRecord(raw)) for (const k of Object.keys(c) as (keyof Career)[]) c[k] = k === 'distance' ? nonNegNum(raw[k]) : nonNegInt(raw[k]);
    return c;
}

/** Validate and clamp arbitrary saved JSON into a safe `Progress` object. */
export function sanitizeProgress(raw: unknown): Progress {
    const p = newProgress();
    if (!isRecord(raw)) return p;

    // A prior development build forced the full roster and every upgrade into every save.
    // Relock that specific all-unlocked playtest state while preserving coins and run records.
    // Only files from before XP: in a newer one, whoever owns everything has bought it.
    const beforeXp = raw.xp === undefined;
    const rawOwned = raw.owned;
    const rawOwnedWeapons = raw.ownedWeapons;
    const rawUpgrades = raw.upgrades;
    // (Not in testing mode: there an all-unlocked save is expected, and it lives in its own slot.)
    const playtestUnlockSave = !TESTING && beforeXp && Array.isArray(rawOwned) && Array.isArray(rawOwnedWeapons) && isRecord(rawUpgrades)
        && VEHICLE_IDS.every((id) => rawOwned.includes(id))
        && [...WEAPON_IDS, ...Object.keys(REMOVED_WEAPON_PRICES)].every((id) => rawOwnedWeapons.includes(id))
        && Upgrades.filter((u) => u.group === 'vehicle').every((u) => u.id === 'impact'
            ? rawUpgrades[u.id] === undefined || nonNegInt(rawUpgrades[u.id]) >= u.costs.length
            : nonNegInt(rawUpgrades[u.id]) >= u.costs.length);

    p.bank = nonNegInt(raw.bank);
    p.runs = nonNegInt(raw.runs);

    if (isRecord(raw.upgrades) && !playtestUnlockSave) {
        for (const [k, v] of Object.entries(raw.upgrades)) {
            const max = UPGRADE_MAX.get(k as UpgradeId);
            if (max === undefined) continue;
            const lvl = nonNegInt(v, max);
            if (lvl > 0) p.upgrades[k as UpgradeId] = lvl;
        }
    }

    if (isRecord(raw.best)) {
        p.best.distance = nonNegNum(raw.best.distance);
        p.best.time = nonNegNum(raw.best.time);
        p.best.nights = nonNegInt(raw.best.nights);
        p.best.kills = nonNegInt(raw.best.kills);
        p.best.coins = nonNegInt(raw.best.coins);
    }

    if (isRecord(raw.credited)) {
        const entries = Object.entries(raw.credited).filter(([k]) => k.length > 0).slice(-MAX_RUN_HISTORY);
        for (const [id, amt] of entries) {
            const n = nonNegInt(amt);
            if (n > 0) p.credited[id] = n;
        }
    }

    if (Array.isArray(raw.finalized)) {
        const seen = new Set<string>();
        for (const item of raw.finalized) {
            if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
                seen.add(item);
                p.finalized.push(item);
            }
        }
        if (p.finalized.length > MAX_RUN_HISTORY) {
            p.finalized = p.finalized.slice(-MAX_RUN_HISTORY);
        }
    }

    if (isRecord(raw.worlds)) {
        for (const [id, w] of Object.entries(raw.worlds).slice(-MAX_RUN_HISTORY)) {
            if (id && isRecord(w)) p.worlds[id] = { revives: nonNegInt(w.revives), down: w.down === true };
        }
    }

    // Vehicles: old progress files have neither field, so they get the starter car.
    if (Array.isArray(raw.owned) && !playtestUnlockSave) {
        for (const item of raw.owned) {
            if (isVehicleId(item) && !p.owned.includes(item)) p.owned.push(item);
        }
    }
    if (!playtestUnlockSave && isVehicleId(raw.equipped) && p.owned.includes(raw.equipped)) p.equipped = raw.equipped;
    else p.equipped = STARTER_VEHICLE;
    // The Drifter was taken out of the game: whoever bought it gets its price back (once: the
    // next save no longer lists it), and anyone driving it is put in the starter car above.
    if (Array.isArray(raw.owned) && raw.owned.includes('drifter') && !playtestUnlockSave) p.bank += REMOVED_DRIFTER_PRICE;

    if (Array.isArray(raw.ownedWeapons) && !playtestUnlockSave) {
        for (const item of raw.ownedWeapons) if (isWeaponId(item) && !p.ownedWeapons.includes(item)) p.ownedWeapons.push(item);
    }
    if (!playtestUnlockSave && isWeaponId(raw.equippedWeapon) && p.ownedWeapons.includes(raw.equippedWeapon)) p.equippedWeapon = raw.equippedWeapon;
    // The old car guns were taken out of the game: whoever bought one gets its price back (once:
    // the next save no longer lists it, and loadProgress saves straight away).
    if (Array.isArray(raw.ownedWeapons) && !playtestUnlockSave) for (const id of new Set(raw.ownedWeapons)) p.bank += REMOVED_WEAPON_PRICES[id as string] ?? 0;
    if (Array.isArray(raw.ownedHandGuns)) p.ownedHandGuns = [...new Set(raw.ownedHandGuns.filter(isHandGun))];
    if (isHandGun(raw.handGun) && p.ownedHandGuns.includes(raw.handGun)) p.handGun = raw.handGun;

    if (beforeXp) {
        // Careers start from the best run, which also brings the badges it would have earned.
        const { kills, nights, distance } = p.best;
        Object.assign(p.career, { kills, nights, distance });
        awardBadges(p, { ...newRunStats(), kills, nights, distance });
    } else {
        p.xp = nonNegInt(raw.xp);
        p.career = sanitizeCareer(raw.career);
        if (Array.isArray(raw.badges)) p.badges = [...new Set(raw.badges.filter(isBadgeId))];
        if (isRecord(raw.played)) {
            for (const [id, t] of Object.entries(raw.played).filter(([k]) => k.length > 0).slice(-MAX_PLAYED)) p.played[id] = sanitizeCareer(t);
        }
    }

    return p;
}

export function loadProgress(store: SaveService = saves): Progress {
    const raw = store.load<unknown>(PROGRESS_KEY);
    const p = sanitizeProgress(raw);
    // Refunded removed car guns: save now, so the refund is paid only once.
    if (isRecord(raw) && Array.isArray(raw.ownedWeapons) && raw.ownedWeapons.some((id) => typeof id === 'string' && id in REMOVED_WEAPON_PRICES)) store.save(PROGRESS_KEY, p);
    return TESTING ? unlockEverything(p) : p;
}

/** Testing mode (config/Testing.ts): own every vehicle and weapon, and keep the bank full. */
export function unlockEverything(p: Progress): Progress {
    for (const id of VEHICLE_IDS) if (!p.owned.includes(id)) p.owned.push(id);
    for (const id of WEAPON_IDS) if (!p.ownedWeapons.includes(id)) p.ownedWeapons.push(id);
    for (const id of HAND_GUN_IDS) if (!p.ownedHandGuns.includes(id)) p.ownedHandGuns.push(id);
    p.bank = Math.max(p.bank, TESTING_COINS);
    return p;
}

export function saveProgress(p: Progress, store: SaveService = saves): boolean {
    return store.save(PROGRESS_KEY, sanitizeProgress(p));
}

export function newRunId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function upgradeLevel(p: Progress, id: UpgradeId): number {
    return nonNegInt(p.upgrades[id], UPGRADE_MAX.get(id) ?? 0);
}

/** Price of the next level, or null at max level. */
export function nextCost(p: Progress, def: UpgradeDef): number | null {
    return def.costs[upgradeLevel(p, def.id)] ?? null;
}

/** Buy the next level if it's affordable. Returns true when bought. */
export function buyUpgrade(p: Progress, id: UpgradeId): boolean {
    const def = Upgrades.find((u) => u.id === id);
    if (!def) return false;
    const cost = nextCost(p, def);
    const bank = nonNegInt(p.bank);
    if (cost === null || bank < cost) return false;
    p.bank = bank - cost;
    p.upgrades[id] = upgradeLevel(p, id) + 1;
    return true;
}

export function ownsVehicle(p: Progress, id: VehicleId): boolean {
    return p.owned.includes(id);
}

/** Buy a vehicle if it's affordable and not already owned; buying also equips it. */
export function buyVehicle(p: Progress, id: VehicleId, price: number): boolean {
    if (ownsVehicle(p, id)) return false;
    const cost = nonNegInt(price);
    const bank = nonNegInt(p.bank);
    if (bank < cost) return false;
    p.bank = bank - cost;
    p.owned.push(id);
    p.equipped = id;
    return true;
}

/** Choose a vehicle for the next run. Only one you own can be equipped. */
export function equipVehicle(p: Progress, id: VehicleId): boolean {
    if (!ownsVehicle(p, id)) return false;
    p.equipped = id;
    return true;
}

export function ownsWeapon(p: Progress, id: WeaponId): boolean { return p.ownedWeapons.includes(id); }

export function buyWeapon(p: Progress, id: WeaponId, price: number): boolean {
    if (ownsWeapon(p, id)) return false;
    const cost = nonNegInt(price);
    if (nonNegInt(p.bank) < cost) return false;
    p.bank -= cost;
    p.ownedWeapons.push(id);
    p.equippedWeapon = id;
    return true;
}

export function equipWeapon(p: Progress, id: WeaponId): boolean {
    if (!ownsWeapon(p, id)) return false;
    p.equippedWeapon = id;
    return true;
}

/**
 * Credit any unbanked coins earned so far in `runId` into `p.bank`.
 * Idempotent: calling again with the same or lower `totalRunCoins` adds 0.
 * Returns the number of coins newly added to `p.bank`.
 */
export function creditRunCoins(p: Progress, runId: string, totalRunCoins: number): number {
    if (!runId) return 0;
    const total = nonNegInt(totalRunCoins);
    const already = nonNegInt(p.credited[runId]);
    const delta = total > already ? total - already : 0;
    if (delta > 0) {
        p.bank = nonNegInt(nonNegInt(p.bank) + delta);
    }
    // Move `runId` to the end so pruning always drops the oldest runs first.
    const nextMax = Math.max(already, total);
    if (nextMax > 0) {
        delete p.credited[runId];
        p.credited[runId] = nextMax;
        const keys = Object.keys(p.credited);
        if (keys.length > MAX_RUN_HISTORY) {
            for (const old of keys.slice(0, keys.length - MAX_RUN_HISTORY)) delete p.credited[old];
        }
    }
    return delta;
}

function updateBests(p: Progress, s: RunStats): BestKey[] {
    const clean: Best = {
        distance: nonNegNum(s.distance),
        time: nonNegNum(s.time),
        nights: nonNegInt(s.nights),
        kills: nonNegInt(s.kills),
        coins: nonNegInt(s.coins),
    };
    const broke: BestKey[] = [];
    for (const k of Object.keys(p.best) as BestKey[]) {
        if (clean[k] > p.best[k]) {
            // A first run "beats" zeros everywhere; only call it a record from the second run on.
            if (p.best[k] > 0) broke.push(k);
            p.best[k] = clean[k];
        }
    }
    return broke;
}

/**
 * Finalize a run: increment `runs` and update personal bests — at most once per `runId`.
 * Only coins already credited (see recordPlay, saveRunAndBank) count towards the coin record.
 */
export function finalizeRun(p: Progress, runId: string, s: RunStats): { records: BestKey[] } {
    if (!runId || p.finalized.includes(runId)) return { records: [] };
    p.finalized.push(runId);
    if (p.finalized.length > MAX_RUN_HISTORY) {
        p.finalized = p.finalized.slice(-MAX_RUN_HISTORY);
    }
    p.runs = nonNegInt(p.runs) + 1;
    const records = updateBests(p, { ...s, coins: nonNegInt(p.credited[runId]) });
    return { records };
}

/** Put a finished run's coins in the bank and update the personal bests. Returns the records it broke. */
export function bankRun(p: Progress, s: RunStats): BestKey[] {
    const coins = nonNegInt(s.coins);
    p.bank = nonNegInt(nonNegInt(p.bank) + coins);
    p.runs = nonNegInt(p.runs) + 1;
    return updateBests(p, s);
}

/** Reload latest progress, buy an upgrade if affordable, and persist atomically. */
export function purchaseUpgrade(id: UpgradeId, store: SaveService = saves): { ok: boolean; bought: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!buyUpgrade(latest, id)) return { ok: true, bought: false, progress: latest };
    const ok = saveProgress(latest, store);
    return { ok, bought: ok, progress: ok ? latest : loadProgress(store) };
}

/** Reload latest progress, buy a vehicle if affordable, and persist atomically. */
export function purchaseVehicle(id: VehicleId, price: number, store: SaveService = saves): { ok: boolean; bought: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!buyVehicle(latest, id, price)) return { ok: true, bought: false, progress: latest };
    awardBadges(latest);
    const ok = saveProgress(latest, store);
    return { ok, bought: ok, progress: ok ? latest : loadProgress(store) };
}

/** Reload latest progress, equip an owned vehicle, and persist atomically. */
export function equipVehicleAndSave(id: VehicleId, store: SaveService = saves): { ok: boolean; equipped: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!equipVehicle(latest, id)) return { ok: true, equipped: false, progress: latest };
    const ok = saveProgress(latest, store);
    return { ok, equipped: ok, progress: ok ? latest : loadProgress(store) };
}

export function purchaseWeapon(id: WeaponId, price: number, store: SaveService = saves): { ok: boolean; bought: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!buyWeapon(latest, id, price)) return { ok: true, bought: false, progress: latest };
    awardBadges(latest);
    const ok = saveProgress(latest, store);
    return { ok, bought: ok, progress: ok ? latest : loadProgress(store) };
}

/** Buy a gun if it's sold, affordable and not owned yet; buying also equips it. */
export function buyHandGun(p: Progress, id: FoundGunId): boolean {
    if (!isHandGun(id) || p.ownedHandGuns.includes(id)) return false;
    const cost = nonNegInt(HandGunPrices[id]);
    if (nonNegInt(p.bank) < cost) return false;
    p.bank = nonNegInt(p.bank) - cost;
    p.ownedHandGuns.push(id);
    p.handGun = id;
    return true;
}

/** Equip an owned gun (only one at a time), or null for none. */
export function pickHandGun(p: Progress, id: FoundGunId | null): boolean {
    if (id !== null && !p.ownedHandGuns.includes(id)) return false;
    p.handGun = id;
    return true;
}

export function purchaseHandGun(id: FoundGunId, store: SaveService = saves): { ok: boolean; bought: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!buyHandGun(latest, id)) return { ok: true, bought: false, progress: latest };
    const ok = saveProgress(latest, store);
    return { ok, bought: ok, progress: ok ? latest : loadProgress(store) };
}

export function pickHandGunAndSave(id: FoundGunId | null, store: SaveService = saves): { ok: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!pickHandGun(latest, id)) return { ok: true, progress: latest };
    const ok = saveProgress(latest, store);
    return { ok, progress: ok ? latest : loadProgress(store) };
}

export function equipWeaponAndSave(id: WeaponId, store: SaveService = saves): { ok: boolean; equipped: boolean; progress: Progress } {
    const latest = loadProgress(store);
    if (!equipWeapon(latest, id)) return { ok: true, equipped: false, progress: latest };
    const ok = saveProgress(latest, store);
    return { ok, equipped: ok, progress: ok ? latest : loadProgress(store) };
}

/**
 * Reload latest progress, finalize a run (idempotently by runId), and persist. `savedCoins` are
 * the coins in the run's save: normally banked already, but saves from old versions may not be.
 */
export function finalizeAndSaveRun(
    runId: string,
    s: RunStats,
    savedCoins = 0,
    store: SaveService = saves,
    difficulty: DifficultyLevel = 'medium',
): { ok: boolean; progress: Progress; records: BestKey[]; earned: Earned } {
    const latest = loadProgress(store);
    creditRunCoins(latest, runId, savedCoins);
    const earned = creditPlay(latest, runId, s, difficulty); // kept even if the run was never saved
    const { records } = finalizeRun(latest, runId, s);
    const ok = saveProgress(latest, store);
    return { ok, progress: ok ? latest : loadProgress(store), records, earned };
}

/** Reload latest progress, count the coins, XP, badges and career totals of a run still being played, and persist. */
export function recordPlay(runId: string, s: RunStats, difficulty: DifficultyLevel, store: SaveService = saves): { ok: boolean; progress: Progress } {
    const latest = loadProgress(store);
    creditRunCoins(latest, runId, s.coins);
    creditPlay(latest, runId, s, difficulty);
    const ok = saveProgress(latest, store);
    return { ok, progress: ok ? latest : loadProgress(store) };
}

/** Reload latest progress, mark what a run starts with as already counted (see skipPlay), and persist. */
export function recordSkipped(runId: string, s: RunStats, store: SaveService = saves): Progress {
    const latest = loadProgress(store);
    skipPlay(latest, runId, s);
    saveProgress(latest, store);
    return latest;
}

// --- applying upgrades to the live configs ---------------------------------------------------

/** The configs upgrades may change, by the first part of an effect's `path`. */
const targets: Record<string, object> = { vehicle: VehicleConfig, zombies: GameplayConfig.zombies, foot: OnFootConfig };

/** Every upgradeable value as it was before any upgrade (taken once, at load). */
const base = new Map<string, number>();
/** The upgrade levels currently applied to the live configs (so a vehicle swap can re-apply them). */
let appliedLevels: Progress['upgrades'] = {};

/**
 * Read every upgradeable value as it stands. `vehicleOnly`: just the vehicle's (after switching
 * vehicle the new one's stock numbers are in VehicleConfig; the others still have upgrades
 * applied, so re-reading them would stack the upgrades on top of themselves).
 */
export function snapshotBase(vehicleOnly = false): void {
    if (!vehicleOnly) base.clear();
    for (const u of Upgrades) for (const e of u.effects) if (!vehicleOnly || e.path.startsWith('vehicle.')) base.set(e.path, readPath(e.path));
}

/**
 * Re-snapshot the stock values after the active vehicle changed, then re-apply the levels
 * already bought. This keeps upgrades as a percentage of each vehicle's own stock numbers.
 */
export function refreshUpgradeBase(): void {
    snapshotBase(true);
    applyUpgrades(appliedLevels);
}

snapshotBase();

/** The original (un-upgraded) value of a config path, e.g. the stock fuel tank size. */
export function baseValue(path: string): number {
    return base.get(path) ?? readPath(path);
}

/**
 * Set every upgradeable value to original × (1 + Σ mul · level). Safe to call any number of
 * times (it always starts from the originals), e.g. after each purchase.
 */
export function applyUpgrades(levels: Progress['upgrades']): void {
    appliedLevels = structuredClone(levels);
    const factor = new Map<string, number>();
    for (const u of Upgrades) {
        const level = levels[u.id] ?? 0;
        for (const e of u.effects) factor.set(e.path, (factor.get(e.path) ?? 1) + e.mul * level);
    }
    for (const [path, f] of factor) writePath(path, baseValue(path) * Math.max(0.05, f));
}

function resolve(path: string): { obj: Record<string, unknown>; key: string } {
    const [root, ...rest] = path.split('.');
    let obj = targets[root] as Record<string, unknown> | undefined;
    for (const part of rest.slice(0, -1)) obj = obj?.[part] as Record<string, unknown> | undefined;
    const key = rest[rest.length - 1];
    if (!obj || typeof obj[key] !== 'number') throw new Error(`Upgrade path "${path}" is not a number in the config`);
    return { obj, key };
}

function readPath(path: string): number {
    const { obj, key } = resolve(path);
    return obj[key] as number;
}

function writePath(path: string, value: number): void {
    const { obj, key } = resolve(path);
    obj[key] = value;
}

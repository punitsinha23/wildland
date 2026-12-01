import { Upgrades, type UpgradeDef, type UpgradeId } from '@/config/UpgradeConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { saves } from '@/core/SaveService';
import type { RunStats } from '@/gameplay/RunStats';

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
}

const KEY = 'progress.v1';

export function newProgress(): Progress {
    return { bank: 0, upgrades: {}, best: { distance: 0, time: 0, nights: 0, kills: 0, coins: 0 }, runs: 0 };
}

export function loadProgress(): Progress {
    const saved = saves.load<Partial<Progress>>(KEY) ?? {};
    const p = newProgress();
    return { ...p, ...saved, best: { ...p.best, ...saved.best }, upgrades: { ...saved.upgrades } };
}

export function saveProgress(p: Progress): void {
    saves.save(KEY, p);
}

export function upgradeLevel(p: Progress, id: UpgradeId): number {
    return p.upgrades[id] ?? 0;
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
    if (cost === null || p.bank < cost) return false;
    p.bank -= cost;
    p.upgrades[id] = upgradeLevel(p, id) + 1;
    return true;
}

/** Put a finished run's coins in the bank and update the personal bests. Returns the records it broke. */
export function bankRun(p: Progress, s: RunStats): BestKey[] {
    p.bank += s.coins;
    p.runs++;
    const broke: BestKey[] = [];
    for (const k of Object.keys(p.best) as BestKey[]) {
        if (s[k] > p.best[k]) {
            // A first run "beats" zeros everywhere; only call it a record from the second run on.
            if (p.best[k] > 0) broke.push(k);
            p.best[k] = s[k];
        }
    }
    return broke;
}

// --- applying upgrades to the live configs ---------------------------------------------------

/** The configs upgrades may change, by the first part of an effect's `path`. */
const targets: Record<string, object> = { vehicle: VehicleConfig, zombies: GameplayConfig.zombies };

/** Every upgradeable value as it was before any upgrade (taken once, at load). */
const base = new Map<string, number>();
for (const u of Upgrades) for (const e of u.effects) base.set(e.path, readPath(e.path));

/** The original (un-upgraded) value of a config path, e.g. the stock fuel tank size. */
export function baseValue(path: string): number {
    return base.get(path) ?? readPath(path);
}

/**
 * Set every upgradeable value to original × (1 + Σ mul · level). Safe to call any number of
 * times (it always starts from the originals), e.g. after each purchase.
 */
export function applyUpgrades(levels: Progress['upgrades']): void {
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

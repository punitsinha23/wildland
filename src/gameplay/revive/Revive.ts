import { loadProgress, nonNegInt, saveProgress, type Progress } from '@/gameplay/career/Progression';
import { saves, type SaveService } from '@/core/SaveService';

/**
 * Paying coins to come back after dying (RevivePlan.md). The price doubles with every comeback in the
 * same world. How often you came back, and whether you're lying dead right now, is kept in the
 * progress file and not in the run's save: loading an older save or reloading the page can't lower
 * the price or bring anyone back for free.
 */
export const ReviveConfig = {
    /** The first comeback in a world; each next one costs twice as much. */
    price: 50,
    growth: 2,
};

/** One world's comebacks; `down`: dead and not paid yet (co-op). */
export interface WorldMark { revives: number; down: boolean }

const MAX_WORLDS = 24;
const NONE: WorldMark = { revives: 0, down: false };

/** A co-op world: the room and its seed. (A world played alone goes by its runId.) */
export function coopWorldKey(room: string | null | undefined, seed: string): string { return `coop:${room ?? ''}:${seed}`; }

export function worldMark(p: Progress, world: string): WorldMark { return p.worlds[world] ?? NONE; }

export function revivePrice(revives: number): number {
    return ReviveConfig.price * ReviveConfig.growth ** Math.min(30, nonNegInt(revives));
}

/** What a comeback costs now, and the coins there are to pay it with. */
export interface ReviveOffer { price: number; next: number; revives: number; coins: number; missing: number }

/** Coins of this run that aren't in the bank yet. */
function unbanked(p: Progress, runId: string, runCoins: number): number {
    return Math.max(0, nonNegInt(runCoins) - nonNegInt(p.credited[runId]));
}

export function reviveOffer(p: Progress, world: string, runId: string, runCoins: number): ReviveOffer {
    const { revives } = worldMark(p, world);
    const price = revivePrice(revives), coins = unbanked(p, runId, runCoins) + nonNegInt(p.bank);
    return { price, next: revivePrice(revives + 1), revives, coins, missing: Math.max(0, price - coins) };
}

function mark(p: Progress, world: string, m: WorldMark): void {
    delete p.worlds[world]; // to the end: the oldest go first
    p.worlds[world] = m;
    for (const old of Object.keys(p.worlds).slice(0, -MAX_WORLDS)) delete p.worlds[old];
}

/**
 * Pay for a comeback: first with this run's coins that aren't banked (they'd be lost anyway), the
 * rest from the bank. Returns how many to take off the run's own coins, or null if there aren't enough.
 */
export function payRevive(p: Progress, world: string, runId: string, runCoins: number): number | null {
    const offer = reviveOffer(p, world, runId, runCoins);
    if (offer.missing > 0) return null;
    const fromRun = Math.min(offer.price, unbanked(p, runId, runCoins));
    p.bank = nonNegInt(p.bank) - (offer.price - fromRun);
    mark(p, world, { revives: offer.revives + 1, down: false });
    return fromRun;
}

/** Reload the latest progress, pay, and persist. `fromRun` is null when nothing was paid. */
export function payReviveAndSave(world: string, runId: string, runCoins: number, store: SaveService = saves): { ok: boolean; fromRun: number | null; progress: Progress } {
    const latest = loadProgress(store);
    const fromRun = payRevive(latest, world, runId, runCoins);
    if (fromRun === null) return { ok: true, fromRun, progress: latest };
    if (saveProgress(latest, store)) return { ok: true, fromRun, progress: latest };
    return { ok: false, fromRun: null, progress: loadProgress(store) };
}

/** Co-op: we're dead in this world until we pay, also after leaving and coming back. */
export function markDown(world: string, store: SaveService = saves): Progress {
    const latest = loadProgress(store);
    mark(latest, world, { ...worldMark(latest, world), down: true });
    saveProgress(latest, store);
    return latest;
}

/** A saved co-op world opened again in another room: its comebacks (and being dead) come along. */
export function carryWorld(from: string, to: string, store: SaveService = saves): Progress {
    const latest = loadProgress(store), a = worldMark(latest, from), b = worldMark(latest, to);
    if (from === to || (!a.revives && !a.down)) return latest;
    mark(latest, to, { revives: Math.max(a.revives, b.revives), down: a.down || b.down });
    saveProgress(latest, store);
    return latest;
}

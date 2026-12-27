import { afterEach, describe, expect, it } from 'vitest';
import { Upgrades } from '@/config/UpgradeConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { LocalSaveService, type SaveService } from '@/core/SaveService';
import {
    applyUpgrades,
    bankRun,
    baseValue,
    buyUpgrade,
    buyVehicle,
    creditRunCoins,
    equipVehicle,
    equipVehicleAndSave,
    finalizeAndSaveRun,
    recordPlay,
    finalizeRun,
    loadProgress,
    newProgress,
    nextCost,
    PROGRESS_KEY,
    purchaseUpgrade,
    purchaseVehicle,
    sanitizeProgress,
    saveProgress,
    upgradeLevel,
} from '@/gameplay/career/Progression';
import {
    clearSavedRun,
    loadSavedRun,
    SAVED_RUN_KEY,
    sanitizeSavedRun,
    saveRunAndBank,
    writeSavedRun,
    type RunSnapshot,
} from '@/gameplay/run/SaveGame';
import { difficulty } from '@/gameplay/run/Difficulty';
import { newRunStats } from '@/gameplay/run/RunStats';

class MemorySaveService implements SaveService {
    data = new Map<string, string>();
    failKeys = new Set<string>();

    storageKey(key: string): string {
        return 'wildlands.' + key;
    }

    load<T>(key: string): T | undefined {
        const raw = this.data.get(key);
        if (!raw) return undefined;
        try { return JSON.parse(raw) as T; } catch { return undefined; }
    }

    save(key: string, value: unknown): boolean {
        if (this.failKeys.has(key)) return false;
        this.data.set(key, JSON.stringify(value));
        return true;
    }

    remove(key: string): boolean {
        if (this.failKeys.has(key)) return false;
        this.data.delete(key);
        return true;
    }
}

function makeSnapshot(overrides: Partial<RunSnapshot> = {}): RunSnapshot {
    return {
        stats: { ...newRunStats(), time: 120, distance: 1500, kills: 25, coins: 100 },
        weapons: { hasGun: true, ammo: 45, grenades: 2 },
        timeOfDay: 17.5,
        car: { x: 120, z: -80, yaw: 1.2 },
        collected: ['0,0:fuel'],
        killsAtDusk: -1,
        vehicleId: 'volga',
        ...overrides,
    };
}

describe('progression (M8)', () => {
    it('every upgrade points at a real number in the configs', () => {
        for (const u of Upgrades) for (const e of u.effects) expect(Number.isFinite(baseValue(e.path))).toBe(true);
    });

    it('banks coins and records bests (but a first run breaks no "records")', () => {
        const p = newProgress();
        const run = { ...newRunStats(), coins: 40, kills: 12, distance: 900, time: 200 };
        expect(bankRun(p, run)).toEqual([]);
        expect(p.bank).toBe(40);
        expect(p.runs).toBe(1);
        const better = { ...newRunStats(), coins: 10, kills: 30, distance: 500, time: 100 };
        expect(bankRun(p, better)).toEqual(['kills']);
        expect(p.bank).toBe(50);
        expect(p.best).toMatchObject({ kills: 30, distance: 900, coins: 40 });
    });

    it('buys levels only when affordable, up to the max', () => {
        const p = newProgress();
        const tank = Upgrades.find((u) => u.id === 'tank')!;
        expect(buyUpgrade(p, 'tank')).toBe(false); // broke
        p.bank = 10_000;
        for (let i = 0; i < tank.costs.length; i++) expect(buyUpgrade(p, 'tank')).toBe(true);
        expect(upgradeLevel(p, 'tank')).toBe(tank.costs.length);
        expect(nextCost(p, tank)).toBeNull();
        expect(buyUpgrade(p, 'tank')).toBe(false); // maxed
        expect(p.bank).toBe(10_000 - tank.costs.reduce((a, b) => a + b, 0));
    });

    it('buys a vehicle once, only when affordable, and equips what you own', () => {
        const p = newProgress();
        expect(p.owned).toEqual(['volga']);
        expect(p.equipped).toBe('volga');
        expect(buyVehicle(p, 'rangerover', 1200)).toBe(false); // broke
        p.bank = 3000;
        expect(buyVehicle(p, 'rangerover', 1200)).toBe(true);
        expect(p.bank).toBe(1800);
        expect(p.owned).toContain('rangerover');
        expect(p.equipped).toBe('rangerover'); // buying selects it
        expect(buyVehicle(p, 'rangerover', 1200)).toBe(false); // never charge twice
        expect(p.bank).toBe(1800);
        expect(buyVehicle(p, 'volga', 0)).toBe(false); // already owned
        expect(equipVehicle(p, 'ferrari')).toBe(false); // not owned
        expect(p.equipped).toBe('rangerover');
        expect(equipVehicle(p, 'volga')).toBe(true);
        expect(p.equipped).toBe('volga');
    });

    it('records vehicle ownership and equipment in saved progress (and defaults old files)', () => {
        const store = new MemorySaveService();
        const bought = purchaseVehicle('ferrari', 2500, store);
        expect(bought.ok).toBe(true);
        expect(bought.bought).toBe(false); // fresh store: no coins

        saveProgress(Object.assign(newProgress(), {
            bank: 5000,
            owned: ['rangerover'],
            equipped: 'rangerover',
        }), store);
        const buy = purchaseVehicle('ferrari', 2500, store);
        expect(buy.ok).toBe(true);
        expect(buy.bought).toBe(true);
        expect(loadProgress(store).equipped).toBe('ferrari');
        expect(loadProgress(store).bank).toBe(2500);

        const equip = equipVehicleAndSave('rangerover', store);
        expect(equip.ok).toBe(true);
        expect(equip.equipped).toBe(true);
        expect(loadProgress(store).equipped).toBe('rangerover');

        // An old progress file has no vehicle fields: the starter car is owned and equipped.
        const old = sanitizeProgress({ bank: 40, upgrades: { tank: 1 } });
        expect(old.owned).toEqual(['volga']);
        expect(old.equipped).toBe('volga');
        // Unknown/tampered ids are ignored; an unowned equipped car falls back.
        const tampered = sanitizeProgress({ owned: ['rangerover', 'nope', 'rangerover'], equipped: 'ferrari' });
        expect(tampered.owned).toEqual(['volga', 'rangerover']);
        expect(tampered.equipped).toBe('volga');
    });

    it('refunds the removed Drifter once and moves its drivers to the starter', () => {
        const store = new MemorySaveService();
        store.save(PROGRESS_KEY, { bank: 100, owned: ['volga', 'drifter', 'ferrari'], equipped: 'drifter' });
        const p = loadProgress(store);
        expect(p.owned).toEqual(['volga', 'ferrari']);
        expect(p.equipped).toBe('volga');
        expect(p.bank).toBe(600);
        // Saved: the Drifter is gone from the file, so loading again pays nothing more.
        saveProgress(p, store);
        expect(loadProgress(store).bank).toBe(600);
        // Another car chosen stays chosen; never having bought it pays nothing.
        expect(sanitizeProgress({ owned: ['drifter', 'ferrari'], equipped: 'ferrari' }).equipped).toBe('ferrari');
        expect(sanitizeProgress({ bank: 10, owned: ['volga'] }).bank).toBe(10);
    });

    it('applies levels from the original values, without compounding', () => {
        const cap = baseValue('vehicle.fuel.capacity');
        const kill = baseValue('zombies.killSpeed');
        applyUpgrades({ tank: 2, ram: 3 });
        applyUpgrades({ tank: 2, ram: 3 }); // twice: same result
        expect(VehicleConfig.fuel.capacity).toBeCloseTo(cap * 1.3);
        expect(GameplayConfig.zombies.killSpeed).toBeCloseTo(kill * 0.7);
        applyUpgrades({}); // back to stock
        expect(VehicleConfig.fuel.capacity).toBeCloseTo(cap);
        expect(GameplayConfig.zombies.killSpeed).toBeCloseTo(kill);
        expect(VehicleConfig.durability.damageTaken).toBe(1);
    });

    it('max armour still lets some damage through', () => {
        applyUpgrades({ armour: 5 });
        expect(VehicleConfig.durability.damageTaken).toBeGreaterThan(0.3);
        expect(VehicleConfig.durability.damageTaken).toBeLessThan(0.6);
        applyUpgrades({});
    });

    it('gets harder with every night survived, up to a cap', () => {
        expect(difficulty(0)).toEqual({ pace: 1, dayExtra: 0 });
        expect(difficulty(2).pace).toBeCloseTo(1.1);
        expect(difficulty(2).dayExtra).toBe(4);
        expect(difficulty(50)).toEqual({ pace: GameplayConfig.difficulty.maxPace, dayExtra: GameplayConfig.difficulty.maxDayExtra });
    });
});

describe('LocalSaveService', () => {
    const origStorage = (globalThis as { localStorage?: unknown }).localStorage;

    afterEach(() => {
        if (origStorage === undefined) delete (globalThis as { localStorage?: unknown }).localStorage;
        else (globalThis as { localStorage?: unknown }).localStorage = origStorage;
    });

    it('round-trips JSON, removes keys, and reports failures without throwing', () => {
        const backing = new Map<string, string>();
        let throwOnSet = false;
        let throwOnRemove = false;
        (globalThis as { localStorage?: unknown }).localStorage = {
            getItem: (k: string) => backing.get(k) ?? null,
            setItem: (k: string, v: string) => {
                if (throwOnSet) throw new Error('QuotaExceededError');
                backing.set(k, v);
            },
            removeItem: (k: string) => {
                if (throwOnRemove) throw new Error('SecurityError');
                backing.delete(k);
            },
        };

        const svc = new LocalSaveService('test.');
        expect(svc.storageKey('k')).toBe('test.k');
        expect(svc.save('k', { a: 1 })).toBe(true);
        expect(svc.load<{ a: number }>('k')).toEqual({ a: 1 });

        backing.set('test.bad', '{not json');
        expect(svc.load('bad')).toBeUndefined();

        throwOnSet = true;
        expect(svc.save('k', { a: 2 })).toBe(false);
        expect(svc.load<{ a: number }>('k')).toEqual({ a: 1 });

        throwOnRemove = true;
        expect(svc.remove('k')).toBe(false);

        throwOnRemove = false;
        expect(svc.remove('k')).toBe(true);
        expect(svc.load('k')).toBeUndefined();
    });
});

describe('coin system validation & anti-exploit guarantees', () => {
    it('sanitizes corrupt or tampered Progress payloads safely', () => {
        const clean = sanitizeProgress({
            bank: '9999',
            runs: -5,
            upgrades: { tank: 99, armour: -2, bogus: 3, engine: 2.8 },
            best: { distance: -10, time: Number.NaN, nights: 2.9, kills: '50', coins: Number.POSITIVE_INFINITY },
            credited: { '': 100, run1: -50, run2: 120.9 },
            finalized: ['run1', '', 123, 'run1'],
        });
        expect(clean.bank).toBe(0);
        expect(clean.runs).toBe(0);
        expect(clean.upgrades).toEqual({ tank: 5, engine: 2 });
        expect(clean.best).toEqual({ distance: 0, time: 0, nights: 2, kills: 0, coins: 0 });
        expect(clean.credited).toEqual({ run2: 120 });
        expect(clean.finalized).toEqual(['run1']);

        expect(sanitizeProgress(null)).toEqual(newProgress());
        expect(sanitizeProgress([1, 2, 3])).toEqual(newProgress());
    });

    it('sanitizes SavedRun, rejects invalid coordinates, and migrates legacy saves', () => {
        // Legacy save (no runId, no bankedCoins)
        const legacy = sanitizeSavedRun({
            version: 1,
            seed: 'ridge-1234',
            savedAt: 1700000000000,
            stats: { distance: 400, time: 90, coins: 250, kills: 30, nights: 1, fuel: 1.5, health: -0.2, inventory: { fuel: 2, repair: 'bad' } },
            weapons: { hasGun: 1, ammo: 50, grenades: -3 },
            timeOfDay: 26,
            car: { x: 10, z: 20, yaw: 0.5 },
            collected: ['a', 42, ''],
            killsAtDusk: 10,
        });
        expect(legacy).not.toBeNull();
        expect(legacy!.runId).toBe('legacy:1700000000000:ridge-1234');
        expect(legacy!.bankedCoins).toBe(0);
        expect(legacy!.stats.coins).toBe(250);
        expect(legacy!.stats.fuel).toBe(1);
        expect(legacy!.stats.health).toBe(0);
        expect(legacy!.stats.inventory).toEqual({ fuel: 2, repair: 0 });
        expect(legacy!.weapons).toEqual({ hasGun: true, ammo: 50, grenades: 0 });
        expect(legacy!.timeOfDay).toBe(2);
        expect(legacy!.collected).toEqual(['a']);
        expect(legacy!.vehicleId).toBe('volga'); // old saves had no vehicle: the starter

        // A saved run keeps the vehicle it was saved in.
        const saved = writeSavedRun('seed', { ...makeSnapshot(), vehicleId: 'rangerover' }, 'r1', 0, new MemorySaveService());
        expect(saved.saved.vehicleId).toBe('rangerover');

        // NaN car coordinates must be rejected
        expect(sanitizeSavedRun({
            version: 1,
            seed: 'ridge-1234',
            stats: newRunStats(),
            car: { x: Number.NaN, z: 0, yaw: 0 },
        })).toBeNull();
    });

    it('coins go in the bank as they are picked up, once each, and dying or an older save changes nothing', () => {
        const store = new MemorySaveService(), at = (coins: number) => ({ ...newRunStats(), time: 60, coins });
        saveRunAndBank('ridge-1000', makeSnapshot({ stats: at(20) }), 'run-1', store);
        expect(recordPlay('run-1', at(50), 'medium', store).progress.bank).toBe(50);
        expect(recordPlay('run-1', at(50), 'medium', store).progress.bank).toBe(50);
        // Back to the save from 20 coins: the same 30 again don't pay twice.
        expect(recordPlay('run-1', at(45), 'medium', store).progress.bank).toBe(50);
        expect(recordPlay('run-1', at(60), 'medium', store).progress.bank).toBe(60);
        expect(finalizeAndSaveRun('run-1', at(60), 60, store).progress.bank).toBe(60);
        // Storage full: what's really saved comes back, so it's tried again.
        store.failKeys.add('progress.v1');
        const r = recordPlay('run-2', at(10), 'medium', store);
        expect([r.ok, r.progress.bank, r.progress.credited['run-2']]).toEqual([false, 60, undefined]);
    });

    it('saveRunAndBank immediately banks coins, is idempotent on repeat saves, and tracks deltas across continue -> die', () => {
        const store = new MemorySaveService();
        const runId = 'run-1';

        // 1. Collect 100 coins and click Save -> immediately in bank!
        const snap1 = makeSnapshot({ stats: { ...newRunStats(), time: 60, coins: 100, kills: 10 } });
        const s1 = saveRunAndBank('ridge-1000', snap1, runId, store);
        expect(s1.ok).toBe(true);
        expect(s1.added).toBe(100);
        expect(s1.progress.bank).toBe(100);
        expect(s1.saved?.bankedCoins).toBe(100);
        expect(loadProgress(store).bank).toBe(100);

        // 2. Spam Save again immediately -> 0 added!
        const s2 = saveRunAndBank('ridge-1000', snap1, runId, store);
        expect(s2.ok).toBe(true);
        expect(s2.added).toBe(0);
        expect(loadProgress(store).bank).toBe(100);

        // 3. Player quits to menu and spends 60 coins in Garage -> bank is 40
        const buy1 = purchaseUpgrade('tank', store);
        expect(buy1.ok).toBe(true);
        expect(buy1.bought).toBe(true);
        expect(buy1.progress.bank).toBe(40);

        // 4. Player clicks Continue, earns 50 more coins (total 150), saves again -> +50 only!
        const snap2 = makeSnapshot({ stats: { ...newRunStats(), time: 140, coins: 150, kills: 25, distance: 2000 } });
        const s3 = saveRunAndBank('ridge-1000', snap2, runId, store);
        expect(s3.ok).toBe(true);
        expect(s3.added).toBe(50);
        expect(s3.progress.bank).toBe(90);

        // 5. Player continues, earns 20 more (total 170), and dies -> those 20 are lost; only the saved 150 count
        const finalStats = { ...newRunStats(), time: 200, coins: 170, kills: 35, distance: 3200 };
        const fin = finalizeAndSaveRun(runId, finalStats, 150, store);
        expect(fin.ok).toBe(true);
        expect(fin.progress.bank).toBe(90);
        expect(fin.progress.runs).toBe(1);
        expect(fin.progress.best.coins).toBe(150);
        expect(fin.progress.best.kills).toBe(35);
        expect(fin.records).toEqual([]); // first run never marks "New best!"

        // 6. Calling finalize again with the same runId (e.g. second tab / duplicate event) does nothing
        const dup = finalizeAndSaveRun(runId, finalStats, 150, store);
        expect(dup.progress.bank).toBe(90);
        expect(dup.progress.runs).toBe(1);
    });

    it('a run that was never saved banks nothing, but still counts for the other records', () => {
        const store = new MemorySaveService();
        const fin = finalizeAndSaveRun('never-saved', { ...newRunStats(), time: 90, coins: 150, kills: 12 }, 0, store);
        expect(fin.progress.bank).toBe(0);
        expect(fin.progress.best.coins).toBe(0);
        expect(fin.progress.best.kills).toBe(12);
        expect(fin.progress.runs).toBe(1);
    });

    it('an old save whose coins were never banked still pays out what was saved', () => {
        const store = new MemorySaveService();
        const fin = finalizeAndSaveRun('legacy:1:seed', { ...newRunStats(), time: 90, coins: 120 }, 80, store);
        expect(fin.progress.bank).toBe(80);
    });

    it('prevents cross-tab double-spending and cross-tab double-banking', () => {
        const store = new MemorySaveService();
        const p = newProgress();
        p.bank = 100;
        saveProgress(p, store);

        // Tab A buys Fuel tank (cost 60) -> bank becomes 40
        const tabA = purchaseUpgrade('tank', store);
        expect(tabA.bought).toBe(true);
        expect(tabA.progress.bank).toBe(40);

        // Tab B (which had stale UI thinking bank was 100) tries to buy Armour (cost 60)
        // Reloading latest storage sees only 40 left -> rejected!
        const tabB = purchaseUpgrade('armour', store);
        expect(tabB.ok).toBe(true);
        expect(tabB.bought).toBe(false);
        expect(tabB.progress.bank).toBe(40);
        expect(loadProgress(store).upgrades).toEqual({ tank: 1 });

        // Tab A and Tab B both run from the same saved runId
        const runId = 'shared-run';
        saveRunAndBank('seed', makeSnapshot({ stats: { ...newRunStats(), time: 50, coins: 80 } }), runId, store);
        expect(loadProgress(store).bank).toBe(120);

        // Tab B tries to save/finalize with a lower or equal coin count from stale state
        const staleSave = saveRunAndBank('seed', makeSnapshot({ stats: { ...newRunStats(), time: 40, coins: 60 } }), runId, store);
        expect(staleSave.added).toBe(0);
        expect(loadProgress(store).bank).toBe(120);
    });

    it('rolls back run save if progress persistence fails, and never mutates bank when run save fails', () => {
        const store = new MemorySaveService();
        const prevSnap = makeSnapshot({ stats: { ...newRunStats(), time: 30, coins: 50 } });
        expect(saveRunAndBank('seed', prevSnap, 'r1', store).ok).toBe(true);
        expect(loadProgress(store).bank).toBe(50);

        // Fail writing run.v1
        store.failKeys.add(SAVED_RUN_KEY);
        const failRun = saveRunAndBank('seed', makeSnapshot({ stats: { ...newRunStats(), time: 60, coins: 120 } }), 'r1', store);
        expect(failRun.ok).toBe(false);
        expect(failRun.added).toBe(0);
        expect(loadProgress(store).bank).toBe(50);
        expect(loadSavedRun(store)?.stats.coins).toBe(50);
        store.failKeys.delete(SAVED_RUN_KEY);

        // Fail writing progress.v1 -> must roll back run.v1 to 50 coins!
        store.failKeys.add(PROGRESS_KEY);
        const failProg = saveRunAndBank('seed', makeSnapshot({ stats: { ...newRunStats(), time: 60, coins: 120 } }), 'r1', store);
        expect(failProg.ok).toBe(false);
        expect(failProg.added).toBe(0);
        expect(loadProgress(store).bank).toBe(50);
        expect(loadSavedRun(store)?.stats.coins).toBe(50);
        store.failKeys.delete(PROGRESS_KEY);
    });

    it('clears saved runs by removing the key and caps run credit history', () => {
        const store = new MemorySaveService();
        const { saved, ok } = writeSavedRun('seed', makeSnapshot(), 'r1', 100, store);
        expect(ok).toBe(true);
        expect(saved.bankedCoins).toBe(100);
        expect(clearSavedRun(store)).toBe(true);
        expect(store.data.has(SAVED_RUN_KEY)).toBe(false);
        expect(loadSavedRun(store)).toBeNull();

        const p = newProgress();
        for (let i = 0; i < 40; i++) {
            creditRunCoins(p, `run-${i}`, 10);
            finalizeRun(p, `run-${i}`, { ...newRunStats(), time: 10, coins: 10 });
        }
        expect(p.bank).toBe(400);
        expect(Object.keys(p.credited).length).toBeLessThanOrEqual(24);
        expect(p.finalized.length).toBeLessThanOrEqual(24);
    });
});

describe('difficulty levels', () => {
    it('each level has fewer items and more zombies than the one before; medium changes nothing', () => {
        const l = GameplayConfig.difficultyLevels;
        const order = [l.easy, l.medium, l.hard, l.impossible];
        for (let i = 1; i < order.length; i++) {
            expect(order[i].items).toBeLessThan(order[i - 1].items);
            expect(order[i].zombies).toBeGreaterThan(order[i - 1].zombies);
        }
        expect(l.medium).toMatchObject({ items: 1, zombies: 1 });
    });

    it('a saved run keeps its level; old or broken saves are medium', () => {
        const raw = { version: 1, seed: 's', car: { x: 0, z: 0, yaw: 0 }, stats: {} };
        expect(sanitizeSavedRun({ ...raw, difficulty: 'impossible' })?.difficulty).toBe('impossible');
        expect(sanitizeSavedRun(raw)?.difficulty).toBe('medium');
        expect(sanitizeSavedRun({ ...raw, difficulty: 'toString' })?.difficulty).toBe('medium');
    });
});

describe('character upgrades and the armory\'s hand guns', () => {
    afterEach(() => applyUpgrades({}));

    it('upgrades the character, and swapping vehicles does not stack zombie or character upgrades', async () => {
        const { OnFootConfig } = await import('@/config/OnFootConfig');
        const { refreshUpgradeBase } = await import('@/gameplay/career/Progression');
        const run = OnFootConfig.runSpeed, kill = GameplayConfig.zombies.killSpeed;
        applyUpgrades({ legs: 2, ram: 2, toughness: 5 });
        expect(OnFootConfig.runSpeed).toBeCloseTo(run * 1.08);
        expect(OnFootConfig.damageTaken).toBeCloseTo(0.6);
        refreshUpgradeBase(); // what a vehicle swap does
        refreshUpgradeBase();
        expect(OnFootConfig.runSpeed).toBeCloseTo(run * 1.08);
        expect(GameplayConfig.zombies.killSpeed).toBeCloseTo(kill * 0.8);
        applyUpgrades({});
        expect(OnFootConfig.runSpeed).toBeCloseTo(run);
    });

    it('buys a hand gun once, picks it to start with, and keeps it through a save', async () => {
        const { buyHandGun, pickHandGun, newProgress, sanitizeProgress } = await import('@/gameplay/career/Progression');
        const { HandGunPrices } = await import('@/config/Armory');
        const p = newProgress();
        p.bank = HandGunPrices.ak47! - 1;
        expect(buyHandGun(p, 'ak47')).toBe(false);
        p.bank += 1;
        expect(buyHandGun(p, 'ak47')).toBe(true);
        expect(p.bank).toBe(0);
        expect(p.handGun).toBe('ak47');
        expect(buyHandGun(p, 'ak47')).toBe(false); // owned already
        expect(pickHandGun(p, 'm24')).toBe(false); // not owned
        expect(pickHandGun(p, null)).toBe(true);
        expect(p.handGun).toBeNull();
        pickHandGun(p, 'ak47');
        const back = sanitizeProgress(JSON.parse(JSON.stringify(p)));
        expect(back.ownedHandGuns).toEqual(['ak47']);
        expect(back.handGun).toBe('ak47');
        expect(sanitizeProgress({ ...p, ownedHandGuns: ['nope'], handGun: 'ak47' }).handGun).toBeNull();
    });
});

describe('the old car guns', () => {
    it('are refunded once, and the save forgets them', async () => {
        const { loadProgress, newProgress } = await import('@/gameplay/career/Progression');
        const data = new Map<string, string>();
        const store = {
            storageKey: (k: string) => k,
            load: <T>(k: string) => (data.has(k) ? JSON.parse(data.get(k)!) as T : undefined),
            save: (k: string, v: unknown) => { data.set(k, JSON.stringify(v)); return true; },
        } as unknown as SaveService;
        store.save('progress.v1', { ...newProgress(), xp: 1, bank: 10, ownedWeapons: ['rifle', 'lmg', 'rpg'], equippedWeapon: 'lmg' });
        const p = loadProgress(store);
        expect(p.bank).toBe(10 + 800 + 2500);
        expect(p.ownedWeapons).toEqual(['rifle']);
        expect(p.equippedWeapon).toBe('rifle');
        expect(loadProgress(store).bank).toBe(10 + 800 + 2500); // not twice
    });
});

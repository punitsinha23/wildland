import { describe, expect, it } from 'vitest';
import { Upgrades } from '@/config/UpgradeConfig';
import { VEHICLE_IDS } from '@/config/VehicleIds';
import { REMOVED_WEAPON_PRICES, WEAPON_IDS } from '@/config/WeaponIds';
import type { SaveService } from '@/core/SaveService';
import { awardBadges, creditPlay, MAX_PLAYED, newCareer, runXp, skipPlay } from '@/gameplay/career/Career';
import { finalizeAndSaveRun, loadProgress, newProgress, PROGRESS_KEY, purchaseVehicle, recordPlay, sanitizeProgress, saveProgress } from '@/gameplay/career/Progression';
import { newRunStats, type RunStats } from '@/gameplay/run/RunStats';
import { loadSavedRun, saveRunAndBank } from '@/gameplay/run/SaveGame';

const run = (s: Partial<RunStats>): RunStats => ({ ...newRunStats(), time: 60, ...s });

function memory(): SaveService {
    const data = new Map<string, string>();
    return {
        storageKey: (k) => k,
        load: <T>(k: string) => (data.has(k) ? JSON.parse(data.get(k)!) as T : undefined),
        save: (k, v) => { data.set(k, JSON.stringify(v)); return true; },
        remove: (k) => { data.delete(k); return true; },
    };
}

describe('XP', () => {
    it('pays the plan\'s example run, more on harder levels and more for later nights', () => {
        const t = { ...newCareer(), kills: 150, headshots: 30, rivals: 2, nights: 1, distance: 10_000 };
        expect(runXp(t, 'medium')).toBe(2450);
        expect(runXp(t, 'impossible')).toBe(3675);
        expect(runXp({ ...newCareer(), nights: 3 }, 'medium')).toBe(250 + 350 + 450);
    });

    it('counts a run once, however often it is credited or replayed from an older save', () => {
        const p = newProgress();
        expect(creditPlay(p, 'r', run({ kills: 50 }), 'medium').xp).toBe(500);
        expect(creditPlay(p, 'r', run({ kills: 50 }), 'medium').xp).toBe(0);
        expect(creditPlay(p, 'r', run({ kills: 20 }), 'medium').xp).toBe(0); // back to an older save
        expect(creditPlay(p, 'r', run({ kills: 60 }), 'medium').xp).toBe(100);
        expect(p.career.kills).toBe(60);
        expect(creditPlay(p, 'r2', run({ kills: 10 }), 'medium').xp).toBe(100); // another run counts in full
        expect(p.career.kills).toBe(70);
    });

    it('does not lose fractions when a run is counted bit by bit', () => {
        const a = newProgress(), b = newProgress();
        for (let m = 0; m <= 5000; m += 7) creditPlay(a, 'r', run({ distance: m, kills: Math.floor(m / 100) }), 'easy');
        creditPlay(a, 'r', run({ distance: 5000, kills: 50 }), 'easy');
        creditPlay(b, 'r', run({ distance: 5000, kills: 50 }), 'easy');
        expect(a.xp).toBe(b.xp);
    });

    it('does not pay again for what a continued co-op world brings along', () => {
        const p = newProgress();
        skipPlay(p, 'new', run({ kills: 80 }));
        expect(creditPlay(p, 'new', run({ kills: 85 }), 'medium').xp).toBe(50);
        expect(p.career.kills).toBe(5);
    });

    it('is kept when you die without ever saving (the coins are not)', () => {
        const store = memory();
        const { progress, earned } = finalizeAndSaveRun('r', run({ kills: 120, coins: 70 }), 0, store, 'hard');
        expect(earned.xp).toBe(1500 + 200);
        expect(progress).toMatchObject({ xp: 1700, bank: 0, badges: ['kills-100'] });
        expect(loadProgress(store)).toEqual(progress);
        expect(finalizeAndSaveRun('r', run({ kills: 120 }), 0, store, 'hard').progress.xp).toBe(1700);
    });

    it('is the same whether it was recorded while playing, saving or at the end', () => {
        const store = memory();
        recordPlay('r', run({ kills: 30 }), 'medium', store);
        saveRunAndBank('seed', {
            stats: run({ kills: 40, headshots: 5, farthest: 900, badgeXp: 200 }), weapons: { hasGun: false, ammo: 0, grenades: 0 }, timeOfDay: 12,
            car: { x: 0, z: 0, yaw: 0 }, collected: [], killsAtDusk: -1, vehicleId: 'volga', difficulty: 'medium',
        }, 'r', store);
        expect(loadProgress(store).xp).toBe(450);
        expect(loadSavedRun(store)!.stats).toMatchObject({ headshots: 5, farthest: 900, badgeXp: 200 });
        expect(finalizeAndSaveRun('r', run({ kills: 50, headshots: 5 }), 0, store).progress.xp).toBe(550);
    });

    it('remembers only so many runs', () => {
        const p = newProgress();
        for (let i = 0; i < MAX_PLAYED + 20; i++) creditPlay(p, `r${i}`, run({ kills: 1 }), 'medium');
        expect(Object.keys(p.played).length).toBe(MAX_PLAYED);
        expect(p.career.kills).toBe(MAX_PLAYED + 20);
    });
});

describe('earning badges', () => {
    it('happens once, and career badges add up over runs', () => {
        const p = newProgress();
        expect(creditPlay(p, 'a', run({ kills: 600 }), 'medium').badges.map((b) => b.id)).toEqual(['kills-100', 'kills-200', 'kills-500']);
        expect(creditPlay(p, 'b', run({ kills: 600 }), 'medium').badges.map((b) => b.id)).toEqual(['career-kills-1000']);
    });

    it('needs Impossible for the Impossible one', () => {
        const won = (d: 'hard' | 'impossible') => creditPlay(newProgress(), 'r', run({ nights: 3 }), d).badges.map((b) => b.id);
        expect(won('hard')).toEqual(['first-night', 'nights-3']);
        expect(won('impossible')).toContain('impossible-3');
    });

    it('pays each rank\'s coins once, also for ranks passed in one go', () => {
        const p = newProgress();
        p.xp = 2500;
        expect(creditPlay(p, 'r', run({ kills: 99, rivals: 4, nights: 0, distance: 0 }), 'medium').ranks.map((r) => r.name)).toEqual(['Scavenger']);
        expect(p.bank).toBe(100);
        expect(awardBadges(p).ranks).toEqual([]);
        expect(p.bank).toBe(100);
        const q = newProgress();
        creditPlay(q, 'r', run({ rivals: 100 }), 'medium');
        expect(q.bank).toBe(100 + 200);
    });
});

describe('progress files', () => {
    it('from before XP get the badges their best run earned, once', () => {
        const store = memory();
        store.save(PROGRESS_KEY, { bank: 50, best: { kills: 250, nights: 1, distance: 12_000, time: 900, coins: 10 } });
        const p = loadProgress(store);
        expect(p.badges).toEqual(['kills-100', 'kills-200', 'first-night', 'drive-10']);
        expect(p).toMatchObject({ xp: 800, bank: 50, career: { kills: 250, nights: 1, distance: 12_000 } });
        saveProgress(p, store);
        expect(loadProgress(store)).toEqual(p);
    });

    it('keep everything a player has honestly bought, and only relock old playtest files', () => {
        const all = { owned: [...VEHICLE_IDS], ownedWeapons: [...WEAPON_IDS, ...Object.keys(REMOVED_WEAPON_PRICES)], upgrades: Object.fromEntries(Upgrades.map((u) => [u.id, u.costs.length])) };
        expect(sanitizeProgress(all).owned).toEqual(['volga']);
        expect(sanitizeProgress(all).badges).toEqual([]);

        const store = memory();
        const last = VEHICLE_IDS.at(-1)!;
        saveProgress({ ...newProgress(), ...all, owned: VEHICLE_IDS.slice(0, -1), ownedWeapons: [...WEAPON_IDS], bank: 5000 }, store);
        expect(purchaseVehicle(last, 3000, store).bought).toBe(true);
        const p = loadProgress(store);
        expect(p.owned).toEqual([...VEHICLE_IDS]);
        expect(p.upgrades).toEqual(all.upgrades);
        expect(p.badges).toContain('all-vehicles');
    });

    it('with broken XP data are cleaned up', () => {
        const p = sanitizeProgress({ xp: -5, badges: ['kills-100', 'kills-100', 'nope', 3], career: { kills: '9', distance: 4.5 }, played: { '': {}, r: { kills: 3.9 }, x: null } });
        expect(p).toMatchObject({ xp: 0, badges: ['kills-100'], career: { kills: 0, distance: 4.5 } });
        expect(p.played).toEqual({ r: { ...newCareer(), kills: 3 }, x: newCareer() });
    });
});

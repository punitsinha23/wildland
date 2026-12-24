import { describe, expect, it } from 'vitest';
import type { SaveService } from '@/core/SaveService';
import { creditRunCoins, loadProgress, newProgress, PROGRESS_KEY, saveProgress } from '@/gameplay/career/Progression';
import { carryWorld, coopWorldKey, markDown, payRevive, payReviveAndSave, revivePrice, reviveOffer, worldMark } from '@/gameplay/revive/Revive';

function memory(canSave = () => true): SaveService {
    const m = new Map<string, string>();
    return {
        load: <T>(k: string) => (m.has(k) ? JSON.parse(m.get(k)!) as T : undefined),
        save: (k, v) => { if (!canSave()) return false; m.set(k, JSON.stringify(v)); return true; },
        remove: (k) => m.delete(k),
        storageKey: (k) => k,
    };
}

describe('paying to come back', () => {
    it('starts at 50 and doubles every time in the same world', () => {
        expect([0, 1, 2, 3, 4].map(revivePrice)).toEqual([50, 100, 200, 400, 800]);
        const p = { ...newProgress(), bank: 1000 };
        expect(payRevive(p, 'a', 'a', 0)).toBe(0);
        expect(payRevive(p, 'a', 'a', 0)).toBe(0);
        expect(p.bank).toBe(850);
        expect(reviveOffer(p, 'a', 'a', 0).price).toBe(200);
        expect(reviveOffer(p, 'b', 'b', 0).price).toBe(50); // another world
    });

    it('uses coins that are not banked first, then the bank', () => {
        const p = { ...newProgress(), bank: 40 };
        expect(payRevive(p, 'a', 'a', 30)).toBe(30);
        expect(p.bank).toBe(20);
    });

    it('cannot be paid without enough coins, and changes nothing then', () => {
        const p = { ...newProgress(), bank: 20 }, before = structuredClone(p);
        expect(reviveOffer(p, 'a', 'a', 10)).toMatchObject({ coins: 30, missing: 20 });
        expect(payRevive(p, 'a', 'a', 10)).toBeNull();
        expect(p).toEqual(before);
    });

    it('never counts a coin twice: banked run coins are the bank\'s, spent ones are not banked later', () => {
        const p = newProgress();
        creditRunCoins(p, 'r', 60); // saved with 60
        expect(reviveOffer(p, 'r', 'r', 80).coins).toBe(80); // 20 new + 60 in the bank
        const run = 80 - payRevive(p, 'r', 'r', 80)!;
        expect([run, p.bank]).toEqual([60, 30]);
        expect(creditRunCoins(p, 'r', run)).toBe(0);
        expect(creditRunCoins(p, 'r', run + 5)).toBe(5);
        expect(p.bank).toBe(35);
    });

    it('remembers the price and being dead after a reload, until it is paid', () => {
        const store = memory(), world = coopWorldKey('ABCD', 'seed');
        saveProgress({ ...newProgress(), bank: 500 }, store);
        markDown(world, store);
        expect(worldMark(loadProgress(store), world)).toEqual({ revives: 0, down: true });
        payReviveAndSave(world, 'r', 0, store);
        expect(worldMark(loadProgress(store), world)).toEqual({ revives: 1, down: false });
        expect(loadProgress(store).bank).toBe(450);
    });

    it('takes a saved co-op world\'s price along into a new room', () => {
        const store = memory(), old = coopWorldKey('ABCD', 's'), now = coopWorldKey('WXYZ', 's');
        saveProgress({ ...newProgress(), bank: 500 }, store);
        payReviveAndSave(old, 'r', 0, store);
        markDown(old, store);
        expect(worldMark(carryWorld(old, now, store), now)).toEqual({ revives: 1, down: true });
        payReviveAndSave(now, 'r', 0, store);
        expect(worldMark(carryWorld(now, now, store), now)).toEqual({ revives: 2, down: false });
    });

    it('charges nothing when the payment cannot be saved, and survives broken files', () => {
        let works = true;
        const store = memory(() => works);
        saveProgress({ ...newProgress(), bank: 100 }, store);
        works = false;
        expect(payReviveAndSave('a', 'a', 0, store)).toMatchObject({ ok: false, fromRun: null, progress: { bank: 100 } });
        works = true;
        store.save(PROGRESS_KEY, { bank: 5, worlds: { a: { revives: -3, down: 'yes' }, b: 7 } });
        expect(loadProgress(store).worlds).toEqual({ a: { revives: 0, down: false } });
    });
});

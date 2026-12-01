import { describe, expect, it } from 'vitest';
import { Upgrades } from '@/config/UpgradeConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { applyUpgrades, bankRun, baseValue, buyUpgrade, newProgress, nextCost, upgradeLevel } from '@/gameplay/Progression';
import { difficulty } from '@/gameplay/Difficulty';
import { newRunStats } from '@/gameplay/RunStats';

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

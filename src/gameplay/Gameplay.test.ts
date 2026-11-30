import { describe, it, expect } from 'vitest';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { pickupsInCell } from '@/gameplay/PickupPlacement';
import { applyDamage, burnFuel, crashDamage, refill } from '@/gameplay/Survival';
import { newRunStats } from '@/gameplay/RunStats';
import { VehicleConfig } from '@/config/VehicleConfig';
import { GameplayConfig } from '@/config/GameplayConfig';

const cells = (gen: TerrainGenerator, from: number, to: number) => {
    const out = [];
    for (let cz = from; cz < to; cz++) for (let cx = from; cx < to; cx++) out.push(...pickupsInCell(gen, cx, cz, 0, 0));
    return out;
};

describe('pickup placement', () => {
    it('is deterministic per seed and differs between seeds', () => {
        const a = cells(new TerrainGenerator('alpha'), -4, 4);
        const b = cells(new TerrainGenerator('alpha'), -4, 4);
        const c = cells(new TerrainGenerator('beta'), -4, 4);
        expect(a).toEqual(b);
        expect(a.length).toBeGreaterThan(5); // 64 cells near spawn, even in this hilly seed
        expect(c.map((p) => p.id)).not.toEqual(a.map((p) => p.id));
    });

    it('has unique ids, stays inside its cell and off steep slopes', () => {
        const gen = new TerrainGenerator('alpha');
        const size = GameplayConfig.pickups.cellSize;
        const ids = new Set<string>();
        for (let cz = -5; cz < 5; cz++) for (let cx = -5; cx < 5; cx++) {
            for (const p of pickupsInCell(gen, cx, cz, 0, 0)) {
                expect(ids.has(p.id)).toBe(false);
                ids.add(p.id);
                expect(Math.floor(p.x / size)).toBe(cx);
                expect(Math.floor(p.z / size)).toBe(cz);
                expect(gen.slope(p.x, p.z)).toBeLessThanOrEqual(GameplayConfig.pickups.maxSlope);
                expect(p.y).toBeCloseTo(gen.height(p.x, p.z), 5);
            }
        }
    });

    it('gets rarer far from spawn', () => {
        const gen = new TerrainGenerator('alpha');
        const near = cells(gen, -6, 6).filter((p) => p.type === 'fuel').length;
        let far = 0;
        for (let cz = 200; cz < 212; cz++) for (let cx = 200; cx < 212; cx++) {
            far += pickupsInCell(gen, cx, cz, 0, 0).filter((p) => p.type === 'fuel').length;
        }
        expect(far).toBeLessThan(near);
    });
});

describe('survival rules', () => {
    it('a full tank lasts 6–7 minutes at full throttle, and much less boosting', () => {
        const time = (boost: boolean) => {
            const s = newRunStats();
            let t = 0;
            while (s.fuel > 0 && t < 3600) { burnFuel(s, VehicleConfig.fuel, 1, boost, 0.1); t += 0.1; }
            return t;
        };
        expect(time(false)).toBeGreaterThan(360);
        expect(time(false)).toBeLessThan(420);
        expect(time(true)).toBeLessThan(time(false) / 2);
    });

    it('reports the step the tank runs dry exactly once', () => {
        const s = newRunStats();
        s.fuel = 0.0001;
        expect(burnFuel(s, VehicleConfig.fuel, 1, false, 1)).toBe(true);
        expect(burnFuel(s, VehicleConfig.fuel, 1, false, 1)).toBe(false);
        expect(s.fuel).toBe(0);
    });

    it('damage grows with crash speed but no single crash is brutal', () => {
        const d = VehicleConfig.durability;
        const kmh = (v: number) => v / 3.6;
        expect(crashDamage(kmh(12), 0, d)).toBe(0);                 // bump into a tree at walking-ish pace
        expect(crashDamage(kmh(50), 0, d)).toBeGreaterThan(0.08);   // 50 km/h into a tree: noticeable…
        expect(crashDamage(kmh(50), 0, d)).toBeLessThan(0.16);      // …but nowhere near half
        expect(crashDamage(kmh(100), 0, d)).toBeLessThan(0.35);     // flat out: a big chunk, still survivable
        expect(crashDamage(kmh(300), 0, d)).toBe(d.maxDamagePerHit);
        expect(crashDamage(0, 6, d)).toBe(0);                       // ~2 m drop: free
        const tenMetres = Math.sqrt(2 * 9.81 * 10);
        expect(crashDamage(0, tenMetres, d)).toBeLessThan(0.12);
        const s = newRunStats();
        expect(applyDamage(s, 2)).toBe(1);
        expect(s.health).toBe(0);
    });

    it('refills cap at full', () => {
        expect(refill(0.9, 0.35)).toBeCloseTo(0.1);
        expect(refill(0.2, 0.35)).toBeCloseTo(0.35);
    });
});

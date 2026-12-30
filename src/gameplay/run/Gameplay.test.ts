import { isFoundGun } from '@/config/OnFootConfig';
import { describe, it, expect } from 'vitest';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { isAmmoPickup, pickupsInCell } from '@/gameplay/pickups/PickupPlacement';
import { applyDamage, burnFuel, crashDamage, crashInjury, refill } from '@/gameplay/run/Survival';
import { newRunStats } from '@/gameplay/run/RunStats';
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
        const near = cells(gen, -6, 6).length;
        let far = 0;
        for (let cz = 200; cz < 212; cz++) for (let cx = 200; cx < 212; cx++) far += pickupsInCell(gen, cx, cz, 0, 0).length;
        expect(far).toBeLessThan(near);
    });

    it('puts at most one pickup in a cell (and maybe a box of ammo and a melee weapon besides), fuel and repair kits about equally often, weapons a third', () => {
        const gen = new TerrainGenerator('alpha');
        const n: Record<string, number> = { fuel: 0, repair: 0, gun: 0, grenade: 0 };
        for (let cz = -20; cz < 20; cz++) for (let cx = -20; cx < 20; cx++) {
            const ps = pickupsInCell(gen, cx, cz, 0, 0).filter((p) => !/^(ammo|melee|house):/.test(p.id));
            expect(ps.length).toBeLessThanOrEqual(1);
            for (const p of ps) n[isFoundGun(p.type) ? 'gun' : p.type]++; // a found gun lies where ammo would
        }
        expect(Math.abs(n.fuel - n.repair)).toBeLessThan(0.3 * (n.fuel + n.repair) / 2);
        const all = n.fuel + n.repair + n.gun + n.grenade;
        expect((n.gun + n.grenade) / all).toBeGreaterThan(0.25);
        expect((n.gun + n.grenade) / all).toBeLessThan(0.45);
        expect(n.grenade).toBeLessThan(n.gun);
    });

    it('leaves plenty of ammo about: at least twice what the cells\' own items give, in the wild as in towns', () => {
        const gen = new TerrainGenerator('alpha');
        const n = { wild: [0, 0], town: [0, 0] }, size = GameplayConfig.pickups.cellSize;
        for (let cz = -30; cz < 30; cz++) for (let cx = -30; cx < 30; cx++) {
            const at = gen.sample((cx + 0.5) * size, (cz + 0.5) * size).town > 0.3 ? n.town : n.wild;
            for (const p of pickupsInCell(gen, cx, cz, 0, 0)) {
                if (p.id.startsWith('ammo:')) expect(isAmmoPickup(p.type)).toBe(true);
                if (isAmmoPickup(p.type)) at[p.id.startsWith('ammo:') ? 1 : 0]++;
            }
        }
        for (const [own, extra] of [n.wild, n.town]) expect(own + extra).toBeGreaterThan(1.8 * own);
    });
});

describe('survival rules', () => {
    it('a full tank lasts ~3.5 minutes flat out, ~5 driving normally, and much less boosting', () => {
        const time = (boost: boolean, pedal = 1) => {
            const s = newRunStats();
            let t = 0;
            while (s.fuel > 0 && t < 3600) { burnFuel(s, VehicleConfig.fuel, pedal, boost, 0.1); t += 0.1; }
            return t;
        };
        expect(time(false)).toBeGreaterThan(190);
        expect(time(false)).toBeLessThan(230);
        expect(time(false, 0.65)).toBeGreaterThan(270);
        expect(time(false, 0.65)).toBeLessThan(330);
        expect(time(true)).toBeLessThan(time(false) / 2);
    });

    it('reports the step the tank runs dry exactly once', () => {
        const s = newRunStats();
        s.fuel = 0.0001;
        expect(burnFuel(s, VehicleConfig.fuel, 1, false, 1)).toBe(true);
        expect(burnFuel(s, VehicleConfig.fuel, 1, false, 1)).toBe(false);
        expect(s.fuel).toBe(0);
    });

    it('bumps are free, and hard crashes wreck the truck in a few hits', () => {
        const d = VehicleConfig.durability;
        const kmh = (v: number) => v / 3.6;
        expect(crashDamage(kmh(8), 0, d)).toBe(0);                  // bump at walking-ish pace: nothing
        expect(crashDamage(kmh(50), 0, d)).toBeCloseTo(0.137, 2);   // 50 km/h into a tree hurts…
        expect(crashDamage(kmh(100), 0, d)).toBeCloseTo(0.303, 2);  // …flat out, three or four wreck it
        expect(crashDamage(kmh(300), 0, d)).toBe(d.maxDamagePerHit);
        expect(crashDamage(0, 6, d)).toBe(0);                       // ~2 m drop: free
        expect(crashDamage(0, Math.sqrt(2 * 9.81 * 10), d)).toBeCloseTo(0.084, 2); // 10 m drop
        const s = newRunStats();
        expect(applyDamage(s, 2)).toBe(1);
        expect(s.health).toBe(0);
    });

    it('refills cap at full', () => {
        expect(refill(0.9, 0.35)).toBeCloseTo(0.1);
        expect(refill(0.2, 0.35)).toBeCloseTo(0.35);
    });
});

describe('difficulty and pickups', () => {
    it('harder levels keep a subset of the same pickups', () => {
        const gen = new TerrainGenerator('difficulty-test');
        const ids = (abundance: number) => {
            const out: string[] = [];
            for (let z = -8; z < 8; z++) for (let x = -8; x < 8; x++) {
                out.push(...pickupsInCell(gen, x, z, 0, 0, GameplayConfig.pickups, abundance).map((p) => p.id));
            }
            return out;
        };
        const l = GameplayConfig.difficultyLevels;
        const medium = ids(l.medium.items), hard = ids(l.hard.items);
        expect(hard.length).toBeLessThan(medium.length);
        expect(ids(l.impossible.items).length).toBeLessThan(hard.length);
        expect(ids(l.easy.items).length).toBeGreaterThan(medium.length);
        for (const id of hard) expect(medium).toContain(id);
    });

    it('a match has about twice the pickups, the solo ones included', () => {
        const gen = new TerrainGenerator('difficulty-test');
        const ids = (abundance: number) => {
            const out: string[] = [];
            for (let z = -8; z < 8; z++) for (let x = -8; x < 8; x++) {
                out.push(...pickupsInCell(gen, x, z, 0, 0, GameplayConfig.pickups, abundance).map((p) => p.id));
            }
            return out;
        };
        const medium = GameplayConfig.difficultyLevels.medium.items;
        const solo = ids(medium), match = ids(medium * GameplayConfig.multiplayer.items);
        expect(match.length).toBeGreaterThan(solo.length * 1.6);
        for (const id of solo) expect(match).toContain(id); // same world, just more in it
    });
});

describe('the person in a crash', () => {
    it('is hurt, but only killed if the car is finished too', () => {
        expect(crashInjury(0.2, 1, true, 0.1)).toBeCloseTo(0.2);
        expect(crashInjury(0.2, 0.15, true, 0.1)).toBeCloseTo(0.05); // left with 10%
        expect(crashInjury(0.2, 0.06, true, 0.1)).toBe(0);           // never gives any back
        expect(crashInjury(0.2, 0.15, false, 0.1)).toBeCloseTo(0.2); // the car died: so may you
    });
});

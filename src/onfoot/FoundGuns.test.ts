import { describe, expect, it } from 'vitest';
import { Firearms } from '@/onfoot/Firearms';
import { MELEE_IDS, DEFAULT_HIT, FOUND_GUN_IDS, FootGuns, isFoundGun } from '@/config/OnFootConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { AMMO_PICKUP, ammoKind, ammoOfPickup, ammoOrGun, isAmmoPickup, pickupsInCell } from '@/gameplay/pickups/PickupPlacement';
import { AMMO_TYPES, type AmmoType } from '@/config/Ammo';
import type { FootGunId } from '@/config/OnFootConfig';

/** The same rounds for every gun. */
const all = (n: number) => () => n;
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { sanitizeSavedRun } from '@/gameplay/run/SaveGame';
import { newRunStats } from '@/gameplay/run/RunStats';

describe('found guns', () => {
    it('go straight into your hands, and you switch through all you carry', () => {
        const g = new Firearms();
        g.reset(all(60));
        expect(g.take('shotgun')).toBe(true);
        expect(g.take('shotgun')).toBe(false);
        g.take('ak47');
        const seen = [g.gun.id];
        for (let i = 0; i < 4; i++) { g.switchGun(all(60)); seen.push(g.gun.id); }
        expect(seen).toEqual(['ak47', 'shotgun', 'm4', 'pistol', 'ak47']);
    });

    it('each fires its own kind of ammo, one round a shot', () => {
        const g = new Firearms();
        const stock: Record<AmmoType, number> = { rifle: 3, pistol: 0, shells: 0, sniper: 2 };
        const reserve = (id: FootGunId) => { const t = FootGuns[id].ammo; return t ? stock[t] : 0; };
        g.reset(reserve);
        g.take('sniper');
        expect(g.shots('sniper', reserve)).toBe(2);
        let fired = 0;
        for (let t = 0; t < 600; t++) {
            const e = g.update(1 / 60, true, reserve);
            if (e === 'fire') { fired++; stock[g.gun.ammo!] -= g.gun.rounds; }
            if (e === 'empty') break;
        }
        expect([fired, stock.sniper, stock.rifle]).toEqual([2, 0, 3]); // the rifle rounds untouched
        expect(g.next(reserve)).toBe('m4'); // no sniper rounds left, but the M4 still fires
        stock.rifle = 0;
        expect(g.next(reserve)).toBe('pistol'); // which never runs out
    });

    it('every gun has its kind of ammo, and only the pistol and melee weapons need none', () => {
        expect(FootGuns.m4.ammo).toBe('rifle');
        expect(FootGuns.ak47.ammo).toBe('rifle');
        expect(FootGuns.uzi.ammo).toBe('pistol');
        expect(FootGuns.deagle.ammo).toBe('pistol');
        expect(FootGuns.sawnoff.ammo).toBe('shells');
        expect(FootGuns.m82b.ammo).toBe('sniper');
        for (const id of FOUND_GUN_IDS) expect(FootGuns[id].ammo === null).toBe(FootGuns[id].melee);
        expect(FootGuns.pistol.ammo).toBeNull();
        for (const id of FOUND_GUN_IDS) if (!FootGuns[id].melee) expect(FootGuns[id].rounds).toBe(1);
    });

    it('ammo boxes come in all four kinds, more rifle rounds out in the wild', () => {
        for (const t of AMMO_TYPES) expect(ammoOfPickup(AMMO_PICKUP[t])).toBe(t);
        const count = (town: boolean) => {
            const n: Record<string, number> = {};
            for (let i = 0; i < 1000; i++) { const k = ammoKind(i / 1000, town); n[k] = (n[k] ?? 0) + 1; }
            return n;
        };
        const wild = count(false), town = count(true);
        for (const t of AMMO_TYPES) expect(wild[t]).toBeGreaterThan(0);
        expect(wild.rifle).toBeGreaterThan(town.rifle);
        expect(town.sniper).toBeGreaterThan(wild.sniper);
        // …and they really lie in the world.
        const gen = new TerrainGenerator('alpha'), kinds = new Set<string>();
        for (let cz = -20; cz < 20; cz++) for (let cx = -30; cx < 30; cx++) for (const p of pickupsInCell(gen, cx, cz, 0, 0)) if (isAmmoPickup(p.type)) kinds.add(p.type);
        expect(kinds.size).toBe(4);
    });

    it('skip guns with nothing to fire, down to the pistol', () => {
        const g = new Firearms();
        g.reset(all(0));
        g.take('uzi');
        expect(g.switchGun(all(0))).toBe(true);
        expect(g.gun.id).toBe('pistol');
        expect(g.switchGun(all(0))).toBe(false);
    });

    it('lie in the world where ammo would have been, and every kind can turn up', () => {
        const gen = new TerrainGenerator('alpha'), seen = new Set<string>();
        for (let cz = -20; cz < 20; cz++) for (let cx = -30; cx < 30; cx++) {
            for (const p of pickupsInCell(gen, cx, cz, 0, 0)) if (p.id.startsWith('gun:') && !isAmmoPickup(p.type)) seen.add(p.type);
        }
        expect(seen.size).toBeGreaterThan(10);
        const possible = new Set(Array.from({ length: 1000 }, (_, i) => ammoOrGun(0, i / 1000, true)));
        expect([...possible].sort()).toEqual(FOUND_GUN_IDS.filter((id) => !FootGuns[id].melee).sort()); // (melee weapons have their own places)
        expect(ammoOrGun(0.99, 0, true)).toBe('gun');
        expect(ammoOrGun(0.3, 0, true)).not.toBe('gun'); // in town
        expect(ammoOrGun(0.5, 0, false)).toBe('gun'); // out in the wild
        expect(ammoOrGun(0.2, 0, false)).not.toBe('gun'); // but guns turn up there too
    });

    it('are saved with the run; unknown ones are ignored', () => {
        const raw = { version: 1, seed: 's', car: { x: 0, z: 0, yaw: 0 }, stats: newRunStats(), weapons: { hasGun: true, ammo: 5, grenades: 0, found: ['sniper', 'laser', 'sniper'] } };
        expect(sanitizeSavedRun(raw)!.weapons.found).toEqual(['sniper']);
        expect(sanitizeSavedRun({ ...raw, weapons: { hasGun: true, ammo: 5, grenades: 0 } })!.weapons.found).toBeUndefined();
        const g = new Firearms();
        g.reset(() => 60, ['sniper']);
        expect([g.has('sniper'), g.has('uzi'), g.gun.id]).toEqual([true, false, 'm4']);
    });

    it('melee weapons need no ammo and never reload', () => {
        const g = new Firearms();
        g.reset(() => 0);
        g.take('katana');
        let swings = 0;
        for (let t = 0; t < 300; t++) if (g.update(1 / 60, true, () => 0) === 'fire') swings++;
        expect(swings).toBeGreaterThanOrEqual(8); // two a second for five seconds, less taking it out
        expect(g.reload(() => 0)).toBe(false);
        expect(g.loaded('katana', () => 0)).toBe(Infinity);
        g.switchGun(() => 0);
        expect(g.gun.id).toBe('pistol');
    });

    it('every gun hurts and can be fired', () => {
        for (const id of FOUND_GUN_IDS) {
            const w = FootGuns[id];
            expect(w.damage, id).toBeGreaterThan(0);
            expect(w.melee ? w.range < 3 : w.rounds > 0 && w.magazine > 0, id).toBe(true);
        }
    });

    it('test mode hands you any weapon, loaded, as often as you like', () => {
        const g = new Firearms();
        g.reset(() => 300);
        g.holster();
        for (const id of ['m82b', 'katana', 'm4', 'm82b'] as const) {
            g.tryOut(id);
            expect([g.gun.id, g.holstered, g.loaded(id, () => 300) >= FootGuns[id].magazine]).toEqual([id, false, true]);
        }
    });

    it('are found mostly in towns', () => {
        const gen = new TerrainGenerator('alpha'), size = GameplayConfig.pickups.cellSize, n = { town: [0, 0], wild: [0, 0] };
        for (let cz = -25; cz < 25; cz++) for (let cx = -25; cx < 25; cx++) {
            const where = gen.sample((cx + 0.5) * size, (cz + 0.5) * size).town > 0.3 ? n.town : n.wild;
            where[0]++;
            for (const p of pickupsInCell(gen, cx, cz, 0, 0)) if (isFoundGun(p.type)) where[1]++;
        }
        expect(n.town[0]).toBeGreaterThan(3);
        expect(n.town[1] / n.town[0]).toBeGreaterThan(5 * (n.wild[1] / n.wild[0]));
    });

    it('have their own sights', () => {
        const kinds = new Set(FOUND_GUN_IDS.filter((id) => !FootGuns[id].melee).map((id) => FootGuns[id].optic.kind));
        expect(kinds.size).toBeGreaterThanOrEqual(6);
        expect(FootGuns.m82b.optic.zoom).toBeGreaterThan(FootGuns.m14.optic.zoom);
        expect(FootGuns.m14.optic.zoom).toBeGreaterThan(FootGuns.ak47.optic.zoom);
    });

    it('each has its own use', () => {
        const perShot = (id: keyof typeof FootGuns) => FootGuns[id].damage * (FootGuns[id].pellets ?? 1);
        expect(perShot('shotgun')).toBeGreaterThan(perShot('sniper'));
        expect(FootGuns.shotgun.range).toBeLessThan(FootGuns.uzi.range);
        expect(FootGuns.sniper.range).toBeGreaterThan(2 * FootGuns.m4.range);
        expect(FootGuns.uzi.fireRate).toBeGreaterThan(FootGuns.m4.fireRate);
    });

    it('are not equally strong: a middling zombie takes one blow of some and many of others', () => {
        const z = GameplayConfig.zombies, hp = (z.bulletsMin + z.bulletsMax) / 2, n = (id: keyof typeof FootGuns) => Math.ceil(hp / FootGuns[id].damage);
        const melee = MELEE_IDS.map((id) => [id, n(id)] as const);
        expect(new Set(melee.map(([, k]) => k)).size).toBeGreaterThanOrEqual(4);
        expect(melee.filter(([, k]) => k === 1).map(([id]) => id)).toEqual(['pickaxe']);
        expect(n('baton')).toBeGreaterThan(n('knife'));
        expect(n('knife')).toBeGreaterThan(n('katana'));
        expect([n('m4'), n('ak47'), n('m14'), n('sniper')]).toEqual([5, 3, 2, 1]);
        // The strong ones are slow.
        expect(FootGuns.pickaxe.fireRate).toBeLessThan(FootGuns.knife.fireRate / 2);
    });

    it('hit zombies differently: heavy rounds throw them, snipers go through, blades take heads', () => {
        const hit = (id: keyof typeof FootGuns) => FootGuns[id].hit ?? DEFAULT_HIT;
        expect(hit('deagle').throw).toBeGreaterThan(hit('m4').throw);
        expect(hit('sawnoff').throw).toBeGreaterThan(hit('shotgun').throw);
        expect(hit('m249').stagger).toBeGreaterThan(hit('m4').stagger);
        expect(hit('m24').pierce).toBeGreaterThan(0);
        expect(hit('m82b').pierce!).toBeGreaterThan(hit('m24').pierce!);
        expect(hit('m82b').behead && hit('katana').behead).toBe(true);
        expect(hit('bat').behead).toBeFalsy();
        expect(hit('bat').throw).toBeGreaterThan(hit('knife').throw);
    });
});

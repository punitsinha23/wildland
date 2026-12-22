import { describe, expect, it } from 'vitest';
import { Firearms } from '@/onfoot/Firearms';
import { DEFAULT_HIT, FOUND_GUN_IDS, FootGuns, isFoundGun } from '@/config/OnFootConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { ammoOrGun, pickupsInCell } from '@/gameplay/PickupPlacement';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { sanitizeSavedRun } from '@/gameplay/SaveGame';
import { newRunStats } from '@/gameplay/RunStats';

describe('found guns', () => {
    it('go straight into your hands, and you switch through all you carry', () => {
        const g = new Firearms();
        g.reset(60);
        expect(g.take('shotgun')).toBe(true);
        expect(g.take('shotgun')).toBe(false);
        g.take('ak47');
        const seen = [g.gun.id];
        for (let i = 0; i < 4; i++) { g.switchGun(60); seen.push(g.gun.id); }
        expect(seen).toEqual(['ak47', 'shotgun', 'm4', 'pistol', 'ak47']);
    });

    it('share the ammo you carry: heavy guns use more of it for each shot', () => {
        const g = new Firearms();
        let ammo = 10;
        g.reset(ammo);
        g.take('sniper');
        expect(g.shots('sniper', ammo)).toBe(2);
        let fired = 0;
        for (let t = 0; t < 600; t++) {
            const e = g.update(1 / 60, true, ammo);
            if (e === 'fire') { fired++; ammo -= g.gun.rounds; }
            if (e === 'empty') break;
        }
        expect([fired, ammo]).toEqual([2, 0]);
        g.switchGun(3); // not enough for the sniper, but the M4 still fires
        expect(g.next(3)).not.toBe('sniper');
    });

    it('skip guns with nothing to fire, down to the pistol', () => {
        const g = new Firearms();
        g.reset(0);
        g.take('uzi');
        expect(g.switchGun(0)).toBe(true);
        expect(g.gun.id).toBe('pistol');
        expect(g.switchGun(0)).toBe(false);
    });

    it('lie in the world where ammo would have been, and every kind can turn up', () => {
        const gen = new TerrainGenerator('alpha'), seen = new Set<string>();
        for (let cz = -20; cz < 20; cz++) for (let cx = -30; cx < 30; cx++) {
            for (const p of pickupsInCell(gen, cx, cz, 0, 0)) if (p.id.startsWith('gun:') && p.type !== 'gun') seen.add(p.type);
        }
        expect(seen.size).toBeGreaterThan(10);
        const possible = new Set(Array.from({ length: 1000 }, (_, i) => ammoOrGun(0, i / 1000, true)));
        expect([...possible].sort()).toEqual(FOUND_GUN_IDS.filter((id) => !FootGuns[id].melee).sort()); // no melee weapons lying about yet
        expect(ammoOrGun(0.99, 0, true)).toBe('gun');
        expect(ammoOrGun(0.3, 0, true)).not.toBe('gun'); // in town
        expect(ammoOrGun(0.3, 0, false)).toBe('gun'); // out in the wild
    });

    it('are saved with the run; unknown ones are ignored', () => {
        const raw = { version: 1, seed: 's', car: { x: 0, z: 0, yaw: 0 }, stats: newRunStats(), weapons: { hasGun: true, ammo: 5, grenades: 0, found: ['sniper', 'laser', 'sniper'] } };
        expect(sanitizeSavedRun(raw)!.weapons.found).toEqual(['sniper']);
        expect(sanitizeSavedRun({ ...raw, weapons: { hasGun: true, ammo: 5, grenades: 0 } })!.weapons.found).toBeUndefined();
        const g = new Firearms();
        g.reset(60, ['sniper']);
        expect([g.has('sniper'), g.has('uzi'), g.gun.id]).toEqual([true, false, 'm4']);
    });

    it('melee weapons need no ammo and never reload', () => {
        const g = new Firearms();
        g.reset(0);
        g.take('katana');
        let swings = 0;
        for (let t = 0; t < 300; t++) if (g.update(1 / 60, true, 0) === 'fire') swings++;
        expect(swings).toBeGreaterThanOrEqual(8); // two a second for five seconds, less taking it out
        expect(g.reload(0)).toBe(false);
        expect(g.loaded('katana', 0)).toBe(Infinity);
        g.switchGun(0);
        expect(g.gun.id).toBe('pistol');
    });

    it('damage is in whole bullets, and every gun can be fired', () => {
        for (const id of FOUND_GUN_IDS) {
            const w = FootGuns[id];
            expect(Number.isInteger(w.damage) && w.damage > 0, id).toBe(true);
            expect(w.melee ? w.range < 3 : w.rounds > 0 && w.magazine > 0, id).toBe(true);
        }
    });

    it('test mode hands you any weapon, loaded, as often as you like', () => {
        const g = new Firearms();
        g.reset(300);
        g.holster();
        for (const id of ['m82b', 'katana', 'm4', 'm82b'] as const) {
            g.tryOut(id);
            expect([g.gun.id, g.holstered, g.loaded(id, 300) >= FootGuns[id].magazine]).toEqual([id, false, true]);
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

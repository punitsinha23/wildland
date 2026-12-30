import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { MeleeWeapons, type MeleeWeapon } from '@/config/MeleeConfig';
import { FIRST_MELEE, FootGuns, MELEE_IDS, OnFootConfig } from '@/config/OnFootConfig';
import { FoundWeapons } from '@/config/FoundWeapons';
import { GameplayConfig } from '@/config/GameplayConfig';
import { Firearms } from '@/onfoot/Firearms';
import { grasp } from '@/onfoot/Grasp';
import { MeleeSwing, REST_TIP, poseAt, swingSeconds, type MeleePose } from '@/onfoot/MeleeMoves';
import { pickupsInCell } from '@/gameplay/pickups/PickupPlacement';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { sanitizeSavedRun } from '@/gameplay/run/SaveGame';

const all = () => 300;
const pose = (): MeleePose => ({ hand: new THREE.Vector3(), eye: new THREE.Vector3(), turn: new THREE.Quaternion(), twist: 0, bend: 0, on: 0 });

describe('melee slot', () => {
    it('one key: the last one used, the others, then the gun again', () => {
        const g = new Firearms();
        g.reset(all);
        expect(g.switchMelee(all)).toBe(false); // none
        g.armMelee();
        expect(g.melee).toEqual([FIRST_MELEE]);
        g.switchMelee(all);
        expect(g.gun.id).toBe('knife');
        g.switchMelee(all);
        expect(g.gun.id).toBe('m4');
        g.keep('bat'); g.keep('fireaxe');
        expect(g.gun.id).toBe('m4'); // finding one doesn't take the gun out of your hands
        const seen = Array.from({ length: 8 }, () => { g.switchMelee(all); return g.gun.id; });
        expect(seen.slice(0, 4).sort()).toEqual(['bat', 'fireaxe', 'knife', 'm4']);
        expect(seen[0]).toBe('fireaxe'); // the one just found
        expect(seen[3]).toBe('m4');
        expect(new Set(seen.slice(4, 7))).toEqual(new Set(['bat', 'fireaxe', 'knife'])); // and round again: none is ever out of reach
    });

    it('Q goes through the guns only, and from a blade back to the last gun', () => {
        const g = new Firearms();
        g.reset(all);
        g.take('ak47');
        g.keep('katana');
        g.switchMelee(all);
        g.switchGun(all);
        expect(g.gun.id).toBe('ak47');
        for (let i = 0; i < 6; i++) { g.switchGun(all); expect(g.gun.melee).toBeFalsy(); }
    });

    it('works from empty hands, and a dropped one is gone from the round', () => {
        const g = new Firearms();
        g.reset(all);
        for (const id of ['bat', 'machete', 'shovel'] as const) g.keep(id);
        g.holster();
        g.switchMelee(all);
        expect([g.gun.id, g.holstered]).toEqual(['shovel', false]);
        g.switchMelee(all);
        g.drop('shovel', all); // the one the round began with
        for (let i = 0; i < 5 && g.gun.melee; i++) g.switchMelee(all);
        expect(g.gun.id).toBe('m4');
        expect(g.melee).not.toContain('shovel');
    });
});

describe('wear and the most you can carry', () => {
    it('each hit wears it: weaker and weaker, then broken after as many as it lasts', () => {
        for (const id of MELEE_IDS) {
            const g = new Firearms(), lasts = FootGuns[id].swing!.lasts;
            g.reset(all, [id]);
            expect(g.power(id)).toBe(1);
            let hits = 0, left: number | null = 1, power = 1;
            while (left! > 0 && hits < 500) { left = g.wearDown(id); hits++; expect(g.power(id)).toBeLessThan(power); power = g.power(id); }
            expect(hits, id).toBe(lasts);
            expect(power).toBeCloseTo(1 - OnFootConfig.wear.weaker);
            g.drop(id, all);
            expect(g.has(id)).toBe(false);
            g.keep(id);
            expect(g.condition(id)).toBe(1); // another one is a new one
        }
        const g = new Firearms();
        g.reset(all);
        expect(g.wearDown('m4')).toBeNull();
    });

    it('a worn one stays worn: dropped and picked up, saved and loaded', () => {
        const g = new Firearms();
        g.reset(all, ['bat']);
        for (let i = 0; i < 30; i++) g.wearDown('bat');
        const left = g.condition('bat');
        expect(left).toBeCloseTo(0.5);
        const run = sanitizeSavedRun({ version: 1, seed: 's', car: { x: 0, z: 0, yaw: 0 }, stats: {}, weapons: { found: g.foundGuns, worn: { ...g.worn, m4: 3, knife: 'x' }, noM4: true } })!;
        expect(run.weapons.worn).toEqual({ bat: 0.5 });
        const h = new Firearms();
        h.reset(all, run.weapons.found, run.weapons.worn, run.weapons.noM4);
        expect(h.condition('bat')).toBeCloseTo(left);
        expect(h.guns).toEqual(['pistol']);
        expect(h.gun.id).toBe('pistol');
        g.drop('bat', all);
        g.keep('bat', left);
        expect(g.condition('bat')).toBeCloseTo(left);
    });

    it('the M4 can be left for another gun and taken back; the pistol always stays', () => {
        const g = new Firearms();
        g.reset(all);
        g.take('ak47');
        expect(g.guns.length).toBe(OnFootConfig.carry.guns);
        g.hold('m4', all);
        expect(g.drop('m4', all)).toBe(true);
        expect([g.has('m4'), g.gun.id === 'm4']).toEqual([false, false]);
        for (let i = 0; i < 5; i++) { g.switchGun(all); expect(g.gun.id).not.toBe('m4'); }
        expect(g.take('m4')).toBe(true);
        expect(g.gun.id).toBe('m4');
        expect(g.drop('pistol' as never, all)).toBe(false);
    });
});

describe('melee moves', () => {
    const ids = MELEE_IDS as (keyof typeof MeleeWeapons)[], weapon = (id: keyof typeof MeleeWeapons): MeleeWeapon => MeleeWeapons[id];

    it('every melee weapon has moves of its own', () => {
        expect(Object.keys(MeleeWeapons).sort()).toEqual([...MELEE_IDS].sort());
        for (const id of ids) expect(FootGuns[id].swing, id).toBe(MeleeWeapons[id]);
        // No two are swung alike: the hand or the blade is somewhere else on the way.
        const a = pose(), b = pose();
        const all = ids.flatMap((id) => weapon(id).moves.map((_, step) => ({ id, step })));
        for (const p of all) for (const q of all) {
            if (p === q) continue;
            let apart = 0;
            for (let i = 1; i < 20; i++) {
                poseAt(weapon(p.id), p.step, i / 20, a); poseAt(weapon(q.id), q.step, i / 20, b);
                apart = Math.max(apart, a.hand.distanceTo(b.hand) * 4 + a.turn.angleTo(b.turn));
            }
            expect(apart, `${p.id} ${p.step} / ${q.id} ${q.step}`).toBeGreaterThan(0.35);
        }
    });

    it('are smooth, and start and end at rest', () => {
        const a = pose(), b = pose();
        for (const id of ids) for (let step = 0; step < weapon(id).moves.length; step++) {
            const w = weapon(id);
            expect(poseAt(w, step, 0, a).on).toBe(0);
            expect(poseAt(w, step, 1, a).on).toBeCloseTo(0);
            for (let i = 0; i < 200; i++) {
                poseAt(w, step, i / 200, a); poseAt(w, step, (i + 1) / 200, b);
                expect(a.hand.distanceTo(b.hand), `${id} ${step} ${i}`).toBeLessThan(0.06);
                expect(a.turn.angleTo(b.turn), `${id} ${step} ${i}`).toBeLessThan(0.3);
                expect(Math.abs(a.on - b.on)).toBeLessThan(0.05);
            }
        }
    });

    it('point at what is hit when they land, within reach of an arm', () => {
        const p = pose();
        for (const id of ids) weapon(id).moves.forEach((m, step) => {
            const w = weapon(id);
            expect(m.keys.some((k) => k.t === w.lands), id).toBe(true);
            poseAt(w, step, w.lands, p);
            const tip = new THREE.Vector3().copy(REST_TIP as THREE.Vector3).applyQuaternion(p.turn);
            expect(p.on).toBe(1);
            expect(tip.z, id).toBeGreaterThan(0.85);
            expect(p.hand.z, id).toBeGreaterThan(0.4);
            expect(p.hand.length(), id).toBeLessThan(0.62);
        });
    });

    it('the hand stays in line with its arm all the way: the wrist never folds or flips over', () => {
        const p = pose(), tip = REST_TIP as THREE.Vector3, along = new THREE.Vector3(0, -tip.z, tip.y), hand = new THREE.Quaternion(), was = new THREE.Quaternion();
        // From the elbow, in first person (MeleeArms) and about where the third person's is.
        const elbows = { eye: new THREE.Vector3(-0.42, -0.44, -0.06), hand: new THREE.Vector3(-0.12, -0.27, 0) };
        let worst = 0, jump = 0, what = '', where = '';
        for (const id of ids) weapon(id).moves.forEach((_, step) => {
            for (const view of ['eye', 'hand'] as const) for (let i = 0; i <= 200; i++) {
                const t = i / 200;
                poseAt(weapon(id), step, t, p);
                const fore = p[view].clone().sub(elbows[view]).normalize();
                grasp(along, tip, p.turn, fore, hand);
                const bend = along.clone().applyQuaternion(hand).angleTo(fore), turned = i ? hand.angleTo(was) : 0;
                if (bend > worst) { worst = bend; what = `${id} ${step} ${view} ${t.toFixed(2)}`; }
                if (turned > jump) { jump = turned; where = `${id} ${step} ${view} ${t.toFixed(2)}`; }
                was.copy(hand);
            }
        });
        expect(worst, what).toBeLessThan(1.2); // about as far as a real wrist goes
        expect(jump, where).toBeLessThan(0.2);
    });

    it('first person: carried low, clear of the middle of the view', () => {
        for (const id of ids) {
            const { eye, blade } = weapon(id).rest, dir = new THREE.Vector3(...blade).normalize();
            expect(eye[1], id).toBeLessThan(-0.25);
            // Anywhere along it, as long as it is: below the middle of what you see.
            const long = weapon(id).left !== undefined || id === 'machete' ? 0.8 : 0.4;
            for (let d = 0; d <= long; d += 0.1) expect((eye[1] + dir.y * d) / (eye[2] + dir.z * d), id).toBeLessThan(-0.1);
        }
    });

    it('a swing is over before the next can start, takes turns, and sticks in what it hits', () => {
        for (const id of ids) expect(swingSeconds(weapon(id), FootGuns[id].fireRate)).toBeLessThanOrEqual(1 / FootGuns[id].fireRate);
        const bat = MeleeWeapons.bat;
        const run = (hit: boolean) => {
            const s = new MeleeSwing();
            s.start(bat, 1.5);
            let t = 0;
            while (s.swinging) { s.update(1 / 120); t += 1 / 120; if (hit && Math.abs(t - 0.2) < 0.005) s.hit(); }
            return t;
        };
        expect(run(true) - run(false)).toBeCloseTo(bat.pause, 1);
        const s = new MeleeSwing(), at = () => { s.update(0.05); return s.pose.hand.x; };
        s.start(bat, 1.5); const first = at(); while (s.swinging) s.update(0.02);
        s.start(bat, 1.5); const second = at(); while (s.swinging) s.update(0.02);
        s.update(2);
        s.start(bat, 1.5);
        expect(second).toBeGreaterThan(first + 0.2);
        expect(at()).toBeCloseTo(first);
    });
});

describe('melee weapons in the world', () => {
    const gen = new TerrainGenerator('alpha'), size = GameplayConfig.pickups.cellSize;
    const spots = (n: number) => {
        const out: { type: string; id: string; x: number; z: number; y: number; town: boolean; cx: number; cz: number }[] = [];
        for (let cz = -n; cz < n; cz++) for (let cx = -n; cx < n; cx++) for (const p of pickupsInCell(gen, cx, cz, 0, 0)) {
            if (p.id.startsWith('melee:')) out.push({ ...p, cx, cz, town: gen.sample((cx + 0.5) * size, (cz + 0.5) * size).town > 0.3 });
        }
        return out;
    };
    const found = spots(32);

    it('lie about in every kind, in or beside their own cell and on dry ground', () => {
        expect(new Set(found.map((p) => p.type)).size).toBeGreaterThanOrEqual(8);
        for (const p of found) {
            expect(FoundWeapons[p.type as keyof typeof FoundWeapons].kind).toBe('melee');
            // (In its cell, or in the yard of a house that stands in it.)
            expect(Math.max(Math.abs(p.x / size - p.cx - 0.5), Math.abs(p.z / size - p.cz - 0.5))).toBeLessThan(0.5 + 12 / size);
            expect(p.y).toBeGreaterThanOrEqual(gen.waterLevel(p.x, p.z));
        }
    });

    it('kitchen things are beside houses, and most lie where people lived', () => {
        const kitchen = found.filter((p) => (p.type === 'pan' || p.type === 'kitchenknife') && !p.town);
        expect(kitchen.length).toBeGreaterThan(5);
        for (const p of kitchen) expect(gen.housesInCell(Math.floor(p.x / 800), Math.floor(p.z / 800)).some((h) => Math.hypot(h.x - p.x, h.z - p.z) < 13)).toBe(true);
    });

    it('change nothing else in the world', () => {
        for (const p of pickupsInCell(gen, 3, 4, 0, 0)) if (!p.id.startsWith('melee:')) expect(p.id).toMatch(/^(ammo|house|gun|fuel|repair|grenade):3:4$/);
    });
});

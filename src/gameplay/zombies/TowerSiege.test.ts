import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZombieManager, type ZombieContext, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import { OnFootConfig } from '@/config/OnFootConfig';
import { WatchtowerConfig } from '@/world/Watchtowers';
import { DOORSTEP, toLocal, toRender, type ClimbTower } from '@/world/TowerClimb';

type Z = { alive: boolean; type: ZombieType; state: string; x: number; y: number; z: number; up: unknown; inside: boolean };
const F = WatchtowerConfig.floor;

/** A tower (turned, so the frames matter) on flat ground, with the player at (lx, lz) in its frame. */
function setup() {
    const cos = Math.cos(0.7), sin = Math.sin(0.7);
    const tower: ClimbTower = { x: 20, y: 0, z: -10, cos, sin, open: false, ramp: { x: 0, z: 0, cos, sin, hx: WatchtowerConfig.stairs.block.hx, hz: WatchtowerConfig.stairs.block.hz } };
    Object.assign(tower.ramp, toRender(tower, WatchtowerConfig.stairs.block.x, WatchtowerConfig.stairs.block.z, { x: 0, z: 0 }));
    const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0 }, 3);
    zm.spawning = false;
    zm.towers = [tower];
    const pool = (zm as unknown as { pool: Z[] }).pool;
    const place = (zm as unknown as { place: (z: Z, t: ZombieType, x: number, y: number, zz: number, s: string) => void }).place.bind(zm);
    const put = (type: ZombieType, lx: number, lz: number) => {
        const o = pool.find((p) => !p.alive)!, at = toRender(tower, lx, lz, { x: 0, z: 0 });
        place(o, type, at.x, 0, at.z, 'chase');
        return o;
    };
    const ctx = (lx: number, lz: number, feet: number, doorOpen = false): ZombieContext => {
        const at = toRender(tower, lx, lz, { x: 0, z: 0 });
        return { car: new THREE.Vector3(at.x, feet + OnFootConfig.height / 2, at.z), carYaw: 0, carVX: 0, carVZ: 0, viewYaw: 0, night: 1, runTime: 0,
            onFoot: true, doorOpen, toWorldX: (x) => x, toWorldZ: (z) => z };
    };
    const run = (seconds: number, c: ZombieContext) => {
        let hurt = 0;
        for (let t = 0; t < seconds; t += 0.05) { const r = zm.update(0.05, c); hurt += r.damage + r.bites + r.attackers; }
        return hurt;
    };
    const local = (z: Z) => toLocal(tower, z.x, z.z, { x: 0, z: 0 });
    return { zm, tower, put, ctx, run, local };
}

describe('someone up in a watchtower', () => {
    const crowd = (put: ReturnType<typeof setup>['put']) =>
        Array.from({ length: 16 }, (_, i) => put(i % 2 ? 'man' : 'woman', Math.sin(i * 1.3) * 12, Math.cos(i * 1.3) * 12));

    it('two climb to the shut door and no further, and the rest surround the tower', () => {
        const { put, ctx, run, local } = setup();
        const all = crowd(put);
        const hurt = run(60, ctx(0.5, 0.4, F)); // right behind the door
        expect(hurt).toBe(0);
        expect(all.every((z) => z.state === 'chase')).toBe(true);
        const up = all.filter((z) => z.up), below = all.filter((z) => !z.up);
        expect(up.length).toBe(2);
        for (const z of up) expect(local(z).z).toBeGreaterThan(DOORSTEP - 0.02); // no arm or shoulder through the door
        expect(Math.max(...up.map((z) => z.y))).toBeGreaterThan(F * 0.75);
        expect(up.some((z) => z.inside)).toBe(false);
        for (const z of below) { expect(z.y).toBe(0); expect(Math.hypot(local(z).x, local(z).z)).toBeLessThan(6); }
        // On every side of it.
        const sides = new Set(below.map((z) => `${local(z).x > 0}${local(z).z > 0}`));
        expect(sides.size).toBe(4);
    });

    it('they get in and claw at you if the door is open', () => {
        const { tower, put, ctx, run } = setup();
        const all = crowd(put);
        tower.open = true;
        expect(run(60, ctx(-0.8, -0.5, F, true))).toBeGreaterThan(0);
        expect(all.some((z) => z.inside)).toBe(true);
    });

    it('they come down after you when you leave', () => {
        const { put, ctx, run } = setup();
        const all = crowd(put);
        run(60, ctx(0, 0, F));
        run(30, ctx(0, 25, 0));
        expect(all.filter((z) => z.up).length).toBe(0);
        expect(all.every((z) => z.y === 0)).toBe(true);
    });

    it('one chasing you past the tower gets round its stairs and legs', () => {
        for (const [ax, az, bx, bz] of [[-4, 3, 5, 3], [4, 3, -5, 3], [0.5, -5, 0.5, 7], [0.5, 7, 0.5, -6], [-1.27, -5, -1.27, 6]]) {
            const { tower, zm, put, ctx, run, local } = setup();
            zm.obstacles = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([x, z]) => ({
                ...toRender(tower, x * WatchtowerConfig.legs.x, z * WatchtowerConfig.legs.z, { x: 0, z: 0 }), cos: tower.cos, sin: tower.sin, hx: 0.2, hz: 0.2 }));
            const z = put('man', ax, az);
            run(12, ctx(bx, bz, 0));
            expect(Math.hypot(local(z).x - bx, local(z).z - bz)).toBeLessThan(2.5);
        }
    });

    it('they come down to you beside the stairs, not claw at you from up there', () => {
        const { put, ctx, run } = setup();
        const all = crowd(put);
        run(40, ctx(0, 0, F));
        run(20, ctx(2.4, 3, 0));
        expect(all.every((z) => z.y < 0.55)).toBe(true);
    });

    it('one on the tower doesn\'t reach you under it', () => {
        const { put, ctx, run, tower } = setup();
        const z = put('man', 0, 0);
        Object.assign(z, { up: tower, inside: true, y: F, state: 'attack' });
        expect(run(0.5, ctx(0, 0, 0))).toBe(0);
    });

    it('one shot on the stairs falls on them, not through', () => {
        const { zm, put, ctx, run, tower } = setup();
        const z = put('man', 0.575, 2);
        Object.assign(z, { up: tower, y: F * (4.1 - 2) / (4.1 - 1.09) });
        const c = ctx(0, 0, F), kill = (zm as unknown as { kill: (...a: unknown[]) => void }).kill.bind(zm);
        kill(z, c, 0, 0, 0, zm.update(0, c));
        run(2, c);
        expect(z.y).toBeGreaterThan(1.5);
    });
});

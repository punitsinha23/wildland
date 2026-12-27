import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZombieManager, type ZombieContext, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { ZombieRenderer } from '@/gameplay/zombies/ZombieRenderer';

type Z = Record<string, unknown> & { alive: boolean; x: number; z: number };
const LAKE = 12;

/** Flat ground with a round lake at the middle, and the player swimming in it. */
function lake() {
    const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0, water: (x, z) => Math.hypot(x, z) < LAKE }, 7);
    const inner = zm as unknown as { renderers: Map<ZombieType, ZombieRenderer>; pool: Z[]; place: (z: Z, t: ZombieType, x: number, y: number, zz: number, s: string) => void };
    zm.spawning = false;
    for (const t of ['woman', 'man', 'crawler', 'dog', 'boss'] as ZombieType[]) inner.renderers.set(t, {
        capacity: 99, set: () => {}, commit: () => {}, duration: () => 1, pace: () => undefined, steps: () => [0.25, 0.75],
        headAt: (_c: unknown, _t: unknown, _g: unknown, out: THREE.Vector3) => out.set(0, 1.6, 0),
    } as unknown as ZombieRenderer);
    const put = (t: ZombieType, x: number, z: number) => {
        const o = inner.pool.find((p) => !p.alive)!;
        inner.place(o, t, x, 0, z, 'chase');
        return o;
    };
    const ctx: ZombieContext = { car: new THREE.Vector3(), carYaw: 0, carVX: 0, carVZ: 0, viewYaw: 0, night: 1, runTime: 0, nights: 1, onFoot: true, toWorldX: (x) => x, toWorldZ: (z) => z };
    return { put, step: () => zm.update(0.05, ctx) };
}

describe('zombies and water', () => {
    it('none of them comes in after a swimmer, however many push', () => {
        const { put, step } = lake();
        const all = [...Array(14)].map((_, i) => put((['woman', 'man', 'crawler'] as const)[i % 3], Math.cos(i * 0.1) * 20, Math.sin(i * 0.1) * 20));
        all.push(put('dog', -20, 0), put('dog', -20, 2), put('boss', 0, -24));
        let deepest = Infinity;
        for (let i = 0; i < 700; i++) { step(); for (const z of all) if (z.alive) deepest = Math.min(deepest, Math.hypot(z.x, z.z)); }
        expect(deepest).toBeLessThan(LAKE + 6); // they did come to the bank
        expect(deepest).toBeGreaterThan(LAKE - 1);
    });

    it('one that lands in the water climbs straight out', () => {
        const { put, step } = lake(), z = put('man', 7, 0);
        for (let i = 0; i < 60; i++) step();
        expect(Math.hypot(z.x, z.z)).toBeGreaterThanOrEqual(LAKE - 0.3);
    });
});

import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SoldierConfig } from '@/config/SoldierConfig';
import { SoldierFalls, type FallName, type FallsFile } from '@/onfoot/SoldierFalls';

const falls = new SoldierFalls(JSON.parse(readFileSync(`public/${SoldierConfig.moves}`, 'utf8')) as FallsFile);

describe('the soldier\'s falls', () => {
    for (const name of ['back', 'forward', 'crumple'] as FallName[]) {
        it(`${name}: from his feet to lying still, in time, without a jump`, () => {
            expect(falls.pose(name, 0).hips.y).toBeGreaterThan(0.85);
            const end = falls.pose(name, SoldierConfig.fallSeconds);
            expect(end.done).toBe(1);
            expect(end.hips.y).toBeLessThan(0.3);
            const up = new THREE.Vector3(0, 1, 0).applyQuaternion(end.turns.get('chest')!);
            expect(Math.abs(up.y)).toBeLessThan(0.4); // the chest lies along the ground
            const before = falls.pose(name, 0).hips.clone();
            for (let t = 1 / 60; t < 1.5; t += 1 / 60) {
                const { hips } = falls.pose(name, t);
                expect(hips.distanceTo(before)).toBeLessThan(0.12);
                before.copy(hips);
            }
        });
    }

    it('mirrored: left and right change places', () => {
        const a = falls.pose('back', 0.6), arm = a.turns.get('armL')!.clone(), x = a.hips.x;
        const b = falls.pose('back', 0.6, true);
        const l = new THREE.Vector3(1, 0, 0).applyQuaternion(arm), r = new THREE.Vector3(-1, 0, 0).applyQuaternion(b.turns.get('armR')!);
        expect(r.x).toBeCloseTo(-l.x, 4);
        expect(r.y).toBeCloseTo(l.y, 4);
        expect(r.z).toBeCloseTo(l.z, 4);
        expect(b.hips.x).toBeCloseTo(-x, 5);
    });

    it('from a crouch he starts part of the way down', () => {
        expect(falls.reaches('forward', 0.94)).toBeLessThan(0.1);
        expect(falls.reaches('forward', 0.55)).toBeGreaterThan(0.1);
    });
});

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { HeadMotion, type HeadInput } from './HeadMotion';

const still: HeadInput = { yaw: 0, pitch: 0, stride: 0, pace: 0, aside: 0, grounded: true, breath: 0, amount: 1 };
const view = (h: HeadMotion) => {
    const c = new THREE.PerspectiveCamera();
    h.apply(c);
    return new THREE.Euler().setFromQuaternion(c.quaternion, 'YXZ');
};
/** Turn at `rate` rad/s for half a second, then stand still for `after` s; the roll at the end of each frame. */
function turn(fps: number, rate: number, after: number, amount = 1) {
    const h = new HeadMotion(), rolls: number[] = [];
    let yaw = 0, peak = 0;
    for (let f = 0; f < fps * (0.5 + after); f++) {
        if (f < fps * 0.5) yaw += rate / fps;
        h.update(1 / fps, { ...still, yaw, amount });
        peak = Math.max(peak, Math.abs(h.swing.x));
        rolls.push(view(h).z);
    }
    return { h, rolls, peak };
}

describe('first-person head motion', () => {
    it('leans into a turn, swings past level when it stops, and settles', () => {
        const { h, rolls } = turn(60, 4, 3);
        const max = Math.max(...rolls), min = Math.min(...rolls);
        expect(max).toBeGreaterThan(0.015);
        expect(max).toBeLessThan(0.06);
        expect(min).toBeLessThan(-0.004);
        expect(Math.abs(rolls.at(-1)!)).toBeLessThan(0.004); // only breathing left
        expect(Math.abs(h.swing.x)).toBeLessThan(0.01);
    });
    it('is much the same at 30 and 144 frames a second', () => {
        const a = turn(30, 4, 1), b = turn(144, 4, 1);
        expect(Math.max(...a.rolls)).toBeCloseTo(Math.max(...b.rolls), 2);
        expect(a.peak).toBeCloseTo(b.peak, 1);
    });
    it('does nothing when turned off, and a turn past ±π is a small one', () => {
        expect(turn(60, 4, 0, 0).rolls.every((r) => Math.abs(r) < 1e-9)).toBe(true);
        const h = new HeadMotion();
        h.update(1 / 60, { ...still, yaw: 3.14 });
        h.update(1 / 60, { ...still, yaw: -3.14 });
        expect(Math.abs(h.swing.x)).toBeLessThan(0.2);
    });
});

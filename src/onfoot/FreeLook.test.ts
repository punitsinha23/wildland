import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { FreeLook } from '@/onfoot/FreeLook';
import { ShoulderCam } from '@/onfoot/ShoulderCam';

const atEyes = () => { const c = new THREE.PerspectiveCamera(); c.position.set(0, 1.6, 0); c.rotation.set(0, Math.PI, 0); c.updateMatrixWorld(); return c; }; // looking along +Z

describe('free look', () => {
    it('half way round, the camera stands in front of the player and looks behind him', () => {
        const f = new FreeLook(), cam = new ShoulderCam(), c = atEyes();
        f.update(0.016, true);
        f.look(Math.PI, 0, true, 0);
        f.apply(c);
        cam.snap(true);
        cam.update(0.016, c, true, 0, false, () => null);
        expect(c.position.z).toBeGreaterThan(2);
        expect(c.getWorldDirection(new THREE.Vector3()).z).toBeLessThan(-0.99);
    });

    it('goes round and round in third person, but no further than a neck does through the eyes', () => {
        const f = new FreeLook();
        f.look(4, 0, true, 0);
        expect(f.yaw).toBeCloseTo(4 - 2 * Math.PI);
        f.reset();
        f.look(4, 0, false, 0);
        expect(f.yaw).toBeLessThan(Math.PI);
        expect(f.yaw).toBeGreaterThan(Math.PI * 0.75);
    });

    it('never tips over, wherever he was looking', () => {
        const f = new FreeLook();
        f.look(0, 5, true, 0.8);
        expect(0.8 + f.pitch).toBeLessThan(1.5);
        f.look(0, -9, true, 0.8);
        expect(0.8 + f.pitch).toBeGreaterThan(-1.5);
    });

    it('let go, the view is back within half a second, and stays there', () => {
        const f = new FreeLook();
        f.update(0.016, true);
        f.look(3, 0.3, true, 0);
        for (let t = 0; t < 0.6; t += 1 / 60) f.update(1 / 60, false);
        expect(f.away).toBe(false);
    });
});

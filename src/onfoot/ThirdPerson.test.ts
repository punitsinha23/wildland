import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { SoldierConfig } from '@/config/SoldierConfig';
import { footAt, gait } from '@/onfoot/Gait';
import { ShoulderCam, type Cast } from '@/onfoot/ShoulderCam';

describe('the soldier\'s steps', () => {
    it('a planted foot stays where it is on the ground, at any speed', () => {
        for (const speed of [1, 3.6, 6.4, 9.5]) {
            const g = gait(speed), a = footAt(g, 0.2 * g.stance), b = footAt(g, 0.8 * g.stance);
            // Over that part of the cycle the body moves on by 0.6 × stance × cycle, and the foot falls back by as much.
            expect(a.along - b.along).toBeCloseTo(0.6 * g.stance * g.cycle, 5);
            expect(a.up).toBe(0);
        }
    });

    it('a foot never jumps between standing and swinging', () => {
        const g = gait(6.4);
        for (const at of [g.stance, 1]) {
            const before = footAt(g, at - 1e-5), after = footAt(g, (at + 1e-5) % 1);
            expect(Math.abs(before.along - after.along)).toBeLessThan(0.01);
            expect(Math.abs(before.up - after.up)).toBeLessThan(0.01);
            expect(Math.abs(before.pitch - after.pitch)).toBeLessThan(0.01);
        }
    });
});

describe('the camera over the shoulder', () => {
    const atEyes = () => { const c = new THREE.PerspectiveCamera(); c.position.set(0, 1.6, 0); c.rotation.set(0, Math.PI, 0); c.updateMatrixWorld(); return c; }; // looking along +Z
    const open: Cast = () => null;

    it('stands behind and to the right, and at the eyes in first person or through the scope', () => {
        const cam = new ShoulderCam();
        cam.snap(true);
        let c = atEyes();
        cam.update(0.016, c, true, 0, false, open);
        expect(c.position.z).toBeCloseTo(-SoldierConfig.camera.back, 2);
        expect(c.position.x).toBeLessThan(-0.3); // right of someone facing +Z is −X
        cam.update(0.016, c = atEyes(), true, 1, true, open);
        expect(c.position.z).toBeCloseTo(0);
        cam.snap(false);
        cam.update(0.016, c = atEyes(), false, 0, false, open);
        expect(c.position.z).toBeCloseTo(0);
    });

    it('stays in front of a wall behind you', () => {
        const cam = new ShoulderCam(), c = atEyes();
        cam.snap(true);
        cam.update(0.016, c, true, 0, false, (from, dir, reach) => { const d = (-1 - from.z) / dir.z; return d > 0 && d < reach ? d : null; }); // wall at z = −1
        expect(c.position.z).toBeGreaterThan(-1);
        expect(cam.distance).toBeGreaterThan(0.5);
    });

    it('shoots from the eyes at what the crosshair is on', () => {
        const cam = new ShoulderCam(), c = atEyes();
        cam.snap(true);
        cam.update(0.016, c, true, 0, false, open);
        const wall: Cast = (from, dir, reach) => { const d = (10 - from.z) / dir.z; return d < reach ? d : null; };
        const dir = cam.aimFrom(c, 90, wall, new THREE.Vector3()), hit = cam.eye.clone().addScaledVector(dir, 10 / dir.z);
        expect(hit.x).toBeCloseTo(c.position.x, 4);
        expect(hit.y).toBeCloseTo(c.position.y, 4);
    });
});

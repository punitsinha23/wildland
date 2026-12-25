import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunShadow, shadowReach } from '@/environment/SunShadow';

describe('SunShadow', () => {
    it('patches the shadow shader of the installed three.js', () => {
        expect(THREE.ShaderChunk.shadowmap_pars_fragment).toContain('nearBox');
        expect(THREE.ShaderChunk.lights_fragment_begin).toContain('getSunLightInfo( sunLight, directLight );'); // MountainTunnels hooks in here
    });

    it('puts the player in the middle of both cascades, each in its half of the map', () => {
        const sun = new SunLight(), shadow = new SunShadow();
        shadow.setSize(1024);
        shadow.centre.set(300, 40, -120);
        for (const dir of [[0.5, 0.7, 0.2], [0.9, 0.04, 0.1], [0, 1, 0]]) {
            sun.position.set(dir[0], dir[1], dir[2]);
            sun.updateMatrixWorld();
            shadow.updateMatrices(sun);
            [0, 1].forEach((i) => {
                const at = shadow.centre.clone().applyMatrix4(shadow.getMatrix(i));
                expect(at.x).toBeCloseTo(0.25 + 0.5 * i, 2);
                expect(at.y).toBeCloseTo(0.5, 2);
                expect(at.z).toBeGreaterThan(0);
                expect(at.z).toBeLessThan(1);
                // Towards the sun is nearer the light: smaller depth.
                const up = shadow.centre.clone().addScaledVector(sun.position.clone().normalize(), 5).applyMatrix4(shadow.getMatrix(i));
                expect(up.z).toBeLessThan(at.z);
                expect(shadow.getFrustum(i).containsPoint(shadow.centre)).toBe(true);
            });
        }
        expect(shadowReach(1024)[1]).toBeGreaterThan(shadowReach(1024)[0]);
    });
});

import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VehicleConfig } from '@/config/VehicleConfig';
import { autoFit } from '@/vehicle/AutoFit';

/** A box mesh at `pos`, named so the wheel pattern can find it. */
function part(name: string, size: [number, number, number], pos: [number, number, number]): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshBasicMaterial());
    mesh.name = name;
    mesh.position.set(...pos);
    return mesh;
}

/**
 * A symmetrical test car: a body and four wheels (tyre + rim each) at known centres.
 * It already faces +Z, so auto-fit should only move it vertically.
 */
function testModel(): THREE.Group {
    const model = new THREE.Group();
    model.add(part('Body', [1.8, 1.0, 3.6], [0, 1.0, 0]));
    const corners: [string, number, number][] = [
        ['LF', 0.8, 1.2], ['RF', -0.8, 1.2], ['LB', 0.8, -1.2], ['RB', -0.8, -1.2],
    ];
    corners.forEach(([, x, z], i) => {
        const n = i + 1;
        model.add(part(`Tire${n}`, [0.3, 0.7, 0.7], [x, 0.35, z]));
        model.add(part(`Rim${n}`, [0.26, 0.4, 0.4], [x, 0.35, z]));
    });
    model.updateMatrixWorld(true);
    return model;
}

describe('autoFit', () => {
    it('measures the four wheels and their parts', () => {
        const model = testModel();
        const fit = autoFit(model, /^(Tire|Rim)[1-4]/i, structuredClone(VehicleConfig));

        expect(fit.wheels).toHaveLength(4);
        const w = fit.measured.wheel!;
        expect(w.x).toBeCloseTo(0.8, 2);
        expect(w.frontZ).toBeCloseTo(1.2, 2);
        expect(w.rearZ).toBeCloseTo(-1.2, 2);
        expect(w.radiusFront).toBeCloseTo(0.35, 2);
        expect(w.radiusRear).toBeCloseTo(0.35, 2);
        expect(w.width).toBeCloseTo(0.3, 2);
    });

    it('moves every wheel part within 5 cm of its physics wheel position', () => {
        const model = testModel();
        const fit = autoFit(model, /^(Tire|Rim)[1-4]/i, structuredClone(VehicleConfig));
        const wheel = fit.measured.wheel!;
        const track = wheel.x!;
        const frontZ = wheel.frontZ!;
        const rearZ = wheel.rearZ!;

        const expected = [
            { x: track, z: frontZ },
            { x: -track, z: frontZ },
            { x: track, z: rearZ },
            { x: -track, z: rearZ },
        ];
        const meshCentre = new THREE.Vector3();
        model.traverse((o) => {
            if (!(o as THREE.Mesh).isMesh || !/^(Tire|Rim)[1-4]/i.test(o.name)) return;
            new THREE.Box3().setFromObject(o).getCenter(meshCentre);
            // Rest wheel centre: mount minus static sag = the shared −0.45 m convention.
            const nearest = expected.reduce((a, b) =>
                Math.hypot(meshCentre.x - a.x, meshCentre.z - a.z) <
                Math.hypot(meshCentre.x - b.x, meshCentre.z - b.z) ? a : b);
            expect(Math.hypot(meshCentre.x - nearest.x, meshCentre.z - nearest.z)).toBeLessThan(0.05);
            expect(Math.abs(meshCentre.y - -0.45)).toBeLessThan(0.05);
        });
    });

    it('measures the chassis box from the body, not the wheels', () => {
        const model = testModel();
        const fit = autoFit(model, /^(Tire|Rim)[1-4]/i, structuredClone(VehicleConfig));
        const c = fit.measured.chassis!;
        expect(c.halfWidth).toBeCloseTo(0.855, 2);
        expect(c.halfLength).toBeCloseTo(1.71, 2);
        expect(fit.measured.layout!.hitBox!.front).toBeCloseTo(1.8, 2);
        expect(fit.measured.layout!.hitBox!.back).toBeCloseTo(-1.8, 2);
    });
});

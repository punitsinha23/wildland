import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { OnFootConfig } from '@/config/OnFootConfig';
import { Breath } from '@/onfoot/Breath';
import { Walker, type WalkInput } from '@/onfoot/Walker';
import { PhysicsWorld } from '@/physics/PhysicsWorld';

const DT = 1 / 60, W = OnFootConfig.water;

/** A shore: flat ground at 0 for z < 0, sloping down (1 in 2) to a bed 4 m down; water up to −0.3. */
function shore() {
    const physics = new PhysicsWorld(DT), bed = (z: number) => (z < 0 ? 0 : Math.max(-4, -z / 2)), camera = new THREE.PerspectiveCamera();
    const v = new Float32Array([-60, 0, -60, 60, 0, -60, -60, 0, 0, 60, 0, 0, -60, -4, 8, 60, -4, 8, -60, -4, 60, 60, -4, 60]);
    const idx = new Uint32Array([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5, 4, 6, 5, 5, 6, 7]);
    physics.world.createCollider(RAPIER.ColliderDesc.trimesh(v, idx));
    const w = new Walker(physics, { ground: (_x, _y, z) => bed(z), water: (_x, z) => (z > 0 ? -0.3 : -Infinity) }, 0, 0.05, -4, 0);
    const run = (seconds: number, input: Partial<WalkInput> = {}) => {
        for (let i = 0; i < seconds / DT; i++) {
            w.fixedUpdate({ forward: 0, right: 0, run: false, jump: false, ...input }, DT);
            physics.step(); w.postPhysics(); w.render(1, DT, camera);
        }
    };
    return { w, run, camera };
}

describe('swimming', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('walks into deep water, floats with the eyes above it, and walks out again', () => {
        const { w, run, camera } = shore();
        expect(w.swimming).toBeNull();
        run(9, { forward: 1 });
        expect(w.position.z).toBeGreaterThan(9);
        expect(w.swimming).toBeCloseTo(-0.3);
        run(3);
        expect(camera.position.y - -0.3).toBeGreaterThan(0.05);
        expect(camera.position.y - -0.3).toBeLessThan(0.45);
        const from = w.position.z;
        run(2, { forward: 1 });
        expect(w.position.z - from).toBeGreaterThan(W.speed * 1.2);
        expect(w.position.z - from).toBeLessThan(W.speed * 2.2);
        w.yaw = Math.PI;
        run(20, { forward: 1 });
        expect(w.position.z).toBeLessThan(-1);
        expect(w.swimming).toBeNull();
        expect(w.grounded).toBe(true);
    });

    it('never lies down with the head under water, and floats when dead', () => {
        const { w, run } = shore();
        w.setStance('prone');
        run(14, { forward: 1 });
        expect(w.stance).toBe('stand');
        run(6, { forward: 1 });
        run(4, { limp: true });
        expect(w.feet).toBeGreaterThan(-0.8);
    });
});

describe('breath', () => {
    it('runs out in deep water, then drowns you, and comes back on land', () => {
        const b = new Breath();
        let hurt = 0, t = 0;
        while (hurt === 0 && t < 100) { hurt += b.update(0.1, true); t += 0.1; }
        expect(t).toBeGreaterThan(W.breathSeconds - 1);
        expect(t).toBeLessThan(W.breathSeconds + 1);
        expect(b.drowning).toBe(true);
        for (let i = 0; i < W.drownSeconds * 10; i++) hurt += b.update(0.1, true);
        expect(hurt).toBeGreaterThanOrEqual(1);
        for (let i = 0; i < W.restSeconds * 10 + 2; i++) expect(b.update(0.1, false)).toBe(0);
        expect(b.level).toBe(1);
    });
});

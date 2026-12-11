import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import { Vehicle } from '@/vehicle/Vehicle';
import { VehicleConfig } from '@/config/VehicleConfig';
import type { ControlState } from '@/input/InputManager';

const DT = 1 / 60;
const idle = (): ControlState => ({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false });

/** Headless driving sim on the real streamed terrain (chunks built synchronously in Node). */
function setup() {
    const physics = new PhysicsWorld(DT);
    const world = new World(new THREE.Scene(), physics);
    const { x, z } = world.generator.findSpawn(0, 0);
    world.prepare(x, z);
    const car = new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3(x, world.heightAt(x, z) + 1.2, z),
        (px, pz) => world.surfaceAt(px, pz));
    const run = (seconds: number, controls: ControlState) => {
        for (let i = 0; i < seconds / DT; i++) {
            car.fixedUpdate(controls, DT);
            physics.step();
            car.postPhysics();
            const shift = world.update(car.position.x, car.position.z);
            if (shift) car.shift(shift.dx, shift.dz);
        }
    };
    const upright = () => new THREE.Vector3(0, 1, 0).applyQuaternion(car.quaternion).y;
    return { physics, world, car, run, upright };
}

describe('Vehicle (headless)', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('settles on all four wheels and stays still', () => {
        const { car, run, upright } = setup();
        run(4, idle());
        expect(car.physics.groundedWheels).toBe(4);
        expect(upright()).toBeGreaterThan(0.85);
        expect(Math.abs(car.physics.speed)).toBeLessThan(0.3);
    }, 15_000); // builds real terrain and physics: slow on a busy machine

    it('accelerates forward on the hills and brakes to a stop', () => {
        const { car, run, upright } = setup();
        run(2, idle());
        const start = car.position.clone();
        run(4, { ...idle(), throttle: 1 });
        const speed = car.physics.speed;
        console.log('speed after 4 s throttle:', (speed * 3.6).toFixed(0), 'km/h, moved', car.position.distanceTo(start).toFixed(1), 'm');
        // Real terrain around the spawn point: may be uphill, and the truck is heavy (2.6 t), so this is
        // only a sanity check (~22 km/h). The precise flat-ground acceleration and climbing checks are in Handling.test.
        expect(speed).toBeGreaterThan(6);
        expect(upright()).toBeGreaterThan(0.7);

        const before = car.physics.speed;
        let t = 0;
        while (car.physics.speed > 1 && t < 5) { run(DT, { ...idle(), brake: 1 }); t += DT; }
        console.log(`braking: ${before.toFixed(1)} m/s → stopped in ${t.toFixed(2)} s`);
        expect(t).toBeLessThan(4); // on hilly grass, grip and downhill slopes limit braking
        expect(upright()).toBeGreaterThan(0.7);
    }, 15_000); // builds real terrain and physics: slow on a busy machine

    it('reverses when S is held from standstill', () => {
        const { car, run } = setup();
        run(2, idle());
        run(3, { ...idle(), brake: 1 });
        expect(car.physics.speed).toBeLessThan(-3);
    });
});

/**
 * The horde vs the truck, headless on flat ground: zombies hanging on are modelled as
 * contact points that move with the truck (they cling to it), exactly as the game feeds
 * them to applyHordeForces.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { VehicleConfig } from '@/config/VehicleConfig';
import { applyFlip, applyHordeForces, applyShove, type HordeContact } from '@/gameplay/zombies/HordePhysics';
import type { ControlState } from '@/input/InputManager';
import { GameplayConfig } from '@/config/GameplayConfig';

const DT = 1 / 60;
const input = (c: Partial<ControlState> = {}): ControlState =>
    ({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, ...c });

function setup() {
    const physics = new PhysicsWorld(DT);
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(400, 1, 400).setFriction(0.9));
    const car = new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3(0, 1.95, 0), () => 'dirt');
    for (let i = 0; i < 60; i++) { car.fixedUpdate(input(), DT); physics.step(); car.postPhysics(); } // settle

    /** `left`/`right`: zombies hanging on each side; `front`: zombies standing in the way ahead. */
    const crowd = (left: number, right: number, front = 0): HordeContact[] => {
        const out: HordeContact[] = [];
        const p = car.position, yaw = car.yaw;
        const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const place = (n: number, side: number) => {
            for (let i = 0; i < n; i++) {
                const along = -2.2 + (4.4 * (i + 0.5)) / n;
                out.push({ x: p.x + fx * along + rx * side * 1.4, z: p.z + fz * along + rz * side * 1.4, grab: true, phase: i * 0.37 });
            }
        };
        place(left, -1);
        place(right, 1);
        for (let i = 0; i < front; i++) out.push({ x: p.x + fx * 2.6 + rx * (i - front / 2) * 0.6, z: p.z + fz * 2.6 + rz * (i - front / 2) * 0.6, grab: false, phase: 0 });
        return out;
    };
    /** Drive for `seconds` with the horde re-attached around the truck every step. */
    const run = (seconds: number, c: ControlState, horde: () => HordeContact[]) => {
        let minUp = 1, t = 0;
        for (let i = 0; i < seconds / DT; i++) {
            applyHordeForces(car.body, horde(), t, DT);
            car.fixedUpdate(c, DT);
            physics.step();
            car.postPhysics();
            minUp = Math.min(minUp, car.physics.uprightness);
            t += DT;
        }
        return minUp;
    };
    return { car, crowd, run };
}

describe('the horde fights back', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('one smash from the boss flips the truck, from any side, parked or driving', () => {
        const b = GameplayConfig.zombies.boss;
        for (const speed of [0, 8]) for (let k = 0; k < 8; k++) {
            const { car, run } = setup();
            if (speed) car.body.setLinvel({ x: Math.sin(car.yaw) * speed, y: 0, z: Math.cos(car.yaw) * speed }, true);
            const a = (k / 8) * Math.PI * 2;
            const flip = applyShove(car.body, { vx: Math.sin(a) * b.slamPush, vy: b.slamLift, vz: Math.cos(a) * b.slamPush, slam: true }, car.yaw);
            run(4, input({ throttle: speed ? 1 : 0 }), () => { applyFlip(car.body, flip!, DT); return []; });
            expect(car.physics.uprightness, `speed ${speed}, direction ${k}`).toBeLessThan(0.4); // where the game calls it flipped
        }
    });

    it('a few zombies hanging on slow the truck but do not stop it', () => {
        const { car, crowd, run } = setup();
        run(6, input({ throttle: 1 }), () => crowd(2, 2));
        expect(Math.abs(car.physics.speed)).toBeGreaterThan(8);
    });

    it('twenty hanging on (all round) nearly stall it', () => {
        const free = setup();
        free.run(4, input({ throttle: 1 }), () => []);
        const mobbed = setup();
        mobbed.run(4, input({ throttle: 1 }), () => mobbed.crowd(10, 10));
        console.log(`4 s full throttle: free ${(free.car.physics.speed * 3.6).toFixed(0)} km/h, 20 hanging on ${(mobbed.car.physics.speed * 3.6).toFixed(0)} km/h`);
        expect(Math.abs(mobbed.car.physics.speed)).toBeLessThan(Math.abs(free.car.physics.speed) * 0.35);
    });

    it('pushing slowly into a crowd is hard work', () => {
        const free = setup();
        free.run(3, input({ throttle: 0.5 }), () => []);
        const blocked = setup();
        blocked.run(3, input({ throttle: 0.5 }), () => blocked.crowd(0, 0, 8));
        expect(Math.abs(blocked.car.physics.speed)).toBeLessThan(Math.abs(free.car.physics.speed) * 0.6);
    });

    it('eight rocking one side cannot roll it…', () => {
        const { crowd, run } = setup();
        expect(run(10, input(), () => crowd(8, 0))).toBeGreaterThan(0.6);
    });

    it('a full grip (maxGrabbers) split round the truck cannot roll it…', () => {
        const { crowd, run } = setup();
        const n = GameplayConfig.zombies.maxGrabbers;
        expect(run(12, input(), () => crowd(Math.ceil(n * 2 / 3), Math.floor(n / 3)))).toBeGreaterThan(0.6);
    });

    it('…but all of them on one side roll a truck that sits still', () => {
        const { crowd, run } = setup();
        const minUp = run(12, input(), () => crowd(GameplayConfig.zombies.maxGrabbers, 0));
        console.log(`maxGrabbers on one side: min uprightness ${minUp.toFixed(2)}`);
        expect(minUp).toBeLessThan(0.2);
    });

    it('…but a big crowd on one side rolls it over', () => {
        const { crowd, run } = setup();
        const minUp = run(10, input(), () => crowd(22, 0));
        console.log(`22 rocking one side: min uprightness ${minUp.toFixed(2)}`);
        expect(minUp).toBeLessThan(0.2);
    });
});

import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { CrashMeter } from '@/vehicle/CrashMeter';
import { VehicleConfig } from '@/config/VehicleConfig';
import { crashDamage } from '@/gameplay/run/Survival';
import { vehicleConfig, Vehicles } from '@/config/Vehicles';
import type { ControlState } from '@/input/InputManager';
import type { SurfaceType } from '@/world/Surface';

const DT = 1 / 60;
const go = (c: Partial<ControlState> = {}): ControlState => ({ throttle: 1, brake: 0, steer: 0, handbrake: false, boost: false, ...c });

/** Drives on flat ground, `drive(t)` at the pedals: the worst crash measured, and the most the velocity changed in half a second. */
function ride(drive: (t: number) => ControlState, seconds: number, o: { speed: number; wallAt?: number; config?: typeof VehicleConfig; surface?: SurfaceType }) {
    const physics = new PhysicsWorld(DT), config = structuredClone(o.config ?? VehicleConfig);
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setFriction(0.9));
    if (o.wallAt) physics.world.createCollider(RAPIER.ColliderDesc.cuboid(50, 5, 1).setTranslation(0, 5, o.wallAt));
    const car = new Vehicle(physics, config, new THREE.Vector3(0, 1.2, 0), () => o.surface ?? 'asphalt'), meter = new CrashMeter();
    const step = (c: ControlState) => {
        car.fixedUpdate(c, DT);
        const { x, z } = car.body.linvel();
        physics.step();
        car.postPhysics();
        const v = car.body.linvel();
        return meter.step(v.x - x, v.z - z, v.y, car.physics.groundedWheels > 0, DT, config.durability);
    };
    for (let i = 0; i < 60; i++) step(go({ throttle: 0 }));
    car.body.setLinvel({ x: 0, y: 0, z: o.speed }, true);
    meter.reset();
    const past: [number, number][] = [];
    let crash = 0, damage = 0, swing = 0;
    for (let i = 0; i < seconds / DT; i++) {
        const news = step(drive(i * DT));
        if (news?.charge) { crash = Math.max(crash, news.charge.crash); damage = Math.max(damage, crashDamage(news.charge.crash, news.charge.landing, config.durability)); }
        const v = car.body.linvel();
        past.push([v.x, v.z]);
        const old = past[Math.max(0, past.length - 31)];
        swing = Math.max(swing, Math.hypot(v.x - old[0], v.z - old[1]));
    }
    return { crash, damage, swing };
}

describe('crashes', () => {
    beforeAll(() => RAPIER.init());

    it.each(Vehicles)('drifting never damages the $id', (def) => {
        const { id } = def, config = vehicleConfig(def);
        let swing = 0;
        for (const speed of [15, 25, 35]) for (const drive of [
            (t: number) => go({ steer: 1, handbrake: t < 1 }),
            (t: number) => go({ steer: Math.floor(t / 0.7) % 2 ? 1 : -1, handbrake: t % 0.7 < 0.3 }),
            (t: number) => go({ steer: 1, throttle: 0, brake: t > 0.5 ? 1 : 0 }),
        ]) {
            const r = ride(drive, 3, { speed, config });
            swing = Math.max(swing, r.swing);
            expect(r.damage).toBe(0);
        }
        console.log(`${id}: velocity swung ${swing.toFixed(1)} m/s in half a second`);
        expect(swing).toBeGreaterThan(4.5); // what the old measure took for a crash
    });

    it('hitting a wall still hurts, more the faster it is', () => {
        const at = (speed: number) => ride(() => go({ throttle: 0 }), 2, { speed, wallAt: 15 });
        const slow = at(2), mid = at(14), fast = at(28);
        console.log(`wall: ${[slow, mid, fast].map((r) => `${r.crash.toFixed(1)} m/s −${(r.damage * 100).toFixed(0)}%`).join(', ')}`);
        expect(slow.damage).toBe(0);
        expect(mid.damage).toBeGreaterThan(0.08);
        expect(fast.damage).toBeGreaterThan(mid.damage * 1.7);
    });
});

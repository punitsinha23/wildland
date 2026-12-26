/**
 * Milestone 2 test checklist, run headless on simple geometry:
 * climbs 30°, slides on 45°, lands a 10 m drop, handbrake drifts, survives bumps,
 * holds on a hill, flip recovery, boost, gearbox, mud.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { VehicleConfig } from '@/config/VehicleConfig';
import { vehicleConfig, Vehicles } from '@/config/Vehicles';
import type { ControlState } from '@/input/InputManager';
import type { SurfaceType } from '@/world/Surface';

const DT = 1 / 60;
const input = (c: Partial<ControlState> = {}): ControlState =>
    ({ throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false, ...c });

/** A world with flat ground, or a long ramp tilted `slopeDeg` rising towards +Z. */
function world(opts: { slopeDeg?: number; surface?: SurfaceType } = {}) {
    const physics = new PhysicsWorld(DT);
    const angle = THREE.MathUtils.degToRad(opts.slopeDeg ?? 0);
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -angle);
    physics.world.createCollider(
        RAPIER.ColliderDesc.cuboid(200, 1, 400).setRotation(q).setTranslation(0, 0, 0).setFriction(0.9),
    );
    const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const uphill = new THREE.Vector3(0, 0, 1).applyQuaternion(q);

    const spawn = (along = 0, height = 0.95, rot = q, config = VehicleConfig) => {
        const p = uphill.clone().multiplyScalar(along).addScaledVector(normal, 1 + height);
        const car = new Vehicle(physics, structuredClone(config), p, () => opts.surface ?? 'dirt');
        car.body.setRotation(rot, true);
        car.resetAt(p.x, p.y, p.z, 0);
        car.body.setRotation(rot, true);
        car.postPhysics(); car.postPhysics();
        return car;
    };
    const run = (car: Vehicle, seconds: number, c: ControlState, each?: () => void) => {
        for (let i = 0; i < Math.round(seconds / DT); i++) {
            car.fixedUpdate(c, DT);
            physics.step();
            car.postPhysics();
            each?.();
        }
    };
    return { physics, spawn, run, uphill, normal, q };
}

const along = (car: Vehicle, dir: THREE.Vector3) => car.position.dot(dir);

describe('M2 handling checklist', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('climbs a 30° slope', () => {
        const w = world({ slopeDeg: 30 });
        const car = w.spawn(-100);
        w.run(car, 1.5, input());
        const start = along(car, w.uphill);
        w.run(car, 6, input({ throttle: 1 }));
        const climbed = along(car, w.uphill) - start;
        console.log(`30° climb: ${climbed.toFixed(1)} m in 6 s, ${(car.physics.speed * 3.6).toFixed(0)} km/h, gear ${car.physics.drivetrain.gear}`);
        expect(climbed).toBeGreaterThan(15);
        expect(car.physics.uprightness).toBeGreaterThan(0.8);
    });

    it('slides down a 45° slope', () => {
        const w = world({ slopeDeg: 45 });
        const car = w.spawn(0);
        w.run(car, 0.5, input());
        const start = along(car, w.uphill);
        w.run(car, 3, input());
        const slid = start - along(car, w.uphill);
        console.log(`45° slope, no input: slid ${slid.toFixed(1)} m in 3 s`);
        expect(slid).toBeGreaterThan(2);
    });

    it('holds still on a 25° hill with no input, and with the handbrake', () => {
        for (const c of [input(), input({ handbrake: true })]) {
            const w = world({ slopeDeg: 25 });
            const car = w.spawn(0);
            w.run(car, 3, c); // let the suspension settle (weight shifts onto the rear)
            const p0 = car.position.clone();
            w.run(car, 3, c);
            const moved = car.position.distanceTo(p0);
            console.log(`25° hill hold (handbrake=${c.handbrake}): moved ${moved.toFixed(3)} m in 3 s`);
            expect(moved).toBeLessThan(0.05);
        }
    });

    it('lands a 10 m drop without bouncing wildly', () => {
        const w = world();
        const car = w.spawn(0, 10);
        let landed = false, landY = 0, maxBounce = 0;
        w.run(car, 4, input(), () => {
            if (!landed && car.physics.groundedWheels > 0) { landed = true; landY = car.position.y; }
            if (landed) maxBounce = Math.max(maxBounce, car.position.y - landY);
        });
        console.log(`10 m drop: bounce ${maxBounce.toFixed(2)} m, upright ${car.physics.uprightness.toFixed(2)}, wheels ${car.physics.groundedWheels}`);
        expect(maxBounce).toBeLessThan(0.5);
        expect(car.physics.uprightness).toBeGreaterThan(0.95);
        expect(car.physics.groundedWheels).toBe(4);
    });

    it('brakes from 90 km/h on flat dirt in under 4 s without tipping', () => {
        const w = world();
        const car = w.spawn(-300);
        while (car.physics.speed < 25) w.run(car, DT, input({ throttle: 1 }));
        let t = 0, minUp = 1;
        while (car.physics.speed > 0.5 && t < 8) {
            w.run(car, DT, input({ brake: 1 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
            t += DT;
        }
        console.log(`braking 90→0 km/h: ${t.toFixed(2)} s, min uprightness ${minUp.toFixed(2)}`);
        expect(t).toBeLessThan(4);
        expect(minUp).toBeGreaterThan(0.9);
    });

    it('steers left with A (steer +1) at 40 km/h on flat ground', () => {
        const w = world();
        const car = w.spawn(-300);
        while (car.physics.speed < 11) w.run(car, DT, input({ throttle: 1 }));
        const yaw0 = car.yaw;
        let minUp = 1;
        w.run(car, 1.5, input({ throttle: 0.3, steer: 1 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
        const turned = THREE.MathUtils.radToDeg(car.yaw - yaw0);
        console.log(`steer at 40 km/h: turned ${turned.toFixed(0)}° in 1.5 s, min uprightness ${minUp.toFixed(2)}`);
        expect(turned).toBeGreaterThan(30);
        expect(minUp).toBeGreaterThan(0.8);
    });

    it('drifts with the handbrake at speed', () => {
        const w = world();
        const car = w.spawn(-300);
        w.run(car, 4, input({ throttle: 1 }));
        let maxSlipAngle = 0;
        w.run(car, 1.2, input({ throttle: 0.6, steer: 1, handbrake: true }), () => {
            const v = car.body.linvel();
            const vel = new THREE.Vector3(v.x, 0, v.z);
            const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion).setY(0);
            if (vel.length() > 3) maxSlipAngle = Math.max(maxSlipAngle, vel.angleTo(fwd));
        });
        const deg = THREE.MathUtils.radToDeg(maxSlipAngle);
        console.log(`handbrake turn: max slip angle ${deg.toFixed(0)}°, upright ${car.physics.uprightness.toFixed(2)}`);
        expect(deg).toBeGreaterThan(20);
        expect(car.physics.uprightness).toBeGreaterThan(0.8);
    });

    it('does not flip over small bumps at speed', () => {
        const w = world();
        for (let z = -260; z < 100; z += 3.5) {
            w.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(5, 0.12, 0.25).setTranslation(Math.sin(z) * 0.6, 1.0, z));
        }
        const car = w.spawn(-300);
        let minUp = 1;
        w.run(car, 7, input({ throttle: 1 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
        console.log(`bumps: reached ${(car.physics.speed * 3.6).toFixed(0)} km/h, min uprightness ${minUp.toFixed(3)}`);
        expect(minUp).toBeGreaterThan(0.9);
        expect(car.physics.speed).toBeGreaterThan(12);
    });

    it('shifts up through the gears without hitting the limiter forever', () => {
        const w = world();
        const car = w.spawn(-300);
        let maxGear = 1;
        w.run(car, 25, input({ throttle: 1 }), () => { maxGear = Math.max(maxGear, car.physics.drivetrain.gear); });
        console.log(`gearbox: top gear used ${maxGear}, ${(car.physics.speed * 3.6).toFixed(0)} km/h after 25 s, ${car.physics.drivetrain.rpm.toFixed(0)} rpm`);
        expect(maxGear).toBeGreaterThanOrEqual(4);
        expect(car.physics.drivetrain.rpm).toBeLessThan(VehicleConfig.engine.redlineRpm);
    });

    it('boost makes the car faster', () => {
        const speeds = [false, true].map((boost) => {
            const w = world();
            const car = w.spawn(-300);
            w.run(car, 1, input());
            w.run(car, 3, input({ throttle: 1, boost }));
            return car.physics.speed;
        });
        console.log(`boost: ${(speeds[0] * 3.6).toFixed(0)} → ${(speeds[1] * 3.6).toFixed(0)} km/h after 3 s`);
        expect(speeds[1]).toBeGreaterThan(speeds[0] + 3);
    });

    it('mud is slower than dirt', () => {
        const speeds = (['dirt', 'mud'] as SurfaceType[]).map((surface) => {
            const w = world({ surface });
            const car = w.spawn(-300);
            w.run(car, 1, input());
            w.run(car, 5, input({ throttle: 1 }));
            return car.physics.speed;
        });
        console.log(`surface: dirt ${(speeds[0] * 3.6).toFixed(0)} km/h vs mud ${(speeds[1] * 3.6).toFixed(0)} km/h after 5 s`);
        expect(speeds[1]).toBeLessThan(speeds[0] * 0.85);
    });

    it('shows the flip prompt once stuck on its roof (no automatic reset)', () => {
        const w = world();
        const roof = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.PI);
        const car = w.spawn(0, 2, roof);
        w.run(car, 0.5, input());
        expect(car.physics.isStuckFlipped).toBe(false);
        w.run(car, 4, input());
        console.log(`flipped: uprightness ${car.physics.uprightness.toFixed(2)}, prompt ${car.physics.isStuckFlipped}`);
        expect(car.physics.isStuckFlipped).toBe(true);
        expect(car.physics.uprightness).toBeLessThan(0); // still on its roof: only the player flips it back
    });

    // Grip and stability are tuned so a normal kerb strike tips the body but does not roll it.
    // Extreme sideways loads (a zombie pile on one side, see Horde.test) can still flip it.
    for (const kmh of [55, 65]) {
        it(`stays upright when sliding sideways into a kerb at ${kmh} km/h`, () => {
            const w = world();
            w.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(0.3, 0.25, 40).setTranslation(6, 1.0, 0));
            const car = w.spawn(0);
            w.run(car, 0.5, input());
            car.body.setLinvel({ x: kmh / 3.6, y: 0, z: 0 }, true);
            let minUp = 1;
            w.run(car, 3, input(), () => { minUp = Math.min(minUp, car.physics.uprightness); });
            console.log(`kerb trip at ${kmh} km/h: min uprightness ${minUp.toFixed(2)}`);
            expect(minUp).toBeGreaterThan(0.5); // tipped hard, but not on its side
        });
    }

    it('stays upright in a slalom at 80 km/h', () => {
        const w = world();
        const car = w.spawn(-300);
        while (car.physics.speed < 22) w.run(car, DT, input({ throttle: 1 }));
        let minUp = 1;
        for (let k = 0; k < 3; k++) {
            w.run(car, 0.8, input({ steer: 1, throttle: 0.5 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
            w.run(car, 0.8, input({ steer: -1, throttle: 0.5 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
        }
        console.log(`slalom at 80 km/h: min uprightness ${minUp.toFixed(2)}`);
        expect(minUp).toBeGreaterThan(0.8);
    });
});

/**
 * Every vehicle must still pass the basic handling checks. These run on the tuned config
 * (without a loaded model, so the stock config's wheel positions stand in for auto-fit numbers):
 * enough to catch a mass/torque/suspension tune that cannot climb or stay upright.
 */
describe('every vehicle drives', () => {
    for (const def of Vehicles) {
        it(`${def.name} climbs a 30° slope without tipping`, () => {
            const w = world({ slopeDeg: 30 });
            const car = w.spawn(-100, 0.95, w.q, vehicleConfig(def));
            w.run(car, 1.5, input());
            const start = along(car, w.uphill);
            w.run(car, 6, input({ throttle: 1 }));
            const climbed = along(car, w.uphill) - start;
            console.log(`${def.id}: 30° climb ${climbed.toFixed(1)} m in 6 s, ${(car.physics.speed * 3.6).toFixed(0)} km/h`);
            expect(climbed).toBeGreaterThan(15);
            expect(car.physics.uprightness).toBeGreaterThan(0.8);
        });
    }
});

/** Full lock at speed: how long until the car has turned a quarter circle (s), and how near it came to tipping. */
function quarterTurn(config: ReturnType<typeof vehicleConfig>, kmh: number) {
    const w = world();
    const car = w.spawn(-350, 0.95, w.q, config);
    while (car.physics.speed < kmh / 3.6) w.run(car, DT, input({ throttle: 1, boost: true }));
    const heading = () => { const f = new THREE.Vector3(0, 0, 1).applyQuaternion(car.body.rotation() as THREE.Quaternion); return Math.atan2(f.x, f.z); };
    const start = heading();
    let t = 0, minUp = 1;
    while (Math.abs(heading() - start) < Math.PI / 2 && t < 10) {
        w.run(car, DT, input({ steer: 1, throttle: 0.6 }), () => { minUp = Math.min(minUp, car.physics.uprightness); });
        t += DT;
    }
    return { t, minUp, kmh: car.physics.speed * 3.6 };
}

describe('turning at speed', () => {
    beforeAll(async () => { await RAPIER.init(); });

    for (const def of Vehicles) {
        it(`${def.name} turns a quarter circle at 100 km/h in about 3–4 s (not a crawl, not a snap), and stays upright`, () => {
            const on = quarterTurn(vehicleConfig(def), 100);
            const off = quarterTurn({ ...vehicleConfig(def), cornering: undefined as never }, 100);
            console.log(`${def.id}: quarter turn at 100 km/h ${on.t.toFixed(2)} s (without the assist ${off.t.toFixed(2)} s), min uprightness ${on.minUp.toFixed(2)}, ${on.kmh.toFixed(0)} km/h after`);
            expect(on.t).toBeLessThan(3.8);
            expect(on.t).toBeGreaterThan(2.8);
            expect(on.t).toBeLessThan(off.t * 0.75);
            expect(on.minUp).toBeGreaterThan(0.8);
        });
    }
});

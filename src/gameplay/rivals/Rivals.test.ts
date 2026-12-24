import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { RivalConfig } from '@/config/RivalConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PickupSpot } from '@/gameplay/pickups/PickupPlacement';
import { RivalManager, emptyRivalReport, rivalLoot, type RivalContext } from '@/gameplay/rivals/RivalManager';
import { RivalCars } from '@/gameplay/rivals/RivalCars';
import { chooseHeading, type RivalGround } from '@/gameplay/rivals/RivalDriver';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { TerrainGenerator } from '@/world/TerrainGenerator';

const DT = 1 / 60;
const type = RivalConfig.types[0];

/** Flat ground everywhere; `water` marks lakes. */
function flat(water: (x: number, z: number) => boolean = () => false): RivalGround {
    const sample = new TerrainGenerator('flat').sample(0, 0);
    Object.assign(sample, { height: 0, road: 0, trail: 0 });
    return {
        sample: () => sample, slope: () => 0, isUnderwater: water, nearestRoad: (x, z) => ({ x, z }), groundAt: () => 0,
        normal: (_x, _z, out) => Object.assign(out, { x: 0, y: 1, z: 0 }),
    };
}

function setup(spots: PickupSpot[] = []) {
    const physics = new PhysicsWorld(DT);
    physics.world.createCollider(RAPIER.ColliderDesc.cuboid(2000, 1, 2000).setTranslation(0, -1, 0).setFriction(0.9));
    const taken = new Set<string>();
    const cars = {
        create: () => {
            const car = new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3(0, -1000, 0));
            car.body.setEnabled(false);
            return car;
        },
        burn: () => {},
        remove: (car: Vehicle) => physics.world.removeRigidBody(car.body),
    };
    const rivals = new RivalManager({
        ground: flat(), origin: new FloatingOrigin(1024), cars, solidAt: () => true, clearShot: () => true, obstaclesNear: () => [],
        pickups: {
            nearest: (t) => spots.find((s) => s.type === t && !taken.has(s.id)) ?? null,
            isTaken: (id) => taken.has(id), take: (id) => taken.add(id),
        },
    });
    const ctx: RivalContext = { player: { x: 0, y: 1, z: 0 }, playerVX: 0, playerVZ: 0, runTime: 0, night: false, level: 1, alpha: 1 };
    const total = emptyRivalReport();
    const run = (seconds: number, each?: () => void) => {
        for (let i = 0; i < seconds / DT; i++) {
            rivals.fixedUpdate(DT);
            physics.step();
            rivals.postPhysics();
            const r = rivals.update(DT, ctx);
            total.damage += r.damage;
            total.spotted += r.spotted;
            total.shots.push(...r.shots);
            total.kills.push(...r.kills);
            each?.();
        }
    };
    return { rivals, ctx, run, total, taken };
}

describe('rivals', () => {
    beforeAll(async () => {
        await RAPIER.init();
        // Fixed spawn rules, so tuning the config for playtesting doesn't break these tests.
        Object.assign(RivalConfig.spawn, { graceTime: 120, interval: 45, chanceDay: 0.6, chanceNight: 0.1, minDistance: 600, maxDistance: 1500 });
    });

    it('spot the player, drive up in a real car and shoot', () => {
        const { rivals, run, total } = setup();
        const r = rivals.spawn(type, 130, 40)!;
        r.ammo = 100;
        r.fuel = 1;
        run(25);
        console.log(`rival: ${Math.hypot(r.x, r.z).toFixed(0)} m away, ${total.shots.length} shots, ${(total.damage * 100).toFixed(0)}% damage`);
        expect(total.spotted).toBe(1);
        expect(r.near).toBe(true);
        expect(r.state).toBe('chase');
        expect(Math.hypot(r.x, r.z)).toBeLessThan(40);
        expect(r.car.physics.uprightness).toBeGreaterThan(0.8);
        expect(total.shots.length).toBeGreaterThan(5);
        expect(total.damage).toBeGreaterThan(0);
        expect(total.damage).toBeLessThan(0.3);
    });

    it('keep up with a moving player', () => {
        const { rivals, ctx, run } = setup();
        const r = rivals.spawn(type, 0, -60)!;
        r.ammo = 100;
        r.fuel = 1;
        ctx.playerVX = 12;
        run(30, () => { ctx.player.x += 12 * DT; });
        expect(Math.hypot(r.x - ctx.player.x, r.z)).toBeLessThan(45);
    });

    it('do not notice a player who is far away, and give up one who gets away', () => {
        const { rivals, ctx, run, total } = setup();
        const r = rivals.spawn(type, 0, 900)!;
        run(2);
        expect(total.spotted).toBe(0);
        rivals.hurt(r, 1, true); // shot: now it's after you
        run(1);
        expect(r.state).toBe('chase');
        ctx.player.x = 5000; // long gone
        ctx.player.z = r.z;
        RivalConfig.spawn.despawn += 1e5;
        run(RivalConfig.senses.loseTime + 1);
        RivalConfig.spawn.despawn -= 1e5;
        expect(r.engaged).toBe(false);
    });

    it('die once, credit the player, and leave a wreck that goes away', () => {
        const { rivals, run, total } = setup();
        const r = rivals.spawn(type, 0, 30)!;
        run(1);
        for (let i = 0; i < type.health + 5; i++) rivals.hurt(r, 1, true);
        run(1);
        expect(total.kills).toHaveLength(1);
        expect(total.kills[0].byPlayer).toBe(true);
        expect(r.state).toBe('wreck');
        const shots = total.shots.length;
        run(2);
        expect(total.shots).toHaveLength(shots); // the dead don't shoot
        r.wreckTime = 0.5;
        run(1);
        expect(rivals.rivals).toHaveLength(0);
    });

    it('run when nearly dead', () => {
        const { rivals, run } = setup();
        const r = rivals.spawn(type, 0, 40)!;
        r.fuel = 1;
        r.repairKits = 0;
        rivals.hurt(r, type.health * 0.85, true);
        run(8);
        expect(r.state).toBe('flee');
        expect(Math.hypot(r.x, r.z)).toBeGreaterThan(60);
    });

    it('are hurt by blasts, more in the middle', () => {
        const { rivals, run } = setup();
        const a = rivals.spawn(type, 200, 0)!, b = rivals.spawn(type, 206, 0)!;
        run(DT);
        rivals.blast(a.car.root.position.x, a.car.root.position.z, 7, 12, true);
        expect(a.health).toBeLessThan(b.health);
        expect(b.health).toBeLessThan(type.health);
    });

    it('drive to a fuel can when low, take it, and are dropped once stranded far away', () => {
        const can: PickupSpot = { id: 'fuel:1', type: 'fuel', x: 700, z: 960, y: 0 };
        const { rivals, run, taken } = setup([can]);
        const r = rivals.spawn(type, 700, 900)!;
        r.fuel = 0.15;
        run(30);
        expect(taken.has('fuel:1')).toBe(true);
        expect(r.fuel).toBeGreaterThan(0.3);
        r.fuel = 0;
        run(1);
        expect(rivals.rivals).not.toContain(r);
    });

    it('leave behind what they had left', () => {
        expect(rivalLoot({ fuel: 0.05, ammo: 0, repairKits: 0, grenades: 0 })).toEqual([]);
        expect(rivalLoot({ fuel: 0.8, ammo: 110, repairKits: 1, grenades: 1 })).toEqual(['fuel', 'fuel', 'gun', 'gun', 'repair', 'grenade']);
    });

    it('steer round water', () => {
        const heading = chooseHeading(flat((x, z) => Math.abs(x) < 4 && z > 0), { x: 0, z: 0, heading: 0, desired: 0 });
        expect(Math.abs(heading)).toBeGreaterThan(0.1);
    });

    it('spawn only after the grace time, at a distance, up to the limit', () => {
        const { rivals, ctx, run } = setup();
        const random = vi.spyOn(Math, 'random').mockReturnValue(0.3);
        try {
            run(3);
            expect(rivals.rivals).toHaveLength(0);
            ctx.runTime = RivalConfig.spawn.graceTime + 1;
            run(DT);
            expect(rivals.rivals).toHaveLength(1);
            const d = Math.hypot(rivals.rivals[0].x, rivals.rivals[0].z);
            expect(d).toBeGreaterThanOrEqual(RivalConfig.spawn.minDistance - 1);
            run(RivalConfig.spawn.interval * 3);
            expect(rivals.rivals.length).toBeLessThanOrEqual(RivalConfig.spawn.maxDay);
        } finally { random.mockRestore(); }
        rivals.clear();
        expect(rivals.rivals).toHaveLength(0);
    });

    it('use a class whose stand-in has a sensible ride height', () => {
        const physics = new PhysicsWorld(DT);
        const car = new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3());
        expect(RivalCars.rideHeight('volga', car)).toBeGreaterThan(0.6);
        expect(RivalCars.rideHeight('volga', car)).toBeLessThan(1.4);
    });
});

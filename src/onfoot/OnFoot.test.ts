import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { FootGuns, OnFootConfig } from '@/config/OnFootConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { ZombieManager, type ZombieContext, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import { Firearms } from '@/onfoot/Firearms';
import { Stamina } from '@/onfoot/Stamina';
import { Walker, type WalkInput } from '@/onfoot/Walker';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { World } from '@/world/World';

const DT = 1 / 60;

describe('guns on foot', () => {
    /** Hold the trigger for some seconds; every M4 shot comes off the reserve, as in the game. */
    const hold = (g: Firearms, seconds: number, reserve: number) => {
        let shots = 0, reloads = 0;
        for (let i = 0; i < seconds / DT; i++) {
            const e = g.update(DT, true, () => reserve);
            if (e === 'fire') { shots++; if (g.gun.id === 'm4') reserve--; }
            if (e === 'reload') reloads++;
        }
        return { shots, reloads, reserve };
    };

    it('the M4 fires at its rate, reloads by itself, and never fires more than is carried', () => {
        const g = new Firearms();
        g.reset(() => 40);
        expect(g.gun.id).toBe('m4');
        const one = hold(g, 1, 40);
        expect(one.shots).toBeGreaterThanOrEqual(FootGuns.m4.fireRate - 1);
        expect(one.shots).toBeLessThanOrEqual(FootGuns.m4.fireRate + 1);
        const rest = hold(g, 20, one.reserve);
        expect(one.shots + rest.shots).toBe(40);
        expect(rest.reloads).toBe(1);
        expect(g.switchGun(() => 0)).toBe(true);
        expect(g.switchGun(() => 0)).toBe(false); // nothing to put in the M4
    });

    it('the pistol never runs out, only reloads; with no rifle ammo it is the one in hand', () => {
        const g = new Firearms();
        g.reset(() => 0);
        expect(g.gun.id).toBe('pistol');
        const r = hold(g, 30, 0);
        expect(r.shots).toBeGreaterThan(40);
        expect(r.reloads).toBeGreaterThan(3);
    });

    it('a full magazine does not reload', () => {
        const g = new Firearms();
        g.reset(() => 100);
        expect(g.reload(() => 100)).toBe(false);
        hold(g, 0.5, 100);
        expect(g.reload(() => 96)).toBe(true);
    });
});

describe('standing on a slope', () => {
    beforeAll(async () => { await RAPIER.init(); });
    it.each([10, 30, 45, 60])('you stay where you stand, at %i°', (deg) => {
        const physics = new PhysicsWorld(DT), a = THREE.MathUtils.degToRad(deg), t = Math.tan(a);
        physics.world.createCollider(RAPIER.ColliderDesc.cuboid(60, 1, 60).setTranslation(Math.sin(a), -Math.cos(a), 0).setRotation({ x: 0, y: 0, z: Math.sin(a / 2), w: Math.cos(a / 2) }));
        physics.step();
        const w = new Walker(physics, { ground: (x) => x * t, water: () => -Infinity }, 0, 0.35 * (1 / Math.cos(a) - 1) + 0.05, 0, 0);
        const go = (seconds: number, right = 0) => {
            for (let i = 0; i < seconds / DT; i++) { w.fixedUpdate({ forward: 0, right, run: false, jump: false }, DT); physics.step(); w.postPhysics(); }
            return { ...w.body.translation() };
        };
        const from = go(1), to = go(5);
        expect(Math.hypot(to.x - from.x, to.y - from.y, to.z - from.z)).toBeLessThan(0.001);
        // Still free to walk off, and it holds again after that.
        const down = go(1, 1);
        expect(down.x).toBeLessThan(to.x - 1);
        const stopped = go(0.7);
        expect(Math.abs(go(3).x - stopped.x)).toBeLessThan(0.001);
    });
});

describe('guns away', () => {
    it('nothing fires or reloads until a gun is drawn again', () => {
        const g = new Firearms();
        g.reset(() => 40);
        g.holster();
        expect(g.update(DT, true, () => 40)).toBeNull();
        expect(g.reload(() => 20)).toBe(false);
        g.draw(() => 0); // the M4 ran dry meanwhile
        expect(g.holstered).toBe(false);
        expect(g.gun.id).toBe('pistol');
    });
});

describe('stamina', () => {
    const go = (s: Stamina, seconds: number, running: boolean, sprint = 0) => { for (let i = 0; i < seconds / DT; i++) s.update(DT, running, sprint, !running); };

    it('breathing starts only after running for a while, and goes on for a bit after stopping', () => {
        const s = new Stamina(), bar = OnFootConfig.stamina.runSeconds;
        go(s, bar * 0.23, true);
        expect(s.breathing).toBe(0);
        go(s, bar * 0.41, true);
        expect(s.breathing).toBeGreaterThan(0.2);
        go(s, 1, false);
        expect(s.breathing).toBeGreaterThan(0.2);
        go(s, 10, false);
        expect(s.breathing).toBe(0);
        // A short dash leaves no trace; a decent run does, once you stop.
        s.reset(); go(s, bar * 0.14, true); go(s, 0.2, false);
        expect(s.breathing).toBe(0);
        s.reset(); go(s, bar * 0.41, true);
        expect(s.breathing).toBe(0);
        go(s, 0.2, false);
        expect(s.breathing).toBeGreaterThan(0);
    });

    it('a full bar lasts at least a minute and a half of flat-out sprinting', () => {
        const s = new Stamina();
        go(s, 89, true, 1);
        expect(s.canRun).toBe(true);
    });

    it('runs dry, then needs a rest before running again; sprinting burns it faster', () => {
        const s = new Stamina();
        go(s, OnFootConfig.stamina.runSeconds + 1, true);
        expect(s.level).toBe(0);
        expect(s.canRun).toBe(false);
        go(s, 2, false);
        expect(s.canRun).toBe(false);
        go(s, 2, false);
        expect(s.canRun).toBe(true);
        const a = new Stamina(), b = new Stamina();
        go(a, 5, true); go(b, 5, true, 1);
        expect(b.level).toBeLessThan(a.level);
    });
});

describe('walking', () => {
    beforeAll(async () => { await RAPIER.init(); });

    function setup() {
        const physics = new PhysicsWorld(DT);
        const world = new World(new THREE.Scene(), physics);
        const { x, z } = world.generator.findSpawn(0, 0);
        world.prepare(x, z);
        const car = new Vehicle(physics, structuredClone(VehicleConfig), new THREE.Vector3(x, world.heightAt(x, z) + 1.2, z), (a, b) => world.surfaceAt(a, b));
        for (let i = 0; i < 120; i++) { car.fixedUpdate({ throttle: 0, brake: 0, steer: 0, handbrake: true, boost: false }, DT); physics.step(); car.postPhysics(); }
        car.setParked(true);
        const env = { ground: (a: number, y: number, b: number) => world.groundAt(a, y, b), water: () => -Infinity };
        const stand = (wx: number, wz: number, yaw = 0) => new Walker(physics, env, wx, world.heightAt(wx, wz) + 0.05, wz, yaw);
        const run = (w: Walker, seconds: number, input: Partial<WalkInput> = {}) => {
            for (let i = 0; i < seconds / DT; i++) {
                w.fixedUpdate({ forward: 0, right: 0, run: false, jump: false, ...input }, DT);
                physics.step();
                car.postPhysics();
                w.postPhysics();
                w.render(1, DT, camera);
            }
        };
        const camera = new THREE.PerspectiveCamera();
        return { physics, world, car, x, z, stand, run, camera };
    }

    it('stands on the ground, walks forward at walking pace and faster when running', () => {
        const { world, x, z, stand, run } = setup();
        const w = stand(x + 4, z);
        run(w, 1);
        expect(w.grounded).toBe(true);
        expect(w.position.y - OnFootConfig.height / 2 - world.heightAt(w.position.x, w.position.z)).toBeLessThan(0.2);
        expect(Math.hypot(w.position.x - (x + 4), w.position.z - z)).toBeLessThan(0.1); // doesn't slide about
        const a = w.position.clone();
        run(w, 2, { forward: 1 });
        const walked = w.position.z - a.z; // yaw 0 is +Z
        expect(walked).toBeGreaterThan(OnFootConfig.walkSpeed * 1.5);
        const b = w.position.clone();
        run(w, 2, { forward: 1, run: true });
        expect(w.position.z - b.z).toBeGreaterThan(walked * 1.4);
        expect(Math.abs(w.position.y - OnFootConfig.height / 2 - world.heightAt(w.position.x, w.position.z))).toBeLessThan(0.35);
    }, 20_000);

    it('crouching and lying down: eyes lower, slower, no running or jumping; can\'t stand up under something low', () => {
        const { physics, x, z, stand, run, camera } = setup();
        const w = stand(x + 4, z);
        run(w, 1);
        const eyes = camera.position.y - w.feet;
        for (const [stance, cfg] of [['crouch', OnFootConfig.crouch], ['prone', OnFootConfig.prone]] as const) {
            const feet = w.feet;
            expect(w.setStance(stance)).toBe(true);
            expect(Math.abs(w.feet - feet)).toBeLessThan(0.05); // the feet stay put
            const a = w.position.clone();
            run(w, 2, { forward: 1, run: true, jump: true });
            expect(camera.position.y - w.feet).toBeLessThan(eyes * (stance === 'crouch' ? 0.75 : 0.35));
            expect(w.position.z - a.z).toBeLessThan(cfg.speed * 2 + 0.3);
            expect(w.position.z - a.z).toBeGreaterThan(cfg.speed * 1.2);
            expect(w.grounded).toBe(true);
        }
        // A slab 0.9 m over the feet: lying under it, there's no getting up (nor to a crouch).
        physics.world.createCollider(RAPIER.ColliderDesc.cuboid(2, 0.1, 2).setTranslation(w.position.x, w.feet + 1.0, w.position.z));
        run(w, 0.1);
        expect(w.setStance('stand')).toBe(false);
        expect(w.setStance('crouch')).toBe(false);
        expect(w.stance).toBe('prone');
    }, 20_000);

    it('slides out of a run: low, quick at first, the way it was going; then up and running, or crouching', () => {
        const { stand, run, x, z, camera } = setup();
        const w = stand(x + 4, z), S = OnFootConfig.slide;
        run(w, 0.5);
        expect(w.slide()).toBe(false); // standing still: no
        run(w, 1, { forward: 1, run: true });
        const from = w.position.clone(), feet = w.feet;
        expect(w.slide()).toBe(true);
        expect(Math.abs(w.feet - feet)).toBeLessThan(0.05);
        run(w, 0.1, { right: 1, run: true });
        expect(w.speed).toBeGreaterThan(OnFootConfig.runSpeed * 1.1);
        run(w, 0.3, { right: 1, run: true });
        expect(camera.position.y - w.feet).toBeLessThan(0.95);
        expect(w.stance).toBe('slide');
        run(w, S.seconds - 0.35, { right: 1, run: true });
        expect(w.stance).toBe('stand');
        expect(w.position.z - from.z).toBeGreaterThan(4);
        expect(w.position.z - from.z).toBeLessThan(8);
        expect(w.slide()).toBe(false); // not again at once
        run(w, S.rest + 0.5, { forward: 1, run: true });
        expect(w.slide()).toBe(true);
        run(w, S.seconds + 0.1); // let go of everything
        expect(w.stance).toBe('crouch');
    }, 20_000);

    it('a wall ends the slide at once', () => {
        const { physics, stand, run, x, z } = setup();
        const w = stand(x + 4, z);
        run(w, 1, { forward: 1, run: true });
        physics.world.createCollider(RAPIER.ColliderDesc.cuboid(3, 3, 0.2).setTranslation(w.position.x, w.feet + 1, w.position.z + 2));
        physics.step();
        expect(w.slide()).toBe(true);
        run(w, 0.6);
        expect(w.stance).toBe('crouch');
    }, 20_000);

    it('slides under something low, and stays down there if there is no room to get up', () => {
        const { physics, stand, run, x, z } = setup();
        const w = stand(x + 4, z);
        run(w, 1, { forward: 1, run: true });
        const ground = w.feet;
        physics.world.createCollider(RAPIER.ColliderDesc.cuboid(3, 0.1, 6).setTranslation(w.position.x, ground + 1.2, w.position.z + 7.5));
        physics.step();
        expect(w.slide()).toBe(true);
        run(w, OnFootConfig.slide.seconds + 0.1, { forward: 1, run: true });
        expect(['crouch', 'prone']).toContain(w.stance);
        expect(w.feet).toBeLessThan(ground + 0.4);
    }, 20_000);

    it('empty-handed it gets faster and faster, and stopping ends the sprint', () => {
        const { x, z, stand, run } = setup();
        const w = stand(x + 4, z);
        run(w, 0.5);
        run(w, 1, { forward: 1, run: true, free: true });
        const early = w.speed;
        run(w, OnFootConfig.sprintBuild, { forward: 1, run: true, free: true });
        expect(w.sprint).toBe(1);
        expect(w.speed).toBeGreaterThan(early + 1);
        expect(w.speed).toBeGreaterThan(OnFootConfig.runSpeed * 1.35);
        run(w, 0.6);
        expect(w.sprint).toBe(0);
        run(w, 3, { forward: 1, run: true }); // with a gun: no sprint
        expect(w.speed).toBeLessThan(OnFootConfig.runSpeed + 0.1);
    }, 20_000);

    it('a run can be steered: the view and the way you go come round together, at full speed', () => {
        const { x, z, stand, run } = setup();
        const w = stand(x + 4, z);
        run(w, 1, { forward: 1, run: true });
        const turn = (right: number, seconds: number) => { for (let i = 0; i < seconds / DT; i++) { w.steer(right, DT); run(w, DT, { forward: 1, run: true }); } };
        turn(1, 0.8);
        expect(w.yaw).toBeLessThan(-0.8); // right is the way yaw falls
        expect(w.speed).toBeGreaterThan(OnFootConfig.runSpeed * 0.9);
        turn(0, 1);
        const settled = w.yaw;
        turn(0, 0.5);
        expect(w.yaw).toBeCloseTo(settled, 2); // let go: straight on
        turn(-1, 0.8);
        expect(w.yaw).toBeGreaterThan(settled + 0.8);
    }, 20_000);

    it('"right" goes to the right of where the camera looks', () => {
        const { x, z, stand, run, camera } = setup();
        const w = stand(x + 6, z, 0.7);
        run(w, 0.2);
        const from = w.position.clone(), right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), ahead = camera.getWorldDirection(new THREE.Vector3());
        run(w, 1, { right: 1 });
        const moved = w.position.clone().sub(from).setY(0).normalize();
        expect(moved.dot(right)).toBeGreaterThan(0.95);
        const at = w.position.clone();
        run(w, 1, { forward: 1 });
        expect(w.position.clone().sub(at).setY(0).normalize().dot(ahead)).toBeGreaterThan(0.95);
    }, 20_000);

    it('cannot walk through the parked car, and the car does not budge', () => {
        const { physics, car, x, z, stand, run } = setup();
        const before = car.position.clone();
        const w = stand(x + 4, z, -Math.PI / 2); // facing the car's side
        run(w, 4, { forward: 1, run: true });
        expect(Math.abs(w.position.x - car.position.x)).toBeGreaterThan(VehicleConfig.chassis.halfWidth);
        expect(car.position.distanceTo(before)).toBeLessThan(0.001);
        expect(Walker.fits(physics, car.position.x, car.position.y - 0.9, car.position.z)).toBe(false);
        w.dispose();
        car.setParked(false);
        expect(car.body.isDynamic()).toBe(true);
    }, 20_000);

    it('jumps and lands', () => {
        const { x, z, stand, run } = setup();
        const w = stand(x + 4, z);
        run(w, 0.5);
        const y = w.position.y;
        run(w, DT, { jump: true });
        run(w, 0.25);
        expect(w.position.y).toBeGreaterThan(y + 0.4);
        run(w, 1.5);
        expect(Math.abs(w.position.y - y)).toBeLessThan(0.15);
    }, 20_000);
});

describe('zombies and a person on foot', () => {
    function setup() {
        const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0 }, 1);
        zm.spawning = false;
        const pool = (zm as unknown as { pool: Record<string, unknown>[] }).pool;
        const put = (type: ZombieType, x: number, z: number, state = 'idle') => {
            const o = pool.find((p) => !p.alive)!;
            Object.assign(o, { alive: true, type, state, x, z, y: 0, yaw: 0, scale: 1, hp: 3, speed: 0, thinkTimer: 99, calm: 99, voiceTimer: 99, fuse: 0 });
            return pool.indexOf(o);
        };
        const ctx = (onFoot: boolean, vz = 0): ZombieContext => ({
            car: new THREE.Vector3(0, 0.9, 0), carYaw: 0, carVX: 0, carVZ: vz, onFoot, viewYaw: 0, night: 1, runTime: 0, toWorldX: (x) => x, toWorldZ: (z) => z,
        });
        return { zm, pool, put, ctx };
    }
    const eye = new THREE.Vector3(0, 1.66, 0);

    it('a bullet hits the first zombie on its line, and misses beside, above and behind', () => {
        const { zm, put } = setup();
        const far = put('woman', 0, 20), near = put('woman', 0.2, 10);
        const dir = new THREE.Vector3(0, 0, 1);
        const hit = zm.rayTarget(eye, dir, 50)!;
        expect(hit.handle).toBe(near);
        expect(hit.distance).toBeGreaterThan(9.5);
        expect(hit.distance).toBeLessThan(10);
        expect(far).not.toBe(near);
        expect(zm.rayTarget(eye, dir, 5)).toBeNull(); // a wall at 5 m
        expect(zm.rayTarget(eye, new THREE.Vector3(0, 0, -1), 50)).toBeNull();
        expect(zm.rayTarget(eye, new THREE.Vector3(0.12, 0, 1).normalize(), 15)).toBeNull();
        expect(zm.rayTarget(eye, new THREE.Vector3(0, 0.2, 1).normalize(), 50)).toBeNull();
    });

    it('a crawler is only hit by aiming down at it', () => {
        const { zm, put } = setup();
        const c = put('crawler', 0, 8);
        expect(zm.rayTarget(eye, new THREE.Vector3(0, 0, 1), 50)).toBeNull();
        expect(zm.rayTarget(eye, new THREE.Vector3(0, -1.3, 8).normalize(), 50)?.handle).toBe(c);
    });

    it('zombies have to come right up to a person, claw even at a running one, and are never run over', () => {
        const { zm, pool, put, ctx } = setup();
        const i = put('woman', 0, 2.4, 'chase');
        expect(zm.update(DT, ctx(true)).attackers).toBe(0); // the truck's bumper would be within reach here
        Object.assign(pool[i], { z: 1, x: 0, state: 'chase' });
        let attackers = 0, kills = 0;
        for (let n = 0; n < 30; n++) { const r = zm.update(DT, ctx(true, 7)); attackers += r.attackers; kills += r.kills.length; }
        expect(attackers).toBeGreaterThan(10);
        expect(kills).toBe(0);
    });
});

describe('Recoil and spread', () => {
    it('a burst widens the cone up to its cap, moving widens it, and it settles when you stop', () => {
        const guns = new Firearms();
        guns.reset(() => 120);
        const s = FootGuns.m4.recoil.spread;
        expect(guns.spread(0)).toBeCloseTo(s.base);
        expect(guns.spread(1)).toBeGreaterThan(guns.spread(0));
        for (let n = 0; n < 60; n++) guns.update(1 / 60, true, () => 120);
        const burst = guns.spread(0);
        expect(burst).toBeGreaterThan(s.base + s.perShot * 2);
        expect(burst).toBeLessThanOrEqual(s.base + s.max + 1e-9);
        for (let n = 0; n < 120; n++) guns.update(1 / 60, false, () => 120);
        expect(guns.spread(0)).toBeLessThan(s.base + 0.001);
    });
});

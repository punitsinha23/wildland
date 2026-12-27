import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { OnFootConfig as C, type GunRecoil } from '@/config/OnFootConfig';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';

export interface WalkInput { forward: number; right: number; run: boolean; jump: boolean; /** No gun in the hands: running builds up to a sprint. */ free?: boolean; /** The body turns the way it goes (third person), so it can sprint any way, not just ahead. */ turns?: boolean; /** Times the usual speed (1 if left out). */ quick?: number; /** Dead: in the water the body floats at the surface. */ limp?: boolean }

/** What the walker needs to know about the ground (RENDER space). */
export interface WalkGround {
    /** Ground height at a point, for someone at height y (tunnel floor or mountain top). */
    ground: (x: number, y: number, z: number) => number;
    /** Water surface height, or -Infinity where there's none. */
    water: (x: number, z: number) => number;
}

const CENTRE = C.height / 2;

/** Standing, crouching, lying down, or sliding along the ground out of a run. */
export type Stance = 'stand' | 'crouch' | 'prone' | 'slide';
const TALL: Record<Stance, number> = { stand: C.height, crouch: C.crouch.height, prone: C.prone.height, slide: C.slide.height };
const EYE: Record<Stance, number> = { stand: C.eyeHeight, crouch: C.crouch.eye, prone: C.prone.eye, slide: C.slide.eye };

/**
 * The player on foot: a capsule moved by Rapier's character controller, so it slides along walls,
 * trees and the parked car, climbs kerbs and gentle slopes, and can't walk up cliffs. Holds the
 * view direction too (yaw 0 = +Z like the car; positive pitch looks up).
 */
export class Walker {
    readonly body: RAPIER.RigidBody;
    yaw: number;
    pitch = 0;
    grounded = true;
    private collider: RAPIER.Collider;
    private controller: RAPIER.KinematicCharacterController;
    private physics: PhysicsWorld;
    private env: WalkGround;
    private vel = new THREE.Vector3();
    /** Thrown by a blast: dies away by itself. */
    private push = new THREE.Vector3();
    private prev = new THREE.Vector3();
    private curr = new THREE.Vector3();
    /** Middle of the body, as drawn this frame (RENDER space). */
    readonly position = new THREE.Vector3();
    /** Recoil: the jolt that springs back, the view's tilt, and the climb still to come back down. */
    private punch = 0;
    private roll = 0;
    private climbDebt = 0;
    private sinceShot = 1;
    private _sprint = 0;
    private turning = 0;
    private bob = 0;
    /** Speed really made over the last step (m/s): walking into a wall is 0. */
    private moved = 0;
    /** Standing, crouching or lying down; the body's half height, and the eyes above the feet (on their way to the stance's). */
    private _stance: Stance = 'stand';
    private centre = CENTRE;
    private eye = C.eyeHeight;
    /** A slide: seconds into it, its first speed (m/s), which way it goes, and how long until the next. */
    private slid = 0;
    private stuck = 0;
    private slideSpeed = 0;
    private slideWay = new THREE.Vector2();
    private slideRest = 0;
    /** Out of our depth, floating: height of the water's surface, or null; and how long we've been in, for the bobbing. */
    private afloat: number | null = null;
    private swum = 0;

    /** Standing at (x, z) with feet at height `feet`. */
    constructor(physics: PhysicsWorld, env: WalkGround, x: number, feet: number, z: number, yaw: number) {
        this.physics = physics;
        this.env = env;
        this.yaw = yaw;
        this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(x, feet + CENTRE, z));
        this.collider = physics.world.createCollider(RAPIER.ColliderDesc.capsule(CENTRE - C.radius, C.radius), this.body);
        this.controller = physics.world.createCharacterController(0.03);
        this.controller.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(48));
        this.controller.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(52));
        this.controller.enableAutostep(0.4, 0.2, false);
        this.controller.enableSnapToGround(0.35);
        this.prev.set(x, feet + CENTRE, z);
        this.curr.copy(this.prev);
        this.position.copy(this.prev);
    }

    dispose(): void {
        this.physics.world.removeCharacterController(this.controller);
        this.physics.world.removeRigidBody(this.body);
    }

    get stance(): Stance { return this._stance; }

    /** Swimming: the height of the water's surface (m), or null. */
    get swimming(): number | null { return this.afloat; }

    /** Water above the feet and the bed (m; 0 on dry land). */
    private wet(x: number, y: number, z: number): { level: number; depth: number } {
        const level = this.env.water(x, z), depth = level === -Infinity ? 0 : level - this.env.ground(x, y, z);
        return { level, depth: level > y - this.centre ? Math.max(0, depth) : 0 }; // (on a bridge, or a car's roof, it's below us)
    }

    /**
     * Crouch, lie down or get up. Getting taller needs room above (not under a car or a low roof):
     * false, and nothing changes, if there isn't any.
     */
    setStance(next: Stance, force = false): boolean {
        if (next === this._stance) return true;
        const centre = TALL[next] / 2, t = this.body.translation(), feet = t.y - this.centre;
        if (!force && centre > this.centre) {
            const shape = new RAPIER.Capsule(Math.max(0.01, centre - C.radius), C.radius - 0.02);
            const blocked = this.physics.world.intersectionWithShape({ x: t.x, y: feet + centre + 0.06, z: t.z }, { x: 0, y: 0, z: 0, w: 1 }, shape,
                RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, undefined, this.collider, this.body);
            if (blocked) return false;
        }
        const dy = centre - this.centre;
        this._stance = next;
        this.centre = centre;
        this.collider.setHalfHeight(Math.max(0.01, centre - C.radius));
        // The feet stay where they are: the middle of the body moves.
        this.body.setTranslation({ x: t.x, y: t.y + dy, z: t.z }, true);
        for (const v of [this.prev, this.curr, this.position]) v.y += dy;
        if (next === 'crouch' || next === 'prone') this._sprint = 0;
        return true;
    }

    /** Throw yourself down and slide the way you're running. False: not moving, off the ground, or too soon after the last. */
    slide(): boolean {
        if (this._stance !== 'stand' || !this.grounded || this.slideRest > 0 || this.moved < C.slide.from || this.speed < 0.5) return false;
        this.slideWay.set(this.vel.x, this.vel.z).normalize();
        this.slideSpeed = Math.min(C.slide.fastest, Math.max(C.runSpeed, this.speed) * C.slide.boost);
        this.slid = this.stuck = 0;
        this.push.set(0, 0, 0); // out of their hands
        return this.setStance('slide');
    }

    /** The end of a slide: up and running if there's room and `run`, else crouching, else (under something) lying down. */
    private endSlide(run: boolean): void {
        this.slideRest = C.slide.rest;
        if (!(run && this.setStance('stand')) && !this.setStance('crouch')) this.setStance('prone');
    }

    /** In somebody's car: goes where the car goes (RENDER space), and is in nobody's way. */
    sit(at: THREE.Vector3): void {
        if (this._stance !== 'stand') { this.setStance('stand', true); this.eye = C.eyeHeight; }
        if (this.body.isEnabled()) this.body.setEnabled(false);
        this.body.setTranslation(at, false);
        for (const v of [this.prev, this.curr, this.position]) v.copy(at);
        this.vel.set(0, 0, 0);
        this.moved = 0;
        this.grounded = true;
        this.afloat = null;
    }

    /** Is there room for a person standing at (x, z) with feet at height `feet`? `ignore`: nothing is left out if absent. */
    static fits(physics: PhysicsWorld, x: number, feet: number, z: number): boolean {
        const shape = new RAPIER.Capsule(CENTRE - C.radius, C.radius);
        // Lifted a little, so the ground itself doesn't count.
        return !physics.world.intersectionWithShape({ x, y: feet + CENTRE + 0.25, z }, { x: 0, y: 0, z: 0, w: 1 }, shape);
    }

    get speed(): number { return Math.hypot(this.vel.x, this.vel.z); }

    /** The way it's really moving over the ground (m/s): pushing against a wall is none. */
    going(out: THREE.Vector3): THREE.Vector3 {
        return out.subVectors(this.curr, this.prev).divideScalar(this.physics.world.timestep).setY(0);
    }

    /** Height of the feet, as drawn this frame. */
    get feet(): number { return this.position.y - this.centre; }

    /** How far the sprint has built up (0 … 1). */
    get sprint(): number { return this._sprint; }

    /** Turn the head (radians). */
    look(yaw: number, pitch: number): void {
        // Pulling down against the climb: that much less comes back by itself.
        if (pitch < 0) this.climbDebt = Math.max(0, this.climbDebt + pitch);
        this.yaw = Math.atan2(Math.sin(this.yaw + yaw), Math.cos(this.yaw + yaw));
        this.pitch = THREE.MathUtils.clamp(this.pitch + pitch, -1.45, 1.45);
    }

    /** Per frame: steer a run. `right` (−1 … 1) is how far to the side it's going; 0 eases out of the turn. */
    steer(right: number, dt: number): void {
        this.turning += (THREE.MathUtils.clamp(right, -1, 1) - this.turning) * (1 - Math.exp(-8 * dt));
        if (Math.abs(this.turning) > 0.001) this.look(-this.turning * C.runTurn * dt, 0);
    }

    /**
     * A shot's recoil: the view climbs and drifts sideways, a share of the climb comes back once
     * you stop, and a quick jolt and tilt spring back by themselves. `rand` are two 0..1 numbers.
     */
    kick(r: GunRecoil, rand1: number, rand2: number, strength = 1): void {
        const before = this.pitch;
        this.look((rand1 * 2 - 1) * r.side * strength, r.climb * strength);
        this.climbDebt += (this.pitch - before) * r.recover; // not past straight up
        this.punch = Math.min(0.12, this.punch + r.punch * strength);
        this.roll = THREE.MathUtils.clamp(this.roll + (rand2 * 2 - 1) * r.roll, -0.05, 0.05);
        this.sinceShot = 0;
    }

    /** Knock the player back (m/s). */
    shove(vx: number, vy: number, vz: number): void {
        this.push.set(vx, 0, vz);
        this.vel.y = Math.max(this.vel.y, vy);
    }

    /** Before the physics step. */
    fixedUpdate(input: WalkInput, dt: number): void {
        const at = this.body.translation(), W = C.water, { level, depth } = this.wet(at.x, at.y, at.z);
        // Out of our depth and in the water (not still falling towards it): swimming, until we can stand.
        this.afloat = depth > (this.afloat === null ? W.swimDepth : W.standDepth) && at.y - this.centre < level - 0.9 ? level : null;
        const swim = this.afloat !== null, float = swim || (!!input.limp && depth > 0.5);
        // No crouching with your head under water.
        if (swim) this.setStance('stand', true);
        else if (depth > EYE[this._stance] - 0.15 && this._stance !== 'stand') this.setStance('stand');
        this.swum = swim ? this.swum + dt : 0;
        if (this._stance === 'slide') {
            this.slid += dt;
            // Done, or stopped by something (a seam in the ground can catch him for a step or two: that's not it).
            this.stuck = this.moved < 1 ? this.stuck + dt : 0;
            if (this.slid >= C.slide.seconds || this.stuck > 0.12) this.endSlide(input.run);
        } else this.slideRest = Math.max(0, this.slideRest - dt);
        const sliding = this._stance === 'slide';
        // Wanted velocity: forward is (sin, cos) of the yaw, right is (−cos, sin).
        const len = Math.max(1, Math.hypot(input.forward, input.right));
        // Empty-handed and running ahead: faster and faster. Anything that stops you (a wall too) ends it.
        const low = this._stance !== 'stand';
        const sprinting = !low && !!input.free && input.run && (input.forward > 0 || !!input.turns) && this.moved > C.walkSpeed;
        if (!sliding) this._sprint = THREE.MathUtils.clamp(this._sprint + (sprinting ? dt / C.sprintBuild : -dt / C.sprintFade), 0, 1);
        // Crouching or lying down: slow, and no running.
        const pace = low ? C[this._stance === 'prone' ? 'prone' : 'crouch'].speed : input.run ? C.runSpeed + (C.sprintSpeed - C.runSpeed) * this._sprint : C.walkSpeed;
        const wading = 1 - (1 - W.wade) * Math.min(1, depth / W.swimDepth);
        const speed = (swim ? (input.run ? W.fast : W.speed) : pace * wading) / len * (input.quick ?? 1);
        const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
        const wantX = (s * input.forward - c * input.right) * speed, wantZ = (c * input.forward + s * input.right) * speed;
        const still = !sliding && input.forward === 0 && input.right === 0 && !input.jump;
        const k = 1 - Math.exp(-(swim ? 3 : this.grounded ? (still ? C.stopping : C.acceleration) : C.acceleration * 0.25) * dt);
        if (sliding) {
            const v = this.slideSpeed * (1 - C.slide.slows * (this.slid / C.slide.seconds) ** 1.5);
            this.vel.x = this.slideWay.x * v;
            this.vel.z = this.slideWay.y * v;
        } else {
            this.vel.x += (wantX - this.vel.x) * k;
            this.vel.z += (wantZ - this.vel.z) * k;
        }
        this.push.multiplyScalar(Math.exp(-3 * dt));
        if (input.jump && this.grounded && !low) this.vel.y = C.jumpSpeed;
        else if (this.grounded && this.vel.y < 0) this.vel.y = -1; // pressed to the ground
        if (float) {
            // Held up: the eyes just over the water, rising and sinking a little (a body lies on it). The water also breaks a fall.
            const want = input.limp ? level - 0.3 : level + W.eyes - C.eyeHeight + 0.05 * Math.sin(this.swum * 2.2);
            const rise = THREE.MathUtils.clamp((want - (at.y - this.centre)) * 3, -2, 1.6);
            this.vel.y += (rise - this.vel.y) * (1 - Math.exp(-6 * dt));
        } else this.vel.y -= C.gravity * dt;

        // (Snapping to the ground would hold a swimmer down on the bed.)
        if (float) this.controller.disableSnapToGround(); else this.controller.enableSnapToGround(0.35);
        const from = this.body.translation();
        this.controller.computeColliderMovement(this.collider, {
            x: (this.vel.x + this.push.x) * dt, y: this.vel.y * dt, z: (this.vel.z + this.push.z) * dt,
        }, RAPIER.QueryFilterFlags.EXCLUDE_SENSORS);
        const m = this.controller.computedMovement(), stood = this.grounded;
        this.grounded = this.controller.computedGrounded();
        // Standing, you stand: the controller would creep down any slope, and slide down a steep one.
        if (still && stood && this.grounded && !float && Math.hypot(this.vel.x + this.push.x, this.vel.z + this.push.z) < 0.25) {
            this.vel.x = this.vel.z = 0;
            m.x = m.y = m.z = 0;
        }
        if (this.vel.y > 0 && m.y < this.vel.y * dt * 0.5) this.vel.y = 0; // bumped the head
        const x = from.x + m.x, z = from.z + m.z;
        let y = from.y + m.y;
        // Ground not built yet, or slipped through it: never fall out of the world.
        const ground = this.env.ground(x, y, z) + this.centre;
        if (y < ground - 0.5) { y = ground; this.vel.y = 0; this.grounded = true; }
        this.body.setNextKinematicTranslation({ x, y, z });
    }

    postPhysics(): void {
        const t = this.body.translation();
        this.prev.copy(this.curr);
        this.curr.set(t.x, t.y, t.z);
        this.moved = Math.hypot(this.curr.x - this.prev.x, this.curr.z - this.prev.z) / this.physics.world.timestep;
    }

    /** Per frame: put the camera at the eyes. `zoom`: 2 = twice as close. */
    render(alpha: number, dt: number, camera: THREE.PerspectiveCamera, zoom = 1): void {
        this.position.lerpVectors(this.prev, this.curr, alpha);
        this.punch *= Math.exp(-14 * dt);
        this.roll *= Math.exp(-10 * dt);
        // Stopped shooting: the gun comes back down part of the way.
        this.sinceShot += dt;
        if (this.sinceShot > 0.12 && this.climbDebt > 1e-5) {
            const back = this.climbDebt * (1 - Math.exp(-7 * dt));
            this.climbDebt -= back;
            this.pitch = THREE.MathUtils.clamp(this.pitch - back, -1.45, 1.45);
        }
        if (this.grounded && this._stance !== 'slide') this.bob += this.speed * dt * (this._stance === 'prone' ? 2.5 : 1);
        const pace = this._stance === 'slide' ? 0 : Math.min(1.35, this.speed / C.walkSpeed) * (this._stance === 'prone' ? 0.6 : 1);
        this.eye += (EYE[this._stance] - this.eye) * (1 - Math.exp(-C.settle * (this._stance === 'slide' ? 1.7 : 1) * dt));
        camera.position.copy(this.position);
        // Keep a subtle walking gait without adding running shake to the view.
        camera.position.y += this.eye - this.centre + Math.sin(this.bob * 2.6) * 0.018 * pace;
        camera.quaternion.setFromEuler(_euler.set(THREE.MathUtils.clamp(this.pitch + this.punch, -1.5, 1.5), this.yaw + Math.PI, this.roll, 'YXZ'));
        const wide = THREE.MathUtils.degToRad(C.fov + C.sprintFov * this._sprint);
        const fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(wide / 2) / zoom));
        if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
        camera.updateMatrixWorld();
    }

    /** How far through the step cycle we are (radians), for the hands to sway with. */
    get stride(): number { return this.bob * 1.3; }

    shift(dx: number, dz: number): void {
        const t = this.body.translation();
        this.body.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, true);
        for (const v of [this.prev, this.curr, this.position]) { v.x -= dx; v.z -= dz; }
    }
}

const _euler = new THREE.Euler();

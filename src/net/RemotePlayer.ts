import * as THREE from 'three';
import { OnFootConfig, type FootGunId } from '@/config/OnFootConfig';
import { vehicleConfig, vehicleDef, type DriverSeat } from '@/config/Vehicles';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import { Vehicle } from '@/vehicle/Vehicle';
import { loadVehicleModel } from '@/vehicle/VehicleModel';
import type { Soldier } from '@/onfoot/Soldier';
import { FOOT_COUNT, PLAYER_COLORS, type CarState, type PlayerInfo } from '@/net/Protocol';
import { emptyCar, SnapshotBuffer } from '@/net/SnapshotBuffer';

/** Further than this from where the body is (m) and the car jumps instead of sweeping (spawns, origin shifts). */
const TELEPORT_DISTANCE = 15;

interface Template { config: VehicleConfigType; model?: THREE.Group }

/**
 * Builds friends' cars. Each model loads once and is cloned per car (clones share geometry
 * and materials, so removing a car must not dispose them).
 */
export class RemoteCars {
    private templates = new Map<string, Promise<Template>>();
    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private surfaceAt: SurfaceQuery;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, surfaceAt: SurfaceQuery) {
        this.scene = scene;
        this.physics = physics;
        this.surfaceAt = surfaceAt;
    }

    async create(vehicleId: string): Promise<Vehicle> {
        let t = this.templates.get(vehicleId);
        if (!t) {
            const def = vehicleDef(vehicleId);
            t = loadVehicleModel(def)
                .then(({ model, measured }) => ({ config: vehicleConfig(def, measured), model }))
                .catch((err) => {
                    console.warn(`Friend's car ${def.id} failed to load, using the stand-in:`, err);
                    return { config: vehicleConfig(def) };
                });
            this.templates.set(vehicleId, t);
        }
        const { config, model } = await t;
        const car = new Vehicle(this.physics, config, new THREE.Vector3(0, -1000, 0), this.surfaceAt, model?.clone(true));
        car.makeKinematic();
        car.body.setEnabled(false); // until its first position arrives
        // No real headlight: changing the number of lights recompiles every shader (a stutter).
        // The lamp glass still glows at night.
        const lights: THREE.Object3D[] = [];
        car.root.traverse((o) => { if (o instanceof THREE.SpotLight) lights.push(o); });
        for (const l of lights) l.removeFromParent();
        car.root.visible = false;
        this.scene.add(car.root);
        return car;
    }

    remove(car: Vehicle): void {
        car.root.removeFromParent();
        this.physics.world.removeRigidBody(car.body);
    }
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _muzzle = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** What a friend's body is made from, and who hears their shots. */
export interface RemoteBodies {
    create: () => Promise<Soldier>;
    /** They fired on foot: the gun, where its muzzle is (RENDER space) and the way they're looking. */
    onShot: (gun: FootGunId, muzzle: THREE.Vector3, yaw: number, pitch: number) => void;
}

/** A friend in the room: their car (and themselves, at the wheel or on foot), drawn ~0.1 s in the past from the states they send. */
export class RemotePlayer {
    readonly id: number;
    name: string;
    seat: number;
    readonly buffer = new SnapshotBuffer();
    car: Vehicle | null = null;
    /** Interpolated state this frame (WORLD coordinates). */
    readonly state: CarState = emptyCar();
    /** Something to draw yet (a model and at least one state). */
    shown = false;
    private gone = false;
    private cars: RemoteCars;
    private soldier: Soldier | null = null;
    private driver: DriverSeat;
    private bodies: RemoteBodies;
    private wasOnFoot = false;
    private shots = 0;
    private throws = 0;
    /** Middle of the player: of their car, or of themselves on foot (RENDER space). */
    readonly place = new THREE.Vector3();
    /** Which way that faces. */
    readonly turn = new THREE.Quaternion();

    constructor(info: PlayerInfo, cars: RemoteCars, bodies: RemoteBodies) {
        this.id = info.id;
        this.name = info.name;
        this.seat = info.seat;
        this.cars = cars;
        this.bodies = bodies;
        this.driver = vehicleDef(info.vehicle).driver;
        bodies.create().then((s) => { if (this.gone) s.remove(); else this.soldier = s; }, () => { /* no body, then: just the car */ });
        void cars.create(info.vehicle).then((car) => {
            if (this.gone) cars.remove(car);
            else this.car = car;
        });
    }

    /** Out of the car. */
    get onFoot(): boolean { return !!this.state.foot; }
    /** Still in it: the car runs, or they're alive outside it. */
    get alive(): boolean { return this.state.foot ? !this.state.foot.dead : this.state.health > 0; }
    /** WORLD position. */
    get world(): { x: number; z: number } { return this.state.foot ?? this.state; }

    get color(): string { return PLAYER_COLORS[this.seat % PLAYER_COLORS.length]; }

    /** Once per frame: move the car to where the friend was a moment ago. */
    update(now: number, dt: number, origin: FloatingOrigin, headlights: number, daylight: number): void {
        const car = this.car;
        if (!car || !this.buffer.sample(now, this.state)) { this.shown = false; if (this.soldier) this.soldier.root.visible = false; return; }
        const s = this.state;
        _pos.set(origin.toRenderX(s.x), s.y, origin.toRenderZ(s.z));
        _quat.set(s.qx, s.qy, s.qz, s.qw);
        const teleport = !this.shown || car.position.distanceTo(_pos) > TELEPORT_DISTANCE;
        if (!this.shown) car.body.setEnabled(true);
        car.moveTo(_pos, _quat, s.steer, s.speed, dt, teleport);
        car.setHeadlights(s.foot ? 0 : headlights);
        car.root.visible = true;
        this.shown = true;
        this.place.copy(_pos);
        this.turn.copy(_quat);
        this.showBody(dt, origin, daylight);
    }

    private showBody(dt: number, origin: FloatingOrigin, daylight: number): void {
        const s = this.state, f = s.foot, body = this.soldier;
        if (f) {
            this.place.set(origin.toRenderX(f.x), f.y + OnFootConfig.height / 2, origin.toRenderZ(f.z));
            this.turn.setFromAxisAngle(_up, f.yaw);
        }
        if (!body) return;
        body.root.visible = true;
        if (!f) {
            this.wasOnFoot = false;
            body.drive(dt, this.car!.root, this.driver, THREE.MathUtils.clamp(s.steer / 0.5, -1, 1), s.speed, 0.12 + 0.88 * daylight);
            return;
        }
        const ago = (now: number, then: number) => (now - then + FOOT_COUNT) % FOOT_COUNT;
        if (!this.wasOnFoot) { body.reset(f.yaw); this.shots = f.shots; this.throws = f.throws; }
        this.wasOnFoot = true;
        const gun: FootGunId | null = f.gun === 1 ? 'm4' : f.gun === 2 ? 'pistol' : null;
        const shot = ago(f.shots, this.shots), threw = ago(f.throws, this.throws);
        if (shot) body.fire();
        if (threw) body.throw();
        this.shots = f.shots;
        this.throws = f.throws;
        body.update(dt, {
            x: this.place.x, y: f.y, z: this.place.z, yaw: f.yaw, pitch: f.pitch, vx: f.vx, vz: f.vz, grounded: f.grounded,
            gun, aiming: f.aiming, reload: f.reload < 0 ? null : f.reload, dead: f.dead,
        });
        if (shot && shot < 50 && gun && body.muzzle(_muzzle, f.yaw)) this.bodies.onShot(gun, _muzzle, f.yaw, f.pitch);
    }

    remove(): void {
        this.gone = true;
        if (this.car) this.cars.remove(this.car);
        this.car = null;
        this.soldier?.remove();
        this.soldier = null;
    }
}

import * as THREE from 'three';
import { FOOT_GUN_IDS, OnFootConfig, type FootGunId } from '@/config/OnFootConfig';
import { vehicleConfig, vehicleDef, type DriverSeat } from '@/config/Vehicles';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import { Vehicle } from '@/vehicle/Vehicle';
import { loadVehicleModel } from '@/vehicle/VehicleModel';
import type { Soldier } from '@/onfoot/Soldier';
import { FOOT_COUNT, PLAYER_COLORS, type CarState, type PlayerInfo } from '@/net/Protocol';
import { FriendBody } from '@/net/FriendBody';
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

/** Where the passenger's middle is (RENDER space). */
export function seatOf(r: Ride, out: THREE.Vector3): THREE.Vector3 {
    return out.set(-r.seat.x, r.seat.y + 0.3, r.seat.z).applyQuaternion(r.root.quaternion).add(r.root.position);
}

const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _muzzle = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** A car somebody may be a passenger in: where it's drawn, where its driver sits, how fast it goes. */
export interface Ride { root: THREE.Object3D; body: Vehicle['body']; seat: DriverSeat; speed: number }

/** What a friend's body is made from, and who hears their shots. */
export interface RemoteBodies {
    create: () => Promise<Soldier>;
    /** They fired on foot: the gun, where its muzzle is (RENDER space) and the way they're looking; `car`: the one they shot from. */
    onShot: (gun: FootGunId, muzzle: THREE.Vector3, yaw: number, pitch: number, car?: Vehicle['body']) => void;
}

/** A friend in the room: their car (and themselves, at the wheel or on foot), drawn ~0.1 s in the past from the states they send. */
export class RemotePlayer {
    readonly id: number;
    name: string;
    seat: number;
    readonly buffer = new SnapshotBuffer();
    /** Their game runs down the zombies their car hits, and tells the host (newer pages). */
    predicts = false;
    car: Vehicle | null = null;
    private body: FriendBody | null = null;
    /** The vehicle it is, its fuel (0..1), and how many times they've traded cars. */
    vehicle: string;
    fuel = 1;
    private trades = 0;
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
        this.vehicle = info.vehicle;
        this.driver = vehicleDef(info.vehicle).driver;
        bodies.create().then((s) => { if (this.gone) s.remove(); else this.soldier = s; }, () => { /* no body, then: just the car */ });
        this.fetch();
    }

    /** Load the car they have now, and put it in place of the one they had. */
    private fetch(): void {
        const wanted = this.vehicle;
        void this.cars.create(wanted).then((car) => {
            if (this.gone || wanted !== this.vehicle) { this.cars.remove(car); return; }
            if (this.car) this.cars.remove(this.car);
            this.car = car;
            this.body = new FriendBody(car);
            this.shown = false;
        });
    }

    /** What their car message says about which car it is. */
    carIs(vehicle: string, trades: number, fuel: number): void {
        this.fuel = fuel;
        if (trades !== this.trades) { this.trades = trades; this.buffer.clear(); }
        if (vehicle === this.vehicle) return;
        this.vehicle = vehicle;
        this.driver = vehicleDef(vehicle).driver;
        this.fetch();
    }

    /** Their car, for a passenger; null if it isn't on screen. */
    get ride(): Ride | null { return this.car && this.shown ? { root: this.car.root, body: this.car.body, seat: this.driver, speed: this.onFoot ? 0 : this.state.speed } : null; }
    /** Whose passenger they are (player id), or null. */
    get rides(): number | null { return this.state.foot?.ride ?? null; }
    /** Their car still goes. */
    get carWorks(): boolean { return this.state.health > 0.0015; }

    /** Out of the car. */
    get onFoot(): boolean { return !!this.state.foot; }
    /** Still in it: the car runs, or they're alive outside it. */
    get alive(): boolean { return this.state.foot ? !this.state.foot.dead : this.state.health > 0; }
    /** WORLD position. */
    get world(): { x: number; z: number } { return this.state.foot ?? this.state; }

    get color(): string { return PLAYER_COLORS[this.seat % PLAYER_COLORS.length]; }

    /** Once per frame: move the car to where the friend was a moment ago. `own`: our car, which it mustn't end up inside. */
    update(now: number, dt: number, own: Vehicle, origin: FloatingOrigin, headlights: number): void {
        const car = this.car;
        if (!car || !this.body || !this.buffer.sample(now, this.state)) { this.shown = false; if (this.soldier) this.soldier.root.visible = false; return; }
        const s = this.state;
        _pos.set(origin.toRenderX(s.x), s.y, origin.toRenderZ(s.z));
        _quat.set(s.qx, s.qy, s.qz, s.qw);
        const teleport = !this.shown || car.position.distanceTo(_pos) > TELEPORT_DISTANCE;
        if (!this.shown) car.body.setEnabled(true);
        this.body.moveTo(_pos, _quat, s.steer, s.speed, dt, teleport, own);
        car.setHeadlights(s.foot ? 0 : headlights);
        car.root.visible = true;
        this.shown = true;
        this.place.copy(_pos);
        this.turn.copy(_quat);
    }

    /** After everyone's car has moved: the friend at the wheel, on foot, or in `rideOf(id)`'s other seat. */
    showBody(dt: number, origin: FloatingOrigin, daylight: number, rideOf: (id: number) => Ride | null): void {
        if (!this.shown) return;
        const s = this.state, f = s.foot, body = this.soldier;
        if (f) {
            this.place.set(origin.toRenderX(f.x), f.y + OnFootConfig.height / 2, origin.toRenderZ(f.z));
            this.turn.setFromAxisAngle(_up, f.yaw);
        }
        const ride = f?.ride ? rideOf(f.ride) : null;
        if (ride) {
            seatOf(ride, this.place);
            this.turn.copy(ride.root.quaternion);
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
        const gun: FootGunId | null = FOOT_GUN_IDS[f.gun - 1] ?? null;
        const shot = ago(f.shots, this.shots), threw = ago(f.throws, this.throws);
        if (shot) body.fire();
        if (threw) body.throw();
        this.shots = f.shots;
        this.throws = f.throws;
        const doing = { yaw: f.yaw, pitch: f.pitch, gun, aiming: f.aiming, reload: f.reload < 0 ? null : f.reload };
        if (ride) body.drive(dt, ride.root, ride.seat, 0, ride.speed, 0.12 + 0.88 * daylight, doing);
        else body.update(dt, { ...doing, x: this.place.x, y: f.y, z: this.place.z, vx: f.vx, vz: f.vz, grounded: f.grounded, dead: f.dead, stance: f.stance, torch: false, emote: f.emote ?? null });
        if (shot && shot < 50 && gun && body.muzzle(_muzzle, f.yaw)) this.bodies.onShot(gun, _muzzle, f.yaw, f.pitch, ride?.body);
    }

    remove(): void {
        this.gone = true;
        if (this.car) this.cars.remove(this.car);
        this.car = this.body = null;
        this.soldier?.remove();
        this.soldier = null;
    }
}

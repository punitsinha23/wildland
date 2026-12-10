import * as THREE from 'three';
import { vehicleConfig, vehicleDef } from '@/config/Vehicles';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import { Vehicle } from '@/vehicle/Vehicle';
import { loadVehicleModel } from '@/vehicle/VehicleModel';
import { PLAYER_COLORS, type CarState, type PlayerInfo } from '@/net/Protocol';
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

/** A friend in the room: their car, drawn ~0.1 s in the past from the states they send. */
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

    constructor(info: PlayerInfo, cars: RemoteCars) {
        this.id = info.id;
        this.name = info.name;
        this.seat = info.seat;
        this.cars = cars;
        void cars.create(info.vehicle).then((car) => {
            if (this.gone) cars.remove(car);
            else this.car = car;
        });
    }

    get color(): string { return PLAYER_COLORS[this.seat % PLAYER_COLORS.length]; }

    /** Once per frame: move the car to where the friend was a moment ago. */
    update(now: number, dt: number, origin: FloatingOrigin, headlights: number): void {
        const car = this.car;
        if (!car || !this.buffer.sample(now, this.state)) { this.shown = false; return; }
        const s = this.state;
        _pos.set(origin.toRenderX(s.x), s.y, origin.toRenderZ(s.z));
        _quat.set(s.qx, s.qy, s.qz, s.qw);
        const teleport = !this.shown || car.position.distanceTo(_pos) > TELEPORT_DISTANCE;
        if (!this.shown) car.body.setEnabled(true);
        car.moveTo(_pos, _quat, s.steer, s.speed, dt, teleport);
        car.setHeadlights(headlights);
        car.root.visible = true;
        this.shown = true;
    }

    remove(): void {
        this.gone = true;
        if (this.car) this.cars.remove(this.car);
        this.car = null;
    }
}

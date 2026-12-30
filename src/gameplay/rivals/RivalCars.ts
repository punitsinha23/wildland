import * as THREE from 'three';
import { RivalConfig } from '@/config/RivalConfig';
import { vehicleConfig, vehicleDef } from '@/config/Vehicles';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { VehicleId } from '@/config/VehicleIds';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import { Vehicle } from '@/vehicle/Vehicle';
import { loadVehicleModel } from '@/vehicle/VehicleModel';

interface Template { config: VehicleConfigType; model?: THREE.Group }

const wreckMaterial = new THREE.MeshStandardMaterial({ color: 0x15120f, roughness: 1, metalness: 0.1 });

/**
 * Builds rival cars, and the empty ones standing about. Each model is loaded once and cloned per
 * car: clones share geometry and materials, so a removed car must not dispose them.
 */
export class RivalCars {
    private templates = new Map<VehicleId, Template>();
    private loading = new Map<VehicleId, Promise<void>>();
    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private surfaceAt: SurfaceQuery;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, surfaceAt: SurfaceQuery) {
        this.scene = scene;
        this.physics = physics;
        this.surfaceAt = surfaceAt;
    }

    /** Load every rival model in the background; a failed one becomes the box stand-in car. */
    async load(): Promise<void> {
        for (const id of new Set(RivalConfig.types.map((t) => t.vehicle))) await this.ensure(id);
    }

    /** Load one model if it isn't already (once, however often it's asked for). */
    ensure(id: VehicleId): Promise<void> {
        let job = this.loading.get(id);
        if (!job) this.loading.set(id, job = this.fetch(id));
        return job;
    }

    private async fetch(id: VehicleId): Promise<void> {
        const def = vehicleDef(id);
        try {
            const { model, measured } = await loadVehicleModel(def);
            this.templates.set(id, { config: vehicleConfig(def, measured), model });
        } catch (err) {
            console.warn(`Car model ${id} failed to load, using the stand-in car:`, err);
            this.templates.set(id, { config: vehicleConfig(def) });
        }
    }

    /** A loaded car's own config (stock, no upgrades). */
    config(id: VehicleId): VehicleConfigType | null { return this.templates.get(id)?.config ?? null; }

    /**
     * A copy of the model for the player to drive. It shares everything with the parked ones but
     * its lamps, which light up at night.
     */
    model(id: VehicleId): THREE.Group | undefined {
        const model = this.templates.get(id)?.model?.clone(true);
        const own = new Map<THREE.Material, THREE.Material>();
        const lamp = (m: THREE.Material) => {
            if (!(m instanceof THREE.MeshStandardMaterial) || m.emissiveIntensity <= 0) return m;
            if (!own.has(m)) own.set(m, m.clone());
            return own.get(m)!;
        };
        model?.traverse((o) => { if (o instanceof THREE.Mesh) o.material = Array.isArray(o.material) ? o.material.map(lamp) : lamp(o.material); });
        return model;
    }

    /** A parked car with physics off, or null while its model is still loading. */
    create(id: VehicleId): Vehicle | null {
        const t = this.templates.get(id);
        if (!t) return null;
        const car = new Vehicle(this.physics, t.config, new THREE.Vector3(0, -1000, 0), this.surfaceAt, t.model?.clone(true));
        car.body.setEnabled(false);
        // No real headlight: changing the number of lights recompiles every shader (a stutter).
        const lights: THREE.Object3D[] = [];
        car.root.traverse((o) => { if (o instanceof THREE.SpotLight) lights.push(o); });
        for (const l of lights) l.removeFromParent();
        this.scene.add(car.root);
        return car;
    }

    burn(car: Vehicle): void {
        car.root.traverse((o) => { if (o instanceof THREE.Mesh && o.name !== 'body-shadow') o.material = wreckMaterial; });
    }

    remove(car: Vehicle): void {
        car.root.removeFromParent();
        this.physics.world.removeRigidBody(car.body);
    }

    rideHeight(id: VehicleId, car: Vehicle): number { return RivalCars.rideHeight(id, car); }

    /** Height of the chassis centre above the ground when parked. */
    static rideHeight(id: VehicleId, car: Vehicle): number {
        const w = car.physics.wheels[0];
        return vehicleConfig(vehicleDef(id)).suspension.restLength * 0.8 + w.radius - w.mountLocal.y;
    }
}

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
 * Builds rival cars. Each model is loaded once and cloned per rival: clones share geometry and
 * materials, so a removed rival must not dispose them.
 */
export class RivalCars {
    private templates = new Map<VehicleId, Template>();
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
        for (const id of new Set(RivalConfig.types.map((t) => t.vehicle))) {
            const def = vehicleDef(id);
            try {
                const { model, measured } = await loadVehicleModel(def);
                this.templates.set(id, { config: vehicleConfig(def, measured), model });
            } catch (err) {
                console.warn(`Rival model ${id} failed to load, using the stand-in car:`, err);
                this.templates.set(id, { config: vehicleConfig(def) });
            }
        }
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
        car.root.traverse((o) => { if (o instanceof THREE.Mesh) o.material = wreckMaterial; });
    }

    remove(car: Vehicle): void {
        car.root.removeFromParent();
        this.physics.world.removeRigidBody(car.body);
    }

    /** Height of the chassis centre above the ground when parked. */
    static rideHeight(id: VehicleId, car: Vehicle): number {
        const w = car.physics.wheels[0];
        return vehicleConfig(vehicleDef(id)).suspension.restLength * 0.8 + w.radius - w.mountLocal.y;
    }
}

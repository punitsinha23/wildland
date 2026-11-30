import RAPIER from '@dimforge/rapier3d-compat';

type Vec3 = { x: number; y: number; z: number };

export interface RayHit {
    distance: number;
    point: Vec3;
    normal: Vec3;
    collider: RAPIER.Collider;
}

/** Thin wrapper around the Rapier world: fixed 60 Hz step + raycast helper. */
export class PhysicsWorld {
    readonly world: RAPIER.World;
    private ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

    constructor(fixedDt: number) {
        this.world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
        this.world.timestep = fixedDt;
    }

    step(): void {
        this.world.step();
    }

    /** Cast a ray; `exclude` is usually the body doing the casting (the car). */
    castRay(origin: Vec3, dir: Vec3, maxDistance: number, exclude?: RAPIER.RigidBody): RayHit | null {
        this.ray.origin = { x: origin.x, y: origin.y, z: origin.z };
        this.ray.dir = { x: dir.x, y: dir.y, z: dir.z };
        const hit = this.world.castRayAndGetNormal(
            this.ray, maxDistance, true, undefined, undefined, undefined, exclude,
        );
        if (!hit) return null;
        const t = hit.timeOfImpact;
        return {
            distance: t,
            point: { x: origin.x + dir.x * t, y: origin.y + dir.y * t, z: origin.z + dir.z * t },
            normal: hit.normal,
            collider: hit.collider,
        };
    }
}

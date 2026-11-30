import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';

/**
 * A fixed body with a heightfield collider for one terrain chunk.
 * Rapier centres the heightfield on the body, so the body goes at the chunk's centre.
 * `heights` is column-major ((n+1)², ix * (n + 1) + iz).
 */
export function createHeightfieldBody(physics: PhysicsWorld, heights: Float32Array, segments: number,
    size: number, centerX: number, centerZ: number): RAPIER.RigidBody {
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(centerX, 0, centerZ));
    physics.world.createCollider(
        RAPIER.ColliderDesc.heightfield(segments, segments, heights, { x: size, y: 1, z: size }).setFriction(0.9),
        body,
    );
    return body;
}

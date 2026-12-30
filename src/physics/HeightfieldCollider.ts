import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { trunkRadius, VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';

/**
 * A fixed body with a heightfield collider for one terrain chunk.
 * Rapier centres the heightfield on the body, so the body goes at the chunk's centre.
 * `heights` is column-major ((n+1)², ix * (n + 1) + iz).
 */
export function createHeightfieldBody(physics: PhysicsWorld, heights: Float32Array, segments: number,
    size: number, centerX: number, centerZ: number): RAPIER.RigidBody {
    const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(centerX, 0, centerZ));
    physics.world.createCollider(
        // FIX_INTERNAL_EDGES: without it, anything sliding over the terrain can catch on the edges
        // between its triangles and get a sideways shove: the truck "hits something invisible"
        // and stops dead or rolls on open ground.
        RAPIER.ColliderDesc.heightfield(segments, segments, heights, { x: size, y: 1, z: size },
            RAPIER.HeightFieldFlags.FIX_INTERNAL_EDGES).setFriction(0.9),
        body,
    );
    return body;
}

/**
 * Solid obstacles for one chunk's vegetation, attached to the chunk's terrain body:
 * tree trunks (cylinders), big rocks (balls — the wheels ride over them) and logs (`logs`: the pieces of each log model,
 * see LogShapes; a plain box without them).
 * Small rocks and saplings are left out so the car isn't stopped by every pebble.
 *
 * `near` must say whether the chunk is drawn at full detail (Vegetation's detailRing).
 * The far LOD hides some things (logs, small rocks) to save triangles; those
 * must not be solid, or the car hits trees that are not on screen.
 * `from`, `to`: only this stretch of `vegetation` (whole things: multiples of VEG_STRIDE).
 */
export function addVegetationColliders(physics: PhysicsWorld, body: RAPIER.RigidBody, vegetation: Float32Array, size: number,
    treeDensity = 1, near = true, logs: Float32Array[][] = [], from = 0, to = vegetation.length): RAPIER.Collider[] {
    const added: RAPIER.Collider[] = [];
    const half = size / 2;
    for (let i = from; i < Math.min(to, vegetation.length); i += VEG_STRIDE) {
        const cat = vegetation[i];
        // Same filter as Vegetation.rebuild: a tree the density setting hides must not be solid.
        if (cat <= VegCategory.Bare && vegetation[i + 7] > treeDensity) continue;
        // Same filter as the far LOD in Vegetation.rebuild: invisible things are not solid.
        if (!near && cat === VegCategory.Log) continue; // dead (bare) trees are drawn far away too
        if (!near && cat === VegCategory.Rock && vegetation[i + 6] < 1.2) continue;
        const x = vegetation[i + 2] - half, y = vegetation[i + 3], z = vegetation[i + 4] - half;
        const rot = vegetation[i + 5], sz = vegetation[i + 6];
        let desc: RAPIER.ColliderDesc | null = null;
        if (cat === VegCategory.Broadleaf || cat === VegCategory.Conifer || cat === VegCategory.Bare) {
            const radius = trunkRadius(sz);
            const halfHeight = Math.min(4, sz * 0.35);
            desc = RAPIER.ColliderDesc.cylinder(halfHeight, radius).setTranslation(x, y + halfHeight, z);
        } else if (cat === VegCategory.Rock && sz > 0.9) {
            desc = RAPIER.ColliderDesc.ball(sz * 0.38).setTranslation(x, y + sz * 0.12, z);
        } else if (cat === VegCategory.Log) {
            const q = { x: 0, y: Math.sin(rot / 2), z: 0, w: Math.cos(rot / 2) };
            // The same model Vegetation picks for it.
            const pieces = logs[Math.min(logs.length - 1, Math.floor(vegetation[i + 1] * logs.length))];
            if (pieces) {
                for (const p of pieces) {
                    const piece = RAPIER.ColliderDesc.convexHull(p.map((v) => v * sz));
                    if (piece) added.push(physics.world.createCollider(piece.setTranslation(x, y, z).setRotation(q).setFriction(0.8), body));
                }
                continue;
            }
            desc = RAPIER.ColliderDesc.cuboid(sz * 0.5, 0.22, 0.25).setTranslation(x, y + 0.22, z).setRotation(q);
        }
        if (desc) added.push(physics.world.createCollider(desc.setFriction(0.8), body));
    }
    return added;
}

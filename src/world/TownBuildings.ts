import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import { townPlots, type Plot } from '@/world/TownLayout';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { BuildingPack } from '@/world/BuildingAssets';
import type { Obstacle } from '@/world/Houses';

/**
 * The town's buildings: every plot of the town layout (TownLayout.ts) gets a model from the
 * building pack, facing its street, standing on the flat pad (TerrainGenerator.town). Seeded, so
 * every player sees the same town.
 *
 * Drawn as one merged mesh per material (a handful of draw calls for ~70 buildings) and one fixed
 * physics body holding every collider box, both placed at the town centre. Positions are WORLD;
 * shift() follows the floating origin.
 */
export class TownBuildings {
    readonly plots: Plot[];
    /** Building footprints (RENDER space) for zombie steering, refreshed by shift(). */
    readonly obstacles: Obstacle[] = [];
    private group = new THREE.Group();
    private body: RAPIER.RigidBody;
    private origin: FloatingOrigin;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private geometries: THREE.BufferGeometry[] = [];
    private sizes = new Map<string, THREE.Vector3>();

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack) {
        this.origin = origin;
        this.physics = physics;
        this.gen = gen;
        const town = gen.town;
        const models = [...pack.models.values()].map((m) => ({ name: m.name, sizeX: m.size.x, sizeZ: m.size.z }));
        for (const m of pack.models.values()) this.sizes.set(m.name, m.size);
        this.plots = townPlots(TownConfig.core, models, (frontage, slot) => hash01(frontage, slot, gen.seedHash));

        // Everything is laid out relative to the town centre, turned with the town (yaw).
        const byMaterial = new Map<number, THREE.BufferGeometry[]>();
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        for (const plot of this.plots) {
            const model = pack.models.get(plot.model)!;
            const { x, z } = gen.fromTown(plot.u, plot.v);
            const yaw = town.yaw + plot.yaw;
            // The pad is level, but stand on its lowest point under the footprint all the same.
            const y = this.lowestGround(x, z, plot) - 0.05;
            q.setFromAxisAngle(up, yaw);
            m.compose(new THREE.Vector3(x - town.x, y, z - town.z), q, new THREE.Vector3(1, 1, 1));
            for (const part of model.parts) {
                const g = part.geometry.clone().applyMatrix4(m);
                const list = byMaterial.get(part.texture) ?? [];
                list.push(g);
                byMaterial.set(part.texture, list);
            }
            for (const c of model.colliders) {
                const centre = new THREE.Vector3((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2).applyMatrix4(m);
                physics.world.createCollider(RAPIER.ColliderDesc.cuboid((c.max.x - c.min.x) / 2, (c.max.y - c.min.y) / 2, (c.max.z - c.min.z) / 2)
                    .setTranslation(centre.x, centre.y, centre.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(0.4), body);
            }
        }
        this.body = body;
        for (const [texture, list] of byMaterial) {
            const merged = mergeGeometries(list, false);
            list.forEach((g) => g.dispose());
            if (!merged) continue;
            this.geometries.push(merged);
            const mesh = new THREE.Mesh(merged, pack.materials[texture]);
            mesh.castShadow = mesh.receiveShadow = true;
            this.group.add(mesh);
        }
        this.group.name = 'town';
        scene.add(this.group);
        this.shift();
        console.info(`[town] ${this.plots.length} buildings`);
    }

    /** Lowest ground under a plot's corners and centre (WORLD). */
    private lowestGround(x: number, z: number, plot: Plot): number {
        let min = this.gen.height(x, z);
        for (const [du, dv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const p = this.gen.fromTown(plot.u + (du * plot.du) / 2, plot.v + (dv * plot.dv) / 2);
            min = Math.min(min, this.gen.height(p.x, p.z));
        }
        return min;
    }

    /** Floating-origin shift (and first placement): render positions from the WORLD ones. */
    shift(): void {
        const t = this.gen.town;
        const x = this.origin.toRenderX(t.x), z = this.origin.toRenderZ(t.z);
        this.group.position.set(x, 0, z);
        this.body.setTranslation({ x, y: 0, z }, false);
        this.obstacles.length = 0;
        for (const p of this.plots) {
            // In the model's own frame (x, z), turned by its yaw.
            const w = this.gen.fromTown(p.u, p.v), yaw = t.yaw + p.yaw, size = this.sizes.get(p.model)!;
            this.obstacles.push({ x: this.origin.toRenderX(w.x), z: this.origin.toRenderZ(w.z), cos: Math.cos(yaw), sin: Math.sin(yaw), hx: size.x / 2, hz: size.z / 2 });
        }
    }

    /** New world: take everything out (the materials stay with the pack). */
    dispose(): void {
        this.group.removeFromParent();
        this.geometries.forEach((g) => g.dispose());
        this.physics.world.removeRigidBody(this.body);
    }
}

/** Deterministic 0..1 from integers. */
function hash01(a: number, b: number, seed: number): number {
    let h = seed ^ Math.imul(a + 0x51ed, 0x27d4eb2d) ^ Math.imul(b + 0x7f4a, 0x165667b1) ^ 0x2c1b3c6d;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

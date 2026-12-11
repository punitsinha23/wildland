import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { BuildingModel, BuildingPack } from '@/world/BuildingAssets';

/** Metres from the trail's centre line to the near edge of the first row. */
const STREET_CLEAR = 9;
/** Metres between the small-town row and the suburb row behind it. */
const ROW_GAP = 14;
/** Metres between neighbours along the street. */
const SPACING = 6;
/** Keep buildings this far (m) inside the edge of the pad's flat core. */
const CORE_MARGIN = 5;

interface Placed { model: BuildingModel; x: number; y: number; z: number; yaw: number; group: THREE.Group; body: RAPIER.RigidBody }

/**
 * Testing only (`?showroom` in the address): every building in the pack laid out as a small town
 * on the town pad (TerrainGenerator.town: flat, no trees), where you spawn. The street is the
 * dirt trail through the pad: small-town buildings line both sides of it, suburb lots stand in
 * rows behind them. Spots on the trail or in water are skipped, so the street stays drivable.
 * Positions are WORLD; shift() follows the origin.
 */
export class Showroom {
    private placed: Placed[] = [];
    private origin: FloatingOrigin;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    /** Which way the street runs at the spawn point (yaw, 0 = +Z): turn the truck to face down it. */
    readonly streetYaw: number;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack) {
        this.origin = origin;
        this.physics = physics;
        this.gen = gen;
        const town = gen.town;
        const yaw = this.streetYaw = streetDirection(gen, town.x, town.z);
        // Along the street (model +Z) and across it (model +X).
        const ax = Math.sin(yaw), az = Math.cos(yaw), cx = az, cz = -ax;
        const all = [...pack.models.values()];
        // Rows outwards from the street: the small-town buildings, then the suburb lots in as
        // many rows as the flat core holds. A row is as deep as its deepest building.
        const queue = [...all.filter((m) => m.set === 'rural'), ...all.filter((m) => m.set === 'suburb')];
        let near = STREET_CLEAR;
        while (queue.length && near < TownConfig.core) {
            const set = queue[0].set;
            const depth = Math.max(...queue.filter((m) => m.set === set).map((m) => m.size.x));
            // How far along the street this row can go and still be on the flat core.
            const reach = Math.sqrt(Math.max(0, (TownConfig.core - CORE_MARGIN) ** 2 - (near + depth) ** 2));
            const cursor = [-reach, -reach]; // left, right
            const full = [false, false];
            let side = 0;
            for (let i = 0; i < queue.length && !(full[0] && full[1]);) {
                const model = queue[i];
                if (model.set !== set) break; // the suburb starts a row of its own
                if (full[side]) side = 1 - side;
                const sign = side ? 1 : -1;
                const across = sign * (near + model.size.x / 2);
                const along = cursor[side] + model.size.z / 2;
                if (along + model.size.z / 2 > reach) { full[side] = true; continue; }
                cursor[side] += model.size.z + SPACING;
                const x = town.x + ax * along + cx * across, z = town.z + az * along + cz * across;
                const turn = yaw + (side ? Math.PI : 0); // the right-hand row faces the street too
                if (!this.free(x, z, model, turn)) continue; // the trail bends through here: try further along
                this.place(scene, pack, model, x, z, turn);
                queue.splice(i, 1);
                side = 1 - side;
            }
            near += depth + ROW_GAP;
        }
        this.shift();
        console.info(`[showroom] ${this.placed.length}/${all.length} buildings on the town pad` +
            (queue.length ? ` (no room for ${queue.map((m) => m.name).join(', ')})` : ''));
    }

    /** Corners and centre of a footprint (WORLD). */
    private footprint(x: number, z: number, model: BuildingModel, yaw: number): [number, number][] {
        const hx = model.size.x / 2, hz = model.size.z / 2, c = Math.cos(yaw), s = Math.sin(yaw);
        const out: [number, number][] = [[x, z]];
        for (const [u, v] of [[-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz], [0, -hz], [0, hz], [-hx, 0], [hx, 0]]) {
            out.push([x + u * c + v * s, z - u * s + v * c]);
        }
        return out;
    }

    /** On the flat core of the pad, not on the trail (keep the street open) and not in a lake. */
    private free(x: number, z: number, model: BuildingModel, yaw: number): boolean {
        const t = this.gen.town;
        return this.footprint(x, z, model, yaw).every(([px, pz]) =>
            Math.hypot(px - t.x, pz - t.z) < TownConfig.core - CORE_MARGIN &&
            this.gen.sample(px, pz).trail < 0.4 && !this.gen.isUnderwater(px, pz));
    }

    private place(scene: THREE.Scene, pack: BuildingPack, model: BuildingModel, x: number, z: number, yaw: number): void {
        // Stand on the lowest corner, so nothing floats (on a slope the high side sinks in).
        const y = Math.min(...this.footprint(x, z, model, yaw).map(([px, pz]) => this.gen.height(px, pz)));
        const group = new THREE.Group();
        group.rotation.y = yaw;
        for (const part of model.parts) {
            const mesh = new THREE.Mesh(part.geometry, pack.materials[part.texture]);
            mesh.castShadow = mesh.receiveShadow = true;
            group.add(mesh);
        }
        scene.add(group);
        this.placed.push({ model, x, y, z, yaw, group, body: this.createBody(model, yaw) });
    }

    /** Fixed boxes from the model's colliders (moved into place by shift()). */
    private createBody(model: BuildingModel, yaw: number): RAPIER.RigidBody {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
        for (const c of model.colliders) {
            this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(
                (c.max.x - c.min.x) / 2, (c.max.y - c.min.y) / 2, (c.max.z - c.min.z) / 2)
                .setTranslation((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2)
                .setFriction(0.4), body);
        }
        return body;
    }

    /** Floating-origin shift (and first placement): render positions from the WORLD ones. */
    shift(): void {
        for (const p of this.placed) {
            const x = this.origin.toRenderX(p.x), z = this.origin.toRenderZ(p.z);
            p.group.position.set(x, p.y, z);
            p.body.setTranslation({ x, y: p.y, z }, false);
        }
    }

    /** New world: take everything out (the shared geometry and materials stay with the pack). */
    dispose(): void {
        for (const p of this.placed) {
            p.group.removeFromParent();
            this.physics.world.removeRigidBody(p.body);
        }
        this.placed = [];
    }
}

/** The way the trail at (x, z) runs (yaw, 0 = +Z): the straight line through it that stays on the trail longest. */
function streetDirection(gen: TerrainGenerator, x: number, z: number): number {
    let best = 0, bestScore = -1;
    for (let k = 0; k < 36; k++) {
        const yaw = (k / 36) * Math.PI; // a line, so half a turn covers every direction
        const dx = Math.sin(yaw), dz = Math.cos(yaw);
        let score = 0;
        for (let d = -60; d <= 60; d += 4) score += gen.sample(x + dx * d, z + dz * d).trail;
        if (score > bestScore) { bestScore = score; best = yaw; }
    }
    return best;
}

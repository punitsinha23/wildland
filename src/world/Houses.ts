import * as THREE from 'three';
import { showInstances, warming } from '@/render/Instances';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { BuildingModel, BuildingPack } from '@/world/BuildingAssets';
import { HOUSE_TYPES, HouseConfig, housesInCell, type HouseSpot, type HouseType } from '@/world/HousePlacement';

const MAX_PER_TYPE = 48;
/** Houses within this distance (m) of the truck get colliders. */
const COLLIDER_RANGE = 200;
/** Re-check which houses to show once the truck has moved this far (m). */
const REFRESH_STEP = 60;

/** A house footprint in RENDER space, for keeping zombies out of walls. */
export interface Obstacle { x: number; z: number; cos: number; sin: number; hx: number; hz: number; /** Long and thin (along its z): zombies feel their way to its nearer end. */ fence?: boolean }

interface Placed { spot: HouseSpot; body?: RAPIER.RigidBody }

/**
 * The houses near the truck: one instanced mesh per house type and texture (five draw calls in all),
 * solid box colliders for the ones close by, and their footprints for the zombies.
 * Placement is seeded (HousePlacement.ts); this only shows and collides what's in range.
 */
export class Houses {
    private meshes = new Map<HouseType, THREE.InstancedMesh[]>();
    private placed = new Map<string, Placed>();
    private models: BuildingPack['models'];
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private lastX = NaN;
    private lastZ = NaN;
    private range = 800;
    /** Footprints of the houses near the truck (RENDER space), updated on refresh. */
    readonly obstacles: Obstacle[] = [];
    private warm = true;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack) {
        this.models = pack.models;
        this.physics = physics;
        this.gen = gen;
        this.origin = origin;
        for (const t of HOUSE_TYPES) {
            this.meshes.set(t, this.model(t).parts.map((part) => {
                const m = new THREE.InstancedMesh(part.geometry, pack.materials[part.texture], MAX_PER_TYPE);
                m.castShadow = true;
                m.receiveShadow = true;
                m.frustumCulled = false; // spread over a kilometre; only ever a handful
                m.count = 0;
                scene.add(m);
                return m;
            }));
        }
    }

    private model(t: HouseType): BuildingModel { return this.models.get(t)!; }

    get count(): number { return this.placed.size; }

    /** How far away houses are drawn (m): the terrain view distance. */
    setRange(metres: number): void {
        this.range = metres;
        this.lastX = NaN;
    }

    /** Per frame with the truck's WORLD position (cheap unless it moved REFRESH_STEP m). */
    update(worldX: number, worldZ: number): void {
        if (this.warm !== warming.on) { // off the loading screen: kinds of house there are none of aren't drawn
            this.warm = warming.on;
            for (const list of this.meshes.values()) for (const m of list) showInstances(m, m.count);
        }
        if (Math.hypot(worldX - this.lastX, worldZ - this.lastZ) < REFRESH_STEP) return;
        this.lastX = worldX;
        this.lastZ = worldZ;
        const size = HouseConfig.cellSize, R = this.range;
        const want = new Map<string, HouseSpot>();
        for (let cz = Math.floor((worldZ - R) / size); cz <= Math.floor((worldZ + R) / size); cz++) {
            for (let cx = Math.floor((worldX - R) / size); cx <= Math.floor((worldX + R) / size); cx++) {
                for (const h of housesInCell(this.gen, cx, cz)) if (Math.hypot(h.x - worldX, h.z - worldZ) < R) want.set(h.id, h);
            }
        }
        // Drop houses out of range, add new ones; colliders only near the truck.
        for (const [id, p] of this.placed) {
            if (!want.has(id)) { if (p.body) this.physics.world.removeRigidBody(p.body); this.placed.delete(id); }
        }
        for (const [id, spot] of want) if (!this.placed.has(id)) this.placed.set(id, { spot });
        for (const p of this.placed.values()) {
            const near = Math.hypot(p.spot.x - worldX, p.spot.z - worldZ) < COLLIDER_RANGE;
            if (near && !p.body) p.body = this.createBody(p.spot);
            if (!near && p.body) { this.physics.world.removeRigidBody(p.body); p.body = undefined; }
        }
        this.rebuild();
    }

    /** Floating-origin shift: everything is re-derived from WORLD positions. */
    shift(): void {
        for (const p of this.placed.values()) {
            if (!p.body) continue;
            const t = this.renderCentre(p.spot);
            p.body.setTranslation({ x: t.x, y: p.spot.y, z: t.z }, false);
        }
        this.rebuild();
    }

    /** Instance matrices and obstacle footprints from the placed houses. */
    private rebuild(): void {
        const counts = new Map<HouseType, number>();
        this.obstacles.length = 0;
        for (const { spot } of this.placed.values()) {
            const i = counts.get(spot.type) ?? 0;
            if (i >= MAX_PER_TYPE) continue;
            const x = this.origin.toRenderX(spot.x), z = this.origin.toRenderZ(spot.z);
            _q.setFromAxisAngle(UP, spot.yaw);
            _m.compose(_p.set(x, spot.y, z), _q, ONE);
            for (const m of this.meshes.get(spot.type)!) m.setMatrixAt(i, _m);
            counts.set(spot.type, i + 1);
            // Footprint from the collision box, in render space.
            const c = this.model(spot.type).colliders[0];
            const cx = (c.min.x + c.max.x) / 2, cz = (c.min.z + c.max.z) / 2;
            const cos = Math.cos(spot.yaw), sin = Math.sin(spot.yaw);
            this.obstacles.push({
                x: x + cx * cos + cz * sin, z: z - cx * sin + cz * cos, cos, sin,
                hx: (c.max.x - c.min.x) / 2, hz: (c.max.z - c.min.z) / 2,
            });
        }
        for (const [t, list] of this.meshes) for (const m of list) {
            showInstances(m, counts.get(t) ?? 0);
        }
    }

    private renderCentre(spot: HouseSpot): { x: number; z: number } {
        return { x: this.origin.toRenderX(spot.x), z: this.origin.toRenderZ(spot.z) };
    }

    /** A fixed box collider from the house's bounds, turned to face the road. */
    private createBody(spot: HouseSpot): RAPIER.RigidBody {
        const t = this.renderCentre(spot);
        const q = _q.setFromAxisAngle(UP, spot.yaw);
        const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
            .setTranslation(t.x, spot.y, t.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
        const c = this.model(spot.type).colliders[0];
        this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid(
            (c.max.x - c.min.x) / 2, (c.max.y - c.min.y) / 2, (c.max.z - c.min.z) / 2)
            .setTranslation((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2)
            .setFriction(0.4), body);
        return body;
    }

    /** New world / back to the menu: nothing is kept (positions are re-derived next update). */
    clear(): void {
        for (const p of this.placed.values()) if (p.body) this.physics.world.removeRigidBody(p.body);
        this.placed.clear();
        this.lastX = NaN;
        this.rebuild();
    }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _m = new THREE.Matrix4();

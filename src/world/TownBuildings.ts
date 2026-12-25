import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import { townPlots, type Plot } from '@/world/TownLayout';
import { ColonyConfig, colonyPlots, hash01 as colonyHash, type ColonySite } from '@/world/ColonyPlacement';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { BuildingPack } from '@/world/BuildingAssets';
import type { Obstacle } from '@/world/Houses';
import { wallLamp, type Lamps, type LampSpot } from '@/world/Lamps';
import { clearSpots, colonyTowerSpots, type Watchtowers } from '@/world/Watchtowers';

/** A settlement's own frame (WORLD): centre, and `u` along (ax, az), `v` across, (az, −ax). */
interface Frame { x: number; z: number; yaw: number; ax: number; az: number }

const fromFrame = (f: Frame, u: number, v: number) => ({ x: f.x + u * f.ax + v * f.az, z: f.z + u * f.az - v * f.ax });

/**
 * The buildings on a set of plots (a town or a colony): every plot gets its model from the
 * building pack, facing its street, standing on the flat pad.
 *
 * Drawn as one merged mesh per material (a handful of draw calls) and one fixed physics body
 * holding every collider box, both placed at the settlement's centre. Positions are WORLD;
 * shift() follows the floating origin.
 */
class PlotBuildings {
    /** Building footprints (RENDER space) for zombie steering, refreshed by shift(). */
    readonly obstacles: Obstacle[] = [];
    /** Lamps over some of the front doors (WORLD). */
    readonly lamps: LampSpot[] = [];
    private group = new THREE.Group();
    private body: RAPIER.RigidBody;
    private geometries: THREE.BufferGeometry[] = [];
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private frame: Frame;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack, plots: Plot[], frame: Frame, name: string) {
        this.physics = physics;
        this.gen = gen;
        this.origin = origin;
        this.frame = frame;
        const byMaterial = new Map<number, THREE.BufferGeometry[]>();
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
        for (const plot of plots) {
            const model = pack.models.get(plot.model)!;
            const { x, z } = fromFrame(frame, plot.u, plot.v);
            const yaw = frame.yaw + plot.yaw;
            // The pad is level, but stand on its lowest point under the footprint all the same.
            const y = this.lowestGround(x, z, plot) - 0.05;
            q.setFromAxisAngle(up, yaw);
            m.compose(new THREE.Vector3(x - frame.x, y, z - frame.z), q, new THREE.Vector3(1, 1, 1));
            const lamp = wallLamp(model, m, frame, yaw, x, z);
            if (lamp) this.lamps.push(lamp);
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
        this.group.name = name;
        scene.add(this.group);
        this.footprints = plots.map((p) => {
            const w = fromFrame(frame, p.u, p.v), size = pack.models.get(p.model)!.size;
            return { x: w.x, z: w.z, yaw: frame.yaw + p.yaw, hx: size.x / 2, hz: size.z / 2 };
        });
        this.shift();
    }

    /** Footprints in WORLD space (centre, yaw, half-sizes in the model's own frame). */
    private footprints: { x: number; z: number; yaw: number; hx: number; hz: number }[];

    /** Lowest ground under a plot's corners and centre (WORLD). */
    private lowestGround(x: number, z: number, plot: Plot): number {
        let min = this.gen.height(x, z);
        for (const [du, dv] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            const p = fromFrame(this.frame, plot.u + (du * plot.du) / 2, plot.v + (dv * plot.dv) / 2);
            min = Math.min(min, this.gen.height(p.x, p.z));
        }
        return min;
    }

    /** Floating-origin shift (and first placement): render positions from the WORLD ones. */
    shift(): void {
        const x = this.origin.toRenderX(this.frame.x), z = this.origin.toRenderZ(this.frame.z);
        this.group.position.set(x, 0, z);
        this.body.setTranslation({ x, y: 0, z }, false);
        this.obstacles.length = 0;
        for (const f of this.footprints) {
            this.obstacles.push({ x: this.origin.toRenderX(f.x), z: this.origin.toRenderZ(f.z), cos: Math.cos(f.yaw), sin: Math.sin(f.yaw), hx: f.hx, hz: f.hz });
        }
    }

    /** Take everything out (the materials stay with the pack). */
    dispose(): void {
        this.group.removeFromParent();
        this.geometries.forEach((g) => g.dispose());
        this.physics.world.removeRigidBody(this.body);
    }
}

/**
 * The start town's buildings: every plot of the town layout (TownLayout.ts), on the town pad
 * (TerrainGenerator.town). Seeded, so every player sees the same town.
 */
export class TownBuildings {
    readonly plots: Plot[];
    private inner: PlotBuildings;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack) {
        const models = [...pack.models.values()].map((m) => ({ name: m.name, sizeX: m.size.x, sizeZ: m.size.z }));
        this.plots = townPlots(TownConfig.core, models, (frontage, slot) => hash01(frontage, slot, gen.seedHash));
        this.inner = new PlotBuildings(scene, physics, gen, origin, pack, this.plots, gen.town, 'town');
        console.info(`[town] ${this.plots.length} buildings`);
    }

    get lamps(): LampSpot[] { return this.inner.lamps; }
    /** Building footprints (RENDER space) for zombie steering. */
    get obstacles(): Obstacle[] { return this.inner.obstacles; }
    shift(): void { this.inner.shift(); }
    dispose(): void { this.inner.dispose(); }
}

/**
 * The colonies' houses (ColonyPlacement.ts), built as you come near and taken down behind you.
 * At most one colony is built per update (it takes a few milliseconds).
 */
export class ColonyBuildings {
    /** Footprints (RENDER space) of every colony that stands right now. */
    readonly obstacles: Obstacle[] = [];
    private built = new Map<string, PlotBuildings>();
    private models: { name: string; sizeX: number; sizeZ: number }[];
    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private pack: BuildingPack;
    /** Each colony's two watchtowers come and go with its houses. */
    private towers?: Watchtowers;
    private lamps?: Lamps;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, pack: BuildingPack, towers?: Watchtowers, lamps?: Lamps) {
        this.lamps = lamps;
        this.towers = towers;
        this.scene = scene;
        this.physics = physics;
        this.gen = gen;
        this.origin = origin;
        this.pack = pack;
        this.models = [...pack.models.values()].map((m) => ({ name: m.name, sizeX: m.size.x, sizeZ: m.size.z }));
    }

    /** The houses of one colony (seeded by its cell, so neighbouring colonies differ). */
    static plots(site: ColonySite, models: { name: string; sizeX: number; sizeZ: number }[], seed: number): Plot[] {
        const [cx, cz] = site.id.split(':').slice(1).map(Number);
        return colonyPlots(models, (side, slot) => colonyHash(cx * 7 + side, cz * 13 + slot, 7000, seed));
    }

    /** Per frame with the player's WORLD position. */
    update(wx: number, wz: number): void {
        const { show, hide } = ColonyConfig.buildings;
        let changed = false;
        for (const [id, b] of this.built) {
            const [cx, cz] = id.split(':').slice(1).map(Number);
            const site = this.gen.colonyInCell(cx, cz)!;
            if (Math.hypot(site.x - wx, site.z - wz) > hide) { b.dispose(); this.built.delete(id); this.towers?.remove(id); this.lamps?.set(id, []); changed = true; }
        }
        let next: ColonySite | null = null, nextD = show;
        for (const site of this.gen.coloniesNear(wx, wz, show)) {
            const d = Math.hypot(site.x - wx, site.z - wz);
            if (d < nextD && !this.built.has(site.id)) { next = site; nextD = d; }
        }
        if (next) {
            const plots = ColonyBuildings.plots(next, this.models, this.gen.seedHash);
            this.built.set(next.id, new PlotBuildings(this.scene, this.physics, this.gen, this.origin, this.pack, plots, next, next.id));
            this.lamps?.set(next.id, this.built.get(next.id)!.lamps);
            this.towers?.place(next.id, next, clearSpots(colonyTowerSpots(), plots));
            changed = true;
        }
        if (changed) this.collect();
    }

    shift(): void {
        for (const b of this.built.values()) b.shift();
        this.collect();
    }

    dispose(): void {
        for (const [id, b] of this.built) { b.dispose(); this.towers?.remove(id); this.lamps?.set(id, []); }
        this.built.clear();
        this.obstacles.length = 0;
    }

    private collect(): void {
        this.obstacles.length = 0;
        for (const b of this.built.values()) for (const o of b.obstacles) this.obstacles.push(o);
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

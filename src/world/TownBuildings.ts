import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import { HOUSE_MODELS, type Plot } from '@/world/TownLayout';
import { colonyPlan, townPlan, yardOf } from '@/world/SettlementPlan';
import { paint, Yards } from '@/world/Yards';
import { ColonyConfig, hash01, type ColonySite } from '@/world/ColonyPlacement';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { BuildingPack } from '@/world/BuildingAssets';
import type { Obstacle } from '@/world/Houses';
import { wallLamp, type Lamps, type LampSpot } from '@/world/Lamps';
import { clearSpots, colonyTowerSpots, type Watchtowers } from '@/world/Watchtowers';

/** A settlement's own frame (WORLD): centre, and `u` along (ax, az), `v` across, (az, −ax). */
interface Frame { x: number; z: number; yaw: number; ax: number; az: number }

const fromFrame = (f: Frame, u: number, v: number) => ({ x: f.x + u * f.ax + v * f.az, z: f.z + u * f.az - v * f.ax });

/** House paint, multiplied over the dark grey boards: white, cream, pale blue, sage, ochre, barn red, bare grey. */
const PAINT = [[2.5, 2.45, 2.35], [2.6, 2.3, 1.75], [1.5, 1.85, 2.2], [1.6, 1.9, 1.45], [2.5, 1.9, 1.1], [2.1, 0.95, 0.75], [1.4, 1.4, 1.4]].map(([r, g, b]) => new THREE.Color(r, g, b));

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
    /** Yard fences (RENDER space), for the zombies only: not on the map. */
    readonly fences: Obstacle[] = [];
    private fenceRuns: Yards['fences'];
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
        const yards = new Yards(), place = name === 'town' ? 'town' as const : 'colony' as const;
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
                if (HOUSE_MODELS.includes(plot.model)) { // walls only, not the roof
                    const normal = g.attributes.normal, strength = plot.model === 'house_old1' ? 0.65 : 1, // (its boards are paler)
                         color = PAINT[Math.floor(hash01(Math.round(plot.u * 10), Math.round(plot.v * 10), 7400, gen.seedHash) * PAINT.length)].clone().multiplyScalar(strength);
                    paint(g, color, (i) => Math.abs(normal.getY(i)) < 0.4);
                }
                const list = byMaterial.get(part.texture) ?? [];
                list.push(g);
                byMaterial.set(part.texture, list);
            }
            const yard = yardOf(plot, place, gen.seedHash);
            if (yard) yards.add(plot, yard, (u, v) => { const p = fromFrame(frame, u, v); return { x: p.x - frame.x, z: p.z - frame.z }; }, y + 0.05, frame.yaw, physics.world, body);
            for (const c of model.colliders) {
                const centre = new THREE.Vector3((c.min.x + c.max.x) / 2, (c.min.y + c.max.y) / 2, (c.min.z + c.max.z) / 2).applyMatrix4(m);
                physics.world.createCollider(RAPIER.ColliderDesc.cuboid((c.max.x - c.min.x) / 2, (c.max.y - c.min.y) / 2, (c.max.z - c.min.z) / 2)
                    .setTranslation(centre.x, centre.y, centre.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }).setFriction(0.4), body);
            }
        }
        this.body = body;
        this.fenceRuns = yards.fences;
        for (const [texture, list] of byMaterial) {
            const merged = mergeGeometries(list, false);
            list.forEach((g) => g.dispose());
            if (!merged) continue;
            this.geometries.push(merged);
            const mesh = new THREE.Mesh(merged, pack.materials[texture]);
            mesh.castShadow = mesh.receiveShadow = true;
            this.group.add(mesh);
        }
        for (const mesh of yards.meshes()) { this.geometries.push(mesh.geometry); this.group.add(mesh); }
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
        this.fences.length = 0;
        const cos = Math.cos(this.frame.yaw), sin = Math.sin(this.frame.yaw);
        for (const f of this.fenceRuns) {
            const p = fromFrame(this.frame, f.u, f.v);
            this.fences.push({ x: this.origin.toRenderX(p.x), z: this.origin.toRenderZ(p.z), cos, sin, hx: 0.08, hz: f.half, fence: true });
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
        this.plots = townPlan(gen.seedHash);
        this.inner = new PlotBuildings(scene, physics, gen, origin, pack, this.plots, gen.town, 'town');
        console.info(`[town] ${this.plots.length} buildings`);
    }

    get lamps(): LampSpot[] { return this.inner.lamps; }
    /** Building footprints (RENDER space) for zombie steering. */
    get obstacles(): Obstacle[] { return this.inner.obstacles; }
    get fences(): Obstacle[] { return this.inner.fences; }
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
    readonly fences: Obstacle[] = [];
    private built = new Map<string, PlotBuildings>();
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
            const plots = colonyPlan(next, this.gen.seedHash);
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
        this.obstacles.length = this.fences.length = 0;
    }

    private collect(): void {
        this.obstacles.length = this.fences.length = 0;
        for (const b of this.built.values()) { this.obstacles.push(...b.obstacles); this.fences.push(...b.fences); }
    }
}

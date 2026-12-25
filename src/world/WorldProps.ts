import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { Group } from 'three';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { Obstacle } from '@/world/Houses';
import { poleLamp, streetLamp, type LampSpot } from '@/world/Lamps';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { fenceClear, RoadPropsConfig, roadPropsInCell, townProps, type PropModel, type PropSpot } from '@/world/RoadProps';
import { newTerrainSample, type TerrainGenerator } from '@/world/TerrainGenerator';

/** Street lights along the town's avenue, between its power poles (town frame): [u, side], clear of the cross streets, on the shoulder at ±`KERB` m. */
const STREET_LIGHTS = [[-68, -1], [-44, 1], [-22, -1], [22, 1], [44, -1], [68, 1]] as const, KERB = 11;
const CELL = 96;
const LOAD_RADIUS = 520;
/** Solid shapes per model: a box from the model's own bounds (shrunk a little: mirrors, bumpers), or a thin post. */
const SOLID: Record<string, { shrink: number } | { post: number }> = {
    wrecked_car: { shrink: 0.9 },
    old_car_wreck: { shrink: 0.9 },
    roadblock: { shrink: 0.95 },
    concrete_roadblock: { shrink: 1 },
    wooden_fence_building_farm: { shrink: 1 },
    electric_pole: { post: 0.18 },
};
/** On-screen size: the long side (m), or the height for poles and concrete blocks. */
const SIZE: Record<PropModel, { length: number } | { height: number }> = {
    wrecked_car: { length: 4.5 },
    old_car_wreck: { length: 4.6 },
    roadblock: { length: 2 },
    concrete_roadblock: { height: 1.15 },
    wooden_fence_building_farm: { length: 7.2 },
    electric_pole: { height: 8 },
};
/** Forget placed cells beyond this many (they're worked out again when needed). */
const MAX_CELLS = 2500;

/** A model ready to place: one mesh per material, scaled, standing on y = 0 around its centre, long side along Z. */
interface Prop { parts: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }[]; size: THREE.Vector3 }

/**
 * The wrecks, barricades, fences and power lines of RoadProps.ts (seeded), plus the town's own fences
 * and poles. Geometry is streamed in a 1 km bubble.
 * Everything but the wires is solid: fixed Rapier colliders (truck, rivals, the walker) and
 * footprints in `obstacles` so zombies walk round them.
 */
export class WorldProps {
    private group = new THREE.Group();
    private physics: PhysicsWorld;
    /** One fixed body holding every prop collider, in RENDER space; rebuilt with the props. */
    private body?: RAPIER.RigidBody;
    /** Footprints of the props in range (RENDER space), for the zombies. */
    readonly obstacles: Obstacle[] = [];
    private cableMaterial = new THREE.MeshStandardMaterial({ color: 0x181817, roughness: 0.85 });
    private centreX = NaN;
    private centreZ = NaN;
    /** Wire tops (RENDER), their WORLD spot and the row they belong to: wires never join two rows. */
    private polePoints: { top: THREE.Vector3; wx: number; wz: number; row: string }[] = [];
    /** Lamps on the poles in range (WORLD): all of the town's, one in three of the highway's. */
    lamps: LampSpot[] = [];
    private crossSample = newTerrainSample();
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private props = new Map<PropModel, Prop>();
    /** Road props per cell, worked out once. */
    private cells = new Map<string, PropSpot[]>();
    private townSpots?: PropSpot[];
    /** Where the barrier blocks stand: there can be hundreds, so each kind is drawn as instances. */
    private rows = new Map<PropModel, THREE.Matrix4[]>();

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, models: Record<string, Group>) {
        this.physics = physics; this.gen = gen; this.origin = origin;
        for (const name of Object.keys(models) as PropModel[]) this.props.set(name, prepare(models[name], SIZE[name]));
        this.group.name = 'world-props';
        scene.add(this.group);
    }

    update(renderX: number, renderZ: number): void {
        const wx = this.origin.toWorldX(renderX), wz = this.origin.toWorldZ(renderZ);
        const gx = Math.floor(wx / CELL), gz = Math.floor(wz / CELL);
        if (gx === this.centreX && gz === this.centreZ) return;
        this.centreX = gx; this.centreZ = gz;
        this.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); else if (o instanceof THREE.Mesh && o.name === 'world-prop-cable') o.geometry.dispose(); });
        this.group.clear(); this.group.position.set(0, 0, 0); this.polePoints = []; this.lamps = [];
        if (this.body) this.physics.world.removeRigidBody(this.body);
        this.body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        this.obstacles.length = 0;
        this.addRoadProps(wx, wz);
        this.addTownLandmarks(wx, wz);
        this.addCables();
        this.addRows();
    }

    private addRows(): void {
        for (const [name, list] of this.rows) for (const part of this.props.get(name)!.parts) {
            const mesh = new THREE.InstancedMesh(part.geometry, part.material, list.length);
            list.forEach((m, i) => mesh.setMatrixAt(i, m));
            mesh.name = `world-prop-${name}`;
            mesh.castShadow = mesh.receiveShadow = true;
            this.group.add(mesh);
        }
        this.rows.clear();
    }

    shift(dx: number, dz: number): void {
        this.group.position.x -= dx; this.group.position.z -= dz;
        if (this.body) {
            const t = this.body.translation();
            this.body.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, false);
        }
        for (const o of this.obstacles) { o.x -= dx; o.z -= dz; }
    }

    /** Footprints within `radius` of a WORLD point, in WORLD space (for the rivals). */
    near(x: number, z: number, radius: number, out: Obstacle[]): void {
        for (const o of this.obstacles) {
            const wx = this.origin.toWorldX(o.x), wz = this.origin.toWorldZ(o.z);
            if (Math.hypot(wx - x, wz - z) < radius + 5) out.push({ ...o, x: wx, z: wz });
        }
    }

    /** Everything on and along the roads within range. */
    private addRoadProps(wx: number, wz: number): void {
        const size = RoadPropsConfig.cellSize, R = LOAD_RADIUS;
        if (this.cells.size > MAX_CELLS) this.cells.clear();
        for (let cx = Math.floor((wx - R) / size); cx <= Math.floor((wx + R) / size); cx++) for (let cz = Math.floor((wz - R) / size); cz <= Math.floor((wz + R) / size); cz++) {
            if (Math.hypot((cx + 0.5) * size - wx, (cz + 0.5) * size - wz) > R) continue;
            const key = `${cx},${cz}`;
            let spots = this.cells.get(key);
            if (!spots) this.cells.set(key, spots = roadPropsInCell(this.gen, cx, cz));
            for (const p of spots) this.addSpot(p);
        }
        for (const p of this.townSpots ??= townProps(this.gen)) if (Math.hypot(p.x - wx, p.z - wz) < R) this.addSpot(p);
    }

    private addSpot(p: PropSpot): void {
        if (p.model === 'electric_pole') {
            this.addPoleAt(p.x, p.z, p.heading, 'road');
            // Its road is on the pole's right-hand side (roadPropsInCell puts it left of the heading).
            if (poleLit(p.x, p.z)) this.addLamp(p.x, p.z, -Math.cos(p.heading), Math.sin(p.heading));
        }
        else this.addModel(p.model, p.x, p.z, p.heading);
    }

    /** Stand a prop on the ground at (wx, wz) WORLD with its long side along `heading`. */
    private addModel(name: PropModel, wx: number, wz: number, heading: number): boolean {
        const prop = this.props.get(name); if (!prop) return false;
        // Lie along the slope: level with the ground at both ends. Poles stand upright.
        const reach = name === 'electric_pole' ? 0 : prop.size.z / 2, ex = Math.sin(heading) * reach, ez = Math.cos(heading) * reach;
        const front = this.gen.height(wx + ex, wz + ez), back = this.gen.height(wx - ex, wz - ez);
        const pos = new THREE.Vector3(this.origin.toRenderX(wx), (front + back) / 2, this.origin.toRenderZ(wz));
        const turn = new THREE.Quaternion().setFromEuler(new THREE.Euler(reach ? -Math.atan2(front - back, reach * 2) : 0, heading, 0, 'YXZ'));
        if (name === 'concrete_roadblock' || name === 'roadblock') {
            const list = this.rows.get(name) ?? [];
            this.rows.set(name, list);
            list.push(new THREE.Matrix4().makeRotationFromQuaternion(turn).setPosition(pos));
        } else for (const part of prop.parts) {
            const mesh = new THREE.Mesh(part.geometry, part.material);
            mesh.name = `world-prop-${name}`;
            mesh.position.copy(pos); mesh.quaternion.copy(turn);
            mesh.castShadow = mesh.receiveShadow = true;
            this.group.add(mesh);
        }
        this.addSolid(name, pos, heading, turn, prop.size);
        return true;
    }

    /** A fixed collider standing on the ground at `pos` (RENDER), turned by `yaw`, plus its zombie footprint. */
    private addSolid(name: PropModel, pos: THREE.Vector3, yaw: number, q: THREE.Quaternion, size: THREE.Vector3): void {
        const solid = SOLID[name]; if (!solid || !this.body) return;
        // Reach 0.4 m below the sampled ground so a slope never leaves a gap under the box.
        const sink = 0.4, hy = (size.y + sink) / 2, cy = pos.y + size.y / 2 - sink / 2;
        const off = this.body.translation(); // the body follows floating-origin shifts
        let desc: RAPIER.ColliderDesc, hx: number, hz: number;
        if ('post' in solid) {
            desc = RAPIER.ColliderDesc.cylinder(hy, solid.post);
            hx = hz = solid.post;
        } else {
            hx = Math.max(0.12, size.x * solid.shrink / 2); hz = Math.max(0.12, size.z * solid.shrink / 2);
            desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
        }
        this.physics.world.createCollider(desc.setTranslation(pos.x - off.x, cy, pos.z - off.z).setFriction(0.5), this.body);
        this.obstacles.push({ x: pos.x + this.group.position.x, z: pos.z + this.group.position.z, cos: Math.cos(yaw), sin: Math.sin(yaw), hx, hz });
    }

    private addPoleAt(wx: number, wz: number, yaw: number, row: string): void {
        if (this.addModel('electric_pole', wx, wz, yaw)) this.polePoints.push({ top: new THREE.Vector3(this.origin.toRenderX(wx), this.gen.height(wx, wz) + 7.4, this.origin.toRenderZ(wz)), wx, wz, row });
    }

    private addLamp(wx: number, wz: number, dx: number, dz: number): void {
        if (this.props.has('electric_pole')) this.lamps.push(poleLamp(wx, this.gen.height(wx, wz), wz, dx, dz));
    }

    /** A fence panel along `heading`, unless any of it would stand on a road, street or trail. */
    private addFence(wx: number, wz: number, heading: number): void {
        if (fenceClear(this.gen, wx, wz, heading)) this.addModel('wooden_fence_building_farm', wx, wz, heading);
    }

    private addTownLandmarks(wx: number, wz: number): void {
        const t = this.gen.town;
        const at = (u: number, v: number) => ({ x: t.x + u * t.ax + v * t.az, z: t.z + u * t.az - v * t.ax });
        // Utility poles are explicitly tied to the town avenue so they are always visible there.
        for (const side of [-1, 1]) for (let u = -240; u <= 240; u += 80) {
            const p = at(u, side * 16);
            if (Math.hypot(p.x - wx, p.z - wz) < LOAD_RADIUS) { this.addPoleAt(p.x, p.z, t.yaw, `town${side}`); this.addLamp(p.x, p.z, -side * t.az, side * t.ax); }
        }
        for (const [u, side] of STREET_LIGHTS) {
            const p = at(u, side * KERB);
            if (Math.hypot(p.x - wx, p.z - wz) > LOAD_RADIUS) continue;
            const pos = new THREE.Vector3(this.origin.toRenderX(p.x), this.gen.height(p.x, p.z), this.origin.toRenderZ(p.z));
            this.lamps.push(streetLamp(p.x, pos.y, p.z, -side * t.az, side * t.ax));
            this.addSolid('electric_pole', pos, t.yaw, new THREE.Quaternion(), new THREE.Vector3(0.2, 6.5, 0.2));
        }
        // A broken, perimeter fence frames the empty edge of the settlement. Its end walls cross the
        // avenue and the back streets: addFence leaves those gaps open.
        for (const side of [-1, 1]) for (let k = -63; k <= 63; k += 18) {
            const long = at(k, side * 83), end = at(side * 83, k);
            if (Math.hypot(long.x - wx, long.z - wz) < LOAD_RADIUS) this.addFence(long.x, long.z, t.yaw);
            if (Math.hypot(end.x - wx, end.z - wz) < LOAD_RADIUS) this.addFence(end.x, end.z, t.yaw + Math.PI / 2);
        }
    }

    private addCables(): void {
        // Sagging dark wires run along the roadside, pole to pole on the same side: never
        // across a road (the town's two rows stay apart; roadside poles skip any span over a road).
        const radius = 0.035;
        for (let i = 0; i < this.polePoints.length; i++) {
            const p = this.polePoints[i];
            let nearest = -1, best = 82;
            for (let j = i + 1; j < this.polePoints.length; j++) {
                const q = this.polePoints[j];
                if (q.row !== p.row) continue;
                const d = p.top.distanceTo(q.top);
                if (d < best && !this.crossesRoad(p.wx, p.wz, q.wx, q.wz)) { best = d; nearest = j; }
            }
            if (nearest < 0) continue;
            const a = p.top, b = this.polePoints[nearest].top;
            const mid = a.clone().add(b).multiplyScalar(0.5); mid.y -= Math.min(2.8, best * 0.04);
            const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
            const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 8, radius, 4, false), this.cableMaterial);
            mesh.name = 'world-prop-cable'; this.group.add(mesh);
        }
    }

    /** Does the straight span between two WORLD points pass over a road or trail? */
    private crossesRoad(ax: number, az: number, bx: number, bz: number): boolean {
        const s = this.crossSample;
        for (let k = 1; k < 8; k++) {
            const f = k / 8;
            this.gen.sample(ax + (bx - ax) * f, az + (bz - az) * f, s);
            if (s.road > 0.3 || s.trail > 0.5) return true;
        }
        return false;
    }
}

/** One highway pole in three has a lamp (the same ones for everybody). */
const poleLit = (x: number, z: number): boolean => Math.abs(Math.floor(x * 7.3) * 31 + Math.floor(z * 5.1) * 17) % 3 === 0;

/** Merge a loaded model into one mesh per material, scaled to `size`, its long side turned to Z, standing on y = 0. */
function prepare(source: Group, size: { length: number } | { height: number }): Prop {
    source.updateMatrixWorld(true);
    const byMaterial = new Map<THREE.Material | THREE.Material[], THREE.BufferGeometry[]>(), box = new THREE.Box3();
    source.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld);
        g.computeBoundingBox(); box.union(g.boundingBox!);
        byMaterial.set(o.material, [...(byMaterial.get(o.material) ?? []), g]);
    });
    const own = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    const scale = 'height' in size ? size.height / own.y : size.length / Math.max(own.x, own.z);
    const turn = own.x > own.z, m = new THREE.Matrix4().makeRotationY(turn ? -Math.PI / 2 : 0)
        .multiply(new THREE.Matrix4().makeScale(scale, scale, scale)).multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z));
    const parts = [...byMaterial].map(([material, list]) => ({ material, geometry: (list.length > 1 ? mergeGeometries(list) : list[0]).applyMatrix4(m) }));
    return { parts, size: new THREE.Vector3(turn ? own.z : own.x, own.y, turn ? own.x : own.z).multiplyScalar(scale) };
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { Obstacle } from '@/world/Houses';
import type { ClimbTower } from '@/world/TowerClimb';
import { overlaps, type Box, type Plot } from '@/world/TownLayout';

/**
 * Watchtowers: a wooden cabin on four legs at the ends of the town and of every colony, a flight
 * of stairs up to its door. You can climb the stairs, open and close the door (E) and stand in
 * the cabin, above the zombies' reach (ZombieManager unless they come up the stairs, where the shut door stops them: TowerClimb.ts).
 *
 * The tower's own frame (metres): the cabin's middle on the ground at the origin, its door and
 * the foot of its stairs toward +Z.
 *
 *              ┌───────┐  roof, 5.36 … 5.67
 *              │ cabin │  half walls to 4.23, open windows above
 *              ├──door─┤  floor at 3.06
 *              ║       ║ ╲
 *              ║  legs ║   ╲ stairs (a ramp underneath for walking on)
 *     ─────────╨───────╨─────╲──── +Z
 */
export const WatchtowerConfig = {
    model: 'models/props/watchtower.glb',
    /** The model is in centimetres; this point (m, model space) is the cabin's middle. */
    centre: [-1.05, -1.92] as const,
    floor: 3.06,
    /** Cabin (half sizes, m), half-wall height, roof. */
    cabin: { hx: 1.35, hz: 1.09, wall: 0.25, sill: 4.23, roof: 5.36, roofTop: 5.67, eave: [1.61, 1.4] as const },
    legs: { x: 1.265, z: 0.975, half: 0.11 },
    /** The stairs: between these x, from the threshold (z) out to the foot of the ramp (z, a little past the last tread, so the ramp is no steeper than the walker can climb). */
    stairs: { x0: 0.025, x1: 1.125, top: 1.09, foot: 4.1, rails: [-0.11, 1.22] as const,
        /** What zombies on the ground walk round (tower frame): the whole flight and the leg beside it. */
        block: { x: 0.685, z: 2.44, hx: 0.775, hz: 1.66 } },
    /** The door: its hinge (x, z), width, height; how far it opens (radians, inward) and how fast. */
    door: { hingeX: 1.16, z: 1.0, width: 1.2, height: 2.3, open: 1.5, speed: 2.4 },
    /** How near (m) to the middle of the doorway you open or close the door. */
    reach: 1.8,
    /** Footprint (tower frame) kept clear of buildings. */
    footprint: { x: 1.35, z0: -1.09, z1: 4.1 },
    /**
     * Town: one at each end of the avenue, just off its shoulder beside the barricade (TownLayout
     * frame): the first of these |u| clear of the buildings, on that side of the road, else the other.
     */
    town: { u: [102, 105, 108], v: 10.5 },
    /** Colony: one by the street where it leaves the road, one past the turning circle (colony frame). */
    colony: { entrance: { u: [-53, -55], v: 5.85 }, end: { u: [52, 54] } },
};

const C = WatchtowerConfig;
const DOOR = 'bldg1_doorway_door1_lo1_door_0';

/** A tower in a settlement's frame: its middle (u, v), its stairs toward +u (1) or −u (−1). */
export interface TowerSpot { u: number; v: number; facing: 1 | -1 }

/** A settlement's frame (WORLD): centre, and `u` along (ax, az), `v` across, (az, −ax). */
export interface TowerFrame { x: number; z: number; yaw: number; ax: number; az: number }

/**
 * The town's two towers, each as the places it may go, best first: at each end of the avenue,
 * stairs toward the town; on the side you drive out on, else across the road.
 */
export function townTowerSpots(): TowerSpot[][] {
    return [1, -1].map((side) => [-side, side].flatMap((across) => C.town.u.map((u) => ({ u: side * u, v: across * C.town.v, facing: (-side) as 1 | -1 }))));
}

/** A colony's two towers (each as its places, best first): where its street leaves the road, and past the turning circle. */
export function colonyTowerSpots(): TowerSpot[][] {
    const e = C.colony.entrance;
    return [
        [-1, 1].flatMap((across) => e.u.map((u) => ({ u, v: across * e.v, facing: 1 as const }))),
        C.colony.end.u.map((u) => ({ u, v: 0, facing: -1 as const })),
    ];
}

/** A tower's footprint in its settlement's frame. */
export function towerBox(s: TowerSpot): Box {
    const f = C.footprint, a = s.u + s.facing * f.z0, b = s.u + s.facing * f.z1;
    return { u0: Math.min(a, b), u1: Math.max(a, b), v0: s.v - f.x, v1: s.v + f.x };
}

/** For each tower, the first of its places clear of every building (with a 1 m gap); none if no place is. */
export function clearSpots(choices: TowerSpot[][], plots: Plot[]): TowerSpot[] {
    const clear = (s: TowerSpot) => {
        const box = towerBox(s);
        return !plots.some((p) => overlaps(box, { u0: p.u - p.du / 2, u1: p.u + p.du / 2, v0: p.v - p.dv / 2, v1: p.v + p.dv / 2 }, 1));
    };
    return choices.flatMap((places) => places.find(clear) ?? []);
}

/** Standing in the cabin? `x, z` in the tower's own frame, `up`: feet above the tower's ground (m). The stairs don't count. */
export function inCabin(x: number, z: number, up: number): boolean {
    return Math.abs(x) < C.cabin.hx && Math.abs(z) < C.cabin.hz && up > C.floor - 0.4 && up < C.cabin.roof;
}

/** One standing tower. */
interface Tower {
    root: THREE.Group;
    hinge: THREE.Group;
    body: RAPIER.RigidBody;
    door: RAPIER.Collider;
    /** WORLD position of its middle, ground level and yaw. */
    x: number; y: number; z: number; yaw: number;
    /** 0 shut … 1 open, and where it's going. */
    open: number;
    opening: boolean;
    /** The same tower as the zombies know it. */
    climb: ClimbTower;
}

/** Shared model parts, loaded once. */
let model: Promise<THREE.Group> | null = null;
function loadModel(): Promise<THREE.Group> {
    model ??= new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}${C.model}`).then((gltf) => {
        const inner = gltf.scene;
        inner.scale.setScalar(0.01);
        inner.position.set(-C.centre[0], 0, -C.centre[1]);
        inner.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.castShadow = mesh.receiveShadow = true;
        });
        const outer = new THREE.Group();
        outer.add(inner);
        return outer;
    });
    model.catch(() => { model = null; });
    return model;
}

/**
 * Every watchtower that stands right now, by settlement (the town, each built colony). Positions
 * are WORLD; shift() follows the floating origin. The door opens and shuts on its own here: a
 * friend's door isn't kept in step.
 */
export class Watchtowers {
    /** Their legs (RENDER space), for zombie steering; refreshed by shift(). */
    readonly obstacles: Obstacle[] = [];
    /** Every tower for the zombies to climb (RENDER space); refreshed by shift(). */
    readonly climbs: ClimbTower[] = [];
    private towers = new Map<string, Tower[]>();
    private template: THREE.Group | null = null;
    /** Asked for before the model was in: built once it is. */
    private waiting = new Map<string, { frame: TowerFrame; spots: TowerSpot[] }>();
    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin) {
        this.scene = scene;
        this.physics = physics;
        this.gen = gen;
        this.origin = origin;
        loadModel()
            .then((m) => {
                this.template = m;
                for (const [key, w] of this.waiting) this.place(key, w.frame, w.spots);
                this.waiting.clear();
            })
            .catch((err) => console.warn('Watchtowers: model failed to load:', err));
    }

    /** The towers of one settlement (replacing any it had). */
    place(key: string, frame: TowerFrame, spots: TowerSpot[]): void {
        this.remove(key);
        if (!this.template) { this.waiting.set(key, { frame, spots }); return; }
        this.towers.set(key, spots.map((s) => this.build(frame, s)));
        this.shift();
    }

    remove(key: string): void {
        this.waiting.delete(key);
        const list = this.towers.get(key);
        if (!list) return;
        for (const t of list) {
            t.root.removeFromParent();
            this.physics.world.removeRigidBody(t.body);
        }
        this.towers.delete(key);
        this.shift();
    }

    dispose(): void {
        for (const key of [...this.towers.keys()]) this.remove(key);
        this.waiting.clear();
    }

    private build(frame: TowerFrame, s: TowerSpot): Tower {
        const x = frame.x + s.u * frame.ax + s.v * frame.az, z = frame.z + s.u * frame.az - s.v * frame.ax;
        const yaw = frame.yaw + (s.facing === 1 ? 0 : Math.PI);
        // Stand on the lowest ground under the legs and the foot of the stairs.
        const sin = Math.sin(yaw), cos = Math.cos(yaw);
        let y = this.gen.height(x, z);
        for (const [lx, lz] of [[-C.legs.x, -C.legs.z], [C.legs.x, -C.legs.z], [-C.legs.x, C.legs.z], [C.legs.x, C.legs.z], [0.6, C.stairs.foot - 0.5]]) {
            y = Math.min(y, this.gen.height(x + lx * cos + lz * sin, z - lx * sin + lz * cos));
        }
        y -= 0.04;

        const root = new THREE.Group();
        root.name = 'watchtower';
        root.add(this.template!.clone(true));
        root.updateMatrixWorld(true);
        const hinge = new THREE.Group();
        hinge.position.set(C.door.hingeX, C.floor, C.door.z);
        root.add(hinge);
        root.updateMatrixWorld(true);
        const leaf = root.getObjectByName(DOOR);
        if (leaf) hinge.attach(leaf);
        root.rotation.y = yaw;
        this.scene.add(root);

        const q = new THREE.Quaternion().setFromAxisAngle(_up, yaw);
        const body = this.physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }));
        const box = (hx: number, hy: number, hz: number, cx: number, cy: number, cz: number, rot?: THREE.Quaternion) => {
            const d = RAPIER.ColliderDesc.cuboid(hx, hy, hz).setTranslation(cx, cy, cz).setFriction(0.6);
            if (rot) d.setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w });
            return this.physics.world.createCollider(d, body);
        };
        const { hx, hz, wall, sill, roof, roofTop, eave } = C.cabin, F = C.floor;
        // Legs, floor, half walls (the doorway left open), the posts above them, the roof.
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(C.legs.half, F / 2, C.legs.half, sx * C.legs.x, F / 2, sz * C.legs.z);
        box(hx, 0.05, hz, 0, F - 0.05, 0);
        const wh = (sill - F) / 2, wy = F + wh;
        box(hx, wh, wall / 2, 0, wy, -hz + wall / 2);
        box(wall / 2, wh, hz, -hx + wall / 2, wy, 0);
        box(wall / 2, wh, hz, hx - wall / 2, wy, 0);
        const doorL = C.door.hingeX - C.door.width; // the doorway's other side
        box((doorL + hx) / 2, wh, wall / 2, (doorL - hx) / 2, wy, hz - wall / 2);
        const ph = (roof - sill) / 2;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(wall / 2, ph, wall / 2, sx * (hx - wall / 2), sill + ph, sz * (hz - wall / 2));
        box(eave[0], (roofTop - roof) / 2, eave[1], 0, (roof + roofTop) / 2, 0);
        // The stairs: a ramp under the treads, and the rails either side.
        const st = C.stairs, top = new THREE.Vector3(0, F, st.top), foot = new THREE.Vector3(0, 0, st.foot);
        const along = top.clone().sub(foot), length = along.length();
        const tilt = new THREE.Quaternion().setFromUnitVectors(_back, along.normalize());
        const normal = new THREE.Vector3(0, 1, 0).applyQuaternion(tilt);
        const mid = top.clone().add(foot).multiplyScalar(0.5);
        const ramp = mid.clone().addScaledVector(normal, -0.1);
        box((st.x1 - st.x0) / 2, 0.1, length / 2, (st.x0 + st.x1) / 2, ramp.y, ramp.z, tilt);
        const rail = mid.clone().addScaledVector(normal, 0.5);
        for (const rx of st.rails) box(0.06, 0.5, length / 2, rx, rail.y, rail.z, tilt);
        // The door, moved as it swings.
        const door = box(C.door.width / 2, C.door.height / 2, 0.04, 0, 0, 0);

        const t: Tower = { root, hinge, body, door, x, y, z, yaw, open: 0, opening: false,
            climb: { x, y, z, cos, sin, open: false, ramp: { x, z, cos, sin, hx: C.stairs.block.hx, hz: C.stairs.block.hz } } };
        this.swing(t);
        return t;
    }

    /** Door leaf and its collider to where the door is now. */
    private swing(t: Tower): void {
        const a = -C.door.open * smooth(t.open);
        t.hinge.rotation.y = a;
        const w = C.door.width / 2;
        // From the hinge, the leaf runs toward −x; turned by `a` about the hinge.
        t.door.setTranslationWrtParent({ x: C.door.hingeX - w * Math.cos(a), y: C.floor + C.door.height / 2, z: C.door.z + w * Math.sin(a) });
        const q = _q.setFromAxisAngle(_up, a);
        t.door.setRotationWrtParent({ x: q.x, y: q.y, z: q.z, w: q.w });
    }

    /** Per frame: doors on their way open or shut. */
    update(dt: number): void {
        for (const list of this.towers.values()) for (const t of list) {
            const goal = t.opening ? 1 : 0;
            if (t.open === goal) continue;
            t.open = goal > t.open ? Math.min(1, t.open + dt * C.door.speed / C.door.open) : Math.max(0, t.open - dt * C.door.speed / C.door.open);
            t.climb.open = t.open > 0.5;
            this.swing(t);
        }
    }

    /**
     * The door within reach of someone with feet at (x, feet, z) (RENDER space), if any: from the
     * top of the stairs or from inside.
     */
    doorNear(x: number, feet: number, z: number): { open: boolean; toggle: () => void; x: number; y: number; z: number } | null {
        let best: Tower | null = null, bestD = C.reach;
        for (const list of this.towers.values()) for (const t of list) {
            const rx = this.origin.toRenderX(t.x), rz = this.origin.toRenderZ(t.z);
            const cx = (C.door.hingeX - C.door.width / 2), cz = C.door.z;
            const sin = Math.sin(t.yaw), cos = Math.cos(t.yaw);
            const dx = rx + cx * cos + cz * sin - x, dz = rz - cx * sin + cz * cos - z;
            const d = Math.hypot(dx, dz);
            if (d < bestD && Math.abs(feet - (t.y + C.floor)) < 1.4) { best = t; bestD = d; }
        }
        if (!best) return null;
        const t = best;
        const sin = Math.sin(t.yaw), cos = Math.cos(t.yaw), cx = C.door.hingeX - C.door.width / 2;
        return {
            open: t.opening,
            toggle: () => { t.opening = !t.opening; },
            x: this.origin.toRenderX(t.x) + cx * cos + C.door.z * sin, y: t.y + C.floor + 1.1, z: this.origin.toRenderZ(t.z) - cx * sin + C.door.z * cos,
        };
    }

    /** Someone with feet at (x, feet, z) (RENDER space) is up in a cabin with its door open: the zombies can get in. */
    openAround(x: number, feet: number, z: number): boolean {
        for (const list of this.towers.values()) for (const t of list) {
            if (!t.climb.open) continue;
            const dx = x - this.origin.toRenderX(t.x), dz = z - this.origin.toRenderZ(t.z);
            const sin = Math.sin(t.yaw), cos = Math.cos(t.yaw);
            if (inCabin(dx * cos - dz * sin, dx * sin + dz * cos, feet - t.y)) return true;
        }
        return false;
    }

    /** Floating-origin shift (and first placement): render positions from the WORLD ones. */
    shift(): void {
        this.obstacles.length = this.climbs.length = 0;
        for (const list of this.towers.values()) for (const t of list) {
            const x = this.origin.toRenderX(t.x), z = this.origin.toRenderZ(t.z);
            t.root.position.set(x, t.y, z);
            t.body.setTranslation({ x, y: t.y, z }, false);
            const sin = Math.sin(t.yaw), cos = Math.cos(t.yaw);
            const { x: mid, z: low } = C.stairs.block;
            t.climb.x = x; t.climb.z = z;
            t.climb.ramp.x = x + mid * cos + low * sin; t.climb.ramp.z = z - mid * sin + low * cos;
            this.climbs.push(t.climb);
            for (const [lx, lz] of [[-C.legs.x, -C.legs.z], [C.legs.x, -C.legs.z], [-C.legs.x, C.legs.z], [C.legs.x, C.legs.z]]) {
                this.obstacles.push({ x: x + lx * cos + lz * sin, z: z - lx * sin + lz * cos, cos, sin, hx: 0.2, hz: 0.2 });
            }
        }
    }
}

const smooth = (t: number) => t * t * (3 - 2 * t);
const _up = new THREE.Vector3(0, 1, 0);
const _back = new THREE.Vector3(0, 0, -1);
const _q = new THREE.Quaternion();

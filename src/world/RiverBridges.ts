import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { BRIDGE_WALL, type BridgeSpot } from '@/world/RiverPlacement';
import { stoneMaterial } from '@/world/StoneMaterial';

/** Parapets become solid within this distance (m), and stop again a bit further out. */
const SOLID = 160;
/** Thickness of the side walls and the height of their top over the road (m). */
const WALL = 0.5, PARAPET = 1.0;
/** The walls stand this far under the water: below the river's bed. */
const FOOTING = 4.4;
/** The walkway: its height over the road, and where it begins past the road's edge (m). */
const STEP = 0.12, WALK_FROM = 0.1;

/** A point of a bridge, relative to its middle: `u` along it (stations), `off` m past the road's edge on a side, `y` m over the road. */
function pointer(b: BridgeSpot, side: number): (u: number, off: number, y: number) => [number, number, number] {
    const sign = side ? -1 : 1, list = b.stations;
    return (u, off, y) => {
        const i = Math.max(0, Math.min(list.length - 2, Math.floor(u))), k = u - i, p = list[i], q = list[i + 1];
        const mix = (a: number, c: number) => a + (c - a) * k;
        const d = sign * (b.roadHalf + off) * mix(p.wide[side], q.wide[side]);
        return [mix(p.x, q.x) + mix(p.nx, q.nx) * d - b.x, mix(p.y, q.y) + y - b.y, mix(p.z, q.z) + mix(p.nz, q.nz) * d - b.z];
    };
}

/** How high the walkway is at `u`: it runs out into the ground at both ends. */
function walkHeight(from: number, to: number, u: number): number {
    return STEP - 0.3 * (1 - THREE.MathUtils.smoothstep(Math.min(u - from, to - u), 0, 1.6));
}

/** The side walls (with their arches), parapets and walkways of a bridge, bending with the road, relative to its middle. */
export function bridgeGeometry(b: BridgeSpot): { stone: THREE.BufferGeometry; dark: THREE.BufferGeometry } {
    const stone = { p: [] as number[], uv: [] as number[] }, dark = { p: [] as number[], uv: [] as number[] };
    type P = [number, number, number];
    const quad = (to: typeof stone, a: P, c: P, d: P, e: P, u0: number, v0: number, u1: number, v1: number, v2 = v0, v3 = v1) => {
        to.p.push(...a, ...c, ...d, ...a, ...d, ...e);
        to.uv.push(u0, v0, u1, v2, u1, v3, u0, v0, u1, v3, u0, v1);
    };
    for (const side of [0, 1]) {
        const { from, to, wetFrom, wetTo } = b.sides[side], at = pointer(b, side), road = (u: number) => at(u, 0, 0)[1];
        const water = b.level - b.y, foot = water - FOOTING, wet = wetTo - wetFrom;
        const arches = Math.max(1, Math.round(wet / 9)), pitch = wet / arches, half = pitch / 2 - 0.6, spring = water - 0.35;
        // A bar along the bridge: its corners as (past the road's edge, height over the road).
        const bar = (u0: number, u1: number, z0: number, z1: number, y0: (u: number) => number, y1: (u: number) => number, step = 1) => {
            const n = Math.max(1, Math.ceil((u1 - u0) / step));
            for (let i = 0; i < n; i++) {
                const u = u0 + (u1 - u0) * i / n, v = u0 + (u1 - u0) * (i + 1) / n;
                quad(stone, at(u, z1, y0(u)), at(v, z1, y0(v)), at(v, z1, y1(v)), at(u, z1, y1(u)), u, y0(u) + 3, v, y1(u) + 3);
                quad(stone, at(u, z0, y0(u)), at(v, z0, y0(v)), at(v, z0, y1(v)), at(u, z0, y1(u)), u, y0(u) + 3, v, y1(u) + 3);
                quad(stone, at(u, z0, y1(u)), at(v, z0, y1(v)), at(v, z1, y1(v)), at(u, z1, y1(u)), u, z0 + 3, v, z1 + 3);
                quad(stone, at(u, z0, y0(u)), at(v, z0, y0(v)), at(v, z1, y0(v)), at(u, z1, y0(u)), u, z0 + 3, v, z1 + 3);
            }
            for (const u of [u0, u1]) quad(stone, at(u, z0, y0(u)), at(u, z1, y0(u)), at(u, z1, y1(u)), at(u, z0, y1(u)), z0, y0(u) + 3, z1, y1(u) + 3);
        };
        const flat = (y: number) => () => y;

        // The wall: in upright slices, their lower edge following the arches.
        const cuts: number[] = [];
        for (let u = from; u <= to; u++) cuts.push(u);
        for (let k = 0; k < arches; k++) {
            const c = wetFrom + pitch * (k + 0.5);
            for (let i = 0; i <= 14; i++) cuts.push(c - half * Math.cos(Math.PI * i / 14));
        }
        cuts.sort((a, c) => a - c);
        const inner = BRIDGE_WALL - WALL / 2, outer = BRIDGE_WALL + WALL / 2;
        const under = (u: number, arch: number): number => {
            if (arch < 0) return foot;
            const c = wetFrom + pitch * (arch + 0.5), rise = Math.max(0.9, road(c) - 0.5 - spring);
            return spring + rise * Math.sqrt(Math.max(0, 1 - ((u - c) / half) ** 2));
        };
        for (let i = 0; i + 1 < cuts.length; i++) {
            const u = cuts[i], v = cuts[i + 1], mid = (u + v) / 2;
            if (v - u < 1e-4) continue;
            const k = Math.floor((mid - wetFrom) / pitch), arch = k >= 0 && k < arches && Math.abs(mid - (wetFrom + pitch * (k + 0.5))) < half ? k : -1;
            const lu = under(u, arch), lv = under(v, arch), y = (w: number, h: number) => h - road(w);
            for (const z of [outer, inner]) quad(stone, at(u, z, y(u, lu)), at(v, z, y(v, lv)), at(v, z, PARAPET), at(u, z, PARAPET), u, lu - water, v, road(u) + PARAPET - water, lv - water, road(v) + PARAPET - water);
            quad(stone, at(u, inner, y(u, lu)), at(v, inner, y(v, lv)), at(v, outer, y(v, lv)), at(u, outer, y(u, lu)), u, 3, v, 3.5);
            // The dark under the arches.
            quad(dark, at(u, inner - 0.06, y(u, foot)), at(v, inner - 0.06, y(v, foot)), at(v, inner - 0.06, -0.15), at(u, inner - 0.06, -0.15), 0, 0, 1, 1);
        }
        for (let k = 0; k <= arches; k++) { // piers, with cutwaters
            const c = wetFrom + pitch * k;
            for (const e of [-0.6, 0.6]) quad(stone, at(c + e, inner, foot - road(c + e)), at(c + e, outer, foot - road(c + e)), at(c + e, outer, spring - road(c + e)), at(c + e, inner, spring - road(c + e)), 0, 0, WALL, FOOTING);
            bar(c - 0.5, c + 0.5, outer, outer + 0.55, (u) => foot - road(u), (u) => water + 0.5 - road(u));
        }
        for (const u of [from, to]) quad(stone, at(u, inner, foot - road(u)), at(u, outer, foot - road(u)), at(u, outer, PARAPET), at(u, inner, PARAPET), 0, 0, WALL, 5);
        bar(from, to, inner - 0.08, outer + 0.08, flat(PARAPET), flat(PARAPET + 0.15)); // coping
        bar(from, to, outer, outer + 0.14, flat(-0.1), flat(0.08)); // a string course at the road's height
        const posts = [from, to - 0.8];
        if (to - from > 20) posts.push((from + to) / 2 - 0.4);
        for (const u of posts) bar(u, u + 0.8, inner - 0.17, outer + 0.17, flat(-3), flat(PARAPET + 0.45));
        // The walkway between the road and the wall.
        bar(from, to, WALK_FROM, inner, flat(-2.4), (u) => walkHeight(from, to, u), 0.8);
    }
    const build = ({ p, uv }: typeof stone) => {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        g.computeVertexNormals();
        return g;
    };
    return { stone: build(stone), dark: build(dark) };
}

/** The solid parts, relative to the bridge's middle: corners of short straight pieces (8 points each) of the walls and the walkways. */
export function bridgeSolids(b: BridgeSpot): Float32Array[] {
    const out: Float32Array[] = [];
    for (const side of [0, 1]) {
        const { from, to } = b.sides[side], at = pointer(b, side), n = Math.ceil((to - from) / 2.5);
        for (let i = 0; i < n; i++) {
            const u = from + (to - from) * i / n, v = from + (to - from) * (i + 1) / n;
            const piece = (z0: number, z1: number, y0: number, yu: number, yv: number) => out.push(new Float32Array([
                ...at(u, z0, y0), ...at(u, z1, y0), ...at(v, z0, y0), ...at(v, z1, y0), ...at(u, z0, yu), ...at(u, z1, yu), ...at(v, z0, yv), ...at(v, z1, yv)]));
            piece(BRIDGE_WALL - WALL / 2, BRIDGE_WALL + WALL / 2, -6, PARAPET + 0.15, PARAPET + 0.15);
            piece(WALK_FROM, BRIDGE_WALL - WALL / 2, -2.4, walkHeight(from, to, u), walkHeight(from, to, v));
        }
    }
    return out;
}

interface Built { spot: BridgeSpot; group: THREE.Group; body?: RAPIER.RigidBody }

/** The stone bridges that carry roads over the rivers. Water hands them over tile by tile. */
export class RiverBridges {
    private built = new Map<string, Built>();
    private material = stoneMaterial();
    private shade = new THREE.MeshBasicMaterial({ color: 0x050606, side: THREE.DoubleSide });
    private scene: THREE.Scene;
    private origin: FloatingOrigin;
    private physics?: PhysicsWorld;

    constructor(scene: THREE.Scene, origin: FloatingOrigin, physics?: PhysicsWorld) {
        this.scene = scene;
        this.origin = origin;
        this.physics = physics;
    }

    add(spot: BridgeSpot): void {
        if (this.built.has(spot.id)) return;
        const group = new THREE.Group(), g = bridgeGeometry(spot);
        const stone = new THREE.Mesh(g.stone, this.material);
        stone.castShadow = stone.receiveShadow = true;
        group.add(stone, new THREE.Mesh(g.dark, this.shade));
        group.position.set(this.origin.toRenderX(spot.x), spot.y, this.origin.toRenderZ(spot.z));
        this.scene.add(group);
        this.built.set(spot.id, { spot, group });
    }

    remove(id: string): void {
        const b = this.built.get(id);
        if (!b) return;
        this.soften(b);
        this.scene.remove(b.group);
        for (const c of b.group.children) (c as THREE.Mesh).geometry.dispose();
        this.built.delete(id);
    }

    /** Per frame, with the player's WORLD position. */
    update(wx: number, wz: number): void {
        for (const b of this.built.values()) {
            const d = Math.hypot(b.spot.x - wx, b.spot.z - wz);
            if (!b.body && d < SOLID) this.harden(b);
            else if (b.body && d > SOLID + 60) this.soften(b);
        }
    }

    private harden(b: Built): void {
        if (!this.physics) return;
        const w = this.physics.world, at = b.group.position;
        const body = w.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(at.x, at.y, at.z));
        for (const points of bridgeSolids(b.spot)) {
            const hull = RAPIER.ColliderDesc.convexHull(points);
            if (hull) w.createCollider(hull, body);
        }
        b.body = body;
    }

    private soften(b: Built): void {
        if (b.body) this.physics?.world.removeRigidBody(b.body);
        b.body = undefined;
    }

    shift(dx: number, dz: number): void {
        for (const b of this.built.values()) {
            b.group.position.x -= dx;
            b.group.position.z -= dz;
            b.body?.setTranslation(b.group.position, false);
        }
    }

    dispose(): void {
        for (const id of [...this.built.keys()]) this.remove(id);
        this.material.dispose();
        this.shade.dispose();
    }
}

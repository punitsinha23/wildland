import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { BuildingModel } from '@/world/BuildingAssets';
import { MODEL_FRONT } from '@/world/TownLayout';

/** A lamp (WORLD): where it's fixed to its pole or wall, and the way (unit x, z) it reaches out. */
export interface LampSpot { x: number; y: number; z: number; dx: number; dz: number; kind: 'pole' | 'wall'; /** Height (m) of a mast of its own to stand on. */ mast?: number }

export const LampConfig = {
    colour: 0xff9a45,
    /** `arm`: how far out the bulb hangs (m); `light`: strength and reach (m) of the real light; `pool`: radius (m) of the lit ground. */
    pole: { height: 6.3, arm: 1.9, bulb: 0.17, light: 190, reach: 28, pool: 10, halo: 1.5 },
    wall: { heights: [2.9, 2.6, 2.3], arm: 0.45, bulb: 0.1, light: 30, reach: 16, pool: 4.2, halo: 0.75 },
    /** Share of the houses with a lamp; of all lamps, those that are dead, and those that flicker. */
    houses: 0.45, dead: 0.12, flicker: 0.15,
    /** Real lights go to the nearest lamps within this far (m). */
    lightRange: 60,
};
const C = LampConfig;

/** The street lamp on a power pole standing at (x, y, z), reaching out along (dx, dz). */
export function poleLamp(x: number, y: number, z: number, dx: number, dz: number): LampSpot {
    return { x: x + dx * 0.12, y: y + C.pole.height, z: z + dz * 0.12, dx, dz, kind: 'pole' };
}

/** A street light on its own slim mast at (x, y, z). */
export function streetLamp(x: number, y: number, z: number, dx: number, dz: number): LampSpot {
    return { x, y: y + C.pole.height, z, dx, dz, kind: 'pole', mast: C.pole.height + 0.3 };
}

/** Where a model's front wall takes a lamp (model space), found once per model by looking at it from the front. */
const fronts = new WeakMap<BuildingModel, { p: THREE.Vector3; out: THREE.Vector3 } | null>();
function front(model: BuildingModel): { p: THREE.Vector3; out: THREE.Vector3 } | null {
    const known = fronts.get(model);
    if (known !== undefined) return known;
    const side = MODEL_FRONT[model.name] ?? '+Z', sign = side[0] === '+' ? 1 : -1, alongX = side[1] === 'X';
    const out = alongX ? new THREE.Vector3(sign, 0, 0) : new THREE.Vector3(0, 0, sign);
    const depth = (alongX ? model.size.x : model.size.z) / 2, width = alongX ? model.size.z : model.size.x;
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const meshes = model.parts.map((p) => new THREE.Mesh(p.geometry, material));
    const ray = new THREE.Raycaster();
    let found: { p: THREE.Vector3; out: THREE.Vector3 } | null = null;
    search: for (const h of C.wall.heights) for (const f of [0.12, -0.12, 0.25, -0.25, 0]) {
        const from = out.clone().multiplyScalar(depth + 1).setY(h);
        if (alongX) from.z = f * width; else from.x = f * width;
        ray.set(from, out.clone().negate());
        const hit = ray.intersectObjects(meshes, false)[0];
        // An upright wall facing the street, not a roof, a post seen edge on, or the far side of the plot.
        if (!hit?.face || hit.distance > 1 + depth * 1.2 || Math.abs(hit.face.normal.dot(out)) < 0.9) continue;
        found = { p: hit.point.clone(), out };
        break search;
    }
    material.dispose();
    fronts.set(model, found);
    return found;
}

/** The lamp on the front of a building at (x, z) WORLD, if it's one of those that have one. `m`: model → its settlement's frame. */
export function wallLamp(model: BuildingModel, m: THREE.Matrix4, frame: { x: number; z: number }, yaw: number, x: number, z: number): LampSpot | null {
    if (hash(x, z, 1) > C.houses) return null;
    const f = front(model);
    if (!f) return null;
    const p = f.p.clone().applyMatrix4(m), out = f.out.clone().applyAxisAngle(UP, yaw);
    return { x: frame.x + p.x, y: p.y, z: frame.z + p.z, dx: out.x, dz: out.z, kind: 'wall' };
}

interface Lamp extends LampSpot { bx: number; by: number; bz: number; phase: number }
interface LampSet { spots: LampSpot[]; lamps: Lamp[]; group: THREE.Group; x: number; z: number }

/**
 * Street and house lamps, on at night. Every working lamp has a glowing bulb, a halo and a pool of
 * light painted on the ground; the few nearest ones also get a real light, handed on (faded out and
 * in) as you move. The number of real lights never changes: that would rebuild every shader.
 */
export class Lamps {
    private sets = new Map<string, LampSet>();
    private lights: { light: THREE.PointLight; lamp: Lamp | null; on: number }[] = [];
    private fixture = new THREE.MeshStandardMaterial({ color: 0x24221f, roughness: 0.7, metalness: 0.4 });
    private glow: THREE.ShaderMaterial;
    private scene: THREE.Scene;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;

    /** `lights`: how many real ones (0 on weak machines: painted light only). */
    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, lights: number) {
        this.scene = scene; this.gen = gen; this.origin = origin;
        for (let i = 0; i < lights; i++) {
            const light = new THREE.PointLight(C.colour, 0, C.pole.reach, 2);
            scene.add(light);
            this.lights.push({ light, lamp: null, on: 0 });
        }
        this.glow = new THREE.ShaderMaterial({
            uniforms: {
                uLevel: { value: 0 }, uTime: { value: 0 }, uFog: { value: 0 }, uColour: { value: new THREE.Color(C.colour) },
                /** 1: near ones are lit by real lights, so their painted pools fade out. */
                uReal: { value: lights > 0 ? 1 : 0 },
            },
            vertexShader: /* glsl */ `
                attribute vec4 aGlow; // u, v (−1…1), kind (0 pool, 1 halo, 2 bulb), flicker phase (0: steady)
                attribute float aSize;
                uniform float uTime;
                varying vec4 vGlow;
                varying float vFar, vOn;
                void main() {
                    vGlow = aGlow;
                    vec4 p = modelViewMatrix * vec4(position, 1.0);
                    if (aGlow.z == 1.0) { p.xy += aGlow.xy * aSize; p.z += 0.3; } // the halo faces you
                    vFar = length(p.xyz);
                    vOn = aGlow.w == 0.0 ? 1.0 : ${FLICKER_GLSL};
                    gl_Position = projectionMatrix * p;
                }`,
            fragmentShader: /* glsl */ `
                precision highp float;
                uniform float uLevel, uFog, uReal;
                uniform vec3 uColour;
                varying vec4 vGlow;
                varying float vFar, vOn;
                void main() {
                    float r = min(1.0, length(vGlow.xy)), a;
                    vec3 c = uColour;
                    if (vGlow.z < 0.5) a = 0.3 * pow(1.0 - r, 1.6) * mix(1.0, smoothstep(22.0, 50.0, vFar), uReal);
                    else if (vGlow.z < 1.5) a = 0.75 * pow(1.0 - r, 3.0);
                    else { a = 3.2; c = mix(uColour, vec3(1.0, 0.85, 0.6), 0.6); }
                    float f = vFar * uFog;
                    gl_FragColor = vec4(c * a * uLevel * vOn * exp(-f * f), 1.0);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
            blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
        });
    }

    /** The lamps of one group (the town, a colony, the poles about), in place of any it had. */
    set(key: string, spots: LampSpot[]): void {
        const old = this.sets.get(key);
        if (old ? old.spots === spots : !spots.length) return;
        if (old) {
            old.group.removeFromParent();
            for (const o of old.group.children) (o as THREE.Mesh).geometry.dispose();
            this.sets.delete(key);
        }
        if (!spots.length) return;
        const { x, z } = spots[0], group = new THREE.Group(), fixtures: THREE.BufferGeometry[] = [], glows: THREE.BufferGeometry[] = [], lamps: Lamp[] = [];
        for (const s of spots) {
            const k = C[s.kind], turn = new THREE.Matrix4().makeRotationY(Math.atan2(s.dx, s.dz)).setPosition(s.x - x, s.y, s.z - z);
            // An arm out from the pole or wall, and a shade over the bulb.
            const thick = s.kind === 'pole' ? 0.08 : 0.04;
            fixtures.push(new THREE.BoxGeometry(thick, thick, k.arm).translate(0, 0.1, k.arm / 2).applyMatrix4(turn),
                new THREE.CylinderGeometry(k.bulb * 0.9, k.bulb * 1.9, k.bulb * 1.1, 10).translate(0, 0.05, k.arm).applyMatrix4(turn));
            if (s.mast) fixtures.push(new THREE.CylinderGeometry(0.06, 0.1, s.mast + 0.2, 8).translate(0, 0.1 - s.mast / 2, 0).applyMatrix4(turn));
            const h = hash(s.x, s.z, 2);
            if (h < C.dead) continue;
            const l: Lamp = { ...s, bx: s.x + s.dx * k.arm, by: s.y - k.bulb * 0.6, bz: s.z + s.dz * k.arm, phase: h < C.dead + C.flicker ? 1 + Math.floor(hash(s.x, s.z, 3) * 50) : 0 };
            lamps.push(l);
            const cx = l.bx - x, cz = l.bz - z;
            glows.push(tag(new THREE.SphereGeometry(k.bulb, 8, 6).translate(cx, l.by, cz), 2, l.phase, 0));
            const halo = tag(new THREE.PlaneGeometry(2, 2), 1, l.phase, k.halo);
            const p = halo.getAttribute('position');
            for (let i = 0; i < p.count; i++) p.setXYZ(i, cx, l.by, cz);
            glows.push(halo, this.pool(l, k.pool, x, z));
        }
        const add = (list: THREE.BufferGeometry[], material: THREE.Material) => {
            if (!list.length) return;
            const mesh = new THREE.Mesh(mergeGeometries(list), material);
            list.forEach((g) => g.dispose());
            group.add(mesh);
            return mesh;
        };
        add(fixtures, this.fixture);
        const glow = add(glows, this.glow);
        if (glow) { glow.renderOrder = 2; glow.visible = this.level > 0; glow.name = 'lamp-glow'; }
        group.name = `lamps-${key}`;
        this.scene.add(group);
        const set = { spots, lamps, group, x, z };
        this.sets.set(key, set);
        this.place(set);
    }

    /** Ground heights under lamps, by spot: the poles about are set again and again as you drive. */
    private pools = new Map<string, Float32Array>();

    /** The lit ground under a lamp: a disc that follows the terrain. */
    private pool(l: Lamp, radius: number, x: number, z: number): THREE.BufferGeometry {
        const g = new THREE.PlaneGeometry(2, 2, 6, 6).rotateX(-Math.PI / 2), p = g.getAttribute('position');
        const out = tag(g, 0, l.phase, 0, true);
        const key = `${l.bx.toFixed(1)},${l.bz.toFixed(1)}`;
        let ground = this.pools.get(key);
        if (!ground) {
            ground = Float32Array.from({ length: p.count }, (_, i) => this.gen.height(l.bx + p.getX(i) * radius, l.bz + p.getZ(i) * radius));
            if (this.pools.size > 600) this.pools.clear();
            this.pools.set(key, ground);
        }
        for (let i = 0; i < p.count; i++) {
            const wx = l.bx + p.getX(i) * radius, wz = l.bz + p.getZ(i) * radius;
            p.setXYZ(i, wx - x, ground[i] + 0.06, wz - z);
        }
        return out;
    }

    private place(s: LampSet): void { s.group.position.set(this.origin.toRenderX(s.x), 0, this.origin.toRenderZ(s.z)); }

    /** Floating-origin shift. */
    shift(): void { for (const s of this.sets.values()) this.place(s); }

    private level = 0;

    /** Per frame: `at` (RENDER) is who the real lights follow, `level` 0 (day) … 1 (night). */
    update(dt: number, time: number, at: THREE.Vector3, level: number, fog: THREE.FogExp2): void {
        const u = this.glow.uniforms;
        u.uLevel.value = level; u.uTime.value = time % 1000; u.uFog.value = fog.density;
        if ((this.level > 0) !== (level > 0)) for (const s of this.sets.values()) for (const o of s.group.children) if (o.name === 'lamp-glow') o.visible = level > 0;
        this.level = level;
        if (!this.lights.length) return;
        const wx = this.origin.toWorldX(at.x), wz = this.origin.toWorldZ(at.z), near: { lamp: Lamp; d: number }[] = [];
        if (level > 0) for (const s of this.sets.values()) for (const lamp of s.lamps) {
            // A big lamp counts as nearer: it lights more of what you see.
            const d = Math.hypot(lamp.bx - wx, lamp.bz - wz) - (lamp.kind === 'pole' ? 12 : 0);
            if (d < C.lightRange) near.push({ lamp, d });
        }
        near.sort((a, b) => a.d - b.d);
        const want = near.slice(0, this.lights.length).map((n) => n.lamp);
        const free = want.filter((l) => !this.lights.some((o) => o.lamp === l));
        for (const o of this.lights) {
            const keep = o.lamp !== null && want.includes(o.lamp);
            o.on = keep ? Math.min(1, o.on + dt * 2.5) : Math.max(0, o.on - dt * 2.5);
            if (!keep && o.on === 0) o.lamp = free.shift() ?? null;
            const l = o.lamp;
            if (!l) { o.light.intensity = 0; continue; }
            const k = C[l.kind];
            o.light.position.set(this.origin.toRenderX(l.bx), l.by - 0.15, this.origin.toRenderZ(l.bz));
            o.light.distance = k.reach;
            o.light.intensity = k.light * level * o.on * (l.phase ? flicker(time % 1000, l.phase) : 1);
        }
    }
}

/** A failing lamp: mostly on, with stutters. The same sum in the shader and here, so bulb and light agree. */
const flicker = (t: number, p: number): number => 0.15 + 0.85 * THREE.MathUtils.smoothstep(Math.sin(t * 11 + p) + Math.sin(t * 17.3 + p * 2.1) + 1.6 * Math.sin(t * 0.9 + p * 3.7), -1.7, -1.2);
const FLICKER_GLSL = '0.15 + 0.85 * smoothstep(-1.7, -1.2, sin(uTime * 11.0 + aGlow.w) + sin(uTime * 17.3 + aGlow.w * 2.1) + 1.6 * sin(uTime * 0.9 + aGlow.w * 3.7))';

/** Give a piece of glow its attributes (see the shader); `flat`: it lies in x/z. */
function tag(g: THREE.BufferGeometry, kind: number, phase: number, size: number, flat = false): THREE.BufferGeometry {
    const p = g.getAttribute('position'), a = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) a.set([kind === 2 ? 0 : p.getX(i), kind === 2 ? 0 : flat ? p.getZ(i) : p.getY(i), kind, phase], i * 4);
    g.setAttribute('aGlow', new THREE.BufferAttribute(a, 4));
    g.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(p.count).fill(size), 1));
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    return g;
}

/** 0…1 from a WORLD spot, the same for everybody. */
function hash(x: number, z: number, n: number): number {
    let h = Math.imul(Math.round(x * 10), 0x27d4eb2d) ^ Math.imul(Math.round(z * 10), 0x165667b1) ^ Math.imul(n, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const UP = new THREE.Vector3(0, 1, 0);

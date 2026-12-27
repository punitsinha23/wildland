import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { TerrainMaterial, ShaderTunnel } from '@/world/TerrainMaterial';
import { MAX_SHADER_TUNNELS, RoadColors, RoadPaint } from '@/world/TerrainMaterial';
import { NOISE_GLSL } from '@/world/StoneMaterial';
import { portalGeometry, PORTAL_STONE } from '@/world/TunnelPortals';
import { TunnelConfig, archHeight, floorAt, type TunnelSpot } from '@/world/TunnelPlacement';

/** Draw a tunnel's tube within this distance (m) of the car: the portals are visible from far off. */
const MESH_RANGE = 1100;
/** Walls, ceiling and roof become solid within this distance. */
const PHYSICS_RANGE = 320;
/** Drop things a bit further out than they were made, so driving along the edge doesn't rebuild them. */
const HYSTERESIS = 200;
/** Metres between tube rings, and how far the tube sticks out past each portal face. */
const RING_STEP = 4;
const LIP = 1.5;
/** Daylight reaches this far in from a portal (m). */
const DAYLIGHT_REACH = 22;
/** A raised walkway along both walls: its width and height (m). */
const WALK = 1.25, KERB = 0.16;
/** Ceiling lamps: a pair every LAMP_STEP m from LAMP_INSET past the portal, this far either side of the middle. */
export const LAMP_STEP = 12, LAMP_INSET = 6, LAMP_V = 2.6;
/** Emergency doors with a lit sign, on alternate walls. */
const DOOR_STEP = 48;
/** Over the bore the mountain surface is copied onto a "roof" collider on this grid. */
const ROOF_STEP_U = 4;
const ROOF_HALF_WIDTH = TunnelConfig.halfWidth + 6;
const ROOF_COLUMNS = 9;

// The open road's asphalt, at the average brightness of its grain (0.82 + 0.28 × about 0.5).
const asphalt = new THREE.Color().fromArray(RoadColors.asphalt).multiplyScalar(0.96);
const paint = (c: readonly number[], amount: number) => asphalt.clone().lerp(new THREE.Color().fromArray(c), amount);

const COLORS = {
    lining: new THREE.Color(0x8d8778),
    walk: new THREE.Color(0x77726a),
    pipe: new THREE.Color(0x5d3a26),
    cable: new THREE.Color(0x1b1b1c),
    door: new THREE.Color(0x2e4a3c),
    frame: new THREE.Color(0x55524b),
    asphalt,
    white: paint(RoadColors.white, RoadPaint.white),
    yellow: paint(RoadColors.yellow, RoadPaint.yellow),
};

/** 1 at a portal → 0 deep inside, from the distances to both ends. */
function daylightAt(a: number, b: number): number {
    return 1 - THREE.MathUtils.smoothstep(Math.min(a, b), 0, DAYLIGHT_REACH);
}

/** One cross-section point: sideways offset, height above the floor, inward normal (v, y). */
interface ProfilePoint { v: number; y: number; nv: number; ny: number }

/** Where along a tunnel its tube runs: from just before one portal to just after the other. */
export function tubeRange(t: TunnelSpot): { start: number; end: number } {
    return { start: Math.max(0, t.u0 - LIP), end: Math.min(t.length, t.u1 + LIP) };
}

/**
 * The inside of the bore, left wall → arch → right wall (v > 0 is left of A→B).
 * Vertical walls up to `wallHeight`, then an elliptical arch to the crown.
 */
function innerProfile(grow = 0): ProfilePoint[] {
    const cfg = TunnelConfig;
    const a = cfg.halfWidth + grow, b = cfg.height - cfg.wallHeight + grow;
    const pts: ProfilePoint[] = [{ v: a, y: 0, nv: -1, ny: 0 }, { v: a, y: 1.1, nv: -1, ny: 0 }, { v: a, y: cfg.wallHeight, nv: -1, ny: 0 }];
    const segs = 16;
    for (let k = 1; k < segs; k++) {
        const th = (k / segs) * Math.PI;
        const c = Math.cos(th), s = Math.sin(th);
        const nv = -c / a, ny = -s / b, len = Math.hypot(nv, ny);
        pts.push({ v: a * c, y: cfg.wallHeight + b * s, nv: nv / len, ny: ny / len });
    }
    pts.push({ v: -a, y: cfg.wallHeight, nv: 1, ny: 0 }, { v: -a, y: 1.1, nv: 1, ny: 0 }, { v: -a, y: 0, nv: 1, ny: 0 });
    return pts;
}

/** Ring positions along the tube: every RING_STEP metres, always including both ends. */
function rings(start: number, end: number): number[] {
    const out: number[] = [];
    for (let u = start; u < end - 0.5; u += RING_STEP) out.push(u);
    out.push(end);
    return out;
}

/** Collects triangles with per-vertex normals and colours. */
class MeshBuilder {
    positions: number[] = [];
    normals: number[] = [];
    colors: number[] = [];
    /** How much daylight reaches the vertices being added: 1 outdoors, 0 deep inside. */
    day = 1;
    private days: number[] = [];
    /** Where in the bore: along from the first lamp's portal, sideways, height above the floor, distance round the lining. */
    at: [number, number, number, number] = [0, 0, 0, 0];
    private bore: number[] = [];
    indices: number[] = [];

    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color): number {
        this.positions.push(x, y, z);
        this.normals.push(nx, ny, nz);
        this.colors.push(c.r, c.g, c.b);
        this.days.push(this.day);
        this.bore.push(...this.at);
        return this.positions.length / 3 - 1;
    }

    quad(a: number, b: number, c: number, d: number): void {
        this.indices.push(a, b, c, a, c, d);
    }

    geometry(): THREE.BufferGeometry {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
        g.setAttribute('daylight', new THREE.Float32BufferAttribute(this.days, 1));
        g.setAttribute('bore', new THREE.Float32BufferAttribute(this.bore, 4));
        g.setIndex(this.indices);
        g.computeBoundingSphere();
        return g;
    }
}

/**
 * Render geometry for one tunnel, relative to its end A (x, z) with world Y: the lined bore, a marked
 * road with a walkway on both sides, pipes along the walls and emergency doors. Material 0 is the
 * lining, 1 the road, 2 plain painted things. (The stone fronts are TunnelPortals.)
 */
export function buildTubeGeometry(t: TunnelSpot): THREE.BufferGeometry {
    const m = new MeshBuilder();
    const { start, end } = tubeRange(t);
    const us = rings(start, end);
    const at = (u: number, v: number, y: number): [number, number, number] =>
        [u * t.dx - v * t.dz, floorAt(t, u) + y, u * t.dz + v * t.dx];
    const dir = (nv: number, ny: number, nu = 0): [number, number, number] =>
        [nu * t.dx - nv * t.dz, ny, nu * t.dz + nv * t.dx];

    // A strip of the profile swept along `along`, one colour per segment.
    const sweep = (pts: ProfilePoint[], colorOf: (k: number) => THREE.Color, along = us) => {
        let s = 0;
        for (let k = 0; k + 1 < pts.length; k++) {
            const c = colorOf(k), p0 = pts[k], p1 = pts[k + 1], s1 = s + Math.hypot(p1.v - p0.v, p1.y - p0.y);
            let prev: [number, number] | null = null;
            for (const u of along) {
                m.day = daylightAt(u - start, end - u);
                m.at = [u - t.u0, p0.v, p0.y, s];
                const a = m.vertex(...at(u, p0.v, p0.y), ...dir(p0.nv, p0.ny), c);
                m.at = [u - t.u0, p1.v, p1.y, s1];
                const b = m.vertex(...at(u, p1.v, p1.y), ...dir(p1.nv, p1.ny), c);
                if (prev) m.quad(prev[0], a, b, prev[1]);
                prev = [a, b];
            }
            s = s1;
        }
    };
    sweep(innerProfile(), () => COLORS.lining);

    const roadStart = m.indices.length;
    // Road surface: a few centimetres over the physics floor so the cut's ground never shows through.
    const hw = TunnelConfig.halfWidth - WALK;
    // Lane lines where the main roads have them (edge lines 3.3–3.75 m out), shoulders beyond.
    const e0 = 3.3, e1 = 3.75;
    const bands: [number, number, THREE.Color][] = [
        [hw, e1, COLORS.asphalt], [e1, e0, COLORS.white], [e0, 0.1, COLORS.asphalt],
        [0.1, -0.1, COLORS.yellow], [-0.1, -e0, COLORS.asphalt], [-e0, -e1, COLORS.white], [-e1, -hw, COLORS.asphalt],
    ];
    for (const [v0, v1, c] of bands) sweep([{ v: v0, y: 0.04, nv: 0, ny: 1 }, { v: v1, y: 0.04, nv: 0, ny: 1 }], () => c);

    const thingsStart = m.indices.length, wall = TunnelConfig.halfWidth;
    for (const side of [1, -1]) {
        // Walkway: the top, then the kerb's face.
        sweep([{ v: side * wall, y: KERB, nv: 0, ny: 1 }, { v: side * hw, y: KERB, nv: 0, ny: 1 }], () => COLORS.walk);
        sweep([{ v: side * hw, y: KERB, nv: -side, ny: 0 }, { v: side * hw, y: 0, nv: -side, ny: 0 }], () => COLORS.walk);
        // A rusty water main and cables under the springing of the arch.
        for (const [y, r, c] of [[3.95, 0.13, COLORS.pipe], [3.6, 0.06, COLORS.cable], [3.45, 0.06, COLORS.cable]] as const) {
            const round: ProfilePoint[] = [];
            for (let k = 0; k <= 6; k++) {
                const a = k / 6 * Math.PI * 2, nv = Math.cos(a), ny = Math.sin(a);
                round.push({ v: side * (wall - 0.2) + nv * r, y: y + ny * r, nv, ny });
            }
            sweep(round, () => c);
        }
    }
    // Emergency doors, flat against the wall in a frame.
    for (const { u, side } of doors(t)) {
        m.day = daylightAt(u - start, end - u);
        for (const [w, h, out, c] of [[0.8, 2.45, 0.05, COLORS.frame], [0.6, 2.25, 0.09, COLORS.door]] as const) {
            const v = side * (wall - out), id = [[-w, KERB], [w, KERB], [w, h], [-w, h]].map(([du, y]) => {
                m.at = [u + du - t.u0, v, y, 0];
                return m.vertex(...at(u + du, v, y), ...dir(-side, 0), c);
            });
            m.quad(id[0], id[1], id[2], id[3]);
        }
    }
    const g = m.geometry();
    g.addGroup(0, roadStart, 0);
    g.addGroup(roadStart, thingsStart - roadStart, 1);
    g.addGroup(thingsStart, m.indices.length - thingsStart, 2);
    return g;
}

/** Where the emergency doors are: along the tunnel, and on which wall. */
function doors(t: TunnelSpot): { u: number; side: number }[] {
    const out: { u: number; side: number }[] = [];
    for (let u = t.u0 + 30, i = 0; u < t.u1 - 20; u += DOOR_STEP, i++) out.push({ u, side: i % 2 ? 1 : -1 });
    return out;
}

/** What the lamp at place `k`, row `row` (0 or 1) does: 0 dead, 1 flickers, 2 burns. The shader works it out the same way. */
export function lampKind(k: number, row: number): 0 | 1 | 2 {
    const h = (k * 7 + row * 5 + k * k * 3) % 11;
    return h === 0 || h === 6 ? 0 : h === 3 ? 1 : 2;
}
/** How bright a flickering lamp is at `time` (s). */
function stutter(k: number, row: number, time: number): number {
    const t = time + k * 1.73 + row * 0.9;
    return Math.sin(t * 23) * Math.sin(t * 7.3) > -0.25 && Math.sin(t * 0.9) < 0.75 ? 1 : 0.06;
}

/** Walls and arch of the bore as a collision mesh (relative to A). The floor is the terrain heightfield. */
export function buildTubeCollider(t: TunnelSpot): { vertices: Float32Array; indices: Uint32Array } {
    const { start, end } = tubeRange(t);
    const us = rings(start, end);
    const pts = innerProfile();
    const vertices = new Float32Array(us.length * pts.length * 3);
    let o = 0;
    for (const u of us) {
        for (const p of pts) {
            vertices[o++] = u * t.dx - p.v * t.dz;
            vertices[o++] = floorAt(t, u) + p.y;
            vertices[o++] = u * t.dz + p.v * t.dx;
        }
    }
    const idx: number[] = [];
    const n = pts.length;
    for (let r = 0; r + 1 < us.length; r++) {
        for (let k = 0; k + 1 < n; k++) {
            const a = r * n + k, b = a + 1, c = a + n + 1, d = a + n;
            idx.push(a, b, c, a, c, d);
        }
    }
    // The walkways: a kerb a car can climb.
    const all = [...vertices], hw = TunnelConfig.halfWidth;
    for (const side of [1, -1]) {
        const base = all.length / 3, strip = [[hw, KERB], [hw - WALK, KERB], [hw - WALK - 0.12, -0.1]];
        for (const u of us) for (const [v, y] of strip) all.push(u * t.dx - side * v * t.dz, floorAt(t, u) + y, u * t.dz + side * v * t.dx);
        for (let r = 0; r + 1 < us.length; r++) for (let k = 0; k < 2; k++) {
            const a = base + r * 3 + k;
            idx.push(a, a + 1, a + 4, a, a + 4, a + 3);
        }
    }
    return { vertices: new Float32Array(all), indices: new Uint32Array(idx) };
}

/**
 * The mountain's surface over the bore as a collision mesh (relative to A). The heightfield
 * under a tunnel follows the tunnel floor, so without this anything driving over the
 * mountain would drop into the rock. Skips any part too low to clear the crown (the portal faces).
 */
export function buildRoofCollider(t: TunnelSpot, height: (x: number, z: number) => number): { vertices: Float32Array; indices: Uint32Array } | null {
    const start = Math.max(0, t.u0 - 2), end = Math.min(t.length, t.u1 + 2);
    const rows = Math.max(2, Math.ceil((end - start) / ROOF_STEP_U) + 1);
    const cols = ROOF_COLUMNS;
    const vertices = new Float32Array(rows * cols * 3);
    const ok = new Uint8Array(rows * cols);
    for (let r = 0; r < rows; r++) {
        const u = start + (end - start) * (r / (rows - 1));
        const floor = floorAt(t, u);
        for (let c = 0; c < cols; c++) {
            const v = -ROOF_HALF_WIDTH + (2 * ROOF_HALF_WIDTH * c) / (cols - 1);
            const lx = u * t.dx - v * t.dz, lz = u * t.dz + v * t.dx;
            const y = height(t.ax + lx, t.az + lz);
            const i = r * cols + c;
            vertices[i * 3] = lx; vertices[i * 3 + 1] = y; vertices[i * 3 + 2] = lz;
            // Outside the walls the roof only needs to sit above the heightfield's own climb;
            // over the bore it must clear the crown.
            const clearance = Math.abs(v) < TunnelConfig.halfWidth + 1 ? archHeight(v) + 1 : TunnelConfig.wallHeight;
            ok[i] = y - floor > clearance ? 1 : 0;
        }
    }
    const idx: number[] = [];
    for (let r = 0; r + 1 < rows; r++) {
        for (let c = 0; c + 1 < cols; c++) {
            const a = r * cols + c, b = a + 1, d = a + cols, e = d + 1;
            if (ok[a] && ok[b] && ok[d] && ok[e]) idx.push(a, d, b, b, d, e);
        }
    }
    return idx.length ? { vertices, indices: new Uint32Array(idx) } : null;
}

type Glow = THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;

interface Built {
    spot: TunnelSpot;
    group: THREE.Group;
    lamps: THREE.InstancedMesh;
    /** The daylight in the two mouths, seen from inside. */
    glows: Glow[];
    portals: { vertices: Float32Array; indices: Uint32Array };
    body?: RAPIER.RigidBody;
}

const tubeMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
// The road has the terrain's roughness, to match the road outside.
const roadMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
const thingMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0, side: THREE.DoubleSide });
/** Seconds, for the lamps that flicker. */
const uLampTime = { value: 0 };
/** The lamps' colour, as light on the walls, and how strong it is. */
const LAMP_POWER = 9;
const LAMP_LIGHT = new THREE.Color(1.0, 0.7, 0.4);

/** The old lining: cast panels with sunk joints, a band of dirty tiles along the walls, damp running down, soot over the road. */
const LINING = /* glsl */ `
    {
        float u = vBore.x, y = vBore.z, s = vBore.w;
        vec2 p = vec2(u, s);
        float blur = max(fwidth(u), fwidth(s)), close = 1.0 - smoothstep(0.03, 0.16, blur), mid = 1.0 - smoothstep(0.08, 0.5, blur);
        float grain = 0.6 * sNoise(p * 5.0) + 0.4 * sNoise(p * 21.0);
        vec3 c = diffuseColor.rgb * (0.78 + 0.4 * grain) * (0.75 + 0.45 * sNoise(p * 0.23));
        // Panels, 4 m long, each its own shade; every second joint is a rib.
        float pu = mod(u, 4.0), panel = floor(u / 4.0);
        float joint = min(pu, 4.0 - pu);
        c *= 0.88 + 0.22 * sHash(vec2(panel, floor(s / 3.3)));
        float seam = smoothstep(0.02, 0.07, joint);
        float ring = abs(mod(u + 4.0, 8.0) - 4.0);
        float rib = 1.0 - smoothstep(0.26, 0.34, ring);
        // Tiles up to 2.7 m, some gone, some cracked and grey.
        float tiled = step(y, 2.7) * step(0.35, y) * (1.0 - rib);
        vec2 tp = vec2(u, y) / vec2(0.3, 0.15); tp.x += 0.5 * mod(floor(tp.y), 2.0);
        vec2 tf = fract(tp) * vec2(0.3, 0.15);
        float grout = smoothstep(0.004, 0.014, min(min(tf.x, 0.3 - tf.x), min(tf.y, 0.15 - tf.y)));
        float lost = step(0.72, sNoise(floor(tp) * 0.13 + 4.0) + 0.35 * sHash(floor(tp)));
        vec3 tile = vec3(0.42, 0.41, 0.35) * (0.82 + 0.28 * sHash(floor(tp) + 9.0));
        if (y > 2.4) tile = vec3(0.05, 0.14, 0.1) * (0.8 + 0.4 * sHash(floor(tp)));   // a green line along the top
        tile *= mix(0.9, mix(0.45, 1.0, grout), close);
        c = mix(c, tile, tiled * (1.0 - lost));
        // Dirt: splashed up from the road, damp streaks under the joints, soot in the crown.
        c *= mix(0.42, 1.0, smoothstep(0.0, 1.3, y + 0.7 * (sNoise(p * vec2(0.8, 2.0)) - 0.5)));
        float damp = smoothstep(0.52, 0.85, sNoise(vec2(u * 1.9, s * 0.13 + 2.0))) + 0.6 * (1.0 - smoothstep(0.0, 0.5, joint)) * smoothstep(0.45, 0.7, sNoise(vec2(panel * 3.1, s * 0.5)));
        c *= 1.0 - 0.5 * min(1.0, damp);
        c = mix(c, vec3(0.3, 0.29, 0.24), 0.35 * smoothstep(0.74, 0.92, sNoise(vec2(u * 2.6 + 7.0, s * 0.2))));  // lime
        c *= 1.0 - 0.45 * smoothstep(6.5, 10.0, y) * sNoise(p * vec2(0.2, 0.9));
        c *= mix(1.0, mix(0.4, 1.0, seam), mid);
        diffuseColor.rgb = c;
        boreH = (seam * 0.03 + grain * 0.01 * (1.0 - tiled) + tiled * (1.0 - lost) * (0.012 + 0.006 * grout)) * close + rib * 0.12 * mid;
    }`;
const ROAD = /* glsl */ `
    {
        vec2 p = vBore.xy;
        float blur = max(fwidth(p.x), fwidth(p.y));
        diffuseColor.rgb *= 0.8 + 0.35 * mix(0.5, sNoise(p * 14.0), 1.0 - smoothstep(0.03, 0.12, blur)) + 0.2 * (sNoise(p * vec2(0.25, 0.9)) - 0.5);
        diffuseColor.rgb *= 1.0 - 0.45 * smoothstep(0.62, 0.8, sNoise(p * vec2(0.35, 0.6) + 5.0)); // oil and damp
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.045, 0.04, 0.034), smoothstep(4.2, 6.6, abs(p.y)) * 0.6);
    }`;

/**
 * Inside the rock there's no sun and little sky light. What lights it is the row of lamps: their light is
 * worked out here for every pixel from the nearest few, so they cost no lights in the scene.
 */
function boreLight(material: THREE.MeshStandardMaterial, surface: string, key: string): void {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uLampTime = uLampTime;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float daylight;\nattribute vec4 bore;\nvarying float vDaylight;\nvarying vec4 vBore;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDaylight = daylight;\nvBore = bore;');
        const sun = 'getSunLightInfo( sunLight, directLight );';
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
                varying float vDaylight; varying vec4 vBore; uniform float uLampTime; float boreH = 0.0;
                ${NOISE_GLSL}
                float lampOn(int k, int row) {
                    int h = (k * 7 + row * 5 + k * k * 3) % 11;
                    if (h == 0 || h == 6) return 0.0;
                    if (h != 3) return 1.0;
                    float t = uLampTime + float(k) * 1.73 + float(row) * 0.9;
                    return sin(t * 23.0) * sin(t * 7.3) > -0.25 && sin(t * 0.9) < 0.75 ? 1.0 : 0.06;
                }
                float lampLight() {
                    float sum = 0.0;
                    int near = int(floor((vBore.x - ${LAMP_INSET.toFixed(1)}) / ${LAMP_STEP.toFixed(1)} + 0.5));
                    // Which way this bit of the bore faces: the walls in, the arch down and in, the road up.
                    vec3 n = vBore.z < 0.3 ? vec3(0.0, 0.0, 1.0) : normalize(vec3(0.0, -vBore.y, vBore.z > ${TunnelConfig.wallHeight.toFixed(1)} ? (${TunnelConfig.wallHeight.toFixed(1)} - vBore.z) * 1.6 : 0.0));
                    for (int i = -2; i <= 2; i++) {
                        int k = near + i;
                        if (k < 0) continue;
                        for (int row = 0; row < 2; row++) {
                            float v = row == 0 ? ${LAMP_V.toFixed(1)} : -${LAMP_V.toFixed(1)};
                            vec3 d = vec3(float(k) * ${LAMP_STEP.toFixed(1)} + ${LAMP_INSET.toFixed(1)}, v, ${(archHeight(LAMP_V) - 0.25).toFixed(2)}) - vBore.xyz;
                            float r2 = dot(d, d);
                            // (Never quite 0: light bounces about in here.)
                            sum += lampOn(k, row) * (0.3 + max(0.0, dot(n, d) / sqrt(r2))) / (r2 + 3.5);
                        }
                    }
                    return sum;
                }`)
            .replace('#include <color_fragment>', `#include <color_fragment>\n${surface}`)
            .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = sBump(-vViewPosition, normal, boreH);')
            .replace('#include <lights_fragment_begin>',
                THREE.ShaderChunk.lights_fragment_begin.replace(sun, `${sun}\ndirectLight.color *= vDaylight;`))
            .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                reflectedLight.indirectDiffuse *= mix(0.5, 1.0, vDaylight);
                reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(${LAMP_LIGHT.toArray().join(', ')}) * lampLight() * ${LAMP_POWER.toFixed(1)};`);
    };
    material.customProgramCacheKey = () => key;
}
boreLight(tubeMaterial, LINING, 'tunnel-lining');
boreLight(roadMaterial, ROAD, 'tunnel-road');
boreLight(thingMaterial, '', 'tunnel-things');
// White: each lamp's own colour is set per instance.
const lampMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
const signMaterial = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 1.1, 0.42) });
const LAMP_DEAD = new THREE.Color(0x14130f);
const LAMP_GLOW = new THREE.Color(2.4, 1.75, 1.05);
const _lamp = new THREE.Color();
/** The bore's cross-section (x = v, y = height; a hair bigger so no light leaks round it): the bright mouth. */
const glowGeometry = new THREE.ShapeGeometry(new THREE.Shape(innerProfile(0.1).map((p) => new THREE.Vector2(p.v, p.y - 0.1))));
const lampGeometry = new THREE.BoxGeometry(0.34, 0.1, 2.2);
const signGeometry = new THREE.BoxGeometry(0.06, 0.24, 0.62);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Tunnels bored through the mountains (see TunnelPlacement): streams their tube meshes and
 * lamps in around the car, makes walls, ceiling and the mountain above them solid nearby,
 * tells the terrain shader where to cut the portal holes, and keeps the camera inside.
 *
 * The terrain itself stays one height per point: over a tunnel it is the mountain, the
 * physics heightfield is the tunnel floor, and the tube plus a roof collider close the gap.
 */
export class MountainTunnels {
    private built = new Map<string, Built>();
    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private terrainMaterial: TerrainMaterial;
    private shaderList: ShaderTunnel[] = [];
    /** Colour and strength of the light outside, for the mouths. */
    private outside = new THREE.Color();

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin, terrainMaterial: TerrainMaterial) {
        this.scene = scene;
        this.physics = physics;
        this.gen = gen;
        this.origin = origin;
        this.terrainMaterial = terrainMaterial;
    }

    /** Per frame, with the car's WORLD position, the camera (RENDER space) and a running clock (s) for the lamps. */
    update(wx: number, wz: number, camera: THREE.Vector3, time: number): void {
        // One new cell per frame at most: placing a cell's tunnels can take tens of ms.
        const near = this.gen.tunnelsInRange(wx, wz, MESH_RANGE, 1);
        for (const spot of near) {
            const d = distanceTo(spot, wx, wz);
            let b = this.built.get(spot.id);
            if (!b && d < MESH_RANGE) b = this.addMesh(spot);
            if (!b) continue;
            if (!b.body && d < PHYSICS_RANGE) this.addBody(b);
            else if (b.body && d > PHYSICS_RANGE + HYSTERESIS) this.removeBody(b);
        }
        for (const b of this.built.values()) {
            if (distanceTo(b.spot, wx, wz) > MESH_RANGE + HYSTERESIS) this.remove(b);
        }
        uLampTime.value = time;
        const gloom = this.darkness(camera.x, camera.y, camera.z);
        for (const b of this.built.values()) {
            this.flicker(b.lamps, time);
            for (const g of b.glows) {
                g.visible = gloom > 0.02;
                g.material.opacity = gloom;
                g.material.color.copy(this.outside);
            }
        }
        this.updateShader(wx, wz);
    }

    /** The light outside (before DayNight.darken): what the mouths look like from the inside. */
    setOutside(color: THREE.Color, daylight: number): void {
        this.outside.copy(color).multiplyScalar(0.5 + 1.1 * daylight);
    }

    /** How dark it is at a RENDER-space point: 0 outside (or on the mountain above), 1 deep in a tunnel. */
    darkness(x: number, y: number, z: number): number {
        const hit = this.gen.tunnelAt(this.origin.toWorldX(x), this.origin.toWorldZ(z));
        if (!hit || y > hit.floor + TunnelConfig.height) return 0;
        return 1 - daylightAt(hit.u - hit.spot.u0, hit.spot.u1 - hit.u);
    }

    /** Most lamps still burn; some stutter, some are dead. */
    private flicker(lamps: THREE.InstancedMesh, time: number): void {
        let changed = false;
        for (let i = 0; i < lamps.count; i++) {
            const k = i >> 1, row = i & 1;
            if (lampKind(k, row) !== 1) continue;
            lamps.setColorAt(i, _lamp.copy(LAMP_GLOW).multiplyScalar(stutter(k, row, time)));
            changed = true;
        }
        if (changed && lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
    }

    /** Floating-origin shift: move meshes and bodies with the world. */
    shift(dx: number, dz: number): void {
        for (const b of this.built.values()) {
            b.group.position.x -= dx;
            b.group.position.z -= dz;
            if (b.body) {
                const t = b.body.translation();
                b.body.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, false);
            }
        }
        // Positions in the shader list are render space too.
        for (const t of this.shaderList) { t.ax -= dx; t.az -= dz; }
        this.terrainMaterial.setTunnels(this.shaderList);
    }

    /**
     * Keep a chase camera inside the bore while the car (or the camera) is in a tunnel:
     * between the walls and under the arch. Positions are RENDER space; `cam` is changed in place.
     */
    confineCamera(cam: THREE.Vector3, target: THREE.Vector3): void {
        const o = this.origin;
        const cfg = TunnelConfig;
        let hit = this.gen.tunnelAt(o.toWorldX(target.x), o.toWorldZ(target.z));
        if (!hit || target.y > hit.floor + cfg.height + 2) {
            hit = this.gen.tunnelAt(o.toWorldX(cam.x), o.toWorldZ(cam.z));
            if (!hit || cam.y > hit.floor + cfg.height + 2) return;
        }
        const t = hit.spot;
        const rx = o.toWorldX(cam.x) - t.ax, rz = o.toWorldZ(cam.z) - t.az;
        const u = rx * t.dx + rz * t.dz;
        const { start, end } = tubeRange(t);
        if (u < start || u > end) return; // out in the open cut: nothing to hit
        const v = THREE.MathUtils.clamp(-rx * t.dz + rz * t.dx, -(cfg.halfWidth - 1), cfg.halfWidth - 1);
        const floor = floorAt(t, u);
        cam.x = o.toRenderX(t.ax + u * t.dx - v * t.dz);
        cam.z = o.toRenderZ(t.az + u * t.dz + v * t.dx);
        cam.y = THREE.MathUtils.clamp(cam.y, floor + 0.8, floor + archHeight(v) - 0.7);
    }

    dispose(): void {
        for (const b of [...this.built.values()]) this.remove(b);
        this.terrainMaterial.setTunnels([]);
    }

    private addMesh(spot: TunnelSpot): Built {
        const group = new THREE.Group();
        group.position.set(this.origin.toRenderX(spot.ax), 0, this.origin.toRenderZ(spot.az));
        const tube = new THREE.Mesh(buildTubeGeometry(spot), [tubeMaterial, roadMaterial, thingMaterial]);
        // Not a shadow caster: a double-sided tube shadowing itself shows stripy acne on the walls.
        // It still receives the mountain's shadow.
        tube.receiveShadow = true;
        group.add(tube);
        const lamps = this.makeLamps(spot);
        group.add(lamps);
        const front = portalGeometry(spot);
        const stone = new THREE.Mesh(front, PORTAL_STONE);
        stone.castShadow = stone.receiveShadow = true;
        group.add(stone);
        const { start, end } = tubeRange(spot);
        const turn = Math.atan2(-spot.dx, -spot.dz); // local x → the bore's sideways (v) axis
        const glows = [start + 0.3, end - 0.3].map((u) => {
            const g: Glow = new THREE.Mesh(glowGeometry, new THREE.MeshBasicMaterial({ fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
            g.rotation.y = turn;
            g.position.set(u * spot.dx, floorAt(spot, u), u * spot.dz);
            g.visible = false;
            group.add(g);
            return g;
        });
        for (const { u, side } of doors(spot)) {
            const sign = new THREE.Mesh(signGeometry, signMaterial), v = side * (TunnelConfig.halfWidth - 0.12);
            sign.position.set(u * spot.dx - v * spot.dz, floorAt(spot, u) + 2.72, u * spot.dz + v * spot.dx);
            sign.rotation.y = turn;
            group.add(sign);
        }
        this.scene.add(group);
        const b: Built = { spot, group, lamps, glows, portals: { vertices: front.getAttribute('position').array as Float32Array, indices: Uint32Array.from({ length: front.getAttribute('position').count }, (_, i) => i) } };
        this.built.set(spot.id, b);
        return b;
    }

    /** Two rows of strip lights along the ceiling (see `lampKind`). */
    private makeLamps(t: TunnelSpot): THREE.InstancedMesh {
        const count = Math.max(0, Math.floor((t.u1 - t.u0 - 2 * LAMP_INSET) / LAMP_STEP) + 1) * 2;
        const lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, Math.max(1, count));
        _q.setFromAxisAngle(UP, Math.atan2(t.dx, t.dz));
        for (let i = 0; i < count; i++) {
            const k = i >> 1, row = i & 1, u = t.u0 + LAMP_INSET + k * LAMP_STEP, v = row ? -LAMP_V : LAMP_V;
            _p.set(u * t.dx - v * t.dz, floorAt(t, u) + archHeight(v) - 0.12, u * t.dz + v * t.dx);
            lamps.setColorAt(i, lampKind(k, row) ? LAMP_GLOW : LAMP_DEAD);
            lamps.setMatrixAt(i, _m.compose(_p, _q, _s));
        }
        lamps.count = count;
        lamps.computeBoundingSphere();
        return lamps;
    }

    private addBody(b: Built): void {
        const t = b.spot;
        const body = this.physics.world.createRigidBody(
            RAPIER.RigidBodyDesc.fixed().setTranslation(b.group.position.x, 0, b.group.position.z));
        const tube = buildTubeCollider(t);
        this.physics.world.createCollider(RAPIER.ColliderDesc.trimesh(tube.vertices, tube.indices).setFriction(0.6), body);
        this.physics.world.createCollider(RAPIER.ColliderDesc.trimesh(b.portals.vertices, b.portals.indices).setFriction(0.6), body);
        const roof = buildRoofCollider(t, (x, z) => this.gen.height(x, z));
        if (roof) this.physics.world.createCollider(RAPIER.ColliderDesc.trimesh(roof.vertices, roof.indices).setFriction(0.9), body);
        b.body = body;
    }

    private removeBody(b: Built): void {
        if (b.body) this.physics.world.removeRigidBody(b.body);
        b.body = undefined;
    }

    private remove(b: Built): void {
        this.removeBody(b);
        this.scene.remove(b.group);
        for (const g of b.glows) g.material.dispose();
        for (const child of b.group.children) {
            if (child instanceof THREE.Mesh && ![lampGeometry, glowGeometry, signGeometry].includes(child.geometry)) child.geometry.dispose();
            if (child instanceof THREE.InstancedMesh) child.dispose();
        }
        this.built.delete(b.spot.id);
    }

    /** Hand the nearest drawn tunnels to the terrain shader, which cuts their portals open. */
    private updateShader(wx: number, wz: number): void {
        const list = [...this.built.values()]
            .map((b) => ({ b, d: distanceTo(b.spot, wx, wz) }))
            .sort((p, q) => p.d - q.d)
            .slice(0, MAX_SHADER_TUNNELS);
        this.shaderList = list.map(({ b }) => {
            const t = b.spot, { start, end } = tubeRange(t);
            return {
                ax: this.origin.toRenderX(t.ax), ay: t.ay, az: this.origin.toRenderZ(t.az), by: t.by,
                dx: t.dx, dz: t.dz, length: t.length, uStart: start, uEnd: end,
            };
        });
        this.terrainMaterial.setTunnels(this.shaderList);
    }
}

/** Horizontal distance from (x, z) to a tunnel's centre line. */
function distanceTo(t: TunnelSpot, x: number, z: number): number {
    const u = Math.min(t.length, Math.max(0, (x - t.ax) * t.dx + (z - t.az) * t.dz));
    return Math.hypot(x - (t.ax + u * t.dx), z - (t.az + u * t.dz));
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { TerrainMaterial, ShaderTunnel } from '@/world/TerrainMaterial';
import { MAX_SHADER_TUNNELS, RoadColors, RoadPaint } from '@/world/TerrainMaterial';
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
/** Concrete thickness of the portal collar, and how far back from each end it runs. */
const SHELL = 0.8;
const SHELL_LENGTH = 7;
/** Daylight reaches this far in from a portal (m). */
const DAYLIGHT_REACH = 22;
/** You can't see further than this along a bore (m): the far end only fades in, over SIGHT_FADE, as you near it. */
const SIGHT = 80;
const SIGHT_FADE = 40;
/** Over the bore the mountain surface is copied onto a "roof" collider on this grid. */
const ROOF_STEP_U = 4;
const ROOF_HALF_WIDTH = TunnelConfig.halfWidth + 6;
const ROOF_COLUMNS = 9;

// The open road's asphalt, at the average brightness of its grain (0.82 + 0.28 × about 0.5).
const asphalt = new THREE.Color().fromArray(RoadColors.asphalt).multiplyScalar(0.96);
const paint = (c: readonly number[], amount: number) => asphalt.clone().lerp(new THREE.Color().fromArray(c), amount);

const COLORS = {
    concrete: new THREE.Color(0x9c978c),
    lining: new THREE.Color(0x5c564b),
    grime: new THREE.Color(0x231f1a),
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
    indices: number[] = [];

    vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color): number {
        this.positions.push(x, y, z);
        this.normals.push(nx, ny, nz);
        this.colors.push(c.r, c.g, c.b);
        this.days.push(this.day);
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
        g.setIndex(this.indices);
        g.computeBoundingSphere();
        return g;
    }
}

/**
 * Render geometry for one tunnel, relative to its end A (x, z) with world Y:
 * the lined bore (walls, arch, a marked road) and a thick concrete collar at both portals.
 */
export function buildTubeGeometry(t: TunnelSpot): THREE.BufferGeometry {
    const m = new MeshBuilder();
    const { start, end } = tubeRange(t);
    const us = rings(start, end);
    // Local position of (u, v, height above floor).
    const at = (u: number, v: number, y: number): [number, number, number] =>
        [u * t.dx - v * t.dz, floorAt(t, u) + y, u * t.dz + v * t.dx];
    // Normal from the profile's (nv, ny) and an along-tunnel part.
    const dir = (nv: number, ny: number, nu = 0): [number, number, number] =>
        [nu * t.dx - nv * t.dz, ny, nu * t.dz + nv * t.dx];

    // A strip of the profile swept along `us`, one colour per segment.
    const sweep = (pts: ProfilePoint[], colorOf: (k: number) => THREE.Color, along = us, indoors = true) => {
        for (let k = 0; k + 1 < pts.length; k++) {
            const c = colorOf(k);
            let prev: [number, number] | null = null;
            for (const u of along) {
                m.day = indoors ? daylightAt(u - start, end - u) : 1;
                const p0 = pts[k], p1 = pts[k + 1];
                const a = m.vertex(...at(u, p0.v, p0.y), ...dir(p0.nv, p0.ny), c);
                const b = m.vertex(...at(u, p1.v, p1.y), ...dir(p1.nv, p1.ny), c);
                if (prev) m.quad(prev[0], a, b, prev[1]);
                prev = [a, b];
            }
        }
    };

    const inner = innerProfile();
    // The bottom 1.1 m of each wall is darker (road grime); the rest is dingy concrete.
    sweep(inner, (k) => (k === 0 || k === inner.length - 2 ? COLORS.grime : COLORS.lining));

    const roadStart = m.indices.length;
    // Road surface: a few centimetres over the physics floor so the cut's ground never shows through.
    const hw = TunnelConfig.halfWidth;
    // Lane lines where the main roads have them (edge lines 3.3–3.75 m out), shoulders beyond.
    const e0 = 3.3, e1 = 3.75;
    const bands: [number, number, THREE.Color][] = [
        [hw, e1, COLORS.asphalt], [e1, e0, COLORS.white], [e0, 0.1, COLORS.asphalt],
        [0.1, -0.1, COLORS.yellow], [-0.1, -e0, COLORS.asphalt], [-e0, -e1, COLORS.white], [-e1, -hw, COLORS.asphalt],
    ];
    for (const [v0, v1, c] of bands) {
        sweep([{ v: v0, y: 0.04, nv: 0, ny: 1 }, { v: v1, y: 0.04, nv: 0, ny: 1 }], () => c);
    }

    const roadEnd = m.indices.length;

    // Portal collars: an outer shell for the first and last few metres, and a face joining it to the lining.
    const outer = innerProfile(SHELL).map((p) => ({ ...p, nv: -p.nv, ny: -p.ny }));
    const shellLen = Math.min(SHELL_LENGTH, (end - start) / 2);
    sweep(outer, () => COLORS.concrete, [start, start + shellLen], false);
    sweep(outer, () => COLORS.concrete, [end - shellLen, end], false);
    m.day = 1;
    for (const [u, nu] of [[start, -1], [end, 1]] as const) {
        const n = dir(0, 0, nu);
        for (let k = 0; k + 1 < inner.length; k++) {
            const a = m.vertex(...at(u, inner[k].v, inner[k].y), ...n, COLORS.concrete);
            const b = m.vertex(...at(u, inner[k + 1].v, inner[k + 1].y), ...n, COLORS.concrete);
            const c = m.vertex(...at(u, outer[k + 1].v, outer[k + 1].y), ...n, COLORS.concrete);
            const d = m.vertex(...at(u, outer[k].v, outer[k].y), ...n, COLORS.concrete);
            m.quad(a, b, c, d);
        }
    }
    // Material 0: concrete. Material 1: the road.
    const g = m.geometry();
    g.addGroup(0, roadStart, 0);
    g.addGroup(roadStart, roadEnd - roadStart, 1);
    g.addGroup(roadEnd, m.indices.length - roadEnd, 0);
    return g;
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
    return { vertices, indices: new Uint32Array(idx) };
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

type Curtain = THREE.Mesh<THREE.ShapeGeometry, THREE.MeshBasicMaterial>;

interface Built {
    spot: TunnelSpot;
    group: THREE.Group;
    lamps: THREE.InstancedMesh;
    /** Walls of darkness up and down the bore from the camera. */
    curtains: Curtain[];
    body?: RAPIER.RigidBody;
}

const tubeMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.85, metalness: 0, side: THREE.DoubleSide,
});
// The road has the terrain's roughness, to match the road outside.
const roadMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });
/** Inside the rock there's no sun and hardly any sky light, only headlights. */
function shutOutDaylight(material: THREE.MeshStandardMaterial): void {
    material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float daylight;\nvarying float vDaylight;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvDaylight = daylight;');
        const sun = 'getDirectionalLightInfo( directionalLight, directLight );';
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vDaylight;')
            .replace('#include <lights_fragment_begin>',
                THREE.ShaderChunk.lights_fragment_begin.replace(sun, `${sun}\ndirectLight.color *= vDaylight;`))
            .replace('#include <lights_fragment_end>',
                '#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= mix(0.28, 1.0, vDaylight);');
    };
    material.customProgramCacheKey = () => 'tunnel-dark';
}
shutOutDaylight(tubeMaterial);
shutOutDaylight(roadMaterial);
// White: each lamp's own colour is set per instance (most are dead, a few flicker).
const lampMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
const LAMP_DEAD = new THREE.Color(0x0b0b0a);
const LAMP_SICKLY = new THREE.Color(0xffe27a);
const LAMP_RED = new THREE.Color(0xff2a10);
const _lamp = new THREE.Color();
/** The bore's cross-section (x = v, y = height; a hair bigger so no light leaks round it): hides the far end. */
const curtainGeometry = new THREE.ShapeGeometry(new THREE.Shape(innerProfile(0.1).map((p) => new THREE.Vector2(p.v, p.y - 0.1))));
const lampGeometry = new THREE.BoxGeometry(0.3, 0.08, 2.2);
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
        for (const b of this.built.values()) {
            this.flicker(b.lamps, time);
            this.drawCurtains(b, camera);
        }
        this.updateShader(wx, wz);
    }

    /**
     * Black out everything more than SIGHT along the bore, both ways, so the far portal's
     * daylight doesn't show through. Each curtain keeps its distance from the camera and
     * has faded away by the time it reaches its portal.
     */
    private drawCurtains(b: Built, camera: THREE.Vector3): void {
        const t = b.spot, { start, end } = tubeRange(t);
        const along = (camera.x - b.group.position.x) * t.dx + (camera.z - b.group.position.z) * t.dz;
        const from = THREE.MathUtils.clamp(along, start, end);
        // Short bores: scaled down so that from either mouth the other end is still hidden.
        const sight = Math.min(SIGHT, (end - start) * 0.55), fade = Math.min(SIGHT_FADE, (end - start) * 0.3);
        b.curtains.forEach((c, i) => {
            const way = i === 0 ? 1 : -1;
            const left = way > 0 ? end - from : from - start;
            c.material.opacity = THREE.MathUtils.smoothstep(left, sight, sight + fade);
            c.visible = c.material.opacity > 0;
            const u = from + way * sight;
            c.position.set(u * t.dx, floorAt(t, u), u * t.dz);
        });
    }

    /** How dark it is at a RENDER-space point: 0 outside (or on the mountain above), 1 deep in a tunnel. */
    darkness(x: number, y: number, z: number): number {
        const hit = this.gen.tunnelAt(this.origin.toWorldX(x), this.origin.toWorldZ(z));
        if (!hit || y > hit.floor + TunnelConfig.height) return 0;
        return 1 - daylightAt(hit.u - hit.spot.u0, hit.spot.u1 - hit.u);
    }

    /** One lamp in six still works, stuttering on its own rhythm; every other one of those is an emergency red. */
    private flicker(lamps: THREE.InstancedMesh, time: number): void {
        for (let i = 0; i < lamps.count; i += 6) {
            const t = time + i * 1.73;
            const stutter = Math.sin(t * 23) * Math.sin(t * 7.3) > -0.25 ? 1 : 0.05;
            const out = Math.sin(t * 0.9) > 0.75 ? 0.03 : 1; // now and then dark for a second
            lamps.setColorAt(i, _lamp.copy(i % 12 === 0 ? LAMP_RED : LAMP_SICKLY).multiplyScalar(stutter * out));
        }
        if (lamps.instanceColor) lamps.instanceColor.needsUpdate = true;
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
        const tube = new THREE.Mesh(buildTubeGeometry(spot), [tubeMaterial, roadMaterial]);
        // Not a shadow caster: a double-sided tube shadowing itself shows stripy acne on the walls.
        // It still receives the mountain's shadow.
        tube.receiveShadow = true;
        group.add(tube);
        const lamps = this.makeLamps(spot);
        group.add(lamps);
        const curtains = [0, 1].map(() => {
            const c: Curtain = new THREE.Mesh(curtainGeometry, new THREE.MeshBasicMaterial({
                color: 0x000000, fog: false, transparent: true, depthWrite: false, side: THREE.DoubleSide,
            }));
            c.rotation.y = Math.atan2(-spot.dx, -spot.dz); // local x → the bore's sideways (v) axis
            group.add(c);
            return c;
        });
        this.scene.add(group);
        const b: Built = { spot, group, lamps, curtains };
        this.built.set(spot.id, b);
        return b;
    }

    /** Two rows of strip lights along the ceiling , nearly all dead (see `flicker`). */
    private makeLamps(t: TunnelSpot): THREE.InstancedMesh {
        const spacing = 12, inset = 6, rowV = 2.6;
        const count = Math.max(0, Math.floor((t.u1 - t.u0 - 2 * inset) / spacing) + 1) * 2;
        const lamps = new THREE.InstancedMesh(lampGeometry, lampMaterial, Math.max(1, count));
        _q.setFromAxisAngle(UP, Math.atan2(t.dx, t.dz));
        let i = 0;
        for (let u = t.u0 + inset; u <= t.u1 - inset && i < count; u += spacing) {
            for (const v of [rowV, -rowV]) {
                _p.set(u * t.dx - v * t.dz, floorAt(t, u) + archHeight(v) - 0.06, u * t.dz + v * t.dx);
                lamps.setColorAt(i, LAMP_DEAD);
                lamps.setMatrixAt(i++, _m.compose(_p, _q, _s));
            }
        }
        lamps.count = i;
        lamps.computeBoundingSphere();
        return lamps;
    }

    private addBody(b: Built): void {
        const t = b.spot;
        const body = this.physics.world.createRigidBody(
            RAPIER.RigidBodyDesc.fixed().setTranslation(b.group.position.x, 0, b.group.position.z));
        const tube = buildTubeCollider(t);
        this.physics.world.createCollider(RAPIER.ColliderDesc.trimesh(tube.vertices, tube.indices).setFriction(0.6), body);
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
        for (const c of b.curtains) c.material.dispose();
        for (const child of b.group.children) {
            if (child instanceof THREE.Mesh && child.geometry !== lampGeometry && child.geometry !== curtainGeometry) child.geometry.dispose();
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

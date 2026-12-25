import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { hash01 } from '@/world/ColonyPlacement';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import { KERB_HEIGHT, TownLayoutConfig, townCrossings, townPavements, type Pavement } from '@/world/TownLayout';

/** Metres per repeat of the paving texture, and length of one uneven slab. */
const PAVING = 2.4, SLAB = 3;
/** Pieces of litter and fallen leaves per metre of kerb. */
const LITTER_PER_M = 0.3, LEAVES_PER_M = 1.6;

/**
 * What makes the start town's streets look lived in, then left: raised pavements with kerbs (solid),
 * zebra crossings, road signs, tyre marks, manhole covers, litter and leaves blown against the kerbs. Built once, in the town's
 * own frame (local x = across the avenue, z = along it), and seeded: everybody sees the same.
 * The height of the pavement for walking on it is TerrainGenerator.kerbAt.
 */
export class StreetDetails {
    private group = new THREE.Group();
    private body: RAPIER.RigidBody;
    private physics: PhysicsWorld;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private paving = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin) {
        this.physics = physics; this.gen = gen; this.origin = origin;
        const t = gen.town, pavements = townPavements(TownConfig.core);
        this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed()
            .setRotation({ x: 0, y: Math.sin(t.yaw / 2), z: 0, w: Math.cos(t.yaw / 2) }));
        this.group.name = 'streets';
        this.group.rotation.y = t.yaw;
        const rnd = (k: number, salt: number) => hash01(k, salt, 77, gen.seedHash);
        this.addPavements(pavements, rnd);
        this.addSigns();
        this.addRoadMarks(rnd);
        this.addCrossings();
        this.addLitter(pavements, rnd);
        scene.add(this.group);
        this.shift();
    }

    /** Floating-origin shift (and first placement). */
    shift(): void {
        const t = this.gen.town, x = this.origin.toRenderX(t.x), z = this.origin.toRenderZ(t.z);
        this.group.position.set(x, t.y, z);
        this.body.setTranslation({ x, y: t.y, z }, false);
    }

    /** Rain (0..1) darkens the paving and gives it a shine. */
    setWet(wet: number): void {
        this.paving.roughness = 0.92 - 0.45 * wet;
        this.paving.color.setScalar(1 - 0.4 * wet);
    }

    dispose(): void {
        this.group.removeFromParent();
        this.group.traverse((o) => {
            if (!(o instanceof THREE.Mesh)) return;
            o.geometry.dispose();
            const m = o.material as THREE.MeshStandardMaterial;
            m.map?.dispose(); m.normalMap?.dispose(); m.dispose();
            if (o instanceof THREE.InstancedMesh) o.dispose();
        });
        this.physics.world.removeRigidBody(this.body);
    }

    private addPavements(list: Pavement[], rnd: (k: number, salt: number) => number): void {
        const b = new Quads();
        list.forEach((p, i) => {
            const alongU = p.dir === 'u', from = alongU ? p.u0 : p.v0, to = alongU ? p.u1 : p.v1;
            const kerb = alongU ? (p.kerb < 0 ? p.v0 : p.v1) : (p.kerb < 0 ? p.u0 : p.u1), wide = alongU ? p.v1 - p.v0 : p.u1 - p.u0;
            // (along, in from the kerb, height) → local (x, y, z)
            const at = (a: number, w: number, y: number) => (alongU ? new THREE.Vector3(kerb - p.kerb * w, y, a) : new THREE.Vector3(a, y, kerb - p.kerb * w));
            const inward = at(0, 1, 0).sub(at(0, 0, 0)), out = inward.clone().negate(), along = at(1, 0, 0).sub(at(0, 0, 0));
            const n = Math.max(1, Math.round((to - from) / SLAB)), H = KERB_HEIGHT;
            // Slabs have sunk and tilted a little over the years.
            const sag = Array.from({ length: n + 1 }, (_, k) => -0.03 * rnd(i * 100 + k, 1));
            for (let k = 0; k < n; k++) {
                const a = from + ((to - from) * k) / n, c = from + ((to - from) * (k + 1)) / n, shade = 0.82 + 0.25 * rnd(i * 100 + k, 2);
                b.add([at(a, 0, -0.4), at(c, 0, -0.4), at(c, 0.02, H - 0.02), at(a, 0.02, H - 0.02)], out, shade * 1.05, a, 0, c - a, 0.5);
                b.add([at(a, 0.02, H - 0.02), at(c, 0.02, H - 0.02), at(c, 0.05, H), at(a, 0.05, H)], out.clone().add(UP), shade * 1.25, a, 0, c - a, 0.05);
                b.add([at(a, 0.05, H), at(c, 0.05, H), at(c, 0.18, H), at(a, 0.18, H)], UP, shade * 1.18, a, 0, c - a, 0.12);
                b.add([at(a, 0.18, H), at(c, 0.18, H), at(c, wide, H + sag[k + 1]), at(a, wide, H + sag[k])], UP, shade, a, 0.18, c - a, wide - 0.18);
                b.add([at(a, wide, H + sag[k]), at(c, wide, H + sag[k + 1]), at(c, wide, -0.4), at(a, wide, -0.4)], inward, shade * 0.9, a, 0, c - a, 0.5);
            }
            b.add([at(from, 0, -0.4), at(from, wide, -0.4), at(from, wide, H + sag[0]), at(from, 0, H)], along.clone().negate(), 0.95, 0, 0, wide, 0.5);
            b.add([at(to, 0, -0.4), at(to, wide, -0.4), at(to, wide, H + sag[n]), at(to, 0, H)], along, 0.95, 0, 0, wide, 0.5);
            const depth = 0.5;
            this.physics.world.createCollider(RAPIER.ColliderDesc.cuboid((p.v1 - p.v0) / 2, (H + depth) / 2, (p.u1 - p.u0) / 2)
                .setTranslation((p.v0 + p.v1) / 2, (H - depth) / 2, (p.u0 + p.u1) / 2).setFriction(0.8), this.body);
        });
        const loader = new THREE.TextureLoader(), dir = import.meta.env.BASE_URL + 'textures/';
        const load = (file: string, use: (t: THREE.Texture) => void) => loader.load(dir + file, (tex) => {
            tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
            tex.anisotropy = 4;
            use(tex);
            this.paving.needsUpdate = true;
        }, undefined, () => console.warn(`Street texture ${file} failed to load`));
        load('sidewalk-color.webp', (tex) => { tex.colorSpace = THREE.SRGBColorSpace; this.paving.map = tex; });
        load('sidewalk-normal.webp', (tex) => { this.paving.normalMap = tex; });
        this.add(b.geometry(), this.paving, false);
    }

    private add(geometry: THREE.BufferGeometry, material: THREE.Material, casts: boolean): THREE.Mesh {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        mesh.castShadow = casts;
        this.group.add(mesh);
        return mesh;
    }

    /** Stop signs (with the street's name) where the cross streets meet the avenue, speed limits and the way out of town. */
    private addSigns(): void {
        const plates = new Quads(), posts = new Quads();
        const post = (u: number, v: number, h: number) => {
            for (let k = 0; k < 4; k++) {
                const a = (k * Math.PI) / 2 + Math.PI / 4, c = a + Math.PI / 2, r = 0.045;
                const q = (ang: number, y: number) => new THREE.Vector3(v + Math.cos(ang) * r, y, u + Math.sin(ang) * r);
                posts.add([q(a, 0), q(c, 0), q(c, h), q(a, h)], new THREE.Vector3(Math.cos((a + c) / 2), 0, Math.sin((a + c) / 2)), 1, 0, 0, 1, 1);
            }
            this.physics.world.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, 0.05).setTranslation(v, h / 2, u), this.body);
        };
        /** A plate centred at height y whose face looks along (fu, fv); its back is bare metal. */
        const plate = (cell: SignCell, u: number, v: number, y: number, w: number, h: number, fu: number, fv: number, lean = 0) => {
            const face = new THREE.Vector3(fv, 0, fu), right = new THREE.Vector3(0, 1, 0).cross(face), up = new THREE.Vector3(0, 1, 0).addScaledVector(right, lean).normalize();
            right.crossVectors(up, face).normalize();
            const p = (sx: number, sy: number, off: number) => new THREE.Vector3(v, y, u).addScaledVector(right, (sx * w) / 2).addScaledVector(up, (sy * h) / 2).addScaledVector(face, off);
            plates.sign([p(-1, -1, 0.055), p(1, -1, 0.055), p(1, 1, 0.055), p(-1, 1, 0.055)], face, SIGN_CELLS[cell]);
            plates.sign([p(1, -1, 0.05), p(-1, -1, 0.05), p(-1, 1, 0.05), p(1, 1, 0.05)], face.clone().negate(), SIGN_CELLS[cell === 'stop' ? 'stopBack' : 'back']);
        };
        TownLayoutConfig.cross.forEach((at, i) => {
            for (const side of [-1, 1]) {
                const u = at - side * (TownLayoutConfig.streetHalfWidth + 0.9), v = side * 10.4;
                post(u, v, 2.95);
                plate('stop', u, v, 2.2, 0.76, 0.76, 0, side, 0.06 * side * (i ? 1 : -1));
                plate(i ? 'elm' : 'mill', u, v, 2.85, 1.0, 0.24, side, 0);
            }
        });
        for (const end of [-1, 1]) {
            post(end * 84, -end * 10.3, 2.5);
            plate('speed', end * 84, -end * 10.3, 2.05, 0.62, 0.78, end, 0, 0.09);
            post(end * 32, end * 10.3, 2.5);
            plate('evacuate', end * 32, end * 10.3, 2.1, 0.8, 0.8, -end, 0, -0.05);
        }
        const map = new THREE.CanvasTexture(drawSigns());
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 4;
        this.add(plates.geometry(), new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.55, metalness: 0.1 }), true);
        this.add(posts.geometry(), new THREE.MeshStandardMaterial({ color: 0x6d7072, roughness: 0.6, metalness: 0.5 }), true);
    }

    /** Zebra crossings in worn white paint, with a stop line before the ones over the avenue's side streets. */
    private addCrossings(): void {
        const b = new Quads(), STRIPE = 0.5, PITCH = 1;
        const stripe = (u0: number, u1: number, v0: number, v1: number) => {
            const p = (u: number, v: number) => new THREE.Vector3(v, 0.014, u);
            b.add([p(u0, v0), p(u1, v0), p(u1, v1), p(u0, v1)], UP, 1, u0, v0, u1 - u0, v1 - v0);
        };
        for (const c of townCrossings()) {
            const across = c.stripes === 'u' ? [c.v0, c.v1] : [c.u0, c.u1], n = Math.floor((across[1] - across[0] + PITCH - STRIPE) / PITCH);
            const first = (across[0] + across[1] - (n - 1) * PITCH - STRIPE) / 2;
            for (let k = 0; k < n; k++) {
                const a = first + k * PITCH;
                if (c.stripes === 'u') stripe(c.u0, c.u1, a, a + STRIPE); else stripe(a, a + STRIPE, c.v0, c.v1);
            }
        }
        const map = new THREE.CanvasTexture(drawWornPaint());
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8;
        this.add(b.geometry(), new THREE.MeshStandardMaterial({
            map, transparent: true, depthWrite: false, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
        }), false);
    }

    /** Tyre marks of cars that left in a hurry, and manhole covers. */
    private addRoadMarks(rnd: (k: number, salt: number) => number): void {
        const pos: number[] = [], col: number[] = [], index: number[] = [];
        const N = 14;
        for (let k = 0; k < 12; k++) {
            const u0 = -95 + 190 * rnd(k, 10), lane = (rnd(k, 11) < 0.5 ? -1 : 1) * (rnd(k, 12) < 0.5 ? 2.1 : 6.3), length = 9 + 16 * rnd(k, 13);
            const swerve = (rnd(k, 14) - 0.5) * 3.4, dark = 0.45 + 0.3 * rnd(k, 15);
            for (const wheel of [-0.78, 0.78]) {
                for (let i = 0; i <= N; i++) {
                    const f = i / N, u = u0 + (f - 0.5) * length, v = lane + wheel + swerve * f * f * f;
                    // Fades in as the wheels lock, and out where they let go.
                    const a = dark * Math.min(1, f * 4) * Math.min(1, (1 - f) * 6);
                    for (const [side, edge] of [[-0.11, 0], [0, 1], [0.11, 0]]) { pos.push(v + side, 0.018, u); col.push(0.012, 0.012, 0.013, a * edge); }
                    if (i === N) continue;
                    const b = pos.length / 3 - 3;
                    for (const s of [0, 1]) index.push(b + s, b + s + 3, b + s + 1, b + s + 1, b + s + 3, b + s + 4);
                }
            }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
        g.setIndex(index);
        const flat = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 };
        this.add(g, new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, depthWrite: false, roughness: 0.75, side: THREE.DoubleSide, ...flat }), false);

        const covers = new Quads();
        for (const [u, v] of [[-76, 3.1], [-31, -5.2], [6, 2.4], [39, -2.9], [81, 5.4], [-58, 27], [58, -29]]) {
            const r = 0.38, p = (x: number, z: number) => new THREE.Vector3(v + x * r, 0.02, u + z * r);
            covers.sign([p(-1, 1), p(1, 1), p(1, -1), p(-1, -1)], UP, SIGN_CELLS.stop);
        }
        const map = new THREE.CanvasTexture(drawManhole());
        map.colorSpace = THREE.SRGBColorSpace;
        map.repeat.set(4, 4); // (Quads.sign gives it the first cell of the sign sheet)
        map.wrapS = map.wrapT = THREE.RepeatWrapping;
        map.anisotropy = 4;
        this.add(covers.geometry(), new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, roughness: 0.5, metalness: 0.6, ...flat }), false);
    }

    /** Paper, boxes, cans and bottles, and dead leaves, most of it blown against the kerbs. */
    private addLitter(list: Pavement[], rnd: (k: number, salt: number) => number): void {
        const paper = new THREE.PlaneGeometry(0.21, 0.29, 2, 2).rotateX(-Math.PI / 2);
        const pp = paper.attributes.position;
        for (let i = 0; i < pp.count; i++) pp.setY(i, 0.012 + 0.05 * Math.abs(pp.getX(i) * 6) * (i % 2 ? 1 : 0.4)); // crumpled
        paper.computeVertexNormals();
        const kinds: { geometry: THREE.BufferGeometry; colors: number[]; share: number; casts: boolean; rough: number }[] = [
            { geometry: paper, colors: [0xcfcabb, 0xb9b3a0, 0xd8d6cc, 0x9f9a86], share: 0.52, casts: false, rough: 0.95 },
            { geometry: new THREE.CylinderGeometry(0.033, 0.033, 0.12, 8).rotateZ(Math.PI / 2).translate(0, 0.033, 0), colors: [0xa8322a, 0x3d5f94, 0xa5a7a8, 0x4f7a43], share: 0.24, casts: false, rough: 0.4 },
            { geometry: bottle(), colors: [0x39502c, 0x5b3d1f, 0x8fa39c], share: 0.12, casts: false, rough: 0.2 },
            { geometry: new THREE.BoxGeometry(0.46, 0.2, 0.34).translate(0, 0.1, 0), colors: [0x8a6b45, 0x77603f, 0x9a7b52], share: 0.12, casts: true, rough: 0.95 },
        ];
        const spots: { at: THREE.Vector3; r: (salt: number) => number }[] = [], leaves: typeof spots = [];
        let id = 0;
        for (const p of list) {
            const alongU = p.dir === 'u', from = alongU ? p.u0 : p.v0, to = alongU ? p.u1 : p.v1;
            const kerb = alongU ? (p.kerb < 0 ? p.v0 : p.v1) : (p.kerb < 0 ? p.u0 : p.u1);
            const place = (into: typeof spots, count: number, spread: number) => {
                for (let i = 0; i < count; i++) {
                    const k = id++, a = from + (to - from) * rnd(k, 20);
                    // In from the kerb: > 0 on the pavement, < 0 in the gutter, where most of it ends up.
                    const w = rnd(k, 21) < 0.62 ? -0.03 - spread * rnd(k, 22) ** 2 : 0.2 + 1.3 * rnd(k, 22), across = kerb - p.kerb * w, y = w > 0 ? KERB_HEIGHT : 0.004;
                    into.push({ at: alongU ? new THREE.Vector3(across, y, a) : new THREE.Vector3(a, y, across), r: (salt) => rnd(k, salt) });
                }
            };
            place(spots, Math.round((to - from) * LITTER_PER_M), 1.4);
            place(leaves, Math.round((to - from) * LEAVES_PER_M), 0.7);
        }
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), c = new THREE.Color();
        const scatter = (geometry: THREE.BufferGeometry, mine: typeof spots, colors: number[], casts: boolean, rough: number, size: number) => {
            const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshStandardMaterial({ roughness: rough, side: THREE.DoubleSide }), Math.max(1, mine.length));
            mine.forEach((p, i) => {
                q.setFromAxisAngle(UP, p.r(23) * Math.PI * 2);
                mesh.setMatrixAt(i, m.compose(p.at, q, s.setScalar(size * (0.8 + 0.5 * p.r(24)))));
                mesh.setColorAt(i, c.set(colors[Math.floor(p.r(25) * colors.length)]).multiplyScalar(0.55 + 0.4 * p.r(26)));
            });
            mesh.count = mine.length;
            mesh.receiveShadow = true;
            mesh.castShadow = casts;
            this.group.add(mesh);
        };
        let from = 0;
        for (const kind of kinds) {
            const to = from + kind.share;
            scatter(kind.geometry, spots.filter((p) => p.r(27) >= from && p.r(27) < to), kind.colors, kind.casts, kind.rough, 1);
            from = to;
        }
        scatter(leafGeometry(), leaves, [0x7a5a2c, 0x8f6a2f, 0x5f4424, 0x9a7a3a, 0x6d5a34], false, 0.9, 1);
    }
}

const UP = new THREE.Vector3(0, 1, 0);

/** Collects flat quads into one geometry. Corners go round the quad; each is turned to face `normal`. */
class Quads {
    private pos: number[] = [];
    private nrm: number[] = [];
    private uv: number[] = [];
    private col: number[] = [];

    /** Texture coordinates in metres: (along, across) from (a, w), `la` × `lw` big. */
    add(c: THREE.Vector3[], normal: THREE.Vector3, shade: number, a: number, w: number, la: number, lw: number): void {
        const t = PAVING;
        this.push(c, normal, [[a / t, w / t], [(a + la) / t, w / t], [(a + la) / t, (w + lw) / t], [a / t, (w + lw) / t]], shade);
    }

    /** A picture from the sign sheet: corners from bottom left, counter-clockwise. */
    sign(c: THREE.Vector3[], normal: THREE.Vector3, [col, row, w, h]: readonly number[]): void {
        const u0 = col / 4, u1 = (col + w) / 4, v1 = 1 - row / 4, v0 = 1 - (row + h) / 4;
        this.push(c, normal, [[u0, v0], [u1, v0], [u1, v1], [u0, v1]], 1);
    }

    private push(c: THREE.Vector3[], normal: THREE.Vector3, uv: number[][], shade: number): void {
        const n = normal.clone().normalize();
        const facing = _a.subVectors(c[1], c[0]).cross(_b.subVectors(c[2], c[0])).dot(n) > 0;
        for (const i of facing ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
            this.pos.push(c[i].x, c[i].y, c[i].z);
            this.nrm.push(n.x, n.y, n.z);
            this.uv.push(uv[i][0], uv[i][1]);
            this.col.push(shade, shade, shade);
        }
    }

    geometry(): THREE.BufferGeometry {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
        g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
        return g;
    }
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3();

/** A leaf: a pointed diamond, bent along its middle, about 9 cm long. */
export function leafGeometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.004, -0.05, 0.028, 0.016, 0, 0, 0.006, 0.05, -0.028, 0.02, 0.004], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0.5, 0, 1, 0.5, 0.5, 1, 0, 0.5], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    g.computeVertexNormals();
    return g;
}

/** A bottle on its side. */
function bottle(): THREE.BufferGeometry {
    const outline = [[0, 0], [0.034, 0], [0.034, 0.15], [0.013, 0.2], [0.013, 0.25], [0, 0.25]].map(([x, y]) => new THREE.Vector2(x, y));
    return new THREE.LatheGeometry(outline, 8).rotateZ(Math.PI / 2).translate(0.12, 0.034, 0);
}

type SignCell = 'stop' | 'speed' | 'evacuate' | 'elm' | 'mill' | 'back' | 'stopBack';
/** Where each picture is on the 4 × 4 sign sheet: column, row, width, height. */
const SIGN_CELLS: Record<SignCell, readonly [number, number, number, number]> = {
    stop: [0, 0, 1, 1], speed: [1, 0, 1, 1], evacuate: [2, 0, 1, 1], stopBack: [3, 0, 1, 1],
    elm: [0, 1, 2, 0.5], mill: [0, 1.5, 2, 0.5], back: [2.1, 1.1, 0.8, 0.8],
};

function drawSigns(): HTMLCanvasElement {
    const canvas = document.createElement('canvas'), S = 256;
    canvas.width = canvas.height = S * 4;
    const c = canvas.getContext('2d')!;
    const cell = (x: number, y: number, draw: () => void) => { c.save(); c.translate(x * S, y * S); draw(); c.restore(); };
    const text = (s: string, x: number, y: number, size: number, color: string) => {
        c.fillStyle = color; c.font = `bold ${size}px Arial, sans-serif`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(s, x, y);
    };
    const octagon = (r: number, color: string) => {
        c.beginPath();
        for (let k = 0; k < 8; k++) { const a = Math.PI / 8 + (k * Math.PI) / 4; c.lineTo(S / 2 + Math.cos(a) * r, S / 2 + Math.sin(a) * r); }
        c.closePath(); c.fillStyle = color; c.fill();
    };
    cell(0, 0, () => { octagon(134, '#d8d5cc'); octagon(124, '#9c231d'); text('STOP', S / 2, S / 2 + 4, 84, '#e4e1d8'); });
    cell(3, 0, () => octagon(134, '#77797a'));
    cell(1, 0, () => {
        c.fillStyle = '#d6d3c8'; c.fillRect(0, 0, S, S); c.strokeStyle = '#191919'; c.lineWidth = 8; c.strokeRect(12, 12, S - 24, S - 24);
        text('SPEED', S / 2, 48, 46, '#191919'); text('LIMIT', S / 2, 92, 46, '#191919'); text('25', S / 2, 178, 118, '#191919');
    });
    cell(2, 0, () => {
        c.fillStyle = '#d6d3c8'; c.fillRect(0, 0, S, S); c.beginPath(); c.arc(S / 2, S / 2, 118, 0, 7); c.fillStyle = '#1e4a86'; c.fill();
        text('EVACUATION', S / 2, 92, 32, '#e4e1d8'); text('ROUTE', S / 2, 130, 36, '#e4e1d8');
        c.beginPath(); c.moveTo(S / 2, 158); c.lineTo(S / 2 + 34, 196); c.lineTo(S / 2 - 34, 196); c.fill();
    });
    (['ELM STREET', 'MILL ROAD'] as const).forEach((name, i) => cell(0, 1 + i / 2, () => {
        c.fillStyle = '#235238'; c.fillRect(0, 0, S * 2, S / 2); c.strokeStyle = '#d3d6cd'; c.lineWidth = 6; c.strokeRect(8, 8, S * 2 - 16, S / 2 - 16);
        text(name, S, S / 4 + 3, 66, '#dfe2d8');
    }));
    cell(2, 1, () => { c.fillStyle = '#77797a'; c.fillRect(0, 0, S, S); });
    // Rust, dirt and scratches over all of it (only where there is a sign).
    c.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 900; i++) {
        const x = hash01(i, 1, 5, 9) * S * 4, y = hash01(i, 2, 5, 9) * S * 2, r = 2 + 13 * hash01(i, 3, 5, 9) ** 3;
        c.fillStyle = `rgba(${70 + 50 * hash01(i, 4, 5, 9)}, 42, 20, ${0.12 + 0.3 * hash01(i, 5, 5, 9)})`;
        c.beginPath(); c.ellipse(x, y, r, r * (1 + 2 * hash01(i, 6, 5, 9)), 0, 0, 7); c.fill();
    }
    return canvas;
}

/** White road paint, worn thin and chipped off in places. Repeats. */
function drawWornPaint(): HTMLCanvasElement {
    const canvas = document.createElement('canvas'), S = 512;
    canvas.width = canvas.height = S;
    const c = canvas.getContext('2d')!, r = (i: number, k: number) => hash01(i, k, 31, 5);
    c.fillStyle = 'rgba(205, 203, 194, 0.9)';
    c.fillRect(0, 0, S, S);
    c.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 2600; i++) {
        const big = i < 60, x = r(i, 1) * S, y = r(i, 2) * S, size = big ? 14 + 40 * r(i, 3) : 1 + 7 * r(i, 3) ** 3;
        c.fillStyle = `rgba(0, 0, 0, ${big ? 0.05 + 0.18 * r(i, 4) : 0.25 + 0.75 * r(i, 4)})`;
        for (const [dx, dy] of [[0, 0], [S, 0], [0, S], [-S, 0], [0, -S]]) {
            c.beginPath();
            c.ellipse(x + dx, y + dy, size, size * (0.4 + 0.6 * r(i, 5)), r(i, 6) * 3.1, 0, 7);
            c.fill();
        }
    }
    return canvas;
}

function drawManhole(): HTMLCanvasElement {
    const canvas = document.createElement('canvas'), S = 256;
    canvas.width = canvas.height = S;
    const c = canvas.getContext('2d')!, disc = (r: number, color: string) => { c.beginPath(); c.arc(S / 2, S / 2, r, 0, 7); c.fillStyle = color; c.fill(); };
    disc(127, '#1b1a19'); disc(116, '#4c4842'); disc(108, '#2a2826'); disc(103, '#47433d');
    c.globalCompositeOperation = 'source-atop';
    c.fillStyle = '#2c2a27';
    for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) if ((x + y) % 2 && Math.hypot(x * 16 - 120, y * 16 - 120) < 88) c.fillRect(x * 16 + 2, y * 16 + 2, 12, 12);
    return canvas;
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { plantShape } from '@/world/GroundPlants';
import type { Yard } from '@/world/SettlementPlan';
import type { Plot } from '@/world/TownLayout';

/** Metres per repeat of the paving texture. */
const PAVING = 2.4;
const FENCE = { height: 0.95, picket: 0.09, pitch: 0.17, section: 2.2 };

/** The three materials every yard is drawn with; made once, on first use. */
let shared: { slab: THREE.MeshStandardMaterial; wood: THREE.MeshStandardMaterial; green: THREE.MeshStandardMaterial } | null = null;
export function yardMaterials(): NonNullable<typeof shared> {
    if (shared) return shared;
    const slab = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
    const loader = new THREE.TextureLoader(), dir = import.meta.env.BASE_URL + 'textures/';
    const load = (file: string, use: (t: THREE.Texture) => void) => loader.load(dir + file, (t) => {
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = 4;
        use(t);
        slab.needsUpdate = true;
    }, undefined, () => console.warn(`Yard texture ${file} failed to load`));
    load('sidewalk-color.webp', (t) => { t.colorSpace = THREE.SRGBColorSpace; slab.map = t; });
    load('sidewalk-normal.webp', (t) => { slab.normalMap = t; });
    return shared = {
        slab,
        wood: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 }),
        green: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }),
    };
}

/** Collects the yards of one settlement into three meshes, in the settlement's own space. */
export class Yards {
    private parts: Record<'slab' | 'wood' | 'green', THREE.BufferGeometry[]> = { slab: [], wood: [], green: [] };
    /** Unbroken runs of fence: middle (u, v) in the settlement's frame and half-length along u. */
    readonly fences: { u: number; v: number; half: number }[] = [];
    private bush = plantShape('bush');

    /**
     * One home's yard: a path to the door, a driveway beside the house, a picket fence or a hedge
     * along the front, a mailbox and bushes under the windows. `at(u, v)`: settlement frame → local
     * x, z; `y`: the ground there; `turn`: the settlement's yaw. Fences are solid (added to `body`).
     */
    add(plot: Plot, yard: Yard, at: (u: number, v: number) => { x: number; z: number }, y: number, turn: number, physics: RAPIER.World, body: RAPIER.RigidBody): void {
        const { roll, depth, drive } = yard, f = plot.facing, half = plot.du / 2;
        const point = (a: number, b: number) => at(plot.u + a, plot.v + f * (plot.dv / 2 + b));
        let salt = 100;
        const rnd = () => roll(salt++);
        /** A box lying along `a` and `b` (sizes da × h × db, base at `base`). */
        const box = (into: 'slab' | 'wood', a: number, b: number, base: number, da: number, h: number, db: number, color: THREE.Color, lean = 0) => {
            const g = new THREE.BoxGeometry(db, h, da); // the settlement's frame: local x = across (v), z = along (u)
            if (into === 'slab') { // paving in metres on the top face
                const uv = g.attributes.uv, p = g.attributes.position;
                for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + b) / PAVING, (p.getZ(i) + a) / PAVING);
            }
            g.translate(0, h / 2, 0);
            if (lean) g.rotateX(lean);
            const c = point(a, b);
            g.rotateY(turn).translate(c.x, y + base, c.z);
            paint(g, color);
            this.parts[into].push(g);
        };

        const slab = _c.setScalar(0.8 + 0.25 * rnd()).clone();
        box('slab', 0, depth / 2, -0.12, 1.3, 0.16, depth + 0.1, slab);
        const back = 5 + 3 * rnd(), wide = yard.driveTo - yard.driveFrom;
        box('slab', drive * (yard.driveFrom + wide / 2), (depth - back) / 2, -0.12, wide, 0.155, depth + back + 0.1, slab.clone().multiplyScalar(0.9));

        const front = depth - 0.3, end = half + 0.1;
        const paintColor = new THREE.Color().setRGB(0.62, 0.6, 0.55).multiplyScalar(0.75 + 0.35 * rnd()), bare = new THREE.Color().setRGB(0.3, 0.26, 0.21);
        if (yard.border === 'fence') {
            for (const [from, to] of [[-end, -1.05], [1.05, end]]) {
                const n = Math.max(1, Math.round((to - from) / FENCE.section)), w = (to - from) / n;
                for (let k = 0; k <= n; k++) box('wood', from + k * w, front, -0.1, 0.1, FENCE.height + 0.18, 0.1, paintColor);
                let run: Yards['fences'][number] | null = null;
                for (let k = 0; k < n; k++) {
                    if (rnd() < 0.14) { run = null; continue; } // this stretch has fallen
                    if (run) { run.u += w / 2; run.half += w / 2; }
                    else this.fences.push(run = { u: plot.u + from + (k + 0.5) * w, v: plot.v + f * (plot.dv / 2 + front), half: w / 2 });
                    const mid = from + (k + 0.5) * w;
                    for (const h of [0.25, 0.68]) box('wood', mid, front + 0.03, h, w, 0.07, 0.035, paintColor);
                    for (let a = mid - w / 2 + 0.14; a < mid + w / 2 - 0.1; a += FENCE.pitch) {
                        if (rnd() < 0.07) continue;
                        box('wood', a, front + 0.06, 0.05, FENCE.picket, FENCE.height - 0.08 * rnd(), 0.02, rnd() < 0.2 ? bare : paintColor, rnd() < 0.06 ? 0.18 : 0);
                    }
                    const c = point(mid, front);
                    physics.createCollider(RAPIER.ColliderDesc.cuboid(0.05, FENCE.height / 2, w / 2).setTranslation(c.x, y + FENCE.height / 2, c.z)
                        .setRotation({ x: 0, y: Math.sin(turn / 2), z: 0, w: Math.cos(turn / 2) }).setFriction(0.4), body);
                }
            }
        }
        const plant = (a: number, b: number, size: number) => {
            const c = point(a, b), shade = 0.75 + 0.4 * rnd();
            const g = this.bush.clone().scale(size, size * 0.95, size).rotateY(rnd() * 6.28).translate(c.x, y - 0.03, c.z);
            paint(g, _c.setRGB(0.1 * shade, 0.16 * shade, 0.045 * shade));
            this.parts.green.push(g);
        };
        if (yard.border === 'hedge') for (let a = -end; a <= end; a += 0.36) if (Math.abs(a) > 1.2 && rnd() < 0.95) plant(a, front - 0.3 + 0.3 * rnd(), 1.3 + 0.35 * rnd());
        // Under the front windows.
        for (let a = -half + 0.7; a <= half - 0.7; a += 1.3) if (Math.abs(a) > 1.9 && rnd() < 0.55) plant(a, 0.75 + 0.3 * rnd(), 1.1 + 0.6 * rnd());

        // Mailbox by the path.
        const side = -drive * 1.55, tin = new THREE.Color().setHSL(rnd(), 0.25, 0.16);
        box('wood', side, depth - 0.05, -0.1, 0.09, 1.12, 0.09, bare);
        box('wood', side, depth - 0.05, 1.02, 0.17, 0.2, 0.42, tin);
    }

    /** The finished meshes; the caller owns (and disposes) their geometries. */
    meshes(): THREE.Mesh[] {
        const materials = yardMaterials(), out: THREE.Mesh[] = [];
        for (const key of ['slab', 'wood', 'green'] as const) {
            const list = this.parts[key];
            if (!list.length) continue;
            const merged = mergeGeometries(list, false)!;
            list.forEach((g) => g.dispose());
            const mesh = new THREE.Mesh(merged, materials[key]);
            mesh.receiveShadow = true;
            mesh.castShadow = key !== 'slab';
            out.push(mesh);
        }
        this.bush.dispose();
        return out;
    }
}

/** Multiply a geometry's vertex colours by `color` (white if it has none). */
export function paint(g: THREE.BufferGeometry, color: THREE.Color, only?: (i: number) => boolean): void {
    const n = g.attributes.position.count, old = g.attributes.color, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
        const on = !only || only(i);
        a[i * 3] = (old ? old.getX(i) : 1) * (on ? color.r : 1);
        a[i * 3 + 1] = (old ? old.getY(i) : 1) * (on ? color.g : 1);
        a[i * 3 + 2] = (old ? old.getZ(i) : 1) * (on ? color.b : 1);
    }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
}
const _c = new THREE.Color();

import * as THREE from 'three';
import { WIND_GLSL, windUniforms } from '@/environment/Wind';
import { hash01 } from '@/world/ColonyPlacement';
import { newTerrainSample, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { grassColor } from '@/world/TerrainPalette';

const TILE = 16;
const SPACING = 1.1;
/** Small things: not worth drawing further out than this (m), whatever the grass distance. */
const REACH = 48;
const PER_INSTANCE = 7; // x, y, z (world), rotation, scale, species, tint

type Species = 'weed' | 'bush' | 'stalks' | 'leaves';
const SPECIES: Species[] = ['weed', 'bush', 'stalks', 'leaves'];

/**
 * What grows and lies between the tall grass: broad-leaved weeds (thick along the edges of roads),
 * low bushes, dry seed stalks, and fallen leaves in the woods. Same scheme as Grass: seeded 16 m
 * tiles worked out a few per frame, one instanced mesh per species, no textures.
 */
export class GroundPlants {
    private radius: number;
    private tiles = new Map<string, Float32Array>();
    private wanted: string[] = [];
    private group = new THREE.Group();
    private material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
    private meshes: THREE.InstancedMesh[];
    private tileX = NaN;
    private tileZ = NaN;
    private dirty = true;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;

    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, radius: number) {
        this.gen = gen;
        this.origin = origin;
        this.radius = Math.min(REACH, radius);
        this.material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, windUniforms);
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\n${WIND_GLSL}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    #ifdef USE_INSTANCING
                        float bend = position.y * position.y * 0.12;
                        transformed.x += sin(uWindTime * 2.1 + instanceMatrix[3].x * 0.4 + instanceMatrix[3].z * 0.27) * bend;
                        float blow = windAt(instanceMatrix[3].xz) * min(bend, 0.12);
                        transformed += windLocal(instanceMatrix, uWindWay * blow * (1.7 + 0.8 * sin(uWindTime * 4.7 + instanceMatrix[3].x + instanceMatrix[3].z)));
                    #endif`);
            shader.fragmentShader = shader.fragmentShader
                // Lit alike on both sides, and hardly any ambient occlusion (see Grass).
                .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);')
                .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.a = 0.3;');
        };
        this.meshes = SPECIES.map((s) => this.mesh(plantShape(s), 256));
        this.group.name = 'ground plants';
        scene.add(this.group);
    }

    private mesh(geometry: THREE.BufferGeometry, capacity: number): THREE.InstancedMesh {
        const m = new THREE.InstancedMesh(geometry, this.material, capacity);
        m.frustumCulled = false;
        m.receiveShadow = true;
        m.count = 0;
        m.setColorAt(0, _c.set(1, 1, 1));
        this.group.add(m);
        return m;
    }

    setRadius(r: number): void {
        this.radius = Math.min(REACH, r);
        this.tileX = NaN;
    }

    shift(dx: number, dz: number): void {
        this.group.position.x -= dx;
        this.group.position.z -= dz;
    }

    /** Per frame, with the player's WORLD position. */
    update(worldX: number, worldZ: number): void {
        this.group.visible = this.radius > 0;
        if (!this.group.visible) return;
        const tx = Math.floor(worldX / TILE), tz = Math.floor(worldZ / TILE);
        if (tx !== this.tileX || tz !== this.tileZ) {
            this.tileX = tx;
            this.tileZ = tz;
            const r = Math.ceil(this.radius / TILE), list: { k: string; d: number }[] = [];
            for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) if (Math.hypot(dx, dz) <= r + 0.5) list.push({ k: `${tx + dx},${tz + dz}`, d: Math.hypot(dx, dz) });
            this.wanted = list.sort((a, b) => a.d - b.d).map((l) => l.k);
            const keep = new Set(this.wanted);
            for (const k of this.tiles.keys()) if (!keep.has(k)) this.tiles.delete(k);
            this.dirty = true;
        }
        let budget = 2;
        for (const k of this.wanted) {
            if (this.tiles.has(k)) continue;
            if (budget-- <= 0) break;
            const [x, z] = k.split(',').map(Number);
            this.tiles.set(k, this.buildTile(x, z));
            this.dirty = true;
        }
        if (this.dirty) this.rebuild();
    }

    private buildTile(tx: number, tz: number): Float32Array {
        const out: number[] = [], { gen } = this, s: TerrainSample = newTerrainSample(), n = { x: 0, y: 1, z: 0 };
        const cells = Math.round(TILE / SPACING);
        for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
            const r = (k: number) => hash01(tx * 131 + i, tz * 137 + j, 40 + k, gen.seedHash);
            const roll = r(2);
            if (roll > 0.6) continue; // never denser than this: skip the sampling
            const x = tx * TILE + (i + r(0)) * SPACING, z = tz * TILE + (j + r(1)) * SPACING;
            gen.sample(x, z, s);
            if (s.riverHalf > 0 && s.river < s.riverHalf + 9 && s.deck > 0) continue; // nothing grows through a bridge
            if (s.road > 0.25 || s.trail > 0.6 || s.height < gen.waterLevel(x, z) || gen.kerbAt(x, z) > 0) continue;
            gen.normal(x, z, n);
            if (n.y < 0.85) continue;
            const forest = gen.forest(x, z), verge = s.roadWidth > 0 && s.roadDistance < s.roadWidth + 6 ? 1 : 0;
            if (roll > 0.14 + 0.3 * verge + 0.3 * forest + 0.1 * s.town) continue;
            const pick = r(3);
            const kind = pick < 0.1 + 0.4 * forest + 0.15 * s.town ? 3 : pick < 0.88 ? (r(4) < 0.78 ? 0 : 1) : 2;
            out.push(x, s.height - 0.02, z, r(5) * Math.PI * 2, 0.65 + 0.7 * r(6), kind, gen.dryness(x, z, s.height, s.valley) * 0.7 + 0.3 * r(7));
        }
        return new Float32Array(out);
    }

    private rebuild(): void {
        this.dirty = false;
        this.group.position.set(0, 0, 0);
        const counts = SPECIES.map(() => 0);
        for (const t of this.tiles.values()) for (let i = 0; i < t.length; i += PER_INSTANCE) counts[t[i + 5]]++;
        counts.forEach((n, k) => {
            const old = this.meshes[k];
            if (old.instanceMatrix.count >= n) return;
            this.group.remove(old);
            old.dispose();
            this.meshes[k] = this.mesh(old.geometry, Math.ceil(n * 1.4));
        });
        const filled = SPECIES.map(() => 0);
        for (const t of this.tiles.values()) for (let i = 0; i < t.length; i += PER_INSTANCE) {
            const k = t[i + 5], at = filled[k]++;
            _p.set(this.origin.toRenderX(t[i]), t[i + 1], this.origin.toRenderZ(t[i + 2]));
            _q.setFromAxisAngle(_up, t[i + 3]);
            this.meshes[k].setMatrixAt(at, _m.compose(_p, _q, _s.setScalar(t[i + 4])));
            // Green ones a fresher green than the grass around them; leaves and stalks keep their own browns.
            if (k < 2) { grassColor(t[i + 6], _rgb); _c.setRGB(_rgb[0] * 0.75, _rgb[1] * 1.15, _rgb[2] * 0.8).multiplyScalar(1.5); }
            else _c.setScalar(0.75 + 0.5 * t[i + 6]);
            this.meshes[k].setColorAt(at, _c);
        }
        this.meshes.forEach((m, k) => {
            m.count = filled[k];
            m.instanceMatrix.needsUpdate = true;
            if (m.instanceColor) m.instanceColor.needsUpdate = true;
        });
    }
}

const _c = new THREE.Color(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
const _rgb: [number, number, number] = [0, 0, 0];

/** One species' model, a metre or less across, built from leaf blades: root → widest → tip, arching over. */
export function plantShape(species: Species): THREE.BufferGeometry {
    const pos: number[] = [], col: number[] = [];
    let salt = 0;
    const r = () => hash01(salt++, SPECIES.indexOf(species), 91, 7);
    /** A leaf from `base`, heading `turn`, `length` long, `width` wide, rising at `rise` (0 flat … 1 upright) and drooping at the tip. */
    const leaf = (base: THREE.Vector3, turn: number, length: number, width: number, rise: number, color: [number, number, number]) => {
        const dx = Math.cos(turn), dz = Math.sin(turn);
        const at = (f: number, side: number): [number, number, number] => {
            const out = length * f * (1 - 0.6 * rise), y = length * (rise * f - 0.45 * f * f * (1 - rise * 0.6));
            return [base.x + dx * out - dz * side, base.y + Math.max(0.01, y + 0.02), base.z + dz * out + dx * side];
        };
        const a = at(0, 0), l = at(0.5, -width / 2), k = at(0.55, 0), m = at(0.5, width / 2), t = at(1, 0);
        k[1] -= width * 0.18; // folded along the middle
        for (const [tri, shade] of [[[a, k, l], 0.8], [[a, m, k], 0.95], [[l, k, t], 1], [[k, m, t], 1.15]] as const) for (const p of tri) {
            pos.push(...p);
            const lit = shade * (p === a ? 0.6 : 1);
            col.push(color[0] * lit, color[1] * lit, color[2] * lit);
        }
    };
    const root = new THREE.Vector3();
    if (species === 'weed') for (let i = 0; i < 17; i++) leaf(root, i * 2.4 + r(), 0.2 + 0.22 * r(), 0.045 + 0.04 * r(), 0.4 + 0.5 * r(), [0.8, 0.8, 0.8]);
    if (species === 'bush') for (let i = 0; i < 34; i++) {
        const turn = r() * 6.28, h = 0.08 + 0.6 * r(), out = (0.36 - 0.6 * (h - 0.3) ** 2) * r();
        leaf(new THREE.Vector3(Math.cos(turn) * out, h, Math.sin(turn) * out), turn + r() - 0.5, 0.17 + 0.09 * r(), 0.08, 0.2 + 0.5 * r(), [0.72 + 0.4 * h, 0.72 + 0.4 * h, 0.72 + 0.3 * h]);
    }
    if (species === 'stalks') for (let i = 0; i < 7; i++) {
        const turn = r() * 6.28, h = 0.8 + 0.5 * r(), straw: [number, number, number] = [0.42, 0.3, 0.14];
        leaf(new THREE.Vector3(0.06 * Math.cos(turn), 0, 0.06 * Math.sin(turn)), turn, h, 0.012, 0.92, straw);
        const tip = new THREE.Vector3(Math.cos(turn) * (0.06 + h * 0.4), h * 0.62, Math.sin(turn) * (0.06 + h * 0.4));
        for (let k = 0; k < 3; k++) leaf(tip, turn + k * 2.1, 0.09, 0.03, 0.7, [0.3, 0.18, 0.08]);
    }
    if (species === 'leaves') for (let i = 0; i < 22; i++) {
        const turn = r() * 6.28, out = 0.75 * Math.sqrt(r()), c = r();
        leaf(new THREE.Vector3(Math.cos(turn) * out, 0.05 + 0.03 * r(), Math.sin(turn) * out), r() * 6.28, 0.11 + 0.07 * r(), 0.07, 0.1, [0.16 + 0.16 * c, 0.09 + 0.08 * c, 0.03 + 0.02 * c]);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    // Lit mostly like the ground they grow from, a little by which way each side of the clump faces.
    const nrm = pos.map((_, i) => (i % 3 === 1 ? 1 : pos[i] * 1.2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.normalizeNormals();
    return g;
}

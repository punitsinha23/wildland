import * as THREE from 'three';
import { WIND_GLSL, windUniforms } from '@/environment/Wind';
import { newTerrainSample, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { makeGrassClump } from '@/world/GrassBlades';
import { grassColor } from '@/world/TerrainPalette';

const TILE = 16;          // metres
const SPACING = 0.7;      // candidate grid inside a tile (dense — but only inside patches)
const PER_INSTANCE = 8;   // x, y, z (world), rotation, scale, r, g, b (linear tint)

/**
 * Patches of tall grass near the car — not a carpet. Clumps of thin blades grow only where
 * `TerrainGenerator.grassPatch` says so (≈ a quarter of the meadows, in clumps a few metres
 * to ~20 m across), on gentle grassy ground, coloured from the ground they grow out of.
 * Tiles of 16 m are generated a few per frame and cached; buffers are rebuilt only when the
 * set of tiles changes.
 */
export class Grass {
    radius: number;
    private tiles = new Map<string, Float32Array>();
    private wanted: string[] = [];
    private meshes: THREE.InstancedMesh[] = [];
    private geometries: THREE.BufferGeometry[];
    private material: THREE.MeshStandardMaterial;
    private group = new THREE.Group();
    private dirty = true;
    private tileX = NaN;
    private tileZ = NaN;
    private carX = 0;
    private carZ = 0;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    count = 0;

    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, radius: number) {
        this.gen = gen;
        this.origin = origin;
        this.radius = radius;
        this.geometries = [makeGrassClump(1), makeGrassClump(2, 20), makeGrassClump(3, 13)];
        this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, side: THREE.DoubleSide });
        this.material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, windUniforms);
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\nattribute vec2 side;\n${WIND_GLSL}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    #ifdef USE_INSTANCING
                        // Far blades would be thinner than a pixel and flicker: up to 4.5× as wide there.
                        float away = distance((modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz, cameraPosition);
                        transformed.xz += side * 3.5 * smoothstep(5.0, 45.0, away);
                        // Wind: bends with height along the blade; gusts roll across the field.
                        vec2 wp = instanceMatrix[3].xz;
                        float gust = 0.55 + 0.45 * sin(uWindTime * 0.7 + wp.x * 0.045 + wp.y * 0.03);
                        float t = uv.y * uv.y;
                        transformed.x += sin(uWindTime * 2.3 + wp.x * 0.35 + wp.y * 0.21) * 0.11 * t * gust + 0.08 * t * gust;
                        transformed.z += cos(uWindTime * 1.9 + wp.y * 0.33) * 0.06 * t * gust;
                        // A storm lays it flat, in waves.
                        float blow = windAt(wp) * t;
                        transformed += windLocal(instanceMatrix, uWindWay * blow * (0.26 + 0.09 * sin(uWindTime * 4.3 + wp.x * 0.9 + wp.y * 0.7)));
                        transformed.y -= 0.1 * blow;
                    #endif`);
            // Double-sided blades: don't flip the normal on the back side (that turns them black);
            // both sides are lit like the ground they grow from.
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal = normalize(vNormal);')
                // Not a see-through value: it tells the ambient occlusion to go easy here (thin blades turn into black specks).
                .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.a = 0.2;');
        };
        this.geometries.forEach((g) => {
            const m = new THREE.InstancedMesh(g, this.material, 256);
            m.frustumCulled = false;
            m.receiveShadow = true;
            m.count = 0;
            m.setColorAt(0, new THREE.Color());
            this.meshes.push(m);
            this.group.add(m);
        });
        this.group.name = 'grass';
        scene.add(this.group);
    }

    /** Per frame, with the car's WORLD position. */
    update(worldX: number, worldZ: number): void {
        this.group.visible = this.radius > 0;
        if (!this.group.visible) return;
        this.carX = worldX;
        this.carZ = worldZ;
        const tx = Math.floor(worldX / TILE), tz = Math.floor(worldZ / TILE);
        if (tx !== this.tileX || tz !== this.tileZ) {
            this.tileX = tx;
            this.tileZ = tz;
            this.refreshWanted();
            this.dirty = true;
        }
        // Generate a few missing tiles per frame (nearest first).
        let budget = 3;
        for (const k of this.wanted) {
            if (this.tiles.has(k)) continue;
            if (budget-- <= 0) break;
            const [x, z] = k.split(',').map(Number);
            this.tiles.set(k, this.buildTile(x, z));
            this.dirty = true;
        }
        if (this.dirty) this.rebuild();
    }

    setRadius(r: number): void {
        this.radius = r;
        this.tileX = NaN;
    }

    shift(dx: number, dz: number): void {
        this.group.position.x -= dx;
        this.group.position.z -= dz;
    }

    private refreshWanted(): void {
        const r = Math.ceil(this.radius / TILE) + 1;
        const list: { k: string; d: number }[] = [];
        for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
            const d = Math.hypot(dx, dz) * TILE;
            if (d <= this.radius + TILE) list.push({ k: `${this.tileX + dx},${this.tileZ + dz}`, d });
        }
        list.sort((a, b) => a.d - b.d);
        this.wanted = list.map((l) => l.k);
        const keep = new Set(this.wanted);
        for (const k of this.tiles.keys()) if (!keep.has(k)) this.tiles.delete(k);
    }

    private buildTile(tx: number, tz: number): Float32Array {
        const out: number[] = [];
    const s: TerrainSample = newTerrainSample();
        const n = { x: 0, y: 1, z: 0 };
        const w = { grass: 0, dirt: 0, rock: 0, mud: 0 };
        const rgb: [number, number, number] = [0, 0, 0];
        const cells = Math.round(TILE / SPACING);
        for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
            const r = (k: number) => hash(tx * 131 + i, tz * 137 + j, k);
            const x = tx * TILE + (i + r(0)) * SPACING;
            const z = tz * TILE + (j + r(1)) * SPACING;
            // Cheap test first: most of the meadow has no tall grass.
            const patch = this.gen.grassPatch(x, z);
            if (patch <= 0 || r(2) > patch || this.gen.kerbAt(x, z) > 0) continue;
            this.gen.sample(x, z, s);
            if (s.riverHalf > 0 && s.river < s.riverHalf + 9 && s.deck > 0) continue; // nothing grows through a bridge
            if (s.height < this.gen.waterLevel(x, z)) continue; // no grass on a lake bed
            this.gen.normal(x, z, n);
            this.gen.surfaceWeightsFrom(s, n.y, x, z, w);
            if (w.grass < 0.6 || n.y < 0.9 || s.trail > 0.05) continue;
            // Taller in the middle of a patch, shorter at its edges.
            const scale = (0.35 + 0.45 * patch) * (0.75 + r(3) * 0.5);
            grassColor(this.gen.dryness(x, z, s.height, s.valley), rgb);
            out.push(x, s.height - 0.03, z, r(4) * Math.PI * 2, scale, rgb[0], rgb[1], rgb[2]);
        }
        return new Float32Array(out);
    }

    private rebuild(): void {
        this.dirty = false;
        this.group.position.set(0, 0, 0);
        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), sc = new THREE.Vector3();
        const up = new THREE.Vector3(0, 1, 0);
        const col = new THREE.Color();
        const variants = this.meshes.length;
        const counts = new Array(variants).fill(0);
        // Grow meshes first if needed (count instances per variant).
        const plan: { t: Float32Array; i: number; v: number; fade: number }[] = [];
        for (const k of this.wanted) {
            const t = this.tiles.get(k);
            if (!t) continue;
            for (let i = 0; i < t.length; i += PER_INSTANCE) {
                const d = Math.hypot(t[i] - this.carX, t[i + 2] - this.carZ);
                if (d > this.radius) continue;
                const v = Math.floor(((t[i + 3] / (Math.PI * 2)) * 7.31) % 1 * variants);
                plan.push({ t, i, v, fade: Math.min(1, (this.radius - d) / (this.radius * 0.3)) });
                counts[v]++;
            }
        }
        counts.forEach((n, v) => {
            if (this.meshes[v].instanceMatrix.count < n) {
                const bigger = new THREE.InstancedMesh(this.geometries[v], this.material, Math.ceil(n * 1.4));
                bigger.frustumCulled = false;
                bigger.receiveShadow = true;
                bigger.setColorAt(0, col);
                this.group.remove(this.meshes[v]);
                this.meshes[v].dispose();
                this.group.add(bigger);
                this.meshes[v] = bigger;
            }
        });
        const filled = new Array(variants).fill(0);
        for (const e of plan) {
            const { t, i } = e;
            const mesh = this.meshes[e.v];
            const k = filled[e.v]++;
            p.set(this.origin.toRenderX(t[i]), t[i + 1], this.origin.toRenderZ(t[i + 2]));
            q.setFromAxisAngle(up, t[i + 3]);
            const s = t[i + 4] * e.fade;          // shrink towards the edge: no hard line
            sc.set(s * 1.4, s, s * 1.4);
            mesh.setMatrixAt(k, m.compose(p, q, sc));
            mesh.setColorAt(k, col.setRGB(t[i + 5] * 1.15, t[i + 6] * 1.15, t[i + 7] * 1.15));
        }
        this.count = 0;
        this.meshes.forEach((mesh, v) => {
            mesh.count = filled[v];
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            this.count += filled[v];
        });
    }
}

function hash(a: number, b: number, c: number): number {
    let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c + 1, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

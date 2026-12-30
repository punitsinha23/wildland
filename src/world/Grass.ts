import * as THREE from 'three';
import { WIND_GLSL, windUniforms } from '@/environment/Wind';
import { showInstances } from '@/render/Instances';
import { GRASS_STRIDE, GROUND_TILE as TILE, type TileSource } from '@/world/GroundTiles';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { makeGrassClump } from '@/world/GrassBlades';

/** Tiles asked of the workers at once: more would only be out of date by the time they're done. */
const AT_ONCE = 6;

/**
 * Patches of tall grass near the car — not a carpet. Clumps of thin blades grow only where
 * `TerrainGenerator.grassPatch` says so (≈ a quarter of the meadows, in clumps a few metres
 * to ~20 m across), on gentle grassy ground, coloured from the ground they grow out of.
 * Tiles of 16 m are worked out by the terrain workers (GroundTiles) and cached; buffers are rebuilt only when the
 * set of tiles changes.
 */
export class Grass {
    radius: number;
    private tiles = new Map<string, Float32Array>();
    private asked = new Set<string>();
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
    private source: TileSource;
    private origin: FloatingOrigin;
    count = 0;

    constructor(scene: THREE.Scene, source: TileSource, origin: FloatingOrigin, radius: number) {
        this.source = source;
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
        this.meshes = this.geometries.map((g) => {
            const m = new THREE.InstancedMesh(g, this.material, 256);
            m.frustumCulled = false;
            m.receiveShadow = true;
            m.count = 0;
            m.setColorAt(0, new THREE.Color());
            this.group.add(m);
            return m;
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
        // Have the missing tiles worked out, nearest first.
        for (const k of this.wanted) {
            if (this.asked.size >= AT_ONCE) break;
            if (this.tiles.has(k) || this.asked.has(k)) continue;
            const [x, z] = k.split(',').map(Number);
            this.asked.add(k);
            this.source.requestTile('grass', x, z, ({ arrays }) => {
                this.asked.delete(k);
                this.tiles.set(k, arrays[0] as Float32Array); // (dropped again at the next step if it's out of range by now)
                if (arrays[0].length) this.dirty = true;
            });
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

    /** Put every clump in range into the instanced meshes. Written straight into their arrays: there are thousands. */
    private rebuild(): void {
        this.dirty = false;
        this.group.position.set(0, 0, 0);
        const variants = this.meshes.length, { radius, carX, carZ } = this, r2 = radius * radius;
        const variant = (turn: number) => Math.floor(((turn / (Math.PI * 2)) * 7.31) % 1 * variants);
        const list = this.wanted.map((k) => this.tiles.get(k)).filter((t) => t?.length) as Float32Array[];
        const counts = new Array<number>(variants).fill(0);
        const near = (t: Float32Array, i: number) => (t[i] - carX) ** 2 + (t[i + 2] - carZ) ** 2;
        for (const t of list) for (let i = 0; i < t.length; i += GRASS_STRIDE) if (near(t, i) <= r2) counts[variant(t[i + 3])]++;
        counts.forEach((n, v) => { // grow meshes first if needed
            if (this.meshes[v].instanceMatrix.count >= n) return;
            const bigger = new THREE.InstancedMesh(this.geometries[v], this.material, Math.ceil(n * 1.4));
            bigger.frustumCulled = false;
            bigger.receiveShadow = true;
            bigger.setColorAt(0, new THREE.Color());
            this.group.remove(this.meshes[v]);
            this.meshes[v].dispose();
            this.group.add(bigger);
            this.meshes[v] = bigger;
        });
        const filled = new Array<number>(variants).fill(0), ox = this.origin.toRenderX(0), oz = this.origin.toRenderZ(0);
        for (const t of list) for (let i = 0; i < t.length; i += GRASS_STRIDE) {
            const d2 = near(t, i);
            if (d2 > r2) continue;
            const turn = t[i + 3], mesh = this.meshes[variant(turn)], at = filled[variant(turn)]++;
            const s = t[i + 4] * Math.min(1, (radius - Math.sqrt(d2)) / (radius * 0.3)); // shrink towards the edge: no hard line
            const m = mesh.instanceMatrix.array as Float32Array, c = mesh.instanceColor!.array as Float32Array, o = at * 16;
            const cos = Math.cos(turn) * s * 1.4, sin = Math.sin(turn) * s * 1.4;
            m[o] = cos; m[o + 1] = 0; m[o + 2] = -sin; m[o + 3] = 0;
            m[o + 4] = 0; m[o + 5] = s; m[o + 6] = 0; m[o + 7] = 0;
            m[o + 8] = sin; m[o + 9] = 0; m[o + 10] = cos; m[o + 11] = 0;
            m[o + 12] = t[i] + ox; m[o + 13] = t[i + 1]; m[o + 14] = t[i + 2] + oz; m[o + 15] = 1;
            for (let k = 0; k < 3; k++) c[at * 3 + k] = t[i + 5 + k] * 1.15;
        }
        this.count = filled.reduce((a, b) => a + b, 0);
        this.meshes.forEach((mesh, v) => showInstances(mesh, filled[v]));
    }
}

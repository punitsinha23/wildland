import * as THREE from 'three';
import type { VegetationAsset } from '@/world/VegetationAssets';
import { VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { Palette } from '@/world/TerrainPalette';

interface ChunkVeg { cx: number; cz: number; data: Float32Array }

export interface VegetationOptions {
    /** Trees are drawn out to this many chunks (Chebyshev) from the car. */
    treeRadius: number;
    /** Full-detail models within this ring; cheap stand-ins beyond. */
    detailRing: number;
    /** 0..1 fraction of trees kept. */
    treeDensity: number;
    castShadows: boolean;
}

/**
 * Draws every tree, rock and log near the car with one InstancedMesh per model, for the
 * whole world at once (≈20 draw calls in total). Instance lists are rebuilt only when
 * the set of chunks or the car's chunk changes, never per frame.
 *
 * Near the car each tree uses one of the pack's full models; further out a light
 * stand-in (≈70–190 triangles) of the same kind and colour.
 */
export class Vegetation {
    readonly options: VegetationOptions;
    private chunks = new Map<string, ChunkVeg>();
    /**
     * One instanced mesh per model, and per near / far: the same model can be used both close
     * up and far away, but only the near copies cast shadows (the sun's shadow box only covers
     * ~60 m round the truck, so drawing every far tree into it was wasted work).
     */
    private meshes = new Map<string, THREE.InstancedMesh>();
    private near: Record<number, VegetationAsset[]>;
    private far: Record<number, VegetationAsset | null>;
    private windMaterial: THREE.MeshStandardMaterial;
    private solidMaterial: THREE.MeshStandardMaterial;
    private rockMaterial: THREE.MeshStandardMaterial;
    private wind = { uTime: { value: 0 } };
    private fill = { value: 0.13 };
    private dirty = true;
    private sinceRebuild = 0;
    private centerX = NaN;
    private centerZ = NaN;
    private group = new THREE.Group();
    private chunkSize: number;
    private origin: FloatingOrigin;
    instances = 0;

    constructor(scene: THREE.Scene, assets: VegetationAsset[], origin: FloatingOrigin, chunkSize: number, options: VegetationOptions) {
        this.origin = origin;
        this.chunkSize = chunkSize;
        this.options = options;
        const byKind = (k: string) => assets.filter((a) => a.kind === k);
        const cheapest = (list: VegetationAsset[]) => list.length ? list.reduce((a, b) => (a.tris <= b.tris ? a : b)) : null;
        this.near = {
            [VegCategory.Broadleaf]: byKind('tree'),
            [VegCategory.Conifer]: byKind('conifer'),
            [VegCategory.Bare]: byKind('bare'),
            [VegCategory.Rock]: byKind('rock'),
            [VegCategory.Log]: [...byKind('log'), ...byKind('stump')],
        };
        this.far = {
            [VegCategory.Broadleaf]: cheapest(byKind('tree')),
            [VegCategory.Conifer]: cheapest(byKind('conifer')),
            [VegCategory.Bare]: null,                 // too thin to see far away
            [VegCategory.Rock]: cheapest(byKind('rock')),
            [VegCategory.Log]: null,
        };

        const base = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true });

        // Logs and stumps: plain.
        this.solidMaterial = base.clone();

        // Rocks: moss creeps over the faces that point up.
        this.rockMaterial = base.clone();
        this.rockMaterial.onBeforeCompile = (shader) => {
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nvarying float vUp;')
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    #ifdef USE_INSTANCING
                        vUp = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal).y;
                    #else
                        vUp = normalize(mat3(modelMatrix) * objectNormal).y;
                    #endif`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nvarying float vUp;')
                .replace('#include <color_fragment>', `#include <color_fragment>
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(${Palette.moss.map((c) => c.toFixed(4)).join(', ')}), smoothstep(0.55, 0.92, vUp) * 0.6);`);
        };

        // Trees: wind sway, darker low down / lighter at the crown, and a little fill light
        // inside the canopy so the undersides aren't pitch black.
        this.windMaterial = base.clone();
        this.windMaterial.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = this.wind.uTime;
            shader.uniforms.uFill = this.fill;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nuniform float uTime;\nvarying float vH;')
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    vH = transformed.y;
                    #ifdef USE_INSTANCING
                        // Sway grows with height (models are 1 unit tall); phase from the tree's position.
                        float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23;
                        float sway = transformed.y * transformed.y * 0.018;
                        transformed.x += sin(uTime * 1.3 + phase) * sway;
                        transformed.z += cos(uTime * 1.1 + phase * 1.3) * sway * 0.7;
                    #endif`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nuniform float uFill;\nvarying float vH;')
                .replace('#include <color_fragment>', `#include <color_fragment>
                    diffuseColor.rgb *= mix(0.72, 1.12, smoothstep(0.05, 0.95, vH));`)
                .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                    totalEmissiveRadiance += diffuseColor.rgb * uFill;`);
        };
        this.group.name = 'vegetation';
        scene.add(this.group);
    }

    /** From ChunkManager: a chunk's vegetation arrived (or was unloaded when data is null). */
    setChunk(cx: number, cz: number, data: Float32Array | null): void {
        const k = cx + ',' + cz;
        if (data) this.chunks.set(k, { cx, cz, data });
        else this.chunks.delete(k);
        this.dirty = true;
    }

    /** Per frame. `worldX/Z` is the car's world position. */
    update(dt: number, worldX: number, worldZ: number): void {
        this.wind.uTime.value += dt;
        const ccx = Math.floor(worldX / this.chunkSize), ccz = Math.floor(worldZ / this.chunkSize);
        if (ccx !== this.centerX || ccz !== this.centerZ) {
            this.centerX = ccx;
            this.centerZ = ccz;
            this.dirty = true;
        }
        this.sinceRebuild += dt;
        // Chunks stream in a few per frame: batch the rebuilds.
        if (this.dirty && this.sinceRebuild > 0.2) this.rebuild();
    }

    /** Canopy fill light follows daylight (otherwise trees would glow at night). */
    setDaylight(daylight: number): void {
        this.fill.value = 0.01 + 0.12 * daylight;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        this.group.position.x -= dx;
        this.group.position.z -= dz;
    }

    setOptions(o: Partial<VegetationOptions>): void {
        Object.assign(this.options, o);
        this.dirty = true;
        this.sinceRebuild = Infinity;
    }

    private rebuild(): void {
        this.dirty = false;
        this.sinceRebuild = 0;
        const o = this.options;
        // Instances are placed relative to the current render origin; the group's own offset is reset.
        this.group.position.set(0, 0, 0);

        const lists = new Map<string, { asset: VegetationAsset; near: boolean; l: number[] }>();
        const add = (a: VegetationAsset, near: boolean, i: number, data: Float32Array, baseX: number, baseZ: number) => {
            const key = `${a.name}|${near ? 'near' : 'far'}`;
            let e = lists.get(key);
            if (!e) { e = { asset: a, near, l: [] }; lists.set(key, e); }
            e.l.push(baseX + data[i + 2], data[i + 3], baseZ + data[i + 4], data[i + 5], data[i + 6], data[i + 1]);
        };
        for (const c of this.chunks.values()) {
            const ring = Math.max(Math.abs(c.cx - this.centerX), Math.abs(c.cz - this.centerZ));
            if (ring > o.treeRadius) continue;
            const detail = ring <= o.detailRing;
            const baseX = this.origin.toRenderX(c.cx * this.chunkSize);
            const baseZ = this.origin.toRenderZ(c.cz * this.chunkSize);
            const d = c.data;
            for (let i = 0; i < d.length; i += VEG_STRIDE) {
                const cat = d[i];
                const isTree = cat <= VegCategory.Bare;
                if (isTree && d[i + 7] > o.treeDensity) continue;
                let asset: VegetationAsset | null;
                if (detail) {
                    const variants = this.near[cat];
                    asset = variants.length ? variants[Math.min(variants.length - 1, Math.floor(d[i + 1] * variants.length))] : null;
                } else {
                    asset = this.far[cat];
                    if (cat === VegCategory.Rock && d[i + 6] < 1.2) asset = null; // small far rocks: invisible anyway
                }
                if (asset) add(asset, detail, i, d, baseX, baseZ);
            }
        }

        const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
        const up = new THREE.Vector3(0, 1, 0);
        const tint = new THREE.Color();
        this.instances = 0;
        for (const mesh of this.meshes.values()) mesh.count = 0;
        for (const [key, { asset, near, l }] of lists) {
            const count = l.length / 6;
            const mesh = this.meshFor(key, asset, near, count);
            for (let k = 0; k < count; k++) {
                const j = k * 6;
                p.set(l[j], l[j + 1], l[j + 2]);
                q.setFromAxisAngle(up, l[j + 3]);
                s.setScalar(l[j + 4]);
                mesh.setMatrixAt(k, m.compose(p, q, s));
                // A little colour variation so a forest isn't a wall of clones.
                const v = 0.86 + l[j + 5] * 0.24;
                mesh.setColorAt(k, tint.setRGB(v, v * (0.97 + l[j + 5] * 0.05), v));
            }
            mesh.count = count;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
            this.instances += count;
        }
    }

    /** The instanced mesh for a model, grown to hold at least `count` instances. */
    private meshFor(key: string, asset: VegetationAsset, near: boolean, count: number): THREE.InstancedMesh {
        const casts = this.options.castShadows && near && asset.kind !== 'rock';
        let mesh = this.meshes.get(key);
        if (mesh && mesh.instanceMatrix.count >= count) {
            mesh.castShadow = casts;
            return mesh;
        }
        const capacity = Math.max(64, Math.ceil(count * 1.5));
        const isTree = asset.kind === 'tree' || asset.kind === 'conifer' || asset.kind === 'bare';
        const material = isTree ? this.windMaterial : asset.kind === 'rock' ? this.rockMaterial : this.solidMaterial;
        const next = new THREE.InstancedMesh(asset.geometry, material, capacity);
        next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        next.setColorAt(0, new THREE.Color(1, 1, 1)); // allocate instanceColor
        next.frustumCulled = false;                    // spans the whole loaded area
        next.receiveShadow = true;
        next.castShadow = casts;
        next.name = key;
        if (mesh) { this.group.remove(mesh); mesh.dispose(); }
        this.group.add(next);
        this.meshes.set(key, next);
        return next;
    }
}

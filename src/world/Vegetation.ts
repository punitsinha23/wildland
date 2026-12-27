import * as THREE from 'three';
import { WIND_GLSL, windUniforms } from '@/environment/Wind';
import type { VegetationAsset, VegetationPart } from '@/world/VegetationAssets';
import { VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { logPieces } from '@/physics/LogShapes';
import { Palette } from '@/world/TerrainPalette';
import { CROWN_LIGHT, DYING_COLOR, LEAF_CUT, TIRED_LEAVES, TreeImposters } from '@/world/TreeImposters';

/** Trees and rocks are drawn or skipped in blocks this big (m); a whole number of them fits a chunk. */
const BLOCK = 64;
/** How far a tree's crown reaches past its block, and how high trees get above the ground they stand on (m). */
const OVERHANG = 10, TREE_HEIGHT = 22;

/** Copies of one model in one block: instance matrices (relative to the chunk's corner) and colours. */
interface Batch { key: string; asset: VegetationAsset; count: number; matrices: Float32Array; colors: Float32Array }

/** One block of vegetation, ready to be copied into the instanced meshes. */
interface Block {
    /** Middle, relative to the chunk's corner, and the radius of everything in it. */
    x: number; y: number; z: number; radius: number;
    /** The real tree models, and the same trees as flat pictures. */
    trees: Batch[];
    pictures: Batch | null;
    /** Rocks and logs: near by, and the few still worth drawing far away. */
    props: Batch[];
    farProps: Batch[];
    /** What was drawn of it last (the bits below). */
    state: number;
}

interface ChunkVeg { cx: number; cz: number; data: Float32Array; blocks: Block[] | null }

/** What to draw of a block: bits. */
const VISIBLE = 1, REAL_TREES = 2, NEAR_PROPS = 4, SHOWN = 8;

export interface VegetationOptions {
    /** Trees are drawn out to this many chunks (Chebyshev) from the car. */
    treeRadius: number;
    /** Logs and small rocks are drawn within this ring only. */
    detailRing: number;
    /** Trees nearer than this (m) are the real models; further away they're flat pictures. */
    fullTrees: number;
    /** 0..1 fraction of trees kept. */
    treeDensity: number;
    castShadows: boolean;
}

/**
 * Draws every tree, rock and log near the car with one InstancedMesh per model, for the whole
 * world at once. Every chunk is cut into blocks whose instances are worked out once; each frame the
 * blocks the camera can see are picked, and only when that changes are they copied into the meshes.
 *
 * Near the car each tree is one of the pack's full models (700–2100 triangles); further out a flat
 * picture of the same model (see TreeImposters). Trees behind the camera can still throw a shadow
 * into view, so the near ones are listed after the visible ones, for the shadow map only.
 */
export class Vegetation {
    readonly options: VegetationOptions;
    private chunks = new Map<string, ChunkVeg>();
    /** One instanced mesh per part of a model. */
    private meshes = new Map<string, THREE.InstancedMesh>();
    private imposters: TreeImposters;
    /** Picture number per tree model. */
    private pictures = new Map<string, number>();
    private near: Record<number, VegetationAsset[]>;
    private farRock: VegetationAsset | null;
    /** Tree materials (wind sway), one per texture: 'flat' is the vertex-coloured one. */
    private treeMaterials = new Map<string, THREE.MeshStandardMaterial>();
    private solidMaterial: THREE.MeshStandardMaterial;
    private rockMaterial: THREE.MeshStandardMaterial;
    private fill = { value: 0.13 };
    private dirty = true;
    private group = new THREE.Group();
    private chunkSize: number;
    private origin: FloatingOrigin;
    /** Trees and rocks being drawn. */
    instances = 0;

    constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, assets: VegetationAsset[], origin: FloatingOrigin, chunkSize: number, options: VegetationOptions) {
        this.origin = origin;
        this.chunkSize = chunkSize;
        this.options = options;
        const byKind = (k: string) => assets.filter((a) => a.kind === k);
        const cheapest = (list: VegetationAsset[]) => list.length ? list.reduce((a, b) => (a.tris <= b.tris ? a : b)) : null;
        // Dead and dying trees: the textured trees with most of their leaf cards cut away and the
        // rest gone brown (a separate material, see treeMaterial): same meshes and textures,
        // nothing new to download. Falls back to the old low-poly bare tree with no textured ones.
        const dead: VegetationAsset[] = byKind('tree')
            .filter((a) => a.parts.some((p) => p.alpha))
            .map((a) => ({ ...a, name: a.name + '-dead', kind: 'bare' as const }));
        // The pack's own dead trees (textured, nothing but branches) come first.
        const own = byKind('bare').filter((a) => a.parts.some((p) => p.texture));
        const bare = own.length ? own : dead.length ? dead : byKind('bare');
        this.near = {
            [VegCategory.Broadleaf]: byKind('tree'),
            // The textured tree packs have no conifers: mountain forests use the same trees.
            [VegCategory.Conifer]: byKind('conifer').length ? byKind('conifer') : byKind('tree'),
            [VegCategory.Bare]: bare,
            [VegCategory.Rock]: byKind('rock'),
            [VegCategory.Log]: [...byKind('log'), ...byKind('stump')],
        };
        this.farRock = cheapest(byKind('rock'));
        const trees = [...new Set([VegCategory.Broadleaf, VegCategory.Conifer, VegCategory.Bare].flatMap((c) => this.near[c]))];
        trees.forEach((t, i) => this.pictures.set(t.name, i));
        this.imposters = new TreeImposters(renderer, trees.map((asset) => ({ asset, dead: asset.kind === 'bare' })), { ...windUniforms, uFill: this.fill });
        this.group.add(this.imposters.mesh);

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

        this.group.name = 'vegetation';
        scene.add(this.group);
    }

    /**
     * Trees: wind sway, darker low down / lighter at the crown, and a little fill light inside the
     * canopy so the undersides aren't pitch black. Textured leaf cards are alpha-tested and two-sided.
     */
    private treeMaterial(part: VegetationPart, dead = false): THREE.MeshStandardMaterial {
        const key = part.texture ? `${part.texture.uuid}|${part.alpha}|${dead && part.alpha}` : 'flat';
        let mat = this.treeMaterials.get(key);
        if (mat) return mat;
        const dying = dead && part.alpha;
        mat = part.texture
            ? new THREE.MeshStandardMaterial({
                map: part.texture, roughness: 0.85, metalness: 0,
                // Dying trees: only the densest bits of the leaf cards survive, and they're brown.
                alphaTest: part.alpha ? (dying ? LEAF_CUT.dying : LEAF_CUT.live) : 0, side: part.alpha ? THREE.DoubleSide : THREE.FrontSide,
                color: dying ? DYING_COLOR : new THREE.Color(1, 1, 1),
                flatShading: !part.alpha && !part.geometry.userData.smooth, // leaves come with soft crown normals
            })
            : new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, flatShading: true });
        mat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, windUniforms);
            shader.uniforms.uFill = this.fill;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>\nvarying float vH;\n${WIND_GLSL}`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    vH = transformed.y;
                    #ifdef USE_INSTANCING
                        // Models are 1 unit tall.
                        vec2 bend = treeSway(vH, instanceMatrix[3].xz);
                        transformed += windLocal(instanceMatrix, bend);
                        transformed.y -= dot(bend, bend) * 0.5; // bent over, not stretched
                        ${part.alpha ? `// Leaves flutter.
                        transformed += sin(uWindTime * vec3(9.0, 11.0, 8.0) + transformed.yzx * 34.0 + instanceMatrix[3].x) * 0.007 * windAt(instanceMatrix[3].xz);` : ''}
                    #endif`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', '#include <common>\nuniform float uFill;\nvarying float vH;')
                .replace('#include <color_fragment>', `#include <color_fragment>
                    ${part.alpha ? `
                    // A leaf card seen edge on is a streak, not leaves: thin it out to nothing.
                    vec3 cardNormal = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
                    diffuseColor.a *= smoothstep(0.08, 0.4, abs(dot(cardNormal, normalize(vViewPosition))));` : ''}
                    ${CROWN_LIGHT('vH')}
                    ${part.alpha ? TIRED_LEAVES : ''}`)
                .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                    totalEmissiveRadiance += diffuseColor.rgb * uFill;`);
            // The sun shines through leaves: they light up when you look towards it.
            if (part.alpha) shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
                #if NUM_SUN_LIGHTS > 0
                    float through = max(0.0, dot(-geometryViewDir, sunLights[0].direction));
                    reflectedLight.directDiffuse += diffuseColor.rgb * sunLights[0].color * (0.02 + 0.1 * through * through * through) * smoothstep(0.1, 0.8, vH);
                #endif`);
            // Cut-out leaves fade to nothing in the smaller mip levels (the alpha averages out), so
            // distant trees turn into bare sticks. Boost alpha by the mip level being sampled.
            if (part.alpha) shader.fragmentShader = shader.fragmentShader
                .replace('#include <map_fragment>', `#include <map_fragment>
                    vec2 texel = vMapUv * vec2(textureSize(map, 0));
                    vec2 ddx = dFdx(texel), ddy = dFdy(texel);
                    float mip = max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy))));
                    diffuseColor.a *= 1.0 + mip * 0.3;`);
        };
        if (dying) mat.customProgramCacheKey = () => 'dying-leaves';
        this.treeMaterials.set(key, mat);
        return mat;
    }

    /** The solid pieces of each log model, in the order they're picked. */
    logShapes(): Float32Array[][] {
        return this.near[VegCategory.Log].map((a) => a.parts.flatMap((p) => logPieces(p.geometry.getAttribute('position').array)));
    }

    /** From ChunkManager: a chunk's vegetation arrived (or was unloaded when data is null). */
    setChunk(cx: number, cz: number, data: Float32Array | null): void {
        const k = cx + ',' + cz;
        if (data) this.chunks.set(k, { cx, cz, data, blocks: null });
        else this.chunks.delete(k);
        this.dirty = true;
    }

    /** Per frame, once the camera is in place. `worldX/Z` is the car's world position. */
    update(worldX: number, worldZ: number, camera: THREE.Camera): void {
        camera.updateMatrixWorld();
        _frustum.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        const o = this.options, size = this.chunkSize;
        const carX = Math.floor(worldX / size), carZ = Math.floor(worldZ / size);
        let changed = this.dirty;
        for (const c of this.chunks.values()) {
            const ring = Math.max(Math.abs(c.cx - carX), Math.abs(c.cz - carZ));
            const shown = ring <= o.treeRadius;
            if (shown) c.blocks ??= this.cut(c);
            if (!c.blocks) continue;
            const baseX = c.cx * size, baseZ = c.cz * size, props = ring <= o.detailRing ? NEAR_PROPS : 0;
            for (const b of c.blocks) {
                let state = 0;
                if (shown) {
                    // To the nearest corner or side of the block.
                    const dx = Math.max(0, Math.abs(baseX + b.x - worldX) - BLOCK / 2), dz = Math.max(0, Math.abs(baseZ + b.z - worldZ) - BLOCK / 2);
                    state = SHOWN | props | (dx * dx + dz * dz < o.fullTrees * o.fullTrees ? REAL_TREES : 0);
                    _sphere.center.set(this.origin.toRenderX(baseX + b.x), b.y, this.origin.toRenderZ(baseZ + b.z));
                    _sphere.radius = b.radius;
                    if (_frustum.intersectsSphere(_sphere)) state |= VISIBLE;
                }
                if (state !== b.state) { b.state = state; changed = true; }
            }
        }
        if (changed) this.refill();
    }

    /** Canopy fill light follows daylight (otherwise trees would glow at night). */
    setDaylight(daylight: number): void {
        this.fill.value = 0.01 + 0.12 * daylight;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        this.group.position.x -= dx;
        this.group.position.z -= dz;
        this.dirty = true;
    }

    setOptions(o: Partial<VegetationOptions>): void {
        if (o.treeDensity !== undefined && o.treeDensity !== this.options.treeDensity) for (const c of this.chunks.values()) c.blocks = null;
        Object.assign(this.options, o);
        for (const mesh of this.meshes.values()) mesh.castShadow = this.options.castShadows && !!mesh.userData.casts;
        this.dirty = true;
    }

    /** Work out a chunk's instances, block by block. */
    private cut(c: ChunkVeg): Block[] {
        const per = Math.max(1, Math.round(this.chunkSize / BLOCK)), d = c.data;
        const lists: number[][] = Array.from({ length: per * per }, () => []);
        const at = (v: number) => Math.min(per - 1, Math.max(0, Math.floor(v / BLOCK)));
        for (let i = 0; i < d.length; i += VEG_STRIDE) {
            if (d[i] <= VegCategory.Bare && d[i + 7] > this.options.treeDensity) continue;
            lists[at(d[i + 4]) * per + at(d[i + 2])].push(i);
        }
        const blocks: Block[] = [];
        lists.forEach((list, n) => {
            if (!list.length) return;
            const groups = { trees: new Map<VegetationAsset, number[]>(), props: new Map<VegetationAsset, number[]>(), farProps: new Map<VegetationAsset, number[]>() };
            const put = (to: Map<VegetationAsset, number[]>, asset: VegetationAsset | null | undefined, i: number) => {
                if (!asset) return;
                const l = to.get(asset);
                if (l) l.push(i); else to.set(asset, [i]);
            };
            let low = Infinity, high = -Infinity;
            for (const i of list) {
                const cat = d[i], variants = this.near[cat], asset = variants[Math.min(variants.length - 1, Math.floor(d[i + 1] * variants.length))];
                low = Math.min(low, d[i + 3]); high = Math.max(high, d[i + 3]);
                if (cat <= VegCategory.Bare) put(groups.trees, asset, i);
                else {
                    put(groups.props, asset, i);
                    if (cat === VegCategory.Rock && d[i + 6] >= 1.2) put(groups.farProps, this.farRock, i); // small far rocks: invisible anyway
                }
            }
            const batches = (from: Map<VegetationAsset, number[]>) => [...from].map(([asset, l]) => this.batch(asset, d, l));
            const trees = batches(groups.trees), tall = high - low + TREE_HEIGHT;
            blocks.push({
                x: (n % per + 0.5) * BLOCK, y: low + tall / 2, z: (Math.floor(n / per) + 0.5) * BLOCK,
                radius: Math.hypot(BLOCK / 2 + OVERHANG, BLOCK / 2 + OVERHANG, tall / 2),
                trees, pictures: this.picturesOf(groups.trees, d), props: batches(groups.props), farProps: batches(groups.farProps), state: -1,
            });
        });
        return blocks;
    }

    private batch(asset: VegetationAsset, d: Float32Array, list: number[]): Batch {
        const b: Batch = { key: asset.name, asset, count: list.length, matrices: new Float32Array(list.length * 16), colors: new Float32Array(list.length * 3) };
        list.forEach((i, k) => {
            _m.compose(_p.set(d[i + 2], d[i + 3], d[i + 4]), _q.setFromAxisAngle(UP, d[i + 5]), _s.setScalar(d[i + 6])).toArray(b.matrices, k * 16);
            tintOf(asset, d[i + 1]).toArray(b.colors, k * 3);
        });
        return b;
    }

    /** The same trees as flat pictures. */
    private picturesOf(trees: Map<VegetationAsset, number[]>, d: Float32Array): Batch | null {
        let count = 0;
        for (const l of trees.values()) count += l.length;
        if (!count) return null;
        const b: Batch = { key: '', asset: trees.keys().next().value!, count, matrices: new Float32Array(count * 16), colors: new Float32Array(count * 3) };
        let k = 0;
        for (const [asset, l] of trees) for (const i of l) {
            TreeImposters.write(b.matrices, k * 16, d[i + 2], d[i + 3], d[i + 4], d[i + 6], this.pictures.get(asset.name)!, Math.sin(d[i + 5]) > 0);
            tintOf(asset, d[i + 1]).toArray(b.colors, k * 3);
            k++;
        }
        return b;
    }

    /** Copy the blocks to draw into the instanced meshes. */
    private refill(): void {
        this.dirty = false;
        this.group.position.set(0, 0, 0); // places are relative to the render origin as it is now
        const real = new Map<string, { asset: VegetationAsset; seen: Batch[]; unseen: Batch[]; at: Map<Batch, ChunkVeg> }>();
        const far: [Batch, ChunkVeg][] = [];
        const add = (b: Batch, c: ChunkVeg, visible: boolean) => {
            let e = real.get(b.key);
            if (!e) real.set(b.key, e = { asset: b.asset, seen: [], unseen: [], at: new Map() });
            (visible ? e.seen : e.unseen).push(b);
            e.at.set(b, c);
        };
        for (const c of this.chunks.values()) for (const b of c.blocks ?? []) {
            if (!(b.state & SHOWN) || b.state < 0) continue;
            const visible = (b.state & VISIBLE) !== 0, shades = this.options.castShadows && (b.state & REAL_TREES) !== 0;
            if (!visible && !shades) continue;
            if (b.state & REAL_TREES) for (const t of b.trees) add(t, c, visible);
            else if (b.pictures) far.push([b.pictures, c]);
            for (const p of b.state & NEAR_PROPS ? b.props : b.farProps) if (visible || p.asset.kind !== 'rock') add(p, c, visible);
        }

        this.instances = 0;
        for (const mesh of this.meshes.values()) mesh.count = mesh.userData.shadowCount = 0;
        const total = (l: Batch[]) => l.reduce((n, b) => n + b.count, 0);
        for (const [key, { asset, seen, unseen, at }] of real) {
            const visible = total(seen), all = visible + total(unseen);
            const meshes = asset.parts.map((part, i) => this.meshFor(`${key}|${i}`, asset, part, all));
            const first = meshes[0];
            let n = 0;
            for (const b of [...seen, ...unseen]) n = this.copy(b, at.get(b)!, first, n);
            for (const mesh of meshes) {
                if (mesh !== first) { // the parts of a model stand in the same places
                    (mesh.instanceMatrix.array as Float32Array).set((first.instanceMatrix.array as Float32Array).subarray(0, all * 16));
                    (mesh.instanceColor!.array as Float32Array).set((first.instanceColor!.array as Float32Array).subarray(0, all * 3));
                }
                upload(mesh, all);
                mesh.count = visible;
                mesh.userData.shadowCount = all;
            }
            this.instances += visible;
        }
        const { mesh } = this.imposters;
        const count = far.reduce((n, [b]) => n + b.count, 0);
        this.imposters.reserve(count);
        let n = 0;
        for (const [b, c] of far) n = this.copy(b, c, mesh, n);
        upload(mesh, count);
        mesh.count = count;
        this.instances += count;
    }

    /** One block's copies into `mesh` from instance `n` on; returns the next free one. */
    private copy(b: Batch, c: ChunkVeg, mesh: THREE.InstancedMesh, n: number): number {
        const m = mesh.instanceMatrix.array as Float32Array, x = this.origin.toRenderX(c.cx * this.chunkSize), z = this.origin.toRenderZ(c.cz * this.chunkSize);
        m.set(b.matrices, n * 16);
        (mesh.instanceColor!.array as Float32Array).set(b.colors, n * 3);
        for (let i = n * 16, end = i + b.count * 16; i < end; i += 16) { m[i + 12] += x; m[i + 14] += z; }
        return n + b.count;
    }

    /** The instanced mesh for one part of a model, grown to hold at least `count` instances. */
    private meshFor(key: string, asset: VegetationAsset, part: VegetationPart, count: number): THREE.InstancedMesh {
        const mesh = this.meshes.get(key);
        if (mesh && mesh.instanceMatrix.count >= count) return mesh;
        const capacity = Math.max(64, Math.ceil(count * 1.5));
        const isTree = this.pictures.has(asset.name);
        const material = isTree ? this.treeMaterial(part, asset.kind === 'bare') : asset.kind === 'rock' ? this.rockMaterial : this.solidMaterial;
        const next = new THREE.InstancedMesh(part.geometry, material, capacity);
        next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        next.setColorAt(0, new THREE.Color(1, 1, 1)); // allocate instanceColor
        next.instanceColor!.setUsage(THREE.DynamicDrawUsage);
        next.frustumCulled = false;                    // only lists what's in view
        next.receiveShadow = true;
        next.userData.casts = asset.kind !== 'rock';
        next.castShadow = this.options.castShadows && next.userData.casts;
        // The shadow map also draws the ones behind the camera.
        let visible = 0;
        next.onBeforeShadow = () => { visible = next.count; next.count = next.userData.shadowCount; };
        next.onAfterShadow = () => { next.count = visible; };
        next.name = key;
        if (mesh) { this.group.remove(mesh); mesh.dispose(); }
        this.group.add(next);
        this.meshes.set(key, next);
        return next;
    }
}

/** Send the first `count` instances to the graphics card. */
function upload(mesh: THREE.InstancedMesh, count: number): void {
    for (const a of [mesh.instanceMatrix, mesh.instanceColor!]) {
        a.clearUpdateRanges();
        if (!count) continue;
        a.addUpdateRange(0, count * a.itemSize);
        a.needsUpdate = true;
    }
}

/**
 * Colour variation so a forest isn't a wall of clones, and a dying world: many trees olive or
 * browning; dead ones grey and bleached. `pick` is the plant's own 0..1.
 */
function tintOf(asset: VegetationAsset, pick: number): THREE.Color {
    const v = 0.86 + pick * 0.24, sick = (pick * 7.13) % 1;
    if (asset.kind === 'bare') return _tint.setRGB(0.8 * v, 0.76 * v, 0.72 * v);
    if (sick < 0.35) return _tint.setRGB(v * 1.12, v * 0.82, v * 0.45);     // browning
    if (sick < 0.7) return _tint.setRGB(v * 1.02, v * 0.92, v * 0.6);       // olive, tired
    return _tint.setRGB(v * 0.9, v * 0.88, v * 0.72);
}

const UP = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const _tint = new THREE.Color();
const _frustum = new THREE.Frustum(), _sphere = new THREE.Sphere();

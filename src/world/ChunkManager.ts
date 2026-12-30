import * as THREE from 'three';
import { setWeatheringOrigin } from '@/render/Weathering';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { ChunkRequest, TileRequest } from '@/world/TerrainWorker';
import { buildTile, type TileData, type TileKind, type TileSource } from '@/world/GroundTiles';
import { WorldConfig } from '@/config/WorldConfig';
import { VEG_STRIDE } from '@/world/VegetationPlacement';
import { buildChunk, buildChunkIndex, type ChunkData } from '@/world/ChunkBuilder';
import { createHeightfieldBody, addVegetationColliders } from '@/physics/HeightfieldCollider';
import { TerrainMaterial } from '@/world/TerrainMaterial';

type Config = typeof WorldConfig;
/** Trees and rocks made solid per frame. */
const PLANT_STEP = 60;

interface Chunk {
    cx: number;
    cz: number;
    ring: number;         // Chebyshev distance (in chunks) from the car's chunk
    want: number;         // segments we want shown
    shown: number;        // segments currently shown (0 = nothing yet)
    inFlight: number;     // segments requested from a worker (0 = none)
    mesh?: THREE.Mesh;
    heights?: Float32Array;   // collider-resolution heights, kept while near the car
    vegetation?: Float32Array; // trees, rocks and logs (same for every LOD)
    body?: RAPIER.RigidBody;
    /** Colliders built from `vegetation`, so they can be rebuilt when the LOD class changes. */
    vegColliders?: RAPIER.Collider[];
    /** Whether the current vegetation colliders were built for the near (full-detail) LOD. */
    vegNear?: boolean;
    /** How far into `vegetation` its colliders have got (it takes a few frames). */
    planted?: number;
}

interface Job { cx: number; cz: number; segments: number; priority: number }

/**
 * Streams terrain chunks around the car.
 *
 * - Chunks within `viewRadius` (a circle) exist; their detail (LOD) drops with distance.
 * - Heights are built in Web Workers; the main thread only wraps the arrays in geometry,
 *   within a per-frame budget, so streaming doesn't cause hitches.
 * - Only chunks right around the car get physics colliders (at most one new per frame).
 * - Chunk meshes and colliders live in render space: world − origin offset.
 *
 * Without Web Workers (e.g. in tests under Node) chunks are built synchronously.
 */
export class ChunkManager implements TileSource {
    private chunks = new Map<string, Chunk>();
    private queue: Job[] = [];
    private ready: ChunkData[] = [];
    /** Grass, plants and water waiting for a worker, and those a worker has (by request id). */
    private tileQueue: { kind: TileKind; tx: number; tz: number; done: (tile: TileData) => void }[] = [];
    private tilesOut = new Map<number, (tile: TileData) => void>();
    private workers: Worker[] = [];
    private idle: Worker[] = [];
    private nextId = 1;
    private centerX = NaN;
    private centerZ = NaN;
    readonly terrainMaterial: TerrainMaterial;
    private material: THREE.Material;
    private indexCache = new Map<number, Uint32Array>();
    private readonly colliderSegments: number;
    private readonly sync: boolean;
    private treeDensity = 1;

    /** The tree-density setting currently applied (kept in sync with Vegetation). */
    get density(): number { return this.treeDensity; }

    private scene: THREE.Scene;
    private physics: PhysicsWorld;
    private generator: TerrainGenerator;
    private origin: FloatingOrigin;
    private config: Config;
    viewRadius: number;
    /** Overrides `meshBudgetMs` (e.g. more time per frame while a loading screen hides the hitches). */
    loadBudgetMs: number | null = null;
    /** Set with onVegetation: the solid pieces of each log model it draws. */
    logShapes: Float32Array[][] = [];
    /** Called when a chunk's vegetation becomes known, and when the chunk is unloaded (data = null). */
    onVegetation?: (cx: number, cz: number, data: Float32Array | null) => void;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, generator: TerrainGenerator,
        origin: FloatingOrigin, config: Config = WorldConfig) {
        this.scene = scene;
        this.physics = physics;
        this.generator = generator;
        this.origin = origin;
        this.config = config;
        this.viewRadius = config.viewRadius;
        this.colliderSegments = config.lods[0].segments;
        // The detail texture needs a DOM-free DataTexture only; fine in Node tests too.
        this.terrainMaterial = new TerrainMaterial();
        this.material = this.terrainMaterial.material;

        this.sync = typeof Worker === 'undefined';
        if (!this.sync) {
            const count = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 1));
            for (let i = 0; i < count; i++) {
                const w = new Worker(new URL('./TerrainWorker.ts', import.meta.url), { type: 'module' });
                w.onmessage = (e: MessageEvent<{ id: number; data?: ChunkData; tile?: TileData }>) => {
                    const { id, data, tile } = e.data, done = this.tilesOut.get(id);
                    this.tilesOut.delete(id);
                    if (data) this.ready.push(data);
                    else if (tile) done?.(tile);
                    this.idle.push(w);
                    this.pump(); // keep workers busy instead of waiting for the next frame
                };
                w.onerror = (e) => console.error('Terrain worker error:', e.message);
                this.workers.push(w);
                this.idle.push(w);
            }
        }
    }

    /** Synchronously build the chunks right around a point (with colliders) — used at spawn. */
    prepare(worldX: number, worldZ: number): void {
        this.update(worldX, worldZ);
        for (const c of this.chunks.values()) {
            if (c.ring <= this.config.colliderRing && c.shown !== this.colliderSegments) {
                this.apply(buildChunk(this.generator, c.cx, c.cz, this.colliderSegments, this.config.chunkSize, true));
            }
        }
        this.buildColliders(Infinity);
    }

    /** Call every frame with the car's WORLD position. */
    update(worldX: number, worldZ: number): void {
        const size = this.config.chunkSize;
        const ccx = Math.floor(worldX / size);
        const ccz = Math.floor(worldZ / size);
        if (ccx !== this.centerX || ccz !== this.centerZ) {
            this.centerX = ccx;
            this.centerZ = ccz;
            this.refresh();
        }

        this.pump();
        // Add finished chunks, nearest first, within a main-thread time budget
        // (always at least one per frame, so a slow machine still makes progress).
        this.ready.sort((a, b) => this.ringOf(a.cx, a.cz) - this.ringOf(b.cx, b.cz));
        const t0 = performance.now();
        const budgetMs = this.sync ? Infinity : this.loadBudgetMs ?? this.config.meshBudgetMs;
        let applied = 0;
        while (this.ready.length && (applied === 0 || performance.now() - t0 < budgetMs)) {
            this.apply(this.ready.shift()!);
            applied++;
        }
        this.buildColliders(this.sync ? Infinity : this.config.collidersPerFrame);
    }

    /** Work out a square of grass, plants or water in a worker; `done` gets it later (at once without workers). */
    requestTile(kind: TileKind, tx: number, tz: number, done: (tile: TileData) => void): void {
        if (this.sync) { done(buildTile(this.generator, kind, tx, tz)); return; }
        this.tileQueue.push({ kind, tx, tz, done });
        this.pump();
    }

    /** The trees, rocks and logs of a chunk, if it's known yet (the same as placeVegetation would say). */
    vegetationAt(cx: number, cz: number): Float32Array | undefined { return this.chunks.get(key(cx, cz))?.vegetation; }

    /** Floating-origin shift: move every chunk mesh and collider back by (dx, dz). */
    shift(dx: number, dz: number): void {
        this.terrainMaterial.setOriginOffset(this.origin.offsetX, this.origin.offsetZ);
        setWeatheringOrigin(this.origin.offsetX, this.origin.offsetZ);
        for (const c of this.chunks.values()) {
            if (c.mesh) {
                c.mesh.position.x -= dx;
                c.mesh.position.z -= dz;
                c.mesh.updateMatrix();
            }
            if (c.body) {
                const t = c.body.translation();
                c.body.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, false);
            }
        }
    }

    setViewRadius(r: number): void {
        this.viewRadius = r;
        this.centerX = NaN; // force a refresh on the next update
    }

    get stats() {
        let meshes = 0, colliders = 0, triangles = 0;
        for (const c of this.chunks.values()) {
            if (c.mesh) { meshes++; triangles += c.shown * c.shown * 2; }
            if (c.body) colliders++;
        }
        return { chunks: this.chunks.size, meshes, colliders, triangles, queued: this.queue.length, inFlight: this.workers.length - this.idle.length, ready: this.ready.length, tiles: this.tileQueue.length };
    }

    /** Whether the chunk under a WORLD position has a collider yet. */
    hasColliderAt(worldX: number, worldZ: number): boolean {
        const size = this.config.chunkSize;
        return !!this.chunks.get(key(Math.floor(worldX / size), Math.floor(worldZ / size)))?.body;
    }

    dispose(): void {
        for (const c of [...this.chunks.values()]) this.unload(c);
        this.workers.forEach((w) => w.terminate());
        this.terrainMaterial.dispose();
    }

    // --- internals -------------------------------------------------------------

    /** The car moved to a new chunk: decide what should exist, at what detail, and queue work. */
    private refresh(): void {
        const R = this.viewRadius;
        const seen = new Set<string>();
        for (let dz = -R; dz <= R; dz++) {
            for (let dx = -R; dx <= R; dx++) {
                if (dx * dx + dz * dz > (R + 0.5) * (R + 0.5)) continue; // round view area
                const cx = this.centerX + dx, cz = this.centerZ + dz;
                const k = key(cx, cz);
                seen.add(k);
                let c = this.chunks.get(k);
                if (!c) {
                    c = { cx, cz, ring: 0, want: 0, shown: 0, inFlight: 0 };
                    this.chunks.set(k, c);
                }
                c.ring = Math.max(Math.abs(dx), Math.abs(dz));
                c.want = this.segmentsForRing(c.ring);
            }
        }
        // Unload chunks well outside the view (a ring of slack avoids load/unload flicker).
        for (const [k, c] of this.chunks) {
            if (seen.has(k)) continue;
            c.ring = this.ringOf(c.cx, c.cz);
            const d = Math.hypot(c.cx - this.centerX, c.cz - this.centerZ);
            if (d > R + 1.5) this.unload(c);
        }
        // Drop colliders (and their heights) that are now far from the car.
        for (const c of this.chunks.values()) {
            if (c.ring > this.config.colliderRing + 1) {
                if (c.body) { this.physics.world.removeRigidBody(c.body); c.body = undefined; }
                c.vegColliders = undefined;
                c.vegNear = undefined;
                c.planted = 0;
                c.heights = undefined;
            }
        }
        // Chunks that drifted out of the vegetation detail ring (or back into it) swap their
        // trunk/rock colliders: the far LOD hides bare trees, logs and small rocks, so those
        // must stop being solid — otherwise the car hits invisible trees at the collider edge.
        const detail = this.config.vegetationDetailRing;
        for (const c of this.chunks.values()) {
            if (!this.onVegetation || !c.body || !c.vegetation || c.vegNear === undefined) continue;
            const near = c.ring <= detail;
            // (Further off than colliders go: nobody gets there before it's near again, so leave it.)
            if (c.vegNear === near || c.ring > this.config.colliderRing) continue;
            for (const col of c.vegColliders ?? []) this.physics.world.removeCollider(col, false);
            c.vegColliders = addVegetationColliders(this.physics, c.body, c.vegetation, this.config.chunkSize, this.treeDensity, near, this.logShapes);
            c.vegNear = near;
        }
        // Rebuild the job queue, nearest first.
        this.queue = [];
        for (const c of this.chunks.values()) {
            if (seen.has(key(c.cx, c.cz)) && c.want !== c.shown && c.want !== c.inFlight) {
                const dx = c.cx - this.centerX, dz = c.cz - this.centerZ;
                this.queue.push({ cx: c.cx, cz: c.cz, segments: c.want, priority: dx * dx + dz * dz });
            }
        }
        this.queue.sort((a, b) => a.priority - b.priority);
    }

    /** Hand queued jobs to idle workers (or build them right away without workers). */
    private pump(): void {
        // Grass and water come before far-off land, but after the ground we stand on.
        while (this.tileQueue.length && this.idle.length && !(this.queue[0]?.priority <= 4)) {
            const { kind, tx, tz, done } = this.tileQueue.shift()!, id = this.nextId++;
            this.tilesOut.set(id, done);
            this.idle.pop()!.postMessage({ id, seed: this.config.seed, tile: kind, tx, tz } satisfies TileRequest);
        }
        while (this.queue.length && (this.sync || this.idle.length)) {
            const job = this.queue.shift()!;
            const c = this.chunks.get(key(job.cx, job.cz));
            if (!c || c.want !== job.segments) continue;
            const withCollider = job.segments === this.colliderSegments;
            if (this.sync) {
                this.ready.push(buildChunk(this.generator, job.cx, job.cz, job.segments, this.config.chunkSize, withCollider));
                continue;
            }
            c.inFlight = job.segments;
            const req: ChunkRequest = {
                id: this.nextId++, seed: this.config.seed, cx: job.cx, cz: job.cz,
                segments: job.segments, size: this.config.chunkSize, withCollider,
            };
            this.idle.pop()!.postMessage(req);
        }
    }

    /** Turn finished chunk data into a mesh (replacing any lower/higher LOD that was there). */
    private apply(d: ChunkData): void {
        const c = this.chunks.get(key(d.cx, d.cz));
        if (!c) return; // unloaded while it was being built
        if (c.inFlight === d.segments) c.inFlight = 0;
        if (d.colliderHeights) c.heights = d.colliderHeights;
        if (!c.vegetation) {
            c.vegetation = d.vegetation;
            this.onVegetation?.(c.cx, c.cz, d.vegetation);
        }
        // Stale LOD: only use it if nothing is shown yet (better than a hole).
        if (d.segments !== c.want && c.shown !== 0) return;
        if (d.segments === c.shown) return;

        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(d.colors, 3));
        geometry.setAttribute('surface', new THREE.BufferAttribute(d.surface, 4, true));
        geometry.setAttribute('trail', new THREE.BufferAttribute(d.trail, 1, true));
        geometry.setAttribute('roadInfo', new THREE.BufferAttribute(d.roadInfo, 4));
        geometry.setAttribute('roadWidth', new THREE.BufferAttribute(d.roadWidth, 1));
        geometry.setIndex(new THREE.BufferAttribute(this.indexFor(d.segments), 1));
        // Bounds from the known extents (cheaper than scanning every vertex).
        const s = d.size;
        geometry.boundingBox = new THREE.Box3(new THREE.Vector3(0, d.minY, 0), new THREE.Vector3(s, d.maxY, s));
        geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());

        if (c.mesh) {
            c.mesh.geometry.dispose();
            c.mesh.geometry = geometry;
        } else {
            c.mesh = new THREE.Mesh(geometry, this.material);
            c.mesh.receiveShadow = true;
            c.mesh.renderOrder = 0.5; // after everything standing on it: what's hidden behind that isn't painted
            c.mesh.matrixAutoUpdate = false;
            c.mesh.position.set(this.origin.toRenderX(d.cx * s), 0, this.origin.toRenderZ(d.cz * s));
            c.mesh.updateMatrix();
            this.scene.add(c.mesh);
        }
        c.shown = d.segments;
    }

    /** Create colliders for chunks next to the car (nearest first), within a budget. */
    private buildColliders(budget: number): void {
        const ring = this.config.colliderRing;
        const s = this.config.chunkSize;
        const todo = [...this.chunks.values()]
            .filter((c) => c.ring <= ring && (!c.body || this.bare(c)))
            .sort((a, b) => a.ring - b.ring);
        for (const c of todo) {
            if (c.body) { // its trees and rocks, a frame after its ground: both at once was a hitch
                if (budget <= 0) break;
                this.plant(c, c.ring === 0 || budget === Infinity ? Infinity : PLANT_STEP);
                budget--;
                continue;
            }
            if (!c.heights) {
                // The car's own chunk must never be without ground: build it right now.
                if (c.ring !== 0) continue;
                this.apply(buildChunk(this.generator, c.cx, c.cz, this.colliderSegments, s, true));
                if (!c.heights) continue;
            }
            if (budget <= 0 && c.ring !== 0) break;
            c.body = createHeightfieldBody(this.physics, c.heights, this.colliderSegments, s,
                this.origin.toRenderX((c.cx + 0.5) * s), this.origin.toRenderZ((c.cz + 0.5) * s));
            if (c.ring === 0 || budget === Infinity) this.plant(c); // right here: solid at once
            budget--;
        }
    }

    /** Has ground to drive on, but its trees and rocks aren't solid yet. */
    private bare(c: Chunk): boolean { return !!c.body && c.vegNear === undefined && !!c.vegetation && !!this.onVegetation; }

    /**
     * Make a chunk's trees and rocks solid. Matches Vegetation's detail ring: the far LOD hides bare trees, logs and
     * small rocks, so those chunks must not leave invisible colliders behind. Never makes a tree solid if the
     * renderer isn't attached (e.g. the model pack failed to load).
     */
    private plant(c: Chunk, most = Infinity): void {
        if (!this.bare(c)) return;
        const near = c.ring <= this.config.vegetationDetailRing, from = c.planted ?? 0, to = Math.min(c.vegetation!.length, from + most * VEG_STRIDE);
        c.vegColliders = [...(c.vegColliders ?? []), ...addVegetationColliders(this.physics, c.body!, c.vegetation!, this.config.chunkSize, this.treeDensity, near, this.logShapes, from, to)];
        c.planted = to;
        if (to >= c.vegetation!.length) c.vegNear = near;
    }

    /**
     * Fraction of trees kept (the graphics setting). Must match what Vegetation draws, or the
     * car hits invisible trees; existing colliders are rebuilt at once when it changes.
     */
    setTreeDensity(density: number): void {
        if (density === this.treeDensity) return;
        this.treeDensity = density;
        for (const c of this.chunks.values()) {
            if (c.body) { this.physics.world.removeRigidBody(c.body); c.body = undefined; }
            c.vegColliders = undefined;
            c.vegNear = undefined;
            c.planted = 0;
        }
        this.buildColliders(Infinity);
    }

    private unload(c: Chunk): void {
        if (c.mesh) {
            this.scene.remove(c.mesh);
            c.mesh.geometry.dispose();
        }
        if (c.body) this.physics.world.removeRigidBody(c.body);
        c.vegColliders = undefined;
        c.vegNear = undefined;
        c.planted = 0;
        if (c.vegetation) this.onVegetation?.(c.cx, c.cz, null);
        this.chunks.delete(key(c.cx, c.cz));
    }

    private segmentsForRing(ring: number): number {
        for (const l of this.config.lods) if (ring <= l.maxRing) return l.segments;
        return this.config.lods[this.config.lods.length - 1].segments;
    }

    private ringOf(cx: number, cz: number): number {
        return Math.max(Math.abs(cx - this.centerX), Math.abs(cz - this.centerZ));
    }

    private indexFor(n: number): Uint32Array {
        let idx = this.indexCache.get(n);
        if (!idx) { idx = buildChunkIndex(n); this.indexCache.set(n, idx); }
        return idx;
    }
}

function key(cx: number, cz: number): string {
    return cx + ',' + cz;
}

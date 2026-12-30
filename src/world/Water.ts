import * as THREE from 'three';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { RIVER_TILE } from '@/world/RiverPlacement';
import { WATER_LIFT as LIFT, type TileData, type TileSource } from '@/world/GroundTiles';
import { RiverBridges } from '@/world/RiverBridges';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { LakeSpot } from '@/world/LakePlacement';
import { isTouchDevice } from '@/input/InputManager';
import { WaterMaterial } from '@/world/WaterMaterial';

const RESCAN = 60;    // metres of driving between rescans of the lake list
const RINGS = 28;     // radial rows of the desktop lake mesh (denser toward the shore)
const PHONE_RINGS = 16;
/** River squares asked of the workers at once. */
const AT_ONCE = 3;

/**
 * Draws the lakes as flat, slightly transparent discs: one shared unit circle, one mesh per
 * lake, streamed around the truck like houses (never one mesh per terrain chunk).
 *
 * The disc radius is the lake's shore ring, whose terrain is above the water level, so the
 * edge of the disc is buried in the ground. Where the carved bed is below the water level the
 * disc shows; where terrain is above it, the terrain hides it. That makes the shoreline the
 * natural intersection of the water plane and the (noisy) lake bed.
 *
 * Rivers are ribbons of the same water, worked out square by square by the terrain workers
 * (GroundTiles) and put in at most one a frame, with the
 * bridges over them; `aFlow` says which way they run.
 */
export class Water {
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private group = new THREE.Group();
    private lowPower = isTouchDevice();
    private material = new WaterMaterial(this.lowPower);
    private meshes = new Map<string, THREE.Mesh>();
    private range: number;
    private lastX = NaN;
    private lastZ = NaN;
    private time = 0;
    private scene: THREE.Scene;
    /** River squares by "tx,tz": the water in it (null: none) and its bridges. */
    private tiles = new Map<string, { tx: number; tz: number; mesh: THREE.Mesh | null; bridges: string[] }>();
    private wanted: { tx: number; tz: number; d: number }[] = [];
    readonly bridges: RiverBridges;
    private source: TileSource;
    private asked = new Set<string>();
    /** Worked out, not in the scene yet. */
    private made: { tx: number; tz: number; data: TileData }[] = [];

    constructor(scene: THREE.Scene, gen: TerrainGenerator, source: TileSource, origin: FloatingOrigin, range: number, physics?: PhysicsWorld) {
        this.source = source;
        this.scene = scene;
        this.gen = gen;
        this.origin = origin;
        this.range = range;
        this.group.name = 'water';
        this.material.setOriginOffset(origin.offsetX, origin.offsetZ);
        scene.add(this.group);
        this.bridges = new RiverBridges(scene, origin, physics);
    }

    /** Per frame, with the car's WORLD position. Rescans only every `RESCAN` metres. */
    update(dt: number, worldX: number, worldZ: number): void {
        this.time += dt;
        this.material.setTime(this.time);
        this.bridges.update(worldX, worldZ);
        this.nextTile();
        if (Math.hypot(worldX - this.lastX, worldZ - this.lastZ) < RESCAN) return;
        this.lastX = worldX;
        this.lastZ = worldZ;

        this.findTiles(worldX, worldZ);
        const want = new Map<string, LakeSpot>();
        for (const lake of this.gen.lakesInRange(worldX, worldZ, this.range)) want.set(lake.id, lake);

        for (const [id, mesh] of this.meshes) {
            if (want.has(id)) continue;
            this.group.remove(mesh);
            mesh.geometry.dispose();
            this.meshes.delete(id);
        }
        for (const [id, lake] of want) {
            if (this.meshes.has(id)) continue;
            const mesh = new THREE.Mesh(this.buildGeometry(lake), this.material.material);
            mesh.position.set(this.origin.toRenderX(lake.x), lake.level + LIFT, this.origin.toRenderZ(lake.z));
            mesh.renderOrder = 2;
            mesh.receiveShadow = !this.lowPower;
            this.group.add(mesh);
            this.meshes.set(id, mesh);
        }
    }

    /** Which river squares should be there: queue the new ones, nearest first, and drop those out of range. */
    private findTiles(wx: number, wz: number): void {
        const r = Math.ceil(this.range / RIVER_TILE), cx = Math.floor(wx / RIVER_TILE), cz = Math.floor(wz / RIVER_TILE);
        for (const [key, t] of this.tiles) {
            if (Math.max(Math.abs(t.tx - cx), Math.abs(t.tz - cz)) <= r + 1) continue;
            this.dropTile(t);
            this.tiles.delete(key);
        }
        this.wanted = [];
        for (let tz = cz - r; tz <= cz + r; tz++) for (let tx = cx - r; tx <= cx + r; tx++) {
            if (!this.tiles.has(`${tx},${tz}`) && !this.asked.has(`${tx},${tz}`)) this.wanted.push({ tx, tz, d: Math.hypot(tx - cx, tz - cz) });
        }
        this.wanted.sort((a, b) => b.d - a.d);
    }

    /** Have the next river squares worked out (the many without a river cost next to nothing), and put in one that's done. */
    private nextTile(): void {
        const done = this.made.shift();
        if (done) this.putTile(done.tx, done.tz, done.data);
        for (let i = 0; i < 24 && this.wanted.length && this.asked.size < AT_ONCE; i++) {
            const { tx, tz } = this.wanted.pop()!, key = `${tx},${tz}`, half = RIVER_TILE / 2;
            if (this.gen.riverFurther(tx * RIVER_TILE + half, tz * RIVER_TILE + half, half * 1.42 + 24)) {
                this.tiles.set(key, { tx, tz, mesh: null, bridges: [] });
                continue;
            }
            this.asked.add(key);
            this.source.requestTile('river', tx, tz, (data) => this.made.push({ tx, tz, data }));
        }
    }

    private putTile(tx: number, tz: number, { arrays, bridges }: TileData): void {
        const key = `${tx},${tz}`, tile = { tx, tz, mesh: null as THREE.Mesh | null, bridges: [] as string[] };
        this.asked.delete(key);
        this.tiles.set(key, tile); // (out of range by now: the next scan drops it)
        if (!arrays.length) return;
        const [pos, depth, flow, index] = arrays, normals = new Float32Array(pos.length), geo = new THREE.BufferGeometry();
        for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
        geo.setAttribute('aFlow', new THREE.BufferAttribute(flow, 2));
        geo.setIndex(new THREE.BufferAttribute(index, 1));
        geo.computeBoundingSphere();
        const mesh = tile.mesh = new THREE.Mesh(geo, this.material.material);
        mesh.position.set(this.origin.toRenderX(tx * RIVER_TILE), 0, this.origin.toRenderZ(tz * RIVER_TILE));
        mesh.renderOrder = 2;
        mesh.receiveShadow = !this.lowPower;
        this.group.add(mesh);
        for (const b of bridges ?? []) { this.bridges.add(b); tile.bridges.push(b.id); }
    }

    private dropTile(t: { mesh: THREE.Mesh | null; bridges: string[] }): void {
        if (t.mesh) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); }
        for (const id of t.bridges) this.bridges.remove(id);
    }

    /**
     * A flat polar grid over the lake (local metres, centred on the lake), each vertex tagged
     * with how far the bed is below the water there (`aDepth`, negative on dry ground). The
     * shader uses that for clarity, colour and the foam line. Rings bunch up toward the rim,
     * where the shoreline is, so the foam follows the real edge of the water.
     */
    private buildGeometry(lake: LakeSpot): THREE.BufferGeometry {
        const rings = this.lowPower ? PHONE_RINGS : RINGS;
        const segs = this.lowPower
            ? Math.round(THREE.MathUtils.clamp(lake.radius * 0.45, 32, 72))
            : Math.round(THREE.MathUtils.clamp(lake.radius * 0.7, 40, 128));
        const verts = 1 + rings * segs;
        const pos = new Float32Array(verts * 3);
        const depth = new Float32Array(verts);
        const level = lake.level;
        depth[0] = level - this.gen.height(lake.x, lake.z);
        let v = 1;
        for (let k = 1; k <= rings; k++) {
            const r = lake.radius * (1 - Math.pow(1 - k / rings, 1.6));
            for (let j = 0; j < segs; j++, v++) {
                const a = (j / segs) * Math.PI * 2;
                const x = Math.cos(a) * r, z = Math.sin(a) * r;
                pos[v * 3] = x;
                pos[v * 3 + 2] = z;
                depth[v] = level - this.gen.height(lake.x + x, lake.z + z);
            }
        }
        const index: number[] = [];
        for (let j = 0; j < segs; j++) index.push(0, 1 + ((j + 1) % segs), 1 + j);
        for (let k = 1; k < rings; k++) {
            const a0 = 1 + (k - 1) * segs, b0 = 1 + k * segs;
            for (let j = 0; j < segs; j++) {
                const j1 = (j + 1) % segs;
                index.push(a0 + j, a0 + j1, b0 + j, a0 + j1, b0 + j1, b0 + j);
            }
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1));
        geo.setAttribute('aFlow', new THREE.BufferAttribute(new Float32Array(verts * 2), 2)); // still
        const normals = new Float32Array(verts * 3);
        for (let i = 0; i < verts; i++) normals[i * 3 + 1] = 1;
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geo.setIndex(index);
        geo.computeBoundingSphere();
        return geo;
    }

    /** Floating-origin shift: move the discs back exactly like the terrain chunks. */
    shift(dx: number, dz: number): void {
        for (const mesh of this.meshes.values()) {
            mesh.position.x -= dx;
            mesh.position.z -= dz;
        }
        for (const { mesh } of this.tiles.values()) if (mesh) { mesh.position.x -= dx; mesh.position.z -= dz; }
        this.bridges.shift(dx, dz);
        this.material.setOriginOffset(this.origin.offsetX, this.origin.offsetZ);
    }

    setRange(r: number): void {
        this.range = r;
        this.lastX = NaN;
    }

    get count(): number { return this.meshes.size; }

    dispose(): void {
        for (const mesh of this.meshes.values()) {
            this.group.remove(mesh);
            mesh.geometry.dispose();
        }
        this.meshes.clear();
        for (const t of this.tiles.values()) this.dropTile(t);
        this.tiles.clear();
        this.bridges.dispose();
        this.scene.remove(this.group);
        this.material.dispose();
    }
}

import * as THREE from 'three';
import { newTerrainSample, type TerrainGenerator } from '@/world/TerrainGenerator';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { bridgesInTile, RIVER_TILE } from '@/world/RiverPlacement';
import { RiverBridges } from '@/world/RiverBridges';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { LakeSpot } from '@/world/LakePlacement';
import { isTouchDevice } from '@/input/InputManager';
import { WaterMaterial } from '@/world/WaterMaterial';

const RESCAN = 60;    // metres of driving between rescans of the lake list
const LIFT = 0.03;    // metres above the water level, against z-fighting with the shore
const RINGS = 28;     // radial rows of the desktop lake mesh (denser toward the shore)
const PHONE_RINGS = 16;
/** A river's water is a grid of cells this big (m), found in blocks of `RIVER_BLOCK`. */
const RIVER_CELL = 4;
const RIVER_BLOCK = 16;
const _s = newTerrainSample();

/**
 * Draws the lakes as flat, slightly transparent discs: one shared unit circle, one mesh per
 * lake, streamed around the truck like houses (never one mesh per terrain chunk).
 *
 * The disc radius is the lake's shore ring, whose terrain is above the water level, so the
 * edge of the disc is buried in the ground. Where the carved bed is below the water level the
 * disc shows; where terrain is above it, the terrain hides it. That makes the shoreline the
 * natural intersection of the water plane and the (noisy) lake bed.
 *
 * Rivers are ribbons of the same water, made square by square (at most one a frame), with the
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

    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, range: number, physics?: PhysicsWorld) {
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
            if (!this.tiles.has(`${tx},${tz}`)) this.wanted.push({ tx, tz, d: Math.hypot(tx - cx, tz - cz) });
        }
        this.wanted.sort((a, b) => b.d - a.d);
    }

    /** Make the next river square; the many without a river in them cost next to nothing. */
    private nextTile(): void {
        for (let i = 0; i < 24 && this.wanted.length; i++) {
            const { tx, tz } = this.wanted.pop()!;
            const half = RIVER_TILE / 2, none = this.gen.riverFurther(tx * RIVER_TILE + half, tz * RIVER_TILE + half, half * 1.42 + 24);
            const geo = none ? null : this.riverGeometry(tx, tz);
            const tile = { tx, tz, mesh: null as THREE.Mesh | null, bridges: [] as string[] };
            this.tiles.set(`${tx},${tz}`, tile);
            if (geo) {
                const mesh = tile.mesh = new THREE.Mesh(geo, this.material.material);
                mesh.position.set(this.origin.toRenderX(tx * RIVER_TILE), 0, this.origin.toRenderZ(tz * RIVER_TILE));
                mesh.renderOrder = 2;
                mesh.receiveShadow = !this.lowPower;
                this.group.add(mesh);
                for (const b of bridgesInTile(this.gen, tx, tz, _s)) { this.bridges.add(b); tile.bridges.push(b.id); }
            }
            if (!none) return;
        }
    }

    private dropTile(t: { mesh: THREE.Mesh | null; bridges: string[] }): void {
        if (t.mesh) { this.group.remove(t.mesh); t.mesh.geometry.dispose(); }
        for (const id of t.bridges) this.bridges.remove(id);
    }

    /** The river's water in one square (local metres from its corner), a little wider than the river so the banks hide its edge; null if there's none. */
    private riverGeometry(tx: number, tz: number): THREE.BufferGeometry | null {
        const gen = this.gen, x0 = tx * RIVER_TILE, z0 = tz * RIVER_TILE, blocks = RIVER_TILE / RIVER_BLOCK, per = RIVER_BLOCK / RIVER_CELL;
        const pos: number[] = [], depth: number[] = [], flow: number[] = [], index: number[] = [], at = new Map<number, number>();
        const near = new Uint8Array((blocks + 1) ** 2);
        for (let j = 0; j <= blocks; j++) for (let i = 0; i <= blocks; i++) {
            const s = gen.baseSample(x0 + i * RIVER_BLOCK, z0 + j * RIVER_BLOCK, _s);
            near[j * (blocks + 1) + i] = s.riverHalf > 0 && s.river < s.riverHalf + 20 ? 1 : 0;
        }
        const wide = new Map<number, number>(); // how far each point is outside the river
        const vertex = (gx: number, gz: number): number => {
            const key = gz * 1000 + gx, known = at.get(key);
            if (known !== undefined) return known;
            const x = x0 + gx * RIVER_CELL, z = z0 + gz * RIVER_CELL, s = gen.baseSample(x, z, _s);
            const v = pos.length / 3, out = s.riverHalf > 0 ? s.river - s.riverHalf : Infinity;
            const inLake = gen.lakesNear(x, z).some((l) => Math.hypot(x - l.x, z - l.z) < l.radius - 1);
            const y = gen.waterSurface(x, z, s), f = out < 8 ? gen.riverFlow(x, z) : { x: 0, z: 0 };
            wide.set(v, inLake ? Infinity : out);
            pos.push(gx * RIVER_CELL, y + LIFT, gz * RIVER_CELL);
            depth.push(y - gen.height(x, z));
            flow.push(f.x, f.z);
            at.set(key, v);
            return v;
        };
        for (let j = 0; j < blocks; j++) for (let i = 0; i < blocks; i++) {
            const n = j * (blocks + 1) + i;
            if (!near[n] && !near[n + 1] && !near[n + blocks + 1] && !near[n + blocks + 2]) continue;
            for (let k = 0; k < per * per; k++) {
                const gx = i * per + (k % per), gz = j * per + Math.floor(k / per);
                const a = vertex(gx, gz), b = vertex(gx, gz + 1), c = vertex(gx + 1, gz), d = vertex(gx + 1, gz + 1);
                if (Math.min(wide.get(a)!, wide.get(b)!, wide.get(c)!, wide.get(d)!) < 2) index.push(a, b, c, c, b, d);
            }
        }
        if (!index.length) return null;
        const geo = new THREE.BufferGeometry(), normals = new Float32Array(pos.length);
        for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
        geo.setAttribute('aFlow', new THREE.Float32BufferAttribute(flow, 2));
        geo.setIndex(index);
        geo.computeBoundingSphere();
        return geo;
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

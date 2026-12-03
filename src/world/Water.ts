import * as THREE from 'three';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { LakeSpot } from '@/world/LakePlacement';
import { isTouchDevice } from '@/input/InputManager';
import { WaterMaterial } from '@/world/WaterMaterial';

const RESCAN = 60;    // metres of driving between rescans of the lake list
const LIFT = 0.03;    // metres above the water level, against z-fighting with the shore
const RINGS = 28;     // radial rows of the desktop lake mesh (denser toward the shore)
const PHONE_RINGS = 16;

/**
 * Draws the lakes as flat, slightly transparent discs: one shared unit circle, one mesh per
 * lake, streamed around the truck like houses (never one mesh per terrain chunk).
 *
 * The disc radius is the lake's shore ring, whose terrain is above the water level, so the
 * edge of the disc is buried in the ground. Where the carved bed is below the water level the
 * disc shows; where terrain is above it, the terrain hides it. That makes the shoreline the
 * natural intersection of the water plane and the (noisy) lake bed.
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

    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, range: number) {
        this.scene = scene;
        this.gen = gen;
        this.origin = origin;
        this.range = range;
        this.group.name = 'water';
        this.material.setOriginOffset(origin.offsetX, origin.offsetZ);
        scene.add(this.group);
    }

    /** Per frame, with the car's WORLD position. Rescans only every `RESCAN` metres. */
    update(dt: number, worldX: number, worldZ: number): void {
        this.time += dt;
        this.material.setTime(this.time);
        if (Math.hypot(worldX - this.lastX, worldZ - this.lastZ) < RESCAN) return;
        this.lastX = worldX;
        this.lastZ = worldZ;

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
        this.scene.remove(this.group);
        this.material.dispose();
    }
}

import * as THREE from 'three';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { LakeSpot } from '@/world/LakePlacement';
import { WaterMaterial } from '@/world/WaterMaterial';

const RESCAN = 60;    // metres of driving between rescans of the lake list
const LIFT = 0.03;    // metres above the water level, against z-fighting with the shore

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
    private material = new WaterMaterial();
    private geometry = new THREE.CircleGeometry(1, 48).rotateX(-Math.PI / 2);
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
            this.meshes.delete(id);
        }
        for (const [id, lake] of want) {
            if (this.meshes.has(id)) continue;
            const mesh = new THREE.Mesh(this.geometry, this.material.material);
            mesh.scale.set(lake.radius, 1, lake.radius);
            mesh.position.set(this.origin.toRenderX(lake.x), lake.level + LIFT, this.origin.toRenderZ(lake.z));
            mesh.renderOrder = 2;
            mesh.receiveShadow = true;
            this.group.add(mesh);
            this.meshes.set(id, mesh);
        }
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
        for (const mesh of this.meshes.values()) this.group.remove(mesh);
        this.meshes.clear();
        this.scene.remove(this.group);
        this.geometry.dispose();
        this.material.dispose();
    }
}

import type * as THREE from 'three';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import { WorldConfig } from '@/config/WorldConfig';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { ChunkManager } from '@/world/ChunkManager';
import type { SurfaceType } from '@/world/Surface';

/**
 * The open world: terrain generator + chunk streaming + floating origin.
 * Everything outside this class works in RENDER space (small numbers near the car);
 * these helpers convert to world space for the terrain function.
 */
export class World {
    readonly generator: TerrainGenerator;
    readonly origin: FloatingOrigin;
    readonly chunks: ChunkManager;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, config = WorldConfig) {
        this.generator = new TerrainGenerator(config.seed);
        this.origin = new FloatingOrigin(config.originShiftDistance);
        this.chunks = new ChunkManager(scene, physics, this.generator, this.origin, config);
    }

    /** Terrain height under a render-space point. */
    heightAt(x: number, z: number): number {
        return this.generator.height(this.origin.toWorldX(x), this.origin.toWorldZ(z));
    }

    /** Ground under a render-space point at height y: the tunnel floor when y is inside a tunnel. */
    groundAt(x: number, y: number, z: number): number {
        return this.generator.groundAt(this.origin.toWorldX(x), y, this.origin.toWorldZ(z));
    }

    /** Surface type under a render-space point (pass `y` to tell a tunnel floor from the mountain above it). */
    surfaceAt(x: number, z: number, y?: number): SurfaceType {
        return this.generator.surface(this.origin.toWorldX(x), this.origin.toWorldZ(z), y);
    }

    /** Build the ground around a render-space point right now (spawn / teleport). */
    prepare(x: number, z: number): void {
        this.chunks.prepare(this.origin.toWorldX(x), this.origin.toWorldZ(z));
    }

    /**
     * Per frame, with the car's render-space position. Streams chunks, and if the car is
     * far from the origin, shifts the world. Returns that shift so the caller can move
     * everything else (car, camera) by the same amount.
     */
    update(carX: number, carZ: number): { dx: number; dz: number } | null {
        const shift = this.origin.check(carX, carZ);
        if (shift) this.chunks.shift(shift.dx, shift.dz);
        const x = shift ? carX - shift.dx : carX;
        const z = shift ? carZ - shift.dz : carZ;
        this.chunks.update(this.origin.toWorldX(x), this.origin.toWorldZ(z));
        return shift;
    }
}

import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TerrainPatch } from '@/world/TerrainPatch';

describe('TerrainPatch collider', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('matches height(x, z) everywhere (catches swapped X/Z in the heightfield)', () => {
        const terrain = new TerrainGenerator('test-seed');
        const physics = new PhysicsWorld(1 / 60);
        new TerrainPatch(terrain, physics, 512, 256);
        physics.world.step(); // build the query pipeline

        for (const [x, z] of [[0, 0], [100, -37], [-180, 90], [37, 211], [-240, -240]]) {
            const hit = physics.castRay({ x, y: 500, z }, { x: 0, y: -1, z: 0 }, 1000);
            expect(hit).not.toBeNull();
            expect(hit!.point.y).toBeCloseTo(terrain.height(x, z), 0);
        }
    });

    it('is deterministic per seed', () => {
        const a = new TerrainGenerator('a'), a2 = new TerrainGenerator('a'), b = new TerrainGenerator('b');
        expect(a.height(123, 456)).toBe(a2.height(123, 456));
        expect(a.height(123, 456)).not.toBe(b.height(123, 456));
    });
});

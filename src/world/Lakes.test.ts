import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { LakeConfig, lakeSize, type LakeSpot } from '@/world/LakePlacement';
import { buildChunk } from '@/world/ChunkBuilder';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import { WorldConfig } from '@/config/WorldConfig';

const SEED = 'wildlands';

/** The first lake in a deterministic scan around the origin. */
function firstLake(gen: TerrainGenerator): LakeSpot {
    for (let cz = -12; cz <= 12; cz++) {
        for (let cx = -12; cx <= 12; cx++) {
            const lakes = gen.lakesInCell(cx, cz);
            if (lakes.length) return lakes[0];
        }
    }
    throw new Error('no lakes found near the origin');
}

describe('Lakes', () => {
    it('are seeded: same seed gives the same lakes, another seed gives different ones', () => {
        const a = new TerrainGenerator(SEED), b = new TerrainGenerator(SEED), c = new TerrainGenerator('another-seed');
        const list = (gen: TerrainGenerator) => {
            const out: LakeSpot[] = [];
            for (let cz = -2; cz <= 2; cz++) for (let cx = -2; cx <= 2; cx++) out.push(...gen.lakesInCell(cx, cz));
            return out;
        };
        expect(list(a)).toEqual(list(b));
        expect(list(a)).not.toEqual(list(c));
    });

    it('sit in valleys, off trails, with an even shore, and the water is contained by the rim', () => {
        const gen = new TerrainGenerator(SEED);
        const lake = firstLake(gen);
        const centre = gen.baseSample(lake.x, lake.z);
        expect(centre.valley).toBeGreaterThanOrEqual(lakeSize(lake.radius).minValley);
        expect(centre.trail).toBeLessThanOrEqual(LakeConfig.maxTrail);
        expect(centre.mountain).toBeLessThanOrEqual(LakeConfig.maxMountain);
        expect(lake.radius).toBeGreaterThanOrEqual(LakeConfig.radiusMin);
        expect(lake.radius).toBeLessThanOrEqual(LakeConfig.radiusMax);
        // The bed is carved below the water level at the centre...
        expect(gen.height(lake.x, lake.z)).toBeLessThan(lake.level - 1);
        expect(gen.waterLevel(lake.x, lake.z)).toBe(lake.level);
        expect(gen.isUnderwater(lake.x, lake.z)).toBe(true);
        expect(gen.surface(lake.x, lake.z)).toBe('water');
        // ...and the whole shore ring is dry, so the disc edge is buried in the ground.
        for (let n = 0; n < 32; n++) {
            const a = (n / 32) * Math.PI * 2;
            const x = lake.x + Math.cos(a) * lake.radius, z = lake.z + Math.sin(a) * lake.radius;
            expect(gen.height(x, z)).toBeGreaterThan(gen.waterLevel(x, z));
            expect(gen.isUnderwater(x, z)).toBe(false);
        }
    });

    it('is carved into the same height function the chunks and colliders use', () => {
        const gen = new TerrainGenerator(SEED);
        const lake = firstLake(gen);
        const base = gen.baseSample(lake.x, lake.z).height;
        expect(gen.height(lake.x, lake.z)).toBeLessThan(base); // a real basin, not just a water plane
        // Every chunk LOD sees the same carved shoreline.
        const chunkSize = WorldConfig.chunkSize;
        const cx = Math.floor(lake.x / chunkSize), cz = Math.floor(lake.z / chunkSize);
        const coarse = buildChunk(gen, cx, cz, 8, chunkSize, false);
        const fine = buildChunk(gen, cx, cz, 64, chunkSize, false);
        expect(coarse.minY).toBeLessThanOrEqual(lake.level);
        expect(fine.minY).toBeLessThanOrEqual(lake.level);
    });

    it('keeps vegetation out of the water', () => {
        const gen = new TerrainGenerator(SEED);
        const lake = firstLake(gen);
        const chunkSize = WorldConfig.chunkSize;
        const cx = Math.floor(lake.x / chunkSize), cz = Math.floor(lake.z / chunkSize);
        const veg = buildChunk(gen, cx, cz, 8, chunkSize, false).vegetation;
        for (let i = 0; i < veg.length; i += 8) {
            const wx = cx * chunkSize + veg[i + 2], wz = cz * chunkSize + veg[i + 4];
            if (gen.waterLevel(wx, wz) > -Infinity) expect(gen.isUnderwater(wx, wz)).toBe(false);
        }
    });

    it('the Rapier heightfield follows the carved lake bed', () => {
        return (async () => {
            await RAPIER.init();
            const physics = new PhysicsWorld(1 / 60);
            const world = new World(new THREE.Scene(), physics);
            const gen = world.generator;
            const lake = firstLake(gen);
            world.prepare(lake.x, lake.z);
            physics.world.step();
            for (const [x, z] of [[lake.x, lake.z], [lake.x + lake.radius * 0.5, lake.z], [lake.x, lake.z - lake.radius * 0.4]]) {
                const hit = physics.castRay({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }, 4000);
                expect(hit).not.toBeNull();
                expect(hit!.point.y).toBeCloseTo(world.heightAt(x, z), 0);
            }
        })();
    }, 15_000); // builds real terrain and physics: slow on a busy machine

    it('streams a bounded set of water meshes around a moving car', () => {
        const gen = new TerrainGenerator(SEED);
        let seen = 0;
        for (let x = -20_000; x <= 20_000; x += 500) {
            for (const lake of gen.lakesInRange(x, 0, 800)) {
                expect(Math.hypot(lake.x - x, lake.z)).toBeLessThanOrEqual(800 + lake.radius);
                seen++;
            }
        }
        expect(seen).toBeGreaterThan(0);
    });
});

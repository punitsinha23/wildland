import { describe, it, expect, beforeAll } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { buildChunk } from '@/world/ChunkBuilder';
import { addVegetationColliders } from '@/physics/HeightfieldCollider';
import { VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';
import { World } from '@/world/World';
import { WorldConfig } from '@/config/WorldConfig';

const SIZE = WorldConfig.chunkSize;

/**
 * The first chunk along +X, past the treeless town at the world's centre, whose vegetation passes
 * `want`. Searched rather than fixed, so terrain changes don't quietly empty the chunk a test uses.
 */
function chunkWith(gen: TerrainGenerator, want: (veg: Float32Array) => boolean): { cx: number; veg: Float32Array } {
    for (let cx = 8; cx < 80; cx++) {
        const veg = buildChunk(gen, cx, 0, 64, SIZE, false).vegetation;
        if (want(veg)) return { cx, veg };
    }
    throw new Error('no chunk with the vegetation this test needs');
}
const count = (veg: Float32Array, cats: number[]) => {
    let n = 0;
    for (let i = 0; i < veg.length; i += VEG_STRIDE) if (cats.includes(veg[i])) n++;
    return n;
};

/** Height of grid vertex (i, j) in a chunk built with n segments. */
const hAt = (d: ReturnType<typeof buildChunk>, i: number, j: number) => d.positions[(j * (d.segments + 1) + i) * 3 + 1];

describe('Terrain generator', () => {
    it('is deterministic per seed, and different seeds give different worlds', () => {
        const a = new TerrainGenerator('a'), a2 = new TerrainGenerator('a'), b = new TerrainGenerator('b');
        for (const [x, z] of [[0, 0], [123.4, -567.8], [20_000, 15_000], [-98_765, 43_210]]) {
            expect(a.height(x, z)).toBe(a2.height(x, z));
            expect(a.height(x, z)).not.toBe(b.height(x, z));
        }
    });
});

describe('Chunks', () => {
    const gen = new TerrainGenerator('wildlands');

    it('share exactly the same heights along their edges (same LOD)', () => {
        const a = buildChunk(gen, 3, -2, 64, SIZE, false);
        const east = buildChunk(gen, 4, -2, 64, SIZE, false);
        const south = buildChunk(gen, 3, -1, 64, SIZE, false);
        for (let t = 0; t <= 64; t++) {
            expect(hAt(a, 64, t)).toBe(hAt(east, 0, t));   // a's east edge = east's west edge
            expect(hAt(a, t, 64)).toBe(hAt(south, t, 0));  // a's south edge = south's north edge
        }
    });

    it('line up across LOD levels at every shared vertex', () => {
        const fine = buildChunk(gen, 0, 0, 64, SIZE, false);
        const coarse = buildChunk(gen, 1, 0, 16, SIZE, false);
        for (let t = 0; t <= 16; t++) expect(hAt(coarse, 0, t)).toBe(hAt(fine, 64, t * 4));
    });

    it('has skirts hanging below every edge vertex', () => {
        const d = buildChunk(gen, 0, 0, 8, SIZE, false);
        const grid = 9 * 9;
        for (let k = 0; k < 4 * 9; k++) {
            const y = d.positions[(grid + k) * 3 + 1];
            const x = d.positions[(grid + k) * 3], z = d.positions[(grid + k) * 3 + 2];
            expect(y).toBeLessThan(gen.height(x, z) - 1);
            expect(x === 0 || x === SIZE || z === 0 || z === SIZE).toBe(true);
        }
    });
});

describe('World streaming', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('colliders match the height function', () => {
        const physics = new PhysicsWorld(1 / 60);
        const world = new World(new THREE.Scene(), physics);
        world.prepare(0, 0);
        physics.world.step();
        // Inside the 3×3 collider area around chunk (0,0), i.e. world x, z in [-128, 256); includes edges and corners.
        for (const [x, z] of [[0, 0], [37.3, -91.6], [-100, 120], [128, 128], [250, -120]]) {
            const hit = physics.castRay({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }, 4000);
            expect(hit).not.toBeNull();
            expect(hit!.point.y).toBeCloseTo(world.heightAt(x, z), 0);
        }
    }, 20_000);

    it('drives 20 km in a straight line: ground under the car the whole way, bounded memory, floating origin', { timeout: 120_000 }, () => {
        const physics = new PhysicsWorld(1 / 60);
        const scene = new THREE.Scene();
        const world = new World(scene, physics);
        // A probe stands in for the car (render-space position).
        let x = 0, z = 0;
        world.prepare(x, z);
        let maxChunks = 0, maxColliders = 0, maxRender = 0, maxMeshes = 0;
        const step = 32; // metres per update (≈ 115 km/h at 60 fps would be 0.5 m — this is a fast-forward)
        for (let travelled = 0; travelled <= 20_000; travelled += step) {
            const shift = world.update(x, z);
            if (shift) { x -= shift.dx; z -= shift.dz; }
            const s = world.chunks.stats;
            maxChunks = Math.max(maxChunks, s.chunks);
            maxColliders = Math.max(maxColliders, s.colliders);
            maxMeshes = Math.max(maxMeshes, scene.children.length);
            maxRender = Math.max(maxRender, Math.hypot(x, z));
            expect(world.chunks.hasColliderAt(world.origin.toWorldX(x), world.origin.toWorldZ(z))).toBe(true);

            if (travelled % 4000 === 0) {
                physics.world.step(); // refresh the query pipeline after colliders moved
                const hit = physics.castRay({ x, y: 2000, z }, { x: 0, y: -1, z: 0 }, 4000);
                expect(hit).not.toBeNull();
                expect(hit!.point.y).toBeCloseTo(world.heightAt(x, z), 0);
            }
            x += step;
        }
        const worldX = world.origin.toWorldX(x);
        console.log(`20 km: world x ${worldX.toFixed(0)}, origin shifts ${world.origin.shifts}, max |render pos| ${maxRender.toFixed(0)} m, ` +
            `max chunks ${maxChunks}, max meshes in scene ${maxMeshes}, max colliders ${maxColliders}`);
        expect(worldX).toBeGreaterThan(20_000);
        expect(world.origin.shifts).toBeGreaterThanOrEqual(19);
        expect(maxRender).toBeLessThan(WorldConfig.originShiftDistance + step + 1);
        const R = WorldConfig.viewRadius + 1.5;
        expect(maxChunks).toBeLessThan(Math.PI * R * R + 4 * R); // bounded: nothing leaks as we drive
        expect(maxColliders).toBeLessThanOrEqual(25);
    });
});

describe('Vegetation', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('is placed deterministically and the same for every LOD', () => {
        const gen = new TerrainGenerator('wildlands');
        const a = buildChunk(gen, 5, -3, 64, SIZE, false).vegetation;
        const b = buildChunk(gen, 5, -3, 8, SIZE, false).vegetation;
        const c = buildChunk(new TerrainGenerator('wildlands'), 5, -3, 32, SIZE, false).vegetation;
        expect(a.length).toBeGreaterThan(0);
        expect(Array.from(b)).toEqual(Array.from(a));
        expect(Array.from(c)).toEqual(Array.from(a));
    });

    it('far-LOD chunks have no colliders for things the renderer hides', () => {
        const physics = new PhysicsWorld(1 / 60);
        // A chunk with logs (the far models leave them out; dead trees are drawn and solid far away).
        const { veg } = chunkWith(new TerrainGenerator('wildlands'), (v) => count(v, [VegCategory.Log]) > 0);
        const body = (x: number) => physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, 0, 0));
        const near = addVegetationColliders(physics, body(0), veg, SIZE, 1, true);
        const far = addVegetationColliders(physics, body(1000), veg, SIZE, 1, false);
        let expectedFar = 0, hidden = 0;
        for (let i = 0; i < veg.length; i += VEG_STRIDE) {
            const cat = veg[i], sz = veg[i + 6];
            if (cat === VegCategory.Broadleaf || cat === VegCategory.Conifer || cat === VegCategory.Bare) expectedFar++;
            else if (cat === VegCategory.Log) hidden++;
            else if (cat === VegCategory.Rock && sz >= 1.2) expectedFar++;
            else if (cat === VegCategory.Rock && sz > 0.9) hidden++; // solid near; smaller rocks never are
        }
        expect(hidden).toBeGreaterThan(0);         // the chunk must have something to hide, or this proves nothing
        expect(far.length).toBe(expectedFar);      // logs and small rocks are not solid far away
        expect(near.length).toBeGreaterThan(far.length);
    });

    it('tree trunks are solid near the car', () => {
        const physics = new PhysicsWorld(1 / 60);
        const world = new World(new THREE.Scene(), physics);
        // Trees are only solid with a vegetation renderer attached (ChunkManager never makes an
        // invisible tree solid); stand in for the one Game attaches.
        world.chunks.onVegetation = () => {};
        // A chunk with trees (the town at the world's centre has none), with the car parked in it.
        const { cx } = chunkWith(world.generator, (v) => count(v, [VegCategory.Broadleaf, VegCategory.Conifer]) >= 3);
        const x0 = cx * SIZE;
        world.prepare(x0 + SIZE / 2, SIZE / 2);
        physics.world.step();
        // Cast a horizontal ray at each tree trunk, from close by so nothing else is in the way. (Render = WORLD here: the origin hasn't moved.)
        const veg = buildChunk(world.generator, cx, 0, 8, SIZE, false).vegetation;
        let hits = 0, tried = 0;
        for (let i = 0; i < veg.length && tried < 10; i += 8) {
            if (veg[i] > 2) continue; // trees only
            tried++;
            const x = x0 + veg[i + 2], y = veg[i + 3] + 1, z = veg[i + 4];
            const hit = physics.castRay({ x: x - 2, y, z }, { x: 1, y: 0, z: 0 }, 4);
            if (hit && Math.abs(hit.point.x - x) < 0.8) hits++;
        }
        expect(tried).toBeGreaterThan(0);
        expect(hits).toBe(tried);
    });
});

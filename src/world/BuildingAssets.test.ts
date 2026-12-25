import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseBuildings, type BuildingsMeta } from '@/world/BuildingAssets';

/** The real pack in public/ (built by scripts/build-buildings.mjs). */import { HOUSE_TYPES } from '@/world/HousePlacement';
import { PLOT_MODELS } from '@/world/SettlementPlan';
import { AVENUE_MODELS, HOUSE_MODELS } from '@/world/TownLayout';

const dir = path.resolve('public/models/buildings');
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'buildings.json'), 'utf8')) as BuildingsMeta;
const file = fs.readFileSync(path.join(dir, 'buildings.bin'));
const bin = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
const models = parseBuildings(meta, bin);

describe('building pack', () => {
    it('has exactly the models the settlements are planned with, at the same size', () => {
        const all = [...AVENUE_MODELS, ...HOUSE_MODELS].sort();
        expect([...models.keys()].sort()).toEqual(all);
        expect(PLOT_MODELS.map((m) => m.name).sort()).toEqual(all);
        for (const m of PLOT_MODELS) {
            expect(m.sizeX, m.name).toBeCloseTo(models.get(m.name)!.size.x, 1);
            expect(m.sizeZ, m.name).toBeCloseTo(models.get(m.name)!.size.z, 1);
        }
        for (const t of HOUSE_TYPES) expect(models.get(t)!.colliders.length, t).toBe(1);
    });

    it('has every texture on disk', () => {
        for (const t of meta.textures) expect(fs.existsSync(path.join(dir, t)), t).toBe(true);
    });

    it('has whole, valid geometry', () => {
        for (const m of models.values()) {
            expect(m.parts.length, m.name).toBeGreaterThan(0);
            for (const p of m.parts) {
                const n = p.geometry.attributes.position.count;
                expect(p.geometry.attributes.uv.count, m.name).toBe(n);
                expect(p.geometry.index!.count % 3, m.name).toBe(0);
                expect(Math.max(...p.geometry.index!.array), m.name).toBeLessThan(n);
                expect(p.texture, m.name).toBeLessThan(meta.textures.length);
                expect([...p.geometry.attributes.position.array].every(Number.isFinite), m.name).toBe(true);
            }
        }
    });

    it('stands on the ground, centred, at a real-world size', () => {
        for (const m of models.values()) {
            const box = m.parts[0].geometry.boundingBox ?? (m.parts[0].geometry.computeBoundingBox(), m.parts[0].geometry.boundingBox!);
            for (const p of m.parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!); }
            expect(box.min.y, m.name).toBeCloseTo(0, 2);
            expect(Math.abs(box.min.x + box.max.x), m.name).toBeLessThan(0.01);
            expect(Math.abs(box.min.z + box.max.z), m.name).toBeLessThan(0.01);
            // Buildings are metres tall, not centimetres or kilometres.
            expect(m.size.y, m.name).toBeGreaterThan(2.5);
            expect(m.size.y, m.name).toBeLessThan(15);
            expect(Math.max(m.size.x, m.size.z), m.name).toBeLessThan(80);
        }
    });

    it('has colliders inside the model (houses you can crash into)', () => {
        let withColliders = 0;
        for (const m of models.values()) {
            if (m.colliders.length) withColliders++;
            const half = m.size.clone().multiplyScalar(0.5);
            for (const c of m.colliders) {
                expect(c.min.x, m.name).toBeGreaterThanOrEqual(-half.x - 0.01);
                expect(c.max.x, m.name).toBeLessThanOrEqual(half.x + 0.01);
                expect(c.min.z, m.name).toBeGreaterThanOrEqual(-half.z - 0.01);
                expect(c.max.z, m.name).toBeLessThanOrEqual(half.z + 0.01);
                expect(c.max.y - c.min.y, m.name).toBeGreaterThan(1);
            }
        }
        expect(withColliders).toBe(models.size);
    });
});

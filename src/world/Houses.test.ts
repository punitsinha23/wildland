import { describe, it, expect } from 'vitest';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { housesInCell, HouseConfig } from '@/world/HousePlacement';
import { placeVegetation, VEG_STRIDE } from '@/world/VegetationPlacement';

const all = (gen: TerrainGenerator, n: number) => {
    const out = [];
    for (let cz = -n; cz < n; cz++) for (let cx = -n; cx < n; cx++) out.push(...housesInCell(gen, cx, cz));
    return out;
};

describe('houses', () => {
    it('are the same for the same seed', () => {
        expect(all(new TerrainGenerator('wildlands'), 4)).toEqual(all(new TerrainGenerator('wildlands'), 4));
    });

    it('are sparse: a few groups per few square km, never on the road, on gentle ground', () => {
        for (const seed of ['wildlands', 'alpha', 'canyon-1234']) {
            const gen = new TerrainGenerator(seed);
            const houses = all(gen, 5); // 10 × 10 cells of 800 m = 64 km²
            console.log(`${seed}: ${houses.length} houses in 64 km²`);
            expect(houses.length).toBeGreaterThan(5);
            expect(houses.length).toBeLessThan(200);
            for (const h of houses) {
                expect(gen.sample(h.x, h.z).trail).toBeLessThan(0.05);
                expect(gen.slope(h.x, h.z)).toBeLessThanOrEqual(HouseConfig.maxSlope + 0.01);
                expect(h.y).toBeLessThanOrEqual(gen.height(h.x, h.z)); // never floating
                // On a level pad: the ground under the whole house is at its base (+ the sink), so nothing is buried.
                const r = HouseConfig.padRadius - 0.5;
                for (let a = 0; a < 8; a++) {
                    const gx = h.x + Math.cos(a / 8 * Math.PI * 2) * r, gz = h.z + Math.sin(a / 8 * Math.PI * 2) * r;
                    if (gen.isUnderwater(gx, gz)) continue;
                    expect(gen.height(gx, gz) - h.y, `${seed} ${h.id}`).toBeCloseTo(HouseConfig.sink, 2);
                }
            }
        }
    });

    it('keep trees out', () => {
        const gen = new TerrainGenerator('wildlands');
        const h = all(gen, 5)[0];
        const size = 128, cx = Math.floor(h.x / size), cz = Math.floor(h.z / size);
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            const v = placeVegetation(gen, cx + dx, cz + dz, size);
            for (let i = 0; i < v.length; i += VEG_STRIDE) {
                const wx = (cx + dx) * size + v[i + 2], wz = (cz + dz) * size + v[i + 4];
                expect(Math.hypot(wx - h.x, wz - h.z)).toBeGreaterThan(9.9);
            }
        }
    });
});

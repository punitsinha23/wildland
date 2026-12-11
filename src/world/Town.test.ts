import { describe, it, expect } from 'vitest';
import { TerrainGenerator, TownConfig } from '@/world/TerrainGenerator';
import { placeVegetation, VEG_STRIDE } from '@/world/VegetationPlacement';
import { housesNear } from '@/world/HousePlacement';
import { WorldConfig } from '@/config/WorldConfig';

const SEEDS = ['wildlands', 'a', 'hello', 'zombie'];

/** Points on a grid over the pad's flat core (WORLD). */
function corePoints(gen: TerrainGenerator, step = 20): [number, number][] {
    const t = gen.town, r = TownConfig.core, out: [number, number][] = [];
    for (let dx = -r; dx <= r; dx += step) for (let dz = -r; dz <= r; dz += step) if (dx * dx + dz * dz < r * r) out.push([t.x + dx, t.z + dz]);
    return out;
}

describe('town', () => {
    it('is the same for the same seed', () => {
        expect(new TerrainGenerator('wildlands').town).toEqual(new TerrainGenerator('wildlands').town);
    });

    it('is where a new game starts, on its main street', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            const start = gen.startPoint();
            expect(Math.hypot(start.x - gen.town.x, start.z - gen.town.z), seed).toBe(0);
            expect(gen.sample(start.x, start.z).trail, seed).toBeGreaterThan(0.9);
        }
    });

    it('has a level core (nothing built on it sinks in), blending back into the land', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            for (const [x, z] of corePoints(gen)) {
                const s = gen.sample(x, z);
                if (!Number.isNaN(s.tunnelFloor)) continue;
                expect(s.height, `${seed} at ${x},${z}`).toBeCloseTo(gen.town.y, 6);
                expect(s.town).toBe(1);
            }
            // The blend is gentle enough to drive.
            const t = gen.town, edge = TownConfig.core + TownConfig.blend / 2;
            for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
                expect(gen.slope(t.x + Math.cos(a) * edge, t.z + Math.sin(a) * edge), seed).toBeLessThan(25);
            }
        }
    });

    it('has no lakes, houses or trees in its core', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            for (const [x, z] of corePoints(gen, 40)) expect(gen.isUnderwater(x, z), `${seed} water at ${x},${z}`).toBe(false);
            const t = gen.town;
            for (const h of housesNear(gen, t.x, t.z, TownConfig.core)) {
                expect(Math.hypot(h.x - t.x, h.z - t.z), `${seed} house ${h.id}`).toBeGreaterThan(TownConfig.core);
            }
            const size = WorldConfig.chunkSize;
            const r = Math.ceil(TownConfig.core / size);
            const c0x = Math.floor(t.x / size), c0z = Math.floor(t.z / size);
            for (let cz = c0z - r; cz <= c0z + r; cz++) {
                for (let cx = c0x - r; cx <= c0x + r; cx++) {
                    const veg = placeVegetation(gen, cx, cz, size);
                    for (let i = 0; i < veg.length; i += VEG_STRIDE) {
                        const x = cx * size + veg[i + 2], z = cz * size + veg[i + 4];
                        expect(gen.sample(x, z).town, `${seed}: something grows at ${x},${z}`).toBeLessThan(0.7);
                    }
                }
            }
        }
    });
});

describe('plains', () => {
    it('are gentler than the rest of the land', () => {
        const gen = new TerrainGenerator('wildlands');
        const flat: number[] = [], rest: number[] = [];
        for (let x = -18000; x <= 18000; x += 700) {
            for (let z = -18000; z <= 18000; z += 700) {
                const s = gen.sample(x, z);
                // Not where something else shapes the ground: the town, tracks, rivers and lake bowls.
                if (s.town > 0 || s.trail > 0.1 || s.valley > 0.3 || gen.lakesNear(x, z).length) continue;
                (s.plains > 0.9 ? flat : s.plains < 0.1 ? rest : []).push(gen.slope(x, z));
            }
        }
        const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
        // Both kinds of land must exist, or the world has lost its variety.
        expect(flat.length).toBeGreaterThan(100);
        expect(rest.length).toBeGreaterThan(100);
        expect(mean(flat)).toBeLessThan(mean(rest) * 0.5);
        expect(Math.max(...flat)).toBeLessThan(20);
    }, 30_000); // places the lakes of a 36 km square

    it('surround the world centre, where everyone starts', () => {
        for (const seed of SEEDS) expect(new TerrainGenerator(seed).sample(0, 0).plains, seed).toBe(1);
    });
});

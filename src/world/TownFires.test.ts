import { describe, expect, it } from 'vitest';
import { ownCarSpot, townCars } from '@/world/CarPlacement';
import { townProps } from '@/world/RoadProps';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { fireHeat, townFires } from '@/world/TownFires';

describe('fires in the town', () => {
    it('a few, the same every time, clear of the start and of every car you can drive', () => {
        for (const seed of ['wildlands', 'a', 'zombie']) {
            const gen = new TerrainGenerator(seed), fires = townFires(gen);
            expect(fires).toEqual(townFires(new TerrainGenerator(seed)));
            expect(fires.length, seed).toBeGreaterThanOrEqual(3);
            expect(fires.length, seed).toBeLessThanOrEqual(6);
            expect(fires.some((f) => f.kind === 'wreck'), seed).toBe(true);
            const cars = [...townCars(gen), ...[0, 1, 2, 3].map((seat) => ownCarSpot(gen, seat))];
            for (const f of fires) {
                const p = gen.fromTown(f.u, f.v);
                expect(Math.hypot(f.u, f.v), seed).toBeGreaterThan(10);
                for (const c of cars) expect(Math.hypot(c.x - p.x, c.z - p.z), `${seed} ${f.kind} ${f.u}`).toBeGreaterThan(3.2);
            }
            // Most wrecks are cold.
            expect(townProps(gen).filter((p) => p.model.includes('wreck')).length, seed).toBeGreaterThan(2 * fires.filter((f) => f.kind === 'wreck').length);
        }
    });

    it('burns you close up, worse the closer, and not from a few steps away or at the start', () => {
        const fires = townFires(new TerrainGenerator('wildlands'));
        for (const f of fires) {
            const near = f.kind === 'wreck' ? 1.6 : 0.7;
            expect(fireHeat(fires, f.u, f.v + near)).toBeGreaterThan(0.5);
            expect(fireHeat(fires, f.u, f.v + near * 1.3)).toBeLessThan(fireHeat(fires, f.u, f.v + near));
            expect(fireHeat(fires, f.u, f.v + 3.5)).toBe(0);
        }
        expect(fireHeat(fires, 0, 0)).toBe(0);
    });
});

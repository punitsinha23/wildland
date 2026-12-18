import { describe, expect, it } from 'vitest';
import { WorldConfig } from '@/config/WorldConfig';
import type { Obstacle } from '@/world/Houses';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { TreeField } from '@/world/TreeField';
import { placeVegetation, VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';

describe('TreeField', () => {
    it('finds the drawn trees at their world positions, far from the world origin too', () => {
        const gen = new TerrainGenerator('tree-field'), size = WorldConfig.chunkSize;
        const field = new TreeField(gen, size);
        const cx = 20, cz = -15; // ~3 km out
        field.update((cx + 0.5) * size, (cz + 0.5) * size, 1);
        const data = placeVegetation(gen, cx, cz, size);
        let trees = 0;
        for (let i = 0; i < data.length; i += VEG_STRIDE) {
            if (data[i] > VegCategory.Bare) continue;
            const x = cx * size + data[i + 2], z = cz * size + data[i + 4];
            const out: Obstacle[] = [];
            field.near(x, z, 0.5, out);
            expect(out.some((o) => Math.hypot(o.x - x, o.z - z) < 0.01)).toBe(true);
            trees++;
        }
        expect(trees).toBeGreaterThan(0);
    });
});

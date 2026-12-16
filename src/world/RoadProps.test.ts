import { describe, expect, it } from 'vitest';
import { roadCarInCell, townCars } from '@/world/CarPlacement';
import { FoundCarConfig } from '@/config/FoundCarConfig';
import { fenceClear, RoadPropsConfig, roadPropsInCell, townProps, type PropSpot } from '@/world/RoadProps';
import { TerrainGenerator } from '@/world/TerrainGenerator';

const isFence = (p: PropSpot) => p.model === 'wooden_fence_building_farm';
const onRoad = (p: PropSpot) => !isFence(p) && p.model !== 'electric_pole';

/** Every road prop within `r` m of the town. */
function around(gen: TerrainGenerator, r: number): PropSpot[] {
    const c = RoadPropsConfig.cellSize, t = gen.town, out: PropSpot[] = [];
    for (let x = Math.floor((t.x - r) / c); x <= (t.x + r) / c; x++) for (let z = Math.floor((t.z - r) / c); z <= (t.z + r) / c; z++) out.push(...roadPropsInCell(gen, x, z));
    return out;
}

describe('road props', () => {
    for (const seed of ['wildlands', 'a', 'zombie']) {
        const gen = new TerrainGenerator(seed), all = around(gen, 1500);

        it(`fill the roads near towns with wrecks, with only a rare one far out (${seed})`, () => {
            const t = gen.town, c = RoadPropsConfig, wreck = (p: PropSpot) => p.model === 'wrecked_car' || p.model === 'old_car_wreck';
            const near = all.filter((p) => wreck(p) && Math.hypot(p.x - t.x, p.z - t.z) < c.nearTown);
            const far = all.filter((p) => wreck(p) && Math.hypot(p.x - t.x, p.z - t.z) > c.nearTown + 30 && !gen.coloniesNear(p.x, p.z, c.nearColony + 30).length);
            expect(near.length + townProps(gen).filter(wreck).length).toBeGreaterThan(12);
            expect(far.length).toBeLessThan(15);
            for (const p of far) expect(far.filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < 20).length).toBe(1); // alone
        });

        it(`set dividers and fences in short straight rows along the road (${seed})`, () => {
            const rowOf = (list: PropSpot[], p: PropSpot, d: number) => { const row = [p]; for (const q of row) for (const o of list) if (!row.includes(o) && Math.hypot(o.x - q.x, o.z - q.z) < d) row.push(o); return row; };
            const fences = all.filter(isFence), c = RoadPropsConfig;
            expect(fences.length).toBeGreaterThan(8);
            const middle = all.filter((p) => p.model === 'concrete_roadblock' && gen.sample(p.x, p.z).roadWidth === 9 && gen.sample(p.x, p.z).roadDistance < 0.4);
            for (const [list, reach, most] of [[fences, 9, c.fence.panels[1]], [middle, 3.5, c.divider.blocks[1]]] as const) for (const p of list) {
                const row = rowOf(list, p, reach);
                expect(row.length).toBeLessThanOrEqual(most);
                // Each piece in line with its neighbours (a bend turns the row a few degrees at most).
                for (const o of row) if (Math.hypot(o.x - p.x, o.z - p.z) < reach) expect(Math.abs(Math.cos(o.heading - p.heading))).toBeGreaterThan(0.98);
            }
            // At the road's edge: paving within a few metres of every panel.
            for (const p of fences) {
                const paved = [-1, 1].some((side) => [3, 4, 5, 6, 7].some((d) => gen.sample(p.x + Math.cos(p.heading) * d * side, p.z - Math.sin(p.heading) * d * side).road > 0.5));
                expect(paved).toBe(true);
            }
        });

        it(`keep fences off the road and leave a way through (${seed})`, () => {
            for (const p of all.filter(isFence)) expect(fenceClear(gen, p.x, p.z, p.heading)).toBe(true);
            // Across the road at each prop there is a clear strip wide enough for a truck.
            for (const p of [...all, ...townProps(gen)].filter(onRoad)) {
                const s = gen.sample(p.x, p.z);
                if (s.roadWidth <= 0) continue;
                const nx = s.roadTangentZ, nz = -s.roadTangentX, near = [...all, ...townProps(gen)].filter((o) => onRoad(o) && Math.hypot(o.x - p.x, o.z - p.z) < 25);
                let run = 0, best = 0;
                for (let v = -22; v <= 22; v += 0.25) {
                    const x = p.x + nx * v, z = p.z + nz * v;
                    const free = gen.sample(x, z).road > 0.1 && near.every((o) => Math.hypot(o.x - x, o.z - z) > 1.3);
                    run = free ? run + 0.25 : 0; best = Math.max(best, run);
                }
                expect(best).toBeGreaterThan(3.2);
            }
        });

        it(`stand clear of the start and of cars you can drive (${seed})`, () => {
            const c = FoundCarConfig.cellSize, t = gen.town;
            for (const p of townProps(gen)) {
                expect(Math.hypot(p.x - t.x, p.z - t.z)).toBeGreaterThanOrEqual(RoadPropsConfig.startClear);
                for (const car of townCars(gen)) expect(Math.hypot(p.x - car.x, p.z - car.z)).toBeGreaterThan(5);
            }
            for (const p of all.filter(onRoad)) {
                const car = roadCarInCell(gen, Math.floor(p.x / c), Math.floor(p.z / c));
                if (car) expect(Math.hypot(p.x - car.x, p.z - car.z)).toBeGreaterThan(5);
            }
        });

        it(`are the same every time (${seed})`, () => {
            expect(around(new TerrainGenerator(seed), 400)).toEqual(around(gen, 400));
        });
    }
});

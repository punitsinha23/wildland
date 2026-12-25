import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { TerrainGenerator, TownConfig } from '@/world/TerrainGenerator';
import { ColonyConfig, colonyPlots, fromColony, type ColonySite } from '@/world/ColonyPlacement';
import { plannedTrees } from '@/world/SettlementPlan';
import { MODEL_FRONT, type PlotModel } from '@/world/TownLayout';
import { placeVegetation, VEG_STRIDE } from '@/world/VegetationPlacement';
import { WorldConfig } from '@/config/WorldConfig';

const SEEDS = ['wildlands', 'a', 'hello', 'zombie'];
/** Cells around the start (5 km × 5 km at 800 m cells). */
const AREA = 3;

function models(): PlotModel[] {
    const pack = JSON.parse(fs.readFileSync('public/models/buildings/buildings.json', 'utf8'));
    return Object.entries(pack.models).map(([name, m]) => {
        const mm = m as { size: number[] };
        return { name, sizeX: mm.size[0], sizeZ: mm.size[2] };
    });
}

function coloniesAround(gen: TerrainGenerator): ColonySite[] {
    const t = gen.town, c = ColonyConfig.cellSize, out: ColonySite[] = [];
    const x0 = Math.floor(t.x / c), z0 = Math.floor(t.z / c);
    for (let cz = z0 - AREA; cz <= z0 + AREA; cz++) for (let cx = x0 - AREA; cx <= x0 + AREA; cx++) {
        const col = gen.colonyInCell(cx, cz);
        if (col) out.push(col);
    }
    return out;
}

const pick = (seed: number) => (a: number, b: number) => ((Math.sin(a * 12.9898 + b * 78.233 + seed) * 43758.5453) % 1 + 1) % 1;

describe('Colonies', () => {
    it('are common, the same for the same seed, and stay off the start town and each other', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            const started = performance.now();
            const list = coloniesAround(gen);
            const ms = performance.now() - started;
            console.info(`[colonies] ${seed}: ${list.length} in ${(2 * AREA + 1) ** 2} cells, placed in ${ms.toFixed(0)} ms`);
            expect(list.length, seed).toBeGreaterThanOrEqual(8);
            expect(coloniesAround(new TerrainGenerator(seed)), seed).toEqual(list);
            const t = gen.town, reach = ColonyConfig.core + ColonyConfig.blend;
            for (const [i, a] of list.entries()) {
                expect(Math.hypot(a.x - t.x, a.z - t.z), a.id).toBeGreaterThan(TownConfig.core + TownConfig.blend + reach);
                for (const b of list.slice(i + 1)) expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} ${b.id}`).toBeGreaterThan(2 * reach);
            }
        }
    });

    it('have a level core with no trees on it, and a paved street from the road to a turning circle', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            for (const c of coloniesAround(gen).slice(0, 4)) {
                const r = ColonyConfig.core - 1;
                for (let du = -r; du <= r; du += 12) for (let dv = -r; dv <= r; dv += 12) {
                    if (du * du + dv * dv > r * r) continue;
                    const w = fromColony(c, du, dv), s = gen.sample(w.x, w.z);
                    expect(Math.abs(s.height - c.y), `${c.id} level`).toBeLessThan(0.05);
                    expect(s.town, c.id).toBeGreaterThan(0.99);
                }
                // The street: paved all the way from the road to the circle.
                const st = c.streets[0];
                for (let u = st.from; u <= st.to; u += 4) {
                    const w = fromColony(c, u, 0);
                    expect(gen.sample(w.x, w.z).road, `${c.id} street at u=${u.toFixed(0)}`).toBeGreaterThan(0.5);
                }
                // The road it hangs off is still there, just behind the start of the street.
                const back = fromColony(c, st.from - 1, 0);
                expect(gen.sample(back.x, back.z).trail, `${c.id} road`).toBeGreaterThan(0.5);
                // No trees on the core.
                const cell = WorldConfig.chunkSize;
                const cx = Math.floor(c.x / cell), cz = Math.floor(c.z / cell);
                const veg = placeVegetation(gen, cx, cz, cell);
                const planted = plannedTrees(gen, cx * cell, cz * cell, cell);
                for (let i = 0; i < veg.length; i += VEG_STRIDE) {
                    const x = cx * cell + veg[i + 2], z = cz * cell + veg[i + 4];
                    if (veg[i] > 1) continue; // trees only (broadleaf, conifer)
                    if (planted.some((p) => Math.hypot(p.x - x, p.z - z) < 0.01)) continue; // in the yards
                    expect(Math.hypot(x - c.x, z - c.z), `${c.id} tree`).toBeGreaterThan(ColonyConfig.core - 8);
                }
            }
        }
    });

    it('lay out a handful of houses facing the street, apart and on the flat core', () => {
        const ms = models();
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            const plots = colonyPlots(ms, pick(gen.seedHash));
            expect(plots.length, seed).toBeGreaterThanOrEqual(5);
            expect(plots.length, seed).toBeLessThanOrEqual(12);
            const c = coloniesAround(gen)[0];
            for (const [i, p] of plots.entries()) {
                const a = { u0: p.u - p.du / 2, u1: p.u + p.du / 2, v0: p.v - p.dv / 2, v1: p.v + p.dv / 2 };
                for (const [u, v] of [[a.u0, a.v0], [a.u1, a.v0], [a.u0, a.v1], [a.u1, a.v1]]) {
                    expect(Math.hypot(u, v)).toBeLessThan(ColonyConfig.core - ColonyConfig.coreMargin + 0.01);
                    const w = fromColony(c, u, v);
                    expect(gen.sample(w.x, w.z).road, `${seed} ${p.model} corner on the street`).toBeLessThan(0.01);
                }
                for (const q of plots.slice(i + 1)) {
                    const apart = Math.abs(p.u - q.u) * 2 >= p.du + q.du + 2 * ColonyConfig.gap - 0.01 || Math.abs(p.v - q.v) * 2 >= p.dv + q.dv - 0.01;
                    expect(apart, `${p.model} vs ${q.model}`).toBe(true);
                }
                const f = MODEL_FRONT[p.model] ?? '+Z';
                const local = { '+Z': [0, 1], '-Z': [0, -1], '+X': [1, 0], '-X': [-1, 0] }[f];
                const fv = local[0] * Math.cos(p.yaw) + local[1] * Math.sin(p.yaw);
                expect(fv * p.facing, `${p.model} faces away`).toBeCloseTo(1, 6);
            }
        }
    });
});

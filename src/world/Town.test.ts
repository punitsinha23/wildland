import { RiverConfig } from '@/world/RiverPlacement';
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { HighwayConfig, TerrainGenerator, TownConfig } from '@/world/TerrainGenerator';
import { plannedTrees, townPlan } from '@/world/SettlementPlan';
import { HOUSE_MODELS, MODEL_FRONT, TownLayoutConfig, townCrossings, townPlots, townStreets, type PlotModel } from '@/world/TownLayout';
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

/**
 * Drive along the highway from the town edge (20 m steps, re-centred on the lane each time) and
 * return the furthest straight-line distance from the town reached, up to `goal`.
 */
function followHighway(gen: TerrainGenerator, dir: number, goal: number): number {
    const t = gen.town;
    let p = gen.fromTown(dir * (TownConfig.core + 50), 0), tx = t.ax * dir, tz = t.az * dir, best = 0;
    for (let i = 0; i < goal / 10; i++) {
        let snap: { x: number; z: number; d: number; tx: number; tz: number } | null = null;
        for (let o = -30; o <= 30; o += 1.5) {
            const x = p.x + tz * o, z = p.z - tx * o, s = gen.sample(x, z);
            if (s.roadWidth === HighwayConfig.halfWidth && (!snap || s.roadDistance < snap.d)) snap = { x, z, d: s.roadDistance, tx: s.roadTangentX, tz: s.roadTangentZ };
        }
        if (!snap) break;
        if (snap.tx * tx + snap.tz * tz < 0) { snap.tx = -snap.tx; snap.tz = -snap.tz; }
        tx = snap.tx; tz = snap.tz;
        p = { x: snap.x + tx * 20, z: snap.z + tz * 20 };
        best = Math.max(best, Math.hypot(snap.x - t.x, snap.z - t.z));
        if (best >= goal) break;
    }
    return best;
}

describe('town', () => {
    it('is the same for the same seed', () => {
        expect(new TerrainGenerator('wildlands').town).toEqual(new TerrainGenerator('wildlands').town);
    });

    it('is where a new game starts, in the middle of the avenue (a highway)', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            const start = gen.startPoint();
            expect(Math.hypot(start.x - gen.town.x, start.z - gen.town.z), seed).toBe(0);
            const s = gen.sample(start.x, start.z);
            expect(s.road, seed).toBeGreaterThan(0.9);
            expect(s.roadWidth, seed).toBe(HighwayConfig.halfWidth);
            expect(s.roadDistance, seed).toBeLessThan(0.5);
        }
    });

    it('has a straight highway avenue through it that carries on beyond the pad', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            for (let u = -(TownConfig.core + TownConfig.blend); u <= TownConfig.core + TownConfig.blend; u += 10) {
                const p = gen.fromTown(u, 0);
                const s = gen.sample(p.x, p.z);
                expect(s.roadWidth, `${seed} u ${u}`).toBe(HighwayConfig.halfWidth);
                expect(s.road, `${seed} u ${u}`).toBeGreaterThan(0.9);
            }
            // …and it keeps going: followed along its own course, it gets 3 km from the town both ways.
            for (const dir of [-1, 1]) expect(followHighway(gen, dir, 3000), `${seed} dir ${dir}`).toBeGreaterThanOrEqual(3000);
        }
    }, 30_000);

    it('has paved side streets that join the avenue', () => {
        const gen = new TerrainGenerator('wildlands');
        const streets = townStreets(TownConfig.core);
        expect(streets.length).toBe(2 + TownLayoutConfig.cross.length);
        for (const st of streets) {
            for (let a = st.from + 2; a <= st.to - 2; a += 7) {
                const p = st.dir === 'u' ? gen.fromTown(a, st.at) : gen.fromTown(st.at, a);
                const s = gen.sample(p.x, p.z);
                expect(s.road, `street ${st.dir}=${st.at} at ${a}`).toBeGreaterThan(0.9);
                expect(s.trail).toBeGreaterThan(0.9); // keeps grass and trees off
            }
        }
        // The cross streets cross the avenue (out to the back streets at least).
        for (const u of TownLayoutConfig.cross) expect(streets.some((st) => st.dir === 'v' && st.at === u && st.from <= -TownLayoutConfig.back && st.to >= TownLayoutConfig.back)).toBe(true);
    });

    it('lays out buildings that face a street, keep their distance and stay on the flat core', () => {
        const pack = JSON.parse(fs.readFileSync('public/models/buildings/buildings.json', 'utf8'));
        const models: PlotModel[] = Object.entries(pack.models).map(([name, m]) => {
            const mm = m as { size: number[] };
            return { name, sizeX: mm.size[0], sizeZ: mm.size[2] };
        });
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            const plots = townPlots(TownConfig.core, models, (a, b) => ((Math.sin(a * 12.9898 + b * 78.233 + gen.seedHash) * 43758.5453) % 1 + 1) % 1);
            expect(plots.length, seed).toBeGreaterThan(30);
            const boxes = plots.map((p) => ({ u0: p.u - p.du / 2, u1: p.u + p.du / 2, v0: p.v - p.dv / 2, v1: p.v + p.dv / 2, p }));
            for (const [i, a] of boxes.entries()) {
                // Inside the flat core, every corner.
                for (const [u, v] of [[a.u0, a.v0], [a.u1, a.v0], [a.u0, a.v1], [a.u1, a.v1]]) {
                    expect(Math.hypot(u, v), `${seed} ${a.p.model}`).toBeLessThan(TownConfig.core - TownLayoutConfig.coreMargin + 0.01);
                    const w = gen.fromTown(u, v);
                    expect(gen.sample(w.x, w.z).road, `${seed} ${a.p.model} corner on a road`).toBeLessThan(0.01);
                }
                // Apart from every other building.
                for (const b of boxes.slice(i + 1)) {
                    const apart = a.u1 + TownLayoutConfig.gap - 0.01 <= b.u0 || b.u1 + TownLayoutConfig.gap - 0.01 <= a.u0
                        || a.v1 + TownLayoutConfig.gap - 0.01 <= b.v0 || b.v1 + TownLayoutConfig.gap - 0.01 <= a.v0;
                    expect(apart, `${seed} ${a.p.model} vs ${b.p.model}`).toBe(true);
                }
                // A street right in front of it…
                const front = a.p.facing > 0 ? a.v1 : a.v0;
                const w = gen.fromTown(a.p.u, front + a.p.facing * ((HOUSE_MODELS.includes(a.p.model) ? TownLayoutConfig.setback.street : TownLayoutConfig.setback.avenue) + 1.5));
                expect(gen.sample(w.x, w.z).road, `${seed} ${a.p.model} has no street in front`).toBeGreaterThan(0.5);
                // …and the model's front side turned towards it.
                const m = models.find((x) => x.name === a.p.model)!;
                const f = MODEL_FRONT[m.name] ?? '+Z';
                const local = { '+Z': [0, 1], '-Z': [0, -1], '+X': [1, 0], '-X': [-1, 0] }[f];
                // Model (x, z) → town (u, v) for a turn θ: +Z → (cos θ, sin θ), +X → (−sin θ, cos θ).
                const th = a.p.yaw, fv = local[0] * Math.cos(th) + local[1] * Math.sin(th);
                expect(fv * a.p.facing, `${seed} ${a.p.model} faces away`).toBeCloseTo(1, 6);
            }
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

    it('plants trees clear of the buildings, the streets and the crossings', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed), t = gen.town, r = TownConfig.core, plots = townPlan(gen.seedHash);
            const trees = plannedTrees(gen, t.x - r, t.z - r, 2 * r);
            expect(trees.length, seed).toBeGreaterThan(20);
            for (const tree of trees) {
                const { u, v } = gen.toTown(tree.x, tree.z);
                if (Math.abs(v) < 12) expect(Math.abs(v)).toBeGreaterThan(9.5); // on the avenue's pavement
                else expect(gen.sample(tree.x, tree.z).road, `${seed} tree at ${u}, ${v}`).toBeLessThan(0.01);
                for (const p of plots) expect(Math.abs(u - p.u) > p.du / 2 + 0.3 || Math.abs(v - p.v) > p.dv / 2 + 0.3, `${seed} tree in ${p.model}`).toBe(true);
                for (const c of townCrossings()) expect(u > c.u0 && u < c.u1 && v > c.v0 && v < c.v1).toBe(false);
            }
        }
    });

    it('has no lakes, houses or wild trees in its core', () => {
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
                    const planted = plannedTrees(gen, cx * size, cz * size, size);
                    for (let i = 0; i < veg.length; i += VEG_STRIDE) {
                        const x = cx * size + veg[i + 2], z = cz * size + veg[i + 4];
                        if (planted.some((p) => Math.hypot(p.x - x, p.z - z) < 0.01)) continue;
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
                if (s.riverHalf > 0 && s.river < s.riverHalf + RiverConfig.reach) continue; // the sides of its valley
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

    it('surround the town, where everyone starts', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed);
            expect(gen.sample(gen.town.x, gen.town.z).plains, seed).toBe(1);
            expect(Math.hypot(gen.home.x, gen.home.z), `${seed}: home is near the world's centre`).toBeLessThan(4000);
        }
    });
});

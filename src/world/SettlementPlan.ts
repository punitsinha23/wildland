import { ColonyConfig, colonyPlots, fromColony, hash01, type ColonySite } from '@/world/ColonyPlacement';
import { townPlots, HOUSE_MODELS, TownLayoutConfig, type Plot, type PlotModel } from '@/world/TownLayout';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';

/**
 * Where everything in the town and the colonies stands: which building on which plot, what is in
 * its yard and which trees grow there. Pure and seeded, so the page (which draws the buildings)
 * and the terrain worker (which plants the trees) always agree.
 */

/** Footprints (m) of the models in use, as in public/models/buildings/buildings.json. */
export const PLOT_MODELS: PlotModel[] = ([
    ['store_small1', 8.32, 12.59], ['store_small2', 10.16, 21.18], ['store_small3', 6.06, 13.59], ['store_small4', 8.03, 25.87],
    ['store_small5', 8.38, 20.12], ['store_small6', 12.02, 21.44], ['store_small7', 8, 20.83], ['store_small8', 12.38, 20.09],
    ['house_old1', 6.9, 7.82], ['wooden_building2', 14.23, 15.38], ['wooden_building3', 11.23, 19.06], ['wooden_building4', 27.73, 14.49], ['wooden_building5', 9.16, 16.99],
] as const).map(([name, sizeX, sizeZ]) => ({ name, sizeX, sizeZ }));

export function townPlan(seed: number): Plot[] {
    return townPlots(TownConfig.core, PLOT_MODELS, (frontage, slot) => hash01(frontage, slot, 7100, seed));
}

/** The houses of one colony (seeded by its cell, so neighbouring colonies differ). */
export function colonyPlan(site: ColonySite, seed: number): Plot[] {
    const [cx, cz] = site.id.split(':').slice(1).map(Number);
    return colonyPlots(PLOT_MODELS, (side, slot) => hash01(cx * 7 + side, cz * 13 + slot, 7000, seed));
}

/** A home's front yard. `a` runs along the front of the house from its middle (+u), `b` out from it towards the street. */
export interface Yard {
    /** Metres from the front of the house to the pavement (or the street, where there is none). */
    depth: number;
    /** Which side the driveway is on (sign of `a`), and its edges |a|. */
    drive: 1 | -1;
    driveFrom: number;
    driveTo: number;
    border: 'fence' | 'hedge' | 'none';
    /** Seeded 0..1 for the details. */
    roll: (k: number) => number;
}

/** The yard of a plot; null for shops, whose doors open onto the pavement. */
export function yardOf(plot: Plot, place: 'town' | 'colony', seed: number): Yard | null {
    if (!HOUSE_MODELS.includes(plot.model)) return null;
    const roll = (k: number) => hash01(Math.round(plot.u * 10), Math.round(plot.v * 10), 7200 + k, seed);
    const border = roll(1) < 0.5 ? 'fence' : roll(1) < 0.8 ? 'hedge' : 'none';
    return {
        depth: place === 'town' ? TownLayoutConfig.setback.street - TownLayoutConfig.houseWalk : ColonyConfig.setback,
        drive: roll(2) < 0.5 ? 1 : -1, driveFrom: plot.du / 2 + 0.3, driveTo: plot.du / 2 + 3.1, border, roll,
    };
}

/** A planted tree: WORLD position, height (m) and a 0..1 that picks its model and turn. */
export interface PlannedTree { x: number; z: number; height: number; pick: number }

/** Trees in the yards of a set of plots, in the settlement's frame. */
function yardTrees(plots: Plot[], place: 'town' | 'colony', seed: number, reach: number): { u: number; v: number; height: number; pick: number }[] {
    const out: { u: number; v: number; height: number; pick: number }[] = [];
    const add = (u: number, v: number, height: number, pick: number) => {
        if (Math.hypot(u, v) > reach) return;
        if (plots.some((p) => Math.abs(u - p.u) < p.du / 2 + 1.5 && Math.abs(v - p.v) < p.dv / 2 + 1.5)) return;
        if (out.some((t) => Math.hypot(t.u - u, t.v - v) < 7)) return;
        out.push({ u, v, height, pick });
    };
    for (const p of plots) {
        const yard = yardOf(p, place, seed);
        if (!yard) continue;
        const { roll, drive, depth } = yard;
        // One on the lawn, at the corner away from the driveway; one or two behind the house.
        if (roll(3) < 0.75) add(p.u - drive * (p.du / 2 + 0.4), p.v + p.facing * (p.dv / 2 + depth * 0.62), 7.5 + 2.5 * roll(4), roll(5));
        for (const k of [0, 1]) if (roll(6 + k) < 0.6) {
            add(p.u + (roll(8 + k) - 0.5) * p.du + (k ? 6 : -4), p.v - p.facing * (p.dv / 2 + 3.5 + 3 * roll(10 + k)), 9 + 4 * roll(12 + k), roll(14 + k));
        }
    }
    return out;
}

/** Trees along the avenue's pavements, in the town frame: clear of the side streets and of the crossings. */
function avenueTrees(seed: number): { u: number; v: number; height: number; pick: number }[] {
    const out: { u: number; v: number; height: number; pick: number }[] = [], cfg = TownLayoutConfig;
    for (const side of [-1, 1]) for (let k = 0; k < 11; k++) {
        const r = (n: number) => hash01(k, side, 7300 + n, seed);
        const u = -92 + k * 18 + 5 * r(1);
        if (r(2) > 0.85 || cfg.cross.some((c) => Math.abs(u - c) < 11) || cfg.crossings.some((c) => Math.abs(u - c) < 4)) continue;
        out.push({ u, v: side * 10, height: 7 + 1.5 * r(3), pick: r(4) });
    }
    return out;
}

const cache = new WeakMap<TerrainGenerator, Map<string, PlannedTree[]>>();

/** Every planted tree of the town and the colonies with x0 ≤ x < x0 + size, z0 ≤ z < z0 + size (WORLD). */
export function plannedTrees(gen: TerrainGenerator, x0: number, z0: number, size: number): PlannedTree[] {
    let known = cache.get(gen);
    if (!known) cache.set(gen, known = new Map());
    const cx = x0 + size / 2, cz = z0 + size / 2, reach = size * 0.71, out: PlannedTree[] = [];
    const take = (list: PlannedTree[]) => { for (const t of list) if (t.x >= x0 && t.x < x0 + size && t.z >= z0 && t.z < z0 + size) out.push(t); };
    if (Math.hypot(cx - gen.town.x, cz - gen.town.z) < reach + TownConfig.core) {
        let list = known.get('town');
        if (!list) {
            const all = [...avenueTrees(gen.seedHash), ...yardTrees(townPlan(gen.seedHash), 'town', gen.seedHash, TownConfig.core - 3)];
            known.set('town', list = all.map((t) => ({ ...gen.fromTown(t.u, t.v), height: t.height, pick: t.pick })));
        }
        take(list);
    }
    for (const site of gen.coloniesNear(cx, cz, reach + ColonyConfig.core)) {
        let list = known.get(site.id);
        if (!list) known.set(site.id, list = yardTrees(colonyPlan(site, gen.seedHash), 'colony', gen.seedHash, ColonyConfig.core - 3)
            .map((t) => ({ ...fromColony(site, t.u, t.v), height: t.height, pick: t.pick })));
        take(list);
    }
    return out;
}

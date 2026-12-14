/**
 * The town's street plan and building plots, in the town's own frame:
 *   u = metres along the main avenue (the highway through the town), v = metres across it.
 * Pure data from the town's size and the building sizes, so the terrain (which paves the
 * streets) and the buildings (which stand on the plots) always agree.
 *
 *     │       │  ─────────── homes (facing the outer street) ────────────────────
 *     │ cross │      outer street (v = +outer)
 *     │streets│  ─────────── homes, back to back with the row below ─────────────
 *     │       │  ─────────── homes (facing the back street) ─────────────────────
 *     │       │      back street (v = +back)
 *     │       │  ─────────── shops, diners and the gas station face the avenue ──
 *   ══╪═══════╪══ avenue (the highway, v = 0) ═════════════════════════════════
 *     │       │  ─────────── the same on the other side ──────────────────────
 *
 * Every building faces a street, and every street reaches the avenue through a cross street.
 */
export const TownLayoutConfig = {
    /** Half-width (m) of the side streets (narrow, two lanes). */
    streetHalfWidth: 3.5,
    /**
     * Back streets (and outer streets, if any: null for none) run along the avenue at these |v| (m).
     * Shops line the avenue; houses line the far side of each back street and both sides of each
     * outer street, their back yards meeting in the middle of the block. The start town is small
     * now (more of the houses are out in the colonies, ColonyPlacement.ts): back streets only.
     */
    back: 46,
    outer: null as number | null,
    /** Cross streets (from the avenue out to the farthest street) at these u (m). */
    cross: [-58, 58],
    /** Space (m) between a street's edge and the front of the buildings: pavement and front yard. */
    setback: { avenue: 3, street: 3.5 },
    /** Deepest building (m, front to back) on the avenue and on the house streets. */
    depth: { avenue: 26, street: 41 },
    /** Gap (m) between neighbouring buildings, and kept clear around streets they don't face. */
    gap: 4,
    streetClearance: 3,
    /** Buildings stay this far (m) inside the edge of the pad's flat core. */
    coreMargin: 6,
};

/** Which side of each model is its front (door, porch, shop window, garage): checked by eye. Default +Z. */
export const MODEL_FRONT: Record<string, '+Z' | '-Z' | '+X' | '-X'> = {
    unmobile_home1: '+X', trailer_h1: '-X', trailer_h2: '-X', lot11: '-Z', lot13: '-Z', lot17: '+X',
};
/** Shops, diners, sheds and the gas station: along the avenue. */
export const AVENUE_MODELS = ['diner1', 'diner2', 'quonset_hut1', 'store_small1', 'store_small2', 'store_small3', 'store_small4',
    'store_small5', 'store_small6', 'store_small7', 'store_small8', 'lot16', 'lot17'];
/** Single homes: along the house streets. (lot1–lot10 are clusters of houses facing every way: not used.) */
export const HOUSE_MODELS = ['lot11', 'lot12', 'lot13', 'lot14', 'lot15', 'house_old1', 'unmobile_home1', 'trailer_h1', 'trailer_h2',
    'wooden_building1', 'wooden_building2', 'wooden_building3', 'wooden_building4', 'wooden_building5'];

export interface Street {
    /** 'u': runs along the avenue at v = `at`; 'v': runs across it at u = `at`. */
    dir: 'u' | 'v';
    at: number;
    from: number;
    to: number;
    halfWidth: number;
}

/**
 * A building on a plot: model name, centre (u, v), its extent along the avenue (du) and across
 * it (dv), which way its front faces (+1: +v, −1: −v), and its yaw in the town frame (added to
 * the town's yaw).
 */
export interface Plot { model: string; u: number; v: number; du: number; dv: number; facing: 1 | -1; yaw: number }

/** A model's size (m) in its own frame. */
export interface PlotModel { name: string; sizeX: number; sizeZ: number }

/**
 * The yaw (town frame) that turns a model's front towards ±v, and its extent along and across
 * the street. In the town frame a model turned by θ has +Z → (cos θ, sin θ), +X → (−sin θ, cos θ).
 */
export function orient(m: PlotModel, facing: 1 | -1): { yaw: number; along: number; depth: number } {
    const front = MODEL_FRONT[m.name] ?? '+Z';
    const half = Math.PI / 2;
    switch (front) {
        case '+Z': return { yaw: facing * half, along: m.sizeX, depth: m.sizeZ };
        case '-Z': return { yaw: -facing * half, along: m.sizeX, depth: m.sizeZ };
        case '+X': return { yaw: facing > 0 ? 0 : Math.PI, along: m.sizeZ, depth: m.sizeX };
        case '-X': return { yaw: facing > 0 ? Math.PI : 0, along: m.sizeZ, depth: m.sizeX };
    }
}

/** The side streets (the avenue itself is the highway). Each stays inside the flat core. */
export function townStreets(core: number, cfg = TownLayoutConfig): Street[] {
    const r = core - 2;
    const hw = cfg.streetHalfWidth;
    const out: Street[] = [];
    for (const v of cfg.outer === null ? [cfg.back] : [cfg.back, cfg.outer]) {
        const reach = Math.sqrt(Math.max(0, r * r - v * v));
        for (const s of [-1, 1]) out.push({ dir: 'u', at: s * v, from: -reach, to: reach, halfWidth: hw });
    }
    for (const u of cfg.cross) {
        const reach = Math.min(cfg.outer ?? cfg.back, Math.sqrt(Math.max(0, r * r - u * u)));
        out.push({ dir: 'v', at: u, from: -reach, to: reach, halfWidth: hw });
    }
    return out;
}

/** Distance (m) from (u, v) to a street's centre line (round ends), and the position along it. */
export function streetDistance(s: Street, u: number, v: number): { d: number; along: number } {
    const along = s.dir === 'u' ? u : v, off = s.dir === 'u' ? v - s.at : u - s.at;
    const past = along < s.from ? s.from - along : along > s.to ? along - s.to : 0;
    return { d: Math.hypot(off, past), along };
}

export interface Box { u0: number; u1: number; v0: number; v1: number }
export const overlaps = (a: Box, b: Box, gap: number) =>
    a.u0 < b.u1 + gap && b.u0 < a.u1 + gap && a.v0 < b.v1 + gap && b.v0 < a.v1 + gap;

/**
 * Building plots along every street: both sides of the avenue (shops), the far side of each back
 * street and both sides of each outer street (homes). Every building's front faces its street. `pick(frontage, slot)` is a 0..1 random number (seeded) to choose models.
 * Buildings never overlap each other (≥ `gap` apart) or a street, and stay on the flat core.
 */
export function townPlots(core: number, models: PlotModel[], pick: (frontage: number, slot: number) => number, cfg = TownLayoutConfig): Plot[] {
    const streets = townStreets(core, cfg);
    const r = core - cfg.coreMargin;
    const streetBoxes: Box[] = [
        { u0: -core, u1: core, v0: -9, v1: 9 }, // the avenue (highway half-width)
        ...streets.map((s) => s.dir === 'u'
            ? { u0: s.from, u1: s.to, v0: s.at - s.halfWidth, v1: s.at + s.halfWidth }
            : { u0: s.at - s.halfWidth, u1: s.at + s.halfWidth, v0: s.from, v1: s.to }),
    ];
    const byName = new Map(models.map((m) => [m.name, m]));
    const avenue = AVENUE_MODELS.map((n) => byName.get(n)).filter((m): m is PlotModel => !!m);
    const houses = HOUSE_MODELS.map((n) => byName.get(n)).filter((m): m is PlotModel => !!m);
    const hw = cfg.streetHalfWidth;
    // Frontages: a street line (v), its half-width, which side the buildings are on, setback, deepest building, models.
    const frontages: { at: number; hw: number; side: number; setback: number; depth: number; list: PlotModel[] }[] = [];
    for (const side of [-1, 1]) {
        frontages.push({ at: 0, hw: 9, side, setback: cfg.setback.avenue, depth: cfg.depth.avenue, list: avenue });
        frontages.push({ at: side * cfg.back, hw, side, setback: cfg.setback.street, depth: cfg.depth.street, list: houses });
        if (cfg.outer === null) continue;
        frontages.push({ at: side * cfg.outer, hw, side: -side, setback: cfg.setback.street, depth: cfg.depth.street, list: houses });
        frontages.push({ at: side * cfg.outer, hw, side, setback: cfg.setback.street, depth: cfg.depth.street, list: houses });
    }
    const placed: Box[] = [];
    const out: Plot[] = [];
    frontages.forEach((f, fi) => {
        const near = f.at + f.side * (f.hw + f.setback); // the building fronts line up here
        const facing = (f.side < 0 ? 1 : -1) as 1 | -1;  // towards the street
        const own = f.at === 0 ? streetBoxes[0] : streetBoxes.find((b) => b.v0 < f.at && b.v1 > f.at && b.u1 - b.u0 > b.v1 - b.v0);
        const fits = f.list.filter((m) => orient(m, facing).depth <= f.depth);
        if (!fits.length) return;
        let slot = 0;
        for (let u = -r; u < r;) {
            // Try a few models at this spot, then move on.
            let done = false;
            for (let attempt = 0; attempt < 4 && !done; attempt++) {
                const m = fits[Math.floor(pick(fi, slot * 4 + attempt) * fits.length)];
                const o = orient(m, facing);
                const v0 = near, v1 = near + f.side * o.depth;
                const box: Box = { u0: u, u1: u + o.along, v0: Math.min(v0, v1), v1: Math.max(v0, v1) };
                const corners = [[box.u0, box.v0], [box.u1, box.v0], [box.u0, box.v1], [box.u1, box.v1]];
                if (!corners.every(([a, b]) => a * a + b * b < r * r)) continue;
                // Clear of every street but the one it faces (that one is `setback` away by construction).
                if (streetBoxes.some((s) => s !== own && overlaps(box, s, cfg.streetClearance))) continue;
                if (placed.some((p) => overlaps(box, p, cfg.gap))) continue;
                placed.push(box);
                out.push({ model: m.name, u: (box.u0 + box.u1) / 2, v: (box.v0 + box.v1) / 2, du: o.along, dv: o.depth, facing, yaw: o.yaw });
                u = box.u1 + cfg.gap;
                done = true;
            }
            slot++;
            if (!done) u += 3;
        }
    });
    return out;
}

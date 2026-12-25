/**
 * The town's street plan and building plots, in the town's own frame:
 *   u = metres along the main avenue (the highway through the town), v = metres across it.
 * Pure data from the town's size and the building sizes, so the terrain (which paves the
 * streets) and the buildings (which stand on the plots) always agree.
 *
 *     │       │  ─────────── homes, facing the back street ──────────────────────
 *     │ cross │      back street (v = +back)
 *     │streets│  ─────────── homes on this side too, their yards behind the shops ─
 *     │       │  ─────────── shops face the avenue ──────────────────────────────
 *   ══╪═══════╪══ avenue (the highway, v = 0) ═════════════════════════════════
 *     │       │  ─────────── the same on the other side ──────────────────────
 *
 * Every building faces a street, and every street reaches the avenue through a cross street.
 */
export const TownLayoutConfig = {
    /** Half-width (m) of the side streets (narrow, two lanes). */
    streetHalfWidth: 3.5,
    /** Back streets run along the avenue at these |v| (m), homes on both sides: far enough out for two rows of buildings between. */
    back: 68,
    /** Cross streets (from the avenue out to the farthest street) at these u (m). */
    cross: [-58, 58],
    /** Zebra crossings over the avenue away from the cross streets, at these u (m). */
    crossings: [-24, 24],
    /** Space (m) between a street's edge and the front of the buildings: pavement, and by the homes a front yard. */
    setback: { avenue: 3, street: 6.8 },
    /** How far (m) the pavement of a side street reaches past the street's edge: the front yards begin there. */
    houseWalk: 1.3,
    /** Deepest building (m, front to back) on the avenue and on the house streets. */
    depth: { avenue: 26, street: 20 },
    /** Gap (m) between neighbours: shops, homes (room for a driveway each), and between the yards of homes and the shops behind. */
    gap: 4,
    houseGap: 7,
    /** Kept clear around streets a building doesn't face (m). */
    streetClearance: 5,
    /** Buildings stay this far (m) inside the edge of the pad's flat core. */
    coreMargin: 6,
};

/** Which side of each model is its front (door, porch, shop window): checked by eye. Default +Z. */
export const MODEL_FRONT: Record<string, '+Z' | '-Z' | '+X' | '-X'> = {};
/** Shops: along the avenue. */
export const AVENUE_MODELS = ['store_small1', 'store_small2', 'store_small3', 'store_small4', 'store_small5', 'store_small6', 'store_small7', 'store_small8'];
/** Homes: along the house streets and in the colonies. */
export const HOUSE_MODELS = ['house_old1', 'wooden_building2', 'wooden_building3', 'wooden_building4', 'wooden_building5'];
/** How often each home is picked (one entry per share): mostly the family-sized ones, the long ranch house now and then. */
export const HOUSE_PICKS = ['house_old1', 'house_old1', 'house_old1', 'wooden_building2', 'wooden_building2', 'wooden_building2', 'wooden_building5', 'wooden_building5', 'wooden_building3', 'wooden_building4'];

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
    const along = Math.sqrt(Math.max(0, r * r - cfg.back * cfg.back));
    for (const s of [-1, 1]) out.push({ dir: 'u', at: s * cfg.back, from: -along, to: along, halfWidth: hw });
    for (const u of cfg.cross) {
        const reach = Math.min(cfg.back, Math.sqrt(Math.max(0, r * r - u * u)));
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
 * Building plots along every street: both sides of the avenue (shops) and both sides of each back
 * street (homes). Every building's front faces its street. `pick(frontage, slot)` is a 0..1 random number (seeded) to choose models.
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
    const houses = HOUSE_PICKS.map((n) => byName.get(n)).filter((m): m is PlotModel => !!m);
    const hw = cfg.streetHalfWidth;
    // Frontages: a street line (v), its half-width, which side the buildings are on, setback, deepest building, models.
    const frontages: { at: number; hw: number; side: number; setback: number; depth: number; gap: number; list: PlotModel[] }[] = [];
    for (const side of [-1, 1]) {
        frontages.push({ at: 0, hw: 9, side, setback: cfg.setback.avenue, depth: cfg.depth.avenue, gap: cfg.gap, list: avenue });
        for (const s of [side, -side]) frontages.push({ at: side * cfg.back, hw, side: s, setback: cfg.setback.street, depth: cfg.depth.street, gap: cfg.houseGap, list: houses });
    }
    const placed: Box[] = [];
    const out: Plot[] = [];
    frontages.forEach((f, fi) => {
        const near = f.at + f.side * (f.hw + f.setback); // the building fronts line up here
        const facing = (f.side < 0 ? 1 : -1) as 1 | -1;  // towards the street
        const own = f.at === 0 ? streetBoxes[0] : streetBoxes.find((b) => b.v0 < f.at && b.v1 > f.at && b.u1 - b.u0 > b.v1 - b.v0);
        const fits = f.list.filter((m) => orient(m, facing).depth <= f.depth);
        if (!fits.length) return;
        let slot = 0, last = '';
        for (let u = -r; u < r;) {
            // Try a few models at this spot, then move on.
            let done = false;
            for (let attempt = 0; attempt < 4 && !done; attempt++) {
                const m = fits[Math.floor(pick(fi, slot * 4 + attempt) * fits.length)];
                if (m.name === last && attempt < 3) continue; // no twins side by side
                const o = orient(m, facing);
                const v0 = near, v1 = near + f.side * o.depth;
                const box: Box = { u0: u, u1: u + o.along, v0: Math.min(v0, v1), v1: Math.max(v0, v1) };
                const corners = [[box.u0, box.v0], [box.u1, box.v0], [box.u0, box.v1], [box.u1, box.v1]];
                if (!corners.every(([a, b]) => a * a + b * b < r * r)) continue;
                // Clear of every street but the one it faces (that one is `setback` away by construction).
                if (streetBoxes.some((s) => s !== own && overlaps(box, s, cfg.streetClearance))) continue;
                if (placed.some((p) => overlaps(box, p, cfg.gap))) continue;
                placed.push(box);
                last = m.name;
                out.push({ model: m.name, u: (box.u0 + box.u1) / 2, v: (box.v0 + box.v1) / 2, du: o.along, dv: o.depth, facing, yaw: o.yaw });
                u = box.u1 + f.gap;
                done = true;
            }
            slot++;
            if (!done) u += 3;
        }
    });
    return out;
}

/** The pavement's top above the road (m), and its width along the avenue and along the side streets. */
export const KERB_HEIGHT = 0.12;
const PAVEMENT = { avenue: 2.9, street: 1.9 };
/** The kerb stands this far in on the asphalt (m), over its crumbled edge. */
const KERB_INSET = 0.6;

/** One straight stretch of pavement (town frame). `kerb`: which of its long sides faces the road. */
export interface Pavement extends Box { dir: 'u' | 'v'; kerb: 1 | -1 }

/**
 * Pavements along both sides of the avenue and every side street, with gaps where another street
 * joins. At a corner the pavement along the avenue (or a back street) runs up to the crossing
 * street, and the crossing street's own begins behind it, so they never overlap.
 */
export function townPavements(core: number, cfg = TownLayoutConfig): Pavement[] {
    const avenue: Street = { dir: 'u', at: 0, from: -(core - 4), to: core - 4, halfWidth: 9 };
    const streets = [avenue, ...townStreets(core, cfg)], width = (s: Street) => (s === avenue ? PAVEMENT.avenue : PAVEMENT.street);
    const out: Pavement[] = [];
    for (const s of streets) for (const side of [-1, 1] as const) {
        const edge = s.at + side * (s.halfWidth - KERB_INSET), far = edge + side * width(s);
        const cuts = streets.filter((o) => o.dir !== s.dir && edge > o.from - o.halfWidth && edge < o.to + o.halfWidth)
            .map((o) => { const half = o.halfWidth - KERB_INSET + (s.dir === 'v' ? width(o) : 0); return [o.at - half, o.at + half]; })
            .sort((a, b) => a[0] - b[0]);
        let from = s.from;
        for (const [a, b] of [...cuts, [s.to, Infinity]]) {
            const to = Math.min(a, s.to), lo = Math.min(edge, far), hi = Math.max(edge, far);
            if (to - from > 2) out.push({ dir: s.dir, kerb: side === 1 ? -1 : 1, ...(s.dir === 'u' ? { u0: from, u1: to, v0: lo, v1: hi } : { u0: lo, u1: hi, v0: from, v1: to }) });
            from = Math.max(from, b);
        }
    }
    return out;
}

/** A zebra crossing (town frame). Its stripes run along `stripes`: the way the traffic goes. */
export interface Crossing extends Box { stripes: 'u' | 'v' }

/** Zebra crossings: over the avenue on both sides of every cross street and at `crossings`, over the mouths of the cross streets, and where they meet the back streets. */
export function townCrossings(cfg = TownLayoutConfig): Crossing[] {
    const out: Crossing[] = [], hw = cfg.streetHalfWidth - KERB_INSET, wide = 9 - KERB_INSET;
    const avenue = (u: number) => out.push({ u0: u - 1.5, u1: u + 1.5, v0: -wide, v1: wide, stripes: 'u' });
    cfg.crossings.forEach(avenue);
    for (const at of cfg.cross) for (const side of [-1, 1]) {
        avenue(at + side * (cfg.streetHalfWidth + 2.6));
        const mouth = side * (wide + 1.45), end = side * (cfg.back - cfg.streetHalfWidth - 1);
        for (const v of [mouth, end]) out.push({ u0: at - hw, u1: at + hw, v0: v - 1.2, v1: v + 1.2, stripes: 'v' });
        for (const s of [-1, 1]) {
            const u = at + s * (cfg.streetHalfWidth + 2);
            out.push({ u0: u - 1.2, u1: u + 1.2, v0: side * cfg.back - hw, v1: side * cfg.back + hw, stripes: 'u' });
        }
    }
    return out;
}

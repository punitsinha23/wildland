import { FoundCarConfig } from '@/config/FoundCarConfig';
import { roadCarInCell, townCars, type CarSpot } from '@/world/CarPlacement';
import { HighwayConfig, newTerrainSample, TownConfig, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';

export type PropModel = 'wooden_fence_building_farm' | 'electric_pole' | 'wrecked_car' | 'old_car_wreck' | 'roadblock' | 'concrete_roadblock';

/** One prop in WORLD coordinates. `heading`: the way its long side points (0 = +Z, π/2 = +X). */
export interface PropSpot { model: PropModel; x: number; z: number; heading: number }

export const RoadPropsConfig = {
    /** The world in cells this big (m); each one a road runs through is a place for one scene. */
    cellSize: 56,
    /** Roads are looked for at points this far (m) apart: less than a two-lane road and its edges are wide. */
    probe: 9,
    /** Within this far (m) of the middle of the town, or of a colony, the roads are full of wreckage... */
    nearTown: 450,
    nearColony: 280,
    /** ...with this chance of a scene in each cell. */
    debris: 0.55,
    /** Out in the country: one lone wreck, with none in this many cells all round (2: one every kilometre or two of road). */
    loneWreckApart: 2,
    /** Now and then a short, straight row of dividers on the highway's centre line: none in this many cells all round, blocks in a row, metres apart. */
    divider: { apart: 2, blocks: [5, 8], spacing: 2.3 },
    /** Short fences along the right edge of the road (as you drive out from the start): none in this many cells all round, panels, metres from the paving. */
    fence: { apart: 1, panels: [2, 4], length: 7.05, offset: { highway: 2.9, road: 2.6 } },
    /** Nothing this close (m) to where you start, or to a car that can be driven. */
    startClear: 26,
    carClear: 6.5,
};

/** A point on a road's centre line and the road's direction there. */
interface RoadPoint { x: number; z: number; tx: number; tz: number; halfWidth: number; town: number }

const _s = newTerrainSample();

function hash01(x: number, z: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(x + salt * 71, 0x27d4eb2d) ^ Math.imul(z - salt * 19, 0x165667b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** From a point on a road to its centre line, or null (at a junction the lines can be muddled). */
function toCentre(gen: TerrainGenerator, x: number, z: number, s: TerrainSample): RoadPoint | null {
    for (let k = 0; k < 7; k++) {
        if (s.roadWidth <= 0 || !Number.isNaN(s.tunnelFloor)) return null;
        if (s.roadDistance < 0.05 || (k > 4 && s.roadDistance < 0.5)) return { x, z, tx: s.roadTangentX, tz: s.roadTangentZ, halfWidth: s.roadWidth, town: s.town };
        const nx = s.roadTangentZ, nz = -s.roadTangentX, d = s.roadDistance * s.roadSide, before = s.roadDistance;
        gen.sample(x - nx * d, z - nz * d, s);
        if (s.roadWidth > 0 && s.roadDistance < before) { x -= nx * d; z -= nz * d; continue; }
        // Cross streets count their sides the other way round.
        x += nx * d; z += nz * d;
        gen.sample(x, z, s);
    }
    return null;
}

/** Where a road runs through a cell, if one does. Points are tried in a seeded order of rows and columns. */
function roadInCell(gen: TerrainGenerator, cx: number, cz: number): RoadPoint | null {
    const c = RoadPropsConfig, n = Math.floor(c.cellSize / c.probe), step = c.cellSize / n;
    const sx = Math.floor(hash01(cx, cz, 1, gen.seedHash) * n), sz = Math.floor(hash01(cx, cz, 2, gen.seedHash) * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const x = cx * c.cellSize + (((i + sx) % n) + 0.5) * step, z = cz * c.cellSize + (((j + sz) % n) + 0.5) * step;
        gen.sample(x, z, _s);
        if (_s.road < 0.3) continue;
        const p = toCentre(gen, x, z, _s);
        // The centre line may be over the border: that cell finds it itself.
        if (p && Math.floor(p.x / c.cellSize) === cx && Math.floor(p.z / c.cellSize) === cz) return p;
    }
    return null;
}

/** Is a fence panel clear of every road, street and trail along its whole length (not just at its centre)? */
export function fenceClear(gen: TerrainGenerator, x: number, z: number, heading: number): boolean {
    const lx = Math.sin(heading), lz = Math.cos(heading);
    for (let f = -4.2; f <= 4.21; f += 1.4) {
        gen.sample(x + lx * f, z + lz * f, _s);
        if (_s.road > 0.15 || _s.trail > 0.3) return false;
    }
    return true;
}

/** Drivable cars left near a point, which nothing may stand on. */
function carsNear(gen: TerrainGenerator, x: number, z: number): CarSpot[] {
    const c = FoundCarConfig.cellSize, out: CarSpot[] = [], r = 40;
    for (let cx = Math.floor((x - r) / c); cx <= Math.floor((x + r) / c); cx++) for (let cz = Math.floor((z - r) / c); cz <= Math.floor((z + r) / c); cz++) {
        const car = roadCarInCell(gen, cx, cz);
        if (car) out.push(car);
    }
    return out;
}

/**
 * What stands on and along the road in one cell: wrecks, crashes, barricades (always with a way
 * through), fences and power poles. Pure: seed and cell only, so everyone in a match gets the same.
 */
export function roadPropsInCell(gen: TerrainGenerator, cx: number, cz: number): PropSpot[] {
    const c = RoadPropsConfig, road = roadInCell(gen, cx, cz);
    if (!road || road.town > 0.02) return []; // the town has its own (townProps); colonies' streets stay clear
    const r = (k: number) => hash01(cx, cz, k + 20, gen.seedHash);
    const out: PropSpot[] = [], heading = Math.atan2(road.tx, road.tz), highway = road.halfWidth >= HighwayConfig.halfWidth;
    /** `v` metres across the road (+: the same side all along it), `u` along it. */
    const at = (u: number, v: number) => ({ x: road.x + road.tx * u + road.tz * v, z: road.z + road.tz * u - road.tx * v });
    const t = gen.town, settled = Math.hypot(road.x - t.x, road.z - t.z) < c.nearTown || gen.coloniesNear(road.x, road.z, c.nearColony).length > 0;
    const divided = highway && outranks(gen, cx, cz, c.divider.apart, 7);
    if (divided) {
        const n = c.divider.blocks[0] + Math.floor(r(13) * (c.divider.blocks[1] - c.divider.blocks[0] + 1));
        for (const p of alongRoad(gen, road, n, c.divider.spacing, 0)) out.push({ model: 'concrete_roadblock', ...p });
    }
    if (settled ? r(1) < c.debris : outranks(gen, cx, cz, c.loneWreckApart, 9)) {
        const cars = carsNear(gen, road.x, road.z);
        for (const p of settled ? scene(r, road.halfWidth, highway, divided) : loneWreck(r, road.halfWidth, highway)) {
            const w = at(p.u, p.v);
            if (cars.some((o) => Math.hypot(o.x - w.x, o.z - w.z) < c.carClear)) continue;
            // On a tight bend the straight scene can run off the road: leave those pieces out.
            gen.sample(w.x, w.z, _s);
            if (highway ? _s.road < 0.3 : _s.roadDistance > 9) continue;
            out.push({ model: p.model, ...w, heading: heading + p.turn });
        }
    }
    if (outranks(gen, cx, cz, c.fence.apart, 8)) {
        const f = c.fence, n = f.panels[0] + Math.floor(r(4) * (f.panels[1] - f.panels[0] + 1));
        for (const p of alongRoad(gen, road, n, f.length, -(road.halfWidth + (highway ? f.offset.highway : f.offset.road)))) {
            if (fenceClear(gen, p.x, p.z, p.heading)) out.push({ model: 'wooden_fence_building_farm', ...p });
        }
    }
    // A power line follows the highways, always on the other side from the fences.
    if (highway) {
        const w = at(0, road.halfWidth + 8);
        gen.sample(w.x, w.z, _s);
        if (_s.road < 0.1 && _s.trail < 0.3) out.push({ model: 'electric_pole', ...w, heading });
    }
    return out.filter((p) => !gen.isUnderwater(p.x, p.z));
}

/**
 * `n` pieces end to end, `length` m each, `v` m to one side of the centre line. Each lies between
 * two points of that line, so the row follows the road's bends exactly and every piece is in line.
 */
function alongRoad(gen: TerrainGenerator, road: RoadPoint, n: number, length: number, v: number): Pick<PropSpot, 'x' | 'z' | 'heading'>[] {
    const walk = (way: number, steps: number): { x: number; z: number }[] => {
        const out: { x: number; z: number }[] = [];
        let p = road, tx = road.tx * way, tz = road.tz * way, stride = length;
        let last = { x: p.x + p.tz * v, z: p.z - p.tx * v };
        for (let k = 0; k < steps; k++) {
            const x = p.x + tx * stride, z = p.z + tz * stride;
            gen.sample(x, z, _s);
            const q = _s.roadWidth === road.halfWidth ? toCentre(gen, x, z, _s) : null;
            if (!q || q.town > 0.02) break;
            const f = q.tx * tx + q.tz * tz < 0 ? -1 : 1;
            tx = q.tx * f; tz = q.tz * f; p = q;
            // `v` is to the side of the road's first direction, whichever way we walk.
            const at = { x: q.x + tz * way * v, z: q.z - tx * way * v };
            // On a bend the outer edge is longer: stretch or shorten the next stride to keep pieces touching.
            const got = Math.hypot(at.x - last.x, at.z - last.z);
            stride = Math.max(length * 0.6, Math.min(length * 1.4, (stride * length) / Math.max(got, 0.1)));
            out.push(last = at);
        }
        return out;
    };
    const back = Math.floor(n / 2), line = [...walk(-1, back).reverse(), { x: road.x + road.tz * v, z: road.z - road.tx * v }, ...walk(1, n - back)];
    return line.slice(1).map((b, i) => ({ x: (line[i].x + b.x) / 2, z: (line[i].z + b.z) / 2, heading: Math.atan2(b.x - line[i].x, b.z - line[i].z) }));
}

/** Does this cell outrank the `n` cells all round it? What only such cells get is never close to another. */
function outranks(gen: TerrainGenerator, cx: number, cz: number, n: number, salt: number): boolean {
    const rank = (x: number, z: number) => hash01(x, z, salt, gen.seedHash), own = rank(cx, cz);
    for (let x = -n; x <= n; x++) for (let z = -n; z <= n; z++) if ((x || z) && rank(cx + x, cz + z) >= own) return false;
    return true;
}

/** A single wreck by itself, well over to one side. */
function loneWreck(r: (k: number) => number, half: number, highway: boolean): Piece[] {
    return [{ model: r(9) < 0.5 ? 'old_car_wreck' : 'wrecked_car', u: 0, v: (r(5) < 0.5 ? -1 : 1) * (highway ? 6.3 : half + 0.6), turn: (r(8) < 0.5 ? Math.PI : 0) + (r(7) - 0.5) * 0.7 }];
}

interface Piece { model: PropModel; u: number; v: number; turn: number }

/**
 * One scene near a settlement, on a straight bit of road: metres along (u) and across (v) it.
 * All of it keeps to one side of the road, so the other is always open. `divided`: dividers run down the middle.
 */
function scene(r: (k: number) => number, half: number, highway: boolean, divided: boolean): Piece[] {
    const side = r(5) < 0.5 ? -1 : 1, kind = r(6), skew = (r(7) - 0.5) * 2, flip = r(8) < 0.5 ? Math.PI : 0;
    const car = (k: number): PropModel => (r(k) < 0.5 ? 'old_car_wreck' : 'wrecked_car');
    if (!highway) {
        // Two lanes: never more than one of them blocked.
        if (kind < 0.45) return [{ model: car(9), u: 0, v: side * 2.5, turn: flip + skew * 0.35 }];
        if (kind < 0.75) return [{ model: car(9), u: 0, v: side * (half + 1.6), turn: flip + skew * 0.8 }];
        return [{ model: 'roadblock', u: 0, v: side * 2.9, turn: Math.PI / 2 }, { model: 'concrete_roadblock', u: 0, v: side * (half + 0.9), turn: Math.PI / 2 },
            { model: car(9), u: 10, v: side * (half + 0.8), turn: flip + skew * 0.4 }];
    }
    if (kind < 0.45) return [{ model: car(9), u: 0, v: side * (4 + r(10) * 3), turn: flip + skew * 1.2 }];
    if (kind < 0.85 || divided) { // a crash: two cars run into each other, a third gave up behind them
        const v = side * (4.6 + r(10) * 1.6);
        return [{ model: 'wrecked_car', u: 0, v, turn: flip + skew * 0.5 }, { model: 'old_car_wreck', u: 4.6, v: v - side * 0.8, turn: 1.1 + skew * 0.4 },
            ...(r(11) < 0.5 ? [{ model: car(12), u: -13, v: side * 7, turn: flip + skew * 0.3 }] : [])];
    }
    if (kind < 0.95) { // a barricade across one half of the road
        const out: Piece[] = [];
        for (let v = 1.2, k = 0; v <= half; v += 2.35, k++) {
            out.push({ model: r(60 + k) < 0.55 ? 'concrete_roadblock' : 'roadblock', u: 0, v: side * v, turn: Math.PI / 2 });
        }
        out.push({ model: car(12), u: 7, v: side * 5, turn: flip + skew * 0.6 });
        return out;
    }
    // Barriers left along the shoulder, with a wreck against them.
    return [...[-3.45, -1.15, 1.15, 3.45].map((u, k) => ({ model: (k % 2 ? 'roadblock' : 'concrete_roadblock') as PropModel, u, v: side * (half - 0.6), turn: 0 })),
        { model: car(9), u: 10, v: side * (half - 2), turn: flip + skew * 0.3 }];
}

/** The town's avenue, in its own frame: wrecks in sight of where you start and a barricade at each end. */
export function townProps(gen: TerrainGenerator): PropSpot[] {
    const t = gen.town, cars = townCars(gen), end = TownConfig.core - 12, out: PropSpot[] = [];
    const add = (model: PropModel, u: number, v: number, turn: number) => {
        const p = gen.fromTown(u, v);
        if (Math.hypot(u, v) < RoadPropsConfig.startClear || cars.some((c) => Math.hypot(c.x - p.x, c.z - p.z) < RoadPropsConfig.carClear)) return;
        out.push({ model, ...p, heading: t.yaw + turn });
    };
    add('old_car_wreck', 36, -5.6, 0.35); 
    add('wrecked_car', 68, 4.6, 2.7); add('old_car_wreck', 73, 6, 1.5);
    add('wrecked_car', -38, 5.4, -0.5);
    add('old_car_wreck', -70, -4.8, 2.5);
    add('wrecked_car', 92, -5.8, 0.2); add('old_car_wreck', -84, 5.6, 2.9); add('wrecked_car', -55, -6.2, 0.3);
    // The back streets: abandoned at the kerb.
    add('old_car_wreck', 18, 48, 0.12); add('wrecked_car', -30, 44, 3.0); add('wrecked_car', 34, -48, 0.15); add('old_car_wreck', -14, -44, 3.25);
    // A barricade at each end, across the half of the avenue on your left as you leave.
    for (const side of [-1, 1]) {
        for (let v = 1.2, k = 0; v <= 8.4; v += 2.35, k++) add(k % 3 === 1 ? 'roadblock' : 'concrete_roadblock', side * end, -side * v, Math.PI / 2);
    }
    return out;
}

import { hash01 } from '@/world/ColonyPlacement';
import { bridgesInTile, RIVER_TILE, type BridgeSpot } from '@/world/RiverPlacement';
import { newTerrainSample, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';
import { grassColor } from '@/world/TerrainPalette';

/**
 * What covers the ground near the player, worked out square by square: tall grass (Grass), small plants
 * (GroundPlants) and river water with its bridges (Water). Pure functions of the seed, without three.js,
 * so the terrain workers can do it: each takes several ms, which on the main thread was a hitch.
 */
export type TileKind = 'grass' | 'plants' | 'river';
export interface TileData { arrays: (Float32Array | Uint32Array)[]; bridges?: BridgeSpot[] }

/** Has a tile worked out, in a worker if there are any, and hands it over later (or at once without workers). */
export interface TileSource { requestTile(kind: TileKind, tx: number, tz: number, done: (tile: TileData) => void): void }

export function buildTile(gen: TerrainGenerator, kind: TileKind, tx: number, tz: number): TileData {
    if (kind === 'river') return riverTile(gen, tx, tz);
    return { arrays: [kind === 'grass' ? grassTile(gen, tx, tz) : plantTile(gen, tx, tz)] };
}

/** Grass and plants come in squares this big (m). */
export const GROUND_TILE = 16;
const GRASS_SPACING = 0.7; // candidate grid inside a tile (dense — but only inside patches)
/** Per clump: x, y, z (world), rotation, scale, r, g, b (linear tint). */
export const GRASS_STRIDE = 8;

function grassTile(gen: TerrainGenerator, tx: number, tz: number): Float32Array {
    const out: number[] = [];
    const s: TerrainSample = newTerrainSample();
    const n = { x: 0, y: 1, z: 0 };
    const w = { grass: 0, dirt: 0, rock: 0, mud: 0 };
    const rgb: [number, number, number] = [0, 0, 0];
    const cells = Math.round(GROUND_TILE / GRASS_SPACING);
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        const r = (k: number) => hash(tx * 131 + i, tz * 137 + j, k);
        const x = tx * GROUND_TILE + (i + r(0)) * GRASS_SPACING;
        const z = tz * GROUND_TILE + (j + r(1)) * GRASS_SPACING;
        // Cheap test first: most of the meadow has no tall grass.
        const patch = gen.grassPatch(x, z);
        if (patch <= 0 || r(2) > patch || gen.kerbAt(x, z) > 0) continue;
        gen.sample(x, z, s);
        if (s.riverHalf > 0 && s.river < s.riverHalf + 9 && s.deck > 0) continue; // nothing grows through a bridge
        if (s.height < gen.waterLevel(x, z)) continue; // no grass on a lake bed
        gen.normal(x, z, n);
        gen.surfaceWeightsFrom(s, n.y, x, z, w);
        if (w.grass < 0.6 || n.y < 0.9 || s.trail > 0.05) continue;
        // Taller in the middle of a patch, shorter at its edges.
        const scale = (0.35 + 0.45 * patch) * (0.75 + r(3) * 0.5);
        grassColor(gen.dryness(x, z, s.height, s.valley), rgb);
        out.push(x, s.height - 0.03, z, r(4) * Math.PI * 2, scale, rgb[0], rgb[1], rgb[2]);
    }
    return new Float32Array(out);
}

const PLANT_SPACING = 1.1;
/** Per plant: x, y, z (world), rotation, scale, species, tint. */
export const PLANT_STRIDE = 7;

function plantTile(gen: TerrainGenerator, tx: number, tz: number): Float32Array {
    const out: number[] = [], s: TerrainSample = newTerrainSample(), n = { x: 0, y: 1, z: 0 };
    const cells = Math.round(GROUND_TILE / PLANT_SPACING);
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
        const r = (k: number) => hash01(tx * 131 + i, tz * 137 + j, 40 + k, gen.seedHash);
        const roll = r(2);
        if (roll > 0.6) continue; // never denser than this: skip the sampling
        const x = tx * GROUND_TILE + (i + r(0)) * PLANT_SPACING, z = tz * GROUND_TILE + (j + r(1)) * PLANT_SPACING;
        gen.sample(x, z, s);
        if (s.riverHalf > 0 && s.river < s.riverHalf + 9 && s.deck > 0) continue; // nothing grows through a bridge
        if (s.road > 0.25 || s.trail > 0.6 || s.height < gen.waterLevel(x, z) || gen.kerbAt(x, z) > 0) continue;
        gen.normal(x, z, n);
        if (n.y < 0.85) continue;
        const forest = gen.forest(x, z), verge = s.roadWidth > 0 && s.roadDistance < s.roadWidth + 6 ? 1 : 0;
        if (roll > 0.14 + 0.3 * verge + 0.3 * forest + 0.1 * s.town) continue;
        const pick = r(3);
        const kind = pick < 0.1 + 0.4 * forest + 0.15 * s.town ? 3 : pick < 0.88 ? (r(4) < 0.78 ? 0 : 1) : 2;
        out.push(x, s.height - 0.02, z, r(5) * Math.PI * 2, 0.65 + 0.7 * r(6), kind, gen.dryness(x, z, s.height, s.valley) * 0.7 + 0.3 * r(7));
    }
    return new Float32Array(out);
}

/** A river's water is a grid of cells this big (m), found in blocks of `RIVER_BLOCK`. */
const RIVER_CELL = 4, RIVER_BLOCK = 16;
/** Metres above the water level, against z-fighting with the shore. */
export const WATER_LIFT = 0.03;
const _s = newTerrainSample();

/**
 * The river's water in one square (local metres from its corner), a little wider than the river so the banks hide its
 * edge: `arrays` = positions, depths, flow, triangle indices (none if there's no water).
 */
function riverTile(gen: TerrainGenerator, tx: number, tz: number): TileData {
    const x0 = tx * RIVER_TILE, z0 = tz * RIVER_TILE, blocks = RIVER_TILE / RIVER_BLOCK, per = RIVER_BLOCK / RIVER_CELL;
    const pos: number[] = [], depth: number[] = [], flow: number[] = [], index: number[] = [], at = new Map<number, number>();
    const near = new Uint8Array((blocks + 1) ** 2);
    for (let j = 0; j <= blocks; j++) for (let i = 0; i <= blocks; i++) {
        const s = gen.baseSample(x0 + i * RIVER_BLOCK, z0 + j * RIVER_BLOCK, _s);
        near[j * (blocks + 1) + i] = s.riverHalf > 0 && s.river < s.riverHalf + 20 ? 1 : 0;
    }
    const wide = new Map<number, number>(); // how far each point is outside the river
    const vertex = (gx: number, gz: number): number => {
        const key = gz * 1000 + gx, known = at.get(key);
        if (known !== undefined) return known;
        const x = x0 + gx * RIVER_CELL, z = z0 + gz * RIVER_CELL, s = gen.baseSample(x, z, _s);
        const v = pos.length / 3, out = s.riverHalf > 0 ? s.river - s.riverHalf : Infinity;
        const inLake = gen.lakesNear(x, z).some((l) => Math.hypot(x - l.x, z - l.z) < l.radius - 1);
        const y = gen.waterSurface(x, z, s), f = out < 8 ? gen.riverFlow(x, z) : { x: 0, z: 0 };
        wide.set(v, inLake ? Infinity : out);
        pos.push(gx * RIVER_CELL, y + WATER_LIFT, gz * RIVER_CELL);
        depth.push(y - gen.height(x, z));
        flow.push(f.x, f.z);
        at.set(key, v);
        return v;
    };
    for (let j = 0; j < blocks; j++) for (let i = 0; i < blocks; i++) {
        const n = j * (blocks + 1) + i;
        if (!near[n] && !near[n + 1] && !near[n + blocks + 1] && !near[n + blocks + 2]) continue;
        for (let k = 0; k < per * per; k++) {
            const gx = i * per + (k % per), gz = j * per + Math.floor(k / per);
            const a = vertex(gx, gz), b = vertex(gx, gz + 1), c = vertex(gx + 1, gz), d = vertex(gx + 1, gz + 1);
            if (Math.min(wide.get(a)!, wide.get(b)!, wide.get(c)!, wide.get(d)!) < 2) index.push(a, b, c, c, b, d);
        }
    }
    if (!index.length) return { arrays: [], bridges: [] };
    return {
        arrays: [new Float32Array(pos), new Float32Array(depth), new Float32Array(flow), new Uint32Array(index)],
        bridges: bridgesInTile(gen, tx, tz, _s),
    };
}

function hash(a: number, b: number, c: number): number {
    let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c + 1, 0x9e3779b1);
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

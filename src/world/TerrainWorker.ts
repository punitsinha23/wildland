/**
 * Builds terrain chunk data off the main thread. Receives a request, runs the pure
 * height function over the chunk grid, and sends the arrays back as transferables
 * (moved, not copied).
 */
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { buildChunk } from '@/world/ChunkBuilder';
import { buildTile, type TileKind } from '@/world/GroundTiles';

export interface ChunkRequest {
    id: number;
    seed: string;
    cx: number;
    cz: number;
    segments: number;
    size: number;
    withCollider: boolean;
}

/** Grass, plants or river water for one square (see GroundTiles). */
export interface TileRequest { id: number; seed: string; tile: TileKind; tx: number; tz: number }

let generator: TerrainGenerator | null = null;
let currentSeed = '';

const ctx = self as unknown as {
    onmessage: ((e: MessageEvent<ChunkRequest | TileRequest>) => void) | null;
    postMessage(message: unknown, transfer: Transferable[]): void;
};

ctx.onmessage = (e) => {
    const r = e.data;
    if (!generator || r.seed !== currentSeed) {
        generator = new TerrainGenerator(r.seed);
        currentSeed = r.seed;
    }
    if ('tile' in r) {
        const tile = buildTile(generator, r.tile, r.tx, r.tz);
        ctx.postMessage({ id: r.id, tile }, tile.arrays.map((a) => a.buffer));
        return;
    }
    const data = buildChunk(generator, r.cx, r.cz, r.segments, r.size, r.withCollider);
    const transfer: Transferable[] = [data.positions.buffer, data.normals.buffer, data.colors.buffer, data.surface.buffer, data.trail.buffer, data.roadInfo.buffer, data.roadWidth.buffer, data.vegetation.buffer];
    if (data.colliderHeights) transfer.push(data.colliderHeights.buffer);
    ctx.postMessage({ id: r.id, data }, transfer);
};

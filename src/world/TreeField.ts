import type { TerrainGenerator } from '@/world/TerrainGenerator';
import { placeVegetation, trunkRadius, VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';
import type { Obstacle } from '@/world/Houses';

/** Trees live in a grid this big (m) for cheap nearest-tree queries. */
const CELL = 10;
/** Rebuild when the truck has moved this far (m) from where the field was built. */
const REFRESH_STEP = 20;
/** Half-width of the square of chunks kept around the truck (m). Spawn/despawn is ~190 m. */
const LOAD_RANGE = 220;

/**
 * The tree trunks near the truck, as circular obstacles for zombies and rivals. Everything here is
 * in WORLD space, so floating-origin shifts don't touch it: callers in render space convert.
 *
 * Vegetation colliders only exist for the chunks next to the car (the ones physics needs),
 * but zombies roam up to ~190 m out, so they steer on this cheaper field instead. It is
 * built from the same seeded placement as the visible trees (same keep/treeDensity rule),
 * so walkers never dodge a tree that isn't there, and never walk through one that is.
 *
 * One grid cell per 10 m; `near()` only touches the cells around a zombie, so a horde of
 * 60 costs a few dozen array lookups per frame. The trees come from the chunks the terrain workers
 * have built; only chunks that come into range are added.
 */
export class TreeField {
    private cells = new Map<number, Obstacle[]>();
    /** The trunks of each chunk in range (null: not known yet), by "cx,cz". */
    private chunks = new Map<string, { cx: number; cz: number; trunks: Obstacle[] | null }>();
    private missing = 0;
    private density = 1;
    private centerX = NaN;
    private centerZ = NaN;
    private gen: TerrainGenerator;
    private chunkSize: number;
    private source?: (cx: number, cz: number) => Float32Array | undefined;

    /** `source`: what the terrain workers already found out about a chunk (undefined: not yet). Without it, it's all worked out here. */
    constructor(gen: TerrainGenerator, chunkSize: number, source?: (cx: number, cz: number) => Float32Array | undefined) {
        this.source = source;
        this.gen = gen;
        this.chunkSize = chunkSize;
    }

    /** Keep the field roughly centred on the truck. `treeDensity` matches the graphics setting. */
    update(worldX: number, worldZ: number, treeDensity: number): void {
        if (treeDensity !== this.density) { this.density = treeDensity; this.chunks.clear(); this.centerX = NaN; }
        let changed = false;
        if (!(Math.abs(worldX - this.centerX) < REFRESH_STEP && Math.abs(worldZ - this.centerZ) < REFRESH_STEP)) {
            this.centerX = worldX;
            this.centerZ = worldZ;
            const s = this.chunkSize, wanted = new Set<string>();
            const c0x = Math.floor((worldX - LOAD_RANGE) / s), c1x = Math.floor((worldX + LOAD_RANGE) / s);
            const c0z = Math.floor((worldZ - LOAD_RANGE) / s), c1z = Math.floor((worldZ + LOAD_RANGE) / s);
            for (let cz = c0z; cz <= c1z; cz++) for (let cx = c0x; cx <= c1x; cx++) {
                const k = `${cx},${cz}`;
                wanted.add(k);
                if (!this.chunks.has(k)) this.chunks.set(k, { cx, cz, trunks: null });
            }
            for (const [k, c] of this.chunks) if (!wanted.has(k)) { this.chunks.delete(k); changed ||= !!c.trunks; }
            this.missing = 1;
        }
        if (this.missing) {
            this.missing = 0;
            for (const c of this.chunks.values()) {
                if (c.trunks) continue;
                const data = this.source ? this.source(c.cx, c.cz) : placeVegetation(this.gen, c.cx, c.cz, this.chunkSize);
                if (data) { c.trunks = this.trunks(c.cx, c.cz, data); changed = true; } else this.missing++;
            }
        }
        if (!changed) return;
        this.cells.clear();
        for (const c of this.chunks.values()) for (const o of c.trunks ?? []) {
            const key = this.key(Math.floor(o.x / CELL), Math.floor(o.z / CELL)), cell = this.cells.get(key);
            if (cell) cell.push(o); else this.cells.set(key, [o]);
        }
    }

    /**
     * Trunks within `radius` of (x, z) WORLD space, appended to `out` (shared objects: don't change them). A trunk is a
     * circle, so it is stored as the same box shape houses use (hx = hz = radius).
     */
    near(x: number, z: number, radius: number, out: Obstacle[]): void {
        const r2 = radius * radius;
        const c0x = Math.floor((x - radius) / CELL), c1x = Math.floor((x + radius) / CELL);
        const c0z = Math.floor((z - radius) / CELL), c1z = Math.floor((z + radius) / CELL);
        for (let cz = c0z; cz <= c1z; cz++) {
            for (let cx = c0x; cx <= c1x; cx++) {
                const cell = this.cells.get(this.key(cx, cz));
                if (!cell) continue;
                for (const o of cell) {
                    const dx = o.x - x, dz = o.z - z;
                    if (dx * dx + dz * dz <= r2) out.push(o);
                }
            }
        }
    }

    private trunks(cx: number, cz: number, data: Float32Array): Obstacle[] {
        const baseX = cx * this.chunkSize, baseZ = cz * this.chunkSize, out: Obstacle[] = [];
        for (let i = 0; i < data.length; i += VEG_STRIDE) {
            if (data[i] > VegCategory.Bare) continue; // trees only, not rocks or logs
            if (data[i + 7] > this.density) continue; // hidden by the density setting
            // Matches the collider radius in addVegetationColliders (sz = tree height).
            const r = trunkRadius(data[i + 6]);
            out.push({ x: baseX + data[i + 2], z: baseZ + data[i + 4], cos: 1, sin: 0, hx: r, hz: r });
        }
        return out;
    }

    private key(cx: number, cz: number): number {
        return (cx + 0x8000) * 0x10000 + (cz + 0x8000);
    }
}

import type { TerrainGenerator } from '@/world/TerrainGenerator';
import { placeVegetation, VEG_STRIDE, VegCategory } from '@/world/VegetationPlacement';
import type { Obstacle } from '@/world/Houses';

/** Trees live in a grid this big (m) for cheap nearest-tree queries. */
const CELL = 10;
/** Rebuild when the truck has moved this far (m) from where the field was built. */
const REFRESH_STEP = 20;
/** Half-width of the square of chunks kept around the truck (m). Spawn/despawn is ~190 m. */
const LOAD_RANGE = 220;

/**
 * The tree trunks near the truck, as circular obstacles for the zombies (RENDER space).
 *
 * Vegetation colliders only exist for the chunks next to the car (the ones physics needs),
 * but zombies roam up to ~190 m out, so they steer on this cheaper field instead. It is
 * built from the same seeded placement as the visible trees (same keep/treeDensity rule),
 * so walkers never dodge a tree that isn't there, and never walk through one that is.
 *
 * One grid cell per 10 m; `near()` only touches the cells around a zombie, so a horde of
 * 60 costs a few dozen array lookups per frame, and the placement is only rebuilt when the
 * truck has moved 20 m.
 */
export class TreeField {
    private cells = new Map<number, Obstacle[]>();
    private centerX = NaN;
    private centerZ = NaN;
    private gen: TerrainGenerator;
    private chunkSize: number;

    constructor(gen: TerrainGenerator, chunkSize: number) {
        this.gen = gen;
        this.chunkSize = chunkSize;
    }

    /** Keep the field roughly centred on the truck. `treeDensity` matches the graphics setting. */
    update(worldX: number, worldZ: number, treeDensity: number): void {
        if (Math.abs(worldX - this.centerX) < REFRESH_STEP && Math.abs(worldZ - this.centerZ) < REFRESH_STEP) return;
        this.centerX = worldX;
        this.centerZ = worldZ;
        this.cells.clear();
        const s = this.chunkSize;
        const c0x = Math.floor((worldX - LOAD_RANGE) / s), c1x = Math.floor((worldX + LOAD_RANGE) / s);
        const c0z = Math.floor((worldZ - LOAD_RANGE) / s), c1z = Math.floor((worldZ + LOAD_RANGE) / s);
        for (let cz = c0z; cz <= c1z; cz++) {
            for (let cx = c0x; cx <= c1x; cx++) this.addChunk(cx, cz, treeDensity);
        }
    }

    /** Floating-origin shift: all trunk positions move with the rest of the world. */
    shift(dx: number, dz: number): void {
        this.centerX -= dx;
        this.centerZ -= dz;
        for (const cell of this.cells.values()) for (const o of cell) { o.x -= dx; o.z -= dz; }
    }

    /**
     * Trunks within `radius` of (x, z) RENDER space, appended to `out`. A trunk is a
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

    private addChunk(cx: number, cz: number, treeDensity: number): void {
        const data = placeVegetation(this.gen, cx, cz, this.chunkSize);
        const baseX = cx * this.chunkSize, baseZ = cz * this.chunkSize;
        for (let i = 0; i < data.length; i += VEG_STRIDE) {
            const cat = data[i];
            if (cat > VegCategory.Bare) continue; // trees only, not rocks or logs
            if (data[i + 7] > treeDensity) continue; // hidden by the density setting
            const x = baseX + data[i + 2], z = baseZ + data[i + 4];
            // Matches the collider radius in addVegetationColliders (sz = tree height).
            const r = Math.min(0.5, Math.max(0.2, data[i + 6] * 0.03));
            const key = this.key(Math.floor(x / CELL), Math.floor(z / CELL));
            let cell = this.cells.get(key);
            if (!cell) this.cells.set(key, cell = []);
            cell.push({ x, z, cos: 1, sin: 0, hx: r, hz: r });
        }
    }

    private key(cx: number, cz: number): number {
        return (cx + 0x8000) * 0x10000 + (cz + 0x8000);
    }
}

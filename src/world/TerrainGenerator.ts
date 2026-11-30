import { createNoise2D, type NoiseFunction2D } from 'simplex-noise';
import alea from 'alea';
import { dominantSurface, type SurfaceType, type SurfaceWeights } from '@/world/Surface';

const smoothstep = (e0: number, e1: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
};

/**
 * The single source of truth for the terrain shape.
 * Rendering, physics, camera and (later) vegetation all sample `height()`,
 * so they always agree. Pure: same seed → same world.
 */
export class TerrainGenerator {
    private noise: NoiseFunction2D;
    private mudNoise: NoiseFunction2D;
    private _n = { x: 0, y: 1, z: 0 };

    constructor(seed: string) {
        this.noise = createNoise2D(alea(seed));
        this.mudNoise = createNoise2D(alea(seed + ':mud'));
    }

    /** Terrain height in metres at world position (x, z). */
    height(x: number, z: number): number {
        let frequency = 1 / 300;
        let amplitude = 18;
        let h = 0;
        for (let octave = 0; octave < 3; octave++) {
            h += this.noise(x * frequency, z * frequency) * amplitude;
            frequency *= 2;
            amplitude *= 0.45;
        }
        return h;
    }

    /**
     * How much of each surface is at (x, z), summing to 1.
     * Steep = rock, medium slope = dirt, low flat patches = mud, everything else grass.
     */
    surfaceWeights(x: number, z: number, out: SurfaceWeights = { grass: 0, dirt: 0, rock: 0, mud: 0 }): SurfaceWeights {
        const h = this.height(x, z);
        const slope = 1 - this.normal(x, z, this._n).y; // 0 = flat
        const rock = smoothstep(0.22, 0.35, slope);
        const dirt = smoothstep(0.08, 0.18, slope) * (1 - rock);
        const low = smoothstep(-4, -10, h);
        const flat = 1 - smoothstep(0.03, 0.1, slope);
        const patchy = smoothstep(0.0, 0.35, this.mudNoise(x / 70, z / 70));
        const mud = low * flat * patchy * (1 - rock - dirt);
        out.rock = rock;
        out.dirt = dirt;
        out.mud = mud;
        out.grass = Math.max(0, 1 - rock - dirt - mud);
        return out;
    }

    /** The main surface type at (x, z) — what the tires feel. */
    surface(x: number, z: number): SurfaceType {
        return dominantSurface(this.surfaceWeights(x, z));
    }

    /** Slope in degrees at (x, z). */
    slope(x: number, z: number): number {
        const n = this.normal(x, z, { x: 0, y: 0, z: 0 });
        return Math.acos(Math.min(1, n.y)) * 180 / Math.PI;
    }

    /** Flattest point on a grid around (x, z) — used to pick a spawn point. */
    flattestNear(x: number, z: number, radius = 60, step = 4): { x: number; z: number } {
        let best = { x, z };
        let bestSlope = Infinity;
        for (let dx = -radius; dx <= radius; dx += step) {
            for (let dz = -radius; dz <= radius; dz += step) {
                // Prefer flat, then close to the requested point.
                const score = this.slope(x + dx, z + dz) + Math.hypot(dx, dz) * 0.02;
                if (score < bestSlope) {
                    bestSlope = score;
                    best = { x: x + dx, z: z + dz };
                }
            }
        }
        return best;
    }

    /** Surface normal from central differences of the height function. */
    normal(x: number, z: number, out: { x: number; y: number; z: number }, eps = 0.5) {
        const dx = this.height(x + eps, z) - this.height(x - eps, z);
        const dz = this.height(x, z + eps) - this.height(x, z - eps);
        const nx = -dx, ny = 2 * eps, nz = -dz;
        const len = Math.hypot(nx, ny, nz);
        out.x = nx / len; out.y = ny / len; out.z = nz / len;
        return out;
    }
}

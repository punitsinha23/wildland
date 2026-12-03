/** Ground surface types. The terrain reports one per point; tires read it for grip. */
export type GroundSurface = 'grass' | 'dirt' | 'rock' | 'mud' | 'asphalt';
/** What the terrain reports: ground, or the water surface over a lake. */
export type SurfaceType = GroundSurface | 'water';

export const SurfaceProperties: Record<SurfaceType, { friction: number; rolling: number }> = {
    //        friction = multiplier on tire μ;  rolling = rolling-resistance coefficient (× tire load)
    grass: { friction: 0.9, rolling: 0.03 },
    dirt: { friction: 1.0, rolling: 0.02 },
    rock: { friction: 1.05, rolling: 0.015 },
    mud: { friction: 0.55, rolling: 0.16 },
    // Water: tires lose most of their grip and the water itself drags the truck to a crawl.
    water: { friction: 0.35, rolling: 0.55 },
    asphalt: { friction: 1.24, rolling: 0.006 },
};

export interface SurfaceWeights {
    grass: number;
    dirt: number;
    rock: number;
    mud: number;
}

export function dominantSurface(w: SurfaceWeights): GroundSurface {
    let best: GroundSurface = 'grass';
    let max = w.grass;
    if (w.dirt > max) { best = 'dirt'; max = w.dirt; }
    if (w.mud > max) { best = 'mud'; max = w.mud; }
    if (w.rock > max) { best = 'rock'; }
    return best;
}

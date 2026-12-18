/** World generation and streaming settings. */
export const WorldConfig = {
    seed: 'wildlands',
    /** Chunk edge length in metres. */
    chunkSize: 128,
    /** How many chunks out from the car's chunk are drawn (Medium preset: 6 ≈ 770 m). */
    viewRadius: 6,
    /**
     * Grid segments per chunk side by ring distance (Chebyshev, in chunks) from the car:
     * ring 0–1 → 64 (2 m cells, same as the colliders), ≤2 → 32, ≤4 → 16, else 8.
     */
    lods: [
        { maxRing: 1, segments: 64 },
        { maxRing: 2, segments: 32 },
        { maxRing: 4, segments: 16 },
        { maxRing: Infinity, segments: 8 },
    ],
    /** Chunks within this ring of the car get physics colliders (1 → 3×3). */
    colliderRing: 1,
    /**
     * Logs and small rocks are drawn within this ring of chunks. Beyond it they must also stop
     * being solid, or the car hits things that are not on screen.
     */
    vegetationDetailRing: 1,
    /** Trees nearer than this (m) are full models; further away, flat pictures of them. */
    fullTreeDistance: 90,
    /** When the car is this far from the render origin, shift the world back (metres). */
    originShiftDistance: 1024,
    /** Main-thread budget for adding finished chunk meshes, in ms per frame (plan: < 3 ms terrain work). */
    meshBudgetMs: 2,
    /** Main-thread budget: heightfield colliders created per frame. */
    collidersPerFrame: 1,
};

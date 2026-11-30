/** World generation settings. Everything that shapes the world lives here. */
export const WorldConfig = {
    seed: 'wildlands',
    /** Size of the single M1 terrain patch, in metres. */
    patchSize: 512,
    /** Grid subdivisions per side (cell size = patchSize / patchSegments). */
    patchSegments: 256,
};

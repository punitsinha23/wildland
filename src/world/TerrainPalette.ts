/**
 * The world's colour palette (stylised-realistic): written as sRGB like a painter's swatches,
 * converted to linear for rendering. Ground, grass blades and rocks all draw from it so they
 * belong together.
 */
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lin = (r: number, g: number, b: number): [number, number, number] => [toLinear(r), toLinear(g), toLinear(b)];

export const Palette = {
    grassLush: lin(0.36, 0.52, 0.22),
    grassDry: lin(0.62, 0.60, 0.33),
    dirt: lin(0.52, 0.40, 0.27),
    trail: lin(0.66, 0.54, 0.39),
    rock: lin(0.48, 0.46, 0.43),
    rockHigh: lin(0.70, 0.68, 0.64),
    mud: lin(0.29, 0.22, 0.15),
    moss: lin(0.30, 0.42, 0.18),
};

/** Grass colour (linear RGB) for a dryness 0..1, written into `out`. */
export function grassColor(dryness: number, out: [number, number, number] = [0, 0, 0]): [number, number, number] {
    for (let k = 0; k < 3; k++) out[k] = Palette.grassLush[k] + (Palette.grassDry[k] - Palette.grassLush[k]) * dryness;
    return out;
}

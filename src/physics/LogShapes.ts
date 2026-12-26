/** Cells a log is cut into, along and across it (fractions of its length): small enough to leave the gap between a branch and the trunk open. */
const ALONG = 0.17, ACROSS = 0.11;

type Point = [number, number, number];

/** The part of a convex polygon where `side` isn't negative. */
function clip(polygon: Point[], side: (p: Point) => number): Point[] {
    const out: Point[] = [];
    polygon.forEach((a, i) => {
        const b = polygon[(i + 1) % polygon.length], da = side(a), db = side(b);
        if (da >= 0) out.push(a);
        if (da * db < 0) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]); }
    });
    return out;
}

/**
 * The solid shape of a fallen log, from the model that's drawn: the points of a few convex pieces
 * (x, y, z…, for a log of size 1). Each model lies its own way and has its own branches, so one box for all
 * of them would be solid where there's nothing to see.
 *
 * `positions`: the model's triangles, 9 numbers each (not indexed).
 */
export function logPieces(positions: ArrayLike<number>): Float32Array[] {
    const n = positions.length / 3;
    let mx = 0, mz = 0, xx = 0, zz = 0, xz = 0;
    for (let i = 0; i < n; i++) { mx += positions[i * 3] / n; mz += positions[i * 3 + 2] / n; }
    for (let i = 0; i < n; i++) { const x = positions[i * 3] - mx, z = positions[i * 3 + 2] - mz; xx += x * x; zz += z * z; xz += x * z; }
    // Which way it lies: how far along it, and to its side, a point is.
    const turn = 0.5 * Math.atan2(2 * xz, xx - zz), ax = Math.cos(turn), az = Math.sin(turn);
    const along = (p: Point) => p[0] * ax + p[2] * az, across = (p: Point) => p[2] * ax - p[0] * az;

    // Every triangle, cut up between the cells it crosses.
    const cells = new Map<string, number[]>();
    for (let i = 0; i < n * 3; i += 9) {
        const tri = [0, 3, 6].map((k): Point => [positions[i + k], positions[i + k + 1], positions[i + k + 2]]);
        const us = tri.map(along), vs = tri.map(across);
        for (let u = Math.floor(Math.min(...us) / ALONG); u <= Math.floor(Math.max(...us) / ALONG); u++) {
            const strip = clip(clip(tri, (p) => along(p) - u * ALONG), (p) => (u + 1) * ALONG - along(p));
            for (let v = Math.floor(Math.min(...vs) / ACROSS); v <= Math.floor(Math.max(...vs) / ACROSS); v++) {
                const part = clip(clip(strip, (p) => across(p) - v * ACROSS), (p) => (v + 1) * ACROSS - across(p));
                if (part.length < 3) continue;
                const key = `${u},${v}`, cell = cells.get(key);
                if (cell) cell.push(...part.flat()); else cells.set(key, part.flat());
            }
        }
    }
    return [...cells.values()].filter((c) => c.length >= 12).map((c) => new Float32Array(c));
}

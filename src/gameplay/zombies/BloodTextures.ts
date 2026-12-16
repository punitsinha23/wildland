import * as THREE from 'three';

/** Cells of the marks picture (blood on the ground), 4 × 2: which kinds are where. */
export const Mark = { pool: [0, 1], splat: [2, 3], smear: [4, 5], spray: [6], drop: [7] } as const;
/** Cells of the flying picture, 4 × 1. */
export const Fly = { drop: [0, 1], mist: [2, 3] } as const;

const N = 256;

/** The same picture every time (and for every player). */
function random(seed: number): () => number {
    let a = seed;
    return () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
}

/** Smooth random hills, 0…1, `size` cells across. */
function hills(size: number, rand: () => number): (u: number, v: number) => number {
    const g = Float32Array.from({ length: (size + 1) * (size + 1) }, rand);
    return (u, v) => {
        const x = Math.min(0.9999, Math.max(0, u)) * size, y = Math.min(0.9999, Math.max(0, v)) * size;
        const i = x | 0, j = y | 0, fx = smooth(0, 1, x - i), fy = smooth(0, 1, y - j), o = j * (size + 1) + i;
        return (g[o] * (1 - fx) + g[o + 1] * fx) * (1 - fy) + (g[o + size + 1] * (1 - fx) + g[o + size + 2] * fx) * fy;
    };
}

/** One cell: how thick the blood lies at each pixel, built from soft blobs that run together. */
class Cell {
    readonly h = new Float32Array(N * N);
    /** A blob at (x, y), `rx` by `ry` (0…1 across the cell), turned by `turn`. */
    blob(x: number, y: number, rx: number, ry = rx, turn = 0, thick = 1): void {
        const r = Math.max(rx, ry), c = Math.cos(turn), s = Math.sin(turn);
        for (let j = Math.max(0, ((y - r) * N) | 0); j < Math.min(N, (y + r) * N); j++) for (let i = Math.max(0, ((x - r) * N) | 0); i < Math.min(N, (x + r) * N); i++) {
            const dx = (i + 0.5) / N - x, dy = (j + 0.5) / N - y;
            const d = ((dx * c + dy * s) / rx) ** 2 + ((dy * c - dx * s) / ry) ** 2;
            if (d < 1) this.h[j * N + i] += thick * (1 - d) * (1 - d);
        }
    }
}

function smooth(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

function atlas(cells: { h: Float32Array; pixel: (h: number, u: number, v: number) => [shade: number, alpha: number] }[], cols: number): THREE.DataTexture {
    const rows = cells.length / cols, w = N * cols, data = new Uint8Array(w * N * rows * 4);
    cells.forEach((cell, k) => {
        const ox = (k % cols) * N, oy = Math.floor(k / cols) * N;
        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const u = (i + 0.5) / N, v = (j + 0.5) / N;
            const [shade, alpha] = cell.pixel(cell.h[j * N + i], u, v);
            // Nothing may touch the border, or it would show in the next cell.
            const edge = smooth(0, 0.03, Math.min(u, v, 1 - u, 1 - v)), o = ((oy + j) * w + ox + i) * 4, c = Math.min(255, shade * 255);
            data[o] = data[o + 1] = data[o + 2] = c;
            data[o + 3] = Math.min(255, alpha * edge * 255);
        }
    });
    const t = new THREE.DataTexture(data, w, N * rows);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
}

/** Blood on the ground: pools, splatters, drag marks, a spray pointing to v = 0, and a single drop. */
export function markTexture(): THREE.DataTexture {
    const rand = random(1973), fine = hills(48, rand), mid = hills(14, rand), streak = hills(64, rand);
    // Thin at the rim (redder, see-through), nearly black where it's deep.
    const wet = (h: number, u: number, v: number): [number, number] => {
        const k = h + (mid(u, v) - 0.5) * 0.22 * Math.min(1, h * 4) + (fine(u, v) - 0.5) * 0.12 * Math.min(1, h * 4);
        const a = smooth(0.07, 0.17, k);
        return [1 - 0.62 * smooth(0.1, 0.75, k) + 0.1 * (fine(v, u) - 0.5), a * (0.78 + 0.2 * smooth(0.1, 0.5, k))];
    };
    const around = (c: Cell, count: number, near: number, far: number, big: number) => {
        for (let i = 0; i < count; i++) {
            const a = rand() * Math.PI * 2, d = near + (far - near) * rand() ** 1.5, r = big * (0.25 + 0.75 * rand() ** 2) * (1 - 0.6 * (d / far));
            c.blob(0.5 + Math.cos(a) * d, 0.5 + Math.sin(a) * d, r * (1.2 + rand() * 1.8 * d * 2), r, a, 0.7);
        }
    };
    const cells = [0, 1].map(() => {
        const c = new Cell();
        c.blob(0.5, 0.5, 0.3, 0.24, rand() * 3, 1);
        for (let i = 0; i < 12; i++) { const a = rand() * 6.28, d = 0.12 + rand() * 0.16; c.blob(0.5 + Math.cos(a) * d, 0.5 + Math.sin(a) * d, 0.08 + rand() * 0.1, 0.06 + rand() * 0.07, a, 0.7); }
        around(c, 10, 0.34, 0.45, 0.018);
        return { h: c.h, pixel: wet };
    });
    for (let k = 0; k < 2; k++) {
        const c = new Cell();
        for (let i = 0; i < 7; i++) { const a = rand() * 6.28, d = rand() * 0.09; c.blob(0.5 + Math.cos(a) * d, 0.5 + Math.sin(a) * d, 0.05 + rand() * 0.07, 0.03 + rand() * 0.05, a, 0.8); }
        around(c, 110, 0.1, 0.45, 0.03);
        cells.push({ h: c.h, pixel: wet });
    }
    for (let k = 0; k < 2; k++) {
        const c = new Cell();
        for (let i = 0; i < 26; i++) c.blob(0.5 + (rand() + rand() - 1) * 0.32, 0.5 + (rand() - 0.5) * 0.45, 0.02 + rand() * 0.05, 0.12 + rand() * 0.26, (rand() - 0.5) * 0.1, 0.35);
        cells.push({ h: c.h, pixel: (h, u, v) => { const [s, a] = wet(h, u, v); return [s, a * smooth(0.25, 0.7, streak(u, v * 0.1 + 0.3 * k) * 0.75 + h * 0.5) * 0.9]; } });
    }
    {
        const c = new Cell();
        for (let i = 0; i < 130; i++) {
            const far = rand() ** 1.4, a = (rand() + rand() - 1) * 0.55, r = 0.026 * (0.3 + 0.7 * rand() ** 2) * (1.1 - 0.5 * far);
            c.blob(0.5 + Math.sin(a) * far * 0.8, 0.9 - Math.cos(a) * far * 0.82, r, r * (1.5 + 3.5 * far), a, 0.8);
        }
        cells.push({ h: c.h, pixel: wet });
    }
    {
        const c = new Cell();
        c.blob(0.5, 0.5, 0.26, 0.2, 0.6, 1);
        around(c, 9, 0.28, 0.42, 0.05);
        cells.push({ h: c.h, pixel: wet });
    }
    return atlas(cells, 4);
}

/** Blood in the air: two droplets (long along u) and two puffs of mist. */
export function flyTexture(): THREE.DataTexture {
    const rand = random(4711), cells: Parameters<typeof atlas>[0] = [];
    const drop = (h: number): [number, number] => [1 - 0.45 * smooth(0.3, 1, h), smooth(0.08, 0.35, h)];
    for (let k = 0; k < 2; k++) {
        const c = new Cell();
        // A heavy front end trailing a thread; the second one is breaking up.
        c.blob(0.66, 0.5, 0.2, 0.2, 0, 1);
        if (k === 0) c.blob(0.42, 0.5, 0.38, 0.1, 0, 0.8);
        else for (const [x, r] of [[0.44, 0.1], [0.28, 0.07], [0.16, 0.045]]) c.blob(x, 0.5 + (rand() - 0.5) * 0.1, r * 1.5, r, 0, 0.9);
        cells.push({ h: c.h, pixel: drop });
    }
    for (let k = 0; k < 2; k++) {
        const c = new Cell(), big = hills(7, rand), small = hills(26, rand);
        for (let i = 0; i < 14; i++) { const a = rand() * 6.28, d = rand() * 0.22; c.blob(0.5 + Math.cos(a) * d, 0.5 + Math.sin(a) * d, 0.1 + rand() * 0.15, undefined, 0, 0.35); }
        cells.push({ h: c.h, pixel: (h, u, v) => [0.9, Math.min(1, h) * smooth(0.2, 0.8, big(u, v) * 0.6 + small(u, v) * 0.4) * 0.8] });
    }
    return atlas(cells, 4);
}

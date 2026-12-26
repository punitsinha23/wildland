import fs from 'node:fs';
import RAPIER from '@dimforge/rapier3d-compat';
import { beforeAll, describe, expect, it } from 'vitest';
import { logPieces } from '@/physics/LogShapes';

const file = JSON.parse(fs.readFileSync('public/models/vegetation.json', 'utf8')) as { positionScale: number; assets: { name: string; kind: string; positions: string }[] };
const logs = file.assets.filter((a) => a.kind === 'log').map((a) => {
    const b = Buffer.from(a.positions, 'base64');
    return { name: a.name, points: Array.from(new Int16Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)), (v) => v * file.positionScale) };
});
const range = (points: ArrayLike<number>, axis: number) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = axis; i < points.length; i += 3) { lo = Math.min(lo, points[i]); hi = Math.max(hi, points[i]); }
    return [lo, hi];
};

describe('solid logs', () => {
    beforeAll(() => RAPIER.init());

    it.each(logs)('nothing hits $name before it reaches what is drawn', ({ points }) => {
        const drawn = new RAPIER.TriMesh(new Float32Array(points), Uint32Array.from({ length: points.length / 3 }, (_, i) => i));
        const solid = logPieces(points).map((p) => new RAPIER.ConvexPolyhedron(p, null));
        const pieces = solid.length;
        const o = { x: 0, y: 0, z: 0 }, still = { x: 0, y: 0, z: 0, w: 1 };
        let hits = 0, early = 0;
        // Level rays from all round, at bumper heights, across its whole width.
        for (let a = 0; a < 24; a++) for (const y of [0.04, 0.08, 0.12, 0.16]) for (let side = -0.5; side <= 0.5; side += 0.05) {
            const c = Math.cos(a / 24 * 2 * Math.PI), s = Math.sin(a / 24 * 2 * Math.PI);
            const ray = new RAPIER.Ray({ x: c * 2 - s * side, y, z: s * 2 + c * side }, { x: -c, y: 0, z: -s });
            const at = Math.min(...solid.map((p) => { const t = p.castRay(ray, o, still, 4, true); return t < 0 ? Infinity : t; }));
            if (at === Infinity) continue;
            hits++;
            const seen = drawn.castRay(ray, o, still, 4, false);
            if (seen < 0 || seen - at > 0.08) early++; // 0.08 of its length: a third of a metre on an ordinary log
        }
        expect(hits).toBeGreaterThan(300);
        expect(pieces).toBeLessThan(40);
        expect(early / hits).toBeLessThan(0.08);
    });

    it.each(logs)('$name is solid where it is drawn, whichever way the model lies, and nowhere else', ({ points }) => {
        const pieces = logPieces(points), all = pieces.flatMap((p) => [...p]);
        expect(pieces.length).toBeGreaterThan(3);
        for (const axis of [0, 1, 2]) {
            expect(range(all, axis)[0]).toBeCloseTo(range(points, axis)[0], 1);
            expect(range(all, axis)[1]).toBeCloseTo(range(points, axis)[1], 1);
        }
    });
});

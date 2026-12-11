import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

const file = JSON.parse(fs.readFileSync('public/models/vegetation.json', 'utf8'));
const trees = file.assets.filter((a: { kind: string }) => a.kind === 'tree');
const bytes = (b64: string) => Buffer.from(b64, 'base64');

describe('vegetation.json (textured trees from build-trees.mjs)', () => {
    it('has the new trees, rocks and props, and no leftover vertex-coloured trees', () => {
        expect(trees.length).toBe(5);
        for (const t of trees) expect(t.parts).toBeDefined();
        expect(file.assets.some((a: { kind: string }) => a.kind === 'rock')).toBe(true);
        expect(file.assets.some((a: { kind: string }) => a.kind === 'conifer')).toBe(false);
    });

    it('each tree is a bark part and a leaf part with existing textures and matching uvs', () => {
        for (const t of trees) {
            expect(t.parts.map((p: { alpha: boolean }) => p.alpha)).toEqual([false, true]);
            let tris = 0;
            for (const p of t.parts) {
                expect(fs.existsSync(`public/models/${p.texture}`)).toBe(true);
                const verts = bytes(p.positions).length / 6;            // int16 × 3
                expect(verts % 3).toBe(0);
                expect(bytes(p.uvs).length / 4).toBe(verts);              // int16 × 2
                if (p.normals) expect(bytes(p.normals).length / 3).toBe(verts); // int8 × 3
                tris += verts / 3;
            }
            expect(tris).toBe(t.tris);
        }
    });

    it('trees stand on the origin and are one unit tall', () => {
        for (const t of trees) {
            let minY = Infinity, maxY = -Infinity, maxR = 0;
            for (const p of t.parts) {
                const b = bytes(p.positions);
                const q = new Int16Array(b.buffer, b.byteOffset, b.length / 2);
                for (let i = 0; i < q.length; i += 3) {
                    const y = q[i + 1] * file.positionScale;
                    minY = Math.min(minY, y); maxY = Math.max(maxY, y);
                    maxR = Math.max(maxR, Math.hypot(q[i], q[i + 2]) * file.positionScale);
                }
            }
            expect(minY).toBeGreaterThan(-0.01);
            expect(minY).toBeLessThan(0.01);
            expect(maxY).toBeCloseTo(1, 2);
            expect(maxR).toBeLessThan(0.6);
        }
    });
});

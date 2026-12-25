import { describe, expect, it } from 'vitest';
import { TerrainGenerator, TownConfig } from '@/world/TerrainGenerator';
import { KERB_HEIGHT, townPavements, townStreets } from '@/world/TownLayout';

const list = townPavements(TownConfig.core);

describe('town pavements', () => {
    it('never overlap each other', () => {
        for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
            const a = list[i], b = list[j];
            const over = Math.min(a.u1, b.u1) - Math.max(a.u0, b.u0) > 0.01 && Math.min(a.v1, b.v1) - Math.max(a.v0, b.v0) > 0.01;
            expect(over, `${JSON.stringify(a)} × ${JSON.stringify(b)}`).toBe(false);
        }
    });

    it('leave every street open, and the avenue', () => {
        const open = (u: number, v: number) => !list.some((p) => u > p.u0 && u < p.u1 && v > p.v0 && v < p.v1);
        for (const s of townStreets(TownConfig.core)) for (let a = s.from; a <= s.to; a += 1) for (const side of [-2.7, 0, 2.7]) {
            const [u, v] = s.dir === 'u' ? [a, s.at + side] : [s.at + side, a];
            expect(open(u, v), `${u}, ${v}`).toBe(true);
        }
        for (let u = -TownConfig.core; u <= TownConfig.core; u++) for (const v of [-8.2, 0, 8.2]) expect(open(u, v), `${u}, ${v}`).toBe(true);
    });

    it('are as high to walk on as they look, and the road is not', () => {
        const gen = new TerrainGenerator('1234'), t = gen.town;
        const at = (u: number, v: number): [number, number] => [t.x + u * t.ax + v * t.az, t.z + u * t.az - v * t.ax];
        for (const p of list) for (const f of [0.02, 0.5, 0.98]) {
            const [x, z] = at(p.u0 + (p.u1 - p.u0) * f, (p.v0 + p.v1) / 2);
            expect(gen.kerbAt(x, z), JSON.stringify(p)).toBe(KERB_HEIGHT);
            expect(gen.groundAt(x, 1e6, z)).toBeCloseTo(t.y + KERB_HEIGHT, 1);
        }
        expect(gen.kerbAt(...at(0, 0))).toBe(0);
        expect(gen.kerbAt(...at(0, 5000))).toBe(0);
    });
});

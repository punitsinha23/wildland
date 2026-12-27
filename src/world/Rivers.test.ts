import { describe, expect, it } from 'vitest';
import { newTerrainSample, TerrainGenerator, TownConfig } from '@/world/TerrainGenerator';
import { BRIDGE_WALL, bridgesInTile, RiverConfig, type BridgeSpot, type BridgeStation } from '@/world/RiverPlacement';
import { bridgeGeometry, bridgeSolids } from '@/world/RiverBridges';

const gen = new TerrainGenerator('wildlands');

/** Points along the middle of rivers, all over the map. */
function middles(g: TerrainGenerator, r = 6000, step = 60): { x: number; z: number }[] {
    const out: { x: number; z: number }[] = [], s = newTerrainSample();
    for (let x = -r; x < r; x += step) for (let z = -r; z < r; z += step) {
        if (g.riverFurther(x, z, 40)) continue;
        const p = g.toRiver(x, z, 30);
        if (p && g.baseSample(p.x, p.z, s).riverHalf > 8 && s.deck === 0) out.push(p);
    }
    return out;
}
const mid = middles(gen);

describe('rivers', () => {
    it('are there, seeded, and out of your depth in the middle', () => {
        expect(mid.length).toBeGreaterThan(200);
        const p = mid[10], again = new TerrainGenerator('wildlands');
        expect(again.height(p.x, p.z)).toBe(gen.height(p.x, p.z));
        for (const m of mid.filter((_, i) => i % 5 === 0)) {
            if (gen.sample(m.x, m.z).town > 0) continue;
            expect(gen.waterLevel(m.x, m.z) - gen.height(m.x, m.z)).toBeGreaterThan(1.9);
            expect(gen.surface(m.x, m.z)).toBe('water');
        }
    }, 20_000);

    it('lie level: the water hardly climbs from one stretch to the next', () => {
        for (const m of mid.filter((_, i) => i % 5 === 0)) {
            const f = gen.riverFlow(m.x, m.z), n = gen.toRiver(m.x + f.x * 20, m.z + f.z * 20, 12);
            if (!n) continue;
            const a = gen.waterLevel(m.x, m.z), b = gen.waterLevel(n.x, n.z);
            if (a > -Infinity && b > -Infinity) expect(Math.abs(a - b)).toBeLessThan(1.6);
        }
    }, 20_000);

    it('have dry banks on both sides, so the water is held', () => {
        let wet = 0, all = 0;
        for (const m of mid.filter((_, i) => i % 3 === 0)) {
            const s = gen.sample(m.x, m.z), f = gen.riverFlow(m.x, m.z), d = s.riverHalf + 7;
            if (gen.lakesNear(m.x, m.z).length) continue;
            for (const side of [1, -1]) {
                const x = m.x - f.z * d * side, z = m.z + f.x * d * side;
                all++;
                if (gen.height(x, z) < gen.waterSurface(m.x, m.z, gen.baseSample(m.x, m.z)) - 0.1 && !gen.lakesNear(x, z).length) wet++;
            }
        }
        expect(all).toBeGreaterThan(50);
        expect(wet / all).toBeLessThan(0.04); // (a sharp bend, or two arms meeting)
    }, 20_000);

    it('stay away from the town', () => {
        const t = gen.town;
        for (const m of mid) expect(Math.hypot(m.x - t.x, m.z - t.z)).toBeGreaterThan(TownConfig.core + TownConfig.blend);
    });

    it('come level with the lakes they run into', () => {
        let joined = 0;
        for (let cx = -8; cx < 8; cx++) for (let cz = -8; cz < 8; cz++) for (const l of gen.lakesInCell(cx, cz)) {
            if (!l.onRiver) continue;
            joined++;
            const s = gen.baseSample(l.x + l.radius, l.z);
            expect(gen.waterSurface(l.x + l.radius, l.z, s)).toBeCloseTo(l.level, 3);
        }
        expect(joined).toBeGreaterThan(3);
    }, 20_000);
});

describe('bridges', () => {
    it('carry the roads over the rivers, dry and above the water', () => {
        const s = newTerrainSample(), found: BridgeSpot[] = [];
        for (let tx = -45; tx < 45; tx++) for (let tz = -45; tz < 45; tz++) found.push(...bridgesInTile(gen, tx, tz, s));
        expect(found.length).toBeGreaterThan(3);
        expect(new Set(found.map((b) => b.id)).size).toBe(found.length);
        for (const b of found) {
            expect(b.y - b.level).toBeGreaterThan(RiverConfig.bank - 1.5);
            for (const [side, { from, to, wetFrom, wetTo }] of b.sides.entries()) {
                const across = (c: BridgeStation, off: number) => {
                    const d = (side ? -1 : 1) * (b.roadHalf + off) * c.wide[side];
                    return [c.x + c.nx * d, c.z + c.nz * d] as const;
                };
                for (let i = from; i <= to; i++) {
                    const c = b.stations[i];
                    gen.baseSample(c.x, c.z, s);
                    expect(s.roadDistance, b.id).toBeLessThan(0.3); // it follows the bends
                    expect(gen.isUnderwater(c.x, c.z)).toBe(false);
                    // The walkway starts right beside the road, which carries it: no gap to fall through.
                    expect(gen.baseSample(...across(c, 0.6), s).deck, b.id).toBeGreaterThan(0.95);
                    expect(gen.baseSample(...across(c, BRIDGE_WALL), s).road, b.id).toBeLessThan(0.2);
                }
                // The wall covers all of the water on its side.
                for (const i of [from, to]) expect(gen.isUnderwater(...across(b.stations[i], BRIDGE_WALL)), b.id).toBe(false);
                expect(wetFrom - from).toBeGreaterThan(2);
                expect(to - wetTo).toBeGreaterThan(2);
            }
        }
    }, 30_000);

    it('bend as one piece: no slab or stone is torn or stretched', () => {
        const s = newTerrainSample(), b = [...Array(90 * 90)].flatMap((_, i) => bridgesInTile(gen, i % 90 - 45, Math.floor(i / 90) - 45, s));
        for (const spot of b.slice(0, 12)) {
            const { stone, dark } = bridgeGeometry(spot);
            for (const g of [stone, dark]) expect([...g.getAttribute('position').array].every(Number.isFinite)).toBe(true);
            for (const points of bridgeSolids(spot)) expect(Math.hypot(points[0] - points[6], points[2] - points[8])).toBeLessThan(4.5);
        }
    }, 30_000);
});

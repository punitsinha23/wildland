import { describe, expect, it } from 'vitest';
import { outside, Zone, ZoneConfig } from '@/gameplay/battle/Zone';

describe('battle zone', () => {
    const center = { x: 1000, z: -500 };

    it('is the same for everyone with the same seed', () => {
        const a = new Zone('abc', center), b = new Zone('abc', center), c = new Zone('xyz', center);
        expect(a.circles).toEqual(b.circles);
        expect(a.circles).not.toEqual(c.circles);
    });

    it('keeps every next circle wholly inside the one before', () => {
        for (const seed of ['a', 'b', 'c', 'd', 'e']) {
            const z = new Zone(seed, center);
            for (let i = 1; i < z.circles.length; i++) {
                const p = z.circles[i - 1], n = z.circles[i];
                expect(Math.hypot(n.x - p.x, n.z - p.z) + n.r).toBeLessThanOrEqual(p.r + 1e-6);
            }
        }
    });

    it('waits, then shrinks smoothly, then is gone', () => {
        const z = new Zone('s', center), p0 = ZoneConfig.phases[0];
        const start = z.at(0);
        expect(start.now.r).toBe(ZoneConfig.startRadius);
        expect(start.shrinking).toBe(false);
        expect(start.secondsLeft).toBe(p0.wait);
        const half = z.at(p0.wait + p0.shrink / 2);
        expect(half.shrinking).toBe(true);
        expect(half.now.r).toBeCloseTo((ZoneConfig.startRadius + p0.radius) / 2);
        expect(z.at(p0.wait + p0.shrink).now.r).toBe(p0.radius);
        const end = z.at(z.duration + 10);
        expect(end.now.r).toBe(0);
        expect(end.secondsLeft).toBe(0);
        expect(end.damage).toBe(ZoneConfig.finalDamage);
    });

    it('hurts more in every later phase', () => {
        const d = ZoneConfig.phases.map((p) => p.damage);
        for (let i = 1; i < d.length; i++) expect(d[i]).toBeGreaterThan(d[i - 1]);
    });

    it('keeps centres out of the water when it can', () => {
        const water = (x: number) => x > center.x; // the whole east half is a lake
        const z = new Zone('wet', center, water);
        for (const c of z.circles.slice(1)) expect(c.x).toBeLessThanOrEqual(center.x);
    });

    it('starts each seat apart, inside the first circle, facing the middle', () => {
        const z = new Zone('s', center);
        const spots = [0, 1, 2, 3].map((seat) => z.spawn('s', seat));
        for (const s of spots) {
            expect(outside(z.circles[0], s.x, s.z)).toBeLessThan(0);
            // Facing the middle: a step forward gets closer.
            const before = Math.hypot(s.x - center.x, s.z - center.z);
            expect(Math.hypot(s.x + Math.sin(s.yaw) - center.x, s.z + Math.cos(s.yaw) - center.z)).toBeLessThan(before);
        }
        for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
            expect(Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z)).toBeGreaterThan(300);
        }
    });
});

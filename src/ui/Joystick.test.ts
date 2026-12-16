import { describe, expect, it } from 'vitest';
import { stickValue } from './Joystick';

describe('walking stick', () => {
    const R = 60;
    it('stands still under a resting thumb', () => {
        expect(stickValue(5, -5, R, false)).toEqual({ x: 0, y: 0, run: false });
        expect(stickValue(0, 0, R, true)).toEqual({ x: 0, y: 0, run: false });
    });
    it('goes where the thumb points, faster further out', () => {
        const slow = stickValue(0, -20, R, false), walk = stickValue(0, -50, R, false);
        expect(slow.y).toBeGreaterThan(0.2);
        expect(slow.y).toBeLessThan(walk.y);
        expect(walk).toEqual({ x: 0, y: 1, run: false });
        expect(stickValue(50, 0, R, false).x).toBeCloseTo(1);
        expect(stickValue(0, 50, R, false).y).toBeCloseTo(-1);
    });
    it('runs at the ring in every direction, never faster than full', () => {
        for (let a = 0; a < 6.28; a += 0.3) {
            const v = stickValue(Math.cos(a) * 200, Math.sin(a) * 200, R, false);
            expect(v.run).toBe(true);
            expect(Math.hypot(v.x, v.y)).toBeCloseTo(1);
        }
    });
    it('keeps running through a small slip of the thumb', () => {
        expect(stickValue(0, -R * 0.9, R, false).run).toBe(false);
        expect(stickValue(0, -R * 0.9, R, true).run).toBe(true);
        expect(stickValue(0, -R * 0.7, R, true).run).toBe(false);
    });
});

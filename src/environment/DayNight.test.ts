import { describe, expect, it } from 'vitest';
import { DayNight } from '@/environment/DayNight';

describe('the clock', () => {
    it('says night and day within a few seconds of when the game does', () => {
        const d = new DayNight(15, 1);
        let light = d.state.daylight;
        const said: Record<string, number> = {}, real: Record<string, number> = {};
        let night = d.turn.night;
        for (let t = 0; t < 24 * 60; t++) {
            d.update(1);
            const now = d.state.daylight;
            if (light >= 0.45 && now < 0.45) real.dusk = t;
            if (light <= 0.55 && now > 0.55) real.dawn = t;
            if (d.turn.night !== night) { night = !night; said[night ? 'dusk' : 'dawn'] = t; }
            light = now;
        }
        expect(Math.abs(said.dusk - real.dusk)).toBeLessThanOrEqual(2);
        expect(Math.abs(said.dawn - real.dawn)).toBeLessThanOrEqual(2);
    });

    it('counts down in real seconds, past midnight too', () => {
        // A 4-minute day (6:08 → 17:56) and an 8-minute night.
        expect(new DayNight(15, 1).turn.seconds / 60).toBeCloseTo(4 * 2.93 / 11.79, 1);
        expect(new DayNight(23, 1).turn).toMatchObject({ night: true });
        expect(new DayNight(23, 1).turn.seconds / 60).toBeCloseTo(8 * 7.14 / 12.21, 1);
        expect(new DayNight(6.2, 1).turn.seconds / 60).toBeCloseTo(4, 1);
        expect(new DayNight(17.95, 1).turn.seconds / 60).toBeCloseTo(8, 1);
        expect(new DayNight(15, 2).turn.seconds).toBeCloseTo(new DayNight(15, 1).turn.seconds / 2);
        expect(new DayNight(15, 0).turn.seconds).toBe(Infinity);
    });
});

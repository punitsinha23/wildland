import { describe, expect, it } from 'vitest';
import { AutoQuality, defaultSettings, lowerQuality } from '@/config/Settings';

describe('automatic graphics', () => {
    it('first gives up pixels, then shadows and grass, and never goes back up', () => {
        const s = defaultSettings('high'), seen: string[] = [];
        let scale = s.resolutionScale;
        while (lowerQuality(s)) {
            expect(s.resolutionScale).toBeLessThanOrEqual(scale);
            scale = s.resolutionScale;
            seen.push(`${s.quality} ${scale}`);
        }
        expect(seen).toEqual(['high 0.85', 'medium 0.85', 'low 0.75', 'low 0.65', 'low 0.55', 'low 0.5']);
    });

    it('goes down until the game is smooth, then leaves it alone', () => {
        const s = defaultSettings('high'), auto = new AutoQuality();
        expect(auto.judge(33, s)).toBe('lowered');
        expect(auto.judge(39, s)).toBe('lowered');
        expect(auto.judge(50, s)).toBeNull();
        expect([s.quality, s.resolutionScale]).toEqual(['medium', 0.85]);
    });

    it('a browser that holds the game at 30 gets its graphics back', () => {
        const s = defaultSettings('high'), auto = new AutoQuality();
        expect([auto.judge(30, s), auto.judge(30, s), auto.judge(30, s), auto.judge(30, s)]).toEqual(['lowered', 'lowered', 'restored', null]);
        expect([s.quality, s.resolutionScale, s.grassRadius]).toEqual(['high', 1, 80]);
        // Really slow is another matter.
        expect(auto.judge(20, s)).toBe('lowered');
    });
});

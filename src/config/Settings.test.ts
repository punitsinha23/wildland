import { describe, expect, it } from 'vitest';
import { AutoQuality, defaultSettings, levelForChip, lowerQuality } from '@/config/Settings';

describe('automatic graphics', () => {
    it('first gives up pixels, then shadows and grass, and never goes back up', () => {
        const s = defaultSettings('high'), seen: string[] = [];
        let scale = s.resolutionScale;
        while (lowerQuality(s)) {
            expect(s.resolutionScale).toBeLessThanOrEqual(scale);
            scale = s.resolutionScale;
            seen.push(`${s.quality} ${scale}`);
        }
        expect(seen).toEqual(['high 0.85', 'medium 0.8', 'low 0.75', 'low 0.65', 'low 0.55', 'low 0.5']);
    });

    it('goes down until the game is smooth, then leaves it alone', () => {
        const s = defaultSettings('high'), auto = new AutoQuality();
        expect(auto.judge(33, s)).toBe('pixels');
        expect(auto.judge(39, s)).toBe('lowered');
        expect(auto.judge(50, s)).toBeNull();
        expect([s.quality, s.resolutionScale]).toEqual(['medium', 0.8]);
    });

    it('a browser that holds the game at 30 gets its graphics back', () => {
        const s = defaultSettings('high'), auto = new AutoQuality();
        expect([auto.judge(30, s), auto.judge(30, s), auto.judge(30, s), auto.judge(30, s)]).toEqual(['pixels', 'lowered', 'restored', null]);
        expect([s.quality, s.resolutionScale, s.grassRadius]).toEqual(['high', 1, 80]);
        // Really slow is another matter.
        expect(auto.judge(20, s)).toBe('lowered');
    });

    it('a really slow one gets to the lowest level in two goes', () => {
        const s = defaultSettings('high'), auto = new AutoQuality();
        auto.judge(18, s);
        expect(s.quality).toBe('medium');
        auto.judge(24, s);
        expect(s.quality).toBe('low');
    });

    it('tries more pixels when it runs smoothly, and gives them up again if that was too much', () => {
        const s = defaultSettings('medium'), auto = new AutoQuality();
        s.resolutionScale = 0.6;
        for (let i = 0; i < 3; i++) expect(auto.judge(60, s)).toBeNull();
        expect(auto.judge(60, s)).toBe('pixels');
        expect(s.resolutionScale).toBe(0.7);
        expect(auto.judge(48, s)).toBe('pixels');
        expect(s.resolutionScale).toBe(0.6);
        for (let i = 0; i < 70; i++) expect(auto.judge(60, s)).toBeNull(); // not again and again
        for (let i = 0; i < 200; i++) auto.judge(60, s);
        expect([s.quality, s.resolutionScale]).toEqual(['medium', 0.8]); // the level's own, never more
    });

    it('starts at a level the graphics chip can take', () => {
        const at = (n: string | null) => levelForChip(n);
        for (const n of ['ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU Direct3D11 vs_5_0 ps_5_0)', 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2)', 'ANGLE (Intel, Intel(R) Arc(TM) A770 Graphics Direct3D11)']) expect(at(n), n).toBe('high');
        for (const n of ['ANGLE (AMD, AMD Radeon Graphics (radeonsi renoir ACO), OpenGL ES 3.2)', 'ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11)', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11)', 'ANGLE (AMD, AMD Radeon(TM) Vega 8 Graphics)', 'ANGLE (AMD, AMD Radeon(TM) RX Vega 10 Graphics Direct3D11)', 'ANGLE (NVIDIA, NVIDIA GeForce MX250 Direct3D11)', '']) expect(at(n), n).toBe('medium');
        for (const n of ['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device), SwiftShader driver)', 'Microsoft Basic Render Driver', 'ANGLE (Intel, Intel(R) HD Graphics 4000 Direct3D11)', 'Mali-G78', null]) expect(at(n), String(n)).toBe('low');
    });
});

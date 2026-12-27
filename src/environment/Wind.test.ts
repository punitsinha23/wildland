import { describe, expect, it } from 'vitest';
import { Wind, windUniforms } from '@/environment/Wind';

const blow = (w: Wind, storm: number, seconds: number) => {
    const power: number[] = [];
    let hits = 0;
    for (let t = 0; t < seconds; t += 1 / 60) { w.update(1 / 60, storm); power.push(w.power); if (w.struck) hits++; }
    return { power, hits };
};

describe('wind', () => {
    it('is only a breeze in fair weather, and the trees keep moving', () => {
        const w = new Wind(), from = windUniforms.uWindTime.value;
        const { power, hits } = blow(w, 0, 30);
        expect(Math.max(...power)).toBe(0);
        expect(hits).toBe(0);
        expect(windUniforms.uWindTime.value - from).toBeCloseTo(30, 1);
    });

    it('blows in gusts in a storm: strong ones and lulls, never a jump, and never quite still', () => {
        const w = new Wind();
        blow(w, 1, 40);
        const { power, hits } = blow(w, 1, 120);
        expect(Math.max(...power)).toBeGreaterThan(0.85);
        expect(Math.min(...power)).toBeGreaterThan(0.4);
        expect(Math.min(...power)).toBeLessThan(0.7);
        expect(hits).toBeGreaterThan(8);
        for (let i = 1; i < power.length; i++) expect(Math.abs(power[i] - power[i - 1])).toBeLessThan(0.03);
    });

    it('stands still while the game is paused', () => {
        const w = new Wind();
        blow(w, 1, 20);
        const was = w.power;
        w.update(0, 0);
        expect(w.power).toBe(was);
    });
});

import { describe, expect, it } from 'vitest';
import { COLLAPSE, EMOTES, emotePose, emoteStride, type EmotePose } from '@/onfoot/Emotes';

const numbers = (p: EmotePose) => [...p.hips.map((v) => v * p.down), ...Object.values(p.turns).flat(), ...(['L', 'R'] as const).flatMap((k) => [...p.feet[k].ankle, p.feet[k].pitch].map((v) => v * p.legs))];

describe('emotes', () => {
    it('move smoothly: nothing jumps from one frame to the next', () => {
        for (const { id, seconds } of EMOTES) {
            let last = numbers(emotePose(id, 0));
            for (let t = 1 / 60; t < (seconds ?? 20); t += 1 / 60) {
                const now = numbers(emotePose(id, t));
                now.forEach((v, i) => { expect(Number.isFinite(v)).toBe(true); expect(Math.abs(v - last[i]), `${id} at ${t.toFixed(2)}`).toBeLessThan(0.25); });
                last = now;
            }
        }
    });

    it('exhausted: walks on slower and slower, stops, then goes down on his knees and stays there', () => {
        expect(emoteStride('exhausted', 0.2)).toBeGreaterThan(emoteStride('exhausted', 1.6));
        expect(emoteStride('exhausted', 1.6)).toBeGreaterThan(0);
        expect(emoteStride('exhausted', COLLAPSE.walk)).toBe(0);
        expect(emotePose('exhausted', COLLAPSE.walk - 0.1).down).toBe(0);
        for (const t of [COLLAPSE.knees + 0.1, 5, 30]) {
            const p = emotePose('exhausted', t);
            expect(p.down).toBe(1);
            // His knees (as far from hip and ankle as a thigh and a shin are long) rest on the ground.
            for (const { ankle } of [p.feet.L, p.feet.R]) {
                const dy = p.hips[1] - 0.04 - ankle[1], dz = p.hips[2] - ankle[2], d = Math.hypot(dy, dz), a = (0.43 ** 2 + d * d - 0.387 ** 2) / (2 * d), out = Math.sqrt(0.43 ** 2 - a * a);
                const kneeY = p.hips[1] - 0.04 - (dy / d) * a - (dz / d) * out;
                expect(kneeY).toBeGreaterThan(0.03);
                expect(kneeY).toBeLessThan(0.15);
            }
        }
    });

    it('the others stay where they are', () => {
        for (const { id } of EMOTES) if (id !== 'exhausted') expect(emoteStride(id, 0.5)).toBe(0);
    });
});

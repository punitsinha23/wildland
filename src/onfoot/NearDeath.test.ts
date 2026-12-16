import { describe, expect, it } from 'vitest';
import { OnFootConfig } from '@/config/OnFootConfig';
import { NearDeath } from '@/onfoot/NearDeath';

const C = OnFootConfig.nearDeath;
const run = (n: NearDeath, seconds: number, health: number) => { for (let i = 0; i < seconds * 60; i++) n.update(1 / 60, health); };

describe('nearly dying', () => {
    it('slows time for a few seconds, then lets it go again', () => {
        const n = new NearDeath();
        expect(n.hurt(C.below + 0.1)).toBe(false); // not bad enough
        expect(n.hurt(C.below - 0.05)).toBe(true);
        run(n, 1, 0.2);
        expect(n.scale).toBeCloseTo(C.scale);
        expect(n.harm).toBeCloseTo(C.harm);
        // In real time you are slowed less than they are.
        expect(n.scale * n.quick).toBeGreaterThan(n.scale);
        expect(n.scale * n.quick).toBeLessThan(1);
        run(n, C.seconds + C.easeOut, 0.2);
        expect(n.scale).toBe(1);
        expect(n.quick).toBe(1);
    });

    it('does not come back at every bite', () => {
        const n = new NearDeath();
        n.hurt(0.2);
        run(n, C.seconds + 5, 0.2);
        expect(n.hurt(0.1)).toBe(false);
        run(n, C.every, 0.2);
        expect(n.hurt(0.1)).toBe(true);
    });

    it('ends when you die', () => {
        const n = new NearDeath();
        n.hurt(0.1);
        run(n, 0.5, 0.1);
        expect(n.hurt(0)).toBe(false);
        n.update(1 / 60, 0);
        expect(n.active).toBe(false);
    });
});

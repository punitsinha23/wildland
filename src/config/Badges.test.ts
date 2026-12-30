import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Badges } from '@/config/Badges';
import { levelOf, rankOf, Ranks, xpForLevel } from '@/config/RankConfig';

describe('badges', () => {
    it('are the 35 of BadgePlan.md and the 5 for blades and multi-kills, each with its own id', () => {
        expect(Badges.length).toBe(40);
        expect(new Set(Badges.map((b) => b.id)).size).toBe(40);
        expect(Badges.reduce((n, b) => n + b.xp, 0)).toBe(30_000);
    });

    it('have a picture exactly when they say so', () => {
        for (const b of Badges) expect(existsSync(`public/images/badges/${b.id}.webp`), b.id).toBe(b.shape !== undefined);
        expect(existsSync('public/images/badges/headshot.webp')).toBe(true);
    });
});

describe('levels and ranks', () => {
    it('start at the XP in the plan, not a point sooner', () => {
        expect(Ranks.map((r) => xpForLevel(r.level))).toEqual([0, 2600, 8100, 16_100, 26_600, 55_100, 93_600, 142_100]);
        for (const r of Ranks.slice(1)) {
            expect(rankOf(xpForLevel(r.level))).toBe(r);
            expect(levelOf(xpForLevel(r.level) - 1)).toBe(r.level - 1);
        }
        expect(levelOf(10_000_000)).toBe(50);
    });
});

import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Badges, hasBadge } from '@/config/Badges';

describe('badges', () => {
    it('come at 100, 200, 500 and 1000 kills and after the first night', () => {
        const won = (kills: number, nights: number) => Badges.filter((b) => hasBadge(b, { kills, nights })).map((b) => b.id);
        expect(won(99, 0)).toEqual([]);
        expect(won(100, 0)).toEqual(['kills-100']);
        expect(won(0, 1)).toEqual(['first-night']);
        expect(won(1000, 3).length).toBe(Badges.length);
    });

    it('all have a picture', () => {
        for (const id of [...Badges.map((b) => b.id), 'headshot']) expect(existsSync(`public/images/badges/${id}.webp`), id).toBe(true);
    });
});

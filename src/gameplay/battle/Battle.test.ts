import { describe, expect, it } from 'vitest';
import { Battle } from '@/gameplay/battle/Battle';

describe('battle mode', () => {
    it('ends when one player is left, and ranks by how long everyone lasted', () => {
        const b = new Battle([1, 2, 3, 4]);
        b.knockOut(3);
        b.knockOut(3); // told twice (message + leaving): counts once
        expect(b.over).toBe(false);
        b.knockOut(1);
        expect(b.over).toBe(false);
        b.knockOut(4);
        expect(b.over).toBe(true);
        expect(b.standings()).toEqual([2, 4, 1, 3]);
    });

    it('if the last two go out together, the last to go wins', () => {
        const b = new Battle([5, 6]);
        b.knockOut(6);
        expect(b.over).toBe(true);
        b.knockOut(5);
        expect(b.standings()).toEqual([5, 6]);
    });

    it('leaving counts as out; a battle of one never ends', () => {
        const b = new Battle([1, 2, 3]);
        b.knockOut(2); // left the match
        expect(b.isAlive(2)).toBe(false);
        expect(b.remaining.sort()).toEqual([1, 3]);
        expect(new Battle([9]).over).toBe(false);
    });
});

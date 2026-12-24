import type { DifficultyLevel } from '@/gameplay/run/Difficulty';

/** XP, levels and ranks (BadgePlan.md). XP only ever goes up; level and rank are worked out from it. */
export const XpConfig = {
    kill: 10,
    /** On top of `kill`. */
    headshot: 10,
    rival: 100,
    /** The first night of a run, and how much more each one after it pays. */
    night: 250,
    nightStep: 100,
    perKm: 20,
    battleWon: 500,
    /** Everything but badges is multiplied by how hard the run is. */
    difficulty: { easy: 0.75, medium: 1, hard: 1.25, impossible: 1.5 } satisfies Record<DifficultyLevel, number>,
    maxLevel: 50,
    /** Level 2 costs `levelBase` XP, and every level after it `levelStep` more than the last. */
    levelBase: 500,
    levelStep: 100,
};

export interface Rank { name: string; level: number; /** Coins paid on reaching it. */ coins: number }

/** Lowest first. */
export const Ranks: readonly Rank[] = [
    { name: 'Stray', level: 1, coins: 0 },
    { name: 'Scavenger', level: 5, coins: 100 },
    { name: 'Survivor', level: 10, coins: 200 },
    { name: 'Road Warrior', level: 15, coins: 300 },
    { name: 'Hunter', level: 20, coins: 400 },
    { name: 'Reaper', level: 30, coins: 500 },
    { name: 'Warlord', level: 40, coins: 750 },
    { name: 'Wasteland Legend', level: 50, coins: 1000 },
];

/** Total XP it takes to reach a level. */
export function xpForLevel(level: number): number {
    const n = Math.max(0, level - 1);
    return n * XpConfig.levelBase + XpConfig.levelStep * n * (n - 1) / 2;
}

export function levelOf(xp: number): number {
    let level = 1;
    while (level < XpConfig.maxLevel && xp >= xpForLevel(level + 1)) level++;
    return level;
}

export function rankOf(xp: number): Rank {
    const level = levelOf(xp);
    return Ranks.findLast((r) => r.level <= level) ?? Ranks[0];
}

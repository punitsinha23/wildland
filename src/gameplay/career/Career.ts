import { Badges, type Badge, type Career } from '@/config/Badges';
import { levelOf, Ranks, XpConfig, type Rank } from '@/config/RankConfig';
import type { DifficultyLevel } from '@/gameplay/run/Difficulty';
import type { Progress } from '@/gameplay/career/Progression';
import { newRunStats, type RunStats } from '@/gameplay/run/RunStats';

/**
 * XP, badges and career totals (BadgePlan.md): pure rules on `Progress`, like the coin rules.
 * `Progress.played` remembers how much of each run was already counted, so a run can be
 * credited as often as we like, and playing on from an older save never pays twice.
 */

/** Runs to remember in `played` (more than `credited`: a saved run may wait while many matches are played). */
export const MAX_PLAYED = 100;

export const newCareer = (): Career => ({ kills: 0, headshots: 0, rivals: 0, nights: 0, distance: 0, battles: 0 });
const KEYS = Object.keys(newCareer()) as (keyof Career)[];

/** What some play earned. */
export interface Earned { xp: number; badges: Badge[]; ranks: Rank[] }

/** XP for a run so far, badges apart. */
export function runXp(t: Career, level: DifficultyLevel): number {
    const x = XpConfig;
    const nights = t.nights * x.night + x.nightStep * t.nights * (t.nights - 1) / 2;
    return Math.floor(x.difficulty[level]
        * (t.kills * x.kill + t.headshots * x.headshot + t.rivals * x.rival + nights + t.distance / 1000 * x.perKm + t.battles * x.battleWon));
}

/** Give the badges now earned and not yet owned, then the coins for any rank reached since `xpBefore`. */
export function awardBadges(p: Progress, run: RunStats = newRunStats(), difficulty: DifficultyLevel = 'medium', xpBefore = p.xp): Earned {
    const facts = { run, difficulty, career: p.career, vehicles: p.owned.length, weapons: p.ownedHandGuns.length };
    const badges = Badges.filter((b) => !p.badges.includes(b.id) && b.value(facts) >= b.goal);
    for (const b of badges) {
        p.badges.push(b.id);
        p.xp += b.xp;
    }
    const from = levelOf(xpBefore), to = levelOf(p.xp);
    const ranks = Ranks.filter((r) => r.level > from && r.level <= to);
    for (const r of ranks) p.bank += r.coins;
    return { xp: p.xp - xpBefore, badges, ranks };
}

/** Remember this much of a run as counted. */
function remember(p: Progress, runId: string, t: Career): void {
    delete p.played[runId]; // to the end, so the oldest runs are forgotten first
    p.played[runId] = t;
    for (const old of Object.keys(p.played).slice(0, -MAX_PLAYED)) delete p.played[old];
}

/** The most of everything: what was counted before, or the run now. */
function most(before: Career, s: Career): Career {
    const t = newCareer();
    for (const k of KEYS) t[k] = Math.max(before[k], s[k]);
    return t;
}

/** Count what a run has done since it was last counted. Safe to call any number of times. */
export function creditPlay(p: Progress, runId: string, s: RunStats, difficulty: DifficultyLevel): Earned {
    if (!runId) return { xp: 0, badges: [], ranks: [] };
    const before = p.played[runId] ?? newCareer();
    const now = most(before, s);
    for (const k of KEYS) p.career[k] += now[k] - before[k];
    remember(p, runId, now);
    const xpBefore = p.xp;
    p.xp += Math.max(0, runXp(now, difficulty) - runXp(before, difficulty));
    return awardBadges(p, s, difficulty, xpBefore);
}

/** A run that starts from earlier play under a new id (a continued co-op world): that part was paid already. */
export function skipPlay(p: Progress, runId: string, s: RunStats): void {
    remember(p, runId, most(p.played[runId] ?? newCareer(), s));
}

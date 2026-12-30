import { VEHICLE_IDS } from '@/config/VehicleIds';
import { HAND_GUN_IDS } from '@/config/Armory';
import type { DifficultyLevel } from '@/gameplay/run/Difficulty';
import type { RunStats } from '@/gameplay/run/RunStats';

/** Totals over every run ever played (distance in metres). */
export interface Career { kills: number; headshots: number; rivals: number; nights: number; distance: number; battles: number }

/** Everything a badge can be earned by. */
export interface BadgeFacts { run: RunStats; difficulty: DifficultyLevel; career: Career; vehicles: number; weapons: number }

/** In the order they're shown. */
export const BADGE_GROUPS = ['Slayer', 'Marksman', 'Survivor', 'Explorer', 'Multiplayer', 'Road', 'Carnage', 'Collector'] as const;
export type BadgeGroup = typeof BADGE_GROUPS[number];

/** What you can achieve (BadgePlan.md): each is earned once, for good. Pictures: public/images/badges. */
export interface Badge {
    id: string;
    group: BadgeGroup;
    name: string;
    xp: number;
    /** Earned when `value` gets to `goal`. */
    goal: number;
    value: (f: BadgeFacts) => number;
    /** Width ÷ height of the picture. Missing: no picture yet, so a plain plate with the name is shown. */
    shape?: number;
}

const KM = 1000;

export const Badges: readonly Badge[] = [
    // Slayer
    { id: 'kills-100', group: 'Slayer', name: '100 zombies killed', xp: 200, goal: 100, value: (f) => f.run.kills, shape: 0.94 },
    { id: 'kills-200', group: 'Slayer', name: '200 zombies killed', xp: 200, goal: 200, value: (f) => f.run.kills, shape: 1.5 },
    { id: 'kills-500', group: 'Slayer', name: '500 zombies killed', xp: 500, goal: 500, value: (f) => f.run.kills, shape: 1.49 },
    { id: 'kills-1000', group: 'Slayer', name: '1000 zombies killed', xp: 1000, goal: 1000, value: (f) => f.run.kills, shape: 1.44 },
    { id: 'career-kills-1000', group: 'Slayer', name: '1,000 career kills', xp: 500, goal: 1000, value: (f) => f.career.kills, shape: 1.5 },
    { id: 'career-kills-5000', group: 'Slayer', name: '5,000 career kills', xp: 1000, goal: 5000, value: (f) => f.career.kills, shape: 1.48 },
    { id: 'career-kills-10000', group: 'Slayer', name: '10,000 career kills', xp: 2000, goal: 10000, value: (f) => f.career.kills, shape: 1.44 },
    { id: 'giant-slayer', group: 'Slayer', name: 'Giant slayer', xp: 500, goal: 1, value: (f) => f.run.bosses, shape: 1.5 },
    // Marksman
    { id: 'headshots-25', group: 'Marksman', name: '25 headshots', xp: 200, goal: 25, value: (f) => f.run.headshots, shape: 0.94 },
    { id: 'headshots-50', group: 'Marksman', name: '50 headshots', xp: 500, goal: 50, value: (f) => f.run.headshots, shape: 1.5 },
    { id: 'headshots-100', group: 'Marksman', name: '100 headshots', xp: 500, goal: 100, value: (f) => f.run.headshots, shape: 1.5 },
    { id: 'career-headshots-500', group: 'Marksman', name: '500 career headshots', xp: 1000, goal: 500, value: (f) => f.career.headshots, shape: 1.48 },
    { id: 'career-headshots-1000', group: 'Marksman', name: '1,000 career headshots', xp: 2000, goal: 1000, value: (f) => f.career.headshots, shape: 1.44 },
    // Survivor
    { id: 'first-night', group: 'Survivor', name: 'Survived the first night', xp: 200, goal: 1, value: (f) => f.run.nights, shape: 3.28 },
    { id: 'nights-3', group: 'Survivor', name: '3 nights survived', xp: 500, goal: 3, value: (f) => f.run.nights, shape: 1.5 },
    { id: 'nights-5', group: 'Survivor', name: '5 nights survived', xp: 500, goal: 5, value: (f) => f.run.nights, shape: 1.5 },
    { id: 'nights-7', group: 'Survivor', name: '7 nights survived', xp: 1000, goal: 7, value: (f) => f.run.nights, shape: 1.47 },
    { id: 'nights-10', group: 'Survivor', name: '10 nights survived', xp: 2000, goal: 10, value: (f) => f.run.nights, shape: 1.44 },
    { id: 'impossible-3', group: 'Survivor', name: '3 nights on Impossible', xp: 2000, goal: 3, value: (f) => f.difficulty === 'impossible' ? f.run.nights : 0, shape: 1.44 },
    // Explorer: farthest from the spawn point
    { id: 'far-2', group: 'Explorer', name: '2 km from home', xp: 200, goal: 2 * KM, value: (f) => f.run.farthest, shape: 0.94 },
    { id: 'far-5', group: 'Explorer', name: '5 km from home', xp: 500, goal: 5 * KM, value: (f) => f.run.farthest, shape: 1.5 },
    { id: 'far-10', group: 'Explorer', name: '10 km from home', xp: 1000, goal: 10 * KM, value: (f) => f.run.farthest, shape: 1.47 },
    { id: 'far-25', group: 'Explorer', name: '25 km from home', xp: 2000, goal: 25 * KM, value: (f) => f.run.farthest, shape: 1.44 },
    // Road: all the driving
    { id: 'drive-10', group: 'Road', name: '10 km driven', xp: 200, goal: 10 * KM, value: (f) => f.run.distance, shape: 0.94 },
    { id: 'drive-50', group: 'Road', name: '50 km driven', xp: 500, goal: 50 * KM, value: (f) => f.run.distance, shape: 1.5 },
    { id: 'career-drive-250', group: 'Road', name: '250 career km driven', xp: 1000, goal: 250 * KM, value: (f) => f.career.distance, shape: 1.47 },
    // Carnage
    { id: 'roadkill-50', group: 'Carnage', name: '50 roadkills', xp: 200, goal: 50, value: (f) => f.run.roadkills, shape: 0.94 },
    { id: 'blast-10', group: 'Carnage', name: '10 kills in one blast', xp: 500, goal: 10, value: (f) => f.run.bestBlast, shape: 1.5 },
    { id: 'rivals-5', group: 'Carnage', name: '5 rivals killed', xp: 500, goal: 5, value: (f) => f.run.rivals, shape: 1.5 },
    { id: 'career-rivals-50', group: 'Carnage', name: '50 career rivals killed', xp: 1000, goal: 50, value: (f) => f.career.rivals, shape: 1.48 },
    { id: 'slasher', group: 'Carnage', name: 'Slasher', xp: 200, goal: 10, value: (f) => f.run.slashes, shape: 0.94 },
    { id: 'slasher-50', group: 'Carnage', name: 'Slasher: 50 kills', xp: 500, goal: 50, value: (f) => f.run.slashes, shape: 1.5 },
    { id: 'slasher-100', group: 'Carnage', name: 'Slasher: 100 kills', xp: 1000, goal: 100, value: (f) => f.run.slashes, shape: 1.47 },
    { id: 'double-kill', group: 'Carnage', name: 'Double kill', xp: 200, goal: 1, value: (f) => f.run.doubles, shape: 0.94 },
    { id: 'triple-kill', group: 'Carnage', name: 'Triple kill', xp: 500, goal: 1, value: (f) => f.run.triples, shape: 1.5 },
    // Collector
    { id: 'found-car', group: 'Collector', name: 'Finders keepers', xp: 200, goal: 1, value: (f) => f.run.foundCars, shape: 0.94 },
    { id: 'all-vehicles', group: 'Collector', name: 'Full garage', xp: 1000, goal: VEHICLE_IDS.length, value: (f) => f.vehicles, shape: 1.47 },
    { id: 'all-weapons', group: 'Collector', name: 'Full armory', xp: 1000, goal: HAND_GUN_IDS.length, value: (f) => f.weapons, shape: 1.47 },
    // Multiplayer
    { id: 'battle-1', group: 'Multiplayer', name: 'Battle won', xp: 500, goal: 1, value: (f) => f.career.battles, shape: 1.5 },
    { id: 'battle-10', group: 'Multiplayer', name: '10 battles won', xp: 1000, goal: 10, value: (f) => f.career.battles, shape: 1.47 },
];

/** How to earn it, in a few words. */
export function badgeHint(b: Badge): string {
    switch (b.id) {
        case 'found-car': return 'Take a car you find in the world';
        case 'all-vehicles': return 'Own every vehicle in the garage';
        case 'all-weapons': return 'Own every gun in the armory';
        case 'battle-1': case 'battle-10': return 'Multiplayer battles, all your runs together';
        case 'impossible-3': return 'In one run on Impossible';
        case 'slasher': case 'slasher-50': case 'slasher-100': return `Kill ${b.goal} zombies with blades, axes and picks in one run`;
        case 'double-kill': return 'Kill 2 zombies with one shot';
        case 'triple-kill': return 'Kill 3 zombies with one shot';
        case 'giant-slayer': return 'Kill the Brute, the giant that comes at night';
        default: return b.id.startsWith('career-') ? 'All your runs together' : 'In one run';
    }
}

const BADGE_IDS = new Set(Badges.map((b) => b.id));
export const isBadgeId = (v: unknown): v is string => typeof v === 'string' && BADGE_IDS.has(v);

export const badgeImage = (id: string): string => `${import.meta.env.BASE_URL}images/badges/${id}.webp`;

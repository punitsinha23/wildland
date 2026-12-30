/** How each melee weapon is held and swung (see MeleeMoves, which plays these) and what it does when it lands. */
/** How it sounds going in. */
export type MeleeSound = 'blade' | 'chop' | 'blunt' | 'pan';

/** A weapon in its hand at rest leans back this far from straight ahead (radians). */
export const RAISED = 0.95;

type V3 = readonly [number, number, number];
/**
 * One pose of a swing at `t` (0 … 1 of it). Directions in the body's frame: to his left, up, ahead.
 * `hand`: from the right shoulder (m); `eye`: the same moment in first person, from the eyes (m);
 * `blade`: from the hand to the tip; `edge`: the way the edge (or the flat of a pan) faces.
 * `twist`: the chest turned to the left (radians); `bend`: leaning into it.
 */
export interface MeleeKey { t: number; hand: V3; eye: V3; blade: V3; edge: V3; twist: number; bend: number }
export interface MeleeMove { keys: readonly MeleeKey[] }

const key = (t: number, hand: V3, eye: V3, blade: V3, edge: V3, twist: number, bend: number): MeleeKey => ({ t, hand, eye, blade, edge, twist, bend });
const move = (...keys: MeleeKey[]): MeleeMove => ({ keys });
const DOWN: V3 = [0, -1, 0], LEFT: V3 = [1, 0, 0], RIGHT: V3 = [-1, 0, 0];

/**
 * `moves`: its own swings, one after the other while you keep hitting. `seconds`: how long one takes, unless the
 * weapon's rate is faster; `lands`: how far through it it hits; `pause`: it sticks for this long (s) when it does;
 * `shake`: of the view. `left`: both hands on it, the left one this far (m) down the handle from the right.
 * `choke`: held this much further up the handle than the middle of its grip, to make room for that hand.
 * `lasts`: how many hits it takes to wear it out (then it breaks; see Firearms.wearDown).
 * `rest`: first person, how it's carried: low, out of the way (`eye` and `blade` as in a key).
 */
export interface MeleeWeapon {
    sound: MeleeSound; lasts: number; left?: number; choke?: number;
    seconds: number; lands: number; pause: number; shake: number;
    rest: { eye: V3; blade: V3 };
    moves: readonly MeleeMove[];
}

/** Short things point ahead from the corner of the view; long ones lie across the bottom of it. */
const SHORT = { eye: [-0.23, -0.29, 0.46], blade: [0.2, 0.3, 0.93] } as const, LONG = { eye: [-0.2, -0.34, 0.44], blade: [0.4, 0.22, 0.89] } as const;
const POLE = { eye: [-0.17, -0.36, 0.42], blade: [0.5, 0.2, 0.84] } as const;

export const MeleeWeapons = {
    /** A quick stab, then a short slash across. */
    knife: { sound: 'blade', lasts: 60, seconds: 0.34, lands: 0.44, pause: 0.035, shake: 0.03, rest: SHORT, moves: [
        move(
            key(0.22, [-0.04, -0.14, 0.14], [-0.2, -0.25, 0.27], [0.12, 0.12, 1], DOWN, -0.35, 0),
            key(0.44, [0.14, -0.02, 0.58], [-0.1, -0.2, 0.56], [0.16, 0.24, 1], DOWN, 0.35, 0.12),
            key(0.58, [0.14, -0.03, 0.55], [-0.1, -0.21, 0.53], [0.16, 0.22, 1], DOWN, 0.3, 0.1),
        ), move(
            key(0.22, [-0.14, 0.08, 0.26], [-0.28, -0.1, 0.38], [-0.5, 0.75, 0.4], [0.5, 0, 0.8], -0.35, 0),
            key(0.44, [0.12, -0.03, 0.5], [-0.04, -0.18, 0.5], [0.05, 0.25, 1], LEFT, 0.1, 0.08),
            key(0.6, [0.34, -0.16, 0.34], [0.12, -0.24, 0.46], [0.8, 0.12, 0.5], [0.4, 0, -0.9], 0.4, 0.05),
        ),
    ] },
    /** Raised and plunged down, then hooked in from the right. */
    kitchenknife: { sound: 'blade', lasts: 40, seconds: 0.4, lands: 0.46, pause: 0.05, shake: 0.035, rest: SHORT, moves: [
        move(
            key(0.28, [-0.04, 0.32, 0.12], [-0.27, -0.03, 0.4], [0.35, 0.3, 0.9], [0, -0.95, 0.3], -0.2, -0.06),
            key(0.46, [0.12, 0, 0.5], [-0.13, -0.15, 0.5], [0.33, -0.3, 0.95], [0, -0.92, -0.3], 0.15, 0.16),
            key(0.6, [0.14, -0.18, 0.46], [-0.11, -0.25, 0.5], [0.4, -0.42, 0.85], [0, -0.85, -0.45], 0.2, 0.24),
        ), move(
            key(0.28, [-0.3, -0.04, 0.18], [-0.38, -0.2, 0.32], [0.3, 0.1, 0.95], [0.9, -0.3, -0.3], -0.5, 0),
            key(0.46, [0.08, -0.03, 0.5], [-0.07, -0.21, 0.5], [0.42, 0.08, 0.95], [0.8, -0.3, -0.35], 0.25, 0.1),
            key(0.6, [0.2, -0.05, 0.47], [0.02, -0.23, 0.48], [0.62, 0.05, 0.8], [0.7, -0.3, -0.6], 0.42, 0.1),
        ),
    ] },
    /** Hacked down across the body, and back up the way it came. */
    machete: { sound: 'blade', lasts: 70, seconds: 0.48, lands: 0.44, pause: 0.055, shake: 0.05, rest: LONG, moves: [
        move(
            key(0.26, [-0.18, 0.26, 0.14], [-0.3, 0, 0.32], [-0.45, 0.8, -0.35], [0.4, 0.5, 0.7], -0.4, -0.05),
            key(0.44, [0.1, 0, 0.5], [-0.05, -0.18, 0.5], [0.02, 0.2, 1], [0.65, -0.75, 0], 0.12, 0.12),
            key(0.62, [0.34, -0.3, 0.34], [0.12, -0.28, 0.46], [0.65, -0.3, 0.7], [0.4, -0.6, -0.65], 0.5, 0.24),
        ), move(
            key(0.26, [0.34, -0.28, 0.22], [0.2, -0.35, 0.36], [0.78, -0.35, 0.5], [-0.5, 0.5, 0.7], 0.5, 0.18),
            key(0.44, [0.12, -0.04, 0.5], [-0.03, -0.2, 0.5], [0.05, 0.1, 1], [-0.75, 0.65, 0], 0, 0.06),
            key(0.62, [-0.18, 0.16, 0.34], [-0.26, -0.03, 0.42], [-0.6, 0.65, 0.45], [-0.55, 0.1, -0.8], -0.45, -0.04),
        ),
    ] },
    /** Both hands: from the shoulder, wide across from the left, then straight down. */
    katana: { sound: 'blade', lasts: 65, left: 0.12, choke: 0.04, seconds: 0.5, lands: 0.44, pause: 0.03, shake: 0.045, rest: LONG, moves: [
        move(
            key(0.27, [0, 0.22, 0.14], [-0.22, -0.02, 0.32], [-0.35, 0.85, -0.4], [0.35, 0.45, 0.8], -0.4, -0.04),
            key(0.44, [0.14, -0.02, 0.46], [-0.03, -0.18, 0.5], [-0.02, 0.24, 1], [0.7, -0.7, 0], 0.15, 0.1),
            key(0.64, [0.36, -0.3, 0.3], [0.12, -0.27, 0.46], [0.75, -0.12, 0.65], [0.45, -0.5, -0.75], 0.6, 0.18),
        ), move(
            key(0.27, [0.38, -0.02, 0.18], [0.24, -0.18, 0.34], [0.95, 0.2, 0], [0, 0, 1], 0.7, 0),
            key(0.44, [0.12, -0.05, 0.46], [-0.02, -0.21, 0.5], [0.05, 0.08, 1], RIGHT, 0, 0.08),
            key(0.64, [-0.04, -0.06, 0.28], [-0.24, -0.2, 0.42], [-0.95, 0.12, 0.25], [-0.25, 0, -0.95], -0.65, 0.04),
        ), move(
            key(0.27, [0.12, 0.38, 0.14], [-0.15, 0.06, 0.38], [0, 0.7, -0.72], [0, 0.72, 0.7], 0, -0.12),
            key(0.44, [0.14, 0, 0.47], [-0.03, -0.18, 0.52], [0, 0.32, 1], DOWN, 0.04, 0.16),
            key(0.62, [0.14, -0.34, 0.38], [-0.02, -0.29, 0.52], [0, -0.2, 0.97], [0, -0.93, -0.35], 0.04, 0.34),
        ),
    ] },
    /** Round from the side with the whole body behind it, and back from the other. */
    bat: { sound: 'blunt', lasts: 60, left: 0.095, choke: 0.05, seconds: 0.62, lands: 0.44, pause: 0.075, shake: 0.075, rest: POLE, moves: [
        move(
            key(0.27, [0.02, 0, 0.16], [-0.32, -0.12, 0.32], [-0.75, 0.62, -0.15], [0.52, 0.66, 0.58], -0.65, 0),
            key(0.44, [0.14, -0.05, 0.44], [-0.04, -0.2, 0.5], [-0.05, 0.16, 1], [0.71, 0.7, -0.13], 0.15, 0.1),
            key(0.66, [0.42, 0, 0.26], [0.16, -0.14, 0.44], [0.92, 0.35, 0.1], [-0.18, 0.66, -0.73], 0.8, 0.04),
        ), move(
            key(0.27, [0.38, 0, 0.2], [0.22, -0.13, 0.36], [0.75, 0.62, 0.1], [0.67, -0.69, 0.27], 0.7, 0),
            key(0.44, [0.12, -0.05, 0.44], [-0.02, -0.2, 0.5], [0.08, 0.16, 1], [-0.26, -0.96, 0.09], 0, 0.1),
            key(0.66, [0.02, -0.06, 0.28], [-0.22, -0.18, 0.44], [-0.86, 0.3, 0.4], [-0.36, -0.91, -0.12], -0.65, 0.05),
        ),
    ] },
    /** A short hard knock from above, then a hook to the side of the head. */
    hammer: { sound: 'blunt', lasts: 85, seconds: 0.46, lands: 0.42, pause: 0.07, shake: 0.06, rest: SHORT, moves: [
        move(
            key(0.24, [-0.04, 0.26, 0.16], [-0.18, -0.02, 0.32], [0, 0.88, -0.47], [0, 0.47, 0.88], -0.2, -0.05),
            key(0.42, [0.1, -0.03, 0.5], [-0.06, -0.18, 0.5], [0.03, 0.3, 1], DOWN, 0.15, 0.14),
            key(0.58, [0.13, -0.22, 0.44], [-0.03, -0.34, 0.48], [0.06, -0.3, 0.95], [0, -0.95, -0.3], 0.22, 0.2),
        ), move(
            key(0.24, [-0.28, 0.06, 0.14], [-0.38, -0.12, 0.32], [-0.75, 0.6, -0.1], [0.1, 0.25, 0.95], -0.55, 0),
            key(0.42, [0.08, 0.02, 0.5], [-0.07, -0.16, 0.48], [-0.02, 0.35, 1], LEFT, 0.12, 0.08),
            key(0.58, [0.24, -0.04, 0.42], [0.06, -0.22, 0.46], [0.6, 0.3, 0.72], [0.75, 0, -0.65], 0.45, 0.08),
        ),
    ] },
    /** Three quick raps: from the right, from the left, and down. */
    baton: { sound: 'blunt', lasts: 90, seconds: 0.33, lands: 0.42, pause: 0.03, shake: 0.035, rest: SHORT, moves: [
        move(
            key(0.22, [-0.14, 0.14, 0.26], [-0.27, -0.08, 0.38], [-0.6, 0.78, 0.1], [0.6, 0.4, 0.7], -0.3, 0),
            key(0.42, [0.08, 0, 0.5], [-0.08, -0.18, 0.5], [-0.05, 0.3, 1], [0.85, -0.5, 0], 0.08, 0.07),
            key(0.56, [0.18, -0.06, 0.46], [0, -0.23, 0.5], [0.4, 0.1, 0.9], [0.8, -0.45, -0.4], 0.22, 0.08),
        ), move(
            key(0.22, [0.26, 0.1, 0.28], [0.12, -0.1, 0.4], [0.7, 0.7, 0.15], [-0.13, -0.13, 0.99], 0.4, 0),
            key(0.42, [0.12, 0, 0.5], [-0.05, -0.18, 0.5], [0.05, 0.3, 1], [-0.27, -0.94, 0.1], 0.02, 0.07),
            key(0.56, [0, -0.06, 0.45], [-0.14, -0.23, 0.48], [-0.45, 0.1, 0.88], [-0.31, -0.95, -0.09], -0.2, 0.08),
        ), move(
            key(0.22, [0, 0.2, 0.26], [-0.13, -0.04, 0.38], [0.05, 0.97, -0.1], [0, 0.1, 1], -0.05, -0.03),
            key(0.42, [0.1, -0.02, 0.51], [-0.06, -0.19, 0.51], [0.02, 0.28, 1], DOWN, 0.08, 0.12),
            key(0.56, [0.11, -0.12, 0.48], [-0.05, -0.28, 0.5], [0.02, -0.12, 1], [0, -1, -0.12], 0.1, 0.16),
        ),
    ] },
    /** A big flat slap, then a bonk on top of the head. */
    pan: { sound: 'pan', lasts: 65, seconds: 0.5, lands: 0.44, pause: 0.075, shake: 0.06, rest: SHORT, moves: [
        move(
            key(0.28, [-0.32, -0.02, 0.08], [-0.42, -0.2, 0.28], [-0.92, 0.25, 0], [0, 0.1, 1], -0.75, 0),
            key(0.44, [0.1, -0.04, 0.5], [-0.05, -0.2, 0.48], [-0.08, 0.15, 1], LEFT, 0.12, 0.08),
            key(0.64, [0.34, 0.06, 0.32], [0.12, -0.12, 0.44], [0.75, 0.45, 0.4], [0.4, 0, -0.9], 0.6, 0),
        ), move(
            key(0.28, [-0.02, 0.36, 0.1], [-0.12, 0.05, 0.32], [0.05, 0.75, -0.65], [0, 0.65, 0.75], -0.1, -0.1),
            key(0.44, [0.12, 0, 0.49], [-0.05, -0.17, 0.5], [0.02, 0.12, 1], DOWN, 0.1, 0.14),
            key(0.6, [0.13, -0.12, 0.47], [-0.04, -0.27, 0.5], [0.02, -0.14, 1], [0, -1, -0.14], 0.12, 0.2),
        ),
    ] },
    /** The spade driven in like a spear, then swung round flat. */
    shovel: { sound: 'pan', lasts: 70, left: 0.24, seconds: 0.64, lands: 0.44, pause: 0.075, shake: 0.075, rest: POLE, moves: [
        move(
            key(0.28, [0.04, -0.2, 0.1], [-0.2, -0.31, 0.2], [0.12, 0.16, 1], DOWN, -0.45, -0.04),
            key(0.44, [0.16, -0.08, 0.52], [-0.09, -0.25, 0.54], [0.1, 0.14, 1], DOWN, 0.3, 0.22),
            key(0.62, [0.16, -0.1, 0.48], [-0.09, -0.27, 0.5], [0.1, 0.1, 1], DOWN, 0.26, 0.2),
        ), move(
            key(0.28, [0.02, 0.1, 0.16], [-0.32, -0.08, 0.32], [-0.7, 0.7, 0], [0.1, 0.1, 1], -0.65, -0.03),
            key(0.44, [0.14, -0.04, 0.44], [-0.04, -0.2, 0.5], [-0.05, 0.2, 1], LEFT, 0.15, 0.12),
            key(0.66, [0.4, -0.22, 0.26], [0.14, -0.3, 0.46], [0.88, -0.1, 0.42], [0.42, 0, -0.9], 0.75, 0.16),
        ),
    ] },
    /** Heaved right up over the head and brought straight down. */
    pickaxe: { sound: 'chop', lasts: 45, left: 0.19, choke: 0.1, seconds: 0.88, lands: 0.52, pause: 0.13, shake: 0.1, rest: { eye: [-0.2, -0.45, 0.42], blade: [0.42, 0.16, 0.9] }, moves: [move(
        key(0.33, [0.1, 0.42, 0.08], [-0.22, 0.08, 0.36], [0.05, 0.5, -0.85], [0, 0.85, 0.5], -0.12, -0.16),
        key(0.43, [0.12, 0.34, 0.32], [-0.07, 0.03, 0.42], [0.02, 1, 0.25], [0, -0.2, 1], 0, 0.02),
        key(0.52, [0.14, -0.06, 0.47], [-0.04, -0.22, 0.52], [0.02, 0.3, 1], DOWN, 0.08, 0.28),
        key(0.66, [0.14, -0.36, 0.4], [-0.03, -0.29, 0.54], [0.02, -0.15, 0.98], [0, -0.95, -0.25], 0.08, 0.42),
    )] },
    /** Swung down from one shoulder, then from the other. */
    fireaxe: { sound: 'chop', lasts: 60, left: 0.18, choke: 0.08, seconds: 0.7, lands: 0.46, pause: 0.1, shake: 0.09, rest: POLE, moves: [
        move(
            key(0.3, [-0.02, 0.28, 0.1], [-0.34, -0.03, 0.36], [-0.55, 0.72, -0.42], [0.35, 0.55, 0.75], -0.5, -0.08),
            key(0.46, [0.14, -0.02, 0.46], [-0.04, -0.2, 0.5], [0, 0.24, 1], [0.7, -0.7, 0], 0.15, 0.18),
            key(0.64, [0.32, -0.34, 0.3], [0.1, -0.28, 0.48], [0.6, -0.25, 0.75], [0.4, -0.65, -0.6], 0.55, 0.32),
        ), move(
            key(0.3, [0.34, 0.24, 0.12], [0.3, -0.08, 0.38], [0.6, 0.72, -0.35], [-0.35, 0.5, 0.78], 0.6, -0.06),
            key(0.46, [0.12, -0.02, 0.46], [-0.03, -0.2, 0.5], [0.03, 0.24, 1], [-0.7, -0.7, 0], 0, 0.18),
            key(0.64, [0.02, -0.32, 0.34], [-0.17, -0.28, 0.46], [-0.5, -0.25, 0.8], [-0.4, -0.65, -0.6], -0.45, 0.3),
        ),
    ] },
} satisfies Record<string, MeleeWeapon>;

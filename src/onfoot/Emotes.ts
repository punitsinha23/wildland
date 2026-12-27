import * as THREE from 'three';
import { EMOTE_IDS, type EmoteId } from '@/net/Protocol';
import type { IconName } from '@/ui/Icons';

export type { EmoteId };

export interface Emote { id: EmoteId; name: string; icon: IconName; /** Over by itself after this long (s); null: until you do something else. */ seconds: number | null }

const ABOUT: Record<EmoteId, Omit<Emote, 'id'>> = {
    exhausted: { name: 'Exhausted', icon: 'kneel', seconds: null },
    sit: { name: 'Sit down', icon: 'sit', seconds: null },
    wave: { name: 'Wave', icon: 'hand', seconds: 2.8 },
    salute: { name: 'Salute', icon: 'chevrons', seconds: 2.4 },
    cheer: { name: 'Cheer', icon: 'trophy', seconds: 3.2 },
    dance: { name: 'Dance', icon: 'emote', seconds: null },
};

/** In the menu's order. */
export const EMOTES: readonly Emote[] = EMOTE_IDS.map((id) => ({ id, ...ABOUT[id] }));

/** Exhausted: he staggers on for this long, and his knees hit the ground at `knees` (s). */
export const COLLAPSE = { walk: 1.75, knees: 2.65, /** He lifts his head to the sky, from and until (s). */ sky: [6, 8.6] } as const;

/** How fast he walks on by himself, `t` s into an emote (share of the walking speed). */
export function emoteStride(id: EmoteId, t: number): number {
    if (id !== 'exhausted' || t >= COLLAPSE.walk) return 0;
    // Uneven, slower and slower: a few heavy steps.
    return (0.46 + 0.1 * Math.sin(t * 5)) * (1 - 0.45 * S(t, 0.6, COLLAPSE.walk));
}

type V3 = [number, number, number];
type Side = 'L' | 'R';
/**
 * Where a hand goes: `at` is measured from a joint (the shoulder, the middle of the back, the knee, the head);
 * `fingers` and `thumb`: which way they point. For the LEFT hand (+x is his left): the right is its mirror image.
 */
export interface EmoteHand { from: 'shoulder' | 'spine' | 'knee' | 'head'; at: V3; fingers: V3; thumb: V3; pole: V3; curl: number }
export interface EmotePose {
    /** The hips, in his own space (feet at 0, facing +Z), and how much of that counts (0: where they were). */
    hips: V3; down: number;
    /** Pitch, yaw and roll of each part of the back (radians, from upright). */
    turns: Record<'hips' | 'spine' | 'chest' | 'neck' | 'head', V3>;
    /** The feet: ankles, how far the foot is tipped toes down, and where the knee points; `legs`: how much of it counts. */
    legs: number; feet: Record<Side, { ankle: V3; pitch: number; pole: V3 }>;
    /** Each on top of the one before, by its share; none: the arms hang as usual. */
    hands: Record<Side, [EmoteHand, number][]>;
}

const S = THREE.MathUtils.smoothstep, lerp = THREE.MathUtils.lerp;
/** The model's thigh and shin (m), and the knee's height when it's on the ground. */
const THIGH = 0.43, SHIN = 0.387, KNEE = 0.08;
/** Kneeling: the ankles stay where he stood, the knees land ahead of them. */
const HEEL_Y = 0.1, HEEL_Z = -0.03;

/** The hips of someone kneeling whose thighs lean back by `a` (0 upright … 1 sitting on the heels). */
function kneeling(a: number): V3 {
    const phi = lerp(0.2, 0.9, a);
    return [0, KNEE + THIGH * Math.cos(phi) + 0.04, HEEL_Z + SHIN - THIGH * Math.sin(phi)];
}

const DANGLE: EmoteHand = { from: 'shoulder', at: [0.05, -0.49, 0.07], fingers: [0, -1, 0.15], thumb: [-0.2, 0.1, 1], pole: [0.4, 0, -1], curl: 0.5 };
const BELLY: EmoteHand = { from: 'spine', at: [0.13, 0.05, 0.2], fingers: [-0.95, -0.15, 0.1], thumb: [0, 1, 0.1], pole: [1, -0.5, -0.4], curl: 0.45 };
/** Held out open in front of him, palms up, fingers loose: he looks down into them. */
const OPEN: EmoteHand = { from: 'shoulder', at: [0.07, -0.2, 0.31], fingers: [-0.2, 0.6, 0.75], thumb: [1, 0.15, 0.1], pole: [0.55, -1, -0.35], curl: 0.3 };

/** The pose `t` seconds into an emote. */
export function emotePose(id: EmoteId, t: number): EmotePose {
    const p: EmotePose = {
        hips: [0, 0.95, 0], down: 0, legs: 0,
        turns: { hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0] },
        feet: { L: { ankle: [0.12, 0.115, 0], pitch: 0, pole: [0.1, 0, 1] }, R: { ankle: [-0.12, 0.115, 0], pitch: 0, pole: [-0.1, 0, 1] } },
        hands: { L: [], R: [] },
    };
    const turn = (hips: number, spine: number, chest: number, neck: number, head: number) => { [hips, spine, chest, neck, head].forEach((v, i) => { p.turns[(['hips', 'spine', 'chest', 'neck', 'head'] as const)[i]][0] += v; }); };
    const twist = (axis: 1 | 2, v: number) => { for (const [b, share] of [['hips', 0.3], ['spine', 0.6], ['chest', 1], ['neck', 0.8], ['head', 0.6]] as const) p.turns[b][axis] += v * share; };
    const feet = (f: (sign: 1 | -1) => EmotePose['feet'][Side]) => { p.feet.L = f(1); p.feet.R = f(-1); };

    if (id === 'exhausted') {
        // Staggers a few steps holding his side; the knees give way; he hits the ground, folds, and sinks back on
        // his heels, fighting for breath. Then he lifts his open hands and looks
        // down at them, shaking; and at last, slowly, up at the sky, the hands falling open to it.
        const hit = COLLAPSE.knees, fall = THREE.MathUtils.clamp((t - COLLAPSE.walk) / (hit - COLLAPSE.walk), 0, 1), k = fall * fall;
        const walking = 1 - S(t, COLLAPSE.walk - 0.2, hit), sit = S(t, hit + 0.35, hit + 1.6), after = Math.max(0, t - hit);
        const jolt = after > 0 ? Math.exp(-after * 5) * Math.sin(after * 11) : 0;
        const pant = Math.sin(after * 4.4) * S(after, 0.5, 1.5), sky = S(t, ...COLLAPSE.sky);
        const kneel = kneeling(sit * (1 - 0.3 * sky));
        p.hips = [0.02 * Math.sin(after * 0.9) * sit, kneel[1] + 0.008 * pant - 0.02 * jolt, kneel[2]];
        p.down = p.legs = k;
        feet((sign) => ({
            ankle: [sign * 0.12, lerp(0.115, HEEL_Y, k) + 0.07 * Math.sin(Math.PI * k), HEEL_Z],
            pitch: 2.3 * k, pole: [sign * 0.12, -0.35 * k, 1],
        }));
        turn(0.08 + 0.05 * k, 0.24 + 0.1 * k, 0.4 + 0.22 * k, 0.55 + 0.2 * k, 0.72 + 0.2 * k);
        turn(0.1 * jolt, 0.25 * jolt, 0.4 * jolt, 0.5 * jolt, 0.65 * jolt);
        turn(0, 0.02 * pant, 0.055 * pant, 0.02 * pant, -0.05 * pant);
        turn(-0.09 * sky, -0.2 * sky, -0.4 * sky, -0.95 * sky, -1.57 * sky);
        twist(2, 0.17 * Math.sin(t * 3.3) * walking + 0.025 * Math.sin(after * 0.9) * sit);
        twist(1, 0.12 * Math.sin(t * 2.1 + 1) * walking);
        // The back comes up a little with the hands; the head stays bowed over them.
        const lift = S(after, 0.9, 2.3), liftR = S(after, 1.15, 2.6);
        turn(-0.04 * lift, -0.16 * lift, -0.34 * lift, -0.2 * lift, -0.1 * lift);
        const open = (lower: number, phase: number): EmoteHand => {
            const shake = 0.004 * Math.sin(after * 23 + phase) * (0.6 + 0.4 * Math.sin(after * 1.7 + phase));
            return {
                ...OPEN, at: [OPEN.at[0] + 0.13 * sky, OPEN.at[1] - lower * (1 - sky) - 0.03 * sky + 0.012 * pant + shake, OPEN.at[2] - 0.04 * sky],
                fingers: [lerp(-0.2, 0.3, sky), lerp(0.6, 0.2, sky), lerp(0.75, 0.9, sky)], curl: OPEN.curl + 0.08 * Math.sin(after * 0.8 + phase) - 0.12 * sky,
            };
        };
        p.hands.L = [[BELLY, 1], [DANGLE, S(t, COLLAPSE.walk - 0.1, hit)], [open(0, 0), lift]];
        p.hands.R = [[{ ...DANGLE, at: [0.05, -0.49, 0.07 + 0.07 * Math.sin(t * 3.3)] }, 1], [open(0.05, 2), liftR]];
    } else if (id === 'sit') {
        const k = S(t, 0, 0.95), look = Math.sin(t * 0.5) * S(t, 1.5, 3), breath = Math.sin(t * 1.6) * 0.015;
        p.hips = [0, 0.14, -0.3];
        p.down = p.legs = k;
        feet((sign) => ({ ankle: [sign * 0.14, 0.115 + 0.06 * Math.sin(Math.PI * k), 0.32 * k], pitch: 0, pole: [sign * 0.25, 1.2 * k, 1 - 0.8 * k] }));
        const lean = Math.sin(Math.PI * k) * 0.45; // leaning forward on the way down, for balance
        turn(-0.15 * k + lean * 0.4, 0.12 * k + lean, 0.3 * k + lean + breath, 0.18 * k + lean * 0.6, 0.1 * k + lean * 0.3);
        p.turns.neck[1] = 0.3 * look; p.turns.head[1] = 0.6 * look;
        const hand: EmoteHand = { from: 'knee', at: [-0.05, 0.045, 0.1], fingers: [-0.3, -0.45, 0.8], thumb: [-1, 0, 0.1], pole: [1, -0.3, -0.4], curl: 0.5 };
        p.hands.L = p.hands.R = [[hand, S(t, 0.35, 1.05)]];
    } else if (id === 'wave') {
        const up = S(t, 0, 0.4) * (1 - S(t, 2.3, 2.8)), s = Math.sin(t * 9) * up;
        turn(0, -0.02 * up, -0.05 * up, -0.03, -0.06);
        twist(2, 0.05 * up);
        p.hands.R = [[{ from: 'shoulder', at: [0.2 + 0.09 * s, 0.38, 0.14], fingers: [0.35 * s, 1, 0.05], thumb: [-1, 0.35 * s, 0.1], pole: [1, -0.7, -0.1], curl: 0.08 }, up]];
    } else if (id === 'salute') {
        const up = S(t, 0, 0.3) * (1 - S(t, 2, 2.4));
        turn(0, -0.03 * up, -0.07 * up, -0.03 * up, -0.02 * up);
        p.hands.R = [[{ from: 'head', at: [0.235, 0.06, 0.12], fingers: [-0.85, 0.42, 0.02], thumb: [0, -0.25, -1], pole: [1, -0.45, 0.1], curl: 0.05 }, up]];
        p.hands.L = [[{ ...DANGLE, curl: 0.3 }, up]];
    } else if (id === 'cheer') {
        const up = S(t, 0, 0.3) * (1 - S(t, 2.7, 3.2)), b = t * 11, hop = Math.max(0, Math.sin(b));
        p.hips = [0, 0.95 - 0.07 * (1 - hop), 0];
        p.down = up;
        turn(0, -0.05 * up, -0.12 * up, -0.12 * up, -0.25 * up);
        p.hands.L = p.hands.R = [[{ from: 'shoulder', at: [0.13, 0.36 + 0.1 * hop, 0.08], fingers: [0.05, 1, 0.05], thumb: [-1, 0, -0.2], pole: [1, -0.4, 0.1], curl: 1.25 }, up]];
    } else {
        // Dance: side to side on the beat, a foot tapping out, the fists going up and down in turn.
        const on = S(t, 0, 0.5), b = t * 5.8, s = Math.sin(b);
        p.hips = [0.075 * s, 0.915 + 0.025 * Math.cos(2 * b), 0];
        p.down = p.legs = on;
        feet((sign) => {
            const free = Math.max(0, -sign * s); // the weight is on the other one
            return { ankle: [sign * (0.14 + 0.07 * free), 0.115 + 0.06 * free, 0.05 * free], pitch: 0.35 * free, pole: [sign * 0.25, 0, 1] };
        });
        turn(0.04, 0.06, 0.08 + 0.04 * Math.cos(2 * b), 0.06, 0.08 * Math.cos(2 * b));
        twist(1, 0.24 * Math.sin(b + 0.6)); twist(2, -0.1 * s);
        const fist = (sign: number): [EmoteHand, number][] => {
            const up = 0.5 + 0.5 * Math.sin(b * 2 + (sign > 0 ? 0 : Math.PI));
            return [[{ from: 'shoulder', at: [0.06, -0.2 + 0.3 * up, 0.3], fingers: [-0.25, 0.9, 0.4], thumb: [-0.6, 0.1, -0.6], pole: [0.6, -1, -0.2], curl: 1.2 }, on]];
        };
        p.hands.L = fist(1); p.hands.R = fist(-1);
    }
    return p;
}

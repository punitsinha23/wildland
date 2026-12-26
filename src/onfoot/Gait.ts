/** How a person steps at a given speed: the numbers behind the soldier's legs. */
export interface Gait {
    /** Metres covered in one full cycle (a step with each foot). */
    cycle: number;
    /** Share of the cycle each foot is on the ground: over a half is walking, under it running. */
    stance: number;
    /** How high the foot comes up behind (m), how far apart the feet land, how much lower the hips ride. */
    lift: number;
    width: number;
    drop: number;
    /** The hips' rise and fall (m): highest over the foot when walking (+), lowest when running (−). */
    bob: number;
    /** 0 walking … 1 running. */
    run: number;
}

/** A foot at one moment of the cycle. */
export interface Foot {
    /** Ahead (+) or behind the hips (m), along the way it's going, and above the ground. */
    along: number;
    up: number;
    /** Heel up (+) or toes up (−), radians. */
    pitch: number;
    /** Standing on it. */
    down: boolean;
}

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const ease = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/**
 * Speed (m/s), metres per cycle, ground covered while a foot is down, and how high it comes up behind.
 * People break into a jog at about 2 m/s; from there on it's quicker, longer bounds, not longer legs:
 * the foot is down for much the same stretch of ground however fast you go.
 */
const PACES = [
    [0, 1.0, 0.6, 0.05], [1, 1.3, 0.78, 0.09], [1.9, 1.62, 0.84, 0.13], [3.6, 2.4, 0.76, 0.3], [6.4, 3.5, 0.86, 0.46], [9.5, 4.4, 0.95, 0.58],
] as const;

function pace(speed: number, column: 1 | 2 | 3): number {
    const i = clamp(PACES.findIndex((p) => p[0] > speed), 1, PACES.length - 1), at = speed >= PACES[PACES.length - 1][0] ? PACES.length - 1 : i;
    const a = PACES[at - 1], b = PACES[at];
    return a[column] + (b[column] - a[column]) * clamp((speed - a[0]) / (b[0] - a[0]), 0, 1);
}

/** `steps`: 1 for the usual length, less for shorter steps (backwards, sideways). */
export function gait(speed: number, steps = 1): Gait {
    const run = ease(2, 3.6, speed), cycle = pace(speed, 1);
    return {
        cycle: cycle * steps,
        stance: pace(speed, 2) / cycle,
        lift: pace(speed, 3) * (0.4 + 0.6 * steps),
        width: 0.1 - 0.04 * run,
        drop: clamp(0.014 * speed, 0, 0.055),
        bob: (1 - run) * 0.022 - run * 0.036,
        run,
    };
}

/** The foot `phase` (0…1) into its cycle, which starts as it touches down in front. */
export function footAt(g: Gait, phase: number): Foot {
    const reach = g.cycle * g.stance; // ground that passes under it while it's down
    const under = -0.15 * g.run; // running, it lands nearer under the body and pushes off further back
    const off = 0.6 + 0.35 * g.run, land = -0.3 * (1 - 0.7 * g.run);
    if (phase < g.stance) {
        const t = phase / g.stance;
        return { along: under + reach * (0.5 - t), up: 0, pitch: land * (1 - ease(0, 0.18, t)) + off * ease(0.5, 1, t), down: true };
    }
    // Swinging forward. It trails on behind a little as it leaves, and comes back a touch before it lands;
    // running, the heel folds up towards the seat first, and the knee brings it through.
    const t = (phase - g.stance) / (1 - g.stance), ground = -reach * (1 - g.stance) / g.stance;
    const leave = ground * (0.6 - 0.25 * g.run), arrive = ground * (0.3 - 0.1 * g.run);
    const t2 = t * t, t3 = t2 * t;
    const along = under + (2 * t3 - 3 * t2 + 1) * (-reach / 2) + (t3 - 2 * t2 + t) * leave + (3 * t2 - 2 * t3) * (reach / 2) + (t3 - t2) * arrive;
    const fold = Math.sin(Math.PI * t ** (0.8 - 0.1 * g.run)) ** 1.4;
    return { along, up: g.lift * fold, pitch: off * (1 - ease(0.2, 0.8, t)) + 0.75 * g.run * Math.sin(Math.PI * Math.min(1, t * 1.25)) ** 2 + land * ease(0.7, 1, t), down: false };
}

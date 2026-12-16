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

/** `steps`: 1 for the usual length, less for shorter steps (backwards, sideways). */
export function gait(speed: number, steps = 1): Gait {
    const run = ease(3.8, 5.8, speed);
    return {
        cycle: clamp(1.15 + 0.35 * speed, 1.15, 4.4) * steps,
        stance: clamp(0.66 - 0.062 * speed, 0.23, 0.64),
        lift: clamp(0.05 + 0.04 * speed, 0.05, 0.36),
        width: 0.1 - 0.045 * run,
        drop: clamp(0.012 * speed, 0, 0.08),
        bob: (1 - run) * 0.02 - run * 0.035,
        run,
    };
}

/** The foot `phase` (0…1) into its cycle, which starts as it touches down in front. */
export function footAt(g: Gait, phase: number): Foot {
    const reach = g.cycle * g.stance; // ground that passes under it while it's down
    const under = -0.13 * g.run; // running, it lands nearer under the body and pushes off further back
    const off = 0.55 + 0.35 * g.run, land = -0.28 * (1 - 0.6 * g.run);
    if (phase < g.stance) {
        const t = phase / g.stance;
        return { along: under + reach * (0.5 - t), up: 0, pitch: land * (1 - ease(0, 0.18, t)) + off * ease(0.55, 1, t), down: true };
    }
    // Swinging forward: leaves and lands at the speed of the ground, so there's no jerk.
    const t = (phase - g.stance) / (1 - g.stance), slide = -reach * (1 - g.stance) / g.stance;
    const t2 = t * t, t3 = t2 * t;
    const along = under + (2 * t3 - 3 * t2 + 1) * (-reach / 2) + (t3 - 2 * t2 + t) * slide + (3 * t2 - 2 * t3) * (reach / 2) + (t3 - t2) * slide;
    return { along, up: g.lift * Math.sin(Math.PI * t ** 0.8) ** 1.4, pitch: off * (1 - ease(0.2, 0.75, t)) + (0.45 * g.run) * Math.sin(Math.PI * t) ** 2 + land * ease(0.7, 1, t), down: false };
}

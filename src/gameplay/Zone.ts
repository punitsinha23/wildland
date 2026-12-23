import alea from 'alea';

/**
 * Battle zone: a big circle that shrinks in steps, so players are pushed together and a
 * battle always ends. Outside it you lose health every second, more in each later phase.
 *
 * Everything here follows from the match seed and the seconds since the battle started,
 * so every player works out the same circles with no messages; only the clock is shared
 * (the host sends it with the weather, see NetPlay).
 */
export const ZoneConfig = {
    /** The first circle's radius (m). Everyone starts inside it. */
    startRadius: 5000,
    /** Where players start: this share of the first radius out from its centre, spread round the circle. */
    spawnRing: 0.62,
    /**
     * One entry per shrink. `wait`: seconds the circle stands still (the next one is already
     * shown), then it closes to `radius` over `shrink` seconds. `damage`: health per second
     * (0..1) lost outside the circle while this phase lasts. The last one closes to nothing.
     * Slow at first (the edge moves ~6–7 m/s, a walk can almost keep up), about 28 minutes in all.
     */
    phases: [
        { wait: 150, shrink: 240, radius: 3400, damage: 0.005 },
        { wait: 120, shrink: 200, radius: 2200, damage: 0.008 },
        { wait: 100, shrink: 160, radius: 1350, damage: 0.012 },
        { wait: 90, shrink: 130, radius: 750, damage: 0.02 },
        { wait: 75, shrink: 100, radius: 380, damage: 0.03 },
        { wait: 60, shrink: 75, radius: 160, damage: 0.05 },
        { wait: 45, shrink: 55, radius: 50, damage: 0.08 },
        { wait: 35, shrink: 50, radius: 0, damage: 0.12 },
    ] as const,
    /** Damage per second after the last phase (nobody can be inside any more). */
    finalDamage: 0.25,
    /** A circle's centre is never put in water: tries before giving up and taking the last pick. */
    dryTries: 12,
};

export interface Circle { x: number; z: number; r: number }

export interface ZoneState {
    /** The circle now (it moves while it shrinks). */
    now: Circle;
    /** The circle it's closing to (the same as `now` once the last phase is done). */
    next: Circle;
    /** 0-based phase (phases.length once all are done). */
    phase: number;
    /** Closing right now (else waiting). */
    shrinking: boolean;
    /** Seconds until the circle starts closing (waiting) or stops (shrinking); 0 when it's all over. */
    secondsLeft: number;
    /** Health per second lost outside `now`. */
    damage: number;
}

type Phase = { wait: number; shrink: number; radius: number; damage: number };

export class Zone {
    /** circles[0] is the first; circles[i + 1] is where phase i closes to. */
    readonly circles: Circle[];
    private readonly phases: readonly Phase[];
    private readonly finalDamage: number;

    /**
     * `center` (WORLD): the first circle's middle. `isWater`: centres are kept out of lakes
     * (all players must pass the same function, so they all pick the same circles).
     */
    constructor(seed: string, center: { x: number; z: number }, isWater: (x: number, z: number) => boolean = () => false,
        cfg: { startRadius: number; phases: readonly Phase[]; finalDamage: number; dryTries: number } = ZoneConfig) {
        this.phases = cfg.phases;
        this.finalDamage = cfg.finalDamage;
        const rng = alea(`${seed}:zone`);
        this.circles = [{ x: center.x, z: center.z, r: cfg.startRadius }];
        for (const p of cfg.phases) {
            const cur = this.circles[this.circles.length - 1];
            // Anywhere the new circle fits wholly inside the old one (evenly over that disc).
            const room = Math.max(0, cur.r - p.radius);
            let x = cur.x, z = cur.z;
            for (let i = 0; i < cfg.dryTries; i++) {
                const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * room;
                x = cur.x + Math.cos(a) * d;
                z = cur.z + Math.sin(a) * d;
                if (!isWater(x, z)) break;
            }
            this.circles.push({ x, z, r: p.radius });
        }
    }

    /** Seconds from the start until the last circle has closed. */
    get duration(): number {
        return this.phases.reduce((t, p) => t + p.wait + p.shrink, 0);
    }

    /** The zone `t` seconds after the battle started. */
    at(t: number): ZoneState {
        let start = 0;
        t = Math.max(0, t);
        for (let i = 0; i < this.phases.length; i++) {
            const p = this.phases[i], from = this.circles[i], to = this.circles[i + 1];
            if (t < start + p.wait) {
                return { now: { ...from }, next: { ...to }, phase: i, shrinking: false, secondsLeft: start + p.wait - t, damage: p.damage };
            }
            if (t < start + p.wait + p.shrink) {
                const k = (t - start - p.wait) / p.shrink;
                return {
                    now: { x: from.x + (to.x - from.x) * k, z: from.z + (to.z - from.z) * k, r: from.r + (to.r - from.r) * k },
                    next: { ...to }, phase: i, shrinking: true, secondsLeft: start + p.wait + p.shrink - t, damage: p.damage,
                };
            }
            start += p.wait + p.shrink;
        }
        const last = this.circles[this.circles.length - 1];
        return { now: { ...last }, next: { ...last }, phase: this.phases.length, shrinking: false, secondsLeft: 0, damage: this.finalDamage };
    }

    /**
     * Where each seat starts (WORLD), with the heading (yaw, turned about +Y) that faces the
     * middle: evenly round a ring inside the first circle, the ring turned by the seed.
     */
    spawn(seed: string, seat: number, seats = 4, ring = ZoneConfig.spawnRing): { x: number; z: number; yaw: number } {
        const c = this.circles[0], turn = alea(`${seed}:spawns`)() * Math.PI * 2;
        const a = turn + (seat / Math.max(1, seats)) * Math.PI * 2, d = c.r * ring;
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        return { x, z, yaw: Math.atan2(c.x - x, c.z - z) };
    }
}

/** Metres outside the circle (negative: inside). */
export function outside(c: Circle, x: number, z: number): number {
    return Math.hypot(x - c.x, z - c.z) - c.r;
}

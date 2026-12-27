import type { CarState } from '@/net/Protocol';

/** How far behind the newest snapshot a friend's car is drawn at least (ms): smooth through jitter and a lost packet. */
export const INTERP_DELAY_MS = 80;
/** On a jittery connection it's drawn further behind, up to this (ms). */
export const MAX_INTERP_DELAY_MS = 400;
/** How fast the drawing delay may change: 0.1 = playback runs at 90–110 % speed while it adjusts. */
const DELAY_SLEW = 0.1;
/** Past the newest snapshot, keep going on its velocity this long (ms), then stop and wait. */
export const MAX_EXTRAPOLATE_MS = 250;

/** Their clock going back by more than this (ms) means it started over: they reloaded the page. */
const CLOCK_RESTART_MS = 1000;
/** Every update later than the quickest one by this much (ms), for this long (ms): their clock stood still (the computer slept). */
const CLOCK_SLIP_MS = 2000;
const CLOCK_SLIP_FOR_MS = 1000;
/** Drawing this far off from where it should be (ms) is put right at once, not eased. */
const LAG_SNAP_MS = 1000;

/** Further than this between two snapshots (m) and they came back somewhere else: jump, don't fly across. */
const JUMP = 60;

interface Snap { t: number; s: CarState }

/**
 * A friend's car states over time, and where to draw it now. Their clock and ours differ, so the
 * offset between them is learned from arrival times: the quickest packet seen sets it, and it
 * creeps up slowly if the network gets slower. No clock sync needed.
 */
export class SnapshotBuffer {
    private snaps: Snap[] = [];
    /** Our clock minus theirs (ms), plus the one-way delay of the quickest packet; null until the first. */
    private offset: number | null = null;
    /** Their clock time last drawn, so the car never goes backwards when timing wobbles. */
    private lastT = -Infinity;
    /**
     * How late packets usually arrive compared with the quickest one (ms), smoothed: rises fast
     * when the network gets bumpy, settles back slowly.
     */
    private jitter = 0;
    /**
     * How far our clock is ahead of the moment drawn (ms): `offset + targetDelay`, eased toward it
     * so the car never jumps forward or stops when either changes.
     */
    private lag: number | null = null;
    private lastNow: number | null = null;
    /** Since when (our clock) every update has been far too late; null: they aren't. */
    private slipping: number | null = null;

    /** How far behind to draw for the jitter seen: enough that the next packet is nearly always already here. */
    get targetDelay(): number {
        return Math.min(MAX_INTERP_DELAY_MS, Math.max(INTERP_DELAY_MS, 60 + this.jitter * 2));
    }

    get latest(): CarState | null { return this.snaps.length ? this.snaps[this.snaps.length - 1].s : null; }
    get empty(): boolean { return this.snaps.length === 0; }

    /** Forget where it was: it's another car from here on. */
    clear(): void { this.snaps.length = 0; }

    /** Their clock isn't the one we knew: learn it again from here. */
    private restart(): void {
        this.clear();
        this.offset = this.lag = this.slipping = null;
        this.lastT = -Infinity;
        this.jitter = 0;
    }

    /** A snapshot sent at `ts` (their clock) arrived at `now` (ours). Old or repeated ones are ignored. */
    push(ts: number, s: CarState, now: number): void {
        const sample = now - ts, newest = this.snaps[this.snaps.length - 1];
        // Without this every update after a reload looked old, and they stayed frozen where they were.
        if (newest && ts < newest.t - CLOCK_RESTART_MS) this.restart();
        if (this.offset === null || sample - this.offset < CLOCK_SLIP_MS) this.slipping = null;
        else if (this.slipping === null) this.slipping = now;
        else if (now - this.slipping > CLOCK_SLIP_FOR_MS) this.restart();
        if (this.offset === null || sample < this.offset) this.offset = sample;
        else this.offset += (sample - this.offset) * 0.01;
        const late = sample - this.offset;
        this.jitter += (late - this.jitter) * (late > this.jitter ? 0.2 : 0.02);
        const last = this.snaps[this.snaps.length - 1];
        if (last && ts <= last.t) return;
        this.snaps.push({ t: ts, s });
        if (this.snaps.length > 40) this.snaps.shift();
    }

    /**
     * The freshest guess at where the car is right now (not where it's drawn, which is a moment
     * behind for smoothness): the newest snapshot carried on along its velocity for as long as it's
     * been on its way (at most MAX_EXTRAPOLATE_MS). For what has to be quick, like zombies hitting it.
     */
    newest(now: number, out: CarState): boolean {
        const last = this.snaps[this.snaps.length - 1];
        if (!last || this.offset === null) return false;
        carryOn(last.s, Math.max(0, now - this.offset - last.t), out);
        return true;
    }

    /** Where the car is at `now` (our clock), into `out`; false if there's nothing yet. */
    sample(now: number, out: CarState): boolean {
        if (!this.snaps.length || this.offset === null) return false;
        const step = Math.max(0, now - (this.lastNow ?? now)) * DELAY_SLEW;
        this.lastNow = now;
        const goal = this.offset + this.targetDelay;
        this.lag = this.lag === null || Math.abs(goal - this.lag) > LAG_SNAP_MS ? goal : this.lag + Math.max(-step, Math.min(step, goal - this.lag));
        const t = Math.max(this.lastT, now - this.lag);
        this.lastT = t;
        const snaps = this.snaps;
        // Drop snapshots we're fully past (keep one before t to interpolate from).
        while (snaps.length > 2 && snaps[1].t <= t) snaps.shift();
        const a = snaps[0];
        if (t <= a.t) { Object.assign(out, a.s); out.foot = a.s.foot ?? null; return true; }
        const b = snaps[1];
        if (b && t <= b.t) {
            lerpCar(a.s, b.s, (t - a.t) / (b.t - a.t), out);
            return true;
        }
        // Past the newest: carry on along its velocity for a moment (a late packet).
        const last = snaps[snaps.length - 1];
        carryOn(last.s, t - last.t, out);
        return true;
    }
}

/**
 * `s`, `ms` after it was sent, into `out`: carried on along its velocity for up to MAX_EXTRAPOLATE_MS.
 * After that nobody knows, so it stands still: keeping the velocity made a friend run on the spot.
 */
function carryOn(s: CarState, ms: number, out: CarState): void {
    const ahead = Math.min(ms, MAX_EXTRAPOLATE_MS) / 1000, lost = ms > MAX_EXTRAPOLATE_MS, f = s.foot;
    Object.assign(out, s);
    out.x += s.vx * ahead;
    out.y += s.vy * ahead;
    out.z += s.vz * ahead;
    out.foot = f ? { ...f, x: f.x + f.vx * ahead, z: f.z + f.vz * ahead } : null;
    if (!lost) return;
    out.vx = out.vy = out.vz = out.speed = 0;
    if (out.foot) out.foot.vx = out.foot.vz = 0;
}

/** a → b by k (0..1); rotation by normalised quaternion lerp (short way round). */
export function lerpCar(a: CarState, b: CarState, k: number, out: CarState): void {
    const there = k < 1 ? 0 : 1;
    const l = (p: number, q: number) => p + (q - p) * k;
    if (Math.hypot(b.x - a.x, b.z - a.z) > JUMP) a = b = there ? b : a;
    if (a.foot && b.foot && Math.hypot(b.foot.x - a.foot.x, b.foot.z - a.foot.z) > JUMP) {
        const foot = there ? b.foot : a.foot;
        a = { ...a, foot }; b = { ...b, foot };
    }
    out.x = l(a.x, b.x); out.y = l(a.y, b.y); out.z = l(a.z, b.z);
    out.vx = l(a.vx, b.vx); out.vy = l(a.vy, b.vy); out.vz = l(a.vz, b.vz);
    out.steer = l(a.steer, b.steer); out.speed = l(a.speed, b.speed); out.health = b.health;
    const dot = a.qx * b.qx + a.qy * b.qy + a.qz * b.qz + a.qw * b.qw;
    const sgn = dot < 0 ? -1 : 1;
    let qx = l(a.qx, sgn * b.qx), qy = l(a.qy, sgn * b.qy), qz = l(a.qz, sgn * b.qz), qw = l(a.qw, sgn * b.qw);
    const n = Math.hypot(qx, qy, qz, qw) || 1;
    qx /= n; qy /= n; qz /= n; qw /= n;
    const f = a.foot, g = b.foot;
    out.foot = f && g ? {
        ...g, x: l(f.x, g.x), y: l(f.y, g.y), z: l(f.z, g.z), vx: l(f.vx, g.vx), vz: l(f.vz, g.vz), pitch: l(f.pitch, g.pitch),
        yaw: f.yaw + Math.atan2(Math.sin(g.yaw - f.yaw), Math.cos(g.yaw - f.yaw)) * k,
    } : g ?? null;
    out.qx = qx; out.qy = qy; out.qz = qz; out.qw = qw;
}

export function emptyCar(): CarState {
    return { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, steer: 0, speed: 0, health: 1, foot: null };
}

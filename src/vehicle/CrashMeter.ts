import type { VehicleConfigType } from '@/config/VehicleConfig';

/** Speed (m/s) a hit may take off before it counts: scrapes, kerbs, the belly touching the ground. */
const SOFT_DV = 2;
/** Speed taken off beyond SOFT_DV within 0.2 s that counts as a hit and starts measuring a crash. */
const HIT_TRIGGER = 2.5;
/** A crash is over once it hasn't got worse for this long (s); you hear it by then, or this long after it began. */
const HIT_SETTLED = 0.05;
const HIT_HEARD = 0.08;
/** Seconds a crash is followed in all. */
const HIT_WINDOW = 0.5;
/** Physics steps looked back over (0.2 s). */
const HISTORY = 12;

export interface CrashNews {
    /** A hit began, this hard (m/s). */
    began?: { recent: number; landing: number };
    /** The blow is over (once per crash): that's when you hear the crunch. */
    crunch?: number;
    /** Time to charge for it: the speed it took off (m/s) and how fast the car came down. May come twice, growing. */
    charge?: { crash: number; landing: number };
}

/**
 * Landings and crashes. A crash plays out over several physics steps (the truck squashes into a tree,
 * bounces, stops), so each step's jolt is small even in a big crash: they're added up over 0.2 s to
 * notice a hit, then for half a second to measure all of it.
 *
 * Only what the car *touched* counts: the change of velocity inside the physics step, where contacts
 * are solved. The tyres, engine and brakes push before it. (Comparing the car's velocity with what it
 * was a moment ago isn't enough: a hard drift swings it round as much as a crash does.)
 */
export class CrashMeter {
    private history = new Float64Array(HISTORY * 2);
    private index = 0;
    private airTime = 0;
    private fallSpeed = 0;
    private open = false;
    private told = false;
    private timer = 0;
    private cooldown = 0;
    private still = 0;
    private crash = 0;
    private landing = 0;
    /** Speed taken off since just before the hit. */
    private x = 0;
    private z = 0;

    /** Nothing has hit us (a teleport, another car). */
    reset(): void {
        this.history.fill(0);
        this.airTime = this.fallSpeed = this.cooldown = 0;
        this.open = false;
    }

    /** After every physics step: the sideways speed it took off (after − before), how fast the car moves up, and whether a wheel is down. */
    step(dvx: number, dvz: number, vy: number, grounded: boolean, dt: number, d: VehicleConfigType['durability']): CrashNews | null {
        let landing = 0;
        if (!grounded) {
            this.airTime += dt;
            this.fallSpeed = Math.max(0, -vy);
        } else {
            if (this.airTime > 0.25) landing = this.fallSpeed;
            this.airTime = 0;
        }
        const h = this.history;
        h[this.index * 2] = dvx;
        h[this.index * 2 + 1] = dvz;
        this.index = (this.index + 1) % HISTORY;
        let sx = 0, sz = 0;
        for (let i = 0; i < HISTORY; i++) { sx += h[i * 2]; sz += h[i * 2 + 1]; }
        const recent = Math.max(0, Math.hypot(sx, sz) - SOFT_DV);

        const news: CrashNews = {};
        this.cooldown -= dt;
        if (this.open) { this.x += dvx; this.z += dvz; }
        else if (this.cooldown <= 0 && (recent > HIT_TRIGGER || landing > d.safeLandingSpeed * 0.5)) {
            this.open = true;
            this.told = false;
            this.timer = HIT_WINDOW;
            this.crash = this.landing = this.still = 0;
            this.x = sx;
            this.z = sz;
            news.began = { recent, landing };
        }
        if (!this.open) return null;

        const crash = Math.hypot(this.x, this.z) - SOFT_DV;
        this.still = crash > this.crash + 0.3 || landing > this.landing ? 0 : this.still + dt;
        this.crash = Math.max(this.crash, crash);
        this.landing = Math.max(this.landing, landing);
        this.timer -= dt;
        // The blow is over as soon as it stops growing. The rest of the half second only adds what a
        // second knock (bounced into a wall, say) still does.
        const last = this.timer <= 0;
        if (!last && (this.told || (this.still < HIT_SETTLED && this.timer > HIT_WINDOW - HIT_HEARD))) return news;
        if (!this.told) { this.told = true; news.crunch = this.crash; }
        if (last) {
            this.open = false;
            this.cooldown = 0.25; // the 0.2 s history still remembers this crash; don't count it twice
        }
        news.charge = { crash: this.crash, landing: this.landing };
        return news;
    }
}

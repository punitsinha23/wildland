import { OnFootConfig } from '@/config/OnFootConfig';

const C = OnFootConfig.nearDeath;

/**
 * The moment you nearly die, everything slows down: a few seconds to see who's on you and get away.
 * Runs on real time (the game's own is what it slows). It comes once, then not again for a while.
 */
export class NearDeath {
    /** How much of it there is right now, 0…1 (it snaps in and eases out). */
    level = 0;
    private left = 0;
    private rest = 0;

    get active(): boolean { return this.left > 0; }
    /** How fast game time runs: 1 = normal. */
    get scale(): number { return 1 + (C.scale - 1) * this.level; }
    /** The player keeps more of their speed than everyone else. */
    get quick(): number { return 1 + (C.quick - 1) * this.level; }
    /** Share of the harm that gets through. */
    get harm(): number { return 1 + (C.harm - 1) * this.level; }

    /** Just hurt, with `health` (0…1) left. True if this is the moment. */
    hurt(health: number): boolean {
        if (health <= 0 || health > C.below || this.rest > 0) return false;
        this.left = C.seconds;
        this.rest = C.every;
        return true;
    }

    /** Every frame while playing, in real seconds. */
    update(dt: number, health: number): void {
        this.rest = Math.max(0, this.rest - dt);
        this.left = health <= 0 ? 0 : Math.max(0, this.left - dt);
        this.level = this.left > 0 ? Math.min(1, this.level + dt / C.easeIn) : Math.max(0, this.level - dt / C.easeOut);
    }

    reset(): void { this.level = this.left = this.rest = 0; }
}

import { FootGuns, OnFootConfig, type FootGun, type FootGunId } from '@/config/OnFootConfig';

/** What the trigger did this frame. */
export type GunEvent = 'fire' | 'reload' | 'empty' | null;

/**
 * The two guns carried on foot: magazines, rate of fire and reloading (no graphics, no targets).
 * `reserve` is all the M4 rounds carried, the ones in its magazine included; the caller takes one
 * off for every M4 shot. The pistol only ever needs reloading. Both can be put away to run faster.
 */
export class Firearms {
    private active: FootGunId = 'm4';
    private mags: Record<FootGunId, number> = { m4: FootGuns.m4.magazine, pistol: FootGuns.pistol.magazine };
    private cooldown = 0;
    private reloadLeft = 0;
    private away = false;
    /** Extra spread from shots fired in a row (radians); settles back to none. */
    private bloom = 0;
    private sinceShot = 1;

    /** Both guns put away: empty hands. */
    get holstered(): boolean { return this.away; }
    get gun(): FootGun { return FootGuns[this.active]; }
    get reloading(): boolean { return this.reloadLeft > 0; }
    /** How far a reload has got (0 … 1), or null. */
    get reloadProgress(): number | null { return this.reloading ? 1 - this.reloadLeft / this.gun.reloadSeconds : null; }

    /**
     * Half-angle (radians) of the cone the next bullet goes in. `motion`: 0 standing, 1 walking,
     * more running; in the air counts as running hard. `aim`: 0 from the hip … 1 through the scope.
     */
    spread(motion: number, aim = 0): number {
        const s = this.gun.recoil.spread;
        return (s.base + this.bloom + s.moving * Math.min(2, Math.max(0, motion))) * (1 - (1 - OnFootConfig.scope.spread) * aim);
    }

    /** Full magazines; the M4 in hand if there's anything to put in it. */
    reset(reserve: number): void {
        this.mags = { m4: Math.min(FootGuns.m4.magazine, reserve), pistol: FootGuns.pistol.magazine };
        this.active = reserve > 0 ? 'm4' : 'pistol';
        this.cooldown = this.reloadLeft = this.bloom = 0;
        this.away = false;
    }

    /** Put the gun away. */
    holster(): void {
        this.away = true;
        this.reloadLeft = 0;
    }

    /** Take the gun out again (the pistol if the M4 has nothing to fire). */
    draw(reserve: number): void {
        this.away = false;
        if (reserve <= 0) this.active = 'pistol';
        this.reloadLeft = 0;
        this.cooldown = 0.45;
    }

    /** Rounds in a gun's magazine (never more than are carried). */
    loaded(id: FootGunId, reserve: number): number {
        return id === 'm4' ? Math.min(this.mags.m4, reserve) : this.mags.pistol;
    }

    /** Swap guns. False when the other one is an M4 without a single round. */
    switchGun(reserve: number): boolean {
        const next: FootGunId = this.active === 'm4' ? 'pistol' : 'm4';
        if (next === 'm4' && reserve <= 0) return false;
        this.active = next;
        this.reloadLeft = 0; // a reload broken off has to be started again
        this.bloom = 0;
        this.cooldown = 0.45; // taking it out
        return true;
    }

    /** Start reloading, if there's room in the magazine and something to fill it with. */
    reload(reserve: number): boolean {
        const g = this.gun, have = this.loaded(g.id, reserve);
        if (this.away || this.reloading || have >= g.magazine || (!g.unlimited && reserve <= have)) return false;
        this.reloadLeft = g.reloadSeconds;
        return true;
    }

    /** Per frame. An empty magazine reloads by itself. */
    update(dt: number, trigger: boolean, reserve: number): GunEvent {
        if (this.away) return null;
        const g = this.gun;
        this.cooldown -= dt;
        // The spread only settles once you pause, not between the shots of a burst.
        this.sinceShot += dt;
        if (this.sinceShot > 1 / g.fireRate + 0.06) this.bloom *= Math.exp(-g.recoil.spread.settle * dt);
        if (this.reloadLeft > 0) {
            this.reloadLeft -= dt;
            if (this.reloadLeft > 0) return null;
            this.reloadLeft = 0;
            this.mags[g.id] = g.unlimited ? g.magazine : Math.min(g.magazine, reserve);
        }
        if (this.loaded(g.id, reserve) <= 0) {
            if (this.reload(reserve)) return 'reload';
            return 'empty';
        }
        if (!trigger || this.cooldown > 0) return null;
        this.cooldown = 1 / g.fireRate;
        this.mags[g.id] = this.loaded(g.id, reserve) - 1;
        this.bloom = Math.min(g.recoil.spread.max, this.bloom + g.recoil.spread.perShot);
        this.sinceShot = 0;
        return 'fire';
    }
}

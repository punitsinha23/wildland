import { FOOT_GUN_IDS, FootGuns, OnFootConfig, type FootGun, type FootGunId, type FoundGunId } from '@/config/OnFootConfig';

/** Rounds carried for a gun (of the ammo kind it fires). */
export type Reserve = (id: FootGunId) => number;

/** What the trigger did this frame. */
export type GunEvent = 'fire' | 'reload' | 'empty' | null;

/**
 * The guns carried on foot (the M4, the pistol and any found): magazines, rate of fire and reloading
 * (no graphics, no targets). `reserve` says how many rounds are carried for a gun (of its own ammo kind,
 * what's in the magazines included); the caller takes `rounds` off for each shot. The pistol only ever
 * needs reloading. They can be put away to run faster.
 */
export class Firearms {
    private active: FootGunId = 'm4';
    private mags = fullMags();
    private found = new Set<FoundGunId>();
    /** Test mode: a gun in hand that isn't carried (not in the bag, not saved). */
    private trying: FootGunId | null = null;
    private cooldown = 0;
    private reloadLeft = 0;
    private away = false;
    /** Extra spread from shots fired in a row (radians); settles back to none. */
    private bloom = 0;
    private sinceShot = 1;

    /** Both guns put away: empty hands. */
    get holstered(): boolean { return this.away; }
    get gun(): FootGun { return FootGuns[this.active]; }
    /** The guns found so far, for a saved game. */
    get foundGuns(): FoundGunId[] { return [...this.found]; }
    has(id: FootGunId): boolean { return id === 'm4' || id === 'pistol' || this.found.has(id) || this.trying === id; }
    get reloading(): boolean { return this.reloadLeft > 0; }
    /** How far a reload has got (0 … 1), or null. */
    get reloadProgress(): number | null { return this.reloading ? 1 - this.reloadLeft / this.gun.reloadSeconds : null; }

    /**
     * Half-angle (radians) of the cone the next bullet goes in. `motion`: 0 standing, 1 walking,
     * more running; in the air counts as running hard. `aim`: 0 from the hip … 1 through the scope.
     */
    spread(motion: number, aim = 0): number {
        const s = this.gun.recoil.spread;
        return (s.base + this.bloom + s.moving * Math.min(2, Math.max(0, motion))) * (1 - (1 - this.gun.optic.spread) * aim);
    }

    /** Full magazines; the M4 in hand if there's anything to put in it. `found`: the guns found before (a saved game). */
    reset(reserve: Reserve, found: readonly FoundGunId[] = []): void {
        this.mags = fullMags();
        this.found = new Set(found);
        this.trying = null;
        this.active = reserve('m4') > 0 ? 'm4' : 'pistol';
        this.cooldown = this.reloadLeft = this.bloom = 0;
        this.away = false;
    }

    /** Found a gun: it's in your hands, loaded. False if you had it already. */
    take(id: FoundGunId): boolean {
        if (this.found.has(id)) return false;
        this.found.add(id);
        if (this.trying === id) this.trying = null;
        this.mags[id] = FootGuns[id].magazine;
        this.takeOut(id);
        this.away = false;
        return true;
    }

    /** Test mode: this one in your hands, loaded, found or not. */
    tryOut(id: FootGunId): void {
        this.trying = this.has(id) && this.trying !== id ? null : id;
        this.mags[id] = FootGuns[id].magazine;
        this.takeOut(id);
        this.away = false;
    }

    /** Put the gun away. */
    holster(): void {
        this.away = true;
        this.reloadLeft = 0;
    }

    /** Take the gun out again (the pistol if it has nothing to fire). */
    draw(reserve: Reserve): void {
        this.away = false;
        if (!this.fires(this.active, reserve)) this.active = 'pistol';
        this.reloadLeft = 0;
        this.cooldown = 0.45;
    }

    /** Shots there's ammo for in all. */
    shots(id: FootGunId, reserve: Reserve): number { return FootGuns[id].unlimited ? Infinity : Math.floor(reserve(id) / Math.max(1, FootGuns[id].rounds)); }
    private fires(id: FootGunId, reserve: Reserve): boolean { return this.shots(id, reserve) > 0; }

    /** Shots in a gun's magazine (never more than there's ammo for). */
    loaded(id: FootGunId, reserve: Reserve): number { return FootGuns[id].melee ? Infinity : Math.min(this.mags[id], this.shots(id, reserve)); }

    /** Left behind (dropped from the bag). The M4 and the pistol stay. Something else goes in your hands if it was that one. */
    drop(id: FoundGunId, reserve: Reserve, order?: readonly FootGunId[]): boolean {
        if (!this.found.delete(id)) return false;
        if (this.active === id) this.takeOut(this.next(reserve, order) ?? 'pistol');
        return true;
    }

    /** Take this one out (picked in the bag). False if you don't carry it or there's nothing to fire. */
    hold(id: FootGunId, reserve: Reserve): boolean {
        if (!this.has(id) || !this.fires(id, reserve)) return false;
        if (this.active !== id || this.away) this.takeOut(id);
        this.away = false;
        return true;
    }

    /** The next gun you carry with something to fire, or null. `order`: the bag's (else the usual one). */
    next(reserve: Reserve, order: readonly FootGunId[] = FOOT_GUN_IDS): FootGunId | null {
        const all = order.includes(this.active) ? order : [this.active, ...order], from = all.indexOf(this.active);
        for (let i = 1; i < all.length; i++) {
            const id = all[(from + i) % all.length];
            if (this.has(id) && this.fires(id, reserve)) return id;
        }
        return null;
    }

    /** On to the next gun. False when none of the others has anything to fire. */
    switchGun(reserve: Reserve, order?: readonly FootGunId[]): boolean {
        const next = this.next(reserve, order);
        if (!next) return false;
        this.takeOut(next);
        return true;
    }

    private takeOut(id: FootGunId): void {
        this.active = id;
        this.reloadLeft = 0; // a reload broken off has to be started again
        this.bloom = 0;
        this.cooldown = 0.45; // taking it out
    }

    /** Start reloading, if there's room in the magazine and something to fill it with. */
    reload(reserve: Reserve): boolean {
        const g = this.gun, have = this.loaded(g.id, reserve);
        if (this.away || this.reloading || have >= g.magazine || this.shots(g.id, reserve) <= have) return false;
        this.reloadLeft = g.reloadSeconds * OnFootConfig.reloadTime;
        return true;
    }

    /** Per frame. An empty magazine reloads by itself. */
    update(dt: number, trigger: boolean, reserve: Reserve): GunEvent {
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
            this.mags[g.id] = Math.min(g.magazine, this.shots(g.id, reserve));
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

function fullMags(): Record<FootGunId, number> {
    return Object.fromEntries(FOOT_GUN_IDS.map((id) => [id, FootGuns[id].magazine])) as Record<FootGunId, number>;
}

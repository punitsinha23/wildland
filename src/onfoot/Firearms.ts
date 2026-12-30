import { FIRST_MELEE, FOOT_GUN_IDS, FootGuns, isMelee, MELEE_IDS, OnFootConfig, type FootGun, type FootGunId, type FoundGunId, type LooseGunId } from '@/config/OnFootConfig';

/** Rounds carried for a gun (of the ammo kind it fires). */
export type Reserve = (id: FootGunId) => number;

/** What the trigger did this frame. */
export type GunEvent = 'fire' | 'reload' | 'empty' | null;

/**
 * The guns carried on foot (the M4, the pistol and any found): magazines, rate of fire and reloading
 * (no graphics, no targets). `reserve` says how many rounds are carried for a gun (of its own ammo kind,
 * what's in the magazines included); the caller takes `rounds` off for each shot. The pistol only ever
 * needs reloading. They can be put away to run faster.
 *
 * Melee weapons have a slot of their own: `switchGun` goes through the guns only, `switchMelee` takes
 * out the last one used, then the others, then goes back to the gun.
 */
export class Firearms {
    private active: FootGunId = 'm4';
    private mags = fullMags();
    private found = new Set<FoundGunId>();
    /** The M4 is still with you (it can be left for another gun). */
    private m4 = true;
    /** How worn each melee weapon is: 0 new … 1 broken. */
    private wear = new Map<FoundGunId, number>();
    /** What was last out of each kind, and the melee weapon this round of `switchMelee` began with. */
    private lastGun: FootGunId = 'm4';
    private lastMelee: FootGunId | null = null;
    private firstOut: FootGunId | null = null;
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
    /** The melee weapons carried. */
    get melee(): FoundGunId[] { return MELEE_IDS.filter((id) => this.has(id)); }
    /** The one `switchMelee` would take out from a gun, if any. */
    get readyMelee(): FootGunId | null { return this.lastMelee !== null && this.has(this.lastMelee) ? this.lastMelee : this.melee[0] ?? null; }
    /** The guns carried (no melee weapons): the most is OnFootConfig.carry.guns. */
    get guns(): FootGunId[] { return FOOT_GUN_IDS.filter((id) => !FootGuns[id].melee && (id === 'pistol' || (id === 'm4' ? this.m4 : this.found.has(id as FoundGunId)))); }
    /** How worn the melee weapons are, for a saved game (new ones left out). */
    get worn(): Partial<Record<FoundGunId, number>> { return Object.fromEntries([...this.wear].map(([id, w]) => [id, Math.round(w * 1000) / 1000])); }

    /** How much of a weapon is left: 1 new … 0 broken. Guns don't wear. */
    condition(id: FootGunId): number { return 1 - (this.wear.get(id as FoundGunId) ?? 0); }
    /** What's left of its damage: worn weapons are weaker. */
    power(id: FootGunId): number { return 1 - OnFootConfig.wear.weaker * (1 - this.condition(id)); }
    private setCondition(id: FoundGunId, condition: number): void {
        if (isMelee(id) && condition < 1) this.wear.set(id, 1 - Math.max(0.01, condition)); else this.wear.delete(id);
    }
    /** A better one of a melee weapon you have. */
    renew(id: FoundGunId, condition: number): void { this.setCondition(id, condition); }

    /** It hit something. What's left of it (0: it's broken, and the caller drops it), or null for what doesn't wear. */
    wearDown(id: FootGunId): number | null {
        const swing = FootGuns[id].swing;
        if (!swing || !isMelee(id) || !this.found.has(id)) return null;
        const wear = (this.wear.get(id) ?? 0) + 1 / swing.lasts, left = 1 - wear < 1e-6 ? 0 : 1 - wear;
        this.wear.set(id, 1 - left);
        return left;
    }

    has(id: FootGunId): boolean { return (id === 'm4' && this.m4) || id === 'pistol' || this.found.has(id as FoundGunId) || this.trying === id; }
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

    /** Full magazines; the M4 in hand if there's anything to put in it. `found`: the guns found before (a saved game), how worn they were, and whether the M4 was left behind. */
    reset(reserve: Reserve, found: readonly FoundGunId[] = [], worn: Partial<Record<FoundGunId, number>> = {}, noM4 = false): void {
        this.mags = fullMags();
        this.found = new Set(found);
        this.wear.clear();
        for (const id of found) this.setCondition(id, 1 - (worn[id] ?? 0));
        this.m4 = !noM4;
        this.trying = null;
        this.active = this.lastGun = this.m4 && reserve('m4') > 0 ? 'm4' : 'pistol';
        this.lastMelee = this.firstOut = null;
        this.cooldown = this.reloadLeft = this.bloom = 0;
        this.away = false;
    }

    /** Found a gun: it's in your hands, loaded. False if you had it already. */
    take(id: LooseGunId, condition = 1): boolean {
        if (id === 'm4' ? this.m4 : this.found.has(id)) return false;
        if (id === 'm4') this.m4 = true;
        else { this.found.add(id); this.setCondition(id, condition); }
        if (this.trying === id) this.trying = null;
        this.mags[id] = FootGuns[id].magazine;
        this.takeOut(id);
        this.away = false;
        return true;
    }

    /** Found a melee weapon: it goes in its slot, and is the next one out, but what's in your hands stays there. False if you had it already. */
    keep(id: FoundGunId, condition = 1): boolean {
        if (this.found.has(id)) return false;
        this.found.add(id);
        this.setCondition(id, condition);
        this.lastMelee = id;
        return true;
    }

    /** Nobody goes without: a knife if there's no melee weapon at all. */
    armMelee(): void { if (!this.melee.length) this.found.add(FIRST_MELEE); }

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
        if (!this.has(this.active) || !this.fires(this.active, reserve)) this.active = 'pistol';
        this.reloadLeft = 0;
        this.cooldown = 0.45;
    }

    /** Shots there's ammo for in all. */
    shots(id: FootGunId, reserve: Reserve): number { return FootGuns[id].unlimited ? Infinity : Math.floor(reserve(id) / Math.max(1, FootGuns[id].rounds)); }
    private fires(id: FootGunId, reserve: Reserve): boolean { return this.shots(id, reserve) > 0; }

    /** Shots in a gun's magazine (never more than there's ammo for). */
    loaded(id: FootGunId, reserve: Reserve): number { return FootGuns[id].melee ? Infinity : Math.min(this.mags[id], this.shots(id, reserve)); }

    /** Left behind (dropped from the bag). The pistol stays. Something else goes in your hands if it was that one. */
    drop(id: LooseGunId, reserve: Reserve, order?: readonly FootGunId[]): boolean {
        if (id === 'm4' ? !this.m4 : !this.found.delete(id)) return false;
        if (id === 'm4') this.m4 = false; else this.wear.delete(id);
        if (this.firstOut === id) this.firstOut = null;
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

    /** The next gun you carry with something to fire (from a melee weapon: the last one), or null. `order`: the bag's (else the usual one). */
    next(reserve: Reserve, order: readonly FootGunId[] = FOOT_GUN_IDS): FootGunId | null {
        order = order.filter((id) => !FootGuns[id].melee);
        if (this.gun.melee && this.has(this.lastGun) && this.fires(this.lastGun, reserve)) return this.lastGun;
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

    /** The melee key: from a gun (or empty hands) the last one used; then the others one by one; then back to the gun. False without any. */
    switchMelee(reserve: Reserve): boolean {
        const all: FootGunId[] = this.melee, out = this.gun.melee && !this.away;
        if (!all.length) return false;
        let to = this.readyMelee!;
        if (out) {
            const next = all[(all.indexOf(this.active) + 1) % all.length];
            to = next === (this.firstOut ?? this.active) ? this.next(reserve) ?? 'pistol' : next;
        }
        const first = out ? this.firstOut ?? this.active : to;
        this.takeOut(to);
        this.firstOut = FootGuns[to].melee ? first : null;
        this.away = false;
        return true;
    }

    private takeOut(id: FootGunId): void {
        this.active = id;
        if (FootGuns[id].melee) this.lastMelee = this.firstOut = id; else this.lastGun = id;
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

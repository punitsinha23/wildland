import { FOOT_GUN_IDS, type FootGunId } from '@/config/OnFootConfig';

/** How many boxes the bag has. */
export const BAG_SIZE = 12;

/** What a box holds: one gun, one fuel can, one first-aid kit, or all the grenades. */
export type BagItem = `gun:${FootGunId}` | 'fuel' | 'repair' | 'grenade';

/** What's carried, counted where it's kept (the guns, the run's inventory, the weapons). */
export interface Carrying { guns: readonly FootGunId[]; fuel: number; repair: number; grenades: number }

/**
 * The player's bag: which box each carried thing is in. It doesn't count anything itself; `sync`
 * brings the boxes in line with what's carried (something gone leaves its box, something new
 * takes the first free one), so the bag can't disagree with the ammo, cans and guns it shows.
 */
export class Bag {
    private boxes: (BagItem | null)[] = new Array(BAG_SIZE).fill(null);

    /** The boxes in order (null: empty). More than BAG_SIZE only if a save had more than fits. */
    get slots(): readonly (BagItem | null)[] { return this.boxes; }

    /** The guns, in the order of their boxes (what Q steps through). */
    get guns(): FootGunId[] {
        return this.boxes.filter((b): b is `gun:${FootGunId}` => !!b?.startsWith('gun:')).map((b) => b.slice(4) as FootGunId);
    }

    /** Boxes taken by this much. */
    static used(c: Carrying): number { return c.guns.length + c.fuel + c.repair + (c.grenades > 0 ? 1 : 0); }

    /** Boxes still empty with this much carried. */
    static free(c: Carrying): number { return Math.max(0, BAG_SIZE - Bag.used(c)); }

    /** Is there room for one more of this? Grenades go in with the others (one box for all). */
    static fits(c: Carrying, item: 'gun' | 'fuel' | 'repair' | 'grenade'): boolean {
        return (item === 'grenade' && c.grenades > 0) || Bag.free(c) > 0;
    }

    sync(c: Carrying): void {
        const want = new Map<BagItem, number>([['fuel', c.fuel], ['repair', c.repair], ['grenade', c.grenades > 0 ? 1 : 0]]);
        for (const id of c.guns) want.set(`gun:${id}`, 1);
        // What's gone leaves (the last boxes first, for cans and kits): the first ones are kept.
        for (let i = 0; i < this.boxes.length; i++) {
            const b = this.boxes[i];
            if (b === null) continue;
            const left = want.get(b) ?? 0;
            if (left > 0) want.set(b, left - 1);
            else this.boxes[i] = null;
        }
        // What's new takes the first free box, in a steady order: guns, grenades, cans, kits.
        const order: BagItem[] = [...FOOT_GUN_IDS.map((id) => `gun:${id}` as const), 'grenade', 'fuel', 'repair'];
        for (const item of order) {
            for (let n = want.get(item) ?? 0; n > 0; n--) {
                const free = this.boxes.indexOf(null);
                if (free >= 0) this.boxes[free] = item;
                else this.boxes.push(item);
            }
        }
        while (this.boxes.length > BAG_SIZE && this.boxes[this.boxes.length - 1] === null) this.boxes.pop();
    }

    /** Empty this box now (its thing is being used or dropped): the next sync won't empty another one like it. */
    clear(i: number): void { if (i >= 0 && i < this.boxes.length) this.boxes[i] = null; }

    /** Swap two boxes (dragged from one to the other). */
    swap(a: number, b: number): void {
        const n = this.boxes.length;
        if (a < 0 || b < 0 || a >= n || b >= n || a === b) return;
        [this.boxes[a], this.boxes[b]] = [this.boxes[b], this.boxes[a]];
    }

    /** All empty (a new run). */
    reset(): void { this.boxes = new Array(BAG_SIZE).fill(null); }

    /** For a saved game: the boxes as they are ('' for an empty one). */
    save(): string[] { return this.boxes.map((b) => b ?? ''); }

    /** A saved layout; anything unknown is an empty box. Call `sync` after, with what's carried. */
    restore(saved: readonly unknown[] | undefined): void {
        this.reset();
        if (!Array.isArray(saved)) return;
        const known = new Set<string>(['fuel', 'repair', 'grenade', ...FOOT_GUN_IDS.map((id) => `gun:${id}`)]);
        saved.slice(0, BAG_SIZE).forEach((s, i) => { if (typeof s === 'string' && known.has(s)) this.boxes[i] = s as BagItem; });
    }
}

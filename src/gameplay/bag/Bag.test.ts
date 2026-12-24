import { describe, expect, it } from 'vitest';
import { Bag, BAG_SIZE, type Carrying } from '@/gameplay/bag/Bag';
import { Firearms } from '@/onfoot/Firearms';
import { sanitizeSavedRun } from '@/gameplay/run/SaveGame';

const carry = (c: Partial<Carrying> = {}): Carrying => ({ guns: ['m4', 'pistol'], fuel: 0, repair: 0, grenades: 0, ...c });

describe('the bag', () => {
    it('gives each gun, can and kit its own box, and all the grenades one', () => {
        const bag = new Bag();
        bag.sync(carry({ guns: ['m4', 'pistol', 'ak47'], fuel: 2, repair: 1, grenades: 4 }));
        expect(bag.slots.length).toBe(BAG_SIZE);
        expect(bag.slots.filter(Boolean)).toEqual(['gun:m4', 'gun:pistol', 'gun:ak47', 'grenade', 'fuel', 'fuel', 'repair']);
        expect(Bag.used(carry({ guns: ['m4', 'pistol', 'ak47'], fuel: 2, repair: 1, grenades: 4 }))).toBe(7);
    });

    it('has room for twelve things, and grenades always fit with the others', () => {
        const full = carry({ guns: ['m4', 'pistol', 'ak47', 'm24', 'uzi', 'deagle', 'g36', 'm14'], fuel: 2, repair: 1, grenades: 1 });
        expect(Bag.free(full)).toBe(0);
        expect(Bag.fits(full, 'gun')).toBe(false);
        expect(Bag.fits(full, 'fuel')).toBe(false);
        expect(Bag.fits(full, 'grenade')).toBe(true);
        expect(Bag.fits({ ...full, grenades: 0, fuel: 3 }, 'grenade')).toBe(false);
    });

    it('keeps things where they were put: something new takes the first empty box', () => {
        const bag = new Bag();
        bag.sync(carry({ guns: ['m4', 'pistol', 'ak47', 'uzi'] }));
        bag.swap(2, 10);
        bag.sync(carry({ guns: ['m4', 'pistol', 'uzi'] })); // the AK left behind
        expect(bag.slots[10]).toBeNull();
        expect(bag.slots[3]).toBe('gun:uzi');
        bag.sync(carry({ guns: ['m4', 'pistol', 'uzi', 'm24'], fuel: 1 }));
        expect(bag.slots[2]).toBe('gun:m24');
        expect(bag.slots[4]).toBe('fuel');
        expect(bag.guns).toEqual(['m4', 'pistol', 'm24', 'uzi']);
    });

    it('empties the box that was used, not another like it', () => {
        const bag = new Bag();
        bag.sync(carry({ fuel: 3 }));
        bag.clear(3);
        bag.sync(carry({ fuel: 2 }));
        expect(bag.slots.slice(2, 5)).toEqual(['fuel', null, 'fuel']);
    });

    it('comes back from a saved game as it was, and ignores rubbish', () => {
        const bag = new Bag();
        bag.sync(carry({ guns: ['m4', 'pistol', 'katana'], repair: 1 }));
        bag.swap(0, 7);
        const again = new Bag();
        again.restore([...bag.save(), 'gun:nothing']);
        again.sync(carry({ guns: ['m4', 'pistol', 'katana'], repair: 1 }));
        expect(again.save()).toEqual(bag.save());
        again.restore(['gun:nothing', 42, 'fuel', 'fuel']);
        again.sync(carry({ guns: [], fuel: 1 }));
        expect(again.slots.filter(Boolean)).toEqual(['fuel']);
        expect(again.slots[2]).toBe('fuel');
    });

    it('is saved with the run', () => {
        const run = sanitizeSavedRun({
            stats: {}, weapons: { hasGun: true, ammo: 0, grenades: 1, found: ['ak47'], bag: ['gun:ak47', '', 7, 'grenade'] },
            timeOfDay: 12, car: { x: 0, z: 0, yaw: 0 }, cars: [], collected: [], seed: 'alpha', version: 1,
        } as never);
        expect(run?.weapons.bag).toEqual(['gun:ak47', '', '', 'grenade']);
    });
});

const all300 = () => 300;

describe('guns from the bag', () => {
    it('take one out, drop one, and Q goes through them in the bag order', () => {
        const g = new Firearms();
        g.reset(all300);
        g.take('ak47');
        g.take('uzi');
        expect(g.hold('m4', all300)).toBe(true);
        expect(g.next(all300, ['m4', 'uzi', 'ak47', 'pistol'])).toBe('uzi');
        expect(g.hold('m24', all300)).toBe(false); // not carried
        g.hold('ak47', all300);
        expect(g.drop('ak47', all300, ['m4', 'uzi', 'pistol'])).toBe(true);
        expect(g.has('ak47')).toBe(false);
        expect(g.gun.id).not.toBe('ak47');
        expect(g.drop('pistol' as never, all300)).toBe(false);
    });

    it('test mode lends a gun without putting it in the bag', () => {
        const g = new Firearms();
        g.reset(all300);
        g.tryOut('m82b');
        expect(g.gun.id).toBe('m82b');
        expect(g.foundGuns).toEqual([]);
    });
});

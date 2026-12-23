/**
 * Ammo comes in four kinds, each for one family of guns. Each kind has ONE colour, used everywhere
 * it shows up: the glow round the pickup, the band round its box, the HUD counter, the bag and the
 * messages. Learn the colour once and you know which ammo is for which gun.
 *
 * The garage weapons (LMG, HMG, sniper, launcher) keep their own ammo (WeaponDefs); the pistol you
 * start with never runs out, and melee weapons need none.
 */
export type AmmoType = 'rifle' | 'pistol' | 'shells' | 'sniper';
export const AMMO_TYPES: readonly AmmoType[] = ['rifle', 'pistol', 'shells', 'sniper'];

export interface AmmoKind {
    /** "Rifle rounds": in messages and the bag. */
    name: string;
    /** "RIFLE": the tag on the HUD counter. */
    tag: string;
    /** Glow, box band, HUD and text colour, and its name for hints ("look for a pink glow"). */
    colour: number;
    colourName: string;
    /** Rounds in one box, and the most you can carry. */
    perPickup: number;
    max: number;
    /** Rounds at the start of a run. */
    start: number;
}

export const Ammo: Record<AmmoType, AmmoKind> = {
    // The car's side-window rifle and the M4 use these too.
    rifle: { name: 'Rifle rounds', tag: 'RIFLE', colour: 0x4fa3ff, colourName: 'blue', perPickup: 60, max: 300, start: 60 },
    pistol: { name: 'Pistol rounds', tag: 'PISTOL', colour: 0xf4f1e6, colourName: 'white', perPickup: 45, max: 180, start: 0 },
    shells: { name: 'Shotgun shells', tag: 'SHELLS', colour: 0xff5fc4, colourName: 'pink', perPickup: 12, max: 48, start: 0 },
    sniper: { name: 'Sniper rounds', tag: 'SNIPER', colour: 0xa86bff, colourName: 'purple', perPickup: 10, max: 40, start: 0 },
};

/** The ammo kind a found weapon of this kind fires (melee: none). */
export const AMMO_FOR_KIND = { rifle: 'rifle', smg: 'pistol', pistol: 'pistol', shotgun: 'shells', sniper: 'sniper', melee: null } as const;

/** CSS colour of an ammo kind. */
export const ammoCss = (t: AmmoType): string => `#${Ammo[t].colour.toString(16).padStart(6, '0')}`;

/** A fresh stock: what a run starts with. */
export const startingAmmo = (): Record<AmmoType, number> => ({ rifle: Ammo.rifle.start, pistol: Ammo.pistol.start, shells: Ammo.shells.start, sniper: Ammo.sniper.start });

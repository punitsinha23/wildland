import type { IconName } from '@/ui/Icons';
import { WEAPON_IDS, type WeaponId } from '@/config/WeaponIds';

export { WEAPON_IDS, type WeaponId };

/** Roof-mounted gun models: none any more (the old low-poly car guns were taken out). */
export type WeaponModelName = never;

export interface WeaponDef {
    id: WeaponId;
    name: string;
    /** Coins to buy it; 0 = yours from the start. */
    price: number;
    blurb: string;
    /** HUD / garage icon. */
    icon: IconName;
    /** Roof-mounted model from the weapon pack; null = the free window rifle. */
    model: WeaponModelName | null;
    shot: 'bullet' | 'grenade' | 'rocket';
    /** Shots per second while the trigger is held. */
    fireRate: number;
    /** Maximum range in metres (targeting and tracers). */
    range: number;
    /** "Bullets" of damage per hit (zombies take bulletsMin..bulletsMax). */
    damage: number;
    /** Extra zombies one shot passes through after the first (the sniper). */
    pierce?: number;
    /** Explosion radius in metres for grenade / rocket shots. */
    blastRadius?: number;
    ammo: { start: number; perPickup: number; max: number };
    /** 1–5, for the garage card's bars. */
    stats: { rate: number; range: number; power: number; ammo: number };
}

/**
 * The armory (GaragePlan.md §6.2). The rifle is always owned and fires from the side windows;
 * shop weapons are selected in the garage and fire from the side window. Each starts with its
 * own ammo reserve; the standard rifle remains available as a fallback.
 * Every shot is aimed automatically (or manually on a laptop) exactly like the rifle was.
 */
export const Weapons: WeaponDef[] = [
    {
        id: 'rifle', name: 'Rifle', price: 0,
        blurb: 'The gun in the side window. Reliable, light, and free.',
        icon: 'ammo', model: null, shot: 'bullet',
        fireRate: 6, range: 35, damage: 1,
        ammo: { start: 60, perPickup: 60, max: 300 },
        stats: { rate: 3, range: 2, power: 2, ammo: 3 },
    },
];

export const STARTER_WEAPON: WeaponId = WEAPON_IDS[0];

export function weaponDef(id: string | null | undefined): WeaponDef {
    return Weapons.find((w) => w.id === id) ?? Weapons[0];
}

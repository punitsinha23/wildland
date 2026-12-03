import type { IconName } from '@/ui/Icons';
import { WEAPON_IDS, type WeaponId } from '@/config/WeaponIds';

export { WEAPON_IDS, type WeaponId };

/** The models packed by `scripts/build-weapons.mjs` (public/models/weapons.json). */
export type WeaponModelName = 'lmg' | 'hmg' | 'sniper' | 'launcher' | 'rpg';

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
    {
        id: 'lmg', name: 'Light MG', price: 800,
        blurb: 'A belt-fed machine gun: a wall of lead for a crowd.',
        icon: 'lmg', model: 'lmg', shot: 'bullet',
        fireRate: 10, range: 40, damage: 1,
        ammo: { start: 150, perPickup: 120, max: 500 },
        stats: { rate: 5, range: 3, power: 2, ammo: 5 },
    },
    {
        id: 'hmg', name: 'Heavy MG', price: 1600,
        blurb: 'Twice the punch of the light gun. Runners drop in one burst.',
        icon: 'lmg', model: 'hmg', shot: 'bullet',
        fireRate: 8, range: 50, damage: 2,
        ammo: { start: 120, perPickup: 100, max: 400 },
        stats: { rate: 4, range: 4, power: 3, ammo: 4 },
    },
    {
        id: 'sniper', name: 'Sniper', price: 1200,
        blurb: 'One shot, three bodies. Pick off crawlers before they reach you.',
        icon: 'sniper', model: 'sniper', shot: 'bullet',
        fireRate: 1.2, range: 90, damage: 3, pierce: 2,
        ammo: { start: 20, perPickup: 15, max: 60 },
        stats: { rate: 1, range: 5, power: 5, ammo: 1 },
    },
    {
        id: 'launcher', name: 'Grenade Launcher', price: 1600,
        blurb: 'Lobs a grenade into the biggest group. Mind the blast.',
        icon: 'grenade', model: 'launcher', shot: 'grenade', blastRadius: 6,
        fireRate: 1, range: 45, damage: 1,
        ammo: { start: 12, perPickup: 8, max: 36 },
        stats: { rate: 1, range: 4, power: 4, ammo: 2 },
    },
    {
        id: 'rpg', name: 'RPG', price: 2500,
        blurb: 'A rocket for the horde hanging off the bumper. Slow to reload.',
        icon: 'rocket', model: 'rpg', shot: 'rocket', blastRadius: 9,
        fireRate: 0.4, range: 60, damage: 1,
        ammo: { start: 4, perPickup: 3, max: 12 },
        stats: { rate: 1, range: 5, power: 5, ammo: 1 },
    },
];

export const STARTER_WEAPON: WeaponId = WEAPON_IDS[0];

export function weaponDef(id: string | null | undefined): WeaponDef {
    return Weapons.find((w) => w.id === id) ?? Weapons[0];
}

/**
 * The weapon ids, in one place with no imports, so `Progression` can validate saves without
 * pulling in the weapon roster (and its model/icon data).
 */
export type WeaponId = 'rifle';

export const WEAPON_IDS: readonly WeaponId[] = ['rifle'];

/** Car guns taken out of the game, with what they cost: whoever bought one gets it back. */
export const REMOVED_WEAPON_PRICES: Record<string, number> = { lmg: 800, hmg: 1600, sniper: 1200, launcher: 1600, rpg: 2500 };

export function isWeaponId(value: unknown): value is WeaponId {
    return typeof value === 'string' && (WEAPON_IDS as readonly string[]).includes(value);
}

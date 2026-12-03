/**
 * The weapon ids, in one place with no imports, so `Progression` can validate saves without
 * pulling in the weapon roster (and its model/icon data).
 */
export type WeaponId = 'rifle' | 'lmg' | 'hmg' | 'sniper' | 'launcher' | 'rpg';

export const WEAPON_IDS: readonly WeaponId[] = ['rifle', 'lmg', 'hmg', 'sniper', 'launcher', 'rpg'];

export function isWeaponId(value: unknown): value is WeaponId {
    return typeof value === 'string' && (WEAPON_IDS as readonly string[]).includes(value);
}

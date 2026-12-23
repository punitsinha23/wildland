import type { FoundGunId } from '@/config/OnFootConfig';

/**
 * Guns in the garage's armory: bought once with coins, and the one equipped is in your bag at
 * the start of every run and match (in your hands, with a box of its ammo), next to the M4 and
 * the pistol you always have. Prices follow how strong each one is. No melee weapons here.
 */
export const HandGunPrices: Partial<Record<FoundGunId, number>> = {
    // Pistols and the SMG
    m9: 300, g18: 450, uzi: 500, revolver: 650, deagle: 700,
    // Shotguns
    sawnoff: 550, shotgun: 700,
    // Rifles and the machine gun
    scarl: 850, ak47: 900, g36: 950, an94: 1000, m14: 1100, groza: 1100, m249: 1500,
    // Snipers
    kar98k: 1300, m24: 1400, sniper: 2000, m82b: 2500,
};

/** The guns the armory sells, cheapest first. */
export const HAND_GUN_IDS = (Object.keys(HandGunPrices) as FoundGunId[]).sort((a, b) => HandGunPrices[a]! - HandGunPrices[b]!);

export function isHandGun(v: unknown): v is FoundGunId { return (HAND_GUN_IDS as readonly unknown[]).includes(v); }

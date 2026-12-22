/**
 * Every weapon that can be found in the world, and where things are on its model in the weapons pack.
 * Used by the game and by scripts/build-foundguns.mjs (so: nothing imported here).
 *
 * Measured in the pack's side view, in cm: along from the muzzle (or the tip), up from the lowest point.
 * `grip`: the middle of the right hand. `bore`: how high the barrel is. `sight`: along and up to the
 * little scope we mount, or, with `ownSight`, to the one it comes with. `size`: how much bigger it's
 * drawn (the pistol's hands are large). `share`: how often it turns up, next to the others.
 */
export interface PackWeapon {
    mesh: string;
    texture: string;
    kind: 'rifle' | 'smg' | 'pistol' | 'shotgun' | 'sniper' | 'melee';
    share: number;
    grip: [number, number];
    bore?: number;
    sight?: [number, number];
    ownSight?: boolean;
    size?: number;
    /** Melee: turned about its handle, so a flat side faces what you hit. */
    flat?: boolean;
}

const HAND = 1.28;
export const FoundWeapons = {
    ak47: { mesh: 'ThirdPersonAK47', texture: 'Ak47.png', kind: 'rifle', share: 6, grip: [61.5, 21], bore: 29.7, sight: [49.5, 37] },
    an94: { mesh: 'AN94', texture: 'AN94.png', kind: 'rifle', share: 4, grip: [66.5, 19.5], bore: 29.5, sight: [54.5, 35.7] },
    scarl: { mesh: 'ThirdPersonSCARL', texture: 'SCARL.png', kind: 'rifle', share: 4, grip: [59.5, 15.5], bore: 24.7, sight: [46, 33.9] },
    g36: { mesh: 'G36', texture: 'G36.png', kind: 'rifle', share: 4, grip: [53, 11.5], bore: 20.5, sight: [50, 29], ownSight: true },
    m14: { mesh: 'ThirdPersonM14', texture: 'M14.png', kind: 'rifle', share: 4, grip: [82, 11.5], bore: 23, sight: [62, 28.7] },
    groza: { mesh: 'ThirdPersonGROZA', texture: 'GROZA.png', kind: 'rifle', share: 2, grip: [38, 18.5], bore: 27, sight: [36, 36.5], ownSight: true },
    m249: { mesh: 'M249', texture: 'M249.png', kind: 'rifle', share: 2, grip: [60, 13], bore: 23.8, sight: [52, 28.5] },
    uzi: { mesh: 'ThirdPersonMiniUzi', texture: 'MiniUzi.png', kind: 'smg', share: 6, grip: [24, 19], bore: 32.5, sight: [20, 39.5] },
    g18: { mesh: 'ThirdPersonG18', texture: 'G18.png', kind: 'pistol', share: 4, grip: [16.7, 8.5], bore: 16, sight: [9, 19.5], size: HAND },
    m9: { mesh: 'ThirdPersonM9', texture: 'M9.png', kind: 'pistol', share: 5, grip: [18, 6.3], bore: 12.8, sight: [9, 15.7], size: HAND },
    deagle: { mesh: 'ThirdPersonDesertEagle', texture: 'DesertEagle.png', kind: 'pistol', share: 4, grip: [21.8, 8.5], bore: 17, sight: [12, 21], size: HAND },
    revolver: { mesh: 'ThirdPersonM1917', texture: 'M1917.png', kind: 'pistol', share: 4, grip: [24.3, 8.5], bore: 16.2, sight: [14, 18], ownSight: true, size: HAND },
    shotgun: { mesh: 'ThirdPersonM1014', texture: 'M1014.png', kind: 'shotgun', share: 6, grip: [71, 9.5], bore: 22, sight: [59, 26.7] },
    sawnoff: { mesh: 'ThirdPersonM1873', texture: 'M1873.png', kind: 'shotgun', share: 4, grip: [42.3, 7.5], bore: 15, sight: [30, 17], ownSight: true, size: 1.1 },
    kar98k: { mesh: 'ThirdPersonKAR98K', texture: 'KAR98K.png', kind: 'sniper', share: 4, grip: [84, 13.5], bore: 21, sight: [49, 25.5], ownSight: true },
    m24: { mesh: 'ThirdPersonM24', texture: 'M24.png', kind: 'sniper', share: 3, grip: [84, 11], bore: 20.3, sight: [65, 26], ownSight: true },
    sniper: { mesh: 'ThirdPersonAWP', texture: 'AWM.png', kind: 'sniper', share: 2, grip: [96, 6.5], bore: 11, sight: [80, 19], ownSight: true },
    m82b: { mesh: 'ThirdPersonM82B', texture: 'M82B.png', kind: 'sniper', share: 1, grip: [82.7, 7], bore: 16.7, sight: [70, 24.5], ownSight: true },
    knife: { mesh: 'ThirdPersonKnife_01', texture: 'Knife_01.png', kind: 'melee', share: 3, grip: [24.5, 2.7], size: HAND },
    kitchenknife: { mesh: 'ThirdPersonKnife_02', texture: 'Knife_02.png', kind: 'melee', share: 3, grip: [35.5, 4.8], size: 0.9 },
    machete: { mesh: 'ThirdPersonKnife_03', texture: 'Knife_03.png', kind: 'melee', share: 3, grip: [61.5, 5] },
    katana: { mesh: 'ThirdPersonKatana_01', texture: 'Katana_01.png', kind: 'melee', share: 1, grip: [99, 7.5] },
    bat: { mesh: 'ThirdPersonBaseballBat', texture: 'BaseballBat.png', kind: 'melee', share: 4, grip: [60, 3.3], size: 1.15 },
    hammer: { mesh: 'ThirdPersonHammer_01', texture: 'Hammer_01.png', kind: 'melee', share: 3, grip: [30, 7.8], size: 1.1 },
    baton: { mesh: 'ThirdPersonPoliceBaton_02', texture: 'PoliceBaton_02.png', kind: 'melee', share: 3, grip: [53, 13.7] },
    pan: { mesh: 'ThirdPersonPan', texture: 'Pan.png', kind: 'melee', share: 3, grip: [42, 15], flat: true },
    shovel: { mesh: 'ThirdPersonShovel', texture: 'Shovel.png', kind: 'melee', share: 3, grip: [58, 11.8], flat: true },
    pickaxe: { mesh: 'ThirdPersonPickAxe', texture: 'PickAxe.png', kind: 'melee', share: 2, grip: [58, 27.5] },
    fireaxe: { mesh: 'ThirdPersonFireAxe', texture: 'FireAxe.png', kind: 'melee', share: 2, grip: [47, 13.2], size: 1.1 },
} satisfies Record<string, PackWeapon>;
export type FoundWeaponId = keyof typeof FoundWeapons;

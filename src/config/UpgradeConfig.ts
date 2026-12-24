import type { IconName } from '@/ui/Icons';

/**
 * Garage upgrades (M8), bought with coins between runs. They are pure data: each level scales
 * config values by a fixed step, so a new upgrade is a new entry here and needs no code.
 *
 * `path` points into the tunable configs: `vehicle.<…>` is VehicleConfig, `zombies.<…>` is
 * GameplayConfig.zombies, `foot.<…>` is OnFootConfig (the character). A level of `mul: 0.1` means +10% of the ORIGINAL value per level
 * (level 3 → ×1.3); negative values reduce it. Levels never compound, so the numbers in
 * `perLevel` stay true at every level. See gameplay/career/Progression.ts for how they're applied.
 */
export interface UpgradeEffect {
    path: string;
    mul: number;
}

export interface UpgradeDef {
    id: UpgradeId;
    /** Which list it's in on the Upgrades page. */
    group: 'vehicle' | 'character';
    name: string;
    icon: IconName;
    /** What it's for, in one line. */
    blurb: string;
    /** What one level does, shown on the card. */
    perLevel: string;
    /** Price of each level in coins; the number of entries is the max level. */
    costs: number[];
    effects: UpgradeEffect[];
}

export type UpgradeId = 'tank' | 'armour' | 'ram' | 'engine' | 'tyres' | 'impact'
    | 'toughness' | 'lungs' | 'legs' | 'medic' | 'hands';

/** Rough economy: a decent run earns 100–250 coins, so the first levels come quickly. */
const COSTS = [60, 130, 230, 370, 560];

export const Upgrades: UpgradeDef[] = [
    {
        id: 'tank', group: 'vehicle', name: 'Fuel tank', icon: 'fuel',
        blurb: 'Drive further between fuel cans.',
        perLevel: '+15% tank size',
        costs: COSTS,
        effects: [{ path: 'vehicle.fuel.capacity', mul: 0.15 }],
    },
    {
        id: 'armour', group: 'vehicle', name: 'Armour', icon: 'shield',
        blurb: 'Crashes, claws and blasts hurt less.',
        perLevel: '−11% damage taken',
        costs: COSTS,
        effects: [{ path: 'vehicle.durability.damageTaken', mul: -0.11 }],
    },
    {
        id: 'ram', group: 'vehicle', name: 'Ram bumper', icon: 'ram',
        blurb: 'Kill zombies at lower speed, and take less damage per hit.',
        perLevel: '−10% kill speed, −15% damage per kill',
        costs: COSTS,
        effects: [
            { path: 'zombies.killSpeed', mul: -0.1 },
            { path: 'zombies.killDamage', mul: -0.15 },
        ],
    },
    {
        id: 'impact', group: 'vehicle', name: 'Impact guards', icon: 'ram',
        blurb: 'Reinforce the front end to take less damage when you hit zombies.',
        perLevel: '−10% zombie impact damage',
        costs: COSTS,
        effects: [{ path: 'vehicle.durability.ramDamageTaken', mul: -0.1 }],
    },
    {
        id: 'engine', group: 'vehicle', name: 'Engine', icon: 'boost',
        blurb: 'More pull up hills and out of a crowd.',
        perLevel: '+9% torque, +8% boost',
        costs: COSTS,
        effects: [
            { path: 'vehicle.engine.peakTorque', mul: 0.09 },
            { path: 'vehicle.boost.force', mul: 0.08 },
        ],
    },
    {
        // Kept small: the truck is top-heavy, and much more grip would roll it in hard turns.
        id: 'tyres', group: 'vehicle', name: 'Tyres', icon: 'tyre',
        blurb: 'Better grip on dirt, grass and rock.',
        perLevel: '+4% grip',
        costs: COSTS,
        effects: [{ path: 'vehicle.tire.friction', mul: 0.04 }],
    },
    // --- the character (on foot) ---
    {
        id: 'toughness', group: 'character', name: 'Toughness', icon: 'heart',
        blurb: 'Claws, bullets and blasts hurt you less on foot.',
        perLevel: '−8% damage taken',
        costs: COSTS,
        effects: [{ path: 'foot.damageTaken', mul: -0.08 }],
    },
    {
        id: 'lungs', group: 'character', name: 'Lungs', icon: 'stamina',
        blurb: 'Run for longer, and get your breath back sooner.',
        perLevel: '+15% stamina, −8% time to recover',
        costs: COSTS,
        effects: [
            { path: 'foot.stamina.runSeconds', mul: 0.15 },
            { path: 'foot.stamina.restSeconds', mul: -0.08 },
            { path: 'foot.stamina.walkRestSeconds', mul: -0.08 },
        ],
    },
    {
        id: 'legs', group: 'character', name: 'Legs', icon: 'boost',
        blurb: 'Faster on your feet: outrun what chases you.',
        perLevel: '+4% run and sprint speed',
        costs: COSTS,
        effects: [
            { path: 'foot.runSpeed', mul: 0.04 },
            { path: 'foot.sprintSpeed', mul: 0.04 },
        ],
    },
    {
        id: 'medic', group: 'character', name: 'Field medic', icon: 'medkit',
        blurb: 'Your health comes back faster once you are safe.',
        perLevel: '+20% healing, −10% wait before it starts',
        costs: COSTS,
        effects: [
            { path: 'foot.healPerSecond', mul: 0.2 },
            { path: 'foot.healDelay', mul: -0.1 },
        ],
    },
    {
        id: 'hands', group: 'character', name: 'Quick hands', icon: 'ammo',
        blurb: 'Reload every gun faster.',
        perLevel: '−8% reload time',
        costs: COSTS,
        effects: [{ path: 'foot.reloadTime', mul: -0.08 }],
    },
];

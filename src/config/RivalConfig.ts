import type { VehicleId } from '@/config/VehicleIds';

export interface RivalType {
    vehicle: VehicleId;
    share: number; 
    health: number;
    coins: number;
    roamSpeed: number;
    chaseSpeed: number;
}

export const RivalConfig = {
    types: [
        { vehicle: 'rangerover', share: 0.45, health: 32, coins: 50,  roamSpeed: 12, chaseSpeed: 22 },
        { vehicle: 'musclecar',  share: 0.35, health: 26, coins: 50,  roamSpeed: 14, chaseSpeed: 26 },
        { vehicle: 'ural',       share: 0.20, health: 55, coins: 100, roamSpeed: 9,  chaseSpeed: 16 },
    ] as RivalType[],

    spawn: {
        /** TESTING: this many rivals right next to you as a run starts. Set to 0 for the real game. */
        testAtStart: 0,
        /** Most alive at once. */
        maxDay: 2,
        maxNight: 1,
        /** No rivals this early in a run. */
        graceTime: 120,
        /** Seconds between spawn attempts, and the chance each one works. */
        interval: 45,
        chanceDay: 0.6,
        chanceNight: 0.1,
        /** Spawn this far from the player; removed beyond `despawn`. */
        minDistance: 600,
        maxDistance: 1500,
        despawn: 2000,
        /** Seconds a burnt wreck stays. */
        wreckTime: 60,
    },

    physics: {
        /** Closer than `enter`: a real physics car. Further than `exit`: cheap movement again.
         *  The gap stops flickering; keep `exit` under 128 (solid ground ends there). */
        enter: 100,
        exit: 118,
    },

    senses: {
        spotDay: 150,
        spotNight: 80,
        /** Gives up when you're this far away for `loseTime`. */
        loseDistance: 250,
        loseTime: 10,
        /** After giving up it ignores you for this long. */
        calmTime: 25,
        /** Rivals closer than this show on your compass. */
        compassRange: 1000,
    },

    driving: {
        /** How far ahead it looks for trees, houses and water. */
        lookAhead: 25,
        /** How strongly a roaming rival drifts towards you (0 = not at all), so you do meet. */
        huntBias: 0.5,
        /** Tries to stay this far from you while shooting. */
        keepDistance: 18,
        /** Slower than `stuckSpeed` for `stuckTime`: reverse for `reverseTime`. */
        stuckSpeed: 1,
        stuckTime: 2,
        reverseTime: 1.5,
    },

    gun: {
        range: 35,
        /** Shots per second, shots per burst, and the rest between bursts. */
        fireRate: 4,
        burst: 4,
        burstPause: 1.2,
        /** Chance to hit when both cars are still / at `fastSpeed` or more. */
        hitChanceSlow: 0.6,
        hitChanceFast: 0.27,
        fastSpeed: 20,
        /** Player health lost per hit (1 = full health). */
        damage: 0.01,
    },

    /** What it starts with; leftovers become your loot. [min, max], picked per rival. */
    supplies: {
        fuel: [0.4, 0.9],     // fraction of its tank
        ammo: [40, 120],      // bullets
        repairKits: [0, 2],
        grenades: [0, 1],
        /** Below these it goes looking for a pickup. */
        lowFuel: 0.2,
        lowAmmo: 12,
        /** Flees below this fraction of its health. */
        fleeHealth: 0.25,
        /** How far it looks for a pickup. */
        seekRange: 600,
        /** A repair kit gives back this fraction of its health, once nobody has hit it for `repairDelay`. */
        repairAmount: 0.4,
        repairDelay: 6,
    },

    /** Damage to a rival, in rifle bullets. */
    damageTaken: {
        grenade: 12,
        rocket: 25,
        crawler: 8,
        /** Per m/s of crash speed above `safeRam`. */
        ram: 0.8,
        safeRam: 5,
    },
};

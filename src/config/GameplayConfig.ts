/** Rules of the survival loop that aren't about one vehicle: pickups and how a run ends. */
export const GameplayConfig = {
    pickups: {
        /** The world is split into square cells; each cell may hold one fuel can and one repair kit. */
        cellSize: 110,
        /** Chance a cell has a fuel can near the start … and far away (they get rarer the further you go). */
        fuelChanceNear: 0.5,
        fuelChanceFar: 0.12,
        /** Distance (m from spawn) over which the chance drops from near to far. */
        scarcityStart: 400,
        scarcityEnd: 5000,
        /** Spots tried per cell; the best reachable one wins (so hilly areas still get their cans). */
        candidates: 5,
        /** How strongly a spot on a trail beats a flat spot off it. */
        trailPreference: 2,
        repairChance: 0.05,
        /** Never on slopes steeper than this (degrees): you'd never reach them. */
        maxSlope: 24,
        /** Fraction of the tank one can refills / of health one kit repairs. */
        fuelAmount: 0.35,
        repairAmount: 0.4,
        /** Pickups you can't use right now (tank/health already ≥ this) go to the inventory… */
        storeAbove: 0.95,
        /** …up to this many of each. Inventory full and meter full → the pickup stays where it is. */
        maxCarried: 3,
        /** A carried fuel can is poured in automatically when the tank drops below this. */
        autoRefuelBelow: 0.15,
        /** Pick up when the car is this close (m, horizontal). */
        pickupRadius: 3.5,
        /** Pickups are shown and collectable within this many cells of the car. */
        activeRadiusCells: 4,
        /** Model files (in public/). null = built-in placeholder. Any glTF/GLB works; it's scaled to `height`. */
        fuelModel: null as string | null,
        repairModel: null as string | null,
        height: 0.9,
    },
    run: {
        /** Fuel fraction below which the HUD warns and the compass points to the nearest can. */
        lowFuel: 0.2,
        guideFuel: 0.25,
        /** Out of fuel: the run ends once the car has (nearly) stopped for this long… */
        stalledSeconds: 2.5,
        /** …or this long after the tank ran dry, even if it's still rolling down a long hill. */
        maxCoastSeconds: 20,
    },
};

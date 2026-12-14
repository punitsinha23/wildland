import type { VehicleId } from '@/config/VehicleIds';

/** Cars standing about in the world (single-player): when yours is dead, go and find one of these. */
export const FoundCarConfig = {
    /** How often each car turns up: good ones are rare. */
    shares: { volga: 3, rangerover: 2, musclecar: 1.6, dcc: 1.2, police: 1.4, ural: 0.9, ferrari: 0.5 } as Record<VehicleId, number>,
    /** The state they're found in (0..1, from … to): never as good as new. */
    health: [0.35, 0.85],
    fuel: [0.15, 0.6],

    /** Out in the country: the world in cells this big (m), the chance of a car by the road in each, and spots tried. */
    cellSize: 300,
    chance: 0.6,
    tries: 90,
    /** How much of the trail or road is under the car (0 = beside it, 1 = the middle): the edge. */
    verge: [0.2, 0.8],
    maxSlope: 9,
    /** Chance a group of houses has one out front. */
    houseChance: 0.55,

    /** In the town: one kerbside spot every this many metres of street, and the chance it's taken. */
    townSpacing: 46,
    townChance: 0.45,
    /** None this close to where you start (m). */
    startClear: 45,

    /** Cars nearer than `show` (m) are really there; beyond `hide` they're put away again. At most `max` at once. */
    show: 240,
    hide: 280,
    max: 8,
    /** The compass points to one no further than this (m): colonies are a few hundred metres apart. */
    searchRange: 4000,
    /** Smoke starts under the bonnet below this health; a dead car pours it out. */
    smokeBelow: 0.25,
};

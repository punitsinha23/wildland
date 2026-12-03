/**
 * The vehicle ids, in one place with no imports, so `Progression` can validate saves without
 * pulling in the vehicle roster (which itself imports Progression to re-apply upgrades).
 */
export type VehicleId = 'drifter' | 'rangerover' | 'ferrari' | 'musclecar' | 'dcc' | 'police' | 'ural';

export const VEHICLE_IDS: readonly VehicleId[] = ['drifter', 'rangerover', 'ferrari', 'musclecar', 'dcc', 'police', 'ural'];

export function isVehicleId(value: unknown): value is VehicleId {
    return typeof value === 'string' && (VEHICLE_IDS as readonly string[]).includes(value);
}

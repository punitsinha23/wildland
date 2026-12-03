import { VehicleConfig, type VehicleConfigType } from '@/config/VehicleConfig';
import { VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { refreshUpgradeBase } from '@/gameplay/Progression';

export { VEHICLE_IDS, type VehicleId };

/**
 * The vehicles you can drive (GaragePlan.md §4.1, §5.4). Each is the stock Drifter config with
 * its own handling `tune` merged on top, plus — for every vehicle but the Drifter — the wheel
 * mounts, chassis box and camera seats measured from its model (vehicle/AutoFit.ts).
 *
 * The chosen vehicle is written INTO the live `VehicleConfig` object (`activateVehicle`), so
 * physics, fuel, damage, upgrades and the debug panel keep reading the one config they know.
 */
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface VehicleModelDef {
    url: string;
    /** Measure the model (wheels, body) instead of using the hand-tuned Drifter numbers. */
    autoFit: boolean;
    /** Target length in metres (bumper to bumper): the model is scaled to it. */
    length?: number;
    /** A FRONT wheel part (RegExp source): the model is turned so it ends up at the front (+Z). */
    front?: string;
    /** Yaw (radians) for a model with no `front` part (e.g. the Drifter's FBX faces +X). */
    yaw?: number;
    /** Wheel parts (RegExp source). Several parts per wheel (tyre + rim) are fine. */
    wheels: string;
    /** Parts to remove (RegExp source), e.g. a baked smoke puff. */
    drop?: string;
    /** First-person eye (car space), if the measured one doesn't look right. */
    cockpit?: { x: number; y: number; z: number };

    /** Explicit scale/offset for a hand-fitted model (when `autoFit` is off). */
    scale?: number;
    offset?: { x: number; y: number; z: number };
}

export interface VehicleDef {
    id: VehicleId;
    name: string;
    /** Coins to buy it; 0 = yours from the start. */
    price: number;
    blurb: string;
    /** 1–5, for the garage card's bars. */
    stats: { speed: number; grip: number; armour: number; fuel: number };
    model: VehicleModelDef;
    /** Handling differences from the stock Drifter. */
    tune: DeepPartial<VehicleConfigType>;
}

/** The stock Drifter, before any vehicle tuning or upgrade (taken when this module loads). */
export const STOCK: VehicleConfigType = structuredClone(VehicleConfig);

export const Vehicles: VehicleDef[] = [
    {
        id: 'drifter', name: 'Drifter', price: 0,
        blurb: 'The old camper jeep. Steady, forgiving, does everything well enough.',
        stats: { speed: 3, grip: 3, armour: 3, fuel: 3 },
        model: {
            url: STOCK.model.url, autoFit: false, wheels: STOCK.model.wheels,
            // The jeep FBX is in centimetres and faces +X; its exhaust smoke is baked in.
            yaw: -Math.PI / 2, scale: STOCK.model.scale, offset: STOCK.model.offset, drop: '^smoke',
        },
        tune: {},
    },
    {
        id: 'rangerover', name: 'Range Rover Classic', price: 1200,
        blurb: 'Heavy, tough and thirsty for distance: a big tank and thick steel.',
        stats: { speed: 3, grip: 3, armour: 4, fuel: 5 },
        model: {
            url: 'models/vehicles/rangerover.glb', autoFit: true, length: 4.6,
            front: '^Tire1', wheels: '^(Tire|Rims)[1-4]',
        },
        tune: {
            name: 'Range Rover Classic',
            mass: 3100,
            engine: { peakTorque: 680 },
            tire: { friction: 0.92 },
            suspension: { stiffness: 58000, damping: 6200, reboundDamping: 17000 },
            fuel: { capacity: 78 },
            durability: { damageTaken: 0.8 },
        },
    },
    {
        id: 'ferrari', name: 'Ferrari BR20', price: 2500,
        blurb: 'Blisteringly fast on a trail, nervous on grass, and it hates being hit.',
        stats: { speed: 5, grip: 2, armour: 1, fuel: 2 },
        model: {
            url: 'models/vehicles/ferrari.fbx', autoFit: true, length: 4.75,
            front: '^FL_Wheel', wheels: '_Wheel$',
        },
        tune: {
            name: 'Ferrari BR20',
            mass: 1700,               // low and light: its centre of mass is measured from the model
            engine: { peakTorque: 820, gears: [3.6, 2.3, 1.7, 1.3, 1.05], maxReverseSpeed: 10 },
            boost: { force: 11000 },
            tire: { friction: 0.88, grip: 0.6 },
            suspension: { restLength: 0.3, stiffness: 52000, damping: 5200, reboundDamping: 14500 },
            aero: { drag: 0.7 },
            fuel: { capacity: 42 },
            durability: { damageTaken: 1.3 },
        },
    },
];

export function vehicleDef(id: string | null | undefined): VehicleDef {
    return Vehicles.find((v) => v.id === id) ?? Vehicles[0];
}

/** The full config for a vehicle: stock + its tuning + what was measured from its model. */
export function vehicleConfig(def: VehicleDef, measured: DeepPartial<VehicleConfigType> = {}): VehicleConfigType {
    const cfg = structuredClone(STOCK);
    merge(cfg, def.tune);
    merge(cfg, measured);
    cfg.model.url = def.model.url;
    cfg.model.wheels = def.model.wheels;
    return cfg;
}

/**
 * Make `cfg` the live vehicle config (in place, so every importer of VehicleConfig sees it).
 * The upgrade stock values are re-snapshotted from this vehicle and the bought levels re-applied.
 */
export function activateVehicle(cfg: VehicleConfigType): void {
    replace(VehicleConfig as Record<string, unknown>, cfg as Record<string, unknown>);
    refreshUpgradeBase();
}

/** Deep-merge plain data `src` into `dst` (arrays are replaced, not merged). */
function merge(dst: Record<string, unknown>, src: object): void {
    for (const [k, v] of Object.entries(src)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object') merge(dst[k] as Record<string, unknown>, v);
        else dst[k] = structuredClone(v);
    }
}

/** Overwrite `dst` with `src` field by field, keeping `dst`'s nested objects (the debug panel holds them). */
function replace(dst: Record<string, unknown>, src: Record<string, unknown>): void {
    for (const [k, v] of Object.entries(src)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && dst[k] && typeof dst[k] === 'object' && !Array.isArray(dst[k])) {
            replace(dst[k] as Record<string, unknown>, v as Record<string, unknown>);
        } else dst[k] = Array.isArray(v) ? [...v] : v;
    }
}

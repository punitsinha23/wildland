import { VehicleConfig, type VehicleConfigType } from '@/config/VehicleConfig';
import { VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { refreshUpgradeBase } from '@/gameplay/career/Progression';

export { VEHICLE_IDS, type VehicleId };

/**
 * The vehicles you can drive (GaragePlan.md §4.1, §5.4). Each is the stock config (VehicleConfig.ts)
 * with its own handling `tune` merged on top, plus the wheel mounts, chassis box and camera seats
 * measured from its model (vehicle/AutoFit.ts).
 *
 * The chosen vehicle is written INTO the live `VehicleConfig` object (`activateVehicle`), so
 * physics, fuel, damage, upgrades and the debug panel keep reading the one config they know.
 */
export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export interface VehicleModelDef {
    url: string;
    /** Measure the model (wheels, body) instead of using the hand-tuned Drifter numbers. */
    autoFit: boolean;
    /**
     * Target length in metres (bumper to bumper): the model is scaled to it. Sized against the
     * Drifter and the world (which are ~15% larger than life), not real-world dimensions:
     * a real-size sports car looks like a toy next to the jeep, trees and houses.
     */
    length?: number;
    /** A FRONT wheel part (RegExp source): the model is turned so it ends up at the front (+Z). */
    front?: string;
    /** Yaw (radians) for a model with no `front` part (e.g. the Drifter's FBX faces +X). */
    yaw?: number;
    /** Wheel parts (RegExp source). Several parts per wheel (tyre + rim) are fine. */
    wheels: string;
    /** Parts to remove (RegExp source), e.g. a baked smoke puff. */
    drop?: string;
    /** Triangles wholly inside this box (car space) are cut out: e.g. a driver that's part of the model. */
    cut?: { min: [number, number, number]; max: [number, number, number] };
    /** First-person eye (car space), if the measured one doesn't look right. */
    cockpit?: { x: number; y: number; z: number };

    /** Explicit scale/offset for a hand-fitted model (when `autoFit` is off). */
    scale?: number;
    offset?: { x: number; y: number; z: number };
}

/** Where the driver sits (car space, m; +x is the left): the hips, and the middle of the steering wheel. `recline` in radians; `feet`: how far below the hips. */
export interface DriverSeat { x: number; y: number; z: number; wheel: { y: number; z: number }; recline?: number; feet?: number }

export interface VehicleDef {
    id: VehicleId;
    name: string;
    /** Coins to buy it; 0 = yours from the start. */
    price: number;
    blurb: string;
    /** 1–5, for the garage card's bars. */
    stats: { speed: number; grip: number; armour: number; fuel: number };
    driver: DriverSeat;
    model: VehicleModelDef;
    /** Handling differences from the stock config. */
    tune: DeepPartial<VehicleConfigType>;
}

/** The stock config, before any vehicle tuning or upgrade (taken when this module loads). */
export const STOCK: VehicleConfigType = structuredClone(VehicleConfig);

export const Vehicles: VehicleDef[] = [
    {
        // The starter car (first in the list): owned from the start.
        id: 'volga', name: 'Old Volga', price: 0,
        blurb: 'A rusty old sedan with a roof rack full of junk. Forgiving, honest, and nobody will miss the paint.',
        stats: { speed: 3, grip: 3, armour: 3, fuel: 3 },
        driver: { x: 0.45, y: -0.15, z: 0.08, wheel: { y: 0.15, z: 0.6 } },
        model: {
            // Built by scripts/build-volga.mjs (wheels split out of the one-piece Sketchfab mesh).
            url: 'models/vehicles/volga.glb', autoFit: true, length: 5.6,
            front: '^wheel_F', wheels: '^wheel_',
        },
        tune: {
            name: 'Old Volga',
            mass: 2000,
            engine: { peakTorque: 560 },
            sound: { idlePitch: 0.82, pitchRange: 1.4, volume: 1.0, tone: 0.95 },   // tired old four
            steering: { maxAngle: 36, speedFalloff: 0.05 },
            tire: { friction: 0.97, grip: 0.71, maxLateralAccel: 9.2 },
            controls: { steerSpeed: 3.4 },
            fuel: { capacity: 55 },
        },
    },
    {
        id: 'rangerover', name: 'Range Rover Classic', price: 1200,
        blurb: 'Heavy, tough and thirsty for distance: a big tank and thick steel.',
        stats: { speed: 3, grip: 3, armour: 4, fuel: 5 },
        driver: { x: 0.45, y: 0.12, z: -0.14, wheel: { y: 0.42, z: 0.4 } },
        model: {
            url: 'models/vehicles/rangerover.glb', autoFit: true, length: 5.6,
            front: '^Tire1', wheels: '^(Tire|Rims)[1-4]',
        },
        tune: {
            name: 'Range Rover Classic',
            mass: 3100,
            engine: { peakTorque: 760 },
            sound: { idlePitch: 0.68, pitchRange: 1.2, volume: 1.05, tone: 0.8 },   // big lazy V8
            tire: { friction: 0.92, grip: 0.7, maxLateralAccel: 8.0 },
            steering: { maxAngle: 30, speedFalloff: 0.065 },
            suspension: { stiffness: 58000, damping: 6200, reboundDamping: 17000 },
            fuel: { capacity: 78 },
            durability: { damageTaken: 0.8, ramDamageTaken: 0.9 },
        },
    },
    {
        id: 'ferrari', name: 'Ferrari BR20', price: 2500,
        blurb: 'Blisteringly fast on a trail, nervous on grass, and it hates being hit.',
        stats: { speed: 5, grip: 2, armour: 1, fuel: 2 },
        driver: { x: 0.42, y: -0.3, z: -0.35, wheel: { y: 0.02, z: 0.2 }, recline: 0.35 },
        model: {
            url: 'models/vehicles/ferrari.fbx', autoFit: true, length: 5.6,
            front: '^FL_Wheel', wheels: '_Wheel$',
        },
        tune: {
            name: 'Ferrari BR20',
            mass: 1700,               // low and light: its centre of mass is measured from the model
            engine: { peakTorque: 950, gears: [3.6, 2.3, 1.7, 1.3, 1.05], maxReverseSpeed: 10 },
            sound: { idlePitch: 1.05, pitchRange: 1.9, volume: 0.95, tone: 1.5 },  // high-revving scream
            boost: { force: 11000 },
            tire: { friction: 0.88, grip: 0.6, maxLateralAccel: 10.6 },
            steering: { maxAngle: 29, speedFalloff: 0.085 },
            suspension: { restLength: 0.3, stiffness: 52000, damping: 5200, reboundDamping: 14500 },
            aero: { drag: 0.7 },
            fuel: { capacity: 42 },
            durability: { damageTaken: 1.3, ramDamageTaken: 0.95 },
        },
    },
    {
        id: 'musclecar', name: 'Classic Muscle', price: 1800,
        blurb: 'A long, loud classic with a strong straight line and a wide stance.',
        stats: { speed: 4, grip: 3, armour: 3, fuel: 2 },
        driver: { x: 0.41, y: -0.15, z: -0.3, wheel: { y: 0.13, z: 0.43 } },
        model: {
            url: 'models/vehicles/musclecar.glb', autoFit: true, length: 5.5,
            front: '^(Object_13|Object_14|Object_15|Object_21|Object_22|Object_23)$',
            wheels: '^(Object_(13|14|15|17|18|19|21|22|23|25|26|27))$',
        },
        tune: {
            name: 'Classic Muscle', mass: 2100,
            tire: { friction: 0.96, grip: 0.69, maxLateralAccel: 9.3 },
            steering: { maxAngle: 30, speedFalloff: 0.07 },
            engine: { peakTorque: 790 },
            sound: { idlePitch: 0.62, pitchRange: 1.35, volume: 1.25, tone: 0.85 }, // deep, loud V8 burble
            fuel: { capacity: 48 },
            durability: { damageTaken: 1.05, ramDamageTaken: 0.88 },
        },
    },
    {
        id: 'dcc', name: 'DCC Rally', price: 2200,
        blurb: 'A nimble rally build with four-wheel grip and room for rough trails.',
        stats: { speed: 4, grip: 5, armour: 2, fuel: 3 },
        driver: { x: 0.29, y: -0.12, z: -0.3, wheel: { y: 0.2, z: 0.2 }, feet: -0.02 },
        model: {
            url: 'models/vehicles/dcc.glb', autoFit: true, length: 5.0,
            front: '^wheel_F[LR]', wheels: '^wheel_(BL|BR|FL|FR)',
        },
        tune: {
            name: 'DCC Rally', mass: 1900,
            engine: { peakTorque: 700 },
            sound: { idlePitch: 0.95, pitchRange: 1.75, volume: 1.0, tone: 1.3 },  // raspy rally four
            tire: { friction: 1.02, grip: 0.76, maxLateralAccel: 10.6 },
            steering: { maxAngle: 34, speedFalloff: 0.055 },
            suspension: { restLength: 0.4, stiffness: 50000, damping: 5000 },
            fuel: { capacity: 52 },
            durability: { ramDamageTaken: 0.85 },
        },
    },
    {
        id: 'police', name: 'Police Interceptor', price: 2600,
        blurb: 'A heavy pursuit sedan with tough bodywork and a long wheelbase.',
        stats: { speed: 4, grip: 3, armour: 4, fuel: 3 },
        driver: { x: 0.42, y: -0.12, z: 0.06, wheel: { y: 0.24, z: 0.55 } },
        model: {
            url: 'models/vehicles/policecar.glb', autoFit: true, length: 6.0,
            front: '^CrownVic.*Ft', wheels: '^CrownVic.*Wheel.*(Ft|Bk).*[LR]',
        },
        tune: {
            name: 'Police Interceptor', mass: 2450,
            tire: { friction: 0.97, grip: 0.7, maxLateralAccel: 8.8 },
            steering: { maxAngle: 31, speedFalloff: 0.065 },
            engine: { peakTorque: 800 },
            sound: { idlePitch: 0.75, pitchRange: 1.55, volume: 1.1, tone: 1.0 },  // police V8
            fuel: { capacity: 58 },
            durability: { damageTaken: 0.88, ramDamageTaken: 0.82 },
        },
    },
    {
        id: 'ural', name: 'Ural Truck', price: 3200,
        blurb: 'A six-wheel army cargo truck: slow to turn, hard to stop, and almost impossible to hurt.',
        stats: { speed: 2, grip: 3, armour: 5, fuel: 5 },
        // Hand-fitted: the model has no wheel meshes, so the game draws them (vehicle/GeneratedWheel.ts).
        // Measured off the model at 6.4 m (front axle under the fender arch at z ≈ 2.12, rear tandem
        // pivot — the trunnion under the bed — at z ≈ −1.52, tyres ≈ 1.06 m across like the spare
        // behind the cab), then everything scaled ×7.4/6.4 about the wheel-centre line: the truck is
        // sized against the Drifter so it stays the biggest thing on the road. The model is lowered
        // so its wheel centres sit at the shared y ≈ −0.45, and moved back so the axles straddle the
        // centre of mass (z = 0) and share the load evenly. Rescale: multiply every x/z and every
        // height above −0.45 by the same factor.
        driver: { x: 0.43, y: 0.42, z: 0.98, wheel: { y: 0.78, z: 1.5 } },
        model: { url: 'models/vehicles/ural.glb', autoFit: false, length: 7.4, wheels: 'wheel', offset: { x: 0, y: -0.693, z: -0.347 }, cut: { min: [0.1, 0.35, 0.74], max: [0.8, 1.36, 1.42] } },
        tune: {
            name: 'Ural Truck', mass: 3600,
            model: { tandem: 0.694, rimColor: 0x4b5735 },
            // Mounts sit (restLength − static sag) = 0.42 − 0.126 above the −0.45 wheel centres.
            wheel: { x: 0.948, radiusFront: 0.613, radiusRear: 0.613, width: 0.44, frontY: -0.156, rearY: -0.156, frontZ: 2.104, rearZ: -2.104 },
            chassis: { halfWidth: 1.15, halfHeight: 0.977, halfLength: 3.53, offsetY: 0.469, offsetZ: -0.347 },
            // Stability rule from vehicle/AutoFit.ts: ≤ half-track ÷ MIN_STABILITY (0.948 ÷ 1.15) above the ground (−1.063).
            centerOfMassY: -0.24,
            inertiaScale: 1.7,
            suspension: { restLength: 0.42, stiffness: 70000, damping: 7400, reboundDamping: 19000 },
            antiRoll: { front: 46000, rear: 36000 },
            engine: { peakTorque: 920, gears: [4.2, 2.7, 1.8, 1.3, 1.0], finalDrive: 4.8, maxReverseSpeed: 9, frontBias: 0.45, brakeForce: 36000 },
            sound: { idlePitch: 0.5, pitchRange: 0.9, volume: 1.2, tone: 0.6 },    // slow diesel rumble
            boost: { force: 10000 },
            tire: { friction: 0.94, grip: 0.68, maxLateralAccel: 7.4 },
            steering: { maxAngle: 30, speedFalloff: 0.08 },
            aero: { drag: 1.5 },
            fuel: { capacity: 80 },
            durability: { damageTaken: 0.72, ramDamageTaken: 0.75 },
            layout: {
                hitBox: { halfWidth: 1.41, front: 3.376, back: -4.07 },
                hoodCamera: { x: 0, y: 1.63, z: 1.156 },
                // Left seat, just in front of the modelled driver's head.
                cockpitCamera: { x: 0.428, y: 1.03, z: 1.33 },
                dashboard: false,
                window: { side: 1.214, height: 0.995, forward: 1.156 },
                headlight: { y: 0.128, z: 3.12 },
                roofMount: { y: 1.458, z: 1.04 },
            },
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

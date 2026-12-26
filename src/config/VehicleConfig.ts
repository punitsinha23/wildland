/**
 * Every handling constant, in one place: the stock values each vehicle (config/Vehicles.ts) tunes.
 * They were hand-tuned on the old Drifter jeep, which has since been removed from the game.
 * The debug panel edits this object live.
 */
export const VehicleConfig = {
    name: 'Stock',

    /**
     * Visual model. The FBX is in centimetres and faces +X; it's rotated to face +Z,
     * scaled, then shifted by `offset` (chassis space, metres) so its wheels sit on the mounts.
     */
    model: {
        url: 'models/vehicles/volga.glb', // every vehicle sets its own
        scale: 0.0085,          // 85% of the original 5.7 m truck
        offset: { x: 0, y: -0.51, z: -0.115 },
        /** Parts that are wheels (RegExp source, case-insensitive): they spin, steer and follow the suspension. */
        wheels: 'wheel',
        /**
         * Only for models with no wheel meshes (the game draws its own, vehicle/GeneratedWheel.ts):
         * a rear tandem axle pair is drawn this far (m) either side of the rear mount; 0 = single axle.
         */
        tandem: 0,
        /** Rim paint of the generated wheels. */
        rimColor: 0x8f9396,
    },

    /**
     * Where things sit on this vehicle (chassis space, metres; +x = left, +z = forward).
     * Hand-tuned for the jeep; other vehicles get theirs from the model (vehicle/AutoFit.ts).
     */
    layout: {
        /** The box zombies collide with: half-width, front and back. */
        hitBox: { halfWidth: 1.05, front: 2.25, back: -2.9 },
        /** Hood camera and first-person eye. */
        hoodCamera: { x: 0, y: 1.5, z: 0.4 },
        cockpitCamera: { x: 0.24, y: 0.97, z: -0.45 },
        /** The model has no interior: add the simple first-person dashboard. */
        dashboard: true,
        /** Where the rifle fires from: the front side windows (half-width, height, forward). */
        window: { side: 1.02, height: 1.05, forward: 0.35 },
        /** Headlight position (front bumper). */
        headlight: { y: 0.35, z: 2.04 },
        /** Roof pivot for shop weapons. */
        roofMount: { y: 1.25, z: -0.15 },
    },

    mass: 2600,                              // kg — heavy: carries momentum, ploughs through bodies
    /** Collision box (half extents) and where its centre sits in chassis space. */
    chassis: { halfWidth: 0.95, halfHeight: 0.95, halfLength: 2.4, offsetY: 0.52, offsetZ: -0.36 },
    centerOfMassY: 0.32,                      // chassis space; ~1.15 m above the ground — planted in normal
                                             // driving; an extreme kerb hit or a zombie pile on one side
                                             // can still roll it
    inertiaScale: 1.22,                       // >1 = more sluggish rotation, harder to flip

    wheel: {
        radiusFront: 0.425,
        radiusRear: 0.468,
        width: 0.29,
        // Mount points (chassis space). x = half track, y = top of suspension travel.
        x: 1.197, frontY: -0.1, rearY: -0.06, frontZ: 1.2075, rearZ: -1.2075,
    },

    suspension: {
        restLength: 0.45,   // m of travel below the mount
        stiffness: 54600,   // N/m   (~1.5 Hz per corner; scaled with mass)
        damping: 5460,      // N·s/m while compressing (~0.5 of critical)
        reboundDamping: 15600, // N·s/m while extending (≈ critical) — stops landings bouncing back up
        bumpStop: 195000,   // N/m extra stiffness in the last 20% of travel (hard landings)
        maxForce: 78000,    // N per wheel, upper clamp
    },

    antiRoll: {
        front: 32500,       // N per metre of left/right compression difference
        rear: 24000,
    },

    engine: {
        idleRpm: 900,
        launchRpm: 2800,    // clutch slip: the engine can rev this high before the wheels catch up
        redlineRpm: 6200,
        peakTorque: 600,    // N·m
        peakRpm: 3800,
        gears: [3.9, 2.4, 1.65, 1.2, 0.92],
        reverseGear: 3.6,
        finalDrive: 4.6,    // matched to the 0.47 m rear wheels
        efficiency: 0.85,
        shiftUpRpm: 5600,
        shiftDownRpm: 2300,
        shiftTime: 0.2,     // s with no drive while changing gear
        maxReverseSpeed: 12, // m/s
        frontBias: 0.4,     // share of drive to front wheels (0 = RWD, 0.5 = even AWD)
        loadBasedDrive: 0.8, // 0 = fixed split, 1 = drive follows tire load (like locking diffs)
        brakeForce: 25000,  // N total
    },

    boost: {
        force: 9000,        // N extra push
        drainRate: 0.3,     // tank fraction per second while boosting
        rechargeRate: 0.12, // tank fraction per second otherwise
    },

    tire: {
        grip: 0.72,              // fraction of contact side-velocity removed per step (0..1)
        friction: 0.98,          // μ on dirt: max tire force = μ · load (tan 45° = 1 → slides at 45°+)
        maxLateralAccel: 9.3,    // m/s² cornering cap; excess demand slides instead of tipping the vehicle
        handbrakeRearFriction: 0.35, // multiplier on rear μ while handbrake held and moving
        rollingResistance: 0.012, // coefficient × tire load, on top of the surface's own
        forceLift: 0.11,         // m above contact point where tire forces act (>0 = less body roll, harder to flip)
    },

    /**
     * Arcade roll assist: at speed, a torque leans the body back towards the ground's tilt and
     * damps rolling, so a fast turn or a sideways slide on a hillside doesn't trip the car.
     * Fades out at low speed, so a crowd of zombies can still roll a slow truck.
     * In rad/s² (scaled by the body's roll inertia), so it feels the same on every vehicle.
     */
    stability: {
        rollStiffness: 8,        // per radian of roll against the ground
        rollDamping: 3,          // per rad/s of roll rate
        minSpeed: 4,             // m/s (~15 km/h): no assist below this
        fullSpeed: 11,           // m/s (~40 km/h): full assist from here
    },

    steering: {
        maxAngle: 34,            // degrees at standstill
        speedFalloff: 0.045,     // higher = less steering at speed
    },

    /**
     * Arcade cornering assist. At speed the tyres' cornering cap (tire.maxLateralAccel) would make
     * a bend take ages (at 100 km/h, 9 m/s² is a quarter turn in 5 s). With the wheel turned, this
     * spins the body towards a turn rate of `lateralAccel` / speed (at most `maxRate`) and turns the
     * car's motion with its nose: both at the centre of mass, so it adds no roll and can't tip the
     * car over. Fades in between `minSpeed` and `fullSpeed`; off with the handbrake (drifts stay).
     */
    cornering: {
        minSpeed: 9,             // m/s (~32 km/h)
        fullSpeed: 18,           // m/s (~65 km/h)
        lateralAccel: 13.5,       // m/s² of turning it allows at full lock
        maxRate: 0.8,            // rad/s
        spin: 3.5,               // rad/s² it may add to the turn rate
        follow: 4,               // per second: how fast the motion swings round to where the nose points
    },

    air: {
        downforce: 1.2,          // N per (m/s)^2, only with wheels on the ground
        groundAngularDamping: 0.5,
        airAngularDamping: 0.8,  // calmer rotation in the air → controllable jumps
        pitchTorque: 6500,       // N·m from throttle/brake while airborne
        yawTorque: 4500,         // N·m from steering while airborne
    },

    controls: {
        steerSpeed: 2.8,         // input units per second
        steerReturnSpeed: 6,
        throttleSpeed: 6,
    },

    /**
     * Engine sound (audio/AudioManager.ts). Every vehicle can shape the shared recording
     * (pitch, rev range, volume, tone) or point `url` at its own engine loop in public/.
     */
    sound: {
        url: 'audio/engine.mp3',
        /** Seconds of `url` to loop; loopEnd 0 = to the end of the file. */
        loopStart: 3.0,
        loopEnd: 9.8,
        idlePitch: 0.8,          // playback rate at idle (lower = deeper)
        pitchRange: 1.5,         // added to idlePitch at the redline (higher = screamier)
        volume: 1,               // × the normal engine level
        tone: 1,                 // × the low-pass cutoff (lower = muffled rumble, higher = raspy)
    },

    aero: { drag: 1.0 },         // N per (m/s)^2

    /** Seconds on its side/roof (and nearly stopped) before the "Flip upright" prompt appears. */
    flipPromptDelay: 1,

    /** Fuel tank (M6). Full throttle empties a full tank in ~6½ minutes; boost burns it much faster. */
    fuel: {
        capacity: 60,        // litres
        // A full tank lasts ~5 min of normal driving (~65% pedal), ~3.5 min flat out.
        idleBurn: 0.035,     // L/s with the engine just running
        throttleBurn: 0.25,  // L/s extra at full throttle (scales with the pedal)
        boostBurn: 0.5,      // L/s extra while boosting
    },

    /** How much punishment the truck takes (M6). Upgrades in M8 change these. */
    durability: {
        /**
         * A crash is measured by how much speed it took off the truck (m/s; 1 m/s = 3.6 km/h).
         * Below this nothing happens: bumps, kerbs, brushing a bush. ~9 km/h.
         */
        safeCrashSpeed: 2.5,
        /** Landings are softened by the suspension: falling slower than this is free (~2.5 m drop). */
        safeLandingSpeed: 7,
        /**
         * Health (0..1) lost per m/s above the safe speed. Hard impacts can wreck a car in a few hits:
         * a tree at 50 km/h ≈ 14%, at 100 km/h ≈ 30%, a 10 m drop ≈ 8%.
         */
        damagePerSpeed: 0.012,
        /** No single crash takes more than this. */
        maxDamagePerHit: 0.35,
        /** Share of all damage (crashes, claws, blasts, kills) that gets through; the Armour upgrade lowers it. */
        damageTaken: 1,
        /** Run-over damage multiplier: paid vehicles use tougher bodywork than the starter Drifter. */
        ramDamageTaken: 1.2,
    },
};

export type VehicleConfigType = typeof VehicleConfig;

/**
 * Tyre traction for every vehicle, on top of each one's own tyre tune (and upgrades).
 * Tuned so the tyres slide about 30% less than the original tune: less scrub and pushing wide in
 * fast corners, the same turn rate, and slides (handbrake, mud, rain) still happen.
 * - `sideSlip`: share of the sideways slide a tyre lets through each step (1 = as tuned, 0.7 = 30% less).
 * - `friction`: multiplier on tyre friction (μ): how hard a tyre can push before it lets go. It is
 *   also climbing grip: 1.1 lets the lighter cars flip backwards on 30° hills.
 * - `cap`: multiplier on the cornering cap. Raise it with care: the cap is what turns a too-hard
 *   corner into a slide instead of a rollover (1.3 nearly rolls the truck).
 * - `steerFalloff`: multiplier on each vehicle's `steering.speedFalloff`. At speed the wheels used to
 *   turn far past what the tyres can hold, so the fronts scrubbed sideways; this trims that.
 */
export const TractionConfig = {
    sideSlip: 0.7,
    friction: 1,
    cap: 1,
    steerFalloff: 1.8,
};

/** Getting out of the car: walking, the guns in your hands, and what zombies do to a person. */
export type FootGunId = 'm4' | 'pistol';

/**
 * Recoil, per shot. The view climbs (`climb`, radians) and drifts sideways at random (±`side`);
 * stop shooting and `recover` of the climb comes back down by itself. `punch` is a quick extra
 * jolt that springs straight back, `roll` a tilt of the view. The gun in your hands slides back
 * `back` (m) and its muzzle tips up `tilt` (radians). Bullets go within a cone: `spread.base`
 * when still, plus `perShot` for every shot fired in a row (up to `max`) and `moving` at a walk
 * (more running or in the air); the extra settles at `settle` per second.
 */
export interface GunRecoil {
    climb: number;
    side: number;
    recover: number;
    punch: number;
    roll: number;
    back: number;
    tilt: number;
    spread: { base: number; perShot: number; max: number; moving: number; settle: number };
}

export interface FootGun {
    id: FootGunId;
    name: string;
    model: string;
    /** Rounds in a full magazine. The M4 draws on the rifle ammo you carry; the pistol never runs out. */
    magazine: number;
    unlimited: boolean;
    /** Shots per second while the trigger is held. */
    fireRate: number;
    /** Bullets' worth of damage per hit (a zombie takes 2–3). */
    damage: number;
    range: number;
    reloadSeconds: number;
    /** What each shot does to your aim and the gun in your hands. */
    recoil: GunRecoil;
    /** How fast the "take it out" animation plays (1 = as made). */
    drawSpeed: number;
    /** Model units → metres, and where the eye and the muzzle are in the model (it faces +Z, +X is its left). */
    scale: number;
    eye: [number, number, number];
    muzzle: [number, number, number];
    /** The little scope: which part of the model it's mounted on, where its middle is, and its size (1 = 18 cm long). */
    scope: { on: string; at: [number, number, number]; size: number };
    /** The model's hand joints (wrist, and the roots of the middle, index and little fingers): where the third-person body holds it. */
    grips: Record<'left' | 'right', [string, string, string, string]>;
    /** Third person: the gun this much smaller than it looks up close, and the left hand cupped under the right one (its own is away from the gun). */
    inHand: { size: number; cupped: boolean };
}

export const FootGuns: Record<FootGunId, FootGun> = {
    m4: {
        id: 'm4', name: 'M4', model: 'models/hands/m4.glb', magazine: 30, unlimited: false,
        fireRate: 9, damage: 1, range: 90, reloadSeconds: 2.6, drawSpeed: 1.4,
        recoil: { climb: 0.0075, side: 0.0035, recover: 0.6, punch: 0.01, roll: 0.012, back: 0.035, tilt: 0.05,
            spread: { base: 0.003, perShot: 0.0045, max: 0.04, moving: 0.012, settle: 6 } },
        scale: 1, eye: [0.011, 1.539, -0.101], muzzle: [-0.06, 1.475, 0.64],
        scope: { on: 'Main_M4_D_0', at: [-0.06, 1.522, 0.24], size: 0.62 },
        grips: {
            left: ['LeftHand_028', 'LeftHandMiddle1_037', 'LeftHandIndex1_033', 'LeftHandPinky1_045'],
            right: ['RightHand_05', 'RightHandMiddle1_014', 'RightHandIndex1_010', 'RightHandPinky1_022'],
        },
        inHand: { size: 1, cupped: false },
    },
    pistol: {
        id: 'pistol', name: 'Pistol', model: 'models/hands/pistol.glb', magazine: 9, unlimited: true,
        fireRate: 3.2, damage: 1, range: 50, reloadSeconds: 1.6, drawSpeed: 2,
        recoil: { climb: 0.018, side: 0.004, recover: 0.85, punch: 0.03, roll: 0.02, back: 0.05, tilt: 0.16,
            spread: { base: 0.004, perShot: 0.012, max: 0.035, moving: 0.01, settle: 5 } },
        scale: 0.01, eye: [8, 20, -34], muzzle: [0, 11, 29],
        scope: { on: 'base_talon_0', at: [0, 11.1, 7], size: 0.6 },
        grips: {
            left: ['L_wrist_04', 'L_middle1_012', 'L_point1_08', 'L_pink1_021'],
            right: ['R_wrist_027', 'R_middle1_036', 'R_point1_032', 'R_pink1_045'],
        },
        inHand: { size: 0.78, cupped: true },
    },
};

/** The empty hands (both arms, no gun): public/models/hands/arms.glb, built by scripts/build-arms.mjs. */
export const BareHands = { model: 'models/hands/arms.glb', scale: 0.42 };

export const OnFootConfig = {
    walkSpeed: 3.6,
    /** Walking gets you away from a shambling zombie, but not from a running one (up to ~6 m/s, see zombieTypes.runSpeed): run. */
    runSpeed: 6.4,
    /** Guns away, running forward: you get faster and faster, up to this, over `sprintBuild` seconds. */
    sprintSpeed: 9.5,
    sprintBuild: 3.5,
    /** Stop, turn back or take a gun out and the sprint is gone this fast (s). */
    sprintFade: 0.4,
    /**
     * Third person: running to a side turns the view that way (radians per second), so a run can be
     * steered without the mouse. Not for `turnRest` seconds after you've looked around yourself.
     */
    runTurn: 1.6,
    turnRest: 0.6,
    /** How much wider the view gets at full sprint (degrees). */
    sprintFov: 10,
    /** Looking through the scope: how much closer things are, the seconds it takes to raise, how fast you still walk, and how much steadier the gun is. */
    scope: { zoom: 2, hold: 0.35, slow: 1.35, seconds: 0.16, walk: 0.55, spread: 0.3, recoil: 0.6 },
    acceleration: 12,
    /** Letting go of the keys stops you this fast (per second). */
    stopping: 20,
    jumpSpeed: 4.6,
    gravity: 14,
    /** The body: a capsule this wide and tall (m), and the eyes above the feet. */
    radius: 0.32,
    height: 1.8,
    eyeHeight: 1.6,
    /** Deepest water you can wade into (m above the feet). */
    wadeDepth: 1.1,
    fov: 70,
    /** The hands are drawn with their own, narrower view so they don't look stretched. */
    handsFov: 55,
    /** Getting out: the car must be slower than this (m/s). Getting in: this close to its side (m). */
    maxExitSpeed: 2.5,
    enterDistance: 2.2,
    /** Health lost per second to each zombie clawing at you, and to a crawler going off beside you. */
    clawPerSecond: 0.07,
    crawlerDamage: 0.55,
    /** Sitting in a car that won't start shelters you a little: this share of the harm gets through. */
    deadCarShelter: 0.5,
    /** Rival bullets: how much worse they are for a person than for a truck. */
    bulletFactor: 2,
    /** A crash or zombie attack that damages the vehicle also injures its occupant. */
    vehicleInjuryFactor: 0.65,
    /**
     * Get away from the zombies and health comes back at this rate (per second): nothing after you
     * within `healSafeDistance` (m), and not hurt for `healDelay` (s).
     */
    healDelay: 6,
    healSafeDistance: 30,
    healPerSecond: 0.05,
    /**
     * Hurt with less than `below` health left: time drops to `scale` for `seconds` (real ones), in
     * which you keep more of your speed than the zombies (`quick` ×), take only `harm` of the
     * damage and get a second wind (at least this much stamina). At most once every `every` seconds.
     * Alone only: friends' worlds can't slow down with yours.
     */
    nearDeath: { below: 0.25, scale: 0.3, seconds: 4, easeIn: 0.15, easeOut: 1.4, quick: 1.5, harm: 0.5, wind: 0.6, every: 30 },
    /** Below this much health you hear your heart. */
    heartbeatBelow: 0.4,
    stamina: {
        /** Seconds of running a full bar lasts; a full empty-handed sprint burns it this much faster. */
        runSeconds: 135,
        sprintCost: 1.5,
        /** After running, this long before it starts coming back (s); then empty → full, standing still and walking (s). */
        restDelay: 0.8,
        restSeconds: 10,
        walkRestSeconds: 18,
        /** Run dry, you can only walk until this much is back. */
        recoverTo: 0.25,
        /** Breathing is heard once stamina is below this while running, or this once you stop; at its loudest `breathRange` lower. */
        breathRunning: 0.5,
        breathResting: 0.7,
        breathRange: 0.35,
    },
    /** Third person: the crosshair is lined up with whatever is this near (m). */
    aimReach: 90,
    /** Touch screens: a shot this close to a zombie (radians) still counts, as thumbs aim roughly. */
    touchAimAssist: 0.1,
};

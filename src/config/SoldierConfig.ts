/** The player's body, seen in third person: how it stands, holds its guns, and where the camera goes. */
export const SoldierConfig = {
    /** Built by scripts/build-soldier.py. */
    model: 'models/soldier.glb',
    /** His falls: built by scripts/build-soldier-moves.mjs. */
    moves: 'models/soldier-moves.json',
    brightness: 1.25,
    /** How much he's lit up inside a car by day. */
    cabLight: 0.85,
    /** Shooting from the passenger's seat: how far out of the window he goes (m, m, radians). */
    leanOut: { hips: 0.2, up: 0.1, tilt: 0.5 },
    /** Arm bones (m) and the ankle's height: as in the model. */
    upperArm: 0.26,
    foreArm: 0.265,
    ankle: 0.115,
    /** Going further round than this (radians) counts as backwards. */
    backwardsFrom: 1.9,
    /** The hips turn into the way you're going, at most this far from where you look. */
    hipTurn: 1.0,
    /** Steps backwards and sideways are this much shorter. */
    shortSteps: 0.78,
    /** How fast the body turns round: to the way it's going, and to where you aim (per second). */
    turnToGo: 11,
    turnToAim: 24,
    /** Hands this far from the middle of a steering wheel (m). */
    wheelRadius: 0.19,
    /** Where the flashlight hangs on his belt, from the hips (m: left, up, ahead). */
    beltTorch: [0.13, 0.03, 0.165] as const,
    /** Leaning into the run: radians per m/s. */
    lean: 0.052,
    /** How far the chest turns side-on behind a rifle. */
    rifleStance: 0.42,
    /** Bigger drops or steps than this under a foot are ignored (m). */
    maxStep: 0.4,
    throwSeconds: 0.75,
    /** Until he's down and still (as long as the longest recorded fall). */
    fallSeconds: 1.4,
    /** Crouching: how far the hips come down (m) and the body leans forward (radians). Lying down: the hips' height off the ground (m). */
    squat: 0.36,
    squatLean: 0.36,
    proneHips: 0.17,
    /** Sliding: the hips' height, and how far he leans back (radians). */
    slideHips: 0.22,
    slideLean: 0.75,
    /** The gun comes up to the shoulder when you shoot, and stays up this long (s). */
    aimAfterShot: 1.6,
    /**
     * How each gun is held. `turn`: pitch, yaw, roll (radians; + is down, left, …); `at`: where its
     * back end goes, from the right shoulder (m: left, up, ahead).
     */
    hold: {
        m4: {
            aim: { turn: [0, 0, 0], at: [0.045, 0.04, 0.09] },
            low: { turn: [0.62, 0.42, 0], at: [0.03, -0.06, 0.1] },
            run: { turn: [-0.35, 0.95, 0.25], at: [0.02, -0.24, 0.16] },
        },
        pistol: {
            aim: { turn: [0, 0, 0], at: [0.17, 0.09, 0.42] },
            low: { turn: [0.75, 0.1, 0], at: [0.15, -0.2, 0.3] },
            run: { turn: [0.3, 0.35, 0], at: [0.1, -0.18, 0.26] },
        },
        /** `at` is the hand itself, and the weapon already points up out of it. */
        melee: {
            aim: { turn: [0, 0, 0], at: [-0.02, -0.06, 0.36] },
            low: { turn: [0.25, 0.1, 0.1], at: [-0.05, -0.27, 0.27] },
            run: { turn: [-0.1, 0.2, 0.1], at: [-0.04, -0.2, 0.26] },
        },
        /** A long one, in both hands across the body. */
        twoHands: {
            aim: { turn: [0.05, 0.45, -0.2], at: [0.12, -0.16, 0.34] },
            low: { turn: [0.3, 0.6, -0.3], at: [0.1, -0.3, 0.27] },
            run: { turn: [0, 0.6, -0.3], at: [0.08, -0.22, 0.27] },
        },
    },
    camera: {
        /** From the eyes: to the right, up, and back (m); and how much nearer while aiming. */
        right: 0.5,
        up: 0.12,
        back: 2.5,
        aimBack: 1.7,
        /** The passenger in a car: over it, and back this many times half its length. */
        ride: { right: 0, up: 1.3, back: 2.5, aimBack: 2.1 },
        /** Kept this far from walls. */
        margin: 0.22,
        /** How fast it comes back out after being pushed in by a wall (per second). */
        out: 4,
        /** Nearer than this to the head, the body is hidden. */
        hideNear: 0.75,
        /** Switching between the two views takes this long (s). */
        switchSeconds: 0.3,
        /** The gun never turns in to aim at anything nearer than this (m). */
        nearestAim: 1.5,
    },
};

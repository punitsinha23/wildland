import { MeleeWeapons, RAISED, type MeleeWeapon } from '@/config/MeleeConfig';
import { AMMO_FOR_KIND, type AmmoType } from '@/config/Ammo';
import { FoundWeapons, type FoundWeaponId, type PackWeapon } from '@/config/FoundWeapons';
/** Getting out of the car: walking, the guns in your hands, and what zombies do to a person. */

/** The ones you have to find in the world. */
export type FoundGunId = FoundWeaponId;
export type FootGunId = 'm4' | 'pistol' | FoundGunId;
export const FOUND_GUN_IDS = Object.keys(FoundWeapons) as readonly FoundGunId[];
/** Every gun, in the order you switch through them (friends' screens get a gun as its place in this list: only add at the end). */
export const FOOT_GUN_IDS: readonly FootGunId[] = ['m4', 'pistol', ...FOUND_GUN_IDS];
/** The found weapons that are swung, not fired: they have their own slot (see Firearms), not a box in the bag. */
export const MELEE_IDS = FOUND_GUN_IDS.filter((id) => FoundWeapons[id].kind === 'melee');
/** Anything that can be left on the ground and picked up again: all but the pistol, which stays with you. */
export type LooseGunId = Exclude<FootGunId, 'pistol'>;
export function isLooseGun(v: unknown): v is LooseGunId { return v === 'm4' || isFoundGun(v); }
export function isMelee(v: unknown): v is FoundGunId { return (MELEE_IDS as readonly unknown[]).includes(v); }
/** What everyone has on them from the start. */
export const FIRST_MELEE: FoundGunId = 'knife';
export function isFoundGun(v: unknown): v is FoundGunId { return (FOUND_GUN_IDS as readonly unknown[]).includes(v); }

/**
 * Recoil, per shot. The view climbs (`climb`, radians) and drifts sideways at random (±`side`);
 * stop shooting and `recover` of the climb comes back down by itself. `punch` is a quick extra
 * jolt that springs straight back, `roll` a tilt of the view. The gun in your hands slides back
 * `back` (m) and its muzzle tips up `tilt` (radians). Bullets go within a cone: `spread.base`
 * when still, plus `perShot` for every shot fired in a row (up to `max`) and `moving` at a walk
 * (more running or in the air); the extra settles at `settle` per second.
 */
/**
 * Sights. `iron`: down the gun's own sights. `dot` and `holo`: a red dot or a ring in a small window,
 * barely closer. `x2`…`x4`: a scope; `long`: a sniper's own scope (its zoom is the gun's).
 */
export type OpticKind = 'iron' | 'dot' | 'holo' | 'x2' | 'x3' | 'x4' | 'long';
export const Optics: Record<Exclude<OpticKind, 'long'>, { zoom: number; spread: number }> = {
    iron: { zoom: 1.25, spread: 0.5 },
    dot: { zoom: 1.35, spread: 0.4 },
    holo: { zoom: 1.5, spread: 0.35 },
    x2: { zoom: 2, spread: 0.3 },
    x3: { zoom: 3, spread: 0.22 },
    x4: { zoom: 4, spread: 0.15 },
};
const optic = (kind: Exclude<OpticKind, 'long'>) => ({ kind, ...Optics[kind] });

/**
 * A gun's sound: a recording of one shot, played `pitch` times as fast (lower: heavier), heard from
 * further off when `far`; then, `after` seconds later, a second one (a shotgun's pump, a bolt worked).
 */
export interface GunSound { cut: ShotCut; pitch?: number; far?: boolean; then?: { cut: ShotCut; after: number } }
export type ShotCut = 'rifle' | 'pistol' | 'ak47' | 'scar' | 'g36' | 'semi' | 'groza' | 'mg' | 'uzi' | 'smg' | 'handgun' | 'shotgun' | 'pump' | 'kar98k' | 'kar98kBolt' | 'sniper' | 'bolt';

/**
 * What one bullet's worth of a hit does to a zombie that lives through it: shoved back `push` m and
 * stopped for `stagger` s; and to one it kills: thrown `throw` m/s away and `lift` m/s up. `pierce`:
 * how many more zombies behind the first the bullet goes on through. `behead`: whatever it kills loses its head (or an arm).
 * `sever`: how well it takes arms and legs off, × its damage (none given: `zombies.limbs.sever`; 0: never).
 * `floors`: how often it knocks one that lives through it off its feet (0 … 1). `melee`: a blow, not a shot:
 * to the head it only hurts more, and never counts as a headshot. `blunt`: it can't kill: it beats them senseless, and
 * they get up again after a while, unless something sharp or a bullet finishes them.
 */
export interface ZombieHit { push: number; stagger: number; throw: number; lift: number; pierce?: number; behead?: boolean; sever?: number; floors?: number; melee?: boolean; blunt?: boolean }
export const DEFAULT_HIT: ZombieHit = { push: 0.25, stagger: 0.35, throw: 6, lift: 2.8 };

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
    /** Whose hands and moves it uses. */
    rig: 'm4' | 'pistol';
    /** Shots in a full magazine. Each shot takes `rounds` of its `ammo` kind (see Ammo); the pistol never runs out. */
    magazine: number;
    unlimited: boolean;
    rounds: number;
    /** The ammo it fires (null: none needed, the pistol and melee weapons). */
    ammo: AmmoType | null;
    /** Bullets in one shot (the shotgun). */
    pellets?: number;
    /** The shot (see AudioManager's CUTS), and whatever is heard after it. */
    sound: GunSound;
    /** What you look through when aiming: how much closer things get, and the share of the spread that's left. */
    optic: { kind: OpticKind; zoom: number; spread: number };
    /** A found weapon: where the middle of its grip goes in the hands' model, how it's turned there (radians) and how much bigger it's drawn. */
    at?: [number, number, number];
    turn?: [number, number, number];
    /** Melee: how it's swung, and where the hand is on it (model units). */
    swing?: MeleeWeapon;
    grip?: [number, number, number];
    size?: number;
    /** Swung, not fired: no ammo, no noise, and `range` is how far it reaches from the eyes. */
    melee?: boolean;
    /** Shots per second while the trigger is held. */
    fireRate: number;
    /** Damage per hit: 1 is an M4 bullet, and a zombie takes 4–6 of those in the body (see zombies.bulletsMin). */
    damage: number;
    range: number;
    reloadSeconds: number;
    /** What it does to a zombie (DEFAULT_HIT when not given). */
    hit?: ZombieHit;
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

const BaseGuns: Record<'m4' | 'pistol', FootGun> = {
    m4: {
        id: 'm4', name: 'M4', rig: 'm4', optic: optic('x2'), model: 'models/hands/m4.glb', magazine: 30, unlimited: false, rounds: 1, ammo: 'rifle', sound: { cut: 'rifle' },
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
        id: 'pistol', name: 'Pistol', rig: 'pistol', optic: optic('dot'), model: 'models/hands/pistol.glb', magazine: 9, unlimited: true, rounds: 0, ammo: null, sound: { cut: 'pistol' },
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

/** Where a found weapon's grip goes in the hands of the M4 and of the pistol (model units). */
/** (Melee weapons: `choke` further up the handle than that, see MeleeWeapons.) */
const IN_M4: [number, number, number] = [-0.06, 1.355, 0.042], IN_PISTOL: [number, number, number] = [0, -3, 0.5];

type Stats = Pick<FootGun, 'name' | 'magazine' | 'rounds' | 'fireRate' | 'damage' | 'range' | 'reloadSeconds' | 'sound' | 'recoil'> & Partial<Pick<FootGun, 'pellets' | 'hit'>> & {
    /** Its sights; a sniper's own scope: `long` with how much closer it brings things. */
    sight: Exclude<OpticKind, 'long'> | number;
    /** How much lower, further away and further right it's held, so it doesn't fill the screen (m). */
    view?: [number, number, number?];
};

/** A found weapon in borrowed hands: the M4's, or the pistol's for what's held in one hand. */
function found(id: FoundGunId, { view = [0.01, 0], sight: kind, ...stats }: Stats): FootGun {
    const pack: PackWeapon = FoundWeapons[id], melee = pack.kind === 'melee', size = pack.size ?? 1;
    const rig = melee || pack.kind === 'smg' || pack.kind === 'pistol' || id === 'sawnoff' ? 'pistol' : 'm4';
    const swing: MeleeWeapon | undefined = melee ? MeleeWeapons[id as keyof typeof MeleeWeapons] : undefined, down = (swing?.choke ?? 0) / BaseGuns[rig].scale;
    const b = BaseGuns[rig], hold = rig === 'm4' ? IN_M4 : IN_PISTOL;
    const at: [number, number, number] = [hold[0], hold[1] - down * Math.sin(RAISED), hold[2] - down * Math.cos(RAISED)];
    const [gx, gy] = pack.grip, sight = pack.sight ?? [gx, gy];
    // From the grip: cm in the pack → units in the hands' model.
    const out = (up: number, ahead: number): [number, number, number] => [at[0], at[1] + (up * size) / 100 / b.scale, at[2] + (ahead * size) / 100 / b.scale];
    return {
        ...b, ...stats, id, at, size, melee, unlimited: melee, swing, grip: hold,
        ammo: AMMO_FOR_KIND[pack.kind], rounds: melee ? 0 : 1, // one round of its own kind a shot
        optic: typeof kind === 'number' ? { kind: 'long', zoom: kind, spread: 0.02 } : optic(kind),
        turn: melee ? [-RAISED, 0, pack.flat ? Math.PI / 2 : 0] : [0, 0, 0],
        eye: [b.eye[0] + (view[2] ?? 0) / b.scale, b.eye[1] + view[0] / b.scale, b.eye[2] - view[1] / b.scale],
        muzzle: melee ? out(gx * 0.8, gx * 0.4) : out((pack.bore ?? gy) - gy, gx),
        scope: { ...b.scope, at: out(sight[1] - gy, gx - sight[0]), size: melee || pack.ownSight || typeof kind === 'number' || kind === 'iron' ? 0 : rig === 'pistol' ? 0.5 : 0.6 },
        inHand: { size: 1 / size, cupped: b.inHand.cupped && !melee },
    };
}

/** Recoil for a kind of gun, `k` times as strong (see GunRecoil). */
const kick = (k: number, spread: GunRecoil['spread'], o: Partial<GunRecoil> = {}): GunRecoil =>
    ({ climb: 0.0075 * k, side: 0.0035 * k, recover: 0.6, punch: 0.01 * k, roll: 0.011 * k, back: 0.03 * k, tilt: 0.045 * k, spread, ...o });
const RIFLE = { base: 0.004, perShot: 0.006, max: 0.05, moving: 0.014, settle: 6 };
const PISTOL = { base: 0.006, perShot: 0.012, max: 0.04, moving: 0.008, settle: 5 };
const SHOTGUN = { base: 0.055, perShot: 0.01, max: 0.08, moving: 0.008, settle: 5 };
const SNIPER = { base: 0.03, perShot: 0.02, max: 0.07, moving: 0.03, settle: 4 };
const ONE_SHOT = { recover: 0.85, back: 0.09, tilt: 0.15, roll: 0.03 };
/** The swing is all there is: nothing climbs, and it goes where you look. */
const SWING = kick(0, { base: 0, perShot: 0, max: 0, moving: 0, settle: 5 });
/** `rate`: swings per second. */
const melee = (name: string, damage: number, rate: number, range: number, hit: ZombieHit): Stats =>
    ({ name, damage, hit, fireRate: rate, range, magazine: 1, rounds: 0, reloadSeconds: 1, sound: { cut: 'pistol' }, recoil: SWING, view: [0.055, 0.06, 0.075], sight: 'iron' });

/** How the kinds of gun hit (see ZombieHit). */
const HITS = {
    /** Heavier rounds: a harder shove. */
    rifle: { push: 0.4, stagger: 0.45, throw: 6.5, lift: 3 },
    /** A stream of them: what it hits can't come on. */
    pinning: { push: 0.3, stagger: 0.7, throw: 6, lift: 2.8 },
    /** A marksman's round goes through one zombie into the next. */
    marksman: { push: 0.6, stagger: 0.6, throw: 7, lift: 3, pierce: 1, sever: 1 },
    /** A hand cannon: knocked off its feet, more often than not. */
    magnum: { push: 1.1, stagger: 1, throw: 8, lift: 3.1, floors: 0.55, sever: 1 },
    /** Per pellet: together they stop it dead, and take off what they hit. */
    buckshot: { push: 0.3, stagger: 0.5, throw: 9, lift: 3.2, floors: 0.12, sever: 1.4 },
    sniper: { push: 0.8, stagger: 0.8, throw: 8, lift: 3, pierce: 2, sever: 1.2 },
    /** Through a whole line of them, and what it kills comes apart. */
    antiMaterial: { push: 1.5, stagger: 1.2, throw: 9, lift: 2.6, pierce: 4, behead: true, sever: 2 },
    /** Short and hard: it reels, and now and then goes down. Nothing comes off. */
    knock: { melee: true, blunt: true, push: 0.6, stagger: 0.8, throw: 4.5, lift: 1.5, sever: 0, floors: 0.5 },
    rap: { melee: true, blunt: true, push: 0.35, stagger: 0.6, throw: 4, lift: 1.4, sever: 0, floors: 0.2 },
    /** Both hands and the whole body behind it: flat on its back. */
    swung: { melee: true, blunt: true, push: 1.8, stagger: 1.2, throw: 7.5, lift: 2.3, sever: 0, floors: 0.8 },
    spade: { melee: true, blunt: true, push: 1.4, stagger: 1, throw: 5.5, lift: 1.8, sever: 0, floors: 0.7 },
    knife: { melee: true, push: 0.15, stagger: 0.45, throw: 2, lift: 0.8, sever: 0.5 },
    /** Made for taking limbs off: an arm a stroke. */
    machete: { melee: true, push: 0.3, stagger: 0.6, throw: 2, lift: 0.8, sever: 1.5, behead: true },
    sword: { melee: true, push: 0.2, stagger: 0.6, throw: 2, lift: 0.8, sever: 2, behead: true },
    axe: { melee: true, push: 0.6, stagger: 0.9, throw: 2.5, lift: 0.8, sever: 2, behead: true },
    /** Straight in, up to the handle: it hurts more than it cuts. */
    pick: { melee: true, push: 0.3, stagger: 1.2, throw: 2, lift: 0.8, sever: 0.7, floors: 0.4 },
} satisfies Record<string, ZombieHit>;

const FOUND: Record<FoundGunId, Stats> = {
    // Assault rifles. The AK hits twice as hard as the M4, slower and harder to hold on target.
    ak47: { name: 'AK-47', sight: 'dot', magazine: 30, rounds: 1, fireRate: 7, damage: 1.7, range: 90, reloadSeconds: 2.8, sound: { cut: 'ak47' }, hit: HITS.rifle, recoil: kick(1.6, { ...RIFLE, perShot: 0.007 }) },
    an94: { name: 'AN-94', sight: 'x3', magazine: 30, rounds: 1, fireRate: 6, damage: 1.5, range: 110, reloadSeconds: 2.6, sound: { cut: 'ak47', pitch: 0.92 }, hit: HITS.rifle, recoil: kick(1.1, { ...RIFLE, base: 0.003, perShot: 0.004 }) },
    scarl: { name: 'SCAR-L', sight: 'holo', magazine: 30, rounds: 1, fireRate: 11, damage: 1.1, range: 100, reloadSeconds: 2.4, sound: { cut: 'scar' }, recoil: kick(0.9, { ...RIFLE, perShot: 0.004 }), view: [0.035, 0.01] },
    g36: { name: 'G36', sight: 'x3', magazine: 30, rounds: 1, fireRate: 9.5, damage: 1, range: 130, reloadSeconds: 2.3, sound: { cut: 'g36' }, recoil: kick(0.6, { ...RIFLE, base: 0.002, perShot: 0.002 }), view: [0.055, 0.04] },
    m14: { name: 'M14', sight: 'x4', magazine: 20, rounds: 1, fireRate: 3.5, damage: 3, range: 170, reloadSeconds: 2.8, sound: { cut: 'semi', pitch: 0.82, far: true }, hit: HITS.marksman, recoil: kick(2.4, { ...RIFLE, base: 0.002, perShot: 0.01 }) },
    groza: { name: 'Groza', sight: 'holo', magazine: 30, rounds: 1, fireRate: 10, damage: 1.4, range: 60, reloadSeconds: 3, sound: { cut: 'groza' }, hit: HITS.pinning, recoil: kick(1.8, { ...RIFLE, base: 0.007 }), view: [0.075, 0.07, 0.02] },
    m249: { name: 'M249', sight: 'holo', magazine: 100, rounds: 1, fireRate: 11, damage: 1.5, range: 100, reloadSeconds: 5.5, sound: { cut: 'mg', far: true }, hit: HITS.pinning, recoil: kick(1.5, { ...RIFLE, base: 0.012, moving: 0.035, max: 0.07 }), view: [0.04, 0.03] },
    // Empties itself in two seconds: close up only.
    uzi: { name: 'Mini Uzi', sight: 'dot', magazine: 32, rounds: 1, fireRate: 15, damage: 0.7, range: 45, reloadSeconds: 1.7, sound: { cut: 'uzi' }, recoil: kick(0.85, { base: 0.012, perShot: 0.005, max: 0.06, moving: 0.006, settle: 7 }), view: [0.035, 0.07] },
    // Pistols: quick to reload and steady on the move.
    g18: { name: 'Glock 18', sight: 'dot', magazine: 17, rounds: 1, fireRate: 13, damage: 0.8, range: 40, reloadSeconds: 1.4, sound: { cut: 'smg', pitch: 1.1 }, recoil: kick(1.1, { ...PISTOL, base: 0.01, perShot: 0.006 }) },
    m9: { name: 'M9', sight: 'iron', magazine: 15, rounds: 1, fireRate: 4.5, damage: 1.4, range: 60, reloadSeconds: 1.5, sound: { cut: 'semi', pitch: 1.12 }, recoil: kick(2, PISTOL, { recover: 0.85 }) },
    deagle: { name: 'Desert Eagle', sight: 'holo', magazine: 7, rounds: 1, fireRate: 2.6, damage: 3.2, range: 70, reloadSeconds: 1.7, sound: { cut: 'handgun', pitch: 0.85, far: true }, hit: HITS.magnum, recoil: kick(4.5, PISTOL, { ...ONE_SHOT, back: 0.06, tilt: 0.26 }) },
    revolver: { name: 'Revolver', sight: 'iron', magazine: 6, rounds: 1, fireRate: 2, damage: 4, range: 80, reloadSeconds: 2.8, sound: { cut: 'handgun', pitch: 0.75, far: true }, hit: HITS.magnum, recoil: kick(5, PISTOL, { ...ONE_SHOT, back: 0.06, tilt: 0.3 }) },
    // A handful of pellets: clears what's in front of you, useless across a field.
    shotgun: { name: 'M1014 shotgun', sight: 'holo', magazine: 7, rounds: 1, pellets: 8, fireRate: 1.8, damage: 1.1, range: 28, reloadSeconds: 3, sound: { cut: 'shotgun', far: true, then: { cut: 'pump', after: 0.32 } }, hit: HITS.buckshot, recoil: kick(5.5, SHOTGUN, ONE_SHOT), view: [0.015, 0] },
    sawnoff: { name: 'Sawn-off', sight: 'iron', magazine: 2, rounds: 1, pellets: 12, fireRate: 4, damage: 0.8, range: 14, reloadSeconds: 1.8, sound: { cut: 'shotgun', pitch: 0.9, far: true }, hit: { ...HITS.buckshot, throw: 10, lift: 3 }, recoil: kick(6.5, { ...SHOTGUN, base: 0.1, max: 0.13 }, ONE_SHOT), view: [0.02, 0.04] },
    // One careful shot at a time, from far away and through its scope.
    kar98k: { name: 'Kar98k', magazine: 5, rounds: 1, fireRate: 0.9, damage: 5, range: 220, reloadSeconds: 3, sound: { cut: 'kar98k', far: true, then: { cut: 'kar98kBolt', after: 0.45 } }, sight: 3.5, hit: HITS.sniper, recoil: kick(6, SNIPER, ONE_SHOT), view: [0.025, 0.03] },
    m24: { name: 'M24', magazine: 5, rounds: 1, fireRate: 1.1, damage: 5.5, range: 240, reloadSeconds: 2.9, sound: { cut: 'sniper', pitch: 1.06, far: true, then: { cut: 'bolt', after: 0.4 } }, sight: 4, hit: HITS.sniper, recoil: kick(6, SNIPER, ONE_SHOT), view: [0.06, 0.05] },
    sniper: { name: 'AWM sniper', magazine: 5, rounds: 1, fireRate: 0.8, damage: 8, range: 280, reloadSeconds: 3.2, sound: { cut: 'sniper', far: true, then: { cut: 'bolt', after: 0.45 } }, sight: 5, hit: { ...HITS.sniper, pierce: 3 }, recoil: kick(6.5, SNIPER, ONE_SHOT), view: [0.025, 0.03] },
    m82b: { name: 'M82 Barrett', magazine: 10, rounds: 1, fireRate: 1.3, damage: 12, range: 320, reloadSeconds: 4, sound: { cut: 'sniper', pitch: 0.8, far: true }, sight: 6, hit: HITS.antiMaterial, recoil: kick(8, SNIPER, ONE_SHOT), view: [0.07, 0.07] },
    // Blades are quick, heavy things slow; long ones keep them off you.
    // Sharp ones kill (hits in the body: knife 3–4, kitchen knife 4–5, machete 2–3, katana 2, pickaxe 1, fire axe 1–2);
    // blunt ones only knock out (bat, hammer and shovel 2–3, pan 3–4, baton 4–5), and often floor it before that.
    knife: melee('Combat knife', 1.6, 3, 2.1, HITS.knife),
    kitchenknife: melee('Kitchen knife', 1.3, 2.5, 2.2, HITS.knife),
    machete: melee('Machete', 2.3, 2.1, 2.4, HITS.machete),
    katana: melee('Katana', 3.1, 2, 2.8, HITS.sword),
    bat: melee('Baseball bat', 2.3, 1.6, 2.6, HITS.swung),
    hammer: melee('Hammer', 2.5, 1.9, 2.1, HITS.knock),
    baton: melee('Police baton', 1.2, 3, 2.4, HITS.rap),
    pan: melee('Frying pan', 1.8, 1.8, 2.3, HITS.knock),
    shovel: melee('Shovel', 2.7, 1.5, 2.8, HITS.spade),
    pickaxe: melee('Pickaxe', 6.5, 1, 2.5, HITS.pick),
    fireaxe: melee('Fire axe', 4.6, 1.3, 2.6, HITS.axe),
};
export const FootGuns = { ...BaseGuns, ...Object.fromEntries(FOUND_GUN_IDS.map((id) => [id, found(id, FOUND[id])])) } as Record<FootGunId, FootGun>;
/** The found weapons' own models, one node each. */
export const FOUND_GUNS_MODEL = 'models/hands/found.glb';

/** The empty hands (both arms, no gun): public/models/hands/arms.glb, built by scripts/build-arms.mjs. */
export const BareHands = { model: 'models/hands/arms.glb', scale: 0.42 };

export const OnFootConfig = {
    /** The most you can have on you: guns (the pistol and the M4 count) and melee weapons. */
    carry: { guns: 3, melee: 3 },
    /** A worn-out melee weapon does this much less damage just before it breaks (share), and you're warned when this much of it is left. */
    wear: { weaker: 0.45, warn: 0.25 },
    /** Melee: how far off the crosshair (radians) a swing still catches a zombie (how it's swung: see MeleeConfig). */
    melee: { reachAside: 0.45 },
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
    /**
     * The mouse wheel through a scope: each notch adds or takes `step` of the optic's own magnification
     * (an x4 goes from 2 to 6), up to `steps` notches either way; it settles in about 1/`ease` s.
     * Not looking through one, a notch switches gun, at most one every `switchEvery` s.
     */
    wheel: { step: 0.25, steps: 2, ease: 14, switchEvery: 0.2 },
    acceleration: 12,
    /** Letting go of the keys stops you this fast (per second). */
    stopping: 20,
    jumpSpeed: 4.6,
    gravity: 14,
    /** The body: a capsule this wide and tall (m), and the eyes above the feet. */
    radius: 0.32,
    height: 1.8,
    eyeHeight: 1.6,
    /**
     * Crouching and lying down: how tall the body is then (m), where the eyes are, and how fast you
     * go (no running). The eyes get there in about 1/`settle` s.
     */
    crouch: { height: 1.15, eye: 1.02, speed: 1.9 },
    prone: { height: 0.66, eye: 0.36, speed: 0.75 },
    settle: 9,
    /**
     * Sliding, out of a run: feet first and low, the way you were going. Starts at `boost` × your speed
     * (at least a run's, at most `fastest` m/s) and loses `slows` of it over `seconds`; then `rest` s
     * before the next. It takes `wind` of your stamina. Zombies can't hang on to you, and only `harm` of
     * their clawing gets through. You must be moving at `from` m/s to start one.
     */
    slide: { height: 0.95, eye: 0.72, boost: 1.25, fastest: 11, slows: 0.7, seconds: 0.95, rest: 0.6, wind: 0.04, harm: 0.3, from: 2, tilt: 0.07 },
    /**
     * Lakes and rivers. Deeper than `swimDepth` (m) you float with your eyes `eyes` m above the water and swim
     * at `speed` (`fast` with the run key) m/s; you can stand again below `standDepth`. Wading slows you to
     * `wade` of your pace. `breathSeconds`: how long you last out of your depth (`hardCost` times as fast
     * swimming hard); after that the water kills a healthy player in `drownSeconds`. Out of it, your breath
     * is back in `restSeconds`. Below `warn` (0..1) you're told to get out.
     */
    water: { swimDepth: 1.38, standDepth: 1.25, eyes: 0.22, speed: 2.1, fast: 3.1, wade: 0.5, breathSeconds: 30, hardCost: 1.35, drownSeconds: 9, restSeconds: 6, warn: 0.35 },
    fov: 70,
    /**
     * First person: how the head moves on top of where you look (radians; see HeadMotion). Turning, it
     * leans `lean` and trails `trail` per rad/s, up to the max, on a spring that overshoots; `strafe`: lean
     * per m/s sideways; `landing`: how hard it nods. `step`: per footstep, `side` in m. Looking through
     * the sights leaves `aimed` of it. `blur`: seconds of the turn smeared at the sides; `sprintBlur`: 0…1 at full sprint.
     */
    head: {
        lean: 0.008, maxLean: 0.032, trail: 0.0035, maxTrail: 0.012, strafe: 0.0022, landing: 0.45,
        stiffness: 130, damping: 8, breath: 0.0022, step: { nod: 0.0022, roll: 0.0055, side: 0.014 },
        aimed: 0.15, blur: 0.008, sprintBlur: 0.2,
        /** A full gust from the side leans you over by `lean`, and shakes the view by `buffet`; a shiver in the cold (radians). */
        wind: { lean: 0.022, buffet: 0.0026, shiver: 0.0012 },
    },
    /** Free look: comes back this fast when let go (per second); how far up or down (radians), and how far round in first person. */
    freeLook: { back: 14, up: 1.3, neck: 2.6 },
    /** The hands are drawn with their own, narrower view so they don't look stretched. */
    handsFov: 55,
    /** Getting out: the car must be slower than this (m/s). Getting in: this close to its side (m). */
    maxExitSpeed: 2.5,
    enterDistance: 2.2,
    /** Health lost per second to each zombie clawing at you, and to a crawler going off beside you. */
    clawPerSecond: 0.07,
    crawlerDamage: 0.55,
    /**
     * Zombies clawing at you hold on: you keep 1 / (1 + `perZombie` × how many) of your speed (never
     * less than `least`), and every so often one tugs you back towards it (m/s).
     */
    held: { perZombie: 0.6, least: 0.25, tug: 1.6 },
    /** A dog's bite in your leg: your speed drops by `slow` and comes back over `seconds`. The Brute's blow does `blow` of that. */
    bitten: { slow: 0.55, seconds: 1.8, blow: 0.7 },
    /** Share of all harm to you on foot that gets through (the Toughness upgrade lowers it). */
    damageTaken: 1,
    /** Reloads take this many times as long (the Quick hands upgrade lowers it). */
    reloadTime: 1,
    /** Sitting in a car that won't start shelters you a little: this share of the harm gets through. */
    deadCarShelter: 0.5,
    /** Rival bullets: how much worse they are for a person than for a truck. */
    bulletFactor: 2,
    /** A crash or zombie attack that damages the vehicle also injures its occupant. */
    vehicleInjuryFactor: 0.65,
    /** A crash the car survives never kills you: it leaves at least this much health (0..1). */
    crashLeaves: 0.1,
    /**
     * Get away from the zombies and health comes back at this rate (per second): nothing after you
     * within `healSafeDistance` (m), and not hurt for `healDelay` (s).
     */
    healDelay: 6,
    /** Health lost per second (0..1) right up against a fire. */
    firePerSecond: 0.16,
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

import * as THREE from 'three';
import { RAISED, type MeleeKey, type MeleeWeapon } from '@/config/MeleeConfig';

/** Its tip and its edge, held at rest. */
const TIP = new THREE.Vector3(0, Math.sin(RAISED), Math.cos(RAISED)), EDGE = new THREE.Vector3(0, -Math.cos(RAISED), Math.sin(RAISED));

/** Where a swing is: the hand (see MeleeKey), the weapon's turn from how it's held at rest, the body's, and how much of it all shows (0: at rest … 1). */
export interface MeleePose { hand: THREE.Vector3; eye: THREE.Vector3; turn: THREE.Quaternion; twist: number; bend: number; on: number }

/** A new blow after this long (s) starts the moves from the first again. */
const AGAIN = 0.55;

/** How long a swing takes (s) with a weapon that swings `rate` times a second at most. */
export function swingSeconds(weapon: MeleeWeapon, rate: number): number { return Math.min(weapon.seconds, 1 / rate); }

/** One pair of hands swinging: which of the weapon's moves, and how far through it. */
export class MeleeSwing {
    private step = 0;
    private t = 1;
    private seconds = 0.5;
    private stuck = 0;
    private idle = Infinity;
    private weapon: MeleeWeapon | null = null;
    readonly pose: MeleePose = { hand: new THREE.Vector3(), eye: new THREE.Vector3(), turn: new THREE.Quaternion(), twist: 0, bend: 0, on: 0 };

    get swinging(): boolean { return this.t < 1; }

    start(weapon: MeleeWeapon, rate: number): void {
        this.step = weapon === this.weapon && this.idle < AGAIN ? (this.step + 1) % weapon.moves.length : 0;
        this.weapon = weapon;
        this.seconds = swingSeconds(weapon, rate);
        this.t = this.idle = this.stuck = 0;
    }

    /** It hit something: it stays there a moment. */
    hit(): void { if (this.weapon && this.swinging) this.stuck = this.weapon.pause; }

    stop(): void { this.t = 1; this.idle = Infinity; this.pose.on = 0; }

    update(dt: number): MeleePose {
        if (this.t >= 1) this.idle += dt;
        else {
            const wait = Math.min(this.stuck, dt);
            this.stuck -= wait;
            this.t = Math.min(1, this.t + (dt - wait) / this.seconds);
        }
        if (this.weapon && this.t < 1) poseAt(this.weapon, this.step, this.t, this.pose); else this.pose.on = 0;
        return this.pose;
    }
}

const S = THREE.MathUtils.smoothstep;
const _a = new THREE.Quaternion(), _b = new THREE.Quaternion(), _rest = new THREE.Quaternion(), _m = new THREE.Matrix4(), _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();

/** Move `step` of a weapon, `t` (0 … 1) of the way through. */
export function poseAt(weapon: MeleeWeapon, step: number, t: number, out: MeleePose): MeleePose {
    const { moves, lands } = weapon, keys = moves[step % moves.length].keys, first = keys[0], last = keys[keys.length - 1];
    out.on = t < first.t ? S(t, 0, first.t) : 1 - S(t, last.t, 1);
    let i = 0;
    while (i < keys.length - 2 && t > keys[i + 1].t) i++;
    const from = keys[i], to = keys[i + 1], k = THREE.MathUtils.clamp((t - from.t) / (to.t - from.t), 0, 1);
    // It gathers speed out of the wind-up, goes through what it hits, and slows down after.
    const ease = to.t > lands ? 1 - (1 - k) ** 1.7 : i === 0 ? k ** 1.6 : k;
    mix(out.hand, from.hand, to.hand, ease);
    mix(out.eye, from.eye, to.eye, ease);
    out.turn.slerpQuaternions(turnOf(from, _a), turnOf(to, _b), ease);
    out.twist = (from.twist + (to.twist - from.twist) * ease) * out.on;
    out.bend = (from.bend + (to.bend - from.bend) * ease) * out.on;
    return out;
}

function mix(out: THREE.Vector3, a: readonly number[], b: readonly number[], k: number): void {
    out.set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
}

/** From how it's held at rest (third person) to this blade and edge. */
export function turnOf(key: Pick<MeleeKey, 'blade' | 'edge'>, out: THREE.Quaternion): THREE.Quaternion {
    return frame(_x.set(...key.blade), _y.set(...key.edge), out).multiply(frame(_x.copy(TIP), _y.copy(EDGE), _rest).invert());
}

/** `along` as x, `side` (as near as it can be) as y. */
function frame(along: THREE.Vector3, side: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    along.normalize();
    side.addScaledVector(along, -side.dot(along)).normalize();
    return out.setFromRotationMatrix(_m.makeBasis(along, side, _z.crossVectors(along, side)));
}

/** The way from the hand to the tip, at rest. */
export const REST_TIP: Readonly<THREE.Vector3> = TIP;

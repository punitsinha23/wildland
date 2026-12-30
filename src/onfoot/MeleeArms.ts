import * as THREE from 'three';
import type { MeleeWeapon } from '@/config/MeleeConfig';
import { grasp } from '@/onfoot/Grasp';
import { REST_TIP, turnOf, type MeleePose } from '@/onfoot/MeleeMoves';

type Limb = { arm: THREE.Object3D; elbow: THREE.Object3D; wrist: THREE.Object3D };
/** A joint and where it is when ready (in the model's root). */
interface Joint { bone: THREE.Object3D; at: THREE.Matrix4 }
interface Arm { arm: Joint; elbow: Joint; wrist: Joint; upper: number; fore: number; from: THREE.Vector3 }

/**
 * First person: the two arms of the pistol's hands, swinging a melee weapon. The artists' clips have
 * no such moves, so the joints are placed here each frame: the hand and the weapon in it where the
 * swing has them, the forearm coming from an elbow out of view. With both hands on it, the left hand
 * is the right one mirrored, further down the handle.
 *
 * All in the space of the rig's root: to his left, up, ahead, in the model's own units.
 */
export class MeleeArms {
    private right: Arm;
    private left: Arm;
    private weapon: Joint;
    private grip: THREE.Vector3;
    private eye: THREE.Vector3;
    private unit: number;
    private root: THREE.Object3D;
    private leftGrip: THREE.Matrix4 | null = null;
    /** The way from the right wrist to its knuckles as it holds the weapon (the left one is the mirror of it), and where the left fist is on the handle. */
    private along = new THREE.Vector3();
    private leftAlong = new THREE.Vector3();
    private leftHold = new THREE.Vector3();
    /** How far the left hand is on the handle (0: out of view … 1). */
    private both = 0;
    private hand = new THREE.Vector3();
    private turn = new THREE.Quaternion();
    private rest: { hand: THREE.Vector3; turn: THREE.Quaternion };

    /** `root` in its ready pose; `grip`: where the hand holds it, `eye`: the camera (model units); `scale`: model units → m. */
    constructor(root: THREE.Object3D, weapon: THREE.Object3D, grip: THREE.Vector3, eye: THREE.Vector3, scale: number, def: MeleeWeapon) {
        this.root = root;
        this.grip = grip;
        this.eye = eye;
        this.unit = 1 / scale;
        root.updateWorldMatrix(true, true);
        const home = root.matrixWorld.clone().invert();
        const joint = (bone: THREE.Object3D): Joint => ({ bone, at: new THREE.Matrix4().multiplyMatrices(home, bone.matrixWorld) });
        const limb = (side: 'L' | 'R'): Limb => ({ arm: find(root, `${side}_arm_`), elbow: find(root, `${side}_elbow_`), wrist: find(root, `${side}_wrist_`) });
        const arm = (l: Limb, from: THREE.Vector3): Arm => {
            const [a, e, w] = [joint(l.arm), joint(l.elbow), joint(l.wrist)], p = (j: Joint) => new THREE.Vector3().setFromMatrixPosition(j.at);
            return { arm: a, elbow: e, wrist: w, upper: p(a).distanceTo(p(e)), fore: p(e).distanceTo(p(w)), from: from.multiplyScalar(this.unit).add(eye) };
        };
        // Where the elbows are, from the eyes (m).
        this.right = arm(limb('R'), new THREE.Vector3(-0.42, -0.44, -0.06));
        this.left = arm(limb('L'), new THREE.Vector3(0.34, -0.52, -0.02));
        this.weapon = joint(weapon);
        const knuckle = joint(find(root, 'R_middle1_'));
        this.along.setFromMatrixPosition(knuckle.at).sub(_p.setFromMatrixPosition(this.right.wrist.at)).normalize();
        this.leftAlong.copy(this.along).setX(-this.along.x);
        this.rest = { hand: new THREE.Vector3(...def.rest.eye), turn: turnOf({ blade: def.rest.blade, edge: [0, -1, 0] }, new THREE.Quaternion()) };
        if (def.left === undefined) return;
        this.leftHold.copy(grip).addScaledVector(REST_TIP as THREE.Vector3, -def.left * this.unit);
        // The right hand mirrored in the plane of the weapon, and down the handle.
        const mirror = new THREE.Matrix4().makeTranslation(2 * grip.x, 0, 0).multiply(FLIP);
        this.leftGrip = new THREE.Matrix4().makeTranslation(new THREE.Vector3().copy(REST_TIP as THREE.Vector3).multiplyScalar(-def.left * this.unit))
            .multiply(mirror).multiply(this.right.wrist.at).multiply(FLIP);
        const fingers = (o: THREE.Object3D, path: number[], to: Map<string, THREE.Object3D>) => o.children.forEach((c, i) => { to.set([...path, i].join(), c); fingers(c, [...path, i], to); });
        const mine = new Map<string, THREE.Object3D>(), others = new Map<string, THREE.Object3D>();
        fingers(this.left.wrist.bone, [], mine);
        fingers(this.right.wrist.bone, [], others);
        for (const [k, o] of others) { const { x, y, z, w } = o.quaternion; mine.get(k)?.quaternion.set(x, -y, -z, w); }
    }

    /** `free`: the left hand has something else to do (the flashlight). */
    update(dt: number, pose: MeleePose, free: boolean): void {
        const { rest, unit, eye, grip } = this;
        this.both += ((this.leftGrip && !free ? 1 : 0) - this.both) * Math.min(1, dt * 12);
        this.hand.lerpVectors(rest.hand, pose.eye, pose.on).multiplyScalar(unit).add(eye);
        this.turn.slerpQuaternions(rest.turn, pose.turn, pose.on);
        // From where the weapon is when ready to where it is now, about the hand.
        const move = _move.compose(this.hand, this.turn, ONE).multiply(_m.makeTranslation(-grip.x, -grip.y, -grip.z));
        this.place(this.right, this.fist(this.right, this.along, this.grip, move, this.right.wrist.at));
        set(this.weapon.bone, _m.multiplyMatrices(move, this.weapon.at), this.root);
        if (!this.leftGrip) return;
        this.fist(this.left, this.leftAlong, this.leftHold, move, this.leftGrip);
        if (this.both < 0.99) {
            // On its way to the handle, or away from it.
            _p.setFromMatrixPosition(_wrist).lerp(_q.setFromMatrixPosition(this.left.wrist.at), 1 - this.both);
            _wrist.setPosition(_p);
        }
        this.place(this.left, _wrist);
    }

    /** Where the wrist goes so its fist is round the handle and in line with its arm. `hold`, `wrist`: the fist and the wrist as they gripped it; `move`: the weapon from there to where it is now. */
    private fist(a: Arm, along: THREE.Vector3, hold: THREE.Vector3, move: THREE.Matrix4, wrist: THREE.Matrix4): THREE.Matrix4 {
        const now = _d.copy(hold).applyMatrix4(move);
        grasp(along, REST_TIP as THREE.Vector3, this.turn, _e.copy(now).sub(a.from).normalize(), _qa);
        return _wrist.compose(now, _qa, ONE).multiply(_m.makeTranslation(-hold.x, -hold.y, -hold.z)).multiply(wrist);
    }

    /** The arm with its wrist here. The forearm shares the wrist's twist. */
    private place(a: Arm, wrist: THREE.Matrix4): void {
        const w = _w.setFromMatrixPosition(wrist), out = _d.copy(a.from).sub(w).normalize();
        const elbow = _e.copy(w).addScaledVector(out, a.fore);
        const bone = (j: Joint, at: THREE.Vector3, was: THREE.Vector3, dir: THREE.Vector3, twist: number) => {
            _qa.setFromUnitVectors(was.normalize(), dir);
            if (twist) _qa.premultiply(_qb.setFromAxisAngle(dir, twist));
            set(j.bone, _m.compose(at, _qa.multiply(_qb.setFromRotationMatrix(j.at)), ONE), this.root);
        };
        const wristWas = _p.setFromMatrixPosition(a.wrist.at), elbowWas = _q.setFromMatrixPosition(a.elbow.at), armWas = _r.setFromMatrixPosition(a.arm.at);
        const foreWas = wristWas.sub(elbowWas).clone(), upperWas = elbowWas.sub(armWas).clone(), ahead = out.clone().negate();
        // How far the hand is turned about the forearm, beyond what the forearm's own swing brings.
        const own = new THREE.Quaternion().setFromUnitVectors(foreWas.clone().normalize(), ahead).multiply(_qb.setFromRotationMatrix(a.wrist.at));
        const extra = new THREE.Quaternion().setFromRotationMatrix(wrist).multiply(own.invert());
        let twist = 2 * Math.atan2(extra.x * ahead.x + extra.y * ahead.y + extra.z * ahead.z, extra.w);
        twist = Math.atan2(Math.sin(twist), Math.cos(twist));
        const up = _d.set(ahead.x * 0.3, 0.75, ahead.z).normalize().clone(); // the upper arm: out of view behind
        bone(a.arm, elbow.clone().addScaledVector(up, -a.upper), upperWas, up, 0);
        bone(a.elbow, elbow.clone(), foreWas, ahead, twist * 0.6);
        set(a.wrist.bone, wrist, this.root);
    }
}

/** Put a joint where `at` says, in the space of `root` (its parents are where they should be already). */
function set(bone: THREE.Object3D, at: THREE.Matrix4, root: THREE.Object3D): void {
    _parent.identity();
    for (let p = bone.parent; p && p !== root; p = p.parent) _parent.premultiply(p.matrix);
    _parent.invert().multiply(at).decompose(bone.position, bone.quaternion, bone.scale);
    bone.updateMatrix();
}

function find(root: THREE.Object3D, start: string): THREE.Object3D {
    let found: THREE.Object3D | null = null;
    root.traverse((o) => { if (!found && o.name.startsWith(start)) found = o; });
    if (!found) throw new Error(`no "${start}" joint`);
    return found;
}

const FLIP = new THREE.Matrix4().makeScale(-1, 1, 1), ONE = new THREE.Vector3(1, 1, 1);
const _m = new THREE.Matrix4(), _move = new THREE.Matrix4(), _wrist = new THREE.Matrix4(), _parent = new THREE.Matrix4();
const _p = new THREE.Vector3(), _q = new THREE.Vector3(), _r = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3(), _e = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();

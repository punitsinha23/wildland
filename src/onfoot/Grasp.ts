import * as THREE from 'three';

/** The handle lies across the fist at no less and no more than this from the way the hand points (radians): beyond it, the wrist gives. */
const LEAST = 0.65, MOST = 2;
/** How much a fist would rather stay turned as it took hold, against following the arm. */
const HABIT = 0.7;

/**
 * How a hand is turned round a handle. A fist follows its forearm, and the handle turns in it: were the
 * hand fixed to the weapon, a blade pointing ahead would bend the wrist straight down.
 *
 * `along0` and `handle0`: the way from the wrist to the knuckles, and up the handle, as it was gripped (unit
 * length). `held`: how the weapon is turned from there now; `fore`: the way the forearm points (unit length).
 * Returns how the hand is turned from how it gripped, about the point where it holds the handle.
 */
export function grasp(along0: THREE.Vector3, handle0: THREE.Vector3, held: THREE.Quaternion, fore: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    const handle = _handle.copy(handle0).applyQuaternion(held);
    // Which side of the handle the hand comes from: the arm's, and when the two are in line, as it was gripped.
    const side = _side.copy(fore).addScaledVector(handle, -fore.dot(handle));
    _along.copy(along0).applyQuaternion(held);
    side.addScaledVector(_along.addScaledVector(handle, -_along.dot(handle)).normalize(), HABIT).normalize();
    const angle = THREE.MathUtils.clamp(fore.angleTo(handle), LEAST, MOST);
    _along.copy(handle).multiplyScalar(Math.cos(angle)).addScaledVector(side, Math.sin(angle));
    return frame(_along, handle, out).multiply(frame(along0, handle0, _q).invert());
}

/** `x` as x, `y` (as near as it can be) as y. */
function frame(x: THREE.Vector3, y: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    _x.copy(x).normalize();
    _y.copy(y).addScaledVector(_x, -y.dot(_x)).normalize();
    return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z.crossVectors(_x, _y)));
}

const _handle = new THREE.Vector3(), _side = new THREE.Vector3(), _along = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion();

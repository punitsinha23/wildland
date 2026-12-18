import * as THREE from 'three';
import { SoldierConfig } from '@/config/SoldierConfig';

/** How far something solid is from `from` along `dir`, if nearer than `reach`. */
export type Cast = (from: THREE.Vector3, dir: THREE.Vector3, reach: number) => number | null;

/** Where the camera goes from the eyes: right, up, and back (nearer while aiming). */
export interface CameraArm { right: number; up: number; back: number; aimBack: number }

/**
 * Third person on foot: takes the camera from the eyes (where the walker has just put it) back over
 * the right shoulder, looking the same way. Anything solid in between brings it nearer; raising the
 * scope brings it all the way to the eyes.
 */
export class ShoulderCam {
    /** The player's eyes this frame (RENDER space). */
    readonly eye = new THREE.Vector3();
    /** How far behind the eyes the camera is (m). */
    distance = 0;
    /** 0 at the eyes … 1 all the way back. */
    private out = 0;
    private room = 1;
    private aim = 0;

    /** The body is in view (otherwise you see your own hands). */
    get seesBody(): boolean { return this.distance > SoldierConfig.camera.hideNear; }

    /** Start from the eyes, or straight at the shoulder (stepping out, a new run). */
    snap(third: boolean): void {
        this.out = third ? 1 : 0;
        this.room = 1;
        this.aim = 0;
    }

    /** Per frame, right after the walker placed `camera` at the eyes. */
    update(dt: number, camera: THREE.PerspectiveCamera, third: boolean, scope: number, aiming: boolean, cast: Cast, arm: CameraArm = SoldierConfig.camera): void {
        const c = SoldierConfig.camera;
        this.eye.copy(camera.position);
        const step = Math.min(dt, 0.1);
        this.out = THREE.MathUtils.clamp(this.out + (third ? step : -step) / c.switchSeconds, 0, 1);
        this.aim += ((aiming ? 1 : 0) - this.aim) * (1 - Math.exp(-8 * step));
        const k = THREE.MathUtils.smootherstep(this.out, 0, 1) * (1 - THREE.MathUtils.smoothstep(scope, 0, 0.7));
        if (k <= 0.001) { this.distance = 0; this.room = 1; return; }
        _arm.set(arm.right, arm.up, THREE.MathUtils.lerp(arm.back, arm.aimBack, this.aim)).multiplyScalar(k).applyQuaternion(camera.quaternion);
        const long = _arm.length();
        _arm.divideScalar(long);
        const hit = cast(this.eye, _arm, long + c.margin);
        const room = hit === null ? 1 : THREE.MathUtils.clamp((hit - c.margin) / long, 0, 1);
        // In at once, so it never looks through a wall; back out gently.
        this.room = room < this.room ? room : this.room + (room - this.room) * (1 - Math.exp(-c.out * step));
        this.distance = long * this.room;
        camera.position.addScaledVector(_arm, this.distance);
        camera.updateMatrixWorld();
    }

    /**
     * The way from the eyes to whatever the crosshair is on: the camera sits off to the side, so
     * that isn't quite the way it looks. Things between the camera and the player don't count.
     */
    aimFrom(camera: THREE.Camera, reach: number, cast: Cast, out: THREE.Vector3): THREE.Vector3 {
        camera.getWorldDirection(_dir);
        if (this.distance < 0.01) return out.copy(_dir);
        const depth = Math.max(0, _arm.copy(this.eye).sub(camera.position).dot(_dir));
        _from.copy(camera.position).addScaledVector(_dir, depth);
        const far = Math.max(SoldierConfig.camera.nearestAim, cast(_from, _dir, reach) ?? reach);
        return out.copy(_from).addScaledVector(_dir, far).sub(this.eye).normalize();
    }
}

const _arm = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _from = new THREE.Vector3();

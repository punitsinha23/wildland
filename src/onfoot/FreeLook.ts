import * as THREE from 'three';
import { OnFootConfig } from '@/config/OnFootConfig';

const C = OnFootConfig.freeLook;

/**
 * Looking round without turning: while it's held, moving the mouse swings the camera away from the way
 * the player faces (all the way round in third person: to see who's behind), and he keeps going as he
 * was. Let go, and the view comes back the short way. Shots still go where he faces.
 */
export class FreeLook {
    /** Held right now. */
    held = false;
    /** Away from where the player faces (radians): + is left, + is up. */
    yaw = 0;
    pitch = 0;

    /** The view is away from where he faces, or on its way back. */
    get away(): boolean { return this.held || this.yaw !== 0 || this.pitch !== 0; }

    reset(): void {
        this.held = false;
        this.yaw = this.pitch = 0;
    }

    /** `third`: round the body, any way; through the eyes only as far as a neck and shoulders turn. `facing`: the pitch he looks at. */
    look(yaw: number, pitch: number, third: boolean, facing: number): void {
        this.yaw += yaw;
        if (third) this.yaw = Math.atan2(Math.sin(this.yaw), Math.cos(this.yaw));
        else this.yaw = THREE.MathUtils.clamp(this.yaw, -C.neck, C.neck);
        this.pitch = THREE.MathUtils.clamp(this.pitch + pitch, -C.up - facing, C.up - facing);
    }

    /** Per frame (real seconds). */
    update(dt: number, held: boolean): void {
        this.held = held;
        if (held) return;
        const k = Math.exp(-C.back * dt);
        this.yaw *= k;
        this.pitch *= k;
        if (Math.abs(this.yaw) < 0.002 && Math.abs(this.pitch) < 0.002) this.yaw = this.pitch = 0;
    }

    /** Turn the camera, which looks where the player faces. */
    apply(camera: THREE.Camera): void {
        if (!this.away) return;
        camera.quaternion.premultiply(_q.setFromAxisAngle(UP, this.yaw)).multiply(_q.setFromAxisAngle(RIGHT, this.pitch));
        camera.updateMatrixWorld();
    }
}

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();

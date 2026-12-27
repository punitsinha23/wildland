import * as THREE from 'three';
import { OnFootConfig } from '@/config/OnFootConfig';

/** What the body is doing this frame. */
export interface HeadInput {
    /** Where the player looks (radians, see Walker). */
    yaw: number; pitch: number;
    /** The step cycle (radians), and 0 standing … 1 walking, more when running (0 in the air). */
    stride: number; pace: number;
    /** Speed to the right (m/s). */
    aside: number;
    grounded: boolean;
    /** Leaning over to one side (radians): sliding. */
    tilt?: number;
    /** The wind, 0…1, and how much of it comes from the left (−1…1): it leans on you and shakes the view. */
    wind?: number; windAside?: number;
    /** Shivering with cold, 0…1. */
    cold?: number;
    /** Out of breath, 0…1. */
    breath: number;
    /** How much of it all there is (0 = a perfectly steady camera). */
    amount: number;
}

/**
 * First person on foot: the camera is a head on a neck, not a tripod. It leans into a turn and
 * wobbles a little as the turn stops, rocks from foot to foot, dips on landing and breathes.
 * It only turns the camera, and shots go where the camera looks, so the crosshair stays true.
 * Also says how fast the view is swinging, for the motion blur at the sides (see PostProcessing).
 */
export class HeadMotion {
    /** How fast the view turns (radians per second, smoothed): x to the left, y up. */
    readonly swing = new THREE.Vector2();
    /** Pitch, yaw and roll on top of where the player looks (radians), on springs. */
    private lean = new THREE.Vector3();
    private leanSpeed = new THREE.Vector3();
    private lastYaw: number | null = null;
    private lastPitch = 0;
    private airborne = 0;
    private clock = 0;
    private windClock = 0;
    private readonly turn = new THREE.Vector3();
    private readonly offset = new THREE.Vector3();

    /** Steady again (a new run, another view). */
    reset(): void {
        for (const v of [this.lean, this.leanSpeed, this.turn, this.offset]) v.set(0, 0, 0);
        this.swing.set(0, 0);
        this.lastYaw = null;
        this.airborne = 0;
    }

    /** Per frame. */
    update(dt: number, i: HeadInput): void {
        const c = OnFootConfig.head;
        if (dt <= 0) return;
        if (i.amount <= 0) { this.reset(); return; }
        const step = Math.min(dt, 0.1);
        let dYaw = 0, dPitch = 0;
        if (this.lastYaw !== null) {
            dYaw = Math.atan2(Math.sin(i.yaw - this.lastYaw), Math.cos(i.yaw - this.lastYaw));
            dPitch = i.pitch - this.lastPitch;
        }
        this.lastYaw = i.yaw;
        this.lastPitch = i.pitch;
        // Smoothed: the mouse doesn't report evenly from frame to frame.
        const k = 1 - Math.exp(-20 * step);
        this.swing.x += (dYaw / dt - this.swing.x) * k;
        this.swing.y += (dPitch / dt - this.swing.y) * k;

        const lim = THREE.MathUtils.clamp;
        const wantX = lim(-this.swing.y * c.trail, -c.maxTrail, c.maxTrail);
        const wantY = lim(-this.swing.x * c.trail, -c.maxTrail, c.maxTrail);
        const wantZ = lim(this.swing.x * c.lean, -c.maxLean, c.maxLean) - lim(i.aside * c.strafe, -c.maxLean, c.maxLean) + (i.tilt ?? 0) - (i.windAside ?? 0) * (i.wind ?? 0) * c.wind.lean;
        // Coming down from a jump or a drop: the head nods.
        if (!i.grounded) this.airborne += step;
        else {
            if (this.airborne > 0.15) this.leanSpeed.x -= Math.min(1, this.airborne) * c.landing;
            this.airborne = 0;
        }
        // Loose springs: they swing past and settle, which is what reads as unsteady.
        for (let left = step; left > 0; left -= 1 / 120) {
            const s = Math.min(left, 1 / 120), damp = Math.exp(-c.damping * s);
            this.leanSpeed.x = (this.leanSpeed.x + (wantX - this.lean.x) * c.stiffness * s) * damp;
            this.leanSpeed.y = (this.leanSpeed.y + (wantY - this.lean.y) * c.stiffness * s) * damp;
            this.leanSpeed.z = (this.leanSpeed.z + (wantZ - this.lean.z) * c.stiffness * s) * damp;
            this.lean.addScaledVector(this.leanSpeed, s);
        }

        // Breathing: slow, never quite repeating; deeper when winded.
        this.clock += step * (1 + 0.8 * i.breath);
        const t = this.clock, air = c.breath * (1 + 2 * i.breath);
        const p = Math.min(1.7, i.pace), foot = Math.sin(i.stride);
        // Wind: an uneven buffeting. Cold: every few seconds a quick shiver.
        const w = this.windClock += step, buffet = c.wind.buffet * (i.wind ?? 0) ** 1.5;
        const shiver = c.wind.shiver * (i.cold ?? 0) * Math.max(0, Math.sin(w * 0.9) + Math.sin(w * 0.37 + 1) - 1.1);
        const shakeX = buffet * (Math.sin(w * 7.3) + 0.6 * Math.sin(w * 12.1 + 2)) + shiver * Math.sin(w * 58);
        const shakeY = buffet * (Math.sin(w * 5.9 + 1) + 0.6 * Math.sin(w * 10.7)) + shiver * 0.8 * Math.sin(w * 51 + 1);
        this.turn.set(
            this.lean.x + air * (Math.sin(t * 1.5) + 0.4 * Math.sin(t * 0.67 + 1)) + c.step.nod * p * Math.cos(i.stride * 2) + shakeX,
            this.lean.y + air * 0.8 * (Math.sin(t * 0.83 + 2) + 0.4 * Math.sin(t * 1.9)) + c.step.nod * 0.6 * p * foot + shakeY,
            this.lean.z + air * 0.7 * Math.sin(t * 0.59 + 4) - c.step.roll * p * foot,
        ).multiplyScalar(i.amount);
        this.offset.set(c.step.side * p * foot * i.amount, 0, 0);
    }

    /** Move the camera from the player's eyes to where the head really is. */
    apply(camera: THREE.Camera): void {
        camera.position.add(_v.copy(this.offset).applyQuaternion(camera.quaternion));
        camera.quaternion.multiply(_q.setFromEuler(_e.set(this.turn.x, this.turn.y, this.turn.z)));
        camera.updateMatrixWorld();
    }
}

const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

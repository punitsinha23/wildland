import * as THREE from 'three';
import type { CameraMode } from '@/config/Settings';
import { VehicleConfig } from '@/config/VehicleConfig';

/** A camera mode's framing. `pitch` is the player's own tilt on top of the default angle (mouse drag). */
/** Vehicles up to this long (m) fit the chase views as tuned; longer ones (the Ural) pull the camera back. */
const CHASE_FIT_LENGTH = 6.1;

export interface ModeView { distance: number; height: number; lookAhead: number; speedFov: number; pitch: number }

/**
 * Car camera with four modes (C cycles them):
 * - chase / far: spring-damped follow behind the car, looking slightly ahead.
 *   If a hill gets between the car and the camera, the camera lifts to see over it.
 * - hood: fixed to the car above the bonnet, looking forward.
 * - cockpit: first person, at the driver's head (left seat), looking out over the bonnet.
 *
 * hood and cockpit are "mounted": they ride with the car, pitching and rolling with it.
 * Mouse: drag (left or right button) to look around in any mode, wheel to zoom (chase/far).
 * After you let go, the view swings back to straight ahead on its own.
 */
export class FollowCamera {
    readonly settings = {
        distance: 8.5,
        height: 3.2,
        lookAhead: 4,
        positionLag: 6,   // higher = stiffer follow
        headingLag: 3.5,  // how fast the camera swings round behind the car
        baseFov: 62,
        speedFov: 0,      // extra FOV at top speed (0: the view doesn't change with speed)
        mouseSensitivity: 0.005, // radians per pixel dragged
        sensitivityScale: 1,     // player setting on top of mouseSensitivity
        invertY: false,
        recenterDelay: 1.5,      // seconds after letting go before swinging back behind the car (0 = never)
        recenterSpeed: 2,        // how quickly it swings back
        minDistance: 4,
        maxDistance: 25,
        /** Line-of-sight check: points sampled between car and camera, and clearance above the ground. */
        losSamples: 10,
        losClearance: 0.8,
        /** Hood camera position in car space (+x = left, +y = up, +z = forward). */
        hoodOffset: new THREE.Vector3(0, 1.5, 0.4),
        /** Hood camera tilt down (radians), so a strip of bonnet stays in view. */
        hoodPitch: 0.06,
        /** First-person eye in car space: the driver's head, left seat, behind the windscreen. */
        cockpitOffset: new THREE.Vector3(0.24, 0.97, -0.45),
        /** First-person tilt down (radians): the bonnet fills the bottom of the view. */
        cockpitPitch: 0.11,
        /** Wider view from the seat, for a sense of speed and to see the road beside you. */
        cockpitFov: 72,
    };

    /** Per-mode framing. Zooming with the wheel edits the active mode's entry. */
    readonly views: Record<ChaseMode, ModeView> = {
        // No speed zoom: the view stays exactly as the player set it.
        chase: { distance: 8.5, height: 3.2, lookAhead: 4, speedFov: 0, pitch: 0 },
        far: { distance: 15, height: 5.5, lookAhead: 7, speedFov: 0, pitch: 0 },
    };

    /** False while something else has the camera (on foot): the mouse is left alone. */
    enabled = true;
    private _mode: CameraMode = 'chase';
    private shakeAmount = 0;
    /** How far the view is knocked off line (pitch, yaw, roll; radians) and how fast it's going: it springs back. */
    private knock = new THREE.Vector3();
    private knockSpeed = new THREE.Vector3();
    /** Somebody has hold of you, 0…1: the view is dragged about. */
    private held = 0;
    private holding = 0;
    /** A rumble (the Brute roaring): how hard at its peak (radians), seconds left of it, and how long it lasts. */
    private rumbleAmount = 0;
    private rumbleLeft = 0;
    private rumbleLength = 1;
    private clock = 0;
    private calm = matchMedia('(prefers-reduced-motion: reduce)');
    private camera: THREE.PerspectiveCamera;
    /** Ground under a point; `y` lets it see tunnel floors under the mountain. */
    private groundHeight: (x: number, y: number, z: number) => number;
    /**
     * Optional last word on the camera position (RENDER space, changed in place), given the
     * point it follows: e.g. keep it inside a tunnel's walls and under its ceiling.
     */
    confine?: (cam: THREE.Vector3, target: THREE.Vector3) => void;
    private heading = new THREE.Vector3(0, 0, 1);
    private position = new THREE.Vector3();
    private desired = new THREE.Vector3();
    private final = new THREE.Vector3();
    private look = new THREE.Vector3();
    private carFwd = new THREE.Vector3();
    private orbitDir = new THREE.Vector3();
    private eye = new THREE.Vector3();
    private hoodQuat = new THREE.Quaternion();
    private initialised = false;
    /** Metres the camera is currently raised to see over terrain (smoothed). */
    private lift = 0;

    // Mouse orbit, relative to "straight behind the car".
    private orbitYaw = 0;     // radians around the car
    private orbitPitch = 0;   // radians up (+) / down (−) from the default angle
    private dragging = false;
    private idleTime = Infinity; // seconds since the mouse last moved the camera

    /** Chase distance multiplier for vehicles longer than the Drifter. */
    private sizeScale = 1;

    constructor(camera: THREE.PerspectiveCamera, groundHeight: (x: number, y: number, z: number) => number, element: HTMLElement) {
        this.camera = camera;
        this.groundHeight = groundHeight;
        this.bindMouse(element);
        this.syncVehicleLayout();
    }

    /** Take the hood/cockpit seats from the active vehicle (chassis-space, per VehicleConfig.layout). */
    syncVehicleLayout(): void {
        const l = VehicleConfig.layout;
        this.settings.hoodOffset.set(l.hoodCamera.x, l.hoodCamera.y, l.hoodCamera.z);
        this.settings.cockpitOffset.set(l.cockpitCamera.x, l.cockpitCamera.y, l.cockpitCamera.z);
        // The chase views frame a car comfortably; pull back for anything longer (the Ural).
        this.sizeScale = Math.max(1, (l.hitBox.front - l.hitBox.back) / CHASE_FIT_LENGTH);
    }

    get mode(): CameraMode { return this._mode; }

    /** Hood and first person ride with the car; chase and far follow it. */
    get mounted(): boolean { return this._mode === 'hood' || this._mode === 'cockpit'; }

    /** Jolt the view (metres of random offset, fading fast): explosions nearby. */
    shake(amount: number): void {
        this.shakeAmount = Math.max(this.shakeAmount, amount);
    }

    setMode(mode: CameraMode): void {
        if (isChase(this._mode)) this.storeView(this._mode);
        this._mode = mode;
        if (isChase(mode)) {
            const v = this.views[mode];
            Object.assign(this.settings, { distance: v.distance, height: v.height, lookAhead: v.lookAhead, speedFov: v.speedFov });
            this.orbitPitch = v.pitch;
        } else {
            this.orbitPitch = 0;
        }
        this.snap();
    }

    /** Called when the player has changed the framing (drag released, wheel): save it. */
    onViewChanged?: () => void;

    /** The player's framing per mode (to save). */
    exportViews(): Record<'chase' | 'far', { distance: number; height: number; pitch: number }> {
        if (isChase(this._mode)) this.storeView(this._mode);
        const pick = (v: ModeView) => ({ distance: v.distance, height: v.height, pitch: v.pitch });
        return { chase: pick(this.views.chase), far: pick(this.views.far) };
    }

    /** Restore saved framing (before or after setMode). */
    importViews(saved: Partial<Record<'chase' | 'far', { distance: number; height: number; pitch: number }>>): void {
        for (const m of ['chase', 'far'] as const) if (saved[m]) Object.assign(this.views[m], saved[m]);
        if (isChase(this._mode)) {
            const v = this.views[this._mode];
            Object.assign(this.settings, { distance: v.distance, height: v.height });
            this.orbitPitch = v.pitch;
        }
    }

    update(dt: number, target: THREE.Vector3, targetQuat: THREE.Quaternion, speed: number): void {
        const s = this.settings;
        this.carFwd.set(0, 0, 1).applyQuaternion(targetQuat);
        this.carFwd.y = 0;
        if (this.carFwd.lengthSq() > 1e-4) {
            this.carFwd.normalize();
            if (!this.initialised) this.heading.copy(this.carFwd);
            this.heading.lerp(this.carFwd, 1 - Math.exp(-s.headingLag * dt)).normalize();
        }

        // Swing back behind the car a moment after the player lets go of the mouse. Only the
        // direction: the height/tilt the player chose stays until they change it.
        if (!this.dragging) {
            this.idleTime += dt;
            if (s.recenterDelay > 0 && this.idleTime > s.recenterDelay) {
                const k = 1 - Math.exp(-s.recenterSpeed * dt);
                this.orbitYaw += (wrapAngle(0 - this.orbitYaw)) * k;
                if (this.mounted) this.orbitPitch += (0 - this.orbitPitch) * k; // mounted: look straight ahead again
            }
        }

        if (this._mode === 'hood') this.updateMounted(dt, target, targetQuat, this.settings.hoodOffset, this.settings.hoodPitch);
        else if (this._mode === 'cockpit') this.updateMounted(dt, target, targetQuat, this.settings.cockpitOffset, this.settings.cockpitPitch);
        else this.updateChase(dt, target);

        this.applyShake(dt);

        const base = this._mode === 'cockpit' ? s.cockpitFov : s.baseFov;
        const fov = base + (this.mounted ? 6 : s.speedFov) * Math.min(1, Math.abs(speed) / 40);
        if (Math.abs(this.camera.fov - fov) > 0.05) {
            this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, 1 - Math.exp(-3 * dt));
            this.camera.updateProjectionMatrix();
        }
    }

    /** The player's system asks for less motion. */
    get reducedMotion(): boolean { return this.calm.matches; }

    /** A blow (a bite, a claw): the head snaps away from `side` (−1 left … 1 right), `strength` 0…1. */
    jolt(side: number, strength: number): void {
        const s = strength * (this.calm.matches ? 0.25 : 1);
        this.knockSpeed.x += (0.5 + Math.random() * 0.9) * (Math.random() < 0.7 ? -1 : 1) * s;
        this.knockSpeed.y += (side || Math.random() - 0.5) * (0.8 + Math.random() * 0.5) * s;
        this.knockSpeed.z += (side || Math.random() - 0.5) * (1.3 + Math.random() * 0.8) * s;
    }

    /**
     * Something heavy coming down near you (the Brute's foot): the view drops a little and springs back,
     * with a short shudder. `strength` 0…1.
     */
    thump(strength: number): void {
        const s = Math.min(1, strength) * (this.calm.matches ? 0.25 : 1);
        if (s <= 0.01) return;
        this.knockSpeed.x -= 0.22 * s;
        this.knockSpeed.z += (Math.random() - 0.5) * 0.12 * s;
        this.shakeAmount = Math.max(this.shakeAmount, 0.015 * s);
    }

    /** The ground and the air shaking for `seconds` (a roar): `strength` 0…1, swelling in and dying away. */
    rumble(strength: number, seconds: number): void {
        const s = Math.min(1, strength) * (this.calm.matches ? 0.25 : 1);
        if (s <= 0.01) return;
        const now = this.rumbleLeft > 0 ? this.rumbleAmount * this.rumbleEnvelope() : 0;
        if (s < now) return;
        this.rumbleAmount = s * 0.005;
        this.rumbleLeft = this.rumbleLength = seconds;
    }

    /** 0…1 through a rumble: quick to swell, slow to fade. */
    private rumbleEnvelope(): number {
        const u = 1 - this.rumbleLeft / this.rumbleLength;
        return Math.min(1, u / 0.12) * Math.min(1, (1 - u) / 0.5);
    }

    /** Every frame: how hard they're pulling at you (0…1). */
    setHeld(amount: number): void { this.holding = Math.min(1, amount) * (this.calm.matches ? 0.25 : 1); }

    /** Nothing wrong with the view any more (a new run). */
    steady(): void {
        this.knock.set(0, 0, 0);
        this.knockSpeed.set(0, 0, 0);
        this.shakeAmount = this.held = this.holding = this.rumbleLeft = 0;
    }

    /** Knocks and dragging: turns the view, after it has been set for this frame. */
    private applyKnock(dt: number): void {
        for (let left = Math.min(dt, 0.1); left > 0; left -= 1 / 120) {
            const step = Math.min(left, 1 / 120);
            this.knockSpeed.addScaledVector(this.knock, -210 * step).multiplyScalar(Math.exp(-11 * step));
            this.knock.addScaledVector(this.knockSpeed, step);
        }
        this.held += (this.holding - this.held) * Math.min(1, 6 * dt);
        this.clock += dt;
        const t = this.clock, h = this.held * 0.02;
        let x = this.knock.x + h * (Math.sin(t * 7.3) + 0.6 * Math.sin(t * 17.1 + 1)), y = this.knock.y + h * (Math.sin(t * 5.9 + 2) + 0.5 * Math.sin(t * 14.3));
        let z = this.knock.z + h * 1.5 * (Math.sin(t * 6.4 + 4) + 0.5 * Math.sin(t * 15.7 + 3));
        if (this.rumbleLeft > 0) {
            // A low, uneven tremble: quicker than being dragged about, slower than a jolt.
            const r = this.rumbleAmount * this.rumbleEnvelope();
            x += r * (Math.sin(t * 23.1) + 0.6 * Math.sin(t * 41.7 + 1.3));
            y += r * 0.6 * (Math.sin(t * 19.3 + 2.1) + 0.5 * Math.sin(t * 37.9));
            z += r * 0.8 * (Math.sin(t * 27.4 + 0.7) + 0.5 * Math.sin(t * 45.2 + 2.6));
            this.rumbleLeft = Math.max(0, this.rumbleLeft - dt);
        }
        if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-4) return;
        this.camera.quaternion.multiply(_knockQuat.setFromEuler(_knockEuler.set(x, y, z)));
        this.camera.updateMatrixWorld();
    }

    /** Shake (explosions): a random jolt that dies away quickly. Blows turn the view as well. */
    applyShake(dt: number): void {
        this.applyKnock(dt);
        if (this.shakeAmount <= 0.001) return;
        const a = this.shakeAmount;
        this.camera.position.x += (Math.random() - 0.5) * a;
        this.camera.position.y += (Math.random() - 0.5) * a;
        this.camera.position.z += (Math.random() - 0.5) * a;
        this.shakeAmount *= Math.exp(-7 * dt);
    }

    /** Floating-origin shift: move the camera back by (dx, dz) along with the world. */
    shift(dx: number, dz: number): void {
        for (const v of [this.position, this.desired, this.final, this.camera.position]) { v.x -= dx; v.z -= dz; }
    }

    /** Jump straight behind the car (after a reset). Keeps the player's height/tilt. */
    snap(): void {
        this.initialised = false;
        this.orbitYaw = 0;
        this.lift = 0;
    }

    private updateChase(dt: number, target: THREE.Vector3): void {
        const s = this.settings;
        // Spherical offset around the car: default angle from distance/height, plus the mouse orbit.
        const radius = Math.hypot(s.distance, s.height) * this.sizeScale;
        const basePitch = Math.atan2(s.height, s.distance);
        const pitch = THREE.MathUtils.clamp(basePitch + this.orbitPitch, -0.05, 1.35);
        this.orbitDir.copy(this.heading).applyAxisAngle(UP, this.orbitYaw);

        this.desired.copy(target)
            .addScaledVector(this.orbitDir, -radius * Math.cos(pitch))
            .addScaledVector(UP, radius * Math.sin(pitch));

        if (!this.initialised) {
            this.position.copy(this.desired);
            this.initialised = true;
        } else {
            // Locked to the car (so it never drops back or lower as you speed up): only the
            // height is smoothed, to soak up bumps. The heading above already swings smoothly.
            this.position.x = this.desired.x;
            this.position.z = this.desired.z;
            const lag = this.dragging ? 25 : s.positionLag;
            this.position.y += (this.desired.y - this.position.y) * (1 - Math.exp(-lag * dt));
        }

        // See over hills: rise quickly when the view gets blocked, settle back slowly.
        this.eye.copy(target);
        this.eye.y += 1.2;
        const need = Math.min(this.liftToSee(this.eye, this.position), radius);
        const rate = need > this.lift ? 14 : 2.5;
        this.lift += (need - this.lift) * (1 - Math.exp(-rate * dt));
        this.final.copy(this.position);
        this.final.y += this.lift;

        // Never go below the ground right under the camera.
        const minY = this.groundHeight(this.final.x, this.final.y, this.final.z) + 1.2;
        if (this.final.y < minY) this.final.y = minY;
        this.confine?.(this.final, this.eye);

        this.camera.position.copy(this.final);
        // Look ahead of the car only when the camera is roughly behind it.
        const ahead = s.lookAhead * Math.max(0, Math.cos(this.orbitYaw));
        this.look.copy(this.eye).addScaledVector(this.heading, ahead);
        this.camera.lookAt(this.look);
    }

    private updateMounted(dt: number, target: THREE.Vector3, targetQuat: THREE.Quaternion, offset: THREE.Vector3, tilt: number): void {
        // Fixed to the car, so it pitches and rolls with it; mouse turns the head.
        this.camera.position.copy(offset).applyQuaternion(targetQuat).add(target);
        _q.setFromAxisAngle(UP, Math.PI + this.orbitYaw);           // camera looks down −Z; the car faces +Z
        _q2.setFromAxisAngle(RIGHT, -this.orbitPitch * 0.8 - tilt);
        _q3.copy(targetQuat).multiply(_q).multiply(_q2);
        if (!this.initialised) { this.hoodQuat.copy(_q3); this.initialised = true; }
        // A little smoothing takes the edge off suspension jitter without feeling laggy.
        this.hoodQuat.slerp(_q3, 1 - Math.exp(-25 * dt));
        this.camera.quaternion.copy(this.hoodQuat);
        this.position.copy(this.camera.position);
    }

    /**
     * How far the camera must rise so the straight line from `eye` to `cam` stays above
     * the terrain (plus clearance). For a blocked sample at fraction t along the line,
     * the camera height y1 must satisfy  eye.y + (y1 − eye.y)·t ≥ ground + clearance.
     */
    private liftToSee(eye: THREE.Vector3, cam: THREE.Vector3): number {
        const s = this.settings;
        let need = 0;
        for (let i = 1; i <= s.losSamples; i++) {
            const t = i / s.losSamples;
            if (t < 0.2) continue; // right next to the car the car itself is the obstacle, not terrain
            const x = eye.x + (cam.x - eye.x) * t;
            const z = eye.z + (cam.z - eye.z) * t;
            const y = eye.y + (cam.y - eye.y) * t;
            const ground = this.groundHeight(x, y, z) + s.losClearance;
            if (y < ground) need = Math.max(need, eye.y + (ground - eye.y) / t - cam.y);
        }
        return need;
    }

    private storeView(mode: ChaseMode): void {
        const s = this.settings, v = this.views[mode];
        v.distance = s.distance;
        v.height = s.height;
        v.pitch = this.orbitPitch;
    }

    private bindMouse(el: HTMLElement): void {
        el.addEventListener('contextmenu', (e) => e.preventDefault()); // allow right-drag
        // One pointer drives the drag (a second finger on the canvas is ignored). Deltas come
        // from clientX/Y: touch pointers don't report movementX/Y on every browser.
        let dragId = -1, lastX = 0, lastY = 0;
        el.addEventListener('pointerdown', (e) => {
            if (!this.enabled || (e.button !== 0 && e.button !== 2)) return;
            if (this.dragging) return;
            this.dragging = true;
            dragId = e.pointerId; lastX = e.clientX; lastY = e.clientY;
            el.setPointerCapture(e.pointerId);
            el.style.cursor = 'grabbing';
        });
        el.addEventListener('pointermove', (e) => {
            if (!this.dragging || e.pointerId !== dragId) return;
            const dx = e.clientX - lastX, dy = e.clientY - lastY;
            lastX = e.clientX; lastY = e.clientY;
            const s = this.settings;
            const k = s.mouseSensitivity * s.sensitivityScale;
            this.orbitYaw -= dx * k;
            this.orbitPitch += dy * k * (s.invertY ? -1 : 1);
            this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch, -0.4, 1.1);
            if (this.mounted) this.orbitYaw = THREE.MathUtils.clamp(wrapAngle(this.orbitYaw), -2.4, 2.4);
            this.idleTime = 0;
        });
        const end = (e: PointerEvent) => {
            if (!this.dragging || e.pointerId !== dragId) return;
            this.dragging = false;
            this.idleTime = 0;
            if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
            el.style.cursor = '';
            if (!this.mounted) this.onViewChanged?.();
        };
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
        el.addEventListener('lostpointercapture', end); // capture lost without a pointerup: don't stay stuck dragging
        el.addEventListener('wheel', (e) => {
            e.preventDefault();
            if (this.mounted || !this.enabled) return;
            const s = this.settings;
            const scale = Math.exp(e.deltaY * 0.001);
            s.distance = THREE.MathUtils.clamp(s.distance * scale, s.minDistance, s.maxDistance);
            s.height = THREE.MathUtils.clamp(s.height * scale, 0.8, 10);
            this.onViewChanged?.();
        }, { passive: false });
    }
}

type ChaseMode = 'chase' | 'far';
const isChase = (m: CameraMode): m is ChaseMode => m === 'chase' || m === 'far';

const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();

/** Wrap an angle into (−π, π] so the camera takes the short way back. */
function wrapAngle(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

const _knockEuler = new THREE.Euler();
const _knockQuat = new THREE.Quaternion();

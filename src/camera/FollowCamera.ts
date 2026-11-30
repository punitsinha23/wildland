import * as THREE from 'three';

/**
 * Spring-damped chase camera: sits behind the car, looks slightly ahead.
 *
 * Mouse: drag (left or right button) to orbit around the car, wheel to zoom.
 * After you let go, the camera swings back behind the car on its own.
 */
export class FollowCamera {
    readonly settings = {
        distance: 8.5,
        height: 3.2,
        lookAhead: 4,
        positionLag: 6,   // higher = stiffer follow
        headingLag: 3.5,  // how fast the camera swings round behind the car
        baseFov: 62,
        speedFov: 12,     // extra FOV at top speed
        mouseSensitivity: 0.005, // radians per pixel dragged
        invertY: false,
        recenterDelay: 1.5,      // seconds after letting go before swinging back behind the car (0 = never)
        recenterSpeed: 2,        // how quickly it swings back
        minDistance: 4,
        maxDistance: 25,
    };

    private camera: THREE.PerspectiveCamera;
    private groundHeight: (x: number, z: number) => number;
    private heading = new THREE.Vector3(0, 0, 1);
    private position = new THREE.Vector3();
    private desired = new THREE.Vector3();
    private look = new THREE.Vector3();
    private carFwd = new THREE.Vector3();
    private orbitDir = new THREE.Vector3();
    private initialised = false;

    // Mouse orbit, relative to "straight behind the car".
    private orbitYaw = 0;     // radians around the car
    private orbitPitch = 0;   // radians up (+) / down (−) from the default angle
    private dragging = false;
    private idleTime = Infinity; // seconds since the mouse last moved the camera

    constructor(camera: THREE.PerspectiveCamera, groundHeight: (x: number, z: number) => number, element: HTMLElement) {
        this.camera = camera;
        this.groundHeight = groundHeight;
        this.bindMouse(element);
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

        // Swing back behind the car a moment after the player lets go of the mouse.
        if (!this.dragging) {
            this.idleTime += dt;
            if (s.recenterDelay > 0 && this.idleTime > s.recenterDelay) {
                const k = 1 - Math.exp(-s.recenterSpeed * dt);
                this.orbitYaw += (wrapAngle(0 - this.orbitYaw)) * k;
                this.orbitPitch += (0 - this.orbitPitch) * k;
            }
        }

        // Spherical offset around the car: default angle from distance/height, plus the mouse orbit.
        const radius = Math.hypot(s.distance, s.height);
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
            // Follow the mouse tightly while orbiting, smoothly otherwise.
            const lag = this.dragging ? 25 : s.positionLag;
            this.position.lerp(this.desired, 1 - Math.exp(-lag * dt));
        }

        // Never go below the ground.
        const minY = this.groundHeight(this.position.x, this.position.z) + 1.2;
        if (this.position.y < minY) this.position.y = minY;

        this.camera.position.copy(this.position);
        // Look ahead of the car only when the camera is roughly behind it.
        const ahead = s.lookAhead * Math.max(0, Math.cos(this.orbitYaw));
        this.look.copy(target).addScaledVector(this.heading, ahead);
        this.look.y += 1.2;
        this.camera.lookAt(this.look);

        const fov = s.baseFov + s.speedFov * Math.min(1, Math.abs(speed) / 40);
        if (Math.abs(this.camera.fov - fov) > 0.05) {
            this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, fov, 1 - Math.exp(-3 * dt));
            this.camera.updateProjectionMatrix();
        }
    }

    /** Floating-origin shift: move the camera back by (dx, dz) along with the world. */
    shift(dx: number, dz: number): void {
        for (const v of [this.position, this.desired, this.camera.position]) { v.x -= dx; v.z -= dz; }
    }

    /** Jump straight behind the car (after a reset). */
    snap(): void {
        this.initialised = false;
        this.orbitYaw = 0;
        this.orbitPitch = 0;
    }

    private bindMouse(el: HTMLElement): void {
        el.addEventListener('contextmenu', (e) => e.preventDefault()); // allow right-drag
        el.addEventListener('pointerdown', (e) => {
            if (e.button !== 0 && e.button !== 2) return;
            this.dragging = true;
            el.setPointerCapture(e.pointerId);
            el.style.cursor = 'grabbing';
        });
        el.addEventListener('pointermove', (e) => {
            if (!this.dragging) return;
            const s = this.settings;
            this.orbitYaw -= e.movementX * s.mouseSensitivity;
            this.orbitPitch += e.movementY * s.mouseSensitivity * (s.invertY ? -1 : 1);
            this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch, -0.4, 1.1);
            this.idleTime = 0;
        });
        const end = (e: PointerEvent) => {
            if (!this.dragging) return;
            this.dragging = false;
            this.idleTime = 0;
            if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
            el.style.cursor = '';
        };
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
        el.addEventListener('wheel', (e) => {
            e.preventDefault();
            const s = this.settings;
            const scale = Math.exp(e.deltaY * 0.001);
            s.distance = THREE.MathUtils.clamp(s.distance * scale, s.minDistance, s.maxDistance);
            s.height = THREE.MathUtils.clamp(s.height * scale, 0.8, 10);
        }, { passive: false });
    }
}

const UP = new THREE.Vector3(0, 1, 0);

/** Wrap an angle into (−π, π] so the camera takes the short way back. */
function wrapAngle(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

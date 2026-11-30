import * as THREE from 'three';
import type { SurfaceType } from '@/world/Surface';

/** Per-wheel state, updated by VehiclePhysics every fixed step. */
export class WheelState {
    readonly mountLocal: THREE.Vector3;
    readonly isFront: boolean;
    readonly isLeft: boolean;
    readonly radius: number;

    grounded = false;
    compression = 0;           // m, 0 = fully extended
    prevCompression = 0;
    suspensionLength = 0;      // current length (rest - compression)
    load = 0;                  // N, spring force this step
    steerAngle = 0;            // rad
    spinAngle = 0;             // rad
    spinSpeed = 0;             // rad/s
    slip = 0;                  // m/s sideways sliding at the contact patch
    surface: SurfaceType = 'dirt';
    readonly contactPoint = new THREE.Vector3();
    readonly contactNormal = new THREE.Vector3(0, 1, 0);

    constructor(mountLocal: THREE.Vector3, isFront: boolean, isLeft: boolean, radius: number, restLength: number) {
        this.mountLocal = mountLocal;
        this.radius = radius;
        this.isFront = isFront;
        this.isLeft = isLeft;
        this.suspensionLength = restLength;
    }
}

/**
 * Spring + damper force along the suspension axis. Never pulls the car down.
 * Extending (rebound) is damped harder than compressing, like real shocks.
 */
export function suspensionForce(
    compression: number, compressionVelocity: number, restLength: number,
    s: { stiffness: number; damping: number; reboundDamping: number; bumpStop: number; maxForce: number },
): number {
    const c = compressionVelocity >= 0 ? s.damping : s.reboundDamping;
    // Bump stop: a much stiffer spring over the last 20% of travel.
    const bump = Math.max(0, compression - restLength * 0.8) * s.bumpStop;
    const f = s.stiffness * compression + bump + c * compressionVelocity;
    const maxForce = s.maxForce;
    return THREE.MathUtils.clamp(f, 0, maxForce);
}

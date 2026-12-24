import type * as THREE from 'three';
import { VehicleConfig } from '@/config/VehicleConfig';
import { boxesOverlap, carBox } from '@/gameplay/pickups/FoundCars';
import type { Vehicle } from '@/vehicle/Vehicle';

/** Overlapping by more than this (m) isn't a bump any more: they're inside each other. */
const INSIDE = 0.6;
/** Further apart in height than this (m), one is on top of the other, not in it. */
const STACKED = 1;

/**
 * A friend's car in our physics world. It goes wherever the network says, so nothing can push it
 * back: if it ends up inside ours (both came back in one place, a lag spike), our car has to give
 * way. On the friend's computer the same happens to theirs, and with some lag the two threw each
 * other metres into the air. So while they're inside each other it isn't solid, until they're clear again.
 */
export class FriendBody {
    readonly car: Vehicle;
    solid = true;

    constructor(car: Vehicle) { this.car = car; }

    /** As Vehicle.moveTo; `own` is our car (drawn this frame). */
    moveTo(pos: THREE.Vector3, quat: THREE.Quaternion, steer: number, speed: number, dt: number, teleport: boolean, own: Vehicle): void {
        const car = this.car;
        car.moveTo(pos, quat, steer, speed, dt, teleport || !this.solid);
        const inside = Math.abs(own.root.position.y - pos.y) < STACKED
            && boxesOverlap(carBox(own, VehicleConfig), carBox(car, car.config), this.solid ? INSIDE : 0);
        this.solid = !inside;
        if (car.body.isEnabled() !== this.solid) car.body.setEnabled(this.solid);
    }
}

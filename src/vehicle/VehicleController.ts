import type { ControlState, InputManager } from '@/input/InputManager';
import type { VehicleConfigType } from '@/config/VehicleConfig';

/** Turns raw keys into a smoothed ControlState (keyboards are digital; cars aren't). */
export class VehicleController {
    readonly state: ControlState = { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false };
    private config: VehicleConfigType;

    constructor(config: VehicleConfigType) {
        this.config = config;
    }

    update(input: InputManager, dt: number): ControlState {
        const s = this.state;
        const c = this.config.controls;

        const targetSteer = (input.isDown('left') ? 1 : 0) - (input.isDown('right') ? 1 : 0);
        // Return to centre faster than steering away from it.
        const rate = targetSteer === 0 || Math.sign(targetSteer) !== Math.sign(s.steer) ? c.steerReturnSpeed : c.steerSpeed;
        s.steer = moveTowards(s.steer, targetSteer, rate * dt);

        s.throttle = moveTowards(s.throttle, input.isDown('forward') ? 1 : 0, c.throttleSpeed * dt);
        s.brake = moveTowards(s.brake, input.isDown('back') ? 1 : 0, c.throttleSpeed * dt);
        s.handbrake = input.isDown('handbrake');
        s.boost = input.isDown('boost');
        return s;
    }
}

function moveTowards(current: number, target: number, maxDelta: number): number {
    if (Math.abs(target - current) <= maxDelta) return target;
    return current + Math.sign(target - current) * maxDelta;
}

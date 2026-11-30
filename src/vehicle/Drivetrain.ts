import type { VehicleConfigType } from '@/config/VehicleConfig';

/**
 * Engine + automatic gearbox. Turns pedal input and wheel speed into a total
 * drive force at the wheels, and tracks RPM / gear for the HUD and audio.
 */
export class Drivetrain {
    /** 1..n forward gears, -1 = reverse. */
    gear = 1;
    rpm: number;
    private shiftTimer = 0;
    private config: VehicleConfigType;

    constructor(config: VehicleConfigType) {
        this.config = config;
        this.rpm = config.engine.idleRpm;
    }

    /** Engine torque (N·m) at full throttle for a given RPM. */
    torqueAt(rpm: number): number {
        const e = this.config.engine;
        if (rpm >= e.redlineRpm) return 0;
        if (rpm <= e.peakRpm) {
            // Rises from 65% at idle to 100% at peak.
            const t = Math.max(0, (rpm - e.idleRpm) / (e.peakRpm - e.idleRpm));
            return e.peakTorque * (0.65 + 0.35 * Math.sin(t * Math.PI / 2));
        }
        // Falls to 75% at redline.
        const t = (rpm - e.peakRpm) / (e.redlineRpm - e.peakRpm);
        return e.peakTorque * (1 - 0.25 * t);
    }

    /**
     * @param drive  0..1 pedal in the current direction (throttle forward, brake-pedal in reverse)
     * @param direction +1 forward, -1 reverse (chosen by VehiclePhysics)
     * @param speed  forward speed in m/s
     * @param grounded whether any driven wheel touches the ground
     * @returns total drive force at the wheels in N (signed)
     */
    update(drive: number, direction: 1 | -1, speed: number, grounded: boolean, dt: number): number {
        const e = this.config.engine;
        const radius = this.config.wheel.radiusRear;

        if (direction < 0) this.gear = -1;
        else if (this.gear < 1) this.gear = 1;

        const ratio = (this.gear > 0 ? e.gears[this.gear - 1] : e.reverseGear) * e.finalDrive;
        const wheelRpm = (Math.abs(speed) / radius) * 60 / (2 * Math.PI);
        let targetRpm = wheelRpm * ratio;
        // Clutch slip at launch: the engine revs up to launchRpm even while the wheels are slow.
        targetRpm = Math.max(targetRpm, e.idleRpm + drive * (e.launchRpm - e.idleRpm));
        // Wheels in the air: the engine revs freely with throttle.
        if (!grounded) targetRpm = Math.max(targetRpm, e.idleRpm + drive * (e.redlineRpm - e.idleRpm) * 0.9);
        targetRpm = Math.max(e.idleRpm, Math.min(targetRpm, e.redlineRpm + 200));
        this.rpm += (targetRpm - this.rpm) * Math.min(1, dt * 15);

        // Automatic gearbox (forward gears only).
        if (this.shiftTimer > 0) {
            this.shiftTimer -= dt;
            return 0;
        }
        if (this.gear > 0 && grounded) {
            if (wheelRpm * ratio > e.shiftUpRpm && this.gear < e.gears.length) {
                this.gear++;
                this.shiftTimer = e.shiftTime;
                return 0;
            }
            if (this.gear > 1) {
                const lowerRatio = e.gears[this.gear - 2] * e.finalDrive;
                // Only drop a gear if it won't immediately want to shift back up.
                if (wheelRpm * ratio < e.shiftDownRpm && wheelRpm * lowerRatio < e.shiftUpRpm * 0.9) {
                    this.gear--;
                }
            }
        }

        if (drive <= 0) return 0;
        let force = this.torqueAt(Math.max(this.rpm, e.idleRpm)) * drive * ratio * e.efficiency / radius;
        if (this.gear < 0) {
            force *= Math.max(0, 1 + speed / e.maxReverseSpeed); // speed is negative when reversing
            return -force;
        }
        return force;
    }
}

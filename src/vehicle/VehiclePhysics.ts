import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type { ControlState } from '@/input/InputManager';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import { SurfaceProperties, type SurfaceType } from '@/world/Surface';
import { WheelState, suspensionForce } from '@/vehicle/Suspension';
import { Drivetrain } from '@/vehicle/Drivetrain';
import { TractionConfig } from '@/config/VehicleConfig';

/** Ground lookup for tire grip. Anything that isn't terrain counts as dirt. */
export type SurfaceQuery = (x: number, z: number, collider: RAPIER.Collider) => SurfaceType;

const GRAVITY = 9.81;
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _up = new THREE.Vector3();
const _down = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _mount = new THREE.Vector3();
const _wheelFwd = new THREE.Vector3();
const _tFwd = new THREE.Vector3();
const _tSide = new THREE.Vector3();
const _pv = new THREE.Vector3();
const _imp = new THREE.Vector3();
const _point = new THREE.Vector3();
const _normal = new THREE.Vector3();

/**
 * Custom raycast vehicle. All forces are applied as impulses (force · dt) so
 * nothing accumulates between steps. Call `step()` before `world.step()`.
 *
 * Per wheel: raycast → spring/damper → tire frame → longitudinal + lateral
 * force → friction circle. Then anti-roll bars, downforce, air control, boost.
 */
export class VehiclePhysics {
    readonly wheels: WheelState[];
    readonly drivetrain: Drivetrain;
    /** Forward speed in m/s (negative = reversing). */
    speed = 0;
    groundedWheels = 0;
    /** 0..1 boost tank. */
    boostTank = 1;
    boosting = false;
    /** How "up" the car is: 1 = upright, 0 = on its side, -1 = on its roof. */
    uprightness = 1;
    /** Seconds spent flipped over and stuck. */
    flippedTime = 0;
    /** False when out of fuel: no drive (forward or reverse) and no boost. Brakes and steering still work. */
    engineOn = true;
    /** Weather: multiplier on tyre grip (rain makes the ground slippery). */
    gripScale = 1;

    private body: RAPIER.RigidBody;
    private world: PhysicsWorld;
    private config: VehicleConfigType;
    private surfaceAt: SurfaceQuery;
    private airborne = false;
    private parkAnchor?: THREE.Vector3;

    constructor(body: RAPIER.RigidBody, world: PhysicsWorld, config: VehicleConfigType, surfaceAt?: SurfaceQuery) {
        this.body = body;
        this.world = world;
        this.config = config;
        this.surfaceAt = surfaceAt ?? (() => 'dirt');
        this.drivetrain = new Drivetrain(config);
        const w = config.wheel;
        const rest = config.suspension.restLength;
        // Order matters: [front-left, front-right, rear-left, rear-right] (anti-roll pairs i ^ 1).
        this.wheels = [
            new WheelState(new THREE.Vector3(w.x, w.frontY, w.frontZ), true, true, w.radiusFront, rest),
            new WheelState(new THREE.Vector3(-w.x, w.frontY, w.frontZ), true, false, w.radiusFront, rest),
            new WheelState(new THREE.Vector3(w.x, w.rearY, w.rearZ), false, true, w.radiusRear, rest),
            new WheelState(new THREE.Vector3(-w.x, w.rearY, w.rearZ), false, false, w.radiusRear, rest),
        ];
    }

    /** True when the car has been stuck on its side or roof for a moment — time to offer a flip. */
    get isStuckFlipped(): boolean {
        return this.flippedTime > this.config.flipPromptDelay;
    }

    /** Floating-origin shift: move stored world positions back by (dx, dz). */
    shift(dx: number, dz: number): void {
        if (this.parkAnchor) { this.parkAnchor.x -= dx; this.parkAnchor.z -= dz; }
        for (const w of this.wheels) { w.contactPoint.x -= dx; w.contactPoint.z -= dz; }
    }

    /**
     * Roll assist (config.stability): with wheels on the ground and the car moving fast, push the
     * body's roll back towards the ground's tilt and damp the roll rate. Only roll (about the
     * car's forward axis): pitch and yaw are left alone. Uses _up/_fwd/_right from this step.
     */
    private applyRollAssist(speed: number, dt: number): void {
        const st = this.config.stability;
        const fade = THREE.MathUtils.clamp((speed - st.minSpeed) / Math.max(0.1, st.fullSpeed - st.minSpeed), 0, 1);
        if (fade <= 0 || this.groundedWheels === 0) return;

        // The ground's tilt: average normal under the grounded wheels.
        _normal.set(0, 0, 0);
        for (const w of this.wheels) if (w.grounded) _normal.add(w.contactNormal);
        _normal.normalize();
        // Upside down or on its side already: leave it to the flip prompt, don't fight physics.
        if (_up.dot(_normal) < 0.3) return;

        // Positive roll error = the ground normal sits to the car's right: lean the body right.
        const rollErr = Math.asin(THREE.MathUtils.clamp(_normal.dot(_right), -1, 1));
        const av = this.body.angvel();
        const rollRate = av.x * _fwd.x + av.y * _fwd.y + av.z * _fwd.z;
        const c = this.config.chassis, m = this.config.mass;
        const w = c.halfWidth * 2, h = c.halfHeight * 2;
        const rollInertia = (m / 12) * (w * w + h * h) * this.config.inertiaScale;
        const accel = st.rollStiffness * rollErr - st.rollDamping * rollRate;
        // Torque about +forward tips the roof towards the car's right.
        this.body.applyTorqueImpulse(_imp.copy(_fwd).multiplyScalar(accel * rollInertia * fade * dt), true);
    }

    /**
     * Cornering assist (config.cornering): at speed, with the wheel turned, spin the body up to the
     * turn rate asked for and swing the motion round after the nose. Impulses at the centre of mass
     * and about the car's up axis only: no roll. Uses _up/_fwd/_right from this step.
     */
    private applyCorneringAssist(controls: ControlState, dt: number): void {
        const cc = this.config.cornering;
        if (!cc || controls.handbrake || this.groundedWheels < 3 || Math.abs(controls.steer) < 0.05) return;
        const speed = this.speed; // forward speed (m/s); reversing is left alone
        const fade = THREE.MathUtils.clamp((speed - cc.minSpeed) / Math.max(0.1, cc.fullSpeed - cc.minSpeed), 0, 1);
        if (fade <= 0 || _up.y < 0.5) return;
        const body = this.body, c = this.config.chassis, m = this.config.mass;
        // The turn rate asked for (positive steer turns about +up, as the wheels do).
        const want = controls.steer * Math.min(cc.maxRate, cc.lateralAccel / Math.max(speed, 1)) * fade;
        const av = body.angvel(), yaw = av.x * _up.x + av.y * _up.y + av.z * _up.z;
        const short = want - yaw;
        // Only ever towards the turn asked for, never braking a turn that's already faster.
        if (Math.sign(short) === Math.sign(want)) {
            const add = Math.sign(short) * Math.min(Math.abs(short), cc.spin * dt);
            const w = c.halfWidth * 2, l = c.halfLength * 2;
            const yawInertia = (m / 12) * (w * w + l * l) * this.config.inertiaScale;
            body.applyTorqueImpulse(_imp.copy(_up).multiplyScalar(add * yawInertia), true);
        }
        // The motion follows the nose: take out part of the sideways speed, at the centre of mass.
        const v = body.linvel(), side = v.x * _right.x + v.y * _right.y + v.z * _right.z;
        const k = (1 - Math.exp(-cc.follow * dt)) * fade;
        body.applyImpulse(_imp.copy(_right).multiplyScalar(-side * m * k), true);
    }

    /** Whether the weakest tire's friction can hold the car on the current slope. */
    private canHoldSlope(): boolean {
        let mu = Infinity;
        for (const w of this.wheels) mu = Math.min(mu, this.config.tire.friction * SurfaceProperties[w.surface].friction);
        const ny = this.wheels[0].contactNormal.y;
        const tanSlope = Math.sqrt(Math.max(0, 1 - ny * ny)) / Math.max(ny, 1e-3);
        return tanSlope < mu * 0.95;
    }

    step(controls: ControlState, dt: number): void {
        const cfg = this.config;
        const body = this.body;

        // --- Chassis frame ----------------------------------------------------
        const t = body.translation();
        const r = body.rotation();
        _pos.set(t.x, t.y, t.z);
        _quat.set(r.x, r.y, r.z, r.w);
        _up.set(0, 1, 0).applyQuaternion(_quat);
        _down.copy(_up).negate();
        _fwd.set(0, 0, 1).applyQuaternion(_quat);
        _right.set(-1, 0, 0).applyQuaternion(_quat);
        const lv = body.linvel();
        _vel.set(lv.x, lv.y, lv.z);
        this.speed = _vel.dot(_fwd);
        const absSpeed = Math.abs(this.speed);
        this.uprightness = _up.y;

        // --- Suspension raycasts (all wheels first, so anti-roll can compare sides) ---
        const rest = cfg.suspension.restLength;
        this.groundedWheels = 0;
        const hits = this.wheels.map((w) => {
            w.prevCompression = w.compression;
            _mount.copy(w.mountLocal).applyQuaternion(_quat).add(_pos);
            const hit = this.world.castRay(_mount, _down, rest + w.radius, body);
            w.grounded = !!hit;
            if (hit) {
                this.groundedWheels++;
                w.suspensionLength = Math.max(0, hit.distance - w.radius);
                w.compression = rest - w.suspensionLength;
                w.contactPoint.set(hit.point.x, hit.point.y, hit.point.z);
                w.contactNormal.set(hit.normal.x, hit.normal.y, hit.normal.z);
                w.surface = this.surfaceAt(hit.point.x, hit.point.z, hit.collider);
            } else {
                w.compression = 0;
                w.suspensionLength = rest;
                w.load = 0;
            }
            return hit;
        });

        // --- Driver intent → direction, drive and brake amounts ----------------
        const maxSteer = THREE.MathUtils.degToRad(cfg.steering.maxAngle) / (1 + absSpeed * cfg.steering.speedFalloff * TractionConfig.steerFalloff);
        const steerAngle = controls.steer * maxSteer;

        // Moving forward: W drives, S brakes. Moving backward: S drives, W brakes.
        // Nearly stopped: whichever pedal is pressed picks the direction.
        let direction: 1 | -1 = this.drivetrain.gear < 0 ? -1 : 1;
        if (this.speed > 1) direction = 1;
        else if (this.speed < -1) direction = -1;
        else if (controls.throttle > 0.05) direction = 1;
        else if (controls.brake > 0.05) direction = -1;
        const drivePedal = !this.engineOn ? 0 : direction > 0 ? controls.throttle : controls.brake;
        const brakePedal = direction > 0 ? controls.brake : controls.throttle;
        const driveForce = this.drivetrain.update(drivePedal, direction, this.speed, this.groundedWheels > 0, dt);

        // No input and slow → hold the car still (stops creeping on slopes).
        const hold = controls.throttle < 0.05 && controls.brake < 0.05 && absSpeed < 1.5;
        // The handbrake only makes the rear slide when actually moving; parked, it holds.
        const handbrakeSlide = controls.handbrake && absSpeed > 3;


        // Parked (no input, all wheels down, barely moving): remove velocity along the ground
        // so the car doesn't creep. The gravity compensation below keeps it there.
        // Only if the tires could really hold this slope: tan(slope) < μ.
        const parked = hold && this.groundedWheels === 4 && _vel.lengthSq() < 0.3 * 0.3 && this.canHoldSlope();

        // --- Suspension forces (spring + damper + anti-roll bar) --------------
        let totalLoad = 0;
        this.wheels.forEach((w, i) => {
            if (!hits[i]) return;
            _mount.copy(w.mountLocal).applyQuaternion(_quat).add(_pos);
            // Damper speed comes from how fast the mount moves along the suspension axis
            // (still valid when the suspension bottoms out).
            const mv = body.velocityAtPoint(_mount);
            const compressionVel = -(mv.x * _up.x + mv.y * _up.y + mv.z * _up.z);
            let load = suspensionForce(w.compression, compressionVel, rest, cfg.suspension);
            const other = this.wheels[i ^ 1]; // same axle, other side
            const antiRoll = w.isFront ? cfg.antiRoll.front : cfg.antiRoll.rear;
            load = Math.max(0, load + (w.compression - other.compression) * antiRoll);
            w.load = load;
            totalLoad += load;
            body.applyImpulseAtPoint(_imp.copy(_up).multiplyScalar(load * dt), _mount, true);
        });

        // --- Tire forces ---------------------------------------------------------
        this.wheels.forEach((w, i) => {
            w.steerAngle = w.isFront ? steerAngle : 0;
            const hit = hits[i];
            if (!hit) {
                w.spinSpeed *= 0.99;
                if (drivePedal > 0) w.spinSpeed += 30 * dt * direction;
                w.spinAngle += w.spinSpeed * dt;
                w.slip = 0;
                return;
            }
            const load = w.load;
            // The share of the car's mass this tire is carrying right now (weight transfer:
            // braking loads the front, hills and acceleration load the rear, corners the outside).
            const wheelMass = totalLoad > 0 ? cfg.mass * (load / totalLoad) : cfg.mass / 4;

            // Tire frame at the contact patch.
            const n = w.contactNormal;
            _wheelFwd.copy(_fwd).applyAxisAngle(_up, w.steerAngle);
            _tFwd.copy(_wheelFwd).addScaledVector(n, -_wheelFwd.dot(n)).normalize();
            _tSide.crossVectors(n, _tFwd).normalize();

            const pv = body.velocityAtPoint(w.contactPoint);
            _pv.set(pv.x, pv.y, pv.z);
            const vF = _pv.dot(_tFwd);
            const vS = _pv.dot(_tSide);
            const surface = SurfaceProperties[w.surface];

            // Longitudinal: engine, brakes, rolling + surface resistance.
            // 4x4 drive split: a fixed front/rear bias blended with "send it where the grip is"
            // (by tire load), so climbs still work when weight shifts onto the rear.
            const biasShare = (w.isFront ? cfg.engine.frontBias : 1 - cfg.engine.frontBias) * 0.5;
            const loadShare = totalLoad > 0 ? load / totalLoad : 0.25;
            const t = cfg.engine.loadBasedDrive;
            let longImp = driveForce * (biasShare * (1 - t) + loadShare * t) * dt;
            const brakeAmount = Math.max(brakePedal, controls.handbrake && !w.isFront ? 1 : 0);
            if (brakeAmount > 0) {
                // Brake force follows tire load (brake bias): loaded tires can use more of it.
                const brakeShare = w.isFront || !controls.handbrake ? (totalLoad > 0 ? load / totalLoad : 0.25) : 0.25;
                const maxBrake = cfg.engine.brakeForce * brakeShare * brakeAmount * dt;
                longImp -= THREE.MathUtils.clamp(vF * wheelMass, -maxBrake, maxBrake);
            }
            // Holding still: cancel current motion *and* this wheel's share of the slope's pull
            // (like static friction). The friction circle below still lets steep slopes slide.
            if (parked) longImp = 0;
            else if (hold) longImp = -vF * wheelMass + GRAVITY * _tFwd.y * wheelMass * dt;
            // Rolling resistance: a constant force (× load), never strong enough to reverse the wheel.
            const rolling = (cfg.tire.rollingResistance + surface.rolling) * load * dt;
            longImp -= THREE.MathUtils.clamp(vF * wheelMass, -rolling, rolling);

            // Cornering stability cap: excess lateral demand becomes a slide instead of a
            // rollover. Keep the slope compensation separate so parked vehicles can still hold hills.
            // Traction (every vehicle): how much of the sideways slide the tyre takes out each step,
            // and how much cornering it holds before letting go.
            const tr = TractionConfig;
            const sideGrip = 1 - (1 - cfg.tire.grip) * tr.sideSlip;
            const lateralCap = cfg.tire.maxLateralAccel * tr.cap * wheelMass * dt;
            const corneringImp = parked ? 0 : THREE.MathUtils.clamp(
                -vS * wheelMass * sideGrip, -lateralCap, lateralCap,
            );
            const slopeSideImp = GRAVITY * _tSide.y * wheelMass * dt;
            let latImp = corneringImp + slopeSideImp;

            // Friction circle: total tire force ≤ μ · load.
            let mu = cfg.tire.friction * tr.friction * surface.friction * this.gripScale;
            if (!w.isFront && handbrakeSlide) mu *= cfg.tire.handbrakeRearFriction;
            const maxImp = mu * load * dt;
            const mag = Math.hypot(longImp, latImp);
            if (mag > maxImp && mag > 0) {
                const s = maxImp / mag;
                longImp *= s;
                latImp *= s;
            }
            _imp.copy(_tFwd).multiplyScalar(longImp).addScaledVector(_tSide, latImp);
            _point.copy(w.contactPoint).addScaledVector(_up, cfg.tire.forceLift);
            body.applyImpulseAtPoint(_imp, _point, true);

            // Sideways sliding speed (for skid sounds / dust later).
            w.slip = Math.abs(vS);
            w.spinSpeed = controls.handbrake && !w.isFront ? 0 : vF / w.radius;
            w.spinAngle += w.spinSpeed * dt;
        });

        // --- Whole-body forces -------------------------------------------------
        // Aerodynamic drag.
        const speedMag = _vel.length();
        body.applyImpulse(_imp.copy(_vel).multiplyScalar(-cfg.aero.drag * speedMag * dt), true);

        // Mild downforce keeps the car planted over crests.
        if (this.groundedWheels >= 2) {
            body.applyImpulse(_imp.copy(_down).multiplyScalar(cfg.air.downforce * speedMag * speedMag * dt), true);
        }

        this.applyRollAssist(speedMag, dt);
        this.applyCorneringAssist(controls, dt);

        // In the air: extra rotational damping plus a little arcade control.
        const airborne = this.groundedWheels === 0;
        if (airborne !== this.airborne) {
            body.setAngularDamping(airborne ? cfg.air.airAngularDamping : cfg.air.groundAngularDamping);
            this.airborne = airborne;
        }
        if (airborne) {
            const pitch = (controls.throttle - controls.brake) * cfg.air.pitchTorque * dt;
            const yaw = controls.steer * cfg.air.yawTorque * dt;
            _imp.copy(_right).multiplyScalar(-pitch).addScaledVector(_up, yaw);
            body.applyTorqueImpulse(_imp, true);
        }

        // Boost: drains a tank, pushes the car forward while it has grip.
        this.boosting = this.engineOn && controls.boost && controls.throttle > 0.1 && this.boostTank > 0 && this.groundedWheels >= 2;
        if (this.boosting) {
            this.boostTank = Math.max(0, this.boostTank - cfg.boost.drainRate * dt);
            body.applyImpulse(_imp.copy(_fwd).multiplyScalar(cfg.boost.force * dt), true);
        } else if (!controls.boost) {
            this.boostTank = Math.min(1, this.boostTank + cfg.boost.rechargeRate * dt);
        }

        // Parked: done last, after every other impulse this step, so nothing can nudge it along.
        // An anchor also removes any slow drift along the ground (suspension can still move).
        if (parked) {
            if (!this.parkAnchor) this.parkAnchor = _pos.clone();
            const n0 = this.wheels[0].contactNormal;
            _imp.copy(_pos).sub(this.parkAnchor);
            _imp.addScaledVector(n0, -_imp.dot(n0)); // drift along the ground only
            if (_imp.lengthSq() > 1e-8) {
                body.setTranslation({ x: _pos.x - _imp.x, y: _pos.y - _imp.y, z: _pos.z - _imp.z }, true);
            }
        } else {
            this.parkAnchor = undefined;
        }
        if (parked) {
            const n = this.wheels[0].contactNormal;
            const v = body.linvel();
            const vn = v.x * n.x + v.y * n.y + v.z * n.z;
            body.setLinvel({ x: n.x * vn, y: n.y * vn, z: n.z * vn }, true); // keep only the suspension's motion
            const av = body.angvel();
            body.setAngvel({ x: av.x * 0.5, y: av.y * 0.5, z: av.z * 0.5 }, true);
            // Cancel the slope's pull at the centre of mass (no pitching, unlike pushing at the tires).
            const gn = -GRAVITY * n.y; // gravity · n
            _imp.set(-n.x * gn, -GRAVITY - n.y * gn, -n.z * gn).multiplyScalar(-cfg.mass * dt);
            body.applyImpulse(_imp, true);
        }

        // Flip detection: on its side or roof and not really moving.
        if (this.uprightness < 0.4 && absSpeed < 3) this.flippedTime += dt;
        else this.flippedTime = 0;
    }
}

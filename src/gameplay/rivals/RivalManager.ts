import * as THREE from 'three';
import { RivalConfig, type RivalType } from '@/config/RivalConfig';
import { GameplayConfig } from '@/config/GameplayConfig';
import { vehicleConfig, vehicleDef } from '@/config/Vehicles';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { burnFuel } from '@/gameplay/run/Survival';
import type { PickupSpot, PickupType } from '@/gameplay/pickups/PickupPlacement';
import type { ControlState } from '@/input/InputManager';
import type { Vehicle } from '@/vehicle/Vehicle';
import type { Obstacle } from '@/world/Houses';
import { RivalCars } from '@/gameplay/rivals/RivalCars';
import { MAX_SLOPE, angleDiff, chooseHeading, clamp, drive, type DriveState, type RivalGround } from '@/gameplay/rivals/RivalDriver';

export type RivalState = 'roam' | 'seek' | 'chase' | 'flee' | 'wreck';

/** One rival. Positions are WORLD coordinates, so origin shifts don't affect them. */
export interface Rival {
    id: number;
    type: RivalType;
    car: Vehicle;
    rideHeight: number;
    /** Its vehicle's settings (fuel use, engine sound). */
    config: VehicleConfigType;
    /** True = a real physics car; false = moved cheaply over the terrain (far away). */
    near: boolean;
    state: RivalState;
    x: number; y: number; z: number;
    /** Direction it faces (0 = +Z, like Vehicle.yaw), and the one it wants to face. */
    heading: number;
    targetHeading: number;
    speed: number;
    wantSpeed: number;
    controls: ControlState;
    driving: DriveState;
    thinkTimer: number;

    health: number;
    maxHealth: number;
    /** 0..1 of a tank (named like RunStats, so burnFuel works on it). */
    fuel: number;
    ammo: number;
    repairKits: number;
    grenades: number;

    /** Fighting or running from the player; `lost` = seconds since it last had you, `calm` = seconds it ignores you. */
    engaged: boolean;
    lost: number;
    calm: number;
    sinceHit: number;
    hitByPlayer: boolean;
    burstLeft: number;
    shotTimer: number;
    ramCooldown: number;
    /** Horizontal velocity last frame, to measure rams. */
    vx: number; vz: number;
    goal: PickupSpot | null;
    /** Seconds left to reach the goal, or (without one) until it looks again. */
    goalTimer: number;
    wreckTime: number;
}

/** Everything the rivals need to know this frame. Positions are RENDER space unless they say otherwise. */
export interface RivalContext {
    player: { x: number; y: number; z: number };
    playerVX: number;
    playerVZ: number;
    runTime: number;
    night: boolean;
    /** Difficulty multiplier on numbers, health and damage. */
    level: number;
    /** Physics interpolation, 0..1. */
    alpha: number;
}

/** What the rivals did since the last report. RENDER space, except where noted. */
export interface RivalReport {
    shots: { from: THREE.Vector3; to: THREE.Vector3; hit: boolean }[];
    /** Health the player lost to bullets (0..1, before armour). */
    damage: number;
    kills: { rival: Rival; byPlayer: boolean }[];
    /** How many just noticed the player. */
    spotted: number;
}

export interface RivalDeps {
    ground: RivalGround;
    origin: FloatingOrigin;
    cars: Pick<RivalCars, 'create' | 'burn' | 'remove'>;
    /** Whether there's solid ground at a WORLD point. */
    solidAt(x: number, z: number): boolean;
    /** Nothing solid between a rival's car and the player (RENDER space points). */
    clearShot(from: THREE.Vector3, to: THREE.Vector3, rival: Vehicle): boolean;
    /** Trees and houses near a WORLD point, in WORLD coordinates. */
    obstaclesNear(x: number, z: number, radius: number): Obstacle[];
    pickups: {
        nearest(type: PickupType, x: number, z: number, maxDist: number): PickupSpot | null;
        isTaken(id: string): boolean;
        take(id: string): void;
    };
}

const THINK_NEAR = 0.25, THINK_FAR = 0.5; // seconds
const FAR_TURN = 1;    // radians per second
const FAR_ACCEL = 5;   // m/s²
const DRAW_DISTANCE = 800;
const AMMO_PER_PICKUP = 60;

/** Spawns the rival survivors and runs them: driving, fighting, scavenging, dying. */
export class RivalManager {
    readonly rivals: Rival[] = [];
    private deps: RivalDeps;
    private spawnTimer = 0;
    private nextId = 1;
    private report = emptyRivalReport();

    constructor(deps: RivalDeps) {
        this.deps = deps;
    }

    // --- every frame -----------------------------------------------------------------------

    /** At 60 Hz, before the physics world steps. */
    fixedUpdate(dt: number): void {
        for (const r of this.rivals) {
            if (!r.near) continue;
            if (r.state === 'wreck') {
                r.controls.throttle = r.controls.brake = r.controls.steer = 0;
                r.controls.handbrake = true;
            } else {
                drive(r.controls, r.driving, r.car.yaw, r.targetHeading, r.car.physics.speed, r.wantSpeed, dt);
            }
            r.car.physics.engineOn = r.state !== 'wreck' && r.fuel > 0;
            r.car.fixedUpdate(r.controls, dt);
        }
    }

    /** At 60 Hz, after the physics world steps. */
    postPhysics(): void {
        for (const r of this.rivals) if (r.near) r.car.postPhysics();
    }

    /** Once per frame while playing. Returns what happened, including hits since last frame. */
    update(dt: number, ctx: RivalContext): RivalReport {
        const { origin } = this.deps;
        const px = origin.toWorldX(ctx.player.x), pz = origin.toWorldZ(ctx.player.z);
        for (let i = this.rivals.length - 1; i >= 0; i--) {
            const r = this.rivals[i];
            const dist = Math.hypot(r.x - px, r.z - pz);
            this.setNear(r, dist);
            if (dt > 0) {
                if (r.state === 'wreck') r.wreckTime -= dt;
                else this.live(r, dt, ctx, px, pz, dist);
                if (r.near) this.readCar(r);
                else if (r.state !== 'wreck') this.moveFar(r, dt);
            }
            this.draw(r, ctx.alpha, dist);
            if (this.isGone(r, dist)) this.removeAt(i);
        }
        this.updateSpawning(dt, ctx, px, pz);
        const done = this.report;
        this.report = emptyRivalReport();
        return done;
    }

    /** New run: remove everyone. */
    clear(): void {
        while (this.rivals.length) this.removeAt(this.rivals.length - 1);
        this.spawnTimer = 0;
        this.report = emptyRivalReport();
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const r of this.rivals) if (r.near) r.car.shift(dx, dz);
    }

    // --- being shot at ---------------------------------------------------------------------

    /** Nearest living rival within `range` and `cone` radians of a direction, with a clear shot. RENDER space. */
    findTarget(x: number, z: number, dirX: number, dirZ: number, cone: number, range: number,
        clear: (r: Rival) => boolean): Rival | null {
        const dir = Math.atan2(dirX, dirZ);
        let best: Rival | null = null;
        let bestDist = range;
        for (const r of this.rivals) {
            if (r.state === 'wreck') continue;
            const dx = r.car.root.position.x - x, dz = r.car.root.position.z - z;
            const d = Math.hypot(dx, dz);
            // A car is a wide target: close up, aiming anywhere at its body counts.
            const width = Math.atan2(1.5, d);
            if (d > bestDist || Math.abs(angleDiff(Math.atan2(dx, dz), dir)) > cone + width || !clear(r)) continue;
            best = r;
            bestDist = d;
        }
        return best;
    }

    targetPoint(r: Rival, out: THREE.Vector3): THREE.Vector3 {
        const p = r.car.root.position;
        return out.set(p.x, p.y + 0.6, p.z);
    }

    /** Take `damage` (in rifle bullets) off a rival. */
    hurt(r: Rival, damage: number, byPlayer: boolean): void {
        if (r.state === 'wreck' || damage <= 0) return;
        r.health -= damage;
        r.sinceHit = 0;
        if (byPlayer) {
            r.hitByPlayer = true;
            r.calm = 0;
            this.engage(r);
        }
        if (r.health > 0) return;
        r.health = 0;
        r.state = 'wreck';
        r.wreckTime = RivalConfig.spawn.wreckTime;
        this.deps.cars.burn(r.car);
        this.report.kills.push({ rival: r, byPlayer: r.hitByPlayer });
    }

    /** A blast at a RENDER point: full damage in the middle, half at the edge. */
    blast(x: number, z: number, radius: number, damage: number, byPlayer: boolean): void {
        const reach = radius + 1.5; // the car's own size
        for (const r of this.rivals) {
            const d = Math.hypot(r.car.root.position.x - x, r.car.root.position.z - z);
            if (d < reach) this.hurt(r, damage * (1 - 0.5 * d / reach), byPlayer);
        }
    }

    /** A rival within `radius` of the player is fighting. */
    hunting(worldX: number, worldZ: number, radius: number): boolean {
        return this.rivals.some((r) => r.state === 'chase' && Math.hypot(r.x - worldX, r.z - worldZ) < radius);
    }

    // --- thinking --------------------------------------------------------------------------

    /** One living rival, one frame: senses, decisions, supplies and shooting. */
    private live(r: Rival, dt: number, ctx: RivalContext, px: number, pz: number, dist: number): void {
        const s = RivalConfig.supplies;
        r.calm -= dt;
        r.sinceHit += dt;
        r.goalTimer -= dt;
        const pedal = r.near ? Math.max(r.controls.throttle, r.controls.brake) : r.speed > 1 ? 0.4 : 0;
        burnFuel(r, r.config.fuel, pedal, false, dt);
        if (r.repairKits > 0 && r.health < r.maxHealth * 0.5 && r.sinceHit > s.repairDelay) {
            r.repairKits--;
            r.health = Math.min(r.maxHealth, r.health + r.maxHealth * s.repairAmount);
        }

        r.thinkTimer -= dt;
        if (r.thinkTimer <= 0) {
            const step = r.near ? THINK_NEAR : THINK_FAR;
            r.thinkTimer = step;
            this.decide(r, step, ctx, dist);
            this.steer(r, ctx, px, pz, dist);
        }
        if (r.goal) this.tryCollect(r);
        if (r.near) {
            this.checkRam(r, dt, dist);
            this.shoot(r, dt, ctx);
        }
    }

    /** Pick a state. */
    private decide(r: Rival, step: number, ctx: RivalContext, dist: number): void {
        const { senses, supplies } = RivalConfig;
        const spot = ctx.night ? senses.spotNight : senses.spotDay;
        const sees = r.calm <= 0 && dist < spot && this.canSee(r, ctx);
        if (sees) {
            this.engage(r);
            r.lost = 0;
        } else if (r.engaged && (dist > senses.loseDistance || (dist > 60 && !this.canSee(r, ctx)))) {
            r.lost += step;
            if (r.lost > senses.loseTime) {
                r.engaged = false;
                r.calm = senses.calmTime;
            }
        }

        if (r.engaged) {
            const hp = r.health / r.maxHealth;
            // Nearly dead: run. Out of ammo: ram while healthy, otherwise run.
            r.state = hp < supplies.fleeHealth || (r.ammo <= 0 && hp < 0.5) ? 'flee' : 'chase';
            r.goal = null;
            return;
        }
        if (r.goal && (r.goalTimer <= 0 || this.deps.pickups.isTaken(r.goal.id))) {
            r.goal = null;
            r.goalTimer = 10;
        }
        if (!r.goal && r.goalTimer <= 0) {
            const need = this.need(r);
            r.goal = need && this.deps.pickups.nearest(need, r.x, r.z, supplies.seekRange);
            r.goalTimer = r.goal ? 90 : 10;
        }
        r.state = r.goal ? 'seek' : 'roam';
    }

    /** What it's shortest of. */
    private need(r: Rival): PickupType | null {
        const s = RivalConfig.supplies;
        if (r.fuel < s.lowFuel) return 'fuel';
        if (r.ammo < s.lowAmmo) return 'gun';
        if (r.repairKits === 0 && r.health < r.maxHealth * 0.6) return 'repair';
        return null;
    }

    /** Where to point the car and how fast to go. */
    private steer(r: Rival, ctx: RivalContext, px: number, pz: number, dist: number): void {
        const keep = RivalConfig.driving.keepDistance;
        const toPlayer = Math.atan2(px - r.x, pz - r.z);
        let desired: number | null = null;
        let want = r.type.roamSpeed;
        if (r.state === 'chase') {
            const playerSpeed = Math.hypot(ctx.playerVX, ctx.playerVZ);
            desired = toPlayer;
            want = r.type.chaseSpeed;
            if (r.ammo > 0 && dist < keep * 2) {
                if (playerSpeed < 4) {
                    // You've stopped: circle you, firing.
                    const around = Math.atan2(r.x - px, r.z - pz) + 0.7;
                    desired = Math.atan2(px + Math.sin(around) * keep - r.x, pz + Math.cos(around) * keep - r.z);
                    want = 9;
                } else {
                    // Sit behind you at shooting distance.
                    want = clamp(playerSpeed + (dist - keep) * 0.5, 3, r.type.chaseSpeed);
                }
            }
        } else if (r.state === 'flee') {
            desired = toPlayer + Math.PI;
            want = r.type.chaseSpeed;
        } else if (r.state === 'seek' && r.goal) {
            desired = Math.atan2(r.goal.x - r.x, r.goal.z - r.z);
            want = clamp(Math.hypot(r.goal.x - r.x, r.goal.z - r.z) * 0.6, 4, r.type.roamSpeed);
        }
        r.wantSpeed = r.fuel > 0 ? want : 0;
        r.targetHeading = chooseHeading(this.deps.ground, {
            x: r.x, z: r.z, heading: r.heading, desired,
            drift: r.calm <= 0 ? toPlayer : undefined,
            obstacles: r.near ? this.deps.obstaclesNear(r.x, r.z, RivalConfig.driving.lookAhead + 5) : undefined,
        });
    }

    private engage(r: Rival): void {
        if (r.engaged) return;
        r.engaged = true;
        r.lost = 0;
        this.report.spotted++;
    }

    /** No hill between it and the player. */
    private canSee(r: Rival, ctx: RivalContext): boolean {
        const { ground, origin } = this.deps;
        const px = origin.toWorldX(ctx.player.x), pz = origin.toWorldZ(ctx.player.z);
        const eye = r.y + 1, target = ctx.player.y + 1;
        for (let i = 1; i < 12; i++) {
            const t = i / 12;
            const y = eye + (target - eye) * t;
            if (ground.groundAt(r.x + (px - r.x) * t, y, r.z + (pz - r.z) * t) > y) return false;
        }
        return true;
    }

    private tryCollect(r: Rival): void {
        const g = r.goal!;
        if (Math.hypot(g.x - r.x, g.z - r.z) > 5) return;
        if (!this.deps.pickups.isTaken(g.id)) {
            this.deps.pickups.take(g.id);
            if (g.type === 'fuel') r.fuel = Math.min(1, r.fuel + GameplayConfig.pickups.fuelAmount);
            else if (g.type === 'gun') r.ammo += AMMO_PER_PICKUP;
            else if (g.type === 'repair') r.repairKits++;
            else r.grenades++;
        }
        r.goal = null;
        r.goalTimer = 1;
    }

    // --- fighting --------------------------------------------------------------------------

    private shoot(r: Rival, dt: number, ctx: RivalContext): void {
        const g = RivalConfig.gun;
        r.shotTimer -= dt;
        if (!r.engaged || r.ammo <= 0 || r.shotTimer > 0) return;
        const from = this.targetPoint(r, new THREE.Vector3());
        const to = new THREE.Vector3(ctx.player.x, ctx.player.y + 0.6, ctx.player.z);
        if (from.distanceTo(to) > g.range || !this.deps.clearShot(from, to, r.car)) {
            r.shotTimer = 0.2;
            return;
        }
        r.ammo--;
        if (--r.burstLeft <= 0) {
            r.burstLeft = g.burst;
            r.shotTimer = g.burstPause;
        } else {
            r.shotTimer = 1 / g.fireRate;
        }
        // Harder to hit the faster either car is going.
        const fast = Math.min(1, Math.max(Math.abs(r.speed), Math.hypot(ctx.playerVX, ctx.playerVZ)) / g.fastSpeed);
        const hit = Math.random() < g.hitChanceSlow + (g.hitChanceFast - g.hitChanceSlow) * fast;
        if (hit) this.report.damage += g.damage * ctx.level;
        else to.add(new THREE.Vector3((Math.random() - 0.5) * 5, Math.random() * 2, (Math.random() - 0.5) * 5));
        this.report.shots.push({ from, to, hit });
    }

    /** The player's car hit it: a sudden change of speed with the player right there. */
    private checkRam(r: Rival, dt: number, dist: number): void {
        const v = r.car.body.linvel();
        const change = Math.hypot(v.x - r.vx, v.z - r.vz);
        r.vx = v.x;
        r.vz = v.z;
        r.ramCooldown -= dt;
        const { ram, safeRam } = RivalConfig.damageTaken;
        if (dist > 7 || r.ramCooldown > 0 || change < safeRam) return;
        r.ramCooldown = 0.5;
        this.hurt(r, (change - safeRam) * ram + 1, true);
    }

    // --- moving ----------------------------------------------------------------------------

    /** Swap between a physics car (close) and cheap movement (far). */
    private setNear(r: Rival, dist: number): void {
        const { enter, exit } = RivalConfig.physics;
        const solid = this.deps.solidAt(r.x, r.z);
        if (!r.near && r.state !== 'wreck' && dist < enter && solid) {
            r.near = true;
            this.placeCar(r, 0.3);
            r.vx = Math.sin(r.heading) * r.speed;
            r.vz = Math.cos(r.heading) * r.speed;
            r.car.body.setLinvel({ x: r.vx, y: 0, z: r.vz }, true);
        } else if (r.near && (dist > exit || !solid)) {
            r.near = false;
            r.car.body.setEnabled(false);
        }
    }

    /** Stand the physics car on the ground where the rival is. */
    private placeCar(r: Rival, lift: number): void {
        const { ground, origin } = this.deps;
        const y = ground.groundAt(r.x, r.y + 1, r.z) + r.rideHeight + lift;
        r.car.body.setEnabled(true);
        r.car.resetAt(origin.toRenderX(r.x), y, origin.toRenderZ(r.z), r.heading);
        r.car.body.setRotation(this.groundTilt(r), true);
        r.car.postPhysics();
        r.car.postPhysics();
        r.driving.stuck = r.driving.reverse = 0;
    }

    private readCar(r: Rival): void {
        const { ground, origin } = this.deps;
        const p = r.car.position;
        r.x = origin.toWorldX(p.x);
        r.y = p.y;
        r.z = origin.toWorldZ(p.z);
        r.heading = r.car.yaw;
        r.speed = r.car.physics.speed;
        // Upside down, or fell through the ground: put it back on its wheels.
        const fell = p.y < ground.groundAt(r.x, p.y, r.z) - 5;
        if (r.state !== 'wreck' && (fell || r.car.physics.flippedTime > 4)) {
            if (fell) r.y = ground.groundAt(r.x, Infinity, r.z);
            this.placeCar(r, 0.5);
        }
    }

    private moveFar(r: Rival, dt: number): void {
        const diff = angleDiff(r.targetHeading, r.heading);
        r.heading += clamp(diff, -FAR_TURN * dt, FAR_TURN * dt);
        const want = Math.abs(diff) > 1 ? r.wantSpeed * 0.3 : r.wantSpeed;
        r.speed += clamp(want - r.speed, -FAR_ACCEL * dt, FAR_ACCEL * dt);
        r.x += Math.sin(r.heading) * r.speed * dt;
        r.z += Math.cos(r.heading) * r.speed * dt;
        r.y = this.deps.ground.sample(r.x, r.z).height + r.rideHeight;
    }

    private draw(r: Rival, alpha: number, dist: number): void {
        const root = r.car.root;
        root.visible = dist < DRAW_DISTANCE;
        if (r.near) {
            r.car.render(alpha);
            return;
        }
        const { origin } = this.deps;
        root.position.set(origin.toRenderX(r.x), r.y, origin.toRenderZ(r.z));
        if (root.visible) root.quaternion.copy(this.groundTilt(r));
    }

    /** Facing `heading`, tilted to lie on the ground. */
    private groundTilt(r: Rival): THREE.Quaternion {
        const n = this.deps.ground.normal(r.x, r.z, { x: 0, y: 1, z: 0 }, 2);
        return _tilt.setFromUnitVectors(UP, _normal.set(n.x, n.y, n.z)).multiply(_yaw.setFromAxisAngle(UP, r.heading));
    }

    // --- coming and going ------------------------------------------------------------------

    private isGone(r: Rival, dist: number): boolean {
        if (dist > RivalConfig.spawn.despawn) return true;
        if (r.state === 'wreck') return r.wreckTime <= 0 || !r.near;
        return r.fuel <= 0 && dist > 400; // stranded and out of sight: make room for another
    }

    private removeAt(i: number): void {
        this.deps.cars.remove(this.rivals[i].car);
        this.rivals.splice(i, 1);
    }

    private updateSpawning(dt: number, ctx: RivalContext, px: number, pz: number): void {
        const s = RivalConfig.spawn;
        if (dt <= 0 || ctx.runTime < s.graceTime) return;
        this.spawnTimer -= dt;
        if (this.spawnTimer > 0) return;
        this.spawnTimer = s.interval;

        const alive = this.rivals.filter((r) => r.state !== 'wreck').length;
        const max = ctx.night ? s.maxNight : Math.max(1, Math.round(s.maxDay * ctx.level));
        if (alive >= max || Math.random() > (ctx.night ? s.chanceNight : s.chanceDay)) return;
        const spot = this.findSpot(px, pz);
        if (spot) this.spawn(pickType(), spot.x, spot.z, ctx.level);
    }

    /** Put a rival at a WORLD position. Null while its model is still loading. */
    spawn(type: RivalType, x: number, z: number, level = 1): Rival | null {
        const car = this.deps.cars.create(type.vehicle);
        if (!car) return null;
        const s = RivalConfig.supplies;
        const heading = Math.random() * Math.PI * 2;
        const rideHeight = RivalCars.rideHeight(type.vehicle, car);
        const r: Rival = {
            id: this.nextId++, type, car, rideHeight, config: vehicleConfig(vehicleDef(type.vehicle)), near: false, state: 'roam',
            x, y: this.deps.ground.sample(x, z).height + rideHeight, z,
            heading, targetHeading: heading, speed: 0, wantSpeed: 0,
            controls: { throttle: 0, brake: 0, steer: 0, handbrake: false, boost: false },
            driving: { stuck: 0, reverse: 0 }, thinkTimer: 0,
            health: type.health * level, maxHealth: type.health * level,
            fuel: between(s.fuel), ammo: Math.round(between(s.ammo)),
            repairKits: Math.round(between(s.repairKits)), grenades: Math.round(between(s.grenades)),
            engaged: false, lost: 0, calm: 0, sinceHit: 99, hitByPlayer: false,
            burstLeft: RivalConfig.gun.burst, shotTimer: 1, ramCooldown: 0, vx: 0, vz: 0,
            goal: null, goalTimer: 0, wreckTime: 0,
        };
        this.rivals.push(r);
        return r;
    }

    /** Dry, gentle ground in the spawn ring. The first tries must be on a road. */
    private findSpot(px: number, pz: number): { x: number; z: number } | null {
        const { minDistance, maxDistance } = RivalConfig.spawn;
        const { ground } = this.deps;
        for (let i = 0; i < 24; i++) {
            const angle = Math.random() * Math.PI * 2;
            const distance = minDistance + Math.random() * (maxDistance - minDistance);
            let x = px + Math.sin(angle) * distance;
            let z = pz + Math.cos(angle) * distance;
            const road = ground.nearestRoad(x, z, 150);
            if (road) ({ x, z } = road);
            else if (i < 16) continue;
            if (Math.hypot(x - px, z - pz) < minDistance) continue; // the road moved it too close
            if (ground.isUnderwater(x, z) || ground.slope(x, z) > MAX_SLOPE) continue;
            return { x, z };
        }
        return null;
    }
}

/** What a dead rival leaves behind: whatever it had left. */
export function rivalLoot(r: Pick<Rival, 'fuel' | 'ammo' | 'repairKits' | 'grenades'>): PickupType[] {
    const loot: PickupType[] = [];
    const add = (type: PickupType, n: number) => { for (let i = 0; i < n; i++) loot.push(type); };
    add('fuel', Math.min(2, Math.floor(r.fuel / GameplayConfig.pickups.fuelAmount)));
    add('gun', Math.min(2, Math.round(r.ammo / AMMO_PER_PICKUP)));
    add('repair', r.repairKits);
    add('grenade', r.grenades);
    return loot;
}

export function emptyRivalReport(): RivalReport {
    return { shots: [], damage: 0, kills: [], spotted: 0 };
}

function between(range: readonly number[]): number {
    return range[0] + Math.random() * (range[1] - range[0]);
}

/** A random type, weighted by `share`. */
function pickType(): RivalType {
    const { types } = RivalConfig;
    let roll = Math.random() * types.reduce((sum, t) => sum + t.share, 0);
    for (const t of types) {
        roll -= t.share;
        if (roll <= 0) return t;
    }
    return types[0];
}

const UP = new THREE.Vector3(0, 1, 0);
const _normal = new THREE.Vector3();
const _tilt = new THREE.Quaternion();
const _yaw = new THREE.Quaternion();

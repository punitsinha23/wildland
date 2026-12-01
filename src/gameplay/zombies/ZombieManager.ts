import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';
import type { ClipName, ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import { ZombieRenderer } from '@/gameplay/zombies/ZombieRenderer';
import type { HordeContact } from '@/gameplay/zombies/HordePhysics';

type ZState = 'wander' | 'idle' | 'chase' | 'attack' | 'dying';

interface Zombie {
    alive: boolean;
    state: ZState;
    /** RENDER-space position (shifted with the floating origin), heading (0 = facing +Z). */
    x: number; y: number; z: number;
    yaw: number;
    speed: number;
    /** Per-zombie variety. */
    speedMul: number;
    scale: number;
    tint: THREE.Color;
    // Animation (with a short cross-fade when the clip changes).
    clip: ClipName; time: number;
    fromClip: ClipName; fromTime: number; fade: number;
    // Wandering.
    wanderYaw: number; thinkTimer: number;
    // Thrown by the truck.
    vx: number; vy: number; vz: number; deadTime: number;
    /** Time since this zombie was last updated (far ones update less often). */
    pending: number;
    /** Seconds until it next groans. */
    voiceTimer: number;
    /** Thrown body has hit the ground (`justLanded` is set on that frame, for the blood pool). */
    landed: boolean;
    justLanded: boolean;
    /** Metres slid since the last blood smear. */
    trail: number;
    /** Seconds spent chasing (day zombies give up), and seconds left ignoring the truck after giving up. */
    chaseTime: number;
    calm: number;
}

export type ZombieVoice = 'groan' | 'snarl' | 'scream';

/** What the zombies did to the truck this frame. */
export interface ZombieReport {
    /** World positions of zombies killed this frame (for coin drops). */
    kills: { x: number; y: number; z: number }[];
    /** Health the truck lost (0..1): attacks plus impacts from kills. */
    damage: number;
    /** Fraction of speed to take off the truck (it ploughed through bodies). */
    slowdown: number;
    /** Zombies clawing at the truck right now. */
    attackers: number;
    /** Where blood should spray (RENDER space) and the truck's velocity that threw them. */
    hits: { x: number; y: number; z: number; vx: number; vz: number }[];
    /** Where thrown bodies landed (RENDER space): blood pools. */
    landings: { x: number; z: number }[];
    /** Blood smeared by sliding bodies (RENDER space, yaw = direction of the slide). */
    smears: { x: number; z: number; yaw: number }[];
    /** Zombies touching the truck (grabbing or in the way), for the horde physics. */
    contacts: HordeContact[];
    /** Sounds to play this frame (RENDER space). */
    voices: { x: number; y: number; z: number; kind: ZombieVoice }[];
}

/** What the manager needs to know about the truck and the world each frame. */
export interface ZombieContext {
    /** Truck position (render space), heading, horizontal velocity (m/s). */
    car: THREE.Vector3;
    carYaw: number;
    carVX: number;
    carVZ: number;
    /** Where the camera looks (yaw, radians) so new zombies appear out of sight. */
    viewYaw: number;
    /** 0 = full day, 1 = night. */
    night: number;
    /** Seconds into the run (the horde grows). */
    runTime: number;
    /** Render ↔ world for terrain queries. */
    toWorldX: (x: number) => number;
    toWorldZ: (z: number) => number;
}

/** Truck collision box (car space, metres) — matches VehicleConfig.chassis roughly, plus bumpers. */
const CAR_HALF_WIDTH = 1.05;
const CAR_FRONT = 2.25;
const CAR_BACK = -2.9;
const ZOMBIE_RADIUS = 0.35;
const FADE_TIME = 0.25;
/** The model faces +Z in bind pose. */
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The horde: a fixed pool of zombies around the truck. Spawns them out of sight, runs a
 * small state machine per zombie (wander → notice → chase → attack), handles the truck
 * ploughing through them, and draws them all with one instanced mesh.
 *
 * No physics bodies: movement follows the terrain height function and hits are a cheap
 * box-vs-circle test in the truck's frame.
 */
export class ZombieManager {
    private pool: Zombie[] = [];
    private renderer: ZombieRenderer;
    private height: (worldX: number, worldZ: number) => number;
    private slope: (worldX: number, worldZ: number) => number;
    private spawnTimer = 0;
    /** Zombies in the 'attack' state (hanging on the truck), counted each update. */
    private grabbers = 0;
    private frame = 0;
    private rng: () => number;
    private cfg = GameplayConfig.zombies;
    /** Smears left by sliding bodies this frame (handed out in the report). */
    private smears: ZombieReport['smears'] = [];
    /** Debug / tuning: false stops spawning (existing ones stay). */
    spawning = true;

    constructor(scene: THREE.Scene, asset: ZombieAsset, terrain: { height: (x: number, z: number) => number; slope: (x: number, z: number) => number },
        seed: number) {
        this.height = terrain.height;
        this.slope = terrain.slope;
        this.rng = mulberry32(seed ^ 0x5eed2b1e);
        this.renderer = new ZombieRenderer(scene, asset, this.cfg.max);
        for (let i = 0; i < this.cfg.max; i++) this.pool.push(blank());
    }

    get active(): number { return this.pool.filter((z) => z.alive).length; }

    /** Living zombies within nearRadius of the truck (the number the spawn target is about). */
    private nearCount(ctx: ZombieContext): number {
        const r2 = this.cfg.nearRadius ** 2;
        let n = 0;
        for (const z of this.pool) {
            if (z.alive && z.state !== 'dying' && (z.x - ctx.car.x) ** 2 + (z.z - ctx.car.z) ** 2 < r2) n++;
        }
        return n;
    }

    /** Remove every zombie (new run, back to the menu). */
    clear(): void {
        for (const z of this.pool) z.alive = false;
        this.spawnTimer = 0;
        this.renderer.commit(0);
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const z of this.pool) { z.x -= dx; z.z -= dz; }
    }

    /** Per frame while playing. `dt` 0 freezes them (paused). */
    update(dt: number, ctx: ZombieContext): ZombieReport {
        const report: ZombieReport = { kills: [], damage: 0, slowdown: 0, attackers: 0, hits: [], landings: [], smears: this.smears, contacts: [], voices: [] };
        this.smears.length = 0;
        this.frame++;
        this.grabbers = 0;
        for (const z of this.pool) if (z.alive && z.state === 'attack') this.grabbers++;
        if (dt > 0) {
            this.spawn(dt, ctx);
            const cosY = Math.cos(ctx.carYaw), sinY = Math.sin(ctx.carYaw);
            for (let i = 0; i < this.pool.length; i++) {
                const z = this.pool[i];
                if (!z.alive) continue;
                const dx = z.x - ctx.car.x, dz = z.z - ctx.car.z;
                const dist = Math.hypot(dx, dz);
                if (dist > this.cfg.despawnDistance) { z.alive = false; continue; }
                // Far zombies only think every 4th frame (with the time they missed).
                z.pending += dt;
                if (dist > 45 && (i + this.frame) % 4 !== 0 && z.state !== 'dying') continue;
                const step = z.pending;
                z.pending = 0;
                this.think(z, step, ctx, dist);
                this.voice(z, step, dist, report);
                if (z.justLanded) { z.justLanded = false; report.landings.push({ x: z.x, z: z.z }); }
                if (z.state !== 'dying') this.hitTest(z, step, ctx, cosY, sinY, report);
            }
            this.separate();
        }
        this.draw();
        return report;
    }

    // --- spawning ------------------------------------------------------------------------

    private spawn(dt: number, ctx: ZombieContext): void {
        if (!this.spawning) return;
        const c = this.cfg;
        // The horde grows the longer you survive — at night. By day it stays a few stragglers.
        const grown = Math.min(c.nightMax, c.nightCount + c.growthPerMinute * ctx.runTime / 60);
        const target = Math.min(c.max, Math.round(c.dayCount + (grown - c.dayCount) * ctx.night));
        this.spawnTimer -= dt;
        if (this.spawnTimer > 0) return;
        this.spawnTimer = c.spawnInterval / (1 + ctx.night); // twice as fast at night
        if (this.nearCount(ctx) >= target) return;
        const z = this.pool.find((p) => !p.alive);
        if (!z) return;
        // Behind or beside the camera, never straight ahead in view.
        for (let attempt = 0; attempt < 6; attempt++) {
            const a = ctx.viewYaw + Math.PI + (this.rng() - 0.5) * Math.PI * 1.3;
            const r = c.spawnMin + this.rng() * (c.spawnMax - c.spawnMin);
            const x = ctx.car.x + Math.sin(a) * r, zz = ctx.car.z + Math.cos(a) * r;
            const wx = ctx.toWorldX(x), wz = ctx.toWorldZ(zz);
            if (this.slope(wx, wz) > 35) continue; // not on cliffs
            Object.assign(z, blank(), {
                alive: true, state: this.rng() < 0.35 ? 'idle' : 'wander',
                x, z: zz, y: this.height(wx, wz), yaw: this.rng() * Math.PI * 2,
                speedMul: 0.8 + this.rng() * 0.4, scale: 0.92 + this.rng() * 0.16,
                wanderYaw: this.rng() * Math.PI * 2, thinkTimer: 1 + this.rng() * 4,
                voiceTimer: 2 + this.rng() * 10,
            });
            z.tint.setHSL(0.08 + this.rng() * 0.25, 0.1 + this.rng() * 0.15, 0.85 + this.rng() * 0.15);
            z.clip = z.fromClip = z.state === 'idle' ? 'idle' : 'walk';
            z.time = this.rng() * 2; // don't all step in sync
            return;
        }
    }

    // --- behaviour -----------------------------------------------------------------------

    private think(z: Zombie, dt: number, ctx: ZombieContext, dist: number): void {
        const c = this.cfg;
        z.fade = Math.min(1, z.fade + dt / FADE_TIME);
        z.time += dt * (z.clip === 'walk' ? Math.min(2.2, Math.max(0.4, z.speed / c.walkSpeed)) : z.clip === 'run' ? z.speedMul : 1);
        z.fromTime += dt;

        if (z.state === 'dying') { this.fly(z, dt, ctx); return; }

        // Day ↔ night personality: 0 = lone, easily bored stragglers; 1 = relentless horde.
        const night = ctx.night;
        const notice = c.noticeDay + (c.noticeNight - c.noticeDay) * night;
        z.calm = Math.max(0, z.calm - dt);
        if ((z.state === 'wander' || z.state === 'idle') && dist < notice && z.calm <= 0) this.startChase(z, ctx);
        if (z.state === 'chase' || z.state === 'attack') {
            z.chaseTime += dt;
            // By day they lose interest; from dusk on they don't let go.
            const relentless = night > 0.5;
            const bored = !relentless && z.chaseTime > c.dayPatience * (1 + night * 2);
            const lost = dist > (relentless ? c.despawnDistance : notice * 1.8);
            if (bored || lost) { z.state = 'wander'; z.calm = relentless ? 0 : c.dayCalm; z.wanderYaw = z.yaw + Math.PI; }
        }

        let targetYaw = z.yaw;
        let targetSpeed = 0;
        if (z.state === 'chase') {
            // Cut corners: aim where the truck will be in a moment — but only when it's passing
            // by or driving away. If it's coming straight at them, leading would aim past
            // themselves and they'd run off ahead of it.
            const closing = dist > 0 ? (ctx.carVX * (z.x - ctx.car.x) + ctx.carVZ * (z.z - ctx.car.z)) / dist : 0;
            const lead = closing > 1 ? 0 : Math.min(1.2, dist / 12);
            const tx = ctx.car.x + ctx.carVX * lead, tz = ctx.car.z + ctx.carVZ * lead;
            targetYaw = Math.atan2(tx - z.x, tz - z.z);
            targetSpeed = (c.dayChaseSpeed + (c.runSpeed - c.dayChaseSpeed) * night) * z.speedMul;
            this.setClip(z, targetSpeed < 3.2 ? 'walk' : 'run'); // a day zombie stumbles after you, a night one sprints
        } else if (z.state === 'attack') {
            targetYaw = Math.atan2(ctx.car.x - z.x, ctx.car.z - z.z);
            this.setClip(z, 'attack');
        } else {
            z.thinkTimer -= dt;
            if (z.thinkTimer <= 0) {
                z.thinkTimer = 2 + this.rng() * 5;
                z.state = this.rng() < 0.3 ? 'idle' : 'wander';
                z.wanderYaw = z.yaw + (this.rng() - 0.5) * 2.5;
            }
            if (z.state === 'wander') { targetYaw = z.wanderYaw; targetSpeed = c.walkSpeed * z.speedMul; }
            this.setClip(z, z.state === 'wander' ? 'walk' : 'idle');
        }

        // Turn at a limited rate, ease speed, follow the ground.
        const turn = wrap(targetYaw - z.yaw);
        z.yaw += Math.sign(turn) * Math.min(Math.abs(turn), 4 * dt);
        z.speed += (targetSpeed - z.speed) * Math.min(1, 4 * dt);
        z.x += Math.sin(z.yaw) * z.speed * dt;
        z.z += Math.cos(z.yaw) * z.speed * dt;
        z.y = this.height(ctx.toWorldX(z.x), ctx.toWorldZ(z.z));
    }

    /**
     * A zombie locks on to the truck. At night it brings the others near it: one sighting
     * turns the whole pack around (no chain reaction — just the ones within herdRadius).
     */
    private startChase(z: Zombie, ctx: ZombieContext): void {
        z.state = 'chase';
        z.chaseTime = 0;
        if (ctx.night <= 0.5) return;
        const r2 = this.cfg.herdRadius ** 2;
        for (const o of this.pool) {
            if (!o.alive || o === z || (o.state !== 'wander' && o.state !== 'idle')) continue;
            if ((o.x - z.x) ** 2 + (o.z - z.z) ** 2 < r2) { o.state = 'chase'; o.chaseTime = 0; o.calm = 0; }
        }
    }

    /**
     * Truck vs zombie, in the truck's frame (x = left/right, z = forward). Fast hit → dead
     * zombie thrown ahead of the truck. Slow contact → pushed out, and it starts clawing.
     */
    private hitTest(z: Zombie, dt: number, ctx: ZombieContext, cosY: number, sinY: number, report: ZombieReport): void {
        const c = this.cfg;
        const dx = z.x - ctx.car.x, dz = z.z - ctx.car.z;
        if (dx * dx + dz * dz > 25) { if (z.state === 'attack') z.state = 'chase'; return; }
        const lz = dx * sinY + dz * cosY;   // along the truck
        const lx = dx * cosY - dz * sinY;   // across it
        const r = ZOMBIE_RADIUS;
        // Distance from the zombie to the box (0 = touching or inside).
        const ox = Math.max(0, Math.abs(lx) - CAR_HALF_WIDTH);
        const oz = Math.max(0, lz - CAR_FRONT, CAR_BACK - lz);
        const gap = Math.hypot(ox, oz) - r;

        const carSpeed = Math.hypot(ctx.carVX, ctx.carVZ);
        if (gap <= 0) {
            // How fast the truck is moving INTO this zombie.
            const d = Math.hypot(dx, dz) || 1;
            const closing = (ctx.carVX * dx + ctx.carVZ * dz) / d;
            if (closing > c.killSpeed) { this.kill(z, ctx, closing, report); return; }
            // Push it out through the nearest side of the box.
            const px = CAR_HALF_WIDTH + r - Math.abs(lx);
            const pf = CAR_FRONT + r - lz, pb = lz - (CAR_BACK - r);
            if (px < pf && px < pb) {
                const s = Math.sign(lx) || 1;
                z.x += cosY * px * s; z.z -= sinY * px * s;
            } else if (pf < pb) { z.x += sinY * pf; z.z += cosY * pf; }
            else { z.x -= sinY * pb; z.z -= cosY * pb; }
            if (z.state !== 'attack') report.contacts.push({ x: z.x, z: z.z, grab: false, phase: 0 });
        }
        // Close to a slow truck: attack it.
        if (z.state === 'chase' && gap < c.attackRange && carSpeed < c.attackMaxCarSpeed && this.grabbers < c.maxGrabbers) {
            z.state = 'attack';
            this.grabbers++;
        }
        if (z.state === 'attack') {
            if (gap > c.attackRange + 0.6 || carSpeed > c.shakeOffSpeed) z.state = 'chase';
            else {
                report.damage += c.attackDamagePerSecond * dt;
                report.attackers++;
                report.contacts.push({ x: z.x, z: z.z, grab: true, phase: z.speedMul * 7 });
            }
        }
    }

    private kill(z: Zombie, ctx: ZombieContext, closing: number, report: ZombieReport): void {
        const c = this.cfg;
        z.state = 'dying';
        z.deadTime = 0;
        // Facing the truck → falls on its back; hit from behind → falls forward.
        const facing = Math.sin(z.yaw) * (ctx.car.x - z.x) + Math.cos(z.yaw) * (ctx.car.z - z.z) > 0;
        this.setClip(z, facing ? 'fallBack' : 'fallForward', true);
        // Thrown along with the truck, a bit sideways and up.
        const side = (this.rng() - 0.5) * 4;
        z.vx = ctx.carVX * 0.85 + Math.cos(ctx.carYaw) * side;
        z.vz = ctx.carVZ * 0.85 - Math.sin(ctx.carYaw) * side;
        z.vy = 2.5 + closing * 0.18;
        report.kills.push({ x: ctx.toWorldX(z.x), y: z.y, z: ctx.toWorldZ(z.z) });
        report.hits.push({ x: z.x, y: z.y, z: z.z, vx: ctx.carVX, vz: ctx.carVZ });
        report.voices.push({ x: z.x, y: z.y + 1.5, z: z.z, kind: 'scream' });
        report.damage += c.killDamage;
        report.slowdown += c.killSlowdown;
    }

    /** Thrown body: ballistic until it lands, slides to a stop, lies there, sinks away. */
    private fly(z: Zombie, dt: number, ctx: ZombieContext): void {
        z.deadTime += dt;
        const ground = this.height(ctx.toWorldX(z.x), ctx.toWorldZ(z.z));
        if (z.y > ground + 0.01 || z.vy > 0) {
            z.vy -= 15 * dt;
            z.x += z.vx * dt; z.y += z.vy * dt; z.z += z.vz * dt;
            if (z.y <= ground) {
                z.y = ground; z.vy = 0;
                if (!z.landed) { z.landed = true; z.justLanded = true; }
            }
        } else {
            const k = Math.max(0, 1 - 5 * dt);
            z.vx *= k; z.vz *= k;
            z.x += z.vx * dt; z.z += z.vz * dt;
            // A body sliding along the ground leaves a trail.
            const slide = Math.hypot(z.vx, z.vz);
            z.trail += slide * dt;
            if (slide > 0.8 && z.trail > 0.7) { z.trail = 0; this.smears.push({ x: z.x, z: z.z, yaw: Math.atan2(z.vx, z.vz) }); }
            z.y = ground - Math.max(0, z.deadTime - 5) * 0.6; // after 5 s, sink into the ground
        }
        if (z.deadTime > 7) z.alive = false;
    }

    /** Now and then a zombie makes a noise: snarls while chasing, groans otherwise. Only nearby ones. */
    private voice(z: Zombie, dt: number, dist: number, report: ZombieReport): void {
        if (z.state === 'dying') return;
        z.voiceTimer -= dt;
        if (z.voiceTimer > 0) return;
        const chasing = z.state === 'chase' || z.state === 'attack';
        z.voiceTimer = chasing ? 2.5 + this.rng() * 4 : 6 + this.rng() * 10;
        if (dist < 70) report.voices.push({ x: z.x, y: z.y + 1.6, z: z.z, kind: chasing ? 'snarl' : 'groan' });
    }

    /** Keep zombies from walking inside each other (cheap: the pool is small). */
    private separate(): void {
        const min = ZOMBIE_RADIUS * 2;
        for (let i = 0; i < this.pool.length; i++) {
            const a = this.pool[i];
            if (!a.alive || a.state === 'dying') continue;
            for (let j = i + 1; j < this.pool.length; j++) {
                const b = this.pool[j];
                if (!b.alive || b.state === 'dying') continue;
                const dx = b.x - a.x, dz = b.z - a.z;
                const d2 = dx * dx + dz * dz;
                if (d2 >= min * min || d2 < 1e-6) continue;
                const d = Math.sqrt(d2), push = (min - d) / 2;
                a.x -= (dx / d) * push; a.z -= (dz / d) * push;
                b.x += (dx / d) * push; b.z += (dz / d) * push;
            }
        }
    }

    private setClip(z: Zombie, clip: ClipName, restart = false): void {
        if (z.clip === clip && !restart) return;
        z.fromClip = z.clip;
        z.fromTime = z.time;
        z.clip = clip;
        z.time = restart || !this.isLoop(clip) ? 0 : this.rng() * this.renderer.duration(clip);
        z.fade = 0;
    }

    private isLoop(clip: ClipName): boolean {
        return clip !== 'fallBack' && clip !== 'fallForward';
    }

    private draw(): void {
        let n = 0;
        for (const z of this.pool) {
            if (!z.alive) continue;
            _pos.set(z.x, z.y, z.z);
            _quat.setFromAxisAngle(UP, z.yaw);
            _scale.setScalar(z.scale);
            _mat.compose(_pos, _quat, _scale);
            this.renderer.set(n++, _mat, z.tint, z.clip, z.time, z.fromClip, z.fromTime, z.fade);
        }
        this.renderer.commit(n);
    }
}

function blank(): Zombie {
    return {
        alive: false, state: 'wander', x: 0, y: 0, z: 0, yaw: 0, speed: 0, speedMul: 1, scale: 1,
        tint: new THREE.Color(1, 1, 1), clip: 'idle', time: 0, fromClip: 'idle', fromTime: 0, fade: 1,
        wanderYaw: 0, thinkTimer: 0, vx: 0, vy: 0, vz: 0, deadTime: 0, pending: 0,
        voiceTimer: 0, landed: false, justLanded: false, trail: 0, chaseTime: 0, calm: 0,
    };
}

/** Small seeded PRNG (spawns follow the seed, so a server could reproduce them). */
function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function wrap(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();

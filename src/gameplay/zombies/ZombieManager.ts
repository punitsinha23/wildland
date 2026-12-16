import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import type { ClipName, ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import { ZombieRenderer } from '@/gameplay/zombies/ZombieRenderer';
import type { HordeContact } from '@/gameplay/zombies/HordePhysics';
import type { Obstacle } from '@/world/Houses';
import type { TunnelHit } from '@/world/TerrainGenerator';
import { TunnelConfig, floorAt, tunnelPoint, type TunnelSpot } from '@/world/TunnelPlacement';

export type ZombieType = 'runner' | 'walker' | 'crawler' | 'boss' | 'soldier';
export const ZOMBIE_TYPES: ZombieType[] = ['runner', 'walker', 'crawler', 'boss', 'soldier']; // sent by index: add new kinds at the end
/** The kinds that make up the crowd; bosses come on their own schedule. */
const CROWD_TYPES = ['runner', 'walker', 'crawler', 'soldier'] as const;
type ZState = 'wander' | 'idle' | 'chase' | 'attack' | 'fuse' | 'dying';

interface Zombie {
    alive: boolean;
    type: ZombieType;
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
    // Thrown by the truck / a blast / a bullet.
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
    /** Crawler: seconds left on the fuse. */
    fuse: number;
    /** Bullets it can still take; and seconds left reeling from the last one. */
    hp: number;
    stagger: number;
    /** Boss: seconds into the current smash, and seconds until a ram can hurt it again. */
    swing: number;
    ramCooldown: number;
    /** Boss: seconds left standing over a truck it just hit. */
    rest: number;
    /** Bumped each time the slot is reused, so a stale network message can't hit the next zombie in it. */
    gen: number;
    /** Multiplayer guest: where the host says it is (RENDER space), and its heading. */
    tx: number; ty: number; tz: number; tyaw: number;
}

/** A car the zombies go for (RENDER space): heading and horizontal velocity (m/s). */
export interface ZombieTarget { x: number; y: number; z: number; yaw: number; vx: number; vz: number; foot?: boolean }

/** What zombies did to one car this frame. The report itself holds the local truck's; `others` the rest. */
export interface CarHits {
    damage: number;
    slowdown: number;
    attackers: number;
    contacts: HordeContact[];
    shoves: { vx: number; vy: number; vz: number; slam: boolean }[];
}

/** Clip names by index, for the network snapshot. */
export const CLIPS: ClipName[] = ['idle', 'walk', 'run', 'attack', 'fallBack', 'fallForward'];
/** Numbers per zombie in a snapshot (see `snapshot`). */
export const SNAPSHOT_STRIDE = 10;

export type ZombieVoice = 'groan' | 'snarl' | 'attack' | 'scream';

/** What the zombies did this frame. World positions for kills (coins), RENDER positions for effects. */
export interface ZombieReport {
    /**
     * Zombies killed this frame (WORLD position), for coins and drops. `car`: run down by
     * `ctx.others[car]` (multiplayer); undefined = the local truck, or whoever fired the shot.
     */
    kills: { x: number; y: number; z: number; type: ZombieType; car?: number }[];
    /** Health the truck lost (0..1): claws plus impacts from kills. */
    damage: number;
    /** Fraction of speed to take off the truck (it ploughed through bodies). */
    slowdown: number;
    /** Zombies clawing at the truck right now. */
    attackers: number;
    /** Where blood should spray (RENDER space) and the velocity that threw them. */
    hits: { x: number; y: number; z: number; vx: number; vz: number }[];
    /** Bullets that hit without killing (RENDER space, shot direction): a small spurt of blood. */
    wounds: { x: number; y: number; z: number; dx: number; dz: number }[];
    /** Where thrown bodies landed (RENDER space): blood pools. */
    landings: { x: number; z: number }[];
    /** Blood smeared by sliding bodies (RENDER space, yaw = direction of the slide). */
    smears: { x: number; z: number; yaw: number }[];
    /** Zombies touching the truck (grabbing or in the way), for the horde physics. */
    contacts: HordeContact[];
    /** Sounds to play this frame (RENDER space). */
    voices: { x: number; y: number; z: number; kind: ZombieVoice; type: ZombieType }[];
    /** Crawlers that blew up this frame (RENDER space). The game applies the blast. */
    explosions: { x: number; y: number; z: number }[];
    /** A boss smashed the truck or was rammed by it: change the truck's velocity by this (m/s). */
    shoves: { vx: number; vy: number; vz: number; slam: boolean }[];
    /** A smash landed on the ground, whether or not it hit (RENDER space). */
    slams: { x: number; y: number; z: number }[];
    /** New bosses that came this frame. */
    bosses: number;
    /** Multiplayer host: what zombies did to each of `ctx.others`, by index. */
    others: CarHits[];
}

/** What the manager needs to know about the truck and the world each frame. */
export interface ZombieContext {
    /** Truck position (render space), heading, horizontal velocity (m/s). */
    car: THREE.Vector3;
    carYaw: number;
    carVX: number;
    carVZ: number;
    /** The player is out of the car: `car` is a person, who is small and can't run anything over. */
    onFoot?: boolean;
    /** Where the camera looks (yaw, radians) so new zombies appear out of sight. */
    viewYaw: number;
    /** 0 = full day, 1 = night. */
    night: number;
    /** Seconds into the run (the horde grows). */
    runTime: number;
    /** Difficulty (see gameplay/Difficulty.ts): zombie speed multiplier, and extra zombies by day. */
    pace?: number;
    dayExtra?: number;
    /** Difficulty level: multiplies how many zombies there are, and how fast they're replaced. */
    crowd?: number;
    /** Render ↔ world for terrain queries. */
    toWorldX: (x: number) => number;
    toWorldZ: (z: number) => number;
    /** Multiplayer host: the other players' cars. Zombies go for whichever car is nearest. */
    others?: ZombieTarget[];
}

/** A person's footprint, in place of the truck's hit box. */
const FOOT_BOX = { halfWidth: 0.25, front: 0.25, back: -0.25 };

const FADE_TIME = 0.25;
const BOSS_FADE_TIME = 0.45; // heavier: eases from one move into the next
/** m/s a kind's run clip covers at normal speed: it's played to match the zombie's speed, so its feet don't slide. */
const RUN_PACE: Partial<Record<ZombieType, number>> = { boss: 5.8, soldier: 2.8 };
const UP = new THREE.Vector3(0, 1, 0);
const CHAIN_DELAY = 0.15; // s between a blast and the crawlers it sets off
const MAX_BOSSES_DRAWN = 6; // alive or lying dead
const BODY_GRAVITY = 15; // m/s², for thrown bodies

/**
 * The horde: a fixed pool of zombies (three kinds, plus the nightly boss) around the truck. Spawns them out of
 * sight, runs a small state machine per zombie (wander → notice → chase → attack, or for
 * crawlers: chase → fuse → boom), handles the truck ploughing through them, blasts and
 * bullets, and draws each kind with one instanced mesh.
 *
 * No physics bodies: movement follows the terrain height function and hits are a cheap
 * box-vs-circle test in the truck's frame.
 */
export class ZombieManager {
    private pool: Zombie[] = [];
    private renderers = new Map<ZombieType, ZombieRenderer>();
    /** Ground height; `y` is where the asker is now, to tell a tunnel floor from the mountain above. */
    private height: (worldX: number, worldZ: number, y?: number) => number;
    private tunnelAt?: (worldX: number, worldZ: number) => TunnelHit | null;
    private tunnelsNear?: (worldX: number, worldZ: number, range: number) => TunnelSpot[];
    private tunnelTimer = 0;
    /**
     * Lakes: zombies never spawn in water and stop at the shore. Under the water they'd be
     * invisible, and an unseen zombie grabbing or blocking the truck feels like hitting a ghost.
     */
    private water: (worldX: number, worldZ: number) => boolean;
    private slope: (worldX: number, worldZ: number) => number;
    private nearestRoad?: (worldX: number, worldZ: number, maxDistance?: number) => { x: number; z: number } | null;
    private spawnTimer = 0;
    /** Bosses still to come tonight (each on its own clock), or null by day. */
    private bossQueue: { delay: number; hp: number; isNew: boolean }[] | null = null;
    /** Zombies in the 'attack' state (hanging on the truck), counted each update. */
    private grabbers = 0;
    private frame = 0;
    private rng: () => number;
    private cfg = GameplayConfig.zombies;
    private types = GameplayConfig.zombieTypes;
    /** Smears left by sliding bodies this frame (handed out in the report). */
    private smears: ZombieReport['smears'] = [];
    /** Crawlers caught in a blast go off a moment later (chain reaction). */
    private chained: { z: Zombie; t: number }[] = [];
    /** Debug / tuning: false stops spawning (existing ones stay). */
    spawning = true;
    /** House footprints (RENDER space) zombies can't walk through. Set by the game. */
    obstacles: readonly Obstacle[] = [];
    /**
     * Tree trunks within `radius` of a point (RENDER space), appended to `out`. Set by the
     * game from `TreeField`; zombies steer around them and can't walk through them.
     */
    trees?: (x: number, z: number, radius: number, out: Obstacle[]) => void;
    /** Scratch list reused by every think (single-threaded, so no allocation per zombie). */
    private nearby: Obstacle[] = [];
    /** This frame's cars: the local truck first, then `ctx.others`. */
    private cars: ZombieTarget[] = [];
    /** Which car the next spawn goes near (round robin, so every player gets their share). */
    private spawnTurn = 0;
    /** How far ahead a zombie looks for trees (m). */
    private static readonly TREE_LOOKAHEAD = 9;

    constructor(scene: THREE.Scene, assets: Partial<Record<ZombieType, ZombieAsset>>,
        terrain: { height: (x: number, z: number, y?: number) => number; tunnelAt?: (x: number, z: number) => TunnelHit | null; tunnelsNear?: (x: number, z: number, range: number) => TunnelSpot[]; slope: (x: number, z: number) => number; water?: (x: number, z: number) => boolean; nearestRoad?: (x: number, z: number, maxDistance?: number) => { x: number; z: number } | null }, seed: number) {
        this.height = terrain.height;
        this.slope = terrain.slope;
        this.water = terrain.water ?? (() => false);
        this.nearestRoad = terrain.nearestRoad;
        this.tunnelAt = terrain.tunnelAt;
        this.tunnelsNear = terrain.tunnelsNear;
        this.rng = mulberry32(seed ^ 0x5eed2b1e);
        for (const t of ZOMBIE_TYPES) {
            const a = assets[t];
            if (a) this.renderers.set(t, new ZombieRenderer(scene, a, t === 'boss' ? MAX_BOSSES_DRAWN : t === 'crawler' ? this.cfg.maxCrawlers + 2 : this.cfg.max));
        }
        for (let i = 0; i < this.cfg.max; i++) this.pool.push(blank());
    }

    get active(): number { return this.pool.filter((z) => z.alive).length; }

    /** Is any zombie within `radius` of a RENDER-space point chasing, grabbing or about to blow up? */
    hunting(x: number, z: number, radius: number): boolean {
        return this.pool.some((o) => o.alive && (o.state === 'chase' || o.state === 'attack' || o.state === 'fuse')
            && Math.hypot(o.x - x, o.z - z) < radius);
    }

    /** Nearest active threat, for the compass direction cue. Coordinates are render space. */
    nearestThreat(x: number, z: number, radius: number): { x: number; z: number; distance: number } | null {
        let best: Zombie | null = null, distance = radius;
        for (const o of this.pool) {
            if (!o.alive || (o.state !== 'chase' && o.state !== 'attack' && o.state !== 'fuse')) continue;
            const d = Math.hypot(o.x - x, o.z - z);
            if (d < distance) { best = o; distance = d; }
        }
        return best ? { x: best.x, z: best.z, distance } : null;
    }

    /** Living zombies within `radius` of a RENDER-space point, for the map: dx, dz, hunting (1/0) each, flat in `out`. */
    blips(x: number, z: number, radius: number, out: number[]): void {
        out.length = 0;
        for (const o of this.pool) {
            if (!o.alive || o.state === 'dying') continue;
            const dx = o.x - x, dz = o.z - z;
            if (Math.abs(dx) < radius && Math.abs(dz) < radius) out.push(dx, dz, o.state === 'chase' || o.state === 'attack' || o.state === 'fuse' ? 1 : 0);
        }
    }

    /** How many of each kind are alive (debug readout). */
    get census(): Record<ZombieType, number> {
        const c = { runner: 0, walker: 0, crawler: 0, boss: 0, soldier: 0 };
        for (const z of this.pool) if (z.alive && z.state !== 'dying') c[z.type]++;
        return c;
    }

    /** Health (0..1) of the nearest living boss, for the HUD; null when there's none. */
    bossHealth(x: number, z: number): number | null {
        let best: Zombie | null = null, bestD = Infinity;
        for (const o of this.pool) {
            if (!o.alive || o.type !== 'boss' || o.state === 'dying') continue;
            const d = Math.hypot(o.x - x, o.z - z);
            if (d < bestD) { bestD = d; best = o; }
        }
        return best && Math.max(0, best.hp / this.cfg.boss.health);
    }

    /** Remove every zombie (new run, back to the menu). */
    clear(): void {
        for (const z of this.pool) z.alive = false;
        this.chained = [];
        this.bossQueue = null;
        this.spawnTimer = 0;
        for (const r of this.renderers.values()) r.commit(0);
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const z of this.pool) { z.x -= dx; z.z -= dz; z.tx -= dx; z.tz -= dz; }
    }

    // --- multiplayer -----------------------------------------------------------------------
    // The host runs the horde; guests draw it from snapshots (no AI of their own). A zombie is
    // known on the network by its pool slot plus `gen`, which changes whenever the slot is reused.

    /**
     * Host: every zombie within `range` of (x, z) RENDER space, SNAPSHOT_STRIDE numbers each:
     * slot, gen, type, x, y, z (WORLD), yaw, clip, scale ×100, tint (packed).
     */
    snapshot(x: number, z: number, range: number, toWorldX: (x: number) => number, toWorldZ: (z: number) => number): number[] {
        const out: number[] = [];
        const r2 = range * range;
        this.pool.forEach((o, i) => {
            if (!o.alive || (o.x - x) ** 2 + (o.z - z) ** 2 > r2) return;
            out.push(i, o.gen, ZOMBIE_TYPES.indexOf(o.type), round1(toWorldX(o.x)), round1(o.y), round1(toWorldZ(o.z)),
                Math.round(o.yaw * 100) / 100, CLIPS.indexOf(o.clip), Math.round(o.scale * 100), packTint(o.tint));
        });
        return out;
    }

    /** Is slot `handle` still the zombie the network calls (`handle`, `gen`)? */
    sameZombie(handle: number, gen: number): boolean {
        const o = this.pool[handle];
        return !!o && o.alive && o.gen === gen && o.state !== 'dying';
    }

    /** The `gen` of slot `handle` (for naming a zombie in a network message). */
    genOf(handle: number): number {
        return this.pool[handle]?.gen ?? -1;
    }

    /** Guest: the host's zombies (from `snapshot`). Any not in it are gone: dead, or out of range. */
    applySnapshot(s: readonly number[], toRenderX: (x: number) => number, toRenderZ: (z: number) => number, interval: number): void {
        const seen = new Set<number>();
        for (let k = 0; k + SNAPSHOT_STRIDE <= s.length; k += SNAPSHOT_STRIDE) {
            const i = s[k], gen = s[k + 1], type = ZOMBIE_TYPES[s[k + 2]], clip = CLIPS[s[k + 7]];
            const z = this.pool[i];
            if (!z || !type || !clip) continue;
            seen.add(i);
            const x = toRenderX(s[k + 3]), y = s[k + 4], zz = toRenderZ(s[k + 5]), yaw = s[k + 6];
            if (!z.alive || z.gen !== gen || z.type !== type) {
                // New to us: appear where it is (no gliding in from its slot's last zombie).
                Object.assign(z, blank(), {
                    alive: true, type, gen, x, y, z: zz, yaw, tx: x, ty: y, tz: zz, tyaw: yaw, scale: s[k + 8] / 100,
                    clip, fromClip: clip, time: this.isLoop(clip) ? this.rng() * 2 : 0, state: stateOfClip(clip),
                });
                unpackTint(s[k + 9], z.tint);
                continue;
            }
            const moved = Math.hypot(x - z.tx, zz - z.tz);
            z.speed += (moved / Math.max(0.05, interval) - z.speed) * 0.5;
            z.tx = x; z.ty = y; z.tz = zz; z.tyaw = yaw;
            z.scale = s[k + 8] / 100;
            unpackTint(s[k + 9], z.tint);
            if (clip !== z.clip) this.setClip(z, clip, !this.isLoop(clip) || (z.type === 'boss' && clip === 'attack'));
            z.state = stateOfClip(clip);
        }
        for (let i = 0; i < this.pool.length; i++) if (this.pool[i].alive && !seen.has(i)) this.pool[i].alive = false;
    }

    /**
     * We've just become the host (the old one left): the zombies we were drawing from their
     * snapshots become ours to run, where they stand, chasing if it's night. Each gets a new
     * `gen`, so the other players' screens pick them up afresh from our first snapshot.
     */
    adoptMirrored(night: number): void {
        for (const z of this.pool) {
            if (!z.alive) continue;
            if (z.state === 'dying') { z.alive = false; continue; }
            const { type, x, y, z: zz, yaw, scale } = z;
            const tint = z.tint.clone();
            const state: ZState = type === 'boss' || night > 0.5 || z.state === 'chase' || z.state === 'attack' ? 'chase' : 'wander';
            this.place(z, type, x, y, zz, state);
            z.yaw = yaw;
            z.scale = scale;
            z.tint.copy(tint);
            z.fade = 1; // already on screen: no fade-in
        }
        this.bossQueue = null;
    }

    /**
     * Guest, every frame: glide each zombie to where the host last put it, play its animation,
     * groan now and then (near `car`, RENDER space), and draw. Only `voices` is filled in.
     */
    mirror(dt: number, car: THREE.Vector3): ZombieReport {
        const report = emptyReport();
        const k = Math.min(1, dt * 10);
        for (const z of this.pool) {
            if (!z.alive) continue;
            if (Math.hypot(z.tx - z.x, z.tz - z.z) > 8) { z.x = z.tx; z.y = z.ty; z.z = z.tz; z.yaw = z.tyaw; }
            z.x += (z.tx - z.x) * k; z.y += (z.ty - z.y) * k; z.z += (z.tz - z.z) * k;
            z.yaw += wrap(z.tyaw - z.yaw) * k;
            const t = this.types[z.type];
            z.fade = Math.min(1, z.fade + dt / (z.type === 'boss' ? BOSS_FADE_TIME : FADE_TIME));
            const playback = z.clip === 'walk' ? Math.min(2.2, Math.max(0.4, z.speed / t.walkSpeed)) : z.clip !== 'run' ? 1 : RUN_PACE[z.type] ? Math.max(0.3, z.speed / RUN_PACE[z.type]!) : 1;
            z.time += dt * playback;
            z.fromTime += dt;
            if (dt > 0) this.voice(z, dt, Math.hypot(z.x - car.x, z.z - car.z), report);
        }
        this.draw();
        return report;
    }

    /** Per frame while playing. `dt` 0 freezes them (paused). */
    update(dt: number, ctx: ZombieContext): ZombieReport {
        const report = emptyReport(this.smears);
        this.smears.length = 0;
        this.frame++;
        this.grabbers = 0;
        for (const z of this.pool) if (z.alive && z.state === 'attack') this.grabbers++;
        this.cars.length = 0;
        this.cars.push(carOf(ctx));
        for (const o of ctx.others ?? []) {
            this.cars.push(o);
            report.others.push({ damage: 0, slowdown: 0, attackers: 0, contacts: [], shoves: [] });
        }
        if (dt > 0) {
            const spawnCar = this.cars[this.spawnTurn++ % this.cars.length];
            this.spawn(dt, ctx, spawnCar);
            this.spawnInTunnels(dt, ctx, spawnCar);
            this.spawnBosses(dt, ctx, report, spawnCar);
            // Crawlers set off by an earlier blast.
            this.chained = this.chained.filter((c) => {
                c.t -= dt;
                if (c.t > 0) return true;
                if (c.z.alive && c.z.state !== 'dying') this.explode(c.z, ctx, report);
                return false;
            });
            for (let i = 0; i < this.pool.length; i++) {
                const z = this.pool[i];
                if (!z.alive) continue;
                // It goes for the nearest car (with one player, always the truck).
                let ci = 0, dist = Infinity;
                for (let k = 0; k < this.cars.length; k++) {
                    const d = Math.hypot(z.x - this.cars[k].x, z.z - this.cars[k].z);
                    if (d < dist) { dist = d; ci = k; }
                }
                const car = this.cars[ci];
                if (dist > this.cfg.despawnDistance) {
                    z.alive = false;
                    if (z.type === 'boss' && z.state !== 'dying') this.bossQueue?.push({ delay: this.cfg.boss.returnDelay, hp: z.hp, isNew: false });
                    continue;
                }
                // Far zombies only think every 4th frame (with the time they missed).
                z.pending += dt;
                if (dist > 45 && z.type !== 'boss' && (i + this.frame) % 4 !== 0 && z.state !== 'dying') continue;
                const step = z.pending;
                z.pending = 0;
                this.think(z, step, ctx, car, dist, report);
                if (!z.alive) continue; // a crawler that just went off
                this.voice(z, step, dist, report);
                if (z.justLanded) { z.justLanded = false; report.landings.push({ x: z.x, z: z.z }); }
                if (z.state === 'dying') continue;
                this.hitTest(z, step, ctx, ci, report);
                // Another car right here too (players driving together): it can hit this one as well.
                for (let k = 0; k < this.cars.length && z.alive && (z.state as ZState) !== 'dying'; k++) {
                    if (k === ci) continue;
                    const o = this.cars[k];
                    if ((z.x - o.x) ** 2 + (z.z - o.z) ** 2 < 144 && Math.abs(z.y - o.y) < 8) this.hitTest(z, step, ctx, k, report, true);
                }
            }
            this.separate();
        }
        this.draw();
        return report;
    }

    // --- weapons ---------------------------------------------------------------------------

    /**
     * Best target for the gun: the nearest living zombie within `range` and within `cone`
     * radians of the direction (dirX, dirZ) from (x, z). Crawlers count as nearer (they're
     * the ones to stop before they reach you). Returns a handle (pool index) or -1.
     */
    findTarget(x: number, z: number, dirX: number, dirZ: number, cone: number, range: number): number {
        const len = Math.hypot(dirX, dirZ) || 1;
        const fx = dirX / len, fz = dirZ / len, cosCone = Math.cos(cone);
        let best = -1, bestScore = Infinity;
        this.pool.forEach((o, i) => {
            if (!o.alive || o.state === 'dying') return;
            const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz);
            if (d > range || d < 0.5) return;
            if ((dx * fx + dz * fz) / d < cosCone) return;
            const score = o.type === 'crawler' ? d * 0.5 : d;
            if (score < bestScore) { bestScore = score; best = i; }
        });
        return best;
    }

    /** Targets along a fired bullet's line, nearest first, for piercing shop weapons. */
    findTargets(x: number, z: number, dirX: number, dirZ: number, range: number, max = 1): number[] {
        const len = Math.hypot(dirX, dirZ) || 1, fx = dirX / len, fz = dirZ / len;
        const hits: { id: number; along: number }[] = [];
        this.pool.forEach((o, i) => {
            if (!o.alive || o.state === 'dying') return;
            const dx = o.x - x, dz = o.z - z, along = dx * fx + dz * fz;
            const across = Math.abs(dx * fz - dz * fx);
            if (along > 0 && along <= range && across <= Math.max(1.1, this.types[o.type].radius)) hits.push({ id: i, along });
        });
        hits.sort((a, b) => a.along - b.along);
        return hits.slice(0, max).map((h) => h.id);
    }

    /**
     * The first living zombie a straight shot from `from` along `dir` (unit length) meets within
     * `range`, RENDER space: each is an upright post as wide and tall as its body.
     */
    rayTarget(from: THREE.Vector3, dir: THREE.Vector3, range: number): { handle: number; distance: number } | null {
        const flat = dir.x * dir.x + dir.z * dir.z;
        let best: { handle: number; distance: number } | null = null;
        this.pool.forEach((o, i) => {
            if (!o.alive || o.state === 'dying') return;
            const [r, tall] = BODY[o.type];
            const dx = o.x - from.x, dz = o.z - from.z, radius = r * o.scale;
            // Where the shot enters the post, seen from above…
            const along = flat > 1e-6 ? (dx * dir.x + dz * dir.z) / flat : 0;
            const across2 = (dx - dir.x * along) ** 2 + (dz - dir.z * along) ** 2;
            if (across2 > radius * radius) return;
            const half = flat > 1e-6 ? Math.sqrt((radius * radius - across2) / flat) : 0;
            const t = Math.max(0, along - half);
            if (along + half < 0 || t > range || (best && t >= best.distance)) return;
            // …and whether it passes between its feet and the top of its head on the way through.
            const y0 = from.y + dir.y * t, y1 = from.y + dir.y * Math.min(range, along + half);
            if (Math.max(y0, y1) < o.y || Math.min(y0, y1) > o.y + tall * o.scale) return;
            best = { handle: i, distance: t };
        });
        return best;
    }

    /** Where a zombie is (RENDER space, chest height), or null if it's gone. */
    targetPoint(handle: number, out: THREE.Vector3): THREE.Vector3 | null {
        const o = this.pool[handle];
        if (!o || !o.alive || o.state === 'dying') return null;
        return out.set(o.x, o.y + chestHeight(o.type) * o.scale, o.z);
    }

    /**
     * A bullet hits zombie `handle`, fired from (fromX, fromZ). It takes a few (see
     * bulletsMin/Max): until the last one it reels back and bleeds; the last kills it (a
     * crawler blows up). Fills `report`.
     */
    shoot(handle: number, fromX: number, fromZ: number, ctx: ZombieContext, report: ZombieReport): void {
        const o = this.pool[handle];
        if (!o || !o.alive || o.state === 'dying') return;
        const dx = o.x - fromX, dz = o.z - fromZ, d = Math.hypot(dx, dz) || 1;
        if (o.type === 'boss') {
            report.wounds.push({ x: o.x, y: o.y + chestHeight('boss'), z: o.z, dx: dx / d, dz: dz / d });
            this.hurtBoss(o, 1, ctx, (dx / d) * 5, (dz / d) * 5, report);
            return;
        }
        o.hp--;
        if (o.hp > 0) {
            // Wounded: knocked back a step, stops for a moment, snarls — and it's coming for you now.
            o.stagger = 0.35;
            o.speed = 0;
            o.x += (dx / d) * 0.25; o.z += (dz / d) * 0.25;
            if (o.state === 'wander' || o.state === 'idle') this.startChase(o, ctx);
            report.wounds.push({ x: o.x, y: o.y + (o.type === 'crawler' ? 0.3 : 1.2), z: o.z, dx: dx / d, dz: dz / d });
            report.voices.push({ x: o.x, y: o.y + 1.4, z: o.z, kind: 'snarl', type: o.type });
            return;
        }
        if (o.type === 'crawler') { this.explode(o, ctx, report); return; }
        this.kill(o, ctx, (dx / d) * 5, (dz / d) * 5, 2, report);
    }

    /**
     * A blast at (x, z) RENDER space: every zombie within `radius` dies, thrown outwards.
     * Crawlers caught in it go off a moment later (chain reaction). Fills `report`.
     */
    blast(x: number, z: number, radius: number, ctx: ZombieContext, report: ZombieReport): void {
        for (const o of this.pool) {
            if (!o.alive || o.state === 'dying') continue;
            const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz);
            if (d > radius) continue;
            if (o.type === 'crawler') {
                if (!this.chained.some((c) => c.z === o)) this.chained.push({ z: o, t: CHAIN_DELAY + this.rng() * 0.15 });
                continue;
            }
            if (o.type === 'boss') { this.hurtBoss(o, this.cfg.boss.blastDamage, ctx, dx, dz, report); continue; }
            const k = (1 - d / radius) * 12 + 4, nx = d > 0.01 ? dx / d : this.rng() - 0.5, nz = d > 0.01 ? dz / d : this.rng() - 0.5;
            this.kill(o, ctx, nx * k, nz * k, 3 + (1 - d / radius) * 6, report);
        }
    }

    /**
     * A rival's car at (x, y, z) RENDER space moving at (vx, vz): it runs down zombies it hits at
     * speed. Returns how many others are close enough to claw at it. Fills `report`.
     */
    carContact(x: number, y: number, z: number, vx: number, vz: number, ctx: ZombieContext, report: ZombieReport): number {
        const c = this.cfg;
        let clawing = 0;
        for (const o of this.pool) {
            if (!o.alive || o.state === 'dying') continue;
            const dx = o.x - x, dz = o.z - z, d = Math.hypot(dx, dz) || 1;
            if (d > 2.6 || Math.abs(o.y - y) > 4) continue;
            const closing = (vx * dx + vz * dz) / d;
            if (o.type === 'boss') clawing += c.boss.bulk; // rivals can't hurt it
            else if (closing <= c.killSpeed) clawing++;
            else if (o.type === 'crawler') this.explode(o, ctx, report);
            else this.kill(o, ctx, vx * c.throwForward, vz * c.throwForward, c.throwUp + closing * c.throwUpPerSpeed, report);
        }
        return clawing;
    }

    /**
     * Where to throw a grenade: the centre of the biggest group of zombies within `range` of
     * (x, z) RENDER space (counting neighbours within 6 m), or null if there's nobody about.
     */
    densestGroup(x: number, z: number, range: number): { x: number; z: number; count: number } | null {
        const live = this.pool.filter((o) => o.alive && o.state !== 'dying' && Math.hypot(o.x - x, o.z - z) < range);
        let best: { x: number; z: number; count: number } | null = null;
        for (const a of live) {
            let n = 0, sx = 0, sz = 0;
            for (const b of live) if (Math.hypot(b.x - a.x, b.z - a.z) < 6) { n++; sx += b.x; sz += b.z; }
            if (!best || n > best.count) best = { x: sx / n, z: sz / n, count: n };
        }
        return best;
    }

    // --- spawning ------------------------------------------------------------------------

    /** Living zombies in the active spawn/despawn ring; distant night spawns count toward the cap. */
    private nearCount(car: ZombieTarget): number {
        const r2 = this.cfg.despawnDistance ** 2;
        let n = 0;
        for (const z of this.pool) {
            if (z.alive && z.state !== 'dying' && (z.x - car.x) ** 2 + (z.z - car.z) ** 2 < r2) n++;
        }
        return n;
    }

    /** Which kind to spawn: the day/night mix, minus kinds with no model or at their cap. */
    private pickType(night: number): ZombieType | null {
        const c = this.cfg;
        const crawlers = this.pool.filter((z) => z.alive && z.type === 'crawler').length;
        const weights = CROWD_TYPES.map((t) => {
            if (!this.renderers.has(t) || (t === 'crawler' && crawlers >= c.maxCrawlers)) return 0;
            return c.mixDay[t] + (c.mixNight[t] - c.mixDay[t]) * night;
        });
        const total = weights.reduce((a, b) => a + b, 0);
        if (total <= 0) return null;
        let r = this.rng() * total;
        for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return CROWD_TYPES[i]; }
        return null;
    }

    private spawn(dt: number, ctx: ZombieContext, car: ZombieTarget = carOf(ctx)): void {
        if (!this.spawning) return;
        const c = this.cfg;
        // The horde grows the longer you survive — at night. By day it stays a few stragglers.
        const crowd = ctx.crowd ?? 1;
        const grown = Math.min(c.nightMax, c.nightCount + c.growthPerMinute * ctx.runTime / 60);
        const day = c.dayCount + (ctx.dayExtra ?? 0);
        const target = Math.min(c.max, Math.round((day + (grown - day) * ctx.night) * crowd));
        this.spawnTimer -= dt;
        if (this.spawnTimer > 0) return;
        this.spawnTimer = c.spawnInterval / ((1 + ctx.night) * crowd); // twice as fast at night
        if (this.nearCount(car) >= target) return;
        const z = this.pool.find((p) => !p.alive);
        const type = this.pickType(ctx.night);
        if (!z || !type) return;
        const p = this.findSpot(ctx, car);
        if (!p) return;
        const lurk = this.rng() < 0.35 ? 'idle' : 'wander';
        this.place(z, type, p.x, p.y, p.z, ctx.night > 0.5 ? 'chase' : type === 'crawler' ? 'wander' : lurk);
    }

    /** At nightfall decide whether bosses come tonight, how many and when; bring each one when it's due. Dawn calls off the rest. */
    private spawnBosses(dt: number, ctx: ZombieContext, report: ZombieReport, car: ZombieTarget = carOf(ctx)): void {
        if (!this.spawning || !this.renderers.has('boss')) return;
        const b = this.cfg.boss;
        const between = ([lo, hi]: [number, number]) => lo + this.rng() * (hi - lo);
        if (!this.bossQueue && ctx.night > 0.55) {
            const n = this.rng() >= b.nightChance ? 0 : b.minPerNight + Math.floor(this.rng() * (b.maxPerNight - b.minPerNight + 1));
            this.bossQueue = [];
            for (let i = 0, t = between(b.firstDelay); i < n; i++, t += between(b.nextDelay)) this.bossQueue.push({ delay: t, hp: b.health, isNew: true });
        } else if (this.bossQueue && ctx.night < 0.45) this.bossQueue = null;
        if (!this.bossQueue) return;
        for (const q of this.bossQueue) q.delay -= dt;
        // One at a time: the next waits until this one is dead (one that was outrun comes back first).
        if (this.pool.some((o) => o.alive && o.type === 'boss' && o.state !== 'dying')) return;
        const returning = this.bossQueue.some((q) => !q.isNew);
        const due = this.bossQueue.find((q) => q.delay <= 0 && q.isNew !== returning);
        if (!due) return;
        const p = this.findSpot(ctx, car);
        if (!p) { due.delay = 1; return; } // water or cliffs all round: try again in a second
        // A full pool gives up whichever ordinary zombie is furthest from everyone.
        const far = (o: Zombie) => Math.min(...this.cars.map((c) => Math.hypot(o.x - c.x, o.z - c.z)));
        const z = this.pool.find((o) => !o.alive) ?? this.pool.filter((o) => o.type !== 'boss').reduce((a, o) => (far(o) > far(a) ? o : a));
        this.chained = this.chained.filter((c) => c.z !== z);
        this.bossQueue.splice(this.bossQueue.indexOf(due), 1);
        this.place(z, 'boss', p.x, p.y, p.z, 'chase');
        z.hp = due.hp;
        if (due.isNew) report.bosses++;
    }

    /** A spot for a new zombie (RENDER space), out of sight behind the truck; null if none turned up. */
    private findSpot(ctx: ZombieContext, car: ZombieTarget = carOf(ctx)): { x: number; y: number; z: number } | null {
        const c = this.cfg;
        // Spawn behind or to either side of the car, never in its forward hemisphere.
        const travelSpeed = Math.hypot(car.vx, car.vz);
        const heading = travelSpeed > 3 ? Math.atan2(car.vx, car.vz) : car.yaw;
        const spawnMin = 80 + (c.spawnMin - 80) * ctx.night;
        const spawnMax = 140 + (c.spawnMax - 140) * ctx.night;
        for (let attempt = 0; attempt < 8; attempt++) {
            const a = heading + Math.PI + (this.rng() - 0.5) * Math.PI;
            const r = spawnMin + this.rng() * (spawnMax - spawnMin);
            let x = car.x + Math.sin(a) * r, zz = car.z + Math.cos(a) * r;
            let wx = ctx.toWorldX(x), wz = ctx.toWorldZ(zz);
            // Put most new zombies on the road when one is nearby, so mountain cuts
            // and tunnel approaches can turn into real blockades.
            if (this.nearestRoad && this.rng() < 0.78) {
                const road = this.nearestRoad(wx, wz, 96);
                if (road) {
                    x += road.x - wx;
                    zz += road.z - wz;
                    wx = road.x;
                    wz = road.z;
                }
            }
            const dx = x - car.x, dz = zz - car.z;
            const distance = Math.hypot(dx, dz);
            const forward = dx * Math.sin(heading) + dz * Math.cos(heading);
            if (forward > 0 || distance < spawnMin || distance > spawnMax) continue;
            if (this.slope(wx, wz) > 35 || this.water(wx, wz)) continue; // not on cliffs or in lakes
            return { x, y: this.height(wx, wz), z: zz };
        }
        return null;
    }

    /** Tunnels near the truck fill with lurking zombies, day or night. */
    private spawnInTunnels(dt: number, ctx: ZombieContext, car: ZombieTarget = carOf(ctx)): void {
        if (!this.spawning || !this.tunnelsNear) return;
        this.tunnelTimer -= dt;
        if (this.tunnelTimer > 0) return;
        const c = this.cfg.tunnel;
        const crowd = ctx.crowd ?? 1;
        this.tunnelTimer = c.interval / crowd;
        const cwx = ctx.toWorldX(car.x), cwz = ctx.toWorldZ(car.z);
        const viewYaw = car === this.cars[0] ? ctx.viewYaw : car.yaw; // a friend's camera: roughly where they drive
        const spots = this.tunnelsNear(cwx, cwz, c.maxDistance);
        if (!spots.length) return;
        const t = spots[Math.floor(this.rng() * spots.length)];
        const margin = 12; // stay out of the daylight at the portals
        const bore = t.u1 - t.u0 - 2 * margin;
        if (bore <= 0) return;
        let inside = 0;
        for (const o of this.pool) if (o.alive && o.state !== 'dying' && this.tunnelOf(o, ctx)?.spot === t) inside++;
        if (inside >= Math.round(Math.min(c.max, Math.ceil(bore / c.metresEach)) * crowd)) return;
        const z = this.pool.find((p) => !p.alive);
        const type = this.pickType(1);
        if (!z || !type) return;
        for (let attempt = 0; attempt < 8; attempt++) {
            const u = t.u0 + margin + this.rng() * bore;
            const v = (this.rng() * 2 - 1) * (TunnelConfig.halfWidth - 2);
            const p = tunnelPoint(t, u, v), y = floorAt(t, u);
            const dx = p.x - cwx, dz = p.z - cwz, d = Math.hypot(dx, dz);
            const ahead = dx * Math.sin(viewYaw) + dz * Math.cos(viewYaw) > 0;
            if (d < (ahead ? c.minAhead : c.minBehind) || d > c.maxDistance) continue;
            if (Math.abs(y - car.y) > 14) continue; // the truck is on the mountain above
            this.place(z, type, car.x + dx, y, car.z + dz, this.rng() < 0.6 ? 'idle' : 'wander');
            return;
        }
    }

    /** Bring a pooled zombie to life at a RENDER-space point. */
    private place(z: Zombie, type: ZombieType, x: number, y: number, zz: number, state: ZState): void {
        const c = this.cfg;
        const [hpMin, hpMax] = type === 'crawler' ? [c.crawlerBullets, c.crawlerBullets] : type === 'soldier' ? c.soldierBullets : [c.bulletsMin, c.bulletsMax];
        Object.assign(z, blank(), {
            alive: true, type, state, x, y, z: zz, gen: z.gen + 1, yaw: this.rng() * Math.PI * 2,
            speedMul: 0.8 + this.rng() * 0.4, scale: 0.92 + this.rng() * 0.16,
            wanderYaw: this.rng() * Math.PI * 2, thinkTimer: 1 + this.rng() * 4,
            voiceTimer: 2 + this.rng() * 10,
            hp: hpMin + Math.floor(this.rng() * (hpMax - hpMin + 1)),
        });
        if (type === 'runner') z.tint.setHSL(0.08 + this.rng() * 0.25, 0.1 + this.rng() * 0.15, 0.85 + this.rng() * 0.15);
        else z.tint.setScalar(0.85 + this.rng() * 0.2); // the other models have their own colouring
        if (type === 'boss') { z.speedMul = z.scale = 1; z.hp = c.boss.health; z.tint.setScalar(1); }
        z.clip = z.fromClip = z.state === 'idle' ? 'idle' : 'walk';
        z.time = this.rng() * 2; // don't all step in sync
    }

    /** The tunnel a zombie is inside (not on the mountain above it), if any. */
    private tunnelOf(z: Zombie, ctx: ZombieContext): TunnelHit | null {
        const hit = this.tunnelAt?.(ctx.toWorldX(z.x), ctx.toWorldZ(z.z));
        return hit && z.y < hit.floor + TunnelConfig.height ? hit : null;
    }

    /** How night-like a zombie behaves: the hour outside, always full night in a tunnel. */
    private nightFor(z: Zombie, ctx: ZombieContext): number {
        return this.tunnelOf(z, ctx) ? 1 : ctx.night;
    }

    /** Keep a zombie in a tunnel between its walls. */
    private keepInTunnel(z: Zombie, ctx: ZombieContext): void {
        const hit = this.tunnelOf(z, ctx);
        if (!hit) return;
        const max = TunnelConfig.halfWidth - 0.6;
        const push = Math.min(max, Math.max(-max, hit.v)) - hit.v;
        z.x -= hit.spot.dz * push;
        z.z += hit.spot.dx * push;
    }

    // --- behaviour -----------------------------------------------------------------------

    private think(z: Zombie, dt: number, ctx: ZombieContext, car: ZombieTarget, dist: number, report: ZombieReport): void {
        const c = this.cfg, t = this.types[z.type];
        z.fade = Math.min(1, z.fade + dt / (z.type === 'boss' ? BOSS_FADE_TIME : FADE_TIME));
        const playback = z.clip === 'walk' ? Math.min(2.2, Math.max(0.4, z.speed / t.walkSpeed)) : z.clip !== 'run' ? 1 : RUN_PACE[z.type] ? Math.max(0.3, z.speed / RUN_PACE[z.type]!) : z.speedMul;
        z.time += dt * playback;
        z.fromTime += dt;

        if (z.state === 'dying') { this.fly(z, dt, ctx); return; }
        z.ramCooldown = Math.max(0, z.ramCooldown - dt);
        z.rest = Math.max(0, z.rest - dt);
        if (z.stagger > 0) { z.stagger -= dt; return; } // reeling from a bullet
        if (z.state === 'fuse') {
            z.fuse -= dt;
            // Flashing red as it's about to go.
            const on = Math.sin(z.fuse * 40) > 0;
            z.tint.setRGB(on ? 2.2 : 1, on ? 0.5 : 1, on ? 0.4 : 1);
            if (z.fuse <= 0) this.explode(z, ctx, report);
            return;
        }

        // Day ↔ night personality: 0 = lone, easily bored stragglers; 1 = relentless horde.
        const night = this.nightFor(z, ctx);
        const notice = t.noticeDay + (t.noticeNight - t.noticeDay) * night;
        z.calm = Math.max(0, z.calm - dt);
        if ((z.state === 'wander' || z.state === 'idle') && dist < notice && z.calm <= 0) this.startChase(z, ctx);
        if (z.state === 'chase' || z.state === 'attack') {
            z.chaseTime += dt;
            // By day they lose interest; from dusk on they don't let go.
            const relentless = night > 0.5;
            const bored = !relentless && z.chaseTime > t.dayPatience * (1 + night * 2);
            const lost = dist > (relentless ? c.despawnDistance : notice * 1.8);
            if (bored || lost) { z.state = 'wander'; z.calm = relentless ? 0 : c.dayCalm; z.wanderYaw = z.yaw + Math.PI; }
        }

        let targetYaw = z.yaw;
        let targetSpeed = 0;
        if (z.state === 'chase') {
            // Cut corners: aim where the truck will be in a moment — but only when it's passing
            // by or driving away. If it's coming straight at them, leading would aim past
            // themselves and they'd run off ahead of it.
            const closing = dist > 0 ? (car.vx * (z.x - car.x) + car.vz * (z.z - car.z)) / dist : 0;
            const lead = closing > 1 ? 0 : Math.min(1.2, dist / 12);
            const tx = car.x + car.vx * lead, tz = car.z + car.vz * lead;
            targetYaw = Math.atan2(tx - z.x, tz - z.z);
            targetSpeed = (t.chaseSpeedDay + (t.chaseSpeedNight - t.chaseSpeedDay) * night) * z.speedMul * (ctx.pace ?? 1);
            if (z.rest > 0) targetSpeed = 0;
            if (z.type === 'boss') this.setClip(z, z.rest > 0 ? 'idle' : 'run');
            else this.setClip(z, targetSpeed < 3.2 ? 'walk' : 'run'); // stumbling after you, or sprinting
        } else if (z.state === 'attack') {
            targetYaw = Math.atan2(car.x - z.x, car.z - z.z);
            this.setClip(z, 'attack');
        } else {
            z.thinkTimer -= dt;
            if (z.thinkTimer <= 0) {
                z.thinkTimer = 2 + this.rng() * 5;
                z.state = z.type !== 'crawler' && this.rng() < 0.3 ? 'idle' : 'wander';
                z.wanderYaw = z.yaw + (this.rng() - 0.5) * 2.5;
            }
            if (z.state === 'wander') { targetYaw = z.wanderYaw; targetSpeed = t.walkSpeed * z.speedMul; }
            this.setClip(z, z.state === 'wander' ? 'walk' : 'idle');
        }

        // Steer around tree trunks in the way, then turn at a limited rate and walk.
        const nearby = this.collectNearby(z);
        targetYaw = this.avoidTrees(z, targetYaw, nearby);
        const turn = wrap(targetYaw - z.yaw);
        z.yaw += Math.sign(turn) * Math.min(Math.abs(turn), turnRate(z) * dt);
        z.speed += (targetSpeed - z.speed) * Math.min(1, 4 * dt);
        const ox = z.x, oz = z.z;
        z.x += Math.sin(z.yaw) * z.speed * dt;
        z.z += Math.cos(z.yaw) * z.speed * dt;
        // Stop at the water's edge (they don't swim).
        if (this.water(ctx.toWorldX(z.x), ctx.toWorldZ(z.z))) { z.x = ox; z.z = oz; z.speed *= 0.5; }
        this.keepOut(z, this.obstacles);
        this.keepOut(z, nearby);
        this.keepInTunnel(z, ctx);
        z.y = this.height(ctx.toWorldX(z.x), ctx.toWorldZ(z.z), z.y);
    }

    /** Tree trunks near the zombie, reused across zombies to avoid per-frame allocation. */
    private collectNearby(z: Zombie): Obstacle[] {
        this.nearby.length = 0;
        this.trees?.(z.x, z.z, ZombieManager.TREE_LOOKAHEAD, this.nearby);
        return this.nearby;
    }

    /**
     * Trees in the zombie's path: slide the desired heading along the trunk's tangent so
     * it walks around the tree instead of into it. Walking away from the truck is more
     * important than a straight line, so a tree that would take it < 65° off course is
     * ignored (it will brush past and be pushed out by `keepOut`).
     */
    private avoidTrees(z: Zombie, targetYaw: number, trees: Obstacle[]): number {
        const r = this.types[z.type].radius;
        const fx = Math.sin(targetYaw), fz = Math.cos(targetYaw);
        let yaw = targetYaw, obstruction = Infinity;
        for (const o of trees) {
            const dx = o.x - z.x, dz = o.z - z.z;
            const d = Math.hypot(dx, dz);
            const reach = o.hx + r + 0.25;
            if (d < 0.01) continue;
            // Project the trunk on to the desired path: how far along it, and how far sideways.
            const along = dx * fx + dz * fz;
            const side = Math.abs(dx * fz - dz * fx);
            if (along <= 0 || side > reach) continue; // behind, or already clear of the path
            if (along - reach >= obstruction) continue; // a nearer tree already handles it
            // Tangent either side of the trunk; pick the one closest to the desired heading.
            const tangent = Math.asin(Math.min(1, reach / Math.max(d, reach)));
            const left = wrap(Math.atan2(dx, dz) + tangent), right = wrap(Math.atan2(dx, dz) - tangent);
            const candidate = Math.abs(wrap(left - targetYaw)) <= Math.abs(wrap(right - targetYaw)) ? left : right;
            if (Math.abs(wrap(candidate - targetYaw)) > 1.15) continue; // too big a detour
            yaw = candidate;
            obstruction = along - reach;
        }
        return yaw;
    }

    /** Push a zombie out through the nearest side of any box it walked into. */
    private keepOut(z: Zombie, obstacles: readonly Obstacle[]): void {
        const r = this.types[z.type].radius;
        for (const o of obstacles) {
            const dx = z.x - o.x, dz = z.z - o.z;
            if (Math.abs(dx) + Math.abs(dz) > o.hx + o.hz + r + 1) continue;
            // Into the house's own frame (undo its yaw).
            let lx = dx * o.cos - dz * o.sin, lz = dx * o.sin + dz * o.cos;
            const px = o.hx + r - Math.abs(lx), pz = o.hz + r - Math.abs(lz);
            if (px <= 0 || pz <= 0) continue;
            if (px < pz) lx = Math.sign(lx || 1) * (o.hx + r); else lz = Math.sign(lz || 1) * (o.hz + r);
            z.x = o.x + lx * o.cos + lz * o.sin;
            z.z = o.z - lx * o.sin + lz * o.cos;
        }
    }

    /**
     * A zombie locks on to the truck. At night a runner brings the others near it: one
     * sighting turns the whole pack around (no chain reaction — just the ones within herdRadius).
     */
    private startChase(z: Zombie, ctx: ZombieContext): void {
        z.state = 'chase';
        z.chaseTime = 0;
        if (this.nightFor(z, ctx) <= 0.5 || !this.types[z.type].herds) return;
        const r2 = this.cfg.herdRadius ** 2;
        for (const o of this.pool) {
            if (!o.alive || o === z || (o.state !== 'wander' && o.state !== 'idle')) continue;
            if ((o.x - z.x) ** 2 + (o.z - z.z) ** 2 < r2) { o.state = 'chase'; o.chaseTime = 0; o.calm = 0; }
        }
    }

    /**
     * Truck vs zombie, in the truck's frame (x = left/right, z = forward). Fast hit → dead
     * zombie thrown ahead of the truck (a crawler goes off under it). Slow contact → pushed
     * out; runners and walkers start clawing, a crawler lights its fuse.
     */
    /** `bystander`: not the car this zombie is after, just close by; it can be run down, but doesn't call off an attack. */
    private hitTest(z: Zombie, dt: number, ctx: ZombieContext, ci: number, report: ZombieReport, bystander = false): void {
        const c = this.cfg, t = this.types[z.type], boss = z.type === 'boss';
        const car = this.cars[ci];
        // Where this car's damage goes, and who gets the kill: the report itself is the local truck's.
        const sink: CarHits = ci === 0 ? report : report.others[ci - 1];
        const by = ci === 0 ? undefined : ci - 1;
        const cosY = Math.cos(car.yaw), sinY = Math.sin(car.yaw);
        const dx = z.x - car.x, dz = z.z - car.z;
        // Out of reach, or with rock between them (one in a tunnel, the other on the mountain).
        if (dx * dx + dz * dz > (boss ? 144 : 36) || Math.abs(z.y - car.y) > 8) { if (z.state === 'attack' && !bystander) z.state = 'chase'; return; }
        const lz = dx * sinY + dz * cosY;   // along the truck
        const lx = dx * cosY - dz * sinY;   // across it
        const r = t.radius;
        // The truck's hit box comes from the active vehicle (chassis space: x across, z along).
        const box = car.foot ? FOOT_BOX : VehicleConfig.layout.hitBox;
        // Distance from the zombie to the box (0 = touching or inside).
        const ox = Math.max(0, Math.abs(lx) - box.halfWidth);
        const oz = Math.max(0, lz - box.front, box.back - lz);
        const gap = Math.hypot(ox, oz) - r;

        if (t.explodes) {
            if (z.state === 'fuse') return;
            const closing = car.foot ? 0 : (car.vx * dx + car.vz * dz) / (Math.hypot(dx, dz) || 1);
            if (gap <= 0 && closing > c.killSpeed) { this.explode(z, ctx, report, by); return; } // run over: boom, right under you
            if (gap < GameplayConfig.explosions.crawlerTrigger && z.state === 'chase') {
                z.state = 'fuse';
                z.fuse = GameplayConfig.explosions.crawlerFuse;
                z.speed = 0;
                report.voices.push({ x: z.x, y: z.y + 0.5, z: z.z, kind: 'snarl', type: z.type });
            }
            return;
        }

        const carSpeed = car.foot ? 0 : Math.hypot(car.vx, car.vz); // running doesn't shake them off: distance does
        if (gap <= 0) {
            // How fast the truck is moving INTO this zombie.
            const d = Math.hypot(dx, dz) || 1;
            const closing = car.foot ? 0 : (car.vx * dx + car.vz * dz) / d;
            if (boss) this.ramBoss(z, ctx, dx / d, dz / d, closing, sink, report, by);
            else if (closing > c.killSpeed) {
                // Thrown up into the air ahead of the truck, a bit sideways.
                const side = (this.rng() - 0.5) * 4, fwd = c.throwForward;
                this.kill(z, ctx, car.vx * fwd + Math.cos(car.yaw) * side, car.vz * fwd - Math.sin(car.yaw) * side,
                    c.throwUp + closing * c.throwUpPerSpeed, report, by);
                sink.damage += c.killDamage * VehicleConfig.durability.ramDamageTaken;
                sink.slowdown += c.killSlowdown;
                return;
            }
            // Push it out through the nearest side of the box.
            const px = box.halfWidth + r - Math.abs(lx);
            const pf = box.front + r - lz, pb = lz - (box.back - r);
            if (px < pf && px < pb) {
                const s = Math.sign(lx) || 1;
                z.x += cosY * px * s; z.z -= sinY * px * s;
            } else if (pf < pb) { z.x += sinY * pf; z.z += cosY * pf; }
            else { z.x -= sinY * pb; z.z -= cosY * pb; }
            if (z.state !== 'attack') sink.contacts.push({ x: z.x, z: z.z, grab: false, phase: 0, bulk: boss ? c.boss.bulk : 1 });
        }
        if (bystander) return; // it's clawing (or smashing) at the car it's after, not this one
        if (boss) { this.bossAttack(z, dt, car, gap, sink, report); return; }
        // Close to a slow truck: attack it.
        if (t.grabs && z.state === 'chase' && gap < c.attackRange && carSpeed < c.attackMaxCarSpeed && this.grabbers < c.maxGrabbers) {
            z.state = 'attack';
            this.grabbers++;
        }
        if (z.state === 'attack') {
            if (gap > c.attackRange + 0.6 || carSpeed > c.shakeOffSpeed) z.state = 'chase';
            else {
                sink.damage += c.attackDamagePerSecond * t.clawMultiplier * dt;
                sink.attackers++;
                sink.contacts.push({ x: z.x, z: z.z, grab: true, phase: z.speedMul * 7 });
            }
        }
    }

    /** The truck touched a boss, moving at it at `closing` m/s along (nx, nz): a hard hit bounces off it. */
    private ramBoss(z: Zombie, ctx: ZombieContext, nx: number, nz: number, closing: number, sink: CarHits, report: ZombieReport, by?: number): void {
        const b = this.cfg.boss;
        if (closing <= this.cfg.killSpeed || z.ramCooldown > 0) return;
        z.ramCooldown = b.ramCooldown;
        sink.damage += b.ramHurtPerSpeed * closing * VehicleConfig.durability.ramDamageTaken;
        sink.shoves.push({ vx: -nx * closing * 1.2, vy: 1, vz: -nz * closing * 1.2, slam: false });
        report.wounds.push({ x: z.x, y: z.y + 1.5, z: z.z, dx: nx, dz: nz });
        this.hurtBoss(z, closing * b.ramDamagePerSpeed, ctx, nx * 5, nz * 5, report, by);
    }

    /** A boss next to the truck (`gap` m from it): wind up, smash, repeat. Drive off during the wind-up and it misses. */
    private bossAttack(z: Zombie, dt: number, car: ZombieTarget, gap: number, sink: CarHits, report: ZombieReport): void {
        const b = this.cfg.boss;
        if (z.state === 'dying') return; // the ram just killed it
        if (z.state !== 'attack') {
            if (z.state !== 'chase' || gap > b.attackRange || z.rest > 0) return;
            z.state = 'attack';
            z.swing = 0;
            this.setClip(z, 'attack', true);
            report.voices.push({ x: z.x, y: z.y + 2.2, z: z.z, kind: 'attack', type: 'boss' });
            return;
        }
        const before = z.swing;
        z.swing += dt;
        if (before < b.slamAt && z.swing >= b.slamAt) {
            report.slams.push({ x: z.x + Math.sin(z.yaw) * 1.3, y: z.y, z: z.z + Math.cos(z.yaw) * 1.3 });
            if (gap <= b.slamReach) {
                const dx = car.x - z.x, dz = car.z - z.z, d = Math.hypot(dx, dz) || 1;
                z.rest = b.restAfterHit;
                sink.damage += b.slamDamage;
                sink.shoves.push({ vx: (dx / d) * b.slamPush, vy: b.slamLift, vz: (dz / d) * b.slamPush, slam: true });
            }
        }
        if (z.swing >= b.swingSeconds) {
            z.swing -= b.swingSeconds; // the clip loops along with it
            if (gap > b.attackRange || z.rest > 0) z.state = 'chase';
            else report.voices.push({ x: z.x, y: z.y + 2.2, z: z.z, kind: 'attack', type: 'boss' }); // and again
        }
    }

    /** Take `amount` bullets' worth off a boss; at zero it topples over, pushed along (vx, vz). */
    private hurtBoss(z: Zombie, amount: number, ctx: ZombieContext, vx: number, vz: number, report: ZombieReport, by?: number): void {
        z.hp -= amount;
        if (z.hp > 0) { if (z.state === 'wander' || z.state === 'idle') this.startChase(z, ctx); return; }
        const d = Math.hypot(vx, vz) || 1;
        this.kill(z, ctx, vx / d, vz / d, 0, report, by); // far too heavy to be thrown
    }

    /** A runner or walker dies: thrown with velocity (vx, vy, vz), falls, lies there, sinks away. */
    private kill(z: Zombie, ctx: ZombieContext, vx: number, vz: number, vy: number, report: ZombieReport, by?: number): void {
        z.state = 'dying';
        z.deadTime = 0;
        // Thrown the way it's facing → falls forward; thrown backwards → falls on its back.
        const forward = Math.sin(z.yaw) * vx + Math.cos(z.yaw) * vz > 0;
        this.setClip(z, forward ? 'fallForward' : 'fallBack', true);
        z.vx = vx; z.vz = vz; z.vy = vy;
        report.kills.push({ x: ctx.toWorldX(z.x), y: z.y, z: ctx.toWorldZ(z.z), type: z.type, car: by });
        report.hits.push({ x: z.x, y: z.y, z: z.z, vx: vx * 1.5, vz: vz * 1.5 });
        report.voices.push({ x: z.x, y: z.y + 1.5, z: z.z, kind: 'scream', type: z.type });
    }

    /** A crawler goes off: it's gone, and the game turns this into a blast (damage, gore, kills). */
    private explode(z: Zombie, ctx: ZombieContext, report: ZombieReport, by?: number): void {
        z.alive = false;
        report.kills.push({ x: ctx.toWorldX(z.x), y: z.y, z: ctx.toWorldZ(z.z), type: z.type, car: by });
        report.explosions.push({ x: z.x, y: z.y + 0.4, z: z.z });
    }

    /**
     * Thrown body: ballistic until it lands. Landing soaks up most of its speed (a hard one
     * bounces once); then ground friction stops it, unless the slope is steep enough to
     * keep it sliding downhill. Lies there, sinks away.
     */
    private fly(z: Zombie, dt: number, ctx: ZombieContext): void {
        z.deadTime += dt;
        this.keepInTunnel(z, ctx);
        const wx = ctx.toWorldX(z.x), wz = ctx.toWorldZ(z.z);
        const ground = this.height(wx, wz, z.y);
        if (z.y > ground + 0.01 || z.vy > 0) {
            z.vy -= BODY_GRAVITY * dt;
            z.x += z.vx * dt; z.y += z.vy * dt; z.z += z.vz * dt;
            if (z.y <= ground) {
                z.y = ground;
                const keep = this.cfg.landingKeep;
                if (!z.landed && z.vy < -6) z.vy *= -0.2; // first hard landing: one small bounce
                else z.vy = 0;
                z.vx *= keep; z.vz *= keep;
                if (!z.landed) { z.landed = true; z.justLanded = true; }
            }
        } else {
            // Ground slope (rise per metre) and the gravity pull down it, against Coulomb friction.
            const e = 0.5;
            const gx = (this.height(wx + e, wz, z.y) - this.height(wx - e, wz, z.y)) / (2 * e);
            const gz = (this.height(wx, wz + e, z.y) - this.height(wx, wz - e, z.y)) / (2 * e);
            const k = BODY_GRAVITY / (1 + gx * gx + gz * gz); // g·cos²θ: horizontal share of both forces
            const pull = Math.hypot(gx, gz) * k, friction = this.cfg.bodyFriction * k;
            const speed = Math.hypot(z.vx, z.vz);
            if (speed < 0.15 && pull <= friction) {
                z.vx = 0; z.vz = 0; // at rest, and the slope can't overcome friction
            } else {
                const fx = speed > 0.01 ? (z.vx / speed) * friction : 0, fz = speed > 0.01 ? (z.vz / speed) * friction : 0;
                const nvx = z.vx + (-gx * k - fx) * dt, nvz = z.vz + (-gz * k - fz) * dt;
                // Friction stops a body; it never pushes it backwards.
                if (pull <= friction && nvx * z.vx + nvz * z.vz <= 0) { z.vx = 0; z.vz = 0; }
                else { z.vx = nvx; z.vz = nvz; }
            }
            z.x += z.vx * dt; z.z += z.vz * dt;
            // A body sliding along the ground leaves a trail.
            const slide = Math.hypot(z.vx, z.vz);
            z.trail += slide * dt;
            if (slide > 0.8 && z.trail > 0.7) { z.trail = 0; this.smears.push({ x: z.x, z: z.z, yaw: Math.atan2(z.vx, z.vz) }); }
            z.y = ground - Math.max(0, z.deadTime - 5) * (z.type === 'boss' ? 0.8 : 0.6); // after 5 s, sink into the ground
        }
        if (z.deadTime > 7) z.alive = false;
    }

    /** Now and then a zombie makes a noise: snarls while chasing, groans otherwise. Only nearby ones. */
    private voice(z: Zombie, dt: number, dist: number, report: ZombieReport): void {
        // (A boss roars with each smash instead of growling over it.)
        if (z.state === 'dying' || z.state === 'fuse' || (z.type === 'boss' && z.state === 'attack')) return;
        z.voiceTimer -= dt;
        if (z.voiceTimer > 0) return;
        const chasing = z.state === 'chase' || z.state === 'attack';
        z.voiceTimer = chasing ? 2.5 + this.rng() * 4 : 6 + this.rng() * 10;
        if (dist < 70) report.voices.push({ x: z.x, y: z.y + (z.type === 'boss' ? 2.2 : z.type === 'crawler' ? 0.4 : 1.6), z: z.z, kind: chasing ? 'snarl' : 'groan', type: z.type });
    }

    /** Keep zombies from walking inside each other (cheap: the pool is small). */
    private separate(): void {
        for (let i = 0; i < this.pool.length; i++) {
            const a = this.pool[i];
            if (!a.alive || a.state === 'dying') continue;
            for (let j = i + 1; j < this.pool.length; j++) {
                const b = this.pool[j];
                if (!b.alive || b.state === 'dying') continue;
                const min = this.types[a.type].radius + this.types[b.type].radius;
                const dx = b.x - a.x, dz = b.z - a.z;
                const d2 = dx * dx + dz * dz;
                if (d2 >= min * min || d2 < 1e-6) continue;
                const d = Math.sqrt(d2), push = min - d;
                // Half each; but ordinary zombies don't budge a boss.
                const share = a.type === b.type || (a.type !== 'boss' && b.type !== 'boss') ? 0.5 : a.type === 'boss' ? 0 : 1;
                a.x -= (dx / d) * push * share; a.z -= (dz / d) * push * share;
                b.x += (dx / d) * push * (1 - share); b.z += (dz / d) * push * (1 - share);
            }
        }
    }

    private setClip(z: Zombie, clip: ClipName, restart = false): void {
        if (z.clip === clip && !restart) return;
        z.fromClip = z.clip;
        z.fromTime = z.time;
        z.clip = clip;
        const r = this.renderers.get(z.type);
        z.time = restart || !this.isLoop(clip) || !r ? 0 : this.rng() * r.duration(clip);
        z.fade = 0;
    }

    private isLoop(clip: ClipName): boolean {
        return clip !== 'fallBack' && clip !== 'fallForward';
    }

    private draw(): void {
        const counts = new Map<ZombieType, number>();
        for (const z of this.pool) {
            if (!z.alive) continue;
            const r = this.renderers.get(z.type);
            if (!r) continue;
            const n = counts.get(z.type) ?? 0;
            if (n >= r.capacity) continue;
            _pos.set(z.x, z.y, z.z);
            _quat.setFromAxisAngle(UP, z.yaw);
            _scale.setScalar(z.scale);
            _mat.compose(_pos, _quat, _scale);
            r.set(n, _mat, z.tint, z.clip, z.time, z.fromClip, z.fromTime, z.fade);
            counts.set(z.type, n + 1);
        }
        for (const [t, r] of this.renderers) r.commit(counts.get(t) ?? 0);
    }
}

export function emptyReport(smears: ZombieReport['smears'] = []): ZombieReport {
    return { kills: [], damage: 0, slowdown: 0, attackers: 0, hits: [], wounds: [], landings: [], smears, contacts: [], voices: [], explosions: [], shoves: [], slams: [], bosses: 0, others: [] };
}

function blank(): Zombie {
    return {
        alive: false, type: 'runner', state: 'wander', x: 0, y: 0, z: 0, yaw: 0, speed: 0, speedMul: 1, scale: 1,
        tint: new THREE.Color(1, 1, 1), clip: 'idle', time: 0, fromClip: 'idle', fromTime: 0, fade: 1,
        wanderYaw: 0, thinkTimer: 0, vx: 0, vy: 0, vz: 0, deadTime: 0, pending: 0,
        voiceTimer: 0, landed: false, justLanded: false, trail: 0, chaseTime: 0, calm: 0, fuse: 0, hp: 1, stagger: 0, swing: 0, ramCooldown: 0, rest: 0,
        gen: 0, tx: 0, ty: 0, tz: 0, tyaw: 0,
    };
}

/** What a guest can tell from the clip the host plays. */
function stateOfClip(clip: ClipName): ZState {
    if (clip === 'fallBack' || clip === 'fallForward') return 'dying';
    if (clip === 'run') return 'chase';
    if (clip === 'attack') return 'attack';
    return clip === 'idle' ? 'idle' : 'wander';
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** A tint (each channel 0..2.55, the fuse flash goes above 1) in one number. */
function packTint(c: THREE.Color): number {
    const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * 100)));
    return (ch(c.r) << 16) | (ch(c.g) << 8) | ch(c.b);
}

function unpackTint(n: number, out: THREE.Color): void {
    out.setRGB(((n >> 16) & 255) / 100, ((n >> 8) & 255) / 100, (n & 255) / 100);
}

/** The local truck as a zombie target. */
function carOf(ctx: ZombieContext): ZombieTarget {
    return { x: ctx.car.x, y: ctx.car.y, z: ctx.car.z, yaw: ctx.carYaw, vx: ctx.carVX, vz: ctx.carVZ, foot: ctx.onFoot };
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

/** Where to aim at one (m above its feet). */
function chestHeight(type: ZombieType): number {
    return type === 'boss' ? 1.8 : type === 'crawler' ? 0.35 : 1.2;
}

/** How wide (radius) and tall each kind is for a bullet (m); a little generous. */
const BODY: Record<ZombieType, [number, number]> = { runner: [0.38, 1.85], walker: [0.38, 1.85], soldier: [0.4, 1.9], crawler: [0.6, 0.75], boss: [0.85, 2.8] };

/** How fast it can turn (rad/s). A boss committed to a smash hardly turns: that's how you dodge it. */
function turnRate(z: Zombie): number {
    if (z.type === 'boss') return z.state === 'attack' ? 0.8 : 2.5;
    return z.type === 'crawler' ? 2 : 4;
}

function wrap(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();

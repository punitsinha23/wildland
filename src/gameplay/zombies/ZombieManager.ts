import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { DEFAULT_HIT, type ZombieHit } from '@/config/OnFootConfig';
import type { ClipName, ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import { ZombieRenderer } from '@/gameplay/zombies/ZombieRenderer';
import type { Bait } from '@/gameplay/zombies/Baits';
import { ARMS, goneMask, LEGS, Part } from '@/gameplay/zombies/Limbs';
import type { LoosePart } from '@/gameplay/zombies/SeveredParts';
import type { HordeContact } from '@/gameplay/zombies/HordePhysics';
import { OnFootConfig } from '@/config/OnFootConfig';
import { climbHeight, DOORSTEP, holdOn, inRoom, isUp, roundStairs, STAIR_FOOT, STAIR_X, toLocal, toRender, towerLegs, type ClimbTower, type Local } from '@/world/TowerClimb';
import type { Obstacle } from '@/world/Houses';
import type { TunnelHit } from '@/world/TerrainGenerator';
import { TunnelConfig, floorAt, tunnelPoint, type TunnelSpot } from '@/world/TunnelPlacement';

export type ZombieType = 'woman' | 'man' | 'crawler' | 'dog' | 'boss';
export const ZOMBIE_TYPES: ZombieType[] = ['woman', 'man', 'crawler', 'dog', 'boss']; // sent by index: add new kinds at the end
/** `down`: knocked off its feet, or falling because a leg's gone. */
type ZState = 'wander' | 'idle' | 'chase' | 'attack' | 'fuse' | 'down' | 'dying';
/**
 * What a boss or a dog is in the middle of (while chasing). Boss: '' plodding, 'windup' roaring before a charge,
 * 'charge', 'daze' after a miss, 'recover' after a hit, 'slam', 'call'. Dog: '' going in, 'retreat' after a bite.
 */
type Act = '' | 'windup' | 'charge' | 'daze' | 'recover' | 'slam' | 'call' | 'retreat';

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
    /** Its own way of moving: which of the gaits it has, and how quick it is about everything (around 1). */
    gait: number;
    tempo: number;
    /** How keen it is to run, 0 (first) … 1 (never): see `zombies.runners`. */
    reluctance: number;
    /** Where it was before its last step and how far that should have taken it; seconds left of dealing with something in the way. */
    px: number; pz: number; went: number; jam: number;
    /** The watchtower it's on (its stairs or its cabin), whether it's in past the door; and the one whose stairs it has a place on. */
    up: ClimbTower | null; inside: boolean; climb: ClimbTower | null;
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
    /** Boss: seconds since a foot last came down, and which side it was (±1): its body rocks with each step. */
    stompTime: number; stompSide: number;
    /**
     * Guest: killed here before the host heard of it (our car ran it down, or a shot that surely
     * kills): its fall runs here and the host's snapshots leave it alone. `mvx, mvz`: how fast the
     * host has it moving (m/s), `since`: seconds since its last snapshot (to carry it on between them);
     * `shotsIn`: bullets we've put into it the host hasn't answered yet, and the health % it had then.
     */
    local: boolean; mvx: number; mvz: number; since: number; shotsIn: number; seenHp: number;
    /** Guest: where its last snapshot had it (RENDER). */
    sx: number; sz: number;
    /** Bullets it can still take; and seconds left reeling from the last one. */
    hp: number;
    stagger: number;
    /** Its head's been shot off; and seconds its neck still pumps blood. */
    headless: boolean;
    /**
     * Limbs that are off (bits: see Limbs), and what each of the four can still take (0 … 1). `stump`: the part
     * that came off last and the seconds it still bleeds; `cutHead`: its head came off whole.
     */
    lost: number; limbs: number[]; stump: number; stumpTime: number; cutHead: boolean;
    /** Seconds since it was knocked down; and whether it died lying there. */
    downTime: number; lay: boolean;
    /** Knocked out: it lies there longer. */
    out: boolean;
    /** Bumped each time the slot is reused, so a stale network message can't hit the next zombie in it. */
    gen: number;
    /** Multiplayer guest: where the host says it is (RENDER space), and its heading. */
    tx: number; ty: number; tz: number; tyaw: number;
    /** Bullets it could take when whole (the boss's health bar). */
    maxHp: number;
    /** Boss / dog: what it's doing, for how long, which way it charges and where from, and whether that's landed yet. */
    act: Act; actTime: number; actYaw: number; ax: number; az: number; struck: boolean;
    /** Boss: seconds until each power is ready again. Dog: seconds until it may bite again. */
    cdCharge: number; cdSlam: number; cdCall: number; biteTimer: number;
    /** Dog: which pack it runs with. */
    pack: number;
}

/** A car the zombies go for (RENDER space): heading and horizontal velocity (m/s). */
export interface ZombieTarget { x: number; y: number; z: number; yaw: number; vx: number; vz: number; foot?: boolean;
    /** Just came back (multiplayer): they don't see this one yet. */
    safe?: boolean;
    /** Up in a watchtower's cabin: its door is open, so they can get in (else it's shut). */
    doorOpen?: boolean;
    /** A friend's car whose own game runs down the zombies it hits (and tells us, see runOver): not done here too. */
    predicts?: boolean }

/** What zombies did to one car this frame. The report itself holds the local truck's; `others` the rest. */
export interface CarHits {
    damage: number;
    slowdown: number;
    attackers: number;
    contacts: HordeContact[];
    /** A player on foot: health lost to dog bites and the boss's blows (the report itself has `bites` and `blows`). */
    foot?: number;
}

/** Clip names by index, for the network snapshot. */
/** Who's thrown over backwards by a shot (the boss drops where it stands). */
const BODY_SPINS: Partial<Record<ZombieType, boolean>> = { woman: true, man: true, dog: true };
/** Thrown this much harder by a bullet than a person is: there's less of it. */
const LIGHTER: Partial<Record<ZombieType, number>> = { dog: 1.25 };
export const CLIPS: ClipName[] = ['idle', 'walk', 'run', 'attack', 'fallBack', 'fallForward', 'sprint', 'roar', 'crawl']; // add new ones at the end
/** Numbers per zombie in a snapshot (see `snapshot`). */
export const SNAPSHOT_STRIDE = 12;
/** Flags in a snapshot, above the bits for lost limbs: it's down, it's dying, its head was cut off whole. */
/** How long a body takes to sink into the ground (s), once it has lain there long enough. */
const SINK_TIME = 2;
const F_DOWN = 32, F_DYING = 64, F_CUT = 128, F_OUT = 256, F_LOST = ARMS | LEGS;

export type ZombieVoice = 'groan' | 'snarl' | 'attack' | 'scream' | 'roar' | 'howl';

/** A boss's blow landing on the local player (charge or slam): health lost on foot / by the truck, and the knock-back. */
export interface BossBlow { nx: number; nz: number; damage: number; carDamage: number; shove: number }

/** What the zombies did this frame. World positions for kills (coins), RENDER positions for effects. */
export interface ZombieReport {
    /**
     * Zombies killed this frame (WORLD position), for coins and drops. `car`: run down by
     * `ctx.others[car]` (multiplayer); undefined = the local truck, or whoever fired the shot.
     */
    kills: { x: number; y: number; z: number; type: ZombieType; car?: number; /** Shot in the head (more often leaves coins). */ head?: boolean;
        /** Thrown by the boss's slam: nobody's kill, and no coins. */ byBoss?: boolean }[];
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
    /** Heads blown to bits (RENDER space, where the head was, and the shot's direction). `shot`: by aiming there, so it counts as a headshot. */
    headshots: { x: number; y: number; z: number; dx: number; dz: number; shot: boolean }[];
    /** Arms, legs and whole heads that came off (RENDER space). */
    parts: LoosePart[];
    /** How many were beaten senseless with something blunt this time. */
    knockouts: number;
    /** Necks and stumps pumping blood (RENDER space); `force` 1 at first … 0. */
    spurts: { x: number; y: number; z: number; force: number }[];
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
    /** Multiplayer host: what zombies did to each of `ctx.others`, by index. */
    others: CarHits[];
    /** Dog bites on the local player on foot this frame (share of health). */
    bites: number;
    /** The boss's blows that landed on the local player. */
    blows: BossBlow[];
    /** A boss or a pack of dogs just turned up (RENDER space): the game announces it. */
    arrivals: { type: ZombieType; x: number; y: number; z: number }[];
    /** Where the boss smashed the ground (RENDER space): the camera shakes. */
    quakes: { x: number; y: number; z: number }[];
    /** The boss's feet coming down (RENDER space), `power` 0…1 (a plod … a charge): a thud, and the ground shakes. */
    stomps: { x: number; y: number; z: number; power: number }[];
}

/** The nearest boss, for its health bar: health left (0..1), how far (m), and whether it's enraged. */
export interface BossStatus { hp: number; distance: number; angry: boolean }

/** What the manager needs to know about the truck and the world each frame. */
export interface ZombieContext {
    /** Truck position (render space), heading, horizontal velocity (m/s). */
    car: THREE.Vector3;
    carYaw: number;
    carVX: number;
    carVZ: number;
    /** The player is out of the car: `car` is a person, who is small and can't run anything over. */
    onFoot?: boolean;
    /** The player just came back: the zombies don't see them yet. */
    safe?: boolean;
    /** The player is up in a watchtower's cabin with its door open. */
    doorOpen?: boolean;
    /** Where the camera looks (yaw, radians) so new zombies appear out of sight. */
    viewYaw: number;
    /** 0 = full day, 1 = night. */
    night: number;
    /** Seconds into the run (the horde grows). */
    runTime: number;
    /** Nights survived so far (the boss comes from the `boss.fromNight`th night). */
    nights?: number;
    /** Difficulty (see gameplay/run/Difficulty.ts): zombie speed multiplier, and extra zombies by day. */
    pace?: number;
    dayExtra?: number;
    /** Difficulty level: multiplies how many zombies there are, and how fast they're replaced. */
    crowd?: number;
    /** Town density (0–1), used to make daytime streets busier. */
    town?: number;
    /** Render ↔ world for terrain queries. */
    toWorldX: (x: number) => number;
    toWorldZ: (z: number) => number;
    /** Multiplayer host: the other players' cars. Zombies go for whichever car is nearest. */
    others?: ZombieTarget[];
}

/** A person's footprint, in place of the truck's hit box. */
const FOOT_BOX = { halfWidth: 0.25, front: 0.25, back: -0.25 };
/** On foot, this far (m) above a zombie's feet (to the middle of the body: about 1.7 m of climb) is out of its reach. */
const FOOT_ABOVE_REACH = 2.6;

/** At most this many on (or making for) a watchtower's stairs (the rest surround it), and how fast they climb (m/s). */
const CLIMBERS = 2, CLIMB_SPEED = 1.8;
const _me: Local = { x: 0, z: 0 }, _you: Local = { x: 0, z: 0 }, _to: Local = { x: 0, z: 0 }, _other: Local = { x: 0, z: 0 }, _way: Local = { x: 0, z: 0 };
const _ramp: Obstacle[] = [];

const FADE_TIME = 0.25;
/** Walks are played at most this much faster than made, or they look like a film on fast-forward. */
const MAX_PLAYBACK = 2;
const UP = new THREE.Vector3(0, 1, 0);
const CHAIN_DELAY = 0.15; // s between a blast and the crawlers it sets off
const HEAD_RADIUS = 0.16; // m, for a bullet
const SPURT_TIME = 1.8; // s a neck pumps blood
/** …and a stump; and how long one that's been knocked over stays there before it gets up again (`OUT`: beaten senseless). */
const STUMP_TIME = 1.3, LIE_TIME = 0.9, OUT_TIME = 4;
/** What a blunt weapon always leaves it with (see ZombieHit.blunt). */
const LEFT = 0.4;
/** How thick limbs are for a bullet (m): arms, legs; and the solid middle of the body. */
const ARM_RADIUS = 0.085, LEG_RADIUS = 0.115, CORE = 0.17;
/** Seconds after which a body without a head lies on the ground. */
const NECK_DOWN = 1.2;
const BODY_GRAVITY = 15; // m/s², for thrown bodies

/**
 * The horde: a fixed pool of zombies (women, men and crawlers) around the truck. Spawns them out of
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
    /** Seconds until the next pack of dogs / the boss may come (both reset at dawn); the night the boss last came; packs so far. */
    private dogTimer = GameplayConfig.zombies.dogs.firstDelay;
    private bossTimer = GameplayConfig.zombies.boss.delay;
    private bossNight = -1;
    private packs = 0;
    /** Zombies in the 'attack' state (hanging on the truck), counted each update. */
    private grabbers = 0;
    private frame = 0;
    /** Seconds of zombie time so far (drives each one's lurching). */
    private clock = 0;
    private rng: () => number;
    private cfg = GameplayConfig.zombies;
    private types = GameplayConfig.zombieTypes;
    /** Smears left by sliding bodies this frame (handed out in the report). */
    private smears: ZombieReport['smears'] = [];
    private spurts: ZombieReport['spurts'] = [];
    /** Guest: parts the host's zombies lost since the last frame. */
    private torn: LoosePart[] = [];
    /** Crawlers caught in a blast go off a moment later (chain reaction). */
    private chained: { z: Zombie; t: number }[] = [];
    /** Bones on the ground for the dogs (RENDER space; whoever owns the list moves it). */
    baits: readonly Bait[] = [];
    /** Wounds show on them (off with the gore turned down). */
    gore = true;
    /** Debug / tuning: false stops spawning (existing ones stay). */
    spawning = true;
    /** House footprints (RENDER space) zombies can't walk through. Set by the game. */
    obstacles: readonly Obstacle[] = [];
    /** Watchtowers: they climb the stairs after someone up there, and crowd round below. */
    towers: readonly ClimbTower[] = [];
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
    /** Closer than this (m), what's in a zombie's way is the other zombies. */
    private static readonly CROWDING = 8;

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
            const d = this.cfg.dogs;
            const capacity = t === 'crawler' ? this.cfg.maxCrawlers + 2 : t === 'dog' ? d.maxPacks * d.packMax * 2 + 2 : /* (a pack, and the last one's bodies) */ t === 'boss' ? 2 : this.cfg.max;
            if (a) this.renderers.set(t, new ZombieRenderer(scene, a, capacity));
        }
        for (let i = 0; i < this.cfg.max; i++) this.pool.push(blank());
    }

    /** Bumps, wetness and blood on the kinds that have them (a graphics option). */
    setDetail(on: boolean): void {
        for (const r of this.renderers.values()) r.setDetail(on);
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
            if (Math.abs(dx) < radius && Math.abs(dz) < radius) out.push(dx, dz, o.type === 'boss' ? 2 : o.state === 'chase' || o.state === 'attack' || o.state === 'fuse' ? 1 : 0);
        }
    }

    /** Testing: the boss comes as soon as it may (at night, not in a tunnel), even if one already came tonight. */
    summonBoss(): void { this.bossNight = -1; this.bossTimer = 0; }

    /** The nearest living boss within `range` of a RENDER-space point, for its health bar; null if none. */
    bossStatus(x: number, z: number, range: number): BossStatus | null {
        let best: BossStatus | null = null;
        for (const o of this.pool) {
            if (!o.alive || o.type !== 'boss' || o.state === 'dying') continue;
            const distance = Math.hypot(o.x - x, o.z - z), hp = Math.max(0, o.hp / Math.max(1, o.maxHp));
            if (distance < range && (!best || distance < best.distance)) best = { hp, distance, angry: hp < this.cfg.boss.enrage };
        }
        return best;
    }

    /** How many of each kind are alive (debug readout). */
    get census(): Record<ZombieType, number> {
        const c = { woman: 0, man: 0, crawler: 0, dog: 0, boss: 0 };
        for (const z of this.pool) if (z.alive && z.state !== 'dying') c[z.type]++;
        return c;
    }

    /** Remove every zombie (new run, back to the menu). */
    clear(): void {
        for (const z of this.pool) z.alive = false;
        this.chained = [];
        this.spawnTimer = 0;
        this.bossNight = -1;
        this.dogTimer = this.cfg.dogs.firstDelay;
        this.bossTimer = this.cfg.boss.delay;
        for (const r of this.renderers.values()) r.commit(0);
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const z of this.pool) { z.x -= dx; z.z -= dz; z.px -= dx; z.pz -= dz; z.tx -= dx; z.tz -= dz; z.sx -= dx; z.sz -= dz; }
    }

    // --- multiplayer -----------------------------------------------------------------------
    // The host runs the horde; guests draw it from snapshots (no AI of their own). A zombie is
    // known on the network by its pool slot plus `gen`, which changes whenever the slot is reused.

    /**
     * Host: every zombie within `range` of (x, z) RENDER space, SNAPSHOT_STRIDE numbers each:
     * slot, gen, type, x, y, z (WORLD), yaw, clip, scale ×100 (below zero: no head), tint (packed), health left in % (for the
     * boss's bar), flags (limbs lost, down, dying: see F_DOWN).
     */
    snapshot(x: number, z: number, range: number, toWorldX: (x: number) => number, toWorldZ: (z: number) => number): number[] {
        const out: number[] = [];
        const r2 = range * range;
        this.pool.forEach((o, i) => {
            if (!o.alive || (o.x - x) ** 2 + (o.z - z) ** 2 > r2) return;
            out.push(i, o.gen, ZOMBIE_TYPES.indexOf(o.type), round1(toWorldX(o.x)), round1(o.y), round1(toWorldZ(o.z)),
                Math.round(o.yaw * 100) / 100, CLIPS.indexOf(o.clip), Math.round(o.scale * 100) * (o.headless ? -1 : 1), packTint(o.tint),
                Math.round(Math.max(0, o.hp / Math.max(1, o.maxHp)) * 100),
                o.lost | (o.state === 'down' ? F_DOWN : 0) | (o.state === 'dying' ? F_DYING : 0) | (o.cutHead ? F_CUT : 0) | (o.out ? F_OUT : 0));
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
            const z = this.pool[i], flags = s[k + 11], state: ZState = flags & F_DYING ? 'dying' : flags & F_DOWN ? 'down' : stateOfClip(clip);
            if (!z || !type || !clip) continue;
            seen.add(i);
            const x = toRenderX(s[k + 3]), y = s[k + 4], zz = toRenderZ(s[k + 5]), yaw = s[k + 6];
            if (z.alive && z.local && z.gen === gen) continue; // ours to finish: it's dying here already
            if (!z.alive || z.gen !== gen || z.type !== type) {
                // New to us: appear where it is (no gliding in from its slot's last zombie).
                Object.assign(z, blank(), {
                    alive: true, type, gen, x, y, z: zz, yaw, tx: x, ty: y, tz: zz, tyaw: yaw, scale: Math.abs(s[k + 8]) / 100, headless: s[k + 8] < 0,
                    clip, fromClip: clip, time: this.isLoop(clip) ? this.rng() * 2 : 0, state, lost: flags & F_LOST, cutHead: !!(flags & F_CUT), out: !!(flags & F_OUT),
                });
                unpackTint(s[k + 9], z.tint);
                z.hp = z.seenHp = s[k + 10]; z.maxHp = 100;
                z.sx = x; z.sz = zz;
                this.giveCharacter(z, i);
                continue;
            }
            // Where it's going and how fast, to carry it on between snapshots (from where the last one put it).
            const span = Math.max(0.03, interval), bx = z.sx, bz = z.sz;
            const fast = (v: number) => Math.max(-14, Math.min(14, v));
            const mvx = fast((x - bx) / span), mvz = fast((zz - bz) / span);
            z.mvx += (mvx - z.mvx) * 0.6; z.mvz += (mvz - z.mvz) * 0.6;
            if (Math.hypot(x - bx, zz - bz) > 8) z.mvx = z.mvz = 0; // it jumped: no speed in that
            z.since = 0;
            z.sx = x; z.sz = zz;
            z.speed += (Math.hypot(mvx, mvz) - z.speed) * 0.5;
            z.tx = x; z.ty = y; z.tz = zz; z.tyaw = yaw;
            if (s[k + 10] !== z.seenHp) { z.shotsIn = 0; z.seenHp = s[k + 10]; } // the host has had our shots
            z.scale = Math.abs(s[k + 8]) / 100;
            const headless = s[k + 8] < 0; // below zero: it's off
            if (headless && !z.headless && flags & F_CUT) this.torn.push(this.loose(z, Part.head, z.mvx, z.mvz));
            z.headless = headless;
            z.cutHead = !!(flags & F_CUT);
            z.out = !!(flags & F_OUT);
            for (let part = 1; part <= 4; part++) if (flags & ~z.lost & (1 << part)) { this.torn.push(this.loose(z, part, z.mvx, z.mvz)); z.stump = part; z.stumpTime = STUMP_TIME; }
            z.lost = flags & F_LOST;
            if (state === 'down' && z.state !== 'down') z.downTime = 0;
            const lying = z.state === 'down' && z.downTime > 0.5;
            if (state === 'dying' && z.state !== 'dying') z.lay = lying;
            z.state = state;
            unpackTint(s[k + 9], z.tint);
            z.hp = s[k + 10]; z.maxHp = 100;
            if (clip !== z.clip) { this.setClip(z, clip, !this.isLoop(clip)); if (clip === 'roar') z.struck = false; }
        }
        for (let i = 0; i < this.pool.length; i++) if (this.pool[i].alive && !seen.has(i) && !this.pool[i].local) this.pool[i].alive = false;
    }

    /**
     * Guest: our car ran into the zombies it's touching: those hit fast enough die here and now,
     * thrown as the host would, and stay ours to finish. Returns what to tell the host (slot, gen,
     * vx, vy, vz per zombie: see runOver) and fills `hurt` with what it did to our car.
     */
    predictRunOver(car: ZombieTarget, ctx: Pick<ZombieContext, 'toWorldX' | 'toWorldZ'>, report: ZombieReport, hurt: CarHits): number[] {
        const c = this.cfg, out: number[] = [];
        if (car.foot) return out;
        const box = VehicleConfig.layout.hitBox, cosY = Math.cos(car.yaw), sinY = Math.sin(car.yaw);
        for (let i = 0; i < this.pool.length; i++) {
            const z = this.pool[i];
            if (!z.alive || z.local || z.state === 'dying' || z.type === 'boss' || z.type === 'crawler') continue; // too heavy, or it goes off: the host's
            const dx = z.x - car.x, dz = z.z - car.z;
            if (dx * dx + dz * dz > 36 || Math.abs(z.y - car.y) > 4) continue;
            const lz = dx * sinY + dz * cosY, lx = dx * cosY - dz * sinY;
            const ox = Math.max(0, Math.abs(lx) - box.halfWidth), oz = Math.max(0, lz - box.front, box.back - lz);
            if (Math.hypot(ox, oz) - this.types[z.type].radius > 0) continue;
            const d = Math.hypot(dx, dz) || 1, closing = (car.vx * dx + car.vz * dz) / d;
            if (closing <= (z.type === 'dog' ? c.dogs.killSpeed : c.killSpeed)) continue;
            const side = (this.rng() - 0.5) * 4, fwd = c.throwForward;
            const vx = car.vx * fwd + cosY * side, vz = car.vz * fwd - sinY * side, vy = c.throwUp + closing * c.throwUpPerSpeed;
            this.kill(z, ctx as ZombieContext, vx, vz, vy, report);
            if (closing > c.limbs.tearSpeed) this.rip(z, car.vx / closing, car.vz / closing, 0.18, closing * 0.35, report);
            z.local = true;
            hurt.damage += c.killDamage * VehicleConfig.durability.ramDamageTaken;
            hurt.slowdown += c.killSlowdown;
            out.push(i, z.gen, round1(vx), round1(vy), round1(vz));
        }
        return out;
    }

    /**
     * Guest: we shot zombie `handle` (`n` bullets, from (fromX, fromZ) RENDER). If that surely
     * kills it (a headshot, a dog, or more bullets than it can have left), it dies here now, as the
     * host will have it; the host still gets the shot and decides. True if it died here.
     */
    predictShot(handle: number, fromX: number, fromZ: number, n: number, head: boolean, ctx: Pick<ZombieContext, 'toWorldX' | 'toWorldZ'>, report: ZombieReport, hit: ZombieHit = DEFAULT_HIT, part = 0): boolean {
        const o = this.pool[handle];
        if (!o || !o.alive || o.local || o.state === 'dying' || o.type === 'boss' || o.type === 'crawler') return false;
        if (hit.blunt) return false; // that never kills
        if (hit.melee && head) { head = false; n *= MELEE_HEAD; part = 0; }
        o.shotsIn += n * (LESS[part] ?? 1);
        const most = o.type === 'dog' ? 1 : this.cfg.bulletsMax; // its health is sent as a share: count on the toughest
        if (!head && ((o.seenHp + 0.5) / 100) * most > o.shotsIn) return false;
        const dx = o.x - fromX, dz = o.z - fromZ, d = Math.hypot(dx, dz) || 1;
        this.fell(o, dx / d, dz / d, ctx as ZombieContext, report, head, hit, part, n);
        o.local = true;
        return true;
    }

    /** Host: a guest's car ran down zombie (`handle`, `gen`), thrown so (their numbers, so it lands where they saw it). */
    runOver(handle: number, gen: number, vx: number, vy: number, vz: number, ctx: ZombieContext, report: ZombieReport): boolean {
        if (!this.sameZombie(handle, gen)) return false;
        const z = this.pool[handle], lim = (v: number) => Math.max(-40, Math.min(40, v));
        if (z.type === 'boss') return false;
        if (z.type === 'crawler') { this.explode(z, ctx, report); return true; }
        this.kill(z, ctx, lim(vx), lim(vz), Math.max(0, Math.min(20, vy)), report);
        return true;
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
            const left = z.hp / Math.max(1, z.maxHp), lost = z.lost;
            const tint = z.tint.clone();
            const state: ZState = night > 0.5 || z.state === 'chase' || z.state === 'attack' ? 'chase' : 'wander';
            this.place(z, type, x, y, zz, state);
            z.yaw = yaw;
            z.scale = scale;
            z.tint.copy(tint);
            z.lost = lost;
            z.hp = Math.max(1, z.maxHp * left); // a wounded one stays wounded
            z.fade = 1; // already on screen: no fade-in
        }
    }

    /**
     * Guest, every frame: glide each zombie to where the host last put it, play its animation,
     * groan now and then (near `car`, RENDER space), and draw. Only `voices` is filled in.
     */
    mirror(dt: number, car: THREE.Vector3, ctx?: Pick<ZombieContext, 'toWorldX' | 'toWorldZ'>): ZombieReport {
        const report = emptyReport(this.smears);
        report.spurts = this.spurts = [];
        report.parts = this.torn;
        this.torn = [];
        this.smears.length = 0;
        const k = Math.min(1, dt * 16);
        for (const z of this.pool) {
            if (!z.alive) continue;
            if (z.local) {
                // Ours to finish: it falls here, as the host's would.
                z.fade = 1;
                z.time += dt * this.playback(z);
                z.fromTime += dt;
                if (ctx) this.fly(z, dt, ctx as ZombieContext); else z.alive = false;
                if (z.justLanded) { z.justLanded = false; report.landings.push({ x: z.x, z: z.z }); }
                if (!z.alive) z.local = false;
                continue;
            }
            // Carried on the way it was going, a little past its last snapshot (never long: it may have stopped).
            if (z.since < 0.2 && z.state !== 'dying' && z.state !== 'attack' && z.state !== 'down') { z.tx += z.mvx * dt; z.tz += z.mvz * dt; }
            z.since += dt;
            if (Math.hypot(z.tx - z.x, z.tz - z.z) > 8) { z.x = z.tx; z.y = z.ty; z.z = z.tz; z.yaw = z.tyaw; }
            z.x += (z.tx - z.x) * k; z.y += (z.ty - z.y) * k; z.z += (z.tz - z.z) * k;
            z.yaw += wrap(z.tyaw - z.yaw) * k;
            z.fade = Math.min(1, z.fade + dt / FADE_TIME);
            const before = z.time;
            z.time += dt * this.playback(z);
            z.fromTime += dt;
            this.pump(z, dt);
            if (z.state === 'down') this.lie(z, dt);
            this.footfalls(z, before, dt, report);
            if (dt > 0) this.voice(z, dt, Math.hypot(z.x - car.x, z.z - car.z), report);
            // The host's boss roars (its voice isn't sent): heard here when its roar starts.
            if (z.type === 'boss' && z.clip === 'roar' && !z.struck) { z.struck = true; report.voices.push({ x: z.x, y: z.y + 2.3, z: z.z, kind: 'roar', type: 'boss' }); }
        }
        this.draw();
        return report;
    }

    /** Per frame while playing. `dt` 0 freezes them (paused). */
    update(dt: number, ctx: ZombieContext): ZombieReport {
        const report = emptyReport(this.smears);
        report.spurts = this.spurts = [];
        this.smears.length = 0;
        this.frame++;
        this.clock += dt;
        this.grabbers = 0;
        for (const z of this.pool) if (z.alive && z.state === 'attack') this.grabbers++;
        this.cars.length = 0;
        this.cars.push(carOf(ctx));
        for (const o of ctx.others ?? []) {
            this.cars.push(o);
            report.others.push({ damage: 0, slowdown: 0, attackers: 0, contacts: [] });
        }
        if (dt > 0) {
            const seen = this.cars.filter((c) => !c.safe);
            if (seen.length) {
                const spawnCar = seen[this.spawnTurn++ % seen.length];
                this.spawn(dt, ctx, spawnCar);
                this.spawnSpecials(dt, ctx, spawnCar, report);
                this.spawnInTunnels(dt, ctx, spawnCar);
            }
            // Crawlers set off by an earlier blast.
            this.chained = this.chained.filter((c) => {
                c.t -= dt;
                if (c.t > 0) return true;
                if (c.z.alive && c.z.state !== 'dying') this.explode(c.z, ctx, report);
                return false;
            });
            this.clearBodies();
            for (let i = 0; i < this.pool.length; i++) {
                const z = this.pool[i];
                if (!z.alive) continue;
                // It goes for the nearest car it can see (with one player, always the truck).
                let ci = 0, dist = Infinity, near = Infinity;
                for (let k = 0; k < this.cars.length; k++) {
                    const d = Math.hypot(z.x - this.cars[k].x, z.z - this.cars[k].z);
                    near = Math.min(near, d);
                    if (d < dist && !this.cars[k].safe) { dist = d; ci = k; }
                }
                const car = this.cars[ci]; // (none to see: `dist` stays Infinity, and it loses interest)
                if (near > this.cfg.despawnDistance) { z.alive = false; continue; }
                // Far zombies only think every 4th frame (with the time they missed).
                z.pending += dt;
                if (near > 45 && (i + this.frame) % 4 !== 0 && z.state !== 'dying') continue;
                const step = z.pending;
                z.pending = 0;
                this.think(z, step, ctx, car, dist, report);
                if (!z.alive) continue; // a crawler that just went off
                this.voice(z, step, near, report);
                if (z.justLanded) {
                    z.justLanded = false;
                    const at = z.headless ? this.headOf(z, _head, true) : z; // it runs out of the neck
                    report.landings.push({ x: at.x, z: at.z });
                }
                if (z.state === 'dying') continue;
                this.hitTest(z, step, ctx, ci, report, car.safe || (z.state as ZState) === 'down');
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
            const score = o.type === 'crawler' ? d * 0.5 : o.type === 'dog' ? d * this.cfg.dogs.aimBias : d;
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
     * `range`, RENDER space: each is an upright post as wide and tall as its body, with a head
     * (`head`: that's what it hits) and arms and legs (`part`) that move as it's animated.
     */
    rayTarget(from: THREE.Vector3, dir: THREE.Vector3, range: number): ZombieAim | null {
        const flat = dir.x * dir.x + dir.z * dir.z;
        let best: ZombieAim | null = null;
        this.pool.forEach((o, i) => {
            if (!o.alive || o.state === 'dying') return;
            const [r, tall] = low(o) ? LYING : BODY[o.type];
            const dx = o.x - from.x, dz = o.z - from.z, radius = r * o.scale;
            if (Math.abs(dx * dir.z - dz * dir.x) < 1.6 && Math.hypot(dx, dz) < range + 2) {
                // Leaning or lunging, the head can be well clear of the post.
                const to = this.headOf(o, _head).sub(from), ahead = to.dot(dir), off2 = to.lengthSq() - ahead * ahead, hr = HEAD_RADIUS * o.scale;
                if (ahead > 0 && ahead - hr < range && off2 < hr * hr) {
                    const t = Math.max(0, ahead - Math.sqrt(hr * hr - off2));
                    if (!best || t < best.distance) best = { handle: i, distance: t, head: true, part: 0 };
                    return;
                }
                // An arm held out in front, or a leg: unless the ray goes through the middle of the body first.
                const limb = this.limbHit(o, from, dir, range);
                if (limb) {
                    if (!best || limb.distance < best.distance) best = { handle: i, distance: limb.distance, head: false, part: limb.part };
                    return;
                }
            }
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
            best = { handle: i, distance: t, head: false, part: 0 };
        });
        return best;
    }

    /** The first of its limbs a ray goes through, if it isn't through the body before that. */
    private limbHit(o: Zombie, from: THREE.Vector3, dir: THREE.Vector3, range: number, wide = 0): { part: number; distance: number } | null {
        if (o.type !== 'man' && o.type !== 'woman') return null;
        // The solid middle: a post through the hips and chest.
        const flat = dir.x * dir.x + dir.z * dir.z;
        let core = Infinity;
        if (!low(o) && flat > 1e-6) {
            const along = ((o.x - from.x) * dir.x + (o.z - from.z) * dir.z) / flat, y = from.y + dir.y * along - o.y;
            if (Math.hypot(o.x - from.x - dir.x * along, o.z - from.z - dir.z * along) < CORE && y > 0.85 && y < 1.6 && along > 0) core = along - CORE;
        }
        let best: { part: number; distance: number } | null = null, closest = Infinity;
        for (let part = 1; part <= 4; part++) {
            if (o.lost & (1 << part)) continue;
            const [a, b, c] = this.limbAt(o, part), r = (part <= Part.armR ? ARM_RADIUS : LEG_RADIUS) * o.scale + wide;
            for (const [p, q] of [[a, b], [b, c]]) {
                const hit = raySegment(from, dir, p, q);
                if (hit.off > r || hit.along < 0 || hit.along > range || hit.along - r > core) continue;
                // A shot takes the first in its way; a swing the nearest to it.
                const rank = wide ? hit.off : hit.along;
                if (rank < closest) { closest = rank; best = { part, distance: Math.max(0, hit.along - r) }; }
            }
        }
        return best;
    }

    /** The limb a swing along `dir` catches, within `wide` m of it (0: none, it's in the body). */
    limbNear(handle: number, from: THREE.Vector3, dir: THREE.Vector3, wide: number): number {
        const o = this.pool[handle];
        return o ? this.limbHit(o, from, dir, 5, wide)?.part ?? 0 : 0;
    }

    /** A limb right now, RENDER space: shoulder or hip, elbow or knee, hand or foot. */
    private limbAt(o: Zombie, part: number): readonly THREE.Vector3[] {
        const r = this.renderers.get(o.type), info = r?.limbs?.[part - 1];
        if (r && info) {
            r.boneAt(info.upper, o.clip, o.time, o.gait, _bone);
            _limb[0].copy(info.joint).applyMatrix4(_bone); _limb[1].copy(info.bend).applyMatrix4(_bone);
            _limb[2].copy(info.end).applyMatrix4(r.boneAt(info.lower, o.clip, o.time, o.gait, _bone));
        } else {
            const side = part % 2 ? 1 : -1, arm = part <= Part.armR;
            [[arm ? 0.2 : 0.09, arm ? 1.5 : 0.95], [arm ? 0.27 : 0.1, arm ? 1.2 : 0.5], [arm ? 0.3 : 0.1, arm ? 0.85 : 0.05]].forEach(([x, y], i) => _limb[i].set(x * side, y, 0));
        }
        this.worldOf(o, _m2);
        for (const p of _limb) p.applyMatrix4(_m2);
        return _limb;
    }

    /** From a zombie's own space to RENDER space. */
    private worldOf(o: Zombie, out: THREE.Matrix4): THREE.Matrix4 {
        return out.compose(_pos.set(o.x, o.y, o.z), _quat.setFromAxisAngle(UP, o.yaw), _scale.setScalar(o.scale));
    }

    /** A part of it on its way off: thrown along (dx, dz) m/s, and up. */
    private loose(o: Zombie, part: number, dx: number, dz: number, up = 2.6): LoosePart {
        const r = this.renderers.get(o.type), at = this.worldOf(o, new THREE.Matrix4());
        const bone = part === Part.head ? r?.headBone : r?.limbs?.[part - 1]?.upper;
        if (r && bone !== undefined) at.multiply(r.boneAt(bone, o.clip, o.time, o.gait, _bone));
        // Off to its own side as well, so it's clear of the body.
        const side = part === Part.head ? Math.random() * 1.6 - 0.8 : part % 2 ? 1.1 : -1.1, c = Math.cos(o.yaw), s = Math.sin(o.yaw);
        const k = 0.7 + Math.random() * 0.6;
        return { type: o.type, part, at, tint: o.tint, vx: dx * k + c * side, vy: up * (0.75 + Math.random() * 0.5), vz: dz * k - s * side };
    }

    /** Can this one lose an arm or a leg? */
    private jointed(o: Zombie): boolean { return o.type === 'man' || o.type === 'woman'; }

    /** An arm or a leg comes off. */
    private sever(o: Zombie, part: number, nx: number, nz: number, report: ZombieReport, force = 2.5): void {
        if (!this.jointed(o) || part < 1 || part > 4 || o.lost & (1 << part)) return;
        report.parts.push(this.loose(o, part, nx * force, nz * force, 1.8 + force * 0.35));
        o.lost |= 1 << part;
        o.stump = part; o.stumpTime = STUMP_TIME;
    }

    /** What a blow of `damage` does to the limb it's in: true if that takes it off. */
    private cutInto(o: Zombie, part: number, damage: number, hit: ZombieHit): boolean {
        if (!part || !this.jointed(o) || o.lost & (1 << part)) return false;
        const c = this.cfg.limbs;
        o.limbs[part - 1] -= damage * (hit.sever ?? c.sever) / (part <= Part.armR ? c.arm : c.leg);
        return o.limbs[part - 1] <= 0;
    }

    /** Knocked off its feet: onto its back, or down on its face if a leg's gone from under it. */
    private topple(o: Zombie, out = false): void {
        o.out = out;
        o.state = 'down';
        o.downTime = 0;
        o.speed = 0;
        this.setClip(o, o.lost & LEGS ? 'fallForward' : 'fallBack', true);
    }

    /** Lying there; then up again the way it went down, or off on its arms. */
    private lie(z: Zombie, dt: number): boolean {
        z.downTime += dt;
        const falls = this.renderers.get(z.type)?.duration(z.clip, z.gait) ?? 1.1;
        if (z.lost & LEGS) {
            if (z.downTime < falls) return true;
        } else {
            const up = falls * 1.15, total = falls + (z.out ? OUT_TIME : LIE_TIME) + up;
            z.time = z.downTime < total - up ? Math.min(falls, z.downTime) : falls * Math.max(0, (total - z.downTime) / up);
            if (z.downTime < total) return true;
        }
        return false;
    }

    /** A fresh stump pumps blood. */
    private pump(z: Zombie, dt: number): void {
        if (z.stumpTime <= 0) return;
        z.stumpTime -= dt;
        const [a, b] = this.limbAt(z, z.stump);
        this.spurts.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2, force: Math.max(0, z.stumpTime / STUMP_TIME) * 0.7 });
    }

    /** Where its head (or the stump of its neck) is right now, RENDER space. */
    private headOf(o: Zombie, out: THREE.Vector3, neck = false): THREE.Vector3 {
        const r = this.renderers.get(o.type);
        if (r) r.headAt(o.clip, o.time, o.gait, out, neck);
        else out.set(0, BODY[o.type][1] - (neck ? 0.35 : 0.18), 0);
        const s = Math.sin(o.yaw), c = Math.cos(o.yaw), { x, y, z } = out;
        return out.set(o.x + (x * c + z * s) * o.scale, o.y + y * o.scale, o.z + (z * c - x * s) * o.scale);
    }

    /** Where a zombie's head is (RENDER space), or null if it's gone. */
    headPoint(handle: number, out: THREE.Vector3): THREE.Vector3 | null {
        const o = this.pool[handle];
        return o && o.alive && o.state !== 'dying' ? this.headOf(o, out) : null;
    }

    /** Where a zombie is (RENDER space, chest height), or null if it's gone. */
    targetPoint(handle: number, out: THREE.Vector3): THREE.Vector3 | null {
        const o = this.pool[handle];
        if (!o || !o.alive || o.state === 'dying') return null;
        return out.set(o.x, o.y + (low(o) ? 0.3 : chestHeight(o.type)) * o.scale, o.z);
    }

    /**
     * A bullet or a blow hits zombie `handle`, from (fromX, fromZ), and takes `damage` off it (see
     * bulletsMin/Max): until the last one it reels back and bleeds; the last kills it (a
     * crawler blows up). In the head (`head`), one bullet is enough, and the head's gone; a melee blow there
     * only hurts more, and is no headshot. In an arm or a leg (`part`) it does less, but can take it off. Fills `report`.
     * `at`: where it went in (RENDER space), if known.
     */
    shoot(handle: number, fromX: number, fromZ: number, ctx: ZombieContext, report: ZombieReport, head = false, hit: ZombieHit = DEFAULT_HIT, at?: THREE.Vector3, damage = 1, part = 0): void {
        const o = this.pool[handle];
        if (!o || !o.alive || o.state === 'dying') return;
        const dx = o.x - fromX, dz = o.z - fromZ, d = Math.hypot(dx, dz) || 1, nx = dx / d, nz = dz / d;
        if (hit.melee && head) { head = false; damage *= MELEE_HEAD; part = 0; }
        if (!this.jointed(o) || o.lost & (1 << part)) part = 0;
        // Where the bullet goes in: known for a shot from the eyes, else the near side of the chest.
        const bleed = () => report.wounds.push(at ? { x: at.x, y: at.y, z: at.z, dx: dx / d, dz: dz / d }
            : { x: o.x - (dx / d) * 0.2, y: o.y + chestHeight(o.type) * 0.9, z: o.z - (dz / d) * 0.2, dx: dx / d, dz: dz / d });
        if (hit.blunt) damage = Math.min(damage, Math.max(0, (o.hp - LEFT) / (o.type === 'boss' ? 1 : LESS[part] ?? 1)));
        if (o.type === 'boss') { this.shootBoss(o, nx, nz, ctx, report, head, damage); return; }
        o.hp = head ? 0 : o.hp - damage * (LESS[part] ?? 1);
        if (o.hp > 1e-6) {
            // Wounded: knocked back a step, stops for a moment, snarls — and it's coming for you now.
            o.stagger = Math.max(o.stagger, hit.stagger);
            o.speed = 0;
            o.x += (dx / d) * hit.push; o.z += (dz / d) * hit.push;
            if (o.state === 'wander' || o.state === 'idle') this.startChase(o, ctx);
            bleed();
            const off = this.cutInto(o, part, damage, hit), walked = !(o.lost & LEGS);
            if (off) { this.sever(o, part, nx, nz, report); o.stagger = Math.max(o.stagger, 0.8); }
            report.voices.push({ x: o.x, y: o.y + chestHeight(o.type), z: o.z, kind: off ? 'scream' : 'snarl', type: o.type });
            // A leg gone from under it, or a heavy blow: down it goes. (Not on a tower's stairs.)
            if (off && walked && o.lost & LEGS) { o.stagger = 0; this.topple(o); }
            else if (hit.floors && !(o.type === 'crawler')) {
                // Beaten senseless, it always goes down, and for longer; it still gets up in the end.
                const out = !!hit.blunt && o.hp <= LEFT + 1e-6;
                if (!walked || o.up) { if (out) o.stagger = Math.max(o.stagger, OUT_TIME * 0.6); }
                else if (o.state === 'down') { if (out || o.out) { o.downTime = Math.min(o.downTime, o.time); o.out = true; } }
                else if (out || this.rng() < hit.floors) { o.stagger = 0; this.topple(o, out); }
                if (out && this.jointed(o)) report.knockouts++;
            }
            return;
        }
        if (o.type === 'crawler') {
            if (head) { const p = this.headOf(o, _head); report.headshots.push({ x: p.x, y: p.y, z: p.z, dx: nx, dz: nz, shot: true }); }
            this.explode(o, ctx, report);
            return;
        }
        if (!head) bleed();
        this.fell(o, nx, nz, ctx, report, head, hit, part, damage);
    }

    /** The blow that kills it, along (nx, nz): what comes off with it, and how it goes down. */
    private fell(o: Zombie, nx: number, nz: number, ctx: ZombieContext, report: ZombieReport, head: boolean, hit: ZombieHit, part: number, damage: number): void {
        const light = LIGHTER[o.type] ?? 1;
        // A heavy blade takes the head off, or now and then an arm instead.
        let off = !head && this.cutInto(o, part, damage, hit) ? part : 0, headOff = head;
        if (!head && !part && hit.behead) {
            const arms = [Part.armL, Part.armR].filter((a) => this.jointed(o) && !(o.lost & (1 << a)));
            if (hit.melee && arms.length && this.rng() < 0.3) off = arms[Math.floor(this.rng() * arms.length)]; else headOff = true;
        }
        if (off) this.sever(o, off, nx, nz, report, 2 + hit.throw * 0.2);
        if (!headOff) {
            this.kill(o, ctx, nx * hit.throw * light, nz * hit.throw * light, hit.lift * light, report);
            this.scream(o, report);
            return;
        }
        if (hit.melee) { report.parts.push(this.loose(o, Part.head, nx * 1.8, nz * 1.8, 3.4)); o.cutHead = true; }
        else { const p = this.headOf(o, _head); report.headshots.push({ x: p.x, y: p.y, z: p.z, dx: nx, dz: nz, shot: head }); }
        // Dropped where it stands: hardly thrown, and no scream without a mouth.
        o.headless = true;
        this.kill(o, ctx, nx * Math.max(1.6, hit.throw * light * 0.75), nz * Math.max(1.6, hit.throw * light * 0.75), Math.max(0.3, hit.lift * light * 0.6), report);
        if (head) report.kills[report.kills.length - 1].head = true;
        report.hits.pop();
    }

    /**
     * A bullet or a blow in the boss: it takes many (a headshot counts `boss.headshot`), barely flinches, and
     * doesn't lose its head or anything else. Shooting it while it's busy doesn't interrupt it.
     */
    private shootBoss(o: Zombie, nx: number, nz: number, ctx: ZombieContext, report: ZombieReport, head: boolean, damage: number): void {
        const b = this.cfg.boss;
        o.hp -= damage * (head ? b.headshot : 1);
        const at = head ? this.headOf(o, _head) : _head.set(o.x, o.y + chestHeight('boss'), o.z);
        if (o.hp > 0) {
            if (!o.act) o.stagger = Math.max(o.stagger, 0.12);
            if (o.state === 'wander' || o.state === 'idle') this.startChase(o, ctx);
            report.wounds.push({ x: at.x, y: at.y, z: at.z, dx: nx, dz: nz });
            if (this.rng() < 0.25) report.voices.push({ x: o.x, y: o.y + 2.3, z: o.z, kind: 'snarl', type: 'boss' });
            return;
        }
        this.kill(o, ctx, nx * 1.5, nz * 1.5, 0.4, report);
        if (head) report.kills[report.kills.length - 1].head = true;
        this.scream(o, report);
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
            if (o.type === 'boss') {
                // Hurts it (a lot, close up), doesn't throw it.
                o.hp -= this.cfg.boss.blast * (1 - 0.5 * d / radius);
                if (o.hp > 0) { o.stagger = Math.max(o.stagger, 0.5); this.startChase(o, ctx); continue; }
            }
            const k = (1 - d / radius) * 12 + 4, nx = d > 0.01 ? dx / d : this.rng() - 0.5, nz = d > 0.01 ? dz / d : this.rng() - 0.5;
            this.rip(o, nx, nz, 0.12 + 0.4 * (1 - d / radius), 3 + k * 0.4, report);
            this.kill(o, ctx, nx * k, nz * k, 3 + (1 - d / radius) * 6, report);
            if (!o.headless) this.scream(o, report);
        }
    }

    /** Something tears at all of it at once (a blast, a fast car): each limb comes off with this `chance`, and the head now and then. */
    private rip(o: Zombie, nx: number, nz: number, chance: number, force: number, report: ZombieReport): void {
        if (!this.jointed(o)) return;
        for (let part = 1; part <= 4; part++) if (this.rng() < chance) this.sever(o, part, nx, nz, report, force);
        if (this.rng() < chance * 0.4) { report.parts.push(this.loose(o, Part.head, nx * force, nz * force, 3 + force * 0.35)); o.headless = o.cutHead = true; }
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
            if (o.type === 'boss') continue; // too big to run down; it's after you, not them
            if (closing <= (o.type === 'dog' ? c.dogs.killSpeed : c.killSpeed)) clawing++;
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
        const weights = ZOMBIE_TYPES.map((t) => {
            if (!this.renderers.has(t) || (t === 'crawler' && crawlers >= c.maxCrawlers)) return 0;
            return c.mixDay[t] + (c.mixNight[t] - c.mixDay[t]) * night;
        });
        const total = weights.reduce((a, b) => a + b, 0);
        if (total <= 0) return null;
        let r = this.rng() * total;
        for (let i = 0; i < weights.length; i++) { r -= weights[i]; if (r <= 0) return ZOMBIE_TYPES[i]; }
        return null;
    }

    private spawn(dt: number, ctx: ZombieContext, car: ZombieTarget = carOf(ctx)): void {
        if (!this.spawning) return;
        const c = this.cfg;
        // The horde grows the longer you survive — at night. By day it stays a few stragglers.
        const crowd = ctx.crowd ?? 1;
        const grown = Math.min(c.nightMax, c.nightCount + c.growthPerMinute * ctx.runTime / 60);
        const day = c.dayCount + (ctx.dayExtra ?? 0);
        const townDayBoost = 1 + Math.max(0, Math.min(1, ctx.town ?? 0)) * (1 - ctx.night) * 2;
        const target = Math.min(c.max, Math.round((day + (grown - day) * ctx.night) * crowd * townDayBoost));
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

    /**
     * Dogs and the boss come their own way, at night only and never while the car is in a tunnel: a pack of dogs
     * `dogs.firstDelay` s after dark and then now and then (at most `dogs.maxPacks` about); the boss once a night,
     * from the `boss.fromNight`th, `boss.delay` s after dark (one at a time, whoever's night it is).
     */
    private spawnSpecials(dt: number, ctx: ZombieContext, car: ZombieTarget, report: ZombieReport): void {
        const d = this.cfg.dogs, b = this.cfg.boss;
        if (ctx.night <= 0.5) { this.dogTimer = d.firstDelay; this.bossTimer = b.delay; return; }
        if (!this.spawning || this.carInTunnel(car, ctx)) return;
        this.dogTimer -= dt;
        if (this.dogTimer <= 0 && this.renderers.has('dog')) {
            const packs = new Set(this.pool.filter((z) => z.alive && z.type === 'dog' && z.state !== 'dying').map((z) => z.pack)).size;
            this.dogTimer = packs >= d.maxPacks ? d.rest : this.spawnPack(ctx, car, report) ? d.packInterval : 2;
        }
        const nights = ctx.nights ?? 0; // during the first night none are survived yet
        if (nights + 1 < b.fromNight || this.bossNight === nights || !this.renderers.has('boss')) return;
        if (this.pool.some((z) => z.alive && z.type === 'boss')) return;
        this.bossTimer -= dt;
        if (this.bossTimer > 0) return;
        const z = this.pool.find((p) => !p.alive), p = this.findSpot(ctx, car, b.spawnMin, b.spawnMax);
        if (!z || !p) { this.bossTimer = 1; return; }
        this.place(z, 'boss', p.x, p.y, p.z, 'wander'); // walking your way; it runs once it spots you
        z.yaw = z.wanderYaw = Math.atan2(car.x - p.x, car.z - p.z);
        this.bossNight = nights;
        report.arrivals.push({ type: 'boss', x: p.x, y: p.y, z: p.z });
        report.voices.push({ x: p.x, y: p.y + 2.3, z: p.z, kind: 'roar', type: 'boss' });
    }

    /** A pack of dogs, together, out of sight, already hunting. False if there wasn't room or a spot. */
    private spawnPack(ctx: ZombieContext, car: ZombieTarget, report: ZombieReport): boolean {
        const d = this.cfg.dogs;
        const p = this.findSpot(ctx, car);
        const n = d.packMin + Math.floor(this.rng() * (d.packMax - d.packMin + 1));
        if (!p || this.pool.filter((z) => !z.alive).length < n) return false;
        const pack = ++this.packs;
        for (let i = 0; i < n; i++) {
            const z = this.pool.find((q) => !q.alive)!;
            const a = (i / n) * Math.PI * 2, r = 1.2 + this.rng() * 1.5;
            const x = p.x + Math.sin(a) * r, zz = p.z + Math.cos(a) * r;
            this.place(z, 'dog', x, this.height(ctx.toWorldX(x), ctx.toWorldZ(zz)), zz, 'chase');
            z.pack = pack;
            z.yaw = Math.atan2(car.x - x, car.z - zz);
            z.biteTimer = i * 0.6 + this.rng() * 0.5; // they go in one after another
        }
        report.arrivals.push({ type: 'dog', x: p.x, y: p.y, z: p.z });
        report.voices.push({ x: p.x, y: p.y + 0.7, z: p.z, kind: 'howl', type: 'dog' });
        return true;
    }

    /** Is this car inside a tunnel (where the boss and the dogs don't come)? */
    private carInTunnel(car: ZombieTarget, ctx: ZombieContext): boolean {
        const hit = this.tunnelAt?.(ctx.toWorldX(car.x), ctx.toWorldZ(car.z));
        return !!hit && car.y < hit.floor + TunnelConfig.height;
    }

    /** A spot for a new zombie (RENDER space), out of sight behind the truck; null if none turned up. */
    private findSpot(ctx: ZombieContext, car: ZombieTarget = carOf(ctx), min?: number, max?: number): { x: number; y: number; z: number } | null {
        const c = this.cfg;
        // Spawn behind or to either side of the car, never in its forward hemisphere.
        const travelSpeed = Math.hypot(car.vx, car.vz);
        const heading = travelSpeed > 3 ? Math.atan2(car.vx, car.vz) : car.yaw;
        const spawnMin = min ?? 80 + (c.spawnMin - 80) * ctx.night;
        const spawnMax = max ?? 140 + (c.spawnMax - 140) * ctx.night;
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
        const [hpMin, hpMax] = type === 'crawler' ? [c.crawlerBullets, c.crawlerBullets] : type === 'dog' ? [1, 1] : type === 'boss' ? [c.boss.hp, c.boss.hp] : [c.bulletsMin, c.bulletsMax];
        Object.assign(z, blank(), {
            alive: true, type, state, x, y, z: zz, px: x, pz: zz, gen: z.gen + 1, yaw: this.rng() * Math.PI * 2,
            speedMul: 0.7 + this.rng() * 0.55, scale: 0.95 + this.rng() * 0.13,
            wanderYaw: this.rng() * Math.PI * 2, thinkTimer: 1 + this.rng() * 4,
            voiceTimer: 2 + this.rng() * 10,
            hp: hpMin + this.rng() * (hpMax - hpMin),
            // The boss shows itself with a roar that calls the horde; it saves its charge for a little later.
            cdCall: 0, cdSlam: 0, cdCharge: type === 'boss' ? 6 : 0,
        });
        z.maxHp = z.hp;
        if (type === 'boss') z.scale = 1; // one size: the hit boxes and the health bar are made for it
        // A little paler, greener or dirtier each, so a crowd isn't all one person.
        z.tint.setHSL(0.06 + this.rng() * 0.22, this.rng() * 0.22, 0.72 + this.rng() * 0.24);
        z.clip = z.fromClip = z.state === 'idle' ? 'idle' : 'walk';
        z.time = this.rng() * 5; // don't all step in sync
        this.giveCharacter(z, this.pool.indexOf(z));
    }

    /** Its gait and tempo, worked out from its slot and `gen`, so every player sees the same zombie walk the same way. */
    private giveCharacter(z: Zombie, slot: number): void {
        const h = Math.imul(slot * 7919 + z.gen * 104729 + 1, 0x9e3779b1) >>> 0;
        z.gait = h >>> 20;
        z.tempo = 0.82 + ((h & 0xffff) / 0xffff) * 0.4;
        z.reluctance = (Math.imul(h ^ (h >>> 15), 0x45d9f3b) >>> 16) / 0x10000;
    }

    /** Speeding up and slowing down as it goes (0.8…1.2), each in its own time: a lurch, not a march. */
    private lurch(z: Zombie): number {
        return 1 + 0.2 * Math.sin(this.clock * (0.7 + z.tempo) + z.gait);
    }

    /**
     * Is it running at you? Never by day (they're slow in the light); at night only some do, more
     * the more nights you last, and only from fairly close; once it runs it takes a longer lead to make it give up.
     */
    private runs(z: Zombie, dist: number, night: number, pace: number): boolean {
        const c = this.cfg.runners, t = this.types[z.type];
        if (!t.runSpeed || z.lost & LEGS || night <= 0.5 || (z.jam > 0 && dist < ZombieManager.CROWDING)) return false; // no running on the spot behind the others
        const share = Math.min(c.max, c.night + (pace - 1) * c.perPace);
        return z.reluctance < share && dist < c.distance * z.tempo * (z.clip === 'sprint' ? 1.5 : 1);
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
        z.fade = Math.min(1, z.fade + dt / FADE_TIME);
        const before = z.time;
        z.time += dt * this.playback(z);
        z.fromTime += dt;
        this.footfalls(z, before, dt, report);
        this.pump(z, dt);

        if (z.state === 'dying') { this.fly(z, dt, ctx); return; }
        if (z.state === 'down') {
            if (!this.lie(z, dt)) { z.state = 'chase'; z.chaseTime = 0; this.setClip(z, 'run'); }
            return;
        }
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
            // The boss gives up on you far off; it and the dogs leave at dawn (and wander off to be recycled).
            const special = z.type === 'boss' || z.type === 'dog';
            const leaves = special && (night < 0.3 || (z.type === 'boss' && dist > c.boss.giveUp));
            if ((bored || lost || leaves) && z.act !== 'charge') {
                z.state = 'wander'; z.calm = special ? 120 : relentless ? 0 : c.dayCalm; z.wanderYaw = z.yaw + Math.PI; z.act = '';
            }
        }

        let targetYaw = z.yaw;
        let targetSpeed = 0;
        if (z.state === 'chase' && (z.type === 'boss' || z.type === 'dog')) {
            [targetYaw, targetSpeed] = z.type === 'boss' ? this.bossChase(z, dt, ctx, car, dist, report) : this.dogChase(z, dt, ctx, car, dist);
        } else if (z.state === 'chase') {
            // Cut corners: aim where the truck will be in a moment — but only when it's passing
            // by or driving away. If it's coming straight at them, leading would aim past
            // themselves and they'd run off ahead of it.
            const closing = dist > 0 ? (car.vx * (z.x - car.x) + car.vz * (z.z - car.z)) / dist : 0;
            const lead = closing > 1 ? 0 : Math.min(1.2, dist / 12);
            const tx = car.x + car.vx * lead, tz = car.z + car.vz * lead;
            targetYaw = Math.atan2(tx - z.x, tz - z.z);
            if (this.runs(z, dist, night, ctx.pace ?? 1)) {
                // They differ less than the shamblers do, so the run always looks like one.
                targetSpeed = t.runSpeed * (0.6 + 0.4 * z.speedMul) * (ctx.pace ?? 1) * (0.7 + 0.3 * this.lurch(z));
                if (z.clip !== 'sprint') z.voiceTimer = 0; // you hear it coming
                this.setClip(z, 'sprint');
            } else {
                targetSpeed = (t.chaseSpeedDay + (t.chaseSpeedNight - t.chaseSpeedDay) * night) * z.speedMul * (ctx.pace ?? 1);
                targetSpeed = Math.min(targetSpeed, (this.renderers.get(z.type)?.pace('run', z.gait) ?? Infinity) * MAX_PLAYBACK) * this.lurch(z);
                this.setClip(z, 'run'); // the hunting shamble, arms out
            }
            if (z.lost & LEGS) targetSpeed = this.crawlSpeed(z, night) * (ctx.pace ?? 1);
        } else if (z.state === 'attack') {
            targetYaw = Math.atan2(car.x - z.x, car.z - z.z);
            this.setClip(z, 'attack');
        } else {
            z.thinkTimer -= dt;
            if (z.thinkTimer <= 0) {
                z.thinkTimer = 2 + this.rng() * 5;
                z.state = z.type !== 'crawler' && z.type !== 'boss' && this.rng() < 0.3 ? 'idle' : 'wander';
                z.wanderYaw = z.yaw + (this.rng() - 0.5) * 2.5;
            }
            // The boss doesn't stand about or drift: it walks your way, hunting, until it spots you.
            if (z.type === 'boss' && z.calm <= 0) { z.state = 'wander'; z.wanderYaw = Math.atan2(car.x - z.x, car.z - z.z) + Math.sin(z.time * 0.4 + z.gen) * 0.35; }
            if (z.state === 'wander') { targetYaw = z.wanderYaw; targetSpeed = z.lost & LEGS ? this.crawlSpeed(z, 0) * 0.7 : t.walkSpeed * z.speedMul * this.lurch(z); }
            this.setClip(z, z.state === 'wander' ? 'walk' : 'idle');
        }

        // Hardly moved last time, so something is in the way. Far from you it's a wall: go along it for
        // a while (each always tries the same side, so it gets round in the end).
        z.jam = Math.max(0, z.jam - dt);
        if (z.state === 'chase' && z.speed > 0.4 && Math.hypot(z.x - z.px, z.z - z.pz) < 0.35 * z.went) z.jam = z.clip === 'sprint' ? 1.5 : 4;
        if (z.state === 'chase' && z.jam > 0 && dist > ZombieManager.CROWDING) targetYaw += z.gait & 1 ? 1.4 : -1.4;

        // Steer around tree trunks in the way, then turn at a limited rate and walk.
        const nearby = this.collectNearby(z);
        const tower = this.towers.length && !this.baitFor(z) ? this.atTower(z, car, dist) : null;
        if (tower) {
            targetYaw = tower.yaw;
            if (z.state === 'idle') { z.state = 'wander'; this.setClip(z, 'walk'); } // no standing about on the stairs
            if (z.state === 'wander') targetSpeed = Math.max(targetSpeed, t.walkSpeed);
            targetSpeed = Math.min(targetSpeed, tower.max);
            if (tower.max === 0) this.setClip(z, t.grabs ? 'attack' : 'idle'); // reaching up, or pounding on the door
            else if (tower.max < Infinity && z.clip === 'sprint') this.setClip(z, 'run');
        }
        if (!z.up && !z.act) for (const o of this.towers) {
            if ((o.x - z.x) ** 2 + (o.z - z.z) ** 2 > 144) continue;
            // Chasing past a tower: round its stairs, and its legs.
            if (!tower && z.state === 'chase' && roundStairs(toLocal(o, z.x, z.z, _me), toLocal(o, car.x, car.z, _you), t.radius + 0.05, _way)) {
                const to = toRender(o, _way.x, _way.z, _to);
                targetYaw = Math.atan2(to.x - z.x, to.z - z.z);
            }
            towerLegs(o, nearby);
        }
        if (!z.up) targetYaw = this.avoidTrees(z, targetYaw, nearby);
        const turn = wrap(targetYaw - z.yaw);
        z.yaw += Math.sign(turn) * Math.min(Math.abs(turn), turnRate(z) * dt);
        z.speed += (targetSpeed - z.speed) * Math.min(1, 4 * dt);
        const ox = z.x, oz = z.z;
        z.x += Math.sin(z.yaw) * z.speed * dt;
        z.z += Math.cos(z.yaw) * z.speed * dt;
        z.px = ox; z.pz = oz; z.went = z.speed * dt;
        if (z.up) {
            // On the stairs or in the cabin: that's its floor, and its walls.
            const on = z.up, l = toLocal(on, z.x, z.z, _me);
            z.inside = holdOn(l, z.inside, this.towerOf(car) === on ? !!car.doorOpen : on.open);
            const at = toRender(on, l.x, l.z, _to), ground = this.height(ctx.toWorldX(at.x), ctx.toWorldZ(at.z), on.y);
            z.x = at.x; z.z = at.z;
            z.y = z.inside ? on.y + climbHeight(0) : Math.max(ground, on.y + climbHeight(l.z));
            if (l.z > STAIR_FOOT + 0.6) z.up = null; // down again
            return;
        }
        // Stop at the water's edge (they don't swim).
        if (this.water(ctx.toWorldX(z.x), ctx.toWorldZ(z.z))) {
            z.x = ox; z.z = oz; z.speed *= 0.5;
            // Shoved in (by a shot, a car, the crowd): straight back out, whichever way is nearest.
            if (this.water(ctx.toWorldX(ox), ctx.toWorldZ(oz))) this.climbOut(z, ctx, dt);
        }
        this.keepOut(z, this.obstacles);
        for (const o of this.towers) { _ramp[0] = o.ramp; this.keepOut(z, _ramp); }
        this.keepOut(z, nearby);
        this.keepInTunnel(z, ctx);
        z.y = this.height(ctx.toWorldX(z.x), ctx.toWorldZ(z.z), z.y);
        // Dragging a stump along: a trail of blood behind it.
        if (z.lost & LEGS && (z.trail += z.speed * dt) > 0.9 && z.trail < 25) {
            if (Math.floor(z.trail / 0.9) > Math.floor((z.trail - z.speed * dt) / 0.9)) this.smears.push({ x: z.x, z: z.z, yaw: z.yaw });
        }
    }

    /** How fast one without its legs drags itself along (m/s): slower still with an arm gone too. */
    private crawlSpeed(z: Zombie, night: number): number {
        const c = this.cfg.limbs;
        return (c.crawlDay + (c.crawlNight - c.crawlDay) * night) * z.speedMul * [0.35, 0.65, 1][armsOf(z)];
    }

    /** In a lake or a river: towards the nearest dry ground, quickly. */
    private climbOut(z: Zombie, ctx: ZombieContext, dt: number): void {
        for (let r = 1; r <= 24; r *= 1.6) for (let i = 0; i < 12; i++) {
            const a = i * Math.PI / 6, dx = Math.sin(a), dz = Math.cos(a);
            if (this.water(ctx.toWorldX(z.x + dx * r), ctx.toWorldZ(z.z + dz * r))) continue;
            const step = Math.min(r, 4 * dt);
            z.x += dx * step; z.z += dz * step;
            return;
        }
    }

    /**
     * After someone up a watchtower: a few climb the stairs (and stand at the door if it's shut), the
     * rest crowd round below, dogs circling. One on the stairs with nobody up there comes down.
     * Returns where to head and how fast at most (0: it's there), or null: nothing to do with a tower.
     */
    private atTower(z: Zombie, car: ZombieTarget, dist: number): { yaw: number; max: number } | null {
        if (z.up && !this.towers.includes(z.up)) z.up = null; // gone, with its colony
        const hunting = z.state === 'chase' && dist < 40;
        const target = hunting && car.foot ? this.towerOf(car) : null;
        const t = z.up ?? target;
        if (z.climb !== target) z.climb = null;
        if (!t || z.state === 'attack' || z.act) return null;
        const me = toLocal(t, z.x, z.z, _me), off = me.x - STAIR_X;
        const go = (lx: number, lz: number, max: number) => {
            _way.x = lx; _way.z = lz;
            if (!z.up) roundStairs(me, { x: lx, z: lz }, this.types[z.type].radius + 0.05, _way);
            const to = toRender(t, _way.x, _way.z, _to);
            return { yaw: Math.atan2(to.x - z.x, to.z - z.z), max };
        };
        if (z.up) {
            const you = toLocal(t, car.x, car.z, _you), up = target === t;
            if (z.inside && !(up && inRoom(you))) return go(STAIR_X, Math.abs(off) > 0.2 ? 0.3 : STAIR_FOOT + 1, CLIMB_SPEED); // out of the door
            if (!up) return go(STAIR_X, STAIR_FOOT + 1, CLIMB_SPEED);
            if (z.inside) return go(you.x, you.z, CLIMB_SPEED);
            const room = inRoom(you);
            if (!room && you.z > me.z) return go(STAIR_X, you.z + 0.3, CLIMB_SPEED);
            // Up: behind whoever is ahead on the stairs, as far as the door.
            const ahead = this.pool.some((o) => {
                if (o === z || !o.alive || o.up !== t || o.state === 'dying' || o.inside) return false;
                const gap = me.z - toLocal(t, o.x, o.z, _other).z;
                return gap > 0 && gap < 0.75;
            });
            const shut = room && !car.doorOpen && me.z < DOORSTEP + 0.1;
            return go(STAIR_X, 0, ahead || shut ? 0 : CLIMB_SPEED);
        }
        if (z.type === 'dog') {
            const a = this.clock * (z.gait & 1 ? 0.8 : -0.8) + z.tempo * 20;
            return go(Math.sin(a) * 5.2, Math.cos(a) * 5.2, Infinity);
        }
        const i = this.pool.indexOf(z);
        if (!z.climb && dist < 16 && !(z.lost & LEGS) && (z.type === 'man' || z.type === 'woman')
            && this.pool.reduce((n, o) => n + (o.alive && o.state !== 'dying' && (o.climb === t || o.up === t) ? 1 : 0), 0) < CLIMBERS) z.climb = t;
        if (z.climb) {
            const near = Math.hypot(off, me.z - STAIR_FOOT) < 3 ? CLIMB_SPEED : Infinity;
            // Round to the foot of the stairs, then straight up them.
            if (me.z > STAIR_FOOT && me.z < STAIR_FOOT + 0.75 && Math.abs(off) <= 0.3) { z.up = t; z.inside = false; return go(STAIR_X, STAIR_FOOT - 1, near); }
            return go(STAIR_X, STAIR_FOOT + 0.6, near);
        }
        // Its own place in the crowd, clear of the stairs.
        const a = i * 2.399963, r = 2.6 + (i % 3) * 0.8;
        let lx = Math.sin(a) * r;
        const lz = Math.cos(a) * r;
        if (lz > 0.4 && Math.abs(lx - STAIR_X) < 1.7) lx = STAIR_X + (lx < STAIR_X ? -1.7 : 1.7);
        if (Math.hypot(lx - me.x, lz - me.z) < 0.6) return go(0, 0, 0);
        return go(lx, lz, Infinity);
    }

    /** The watchtower someone on foot is up on (the cabin, or the stairs above head height). */
    private towerOf(car: ZombieTarget): ClimbTower | null {
        const feet = car.y - OnFootConfig.height / 2;
        for (const t of this.towers) if (feet - t.y > 1 && isUp(toLocal(t, car.x, car.z, _you), feet - t.y)) return t;
        return null;
    }

    /** The ground under a body: the terrain, or the stairs or cabin floor it lies on. */
    private under(z: Zombie, terrain: number): number {
        const sunk = Math.max(0, z.deadTime - this.cfg.bodies.seconds) * 0.6;
        for (const t of this.towers) {
            const l = toLocal(t, z.x, z.z, _me);
            if (isUp(l, z.y - t.y, 0.7 + sunk)) return Math.max(terrain, t.y + climbHeight(l.z));
        }
        return terrain;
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
            if (px < pz) {
                lx = Math.sign(lx || 1) * (o.hx + r);
                if (o.fence) lz += Math.sign(lz || 1) * z.went * 0.8; // along it to the nearer gap
            } else lz = Math.sign(lz || 1) * (o.hz + r);
            z.x = o.x + lx * o.cos + lz * o.sin;
            z.z = o.z - lx * o.sin + lz * o.cos;
        }
    }

    /**
     * A zombie locks on to the truck. At night it brings the others near it: one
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

    /** One of them up on a watchtower and the other out of reach of it: below, or behind its shut door. */
    private apart(z: Zombie, car: ZombieTarget): boolean {
        if (!z.up) return false;
        const low = car.foot ? car.y - OnFootConfig.height / 2 : car.y;
        if (Math.abs(low - z.y) > 1.8) return true;
        // On the stairs with you on the ground beside them: it has to come down first.
        if (car.foot && z.y - z.up.y > 0.5 && !isUp(toLocal(z.up, car.x, car.z, _you), low - z.up.y, 0.35)) return true;
        return !!car.foot && !car.doorOpen && z.inside !== inRoom(toLocal(z.up, car.x, car.z, _you));
    }

    /**
     * Truck vs zombie, in the truck's frame (x = left/right, z = forward). Fast hit → dead
     * zombie thrown ahead of the truck (a crawler goes off under it). Slow contact → pushed
     * out; men and women start clawing, a crawler lights its fuse.
     */
    /** `bystander`: not (or not yet) the car this zombie is after, just close by; it can be run down, but doesn't call off an attack. */
    private hitTest(z: Zombie, dt: number, ctx: ZombieContext, ci: number, report: ZombieReport, bystander = false): void {
        const c = this.cfg, t = this.types[z.type];
        const car = this.cars[ci];
        // Where this car's damage goes, and who gets the kill: the report itself is the local truck's.
        const sink: CarHits = ci === 0 ? report : report.others[ci - 1];
        const by = ci === 0 ? undefined : ci - 1;
        const cosY = Math.cos(car.yaw), sinY = Math.sin(car.yaw);
        const dx = z.x - car.x, dz = z.z - car.z;
        // Out of reach, or with rock between them (one in a tunnel, the other on the mountain).
        // Or up where none can climb (a watchtower's cabin, a rooftop): on foot, well above their heads.
        if (dx * dx + dz * dz > 36 || Math.abs(z.y - car.y) > 8 || (car.foot && car.y - z.y > FOOT_ABOVE_REACH)) { if (z.state === 'attack' && !bystander) z.state = 'chase'; return; }
        // On a watchtower: a floor between them, or its shut door.
        if (this.apart(z, car)) { if (z.state === 'attack' && !bystander) z.state = 'chase'; return; }
        const lz = dx * sinY + dz * cosY;   // along the truck
        const lx = dx * cosY - dz * sinY;   // across it
        const r = t.radius;
        // The truck's hit box comes from the active vehicle (chassis space: x across, z along).
        const box = car.foot ? FOOT_BOX : VehicleConfig.layout.hitBox;
        // Distance from the zombie to the box (0 = touching or inside).
        const ox = Math.max(0, Math.abs(lx) - box.halfWidth);
        const oz = Math.max(0, lz - box.front, box.back - lz);
        const gap = Math.hypot(ox, oz) - r;

        if (z.type === 'boss') { if (!bystander || !car.safe) this.bossContact(z, ctx, car, box, lx, lz, gap, sink, report, by); return; }
        if (t.explodes) {
            if (z.state === 'fuse') return;
            if (bystander && car.safe) return;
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
            if (closing > (z.type === 'dog' ? c.dogs.killSpeed : c.killSpeed)) {
                // A friend's car that sees to its own run-overs: their claim comes (runOver). Ours here
                // would be from where their car was a moment ago, and late on their screen.
                if (car.predicts) return;
                // Thrown up into the air ahead of the truck, a bit sideways.
                const side = (this.rng() - 0.5) * 4, fwd = c.throwForward;
                this.kill(z, ctx, car.vx * fwd + Math.cos(car.yaw) * side, car.vz * fwd - Math.sin(car.yaw) * side,
                    c.throwUp + closing * c.throwUpPerSpeed, report, by);
                if (closing > c.limbs.tearSpeed) this.rip(z, car.vx / closing, car.vz / closing, 0.18, closing * 0.35, report);
                sink.damage += c.killDamage * VehicleConfig.durability.ramDamageTaken;
                sink.slowdown += c.killSlowdown;
                return;
            }
            pushOutOfBox(z, box, lx, lz, r, cosY, sinY);
            if (z.state !== 'attack') sink.contacts.push({ x: z.x, z: z.z, grab: false, phase: 0 });
        }
        if (bystander) return; // it's clawing at the car it's after, not this one
        if (z.type === 'dog') { this.dogBite(z, ci, car, gap, carSpeed, sink, report); return; }
        // Close to a slow truck: attack it. Without arms it can only bite: right up close, and not a car.
        const arms = armsOf(z), range = arms ? c.attackRange : c.attackRange * c.limbs.biteRange;
        if (t.grabs && z.state === 'chase' && (arms || car.foot) && gap < range && carSpeed < c.attackMaxCarSpeed && this.grabbers < c.maxGrabbers) {
            z.state = 'attack';
            this.grabbers++;
        }
        if (z.state === 'attack') {
            if (gap > range + 0.6 || (!arms && !car.foot) || carSpeed > c.shakeOffSpeed) z.state = 'chase';
            else {
                sink.damage += c.attackDamagePerSecond * t.clawMultiplier * [c.limbs.bite, c.limbs.oneArm, 1][arms] * dt;
                sink.attackers++;
                if (arms) sink.contacts.push({ x: z.x, z: z.z, grab: true, phase: z.speedMul * 7 });
            }
        }
    }

    // --- the boss and the dogs ---------------------------------------------------------------

    /**
     * The boss after a car: it plods at it and uses a power when one is ready. Every power starts with a
     * wind-up you can see and hear, and leaves it open for a moment after. Returns the heading and speed it wants.
     */
    private bossChase(z: Zombie, dt: number, ctx: ZombieContext, car: ZombieTarget, dist: number, report: ZombieReport): [number, number] {
        const b = this.cfg.boss;
        const angry = z.hp < z.maxHp * b.enrage, cool = angry ? b.enragedCooldown : 1;
        z.cdCharge -= dt; z.cdSlam -= dt; z.cdCall -= dt;
        z.actTime += dt;
        const toYaw = Math.atan2(car.x - z.x, car.z - z.z);
        const start = (act: Act, clip: ClipName, sound?: ZombieVoice): void => {
            z.act = act; z.actTime = 0; z.struck = false;
            this.setClip(z, clip, true);
            if (sound) report.voices.push({ x: z.x, y: z.y + 2.3, z: z.z, kind: sound, type: 'boss' });
        };
        switch (z.act) {
            case 'windup':
                if (z.actTime < b.chargeWindup) return [toYaw, 0]; // roaring, turning to face you
                z.act = 'charge'; z.actTime = 0; z.actYaw = toYaw; z.ax = z.x; z.az = z.z;
                this.setClip(z, 'sprint');
                return [toYaw, b.chargeSpeed];
            case 'charge': {
                const reach = this.types.boss.radius + (car.foot ? 0.6 : 1.8);
                if (dist < reach && Math.abs(z.y - car.y) < 3 && !car.safe) {
                    this.bossBlow(car, z, b.chargeDamage, b.chargeCarDamage, b.chargeShove, report);
                    start('recover', 'idle');
                    z.cdCharge = b.chargeCooldown * cool;
                    z.speed *= 0.3;
                    return [z.yaw, 0];
                }
                // Gone past you, run its course, or into something: it stands there, dazed and open.
                const ahead = (car.x - z.x) * Math.sin(z.actYaw) + (car.z - z.z) * Math.cos(z.actYaw);
                if (Math.hypot(z.x - z.ax, z.z - z.az) > b.chargeRange || ahead < -3 || z.jam > 0 || z.actTime > (2 * b.chargeRange) / b.chargeSpeed) {
                    start('daze', 'idle');
                    z.cdCharge = b.chargeCooldown * cool;
                    z.speed *= 0.3;
                    return [z.yaw, 0];
                }
                return [z.actYaw, b.chargeSpeed]; // a straight line: step aside
            }
            case 'daze':
            case 'recover':
                if (z.actTime >= (z.act === 'daze' ? b.daze : b.chargeRecover)) z.act = '';
                return [z.yaw, 0];
            case 'slam':
                if (!z.struck && z.actTime >= b.slamWindup) { z.struck = true; this.bossSlam(z, ctx, report); }
                if (z.actTime >= b.slamWindup + b.slamRecover) z.act = '';
                return [z.struck ? z.yaw : toYaw, 0];
            case 'call':
                if (!z.struck && z.actTime >= 0.6) { z.struck = true; this.bossCall(z); }
                if (z.actTime >= b.callTime) z.act = '';
                return [toYaw, 0];
        }
        const level = Math.abs(z.y - car.y) < 3;
        if (dist < b.slamRange && z.cdSlam <= 0 && level && !car.safe) {
            start('slam', 'attack', 'snarl');
            z.cdSlam = b.slamCooldown * cool;
            return [toYaw, 0];
        }
        if (z.cdCall <= 0 && dist < b.callRadius) {
            start('call', 'roar', 'roar');
            z.cdCall = b.callCooldown * cool;
            return [toYaw, 0];
        }
        if (z.cdCharge <= 0 && dist > b.chargeMin && dist < b.chargeRange * 0.85 && level && !car.safe) {
            start('windup', 'roar', 'roar');
            return [toYaw, 0];
        }
        // Once it has seen you it runs at you, and keeps running: heavy, not fast; you can outrun it on foot.
        this.setClip(z, 'sprint');
        return [toYaw, b.runSpeed * (angry ? b.enragedSpeed : 1) * Math.sqrt(ctx.pace ?? 1)];
    }

    /** A boss's charge or slam lands on `car`: the local player's goes in the report, a friend's is car damage. */
    private bossBlow(car: ZombieTarget, z: Zombie, damage: number, carDamage: number, shove: number, report: ZombieReport): void {
        const d = Math.hypot(car.x - z.x, car.z - z.z) || 1, nx = (car.x - z.x) / d, nz = (car.z - z.z) / d;
        const k = this.cars.indexOf(car);
        if (k === 0) report.blows.push({ nx, nz, damage, carDamage, shove });
        else if (k > 0 && car.foot) report.others[k - 1].foot = (report.others[k - 1].foot ?? 0) + damage;
        else if (k > 0) report.others[k - 1].damage += carDamage;
    }

    /** The slam lands: whoever is within `slamRadius` is hit, and the zombies there are thrown (and die). */
    private bossSlam(z: Zombie, ctx: ZombieContext, report: ZombieReport): void {
        const b = this.cfg.boss;
        report.quakes.push({ x: z.x, y: z.y, z: z.z });
        for (const car of this.cars) {
            if (!car.safe && Math.hypot(car.x - z.x, car.z - z.z) < b.slamRadius + (car.foot ? 0 : 1) && Math.abs(car.y - z.y) < 3) {
                this.bossBlow(car, z, b.slamDamage, b.slamCarDamage, b.slamShove, report);
            }
        }
        for (const o of this.pool) {
            if (!o.alive || o === z || o.state === 'dying' || o.type === 'crawler') continue;
            const dx = o.x - z.x, dz = o.z - z.z, d = Math.hypot(dx, dz) || 1;
            if (d > b.slamRadius || Math.abs(o.y - z.y) > 3) continue;
            const k = 5 + (1 - d / b.slamRadius) * 5;
            this.kill(o, ctx, (dx / d) * k, (dz / d) * k, 4, report, undefined, true);
        }
    }

    /** Its roar brings every zombie within `callRadius` after you (none new come). */
    private bossCall(z: Zombie): void {
        const r2 = this.cfg.boss.callRadius ** 2;
        for (const o of this.pool) {
            if (!o.alive || o === z || o.type === 'boss' || (o.state !== 'wander' && o.state !== 'idle')) continue;
            if ((o.x - z.x) ** 2 + (o.z - z.z) ** 2 < r2) { o.state = 'chase'; o.chaseTime = 0; o.calm = 0; }
        }
    }

    /**
     * A car touching the boss. Too heavy to run over: rammed fast it's hurt, but the truck comes off worse
     * and nearly stops (and a charge or wind-up is broken off). It's never pushed aside: it's in the way.
     */
    private bossContact(z: Zombie, ctx: ZombieContext, car: ZombieTarget, box: { halfWidth: number; front: number; back: number },
        lx: number, lz: number, gap: number, sink: CarHits, report: ZombieReport, by?: number): void {
        if (gap > 0) return;
        const c = this.cfg, b = c.boss;
        const dx = z.x - car.x, dz = z.z - car.z, d = Math.hypot(dx, dz) || 1;
        const closing = car.foot ? 0 : (car.vx * dx + car.vz * dz) / d;
        if (closing > c.killSpeed && z.stagger <= 0) {
            z.hp -= closing * b.ramHp;
            z.stagger = 0.8;
            if (z.act === 'charge' || z.act === 'windup') { z.act = 'daze'; z.actTime = 0; z.cdCharge = b.chargeCooldown; }
            sink.damage += b.ramDamage * Math.min(2, closing / 15) * VehicleConfig.durability.ramDamageTaken;
            sink.slowdown += b.ramSlowdown;
            report.hits.push({ x: z.x, y: z.y + 1.2, z: z.z, vx: car.vx * 0.3, vz: car.vz * 0.3 });
            report.voices.push({ x: z.x, y: z.y + 2.3, z: z.z, kind: 'snarl', type: 'boss' });
            if (z.hp <= 0) { this.kill(z, ctx, car.vx * 0.3, car.vz * 0.3, 2, report, by); return; }
        }
        pushOutOfBox(z, box, lx, lz, this.types.boss.radius, Math.cos(car.yaw), Math.sin(car.yaw));
        for (let i = 0; i < 4; i++) sink.contacts.push({ x: z.x, z: z.z, grab: false, phase: 0 }); // blocks like a crowd
    }

    /**
     * A dog after a car: trots up from afar, then gallops round it at about `dogs.circle` m until it's its
     * turn, darts in for a bite (see `dogBite`) and backs off to circle again. Returns heading and speed.
     */
    private dogChase(z: Zombie, dt: number, ctx: ZombieContext, car: ZombieTarget, dist: number): [number, number] {
        const d = this.cfg.dogs, t = this.types.dog, pace = ctx.pace ?? 1;
        z.actTime += dt;
        z.biteTimer -= dt;
        const side = z.gait & 1 ? 1 : -1;
        const bait = this.baitFor(z);
        if (bait) {
            // Each at its own side of the bone, nose to it.
            const a = z.gen * 2.4, r = 0.75, x = bait.x + Math.sin(a) * r, zz = bait.z + Math.cos(a) * r, far = Math.hypot(x - z.x, zz - z.z);
            z.act = '';
            z.biteTimer = Math.max(z.biteTimer, 0.8); // (a moment to turn round again when it's gone)
            if (far < 0.5 || (far < 1.1 && z.clip === 'attack')) { this.setClip(z, 'attack'); return [Math.atan2(bait.x - z.x, bait.z - z.z), 0]; }
            this.setClip(z, 'sprint');
            return [Math.atan2(x - z.x, zz - z.z), t.runSpeed * pace * Math.min(1, 0.25 + far / 4)];
        }
        const away = Math.atan2(z.x - car.x, z.z - car.z), toYaw = away + Math.PI;
        const gallop = t.runSpeed * (0.85 + 0.15 * z.speedMul) * pace;
        if (z.act === 'retreat') {
            if (z.actTime < 0.35) return [toYaw, 0]; // the bite itself
            if (z.actTime > 0.35 + d.retreat) z.act = '';
            this.setClip(z, 'sprint');
            return [away + side * 0.6, gallop * 0.8];
        }
        if (dist > 45) {
            // Far off: a trot, the pack fanning out.
            this.setClip(z, 'run');
            return [toYaw + side * 0.25 * z.tempo, Math.min(t.chaseSpeedNight * z.speedMul * pace, (this.renderers.get('dog')?.pace('run', z.gait) ?? 3) * MAX_PLAYBACK)];
        }
        this.setClip(z, 'sprint');
        if (z.biteTimer > 0) {
            const a = away + side * 0.9, r = d.circle * (0.8 + 0.4 * z.tempo);
            return [Math.atan2(car.x + Math.sin(a) * r - z.x, car.z + Math.cos(a) * r - z.z), gallop * 0.75];
        }
        const lead = Math.min(0.6, dist / 15);
        return [Math.atan2(car.x + car.vx * lead - z.x, car.z + car.vz * lead - z.z), gallop];
    }

    /** The bone this dog goes for, as soon as it is thrown: the nearest one it can smell. */
    private baitFor(z: Zombie): Bait | null {
        let best: Bait | null = null, near = GameplayConfig.bones.smell;
        if (z.type === 'dog') for (const b of this.baits) {
            const d = Math.hypot(b.x - z.x, b.z - z.z);
            if (d < near) { near = d; best = b; }
        }
        return best;
    }

    /** Is a dog at this bone? */
    chewing(b: Bait): boolean { return this.pool.some((z) => z.alive && z.type === 'dog' && z.state !== 'dying' && Math.hypot(z.x - b.x, z.z - b.z) < 1.8); }

    /** A dog close enough bites (once, then backs off): `dogs.bite` of your health on foot, a scratch on a slow truck. Never grabs. */
    private dogBite(z: Zombie, ci: number, car: ZombieTarget, gap: number, carSpeed: number, sink: CarHits, report: ZombieReport): void {
        const d = this.cfg.dogs, c = this.cfg;
        if (z.state !== 'chase' || z.act === 'retreat' || z.biteTimer > 0 || this.baitFor(z) || gap > d.biteRange || car.safe) return;
        if (!car.foot && carSpeed > c.attackMaxCarSpeed) return;
        z.act = 'retreat'; z.actTime = 0; z.speed = 0;
        z.biteTimer = d.biteEvery * (0.8 + 0.4 * this.rng());
        this.setClip(z, 'attack', true);
        report.voices.push({ x: z.x, y: z.y + 0.6, z: z.z, kind: 'attack', type: 'dog' });
        if (!car.foot) sink.damage += c.attackDamagePerSecond * this.types.dog.clawMultiplier;
        else if (ci === 0) report.bites += d.bite;
        else sink.foot = (sink.foot ?? 0) + d.bite;
    }

    /** A man or woman dies: thrown with velocity (vx, vy, vz), falls, lies there, sinks away. */
    private kill(z: Zombie, ctx: ZombieContext, vx: number, vz: number, vy: number, report: ZombieReport, by?: number, byBoss = false): void {
        // On the ground already: it dies there, as it lies.
        z.lay = !!(z.lost & LEGS && z.clip === 'crawl') || (z.state === 'down' && z.downTime > 0.5);
        z.state = 'dying';
        z.deadTime = 0;
        // Hit square in the back → falls on its face; from anywhere else → it's thrown onto its back (see fly).
        const forward = Math.sin(z.yaw) * vx + Math.cos(z.yaw) * vz > 0.6 * Math.hypot(vx, vz);
        if (!z.lay) this.setClip(z, forward ? 'fallForward' : 'fallBack', true);
        z.vx = vx; z.vz = vz; z.vy = vy;
        report.kills.push({ x: ctx.toWorldX(z.x), y: z.y, z: ctx.toWorldZ(z.z), type: z.type, car: by, ...(byBoss ? { byBoss } : {}) });
        z.act = '';
        report.hits.push({ x: z.x, y: z.y - (z.type === 'dog' ? 0.6 : 0) /* a dog's chest is that much lower */, z: z.z, vx: vx * 1.5, vz: vz * 1.5 });
    }

    /** Its last scream: shot or blown up (not under a car: the thud says enough). */
    private scream(z: Zombie, report: ZombieReport): void {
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
        const lies = this.cfg.bodies.seconds;
        z.deadTime += dt;
        // Come to rest: nothing more to work out until it sinks.
        if (z.deadTime > 5 && z.deadTime < lies && !z.vx && !z.vy && !z.vz) return;
        // The hit spins it round to face where it came from, so it goes over backwards, away from you.
        if (z.clip === 'fallBack' && !z.lay && BODY_SPINS[z.type] && z.deadTime < 0.35 && Math.hypot(z.vx, z.vz) > 0.8) z.yaw += wrap(Math.atan2(-z.vx, -z.vz) - z.yaw) * Math.min(1, dt * 14);
        // Without a head the pool forms at the neck, once the body has dropped.
        if (z.headless && z.deadTime >= NECK_DOWN && z.deadTime - dt < NECK_DOWN) z.justLanded = true;
        if (z.headless && z.deadTime < SPURT_TIME) {
            const at = this.headOf(z, _head, true);
            this.spurts.push({ x: at.x, y: at.y, z: at.z, force: 1 - z.deadTime / SPURT_TIME });
        }
        this.keepInTunnel(z, ctx);
        const wx = ctx.toWorldX(z.x), wz = ctx.toWorldZ(z.z);
        const ground = this.under(z, this.height(wx, wz, z.y));
        if (z.y > ground + 0.01 || z.vy > 0) {
            z.vy -= BODY_GRAVITY * dt;
            z.x += z.vx * dt; z.y += z.vy * dt; z.z += z.vz * dt;
            if (z.y <= ground) {
                z.y = ground;
                const keep = this.cfg.landingKeep;
                if (!z.landed && z.vy < -6) z.vy *= -0.2; // first hard landing: one small bounce
                else z.vy = 0;
                z.vx *= keep; z.vz *= keep;
                if (!z.landed) { z.landed = true; z.justLanded = !z.headless; }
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
            z.y = ground - Math.max(0, z.deadTime - lies) * 0.6; // in the end, sink into the ground
        }
        if (z.deadTime > lies + SINK_TIME) z.alive = false;
    }

    /** Too many bodies, or no room for new zombies: the one that has lain there longest sinks away now. */
    private clearBodies(): void {
        const { seconds, most, room } = this.cfg.bodies;
        let bodies = 0, sinking = 0, free = 0, oldest: Zombie | null = null;
        for (const z of this.pool) {
            if (!z.alive) { free++; continue; }
            if (z.state !== 'dying') continue;
            if (z.deadTime > seconds) { sinking++; continue; }
            bodies++;
            if (z.deadTime > 5 && z.deadTime > (oldest?.deadTime ?? 0)) oldest = z;
        }
        if (oldest && (bodies > most || free + sinking < room)) oldest.deadTime = seconds;
    }

    /** Now and then a zombie makes a noise: snarls while chasing, groans otherwise. Only nearby ones. */
    private voice(z: Zombie, dt: number, dist: number, report: ZombieReport): void {
        if (z.state === 'dying' || z.state === 'fuse' || z.state === 'down') return;
        z.voiceTimer -= dt;
        if (z.voiceTimer > 0) return;
        const chasing = z.state === 'chase' || z.state === 'attack';
        z.voiceTimer = chasing ? 2.5 + this.rng() * 4 : 6 + this.rng() * 10;
        if (z.type === 'boss' && (z.act === 'windup' || z.act === 'call')) return; // already roaring
        if (dist < (z.type === 'boss' ? 110 : 70)) report.voices.push({ x: z.x, y: z.y + VOICE_HEIGHT[z.type], z: z.z, kind: chasing ? 'snarl' : 'groan', type: z.type });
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
                if (d2 >= min * min || d2 < 1e-6 || Math.abs(a.y - b.y) > 1.5) continue; // (or one is up on a tower)
                const d = Math.sqrt(d2), push = min - d;
                // Half each, but nobody moves the boss.
                const ka = a.type === 'boss' ? 0 : b.type === 'boss' ? 1 : 0.5;
                a.x -= (dx / d) * push * ka; a.z -= (dz / d) * push * ka;
                b.x += (dx / d) * push * (1 - ka); b.z += (dz / d) * push * (1 - ka);
            }
        }
        // Nobody is shoved through a shut door or off the stairs.
        for (const z of this.pool) {
            if (!z.alive || !z.up || z.state === 'dying') continue;
            const l = toLocal(z.up, z.x, z.z, _me);
            if (l.z > STAIR_FOOT) continue;
            holdOn(l, z.inside, z.up.open);
            const at = toRender(z.up, l.x, l.z, _to);
            z.x = at.x; z.z = at.z;
        }
    }

    private setClip(z: Zombie, clip: ClipName, restart = false): void {
        if (z.lost & LEGS && z.state !== 'down' && z.state !== 'dying') clip = 'crawl';
        if (z.clip === clip && !restart) return;
        z.fromClip = z.clip;
        z.fromTime = z.time;
        z.clip = clip;
        const r = this.renderers.get(z.type);
        z.time = restart || !this.isLoop(clip) || !r ? 0 : this.rng() * r.duration(clip, z.gait);
        z.fade = 0;
    }

    /** The boss's feet: when its walk or run passes a footfall (see ZombieClip.steps), the ground shakes. */
    private footfalls(z: Zombie, before: number, dt: number, report: ZombieReport): void {
        if (z.type !== 'boss') return;
        z.stompTime += dt;
        if (z.state === 'dying' || (z.clip !== 'walk' && z.clip !== 'run' && z.clip !== 'sprint')) return;
        const r = this.renderers.get('boss'), steps = r?.steps(z.clip, z.gait);
        if (!r || !steps || z.time <= before) return;
        const d = r.duration(z.clip, z.gait), a = before / d, b = z.time / d;
        if (!steps.some((s) => Math.floor(b - s) > Math.floor(a - s))) return;
        z.stompTime = 0;
        z.stompSide = -z.stompSide;
        report.stomps.push({ x: z.x, y: z.y, z: z.z, power: z.clip === 'sprint' ? 1 : Math.min(0.8, 0.45 + z.speed * 0.1) });
    }

    /** How fast to play the current clip: walks keep step with the ground, so feet don't slide. */
    private playback(z: Zombie): number {
        if (z.clip === 'crawl') {
            if (z.state === 'dying') return 0;
            if (z.state === 'attack') return 1.6;
        } else if (z.clip !== 'walk' && z.clip !== 'run' && z.clip !== 'sprint') return z.tempo;
        const pace = this.renderers.get(z.type)?.pace(z.clip, z.gait) ?? this.types[z.type].walkSpeed;
        return Math.min(MAX_PLAYBACK * 1.2, Math.max(0.35, z.speed / pace));
    }

    private isLoop(clip: ClipName): boolean {
        return clip !== 'fallBack' && clip !== 'fallForward' && clip !== 'roar';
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
            if (z.type === 'boss' && z.stompTime < 0.6 && z.state !== 'dying') {
                // Each step lands with its weight: the body rocks onto that foot and nods, from the feet up.
                const k = Math.exp(-z.stompTime * 7) * Math.sin(Math.min(Math.PI, z.stompTime * 11)), heavy = z.clip === 'sprint' ? 1.6 : 1;
                _quat.multiply(_rock.setFromEuler(_rockE.set(0.022 * k * heavy, 0, z.stompSide * 0.03 * k * heavy)));
            }
            _scale.setScalar(z.scale);
            _mat.compose(_pos, _quat, _scale);
            r.set(n, _mat, z.tint, z.clip, z.time, z.gait, z.fromClip, z.fromTime, z.fade, goneMask(z.headless, z.lost), this.gore ? 1 - Math.max(0, z.hp / Math.max(1, z.maxHp)) : 0);
            counts.set(z.type, n + 1);
        }
        for (const [t, r] of this.renderers) r.commit(counts.get(t) ?? 0);
    }
}

export function emptyReport(smears: ZombieReport['smears'] = []): ZombieReport {
    return { kills: [], damage: 0, slowdown: 0, attackers: 0, hits: [], wounds: [], headshots: [], parts: [], knockouts: 0, spurts: [], landings: [], smears, contacts: [], voices: [], explosions: [], others: [],
        bites: 0, blows: [], arrivals: [], quakes: [], stomps: [] };
}

function blank(): Zombie {
    return {
        alive: false, type: 'woman', state: 'wander', x: 0, y: 0, z: 0, yaw: 0, speed: 0, speedMul: 1, scale: 1, gait: 0, tempo: 1, reluctance: 1, px: 0, pz: 0, went: 0, jam: 0,
        tint: new THREE.Color(1, 1, 1), clip: 'idle', time: 0, fromClip: 'idle', fromTime: 0, fade: 1,
        wanderYaw: 0, thinkTimer: 0, vx: 0, vy: 0, vz: 0, deadTime: 0, pending: 0,
        voiceTimer: 0, landed: false, justLanded: false, trail: 0, chaseTime: 0, calm: 0, fuse: 0, hp: 1, stagger: 0, headless: false, out: false,
        lost: 0, limbs: [1, 1, 1, 1], stump: 0, stumpTime: 0, cutHead: false, downTime: 0, lay: false,
        gen: 0, tx: 0, ty: 0, tz: 0, tyaw: 0,
        maxHp: 1, act: '', actTime: 0, actYaw: 0, ax: 0, az: 0, struck: false, cdCharge: 0, cdSlam: 0, cdCall: 0, biteTimer: 0, pack: 0,
        stompTime: 9, stompSide: 1,
        up: null, inside: false, climb: null,
        local: false, mvx: 0, mvz: 0, since: 0, shotsIn: 0, seenHp: 100, sx: 0, sz: 0,
    };
}

/** What a guest can tell from the clip the host plays. */
function stateOfClip(clip: ClipName): ZState {
    if (clip === 'fallBack' || clip === 'fallForward') return 'dying';
    if (clip === 'run' || clip === 'sprint' || clip === 'roar' || clip === 'crawl') return 'chase';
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
    return { x: ctx.car.x, y: ctx.car.y, z: ctx.car.z, yaw: ctx.carYaw, vx: ctx.carVX, vz: ctx.carVZ, foot: ctx.onFoot, safe: ctx.safe, doorOpen: ctx.doorOpen };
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
    return type === 'crawler' ? 0.35 : type === 'dog' ? 0.5 : type === 'boss' ? 1.95 : 1.3;
}

/** Where its voice comes from (m above its feet). */
const VOICE_HEIGHT: Record<ZombieType, number> = { woman: 1.6, man: 1.6, crawler: 0.4, dog: 0.6, boss: 2.3 };

/** How wide (radius) and tall each kind is for a bullet (m); a little generous. */
const BODY: Record<ZombieType, [number, number]> = { woman: [0.38, 1.85], man: [0.4, 1.95], crawler: [0.6, 0.75], dog: [0.45, 0.9], boss: [0.85, 2.7] };

/** …and one that's lying or crawling: long and low. */
const LYING: [number, number] = [0.75, 0.6];
/** Flat on the ground, or on its way there? */
function low(z: Zombie): boolean { return !!(z.lost & LEGS) || (z.state === 'down' && z.downTime > 0.5); }
/** How many arms it still has. */
function armsOf(z: Zombie): 0 | 1 | 2 { return (z.lost & ARMS) === ARMS ? 0 : z.lost & ARMS ? 1 : 2; }
/** A hit in an arm or a leg takes this share of what it would in the body; a melee blow to the head this much more. */
const LESS: Partial<Record<number, number>> = { 1: 0.5, 2: 0.5, 3: 0.6, 4: 0.6 };
const MELEE_HEAD = 1.3;

/** What a ray meets: a zombie, how far off (m), and where on it (`part`: see Part; 0 the body or the head). */
export interface ZombieAim { handle: number; distance: number; head: boolean; part: number }

/** How near a ray (`dir` unit length) passes to the line from `a` to `b`, and how far along the ray that is. */
function raySegment(from: THREE.Vector3, dir: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): { off: number; along: number } {
    _ab.subVectors(b, a); _ao.subVectors(a, from);
    const e = _ab.dot(_ab), f = _ab.dot(dir), g = _ab.dot(_ao), d = _ao.dot(dir), n = e - f * f;
    const s = Math.min(1, Math.max(0, n > 1e-9 ? (f * d - g) / n : 0)), along = d + s * f;
    return { along, off: _near.copy(a).addScaledVector(_ab, s).sub(from).addScaledVector(dir, -along).length() };
}
const _ab = new THREE.Vector3(), _ao = new THREE.Vector3(), _near = new THREE.Vector3();
const _limb = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], _bone = new THREE.Matrix4(), _m2 = new THREE.Matrix4();

/** How fast it can turn (rad/s). A charging boss hardly can: that's how you dodge it. */
function turnRate(z: Zombie): number {
    if (z.type === 'boss') return z.act === 'charge' ? 0.4 : 1.5;
    if (z.type === 'dog') return 5;
    if (z.lost & LEGS) return 1.4;
    return z.type === 'crawler' ? 1.2 : z.clip === 'sprint' ? 3.2 : 2;
}

/** Push `z` out of a car's hit box (its frame: `lx` across, `lz` along) through the nearest side. */
function pushOutOfBox(z: Zombie, box: { halfWidth: number; front: number; back: number }, lx: number, lz: number, r: number, cosY: number, sinY: number): void {
    const px = box.halfWidth + r - Math.abs(lx);
    const pf = box.front + r - lz, pb = lz - (box.back - r);
    if (px < pf && px < pb) {
        const s = Math.sign(lx) || 1;
        z.x += cosY * px * s; z.z -= sinY * px * s;
    } else if (pf < pb) { z.x += sinY * pf; z.z += cosY * pf; }
    else { z.x -= sinY * pb; z.z -= cosY * pb; }
}

function wrap(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _head = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _rock = new THREE.Quaternion(), _rockE = new THREE.Euler();
const _mat = new THREE.Matrix4();

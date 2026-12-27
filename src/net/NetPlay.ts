import * as THREE from 'three';
import { h } from '@/ui/dom';
import type { DayNight } from '@/environment/DayNight';
import type { Weather } from '@/environment/Weather';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { Vehicle } from '@/vehicle/Vehicle';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import type { NetSession } from '@/net/NetSession';
import { packCar, PLAYER_COLORS, unpackCar, type FootState, type GameMsg, type MatchInfo } from '@/net/Protocol';
import { RemoteCars, RemotePlayer, type RemoteBodies, type Ride } from '@/net/RemotePlayer';
import { emptyCar } from '@/net/SnapshotBuffer';
import type { CarHits, ZombieManager, ZombieReport, ZombieTarget } from '@/gameplay/zombies/ZombieManager';
import type { FriendPlace } from '@/gameplay/revive/Respawn';
import { BattleConfig } from '@/gameplay/battle/Battle';

/** Own car updates per second while driving, and while paused / on the game-over screen. */
const SEND_HZ = 30;
const IDLE_SEND_HZ = 4;
/** Host → guests time-of-day and weather. */
const ENV_HZ = 1;
/** Guests snap their clock to the host's when it's off by more than this (game hours). */
const CLOCK_SLACK_HOURS = 0.05;
/** Name tags further away than this (m) aren't drawn. */
const TAG_RANGE = 700;
/** Host → guests horde updates per second (snapshots, gore, what hit their truck). Guests carry zombies on between them. */
const HORDE_HZ = 15;
/** Guests get the zombies within this distance of their truck (m). */
const HORDE_RANGE = 170;

export interface NetPlayDeps {
    scene: THREE.Scene;
    physics: PhysicsWorld;
    origin: FloatingOrigin;
    camera: THREE.Camera;
    surfaceAt: SurfaceQuery;
    /** The local player's car. */
    vehicle: () => Vehicle;
    health: () => number;
    /** Which vehicle it is, how often we've traded cars, and its fuel. */
    car: () => { v: string; n: number; f: number; /** Shots fired and grenades thrown so far. */ sh: number };
    /** The same car, for friends who are passengers in it. */
    ride: () => Ride;
    /** Ourselves out of the car (WORLD), or null at the wheel. */
    foot: () => FootState | null;
    /** Friends' soldiers. */
    bodies: RemoteBodies;
    dayNight: DayNight;
    weather: Weather;
    /** The horde (the host runs it and sends it out). */
    zombies: () => ZombieManager | undefined;
    /** Battle: seconds since the zone started (null: no zone, or not started yet). Guests set it from the host's. */
    zoneClock?: { get: () => number | null; set: (t: number) => void };
}

/** What zombies did to one guest's truck since the last send (host side, WORLD coordinates). */
interface HurtBatch { dmg: number; slow: number; att: number; grabs: number[]; foot: number }

const emptyFx = () => ({ hits: [] as number[], wounds: [] as number[], lands: [] as number[], booms: [] as number[], nades: [] as number[] });

/** A friend on the compass (same shape as the HUD's rival entries, plus a colour). */
export interface FriendMarker { id: number; bearing: number; distance: number; hostile: boolean; friend: string; /** Walking (not at a wheel or in a passenger seat): a dot, not a car. */ onFoot: boolean }

/**
 * Multiplayer inside the running game (MP1): send our car ~20×/s, draw everyone else's
 * (interpolated, solid so you can bump them, with a name tag), and keep the clock and the
 * weather the same as the host's. Zombies, pickups and the rest are still each player's own
 * until MP2.
 */
export class NetPlay {
    readonly session: NetSession;
    readonly match: MatchInfo;
    private deps: NetPlayDeps;
    private cars: RemoteCars;
    private remotes = new Map<number, RemotePlayer>();
    private tags = new Map<number, { el: HTMLElement; name: HTMLElement; dist: HTMLElement }>();
    private tagLayer = h('div', { class: 'player-tags' });
    private sendTimer = 0;
    private envTimer = 0;
    private handler = (from: number, m: GameMsg) => this.received(from, m);
    /** Another tab or app in front: the browser stops our game, so this is the last they hear for now. Say we're standing still. */
    private onHidden = () => { if (document.hidden) this.sendCar(performance.now(), false); };
    private hordeTimer = 0;
    private fx = emptyFx();
    private hurts = new Map<number, HurtBatch>();
    /** Battle: each player's last shot count, and until when (performance.now ms) a shot shows them; `far`: to us wherever they are (they hit us). */
    private noise = new Map<number, { sh: number; until: number; far: boolean }>();
    /** Horde, pickup and kill messages: Game handles these (it owns the systems they touch). */
    onMessage?: (from: number, m: GameMsg) => void;
    /** A player turned up (joined late, or back after a reload): the host catches them up. */
    onPlayerJoined?: (id: number) => void;
    /** A player left the match for good (left, or never came back): in a battle they're out. */
    onPlayerLeft?: (id: number) => void;

    constructor(session: NetSession, match: MatchInfo, deps: NetPlayDeps) {
        this.session = session;
        this.match = match;
        this.deps = deps;
        this.cars = new RemoteCars(deps.scene, deps.physics, deps.surfaceAt);
        session.gameHandlers.add(this.handler);
        document.addEventListener('visibilitychange', this.onHidden);
        document.body.append(this.tagLayer);
    }

    get isHost(): boolean { return this.session.isHost; }

    /** Every rendered frame. `active` = playing, or down but still falling / rolling (full send rate); `showTags` = the HUD is up. */
    update(dt: number, active: boolean, showTags: boolean): void {
        this.syncPlayers();
        const now = performance.now();
        // Send own car.
        this.sendTimer -= dt > 0 ? dt : 1 / 60; // paused frames have dt = 0: keep a heartbeat anyway
        if (this.sendTimer <= 0) {
            // Add, don't reset: resetting dropped the leftover time and sent 15×/s instead of 20 at 60 fps.
            this.sendTimer = Math.max(this.sendTimer + 1 / (active ? SEND_HZ : IDLE_SEND_HZ), 0);
            this.sendCar(now, active);
        }
        // Host: the clock and the weather. (Guests take them from the host's 'env' messages.)
        if (this.isHost) {
            this.deps.weather.remote = null;
            this.deps.weather.remoteCloud = null;
            this.envTimer -= dt;
            if (this.envTimer <= 0) {
                this.envTimer = 1 / ENV_HZ;
                const d = this.deps;
                const zt = d.zoneClock?.get();
                this.session.send({ k: 'env', hour: d.dayNight.time, timeScale: d.dayNight.timeScale, rain: d.weather.goal, cloud: d.weather.cloud,
                    ...(zt != null ? { zt: Math.round(zt * 10) / 10 } : {}) });
            }
        }
        if (this.isHost) this.sendHorde(dt);
        // Friends' cars.
        const headlights = this.deps.dayNight.state.headlights;
        for (const r of this.remotes.values()) r.update(now, Math.max(dt, 1 / 120), this.deps.vehicle(), this.deps.origin, headlights);
        const rideOf = (id: number) => id === this.session.myId ? this.deps.ride() : this.remotes.get(id)?.ride ?? null;
        for (const r of this.remotes.values()) r.showBody(Math.max(dt, 1 / 120), this.deps.origin, this.deps.dayNight.state.daylight, rideOf);
        this.updateTags(showTags);
    }

    /**
     * Host: friends' cars as zombie targets (RENDER space), in the same order as `targetIds`.
     * Only cars that are actually there (a state has arrived).
     */
    targets(ids: number[], out: ZombieTarget[]): void {
        ids.length = 0;
        out.length = 0;
        for (const r of this.remotes.values()) {
            const car = r.car;
            if (!car || !r.shown) continue;
            ids.push(r.id);
            // Where they are now, as near as we can tell (not where their car is drawn, a moment behind):
            // so a zombie reaches for them where they really are. A passenger: where their seat is drawn.
            const s = _fresh, o = this.deps.origin;
            if (!r.rides && r.buffer.newest(performance.now(), s)) {
                const f = s.foot;
                if (f) out.push({ x: o.toRenderX(f.x), y: f.y + 0.9, z: o.toRenderZ(f.z), yaw: f.yaw, vx: f.vx, vz: f.vz, foot: true, safe: !!f.safe, doorOpen: !!f.doorOpen });
                else {
                    _fwd.set(0, 0, 1).applyQuaternion(_q.set(s.qx, s.qy, s.qz, s.qw));
                    out.push({ x: o.toRenderX(s.x), y: s.y, z: o.toRenderZ(s.z), yaw: Math.atan2(_fwd.x, _fwd.z), vx: s.vx, vz: s.vz, predicts: r.predicts });
                }
                continue;
            }
            const p = r.place, f = r.state.foot;
            _fwd.set(0, 0, 1).applyQuaternion(r.turn);
            out.push({ x: p.x, y: p.y, z: p.z, yaw: Math.atan2(_fwd.x, _fwd.z), vx: (f ?? r.state).vx, vz: (f ?? r.state).vz, foot: !!f, safe: !!f?.safe, doorOpen: !!f?.doorOpen });
        }
    }

    /** Host: zombies did this to player `id`'s truck this frame; sent with the next horde update. */
    queueHurt(id: number, h: CarHits): void {
        const o = this.deps.origin;
        let b = this.hurts.get(id);
        if (!b) { b = { dmg: 0, slow: 0, att: 0, grabs: [], foot: 0 }; this.hurts.set(id, b); }
        b.dmg += h.damage;
        b.foot += h.foot ?? 0;
        b.slow += h.slowdown;
        b.att = h.attackers;
        // Who's touching it right now (latest frame wins).
        b.grabs.length = 0;
        for (const c of h.contacts) b.grabs.push(r1(o.toWorldX(c.x)), r1(o.toWorldZ(c.z)), c.grab ? 1 : 0, r2(c.phase));
    }

    /** Host: gore and blasts from a zombie report (RENDER space), for everyone else's screen. */
    queueFx(r: ZombieReport): void {
        const o = this.deps.origin, f = this.fx;
        const wx = (x: number) => r1(o.toWorldX(x)), wz = (z: number) => r1(o.toWorldZ(z));
        for (const h of r.hits) f.hits.push(wx(h.x), r1(h.y), wz(h.z), r1(h.vx), r1(h.vz));
        for (const w of r.wounds) f.wounds.push(wx(w.x), r1(w.y), wz(w.z), r2(w.dx), r2(w.dz));
        for (const l of r.landings) f.lands.push(wx(l.x), wz(l.z));
        for (const e of r.explosions) f.booms.push(wx(e.x), r1(e.y), wz(e.z));
    }

    /** Host: a grenade / rocket thrown by player `by` went off at (x, y, z) RENDER space (for the others' screens). */
    queueBlast(x: number, y: number, z: number, by: number): void {
        const o = this.deps.origin;
        this.fx.nades.push(r1(o.toWorldX(x)), r1(y), r1(o.toWorldZ(z)), by);
    }

    /** Battle: players can hurt each other, one life each. */
    get battle(): boolean { return this.match.mode === 'battle'; }

    /** Friends who can be hit right now, in their cars or on foot: drawn, and not down. */
    targetable(): RemotePlayer[] {
        const out: RemotePlayer[] = [];
        for (const r of this.remotes.values()) if (r.shown && r.car && r.alive) out.push(r);
        return out;
    }

    /** Player `id`'s car while it's on screen (to watch it while out of a battle), or null. */
    friend(id: number): RemotePlayer | null {
        const r = this.remotes.get(id);
        return r && r.shown && r.car ? r : null;
    }

    /** Friends on screen. */
    friends(): RemotePlayer[] { return [...this.remotes.values()].filter((r) => r.shown && r.car); }

    /** The friend sitting in player `id`'s other seat, or null. */
    passengerOf(id: number): RemotePlayer | null { return this.friends().find((r) => r.rides === id) ?? null; }

    /** Connected right now (not dropped out and perhaps coming back). */
    online(id: number): boolean { return this.session.players.some((p) => p.id === id && p.connected); }

    /** Something changed that friends should see at once. */
    sendNow(): void { this.sendTimer = 0; }

    /** A player's name and colour (for the kill feed); ourselves included. */
    who(id: number): { name: string; color: string } {
        const p = this.session.players.find((q) => q.id === id);
        return { name: p?.name || 'Someone', color: PLAYER_COLORS[(p?.seat ?? 0) % PLAYER_COLORS.length] };
    }

    /** Where each friend (in their car or on foot) is now (WORLD), its heading and health: for respawning next to one. */
    friendPlaces(): FriendPlace[] {
        const out: FriendPlace[] = [];
        for (const r of this.remotes.values()) {
            if (!r.shown) continue;
            _fwd.set(0, 0, 1).applyQuaternion(r.turn);
            out.push({ ...{ x: r.world.x, z: r.world.z }, yaw: Math.atan2(_fwd.x, _fwd.z), health: r.alive ? Math.max(0.01, r.state.health) : 0 });
        }
        return out;
    }

    /** Friends on the compass, by bearing and distance from (carWX, carWZ) (WORLD). */
    markers(carWX: number, carWZ: number, bearing: (dx: number, dz: number) => number): FriendMarker[] {
        const out: FriendMarker[] = [];
        const now = performance.now();
        for (const r of this.remotes.values()) {
            if (!r.shown) continue;
            const dx = r.world.x - carWX, dz = r.world.z - carWZ, d = Math.hypot(dx, dz);
            // Battle: nobody knows where the others are until they're close, or give themselves away by shooting.
            let heard = false;
            if (this.battle && d > BattleConfig.radarRange) {
                const n = this.noise.get(r.id);
                heard = !!n && n.until > now && (n.far || d <= BattleConfig.shotRevealRange);
                if (!heard) continue;
            }
            out.push({ id: -r.id, bearing: bearing(dx, dz), distance: d, hostile: heard, friend: heard ? '#ff5a45' : r.color, onFoot: r.onFoot && r.rides === null });
        }
        return out;
    }

    /**
     * Battle: player `id` just fired, and shows on our compass and map for a few seconds
     * (if within earshot). `far`: they hit us, so they show wherever they are.
     */
    reveal(id: number, far = false): void {
        const n = this.noise.get(id) ?? { sh: -1, until: 0, far: false };
        const until = performance.now() + BattleConfig.shotRevealSeconds * 1000;
        n.far = far || (n.far && n.until > performance.now());
        n.until = until;
        this.noise.set(id, n);
    }

    /** Leave the match: remove friends' cars and stop listening. (The session itself is App's.) */
    dispose(): void {
        this.session.gameHandlers.delete(this.handler);
        document.removeEventListener('visibilitychange', this.onHidden);
        for (const r of this.remotes.values()) r.remove();
        this.remotes.clear();
        this.tagLayer.remove();
        this.deps.weather.remote = null;
        this.deps.weather.remoteCloud = null;
    }

    /** Host, every frame: ~10×/s send each guest the zombies near them, what hit them, and the gore. */
    private sendHorde(dt: number): void {
        this.hordeTimer -= dt > 0 ? dt : 1 / 60;
        if (this.hordeTimer > 0) return;
        this.hordeTimer = 1 / HORDE_HZ;
        const zombies = this.deps.zombies(), o = this.deps.origin;
        for (const r of this.remotes.values()) {
            if (!r.car || !r.shown) continue;
            if (zombies) {
                const p = r.place;
                this.session.send({ k: 'zs', s: zombies.snapshot(p.x, p.z, HORDE_RANGE, (x) => o.toWorldX(x), (z) => o.toWorldZ(z)) }, r.id);
            }
            const b = this.hurts.get(r.id);
            if (b) {
                this.session.send({ k: 'zhurt', dmg: Math.round(b.dmg * 10000) / 10000, slow: r2(b.slow), att: b.att, grabs: b.grabs, ...(b.foot > 0 ? { foot: Math.round(b.foot * 1000) / 1000 } : {}) }, r.id);
                this.hurts.delete(r.id);
            }
        }
        const f = this.fx;
        if (f.hits.length || f.wounds.length || f.lands.length || f.booms.length || f.nades.length) {
            this.session.send({ k: 'zfx', ...f });
            this.fx = emptyFx();
        }
    }

    /**
     * `moving` false (paused): the car is standing still, whatever velocity its frozen
     * body still holds. Sending that velocity made friends' screens run the car on ahead between
     * updates and snap it back at each one (a jittery parked car with spinning wheels).
     */
    private sendCar(now: number, moving: boolean): void {
        const v = this.deps.vehicle();
        const p = v.position, q = v.quaternion, lv = v.body.linvel();
        const front = v.physics.wheels.find((w) => w.isFront);
        const foot = this.deps.foot();
        if (foot && !moving) foot.vx = foot.vz = 0;
        const car = this.deps.car();
        this.session.send({ k: 'car', v: car.v, n: car.n, f: r2(car.f), ...(this.battle ? { sh: car.sh } : {}), ...(this.isHost ? {} : { p: 1 }), ts: Math.round(now), s: packCar({
            x: this.deps.origin.toWorldX(p.x), y: p.y, z: this.deps.origin.toWorldZ(p.z),
            qx: q.x, qy: q.y, qz: q.z, qw: q.w,
            vx: moving ? lv.x : 0, vy: moving ? lv.y : 0, vz: moving ? lv.z : 0,
            steer: front?.steerAngle ?? 0, speed: moving ? v.physics.speed : 0, health: this.deps.health(), foot,
        }) });
    }

    private received(from: number, m: GameMsg): void {
        switch (m.k) {
            case 'car': {
                const s = unpackCar(m.s);
                const r = this.remotes.get(from);
                if (!s || !r || typeof m.ts !== 'number') return;
                if (typeof m.v === 'string' && typeof m.n === 'number') r.carIs(m.v, m.n, typeof m.f === 'number' ? m.f : 1);
                r.predicts = m.p === 1;
                if (typeof m.sh === 'number') {
                    const n = this.noise.get(from);
                    if (!n) this.noise.set(from, { sh: m.sh, until: 0, far: false });
                    else if (m.sh !== n.sh) { n.sh = m.sh; this.reveal(from); }
                }
                r.buffer.push(m.ts, s, performance.now());
                return;
            }
            case 'env': {
                if (from !== this.session.room?.hostId) return;
                const d = this.deps;
                if (typeof m.timeScale === 'number') d.dayNight.timeScale = m.timeScale;
                if (typeof m.hour === 'number') {
                    const off = ((m.hour - d.dayNight.time + 36) % 24) - 12; // −12..12, the short way round
                    if (Math.abs(off) > CLOCK_SLACK_HOURS) d.dayNight.time = m.hour;
                }
                if (typeof m.rain === 'number') d.weather.remote = Math.max(0, Math.min(1, m.rain));
                if (typeof m.cloud === 'number') d.weather.remoteCloud = Math.max(0, Math.min(1, m.cloud));
                if (typeof m.zt === 'number' && Number.isFinite(m.zt) && m.zt >= 0) d.zoneClock?.set(m.zt);
                return;
            }
            default:
                this.onMessage?.(from, m);
        }
    }

    /** One RemotePlayer per other player in the room; names and seats follow the lobby. */
    private syncPlayers(): void {
        const players = this.session.players;
        for (const [id, r] of this.remotes) {
            if (players.some((p) => p.id === id)) continue;
            r.remove();
            this.remotes.delete(id);
            this.tags.get(id)?.el.remove();
            this.tags.delete(id);
            this.onPlayerLeft?.(id);
        }
        for (const p of players) {
            if (p.id === this.session.myId) continue;
            const r = this.remotes.get(p.id);
            if (r) { r.name = p.name; r.seat = p.seat; continue; }
            this.remotes.set(p.id, new RemotePlayer(p, this.cars, this.deps.bodies));
            this.onPlayerJoined?.(p.id);
        }
    }

    /** Name tags over friends' cars (DOM, placed by projecting the roof to the screen). */
    private updateTags(show: boolean): void {
        const cam = this.deps.camera;
        const o = this.deps.origin, me = this.deps.foot(), local = me ? _me.set(o.toRenderX(me.x), me.y, o.toRenderZ(me.z)) : this.deps.vehicle().position;
        const w = innerWidth, hgt = innerHeight;
        const connected = new Set(this.session.players.filter((p) => p.connected).map((p) => p.id));
        for (const r of this.remotes.values()) {
            let tag = this.tags.get(r.id);
            if (!tag) {
                const name = h('span', { class: 'pname' }), dist = h('span', { class: 'pdist' });
                tag = { el: h('div', { class: 'player-tag' }, name, dist), name, dist };
                this.tagLayer.append(tag.el);
                this.tags.set(r.id, tag);
            }
            const car = r.car;
            if (!show || !car || !r.shown) { tag.el.hidden = true; continue; }
            const d = r.place.distanceTo(local);
            _v.copy(r.place).setY(r.place.y + (r.onFoot ? 1.25 : 2.4)).project(cam);
            if (d > (this.battle ? BattleConfig.tagRange : TAG_RANGE) || _v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) { tag.el.hidden = true; continue; }
            tag.el.hidden = false;
            tag.el.style.color = r.color;
            const label = connected.has(r.id) ? r.name : `${r.name} (reconnecting)`;
            if (tag.name.textContent !== label) tag.name.textContent = label;
            const dist = d < 40 ? '' : `${Math.round(d / 10) * 10} m`;
            if (tag.dist.textContent !== dist) tag.dist.textContent = dist;
            tag.el.style.transform = `translate(${((_v.x + 1) / 2) * w}px, ${((1 - _v.y) / 2) * hgt}px) translate(-50%, -100%)`;
        }
    }
}

const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _fresh = emptyCar();
const _me = new THREE.Vector3();
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;

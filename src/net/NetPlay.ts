import * as THREE from 'three';
import { h } from '@/ui/dom';
import type { DayNight } from '@/environment/DayNight';
import type { Weather } from '@/environment/Weather';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { Vehicle } from '@/vehicle/Vehicle';
import type { SurfaceQuery } from '@/vehicle/VehiclePhysics';
import type { NetSession } from '@/net/NetSession';
import { packCar, unpackCar, type GameMsg, type MatchInfo } from '@/net/Protocol';
import { RemoteCars, RemotePlayer } from '@/net/RemotePlayer';

/** Own car updates per second while driving, and while paused / on the game-over screen. */
const SEND_HZ = 20;
const IDLE_SEND_HZ = 4;
/** Host → guests time-of-day and weather. */
const ENV_HZ = 1;
/** Guests snap their clock to the host's when it's off by more than this (game hours). */
const CLOCK_SLACK_HOURS = 0.05;
/** Name tags further away than this (m) aren't drawn. */
const TAG_RANGE = 700;

export interface NetPlayDeps {
    scene: THREE.Scene;
    physics: PhysicsWorld;
    origin: FloatingOrigin;
    camera: THREE.Camera;
    surfaceAt: SurfaceQuery;
    /** The local player's car. */
    vehicle: () => Vehicle;
    health: () => number;
    dayNight: DayNight;
    weather: Weather;
}

/** A friend on the compass (same shape as the HUD's rival entries, plus a colour). */
export interface FriendMarker { id: number; bearing: number; distance: number; hostile: boolean; friend: string }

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

    constructor(session: NetSession, match: MatchInfo, deps: NetPlayDeps) {
        this.session = session;
        this.match = match;
        this.deps = deps;
        this.cars = new RemoteCars(deps.scene, deps.physics, deps.surfaceAt);
        session.gameHandlers.add(this.handler);
        document.body.append(this.tagLayer);
    }

    get isHost(): boolean { return this.session.isHost; }

    /** Every rendered frame. `active` = playing (full send rate); `showTags` = the HUD is up. */
    update(dt: number, active: boolean, showTags: boolean): void {
        this.syncPlayers();
        const now = performance.now();
        // Send own car.
        this.sendTimer -= dt > 0 ? dt : 1 / 60; // paused frames have dt = 0: keep a heartbeat anyway
        if (this.sendTimer <= 0) {
            this.sendTimer = 1 / (active ? SEND_HZ : IDLE_SEND_HZ);
            this.sendCar(now);
        }
        // Host: the clock and the weather. (Guests take them from the host's 'env' messages.)
        if (this.isHost) {
            this.deps.weather.remote = null;
            this.envTimer -= dt;
            if (this.envTimer <= 0) {
                this.envTimer = 1 / ENV_HZ;
                const d = this.deps;
                this.session.send({ k: 'env', hour: d.dayNight.time, timeScale: d.dayNight.timeScale, rain: d.weather.goal });
            }
        }
        // Friends' cars.
        const headlights = this.deps.dayNight.state.headlights;
        for (const r of this.remotes.values()) r.update(now, Math.max(dt, 1 / 120), this.deps.origin, headlights);
        this.updateTags(showTags);
    }

    /** Friends on the compass, by bearing and distance from (carWX, carWZ) (WORLD). */
    markers(carWX: number, carWZ: number, bearing: (dx: number, dz: number) => number): FriendMarker[] {
        const out: FriendMarker[] = [];
        for (const r of this.remotes.values()) {
            if (!r.shown) continue;
            const dx = r.state.x - carWX, dz = r.state.z - carWZ;
            out.push({ id: -r.id, bearing: bearing(dx, dz), distance: Math.hypot(dx, dz), hostile: false, friend: r.color });
        }
        return out;
    }

    /** Leave the match: remove friends' cars and stop listening. (The session itself is App's.) */
    dispose(): void {
        this.session.gameHandlers.delete(this.handler);
        for (const r of this.remotes.values()) r.remove();
        this.remotes.clear();
        this.tagLayer.remove();
        this.deps.weather.remote = null;
    }

    private sendCar(now: number): void {
        const v = this.deps.vehicle();
        const p = v.position, q = v.quaternion, lv = v.body.linvel();
        const front = v.physics.wheels.find((w) => w.isFront);
        this.session.send({ k: 'car', ts: Math.round(now), s: packCar({
            x: this.deps.origin.toWorldX(p.x), y: p.y, z: this.deps.origin.toWorldZ(p.z),
            qx: q.x, qy: q.y, qz: q.z, qw: q.w,
            vx: lv.x, vy: lv.y, vz: lv.z,
            steer: front?.steerAngle ?? 0, speed: v.physics.speed, health: this.deps.health(),
        }) });
    }

    private received(from: number, m: GameMsg): void {
        switch (m.k) {
            case 'car': {
                const s = unpackCar(m.s);
                if (s && typeof m.ts === 'number') this.remotes.get(from)?.buffer.push(m.ts, s, performance.now());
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
                return;
            }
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
        }
        for (const p of players) {
            if (p.id === this.session.myId) continue;
            const r = this.remotes.get(p.id);
            if (r) { r.name = p.name; r.seat = p.seat; continue; }
            this.remotes.set(p.id, new RemotePlayer(p, this.cars));
        }
    }

    /** Name tags over friends' cars (DOM, placed by projecting the roof to the screen). */
    private updateTags(show: boolean): void {
        const cam = this.deps.camera;
        const local = this.deps.vehicle().position;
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
            const d = car.root.position.distanceTo(local);
            _v.copy(car.root.position).setY(car.root.position.y + 2.4).project(cam);
            if (d > TAG_RANGE || _v.z > 1 || _v.z < -1 || Math.abs(_v.x) > 1.1 || Math.abs(_v.y) > 1.1) { tag.el.hidden = true; continue; }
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

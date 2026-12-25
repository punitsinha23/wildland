import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZombieManager, emptyReport, type ZombieContext, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { TunnelSpot } from '@/world/TunnelPlacement';
import { GameplayConfig } from '@/config/GameplayConfig';
import { OnFootConfig } from '@/config/OnFootConfig';

/** A manager on flat ground with no models (nothing is drawn), spawning off; zombies placed by hand. */
function setup() {
    const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0 }, 1);
    zm.spawning = false;
    const pool = (zm as unknown as { pool: Record<string, unknown>[] }).pool;
    const put = (type: ZombieType, x: number, z: number, state = 'idle') => {
        const o = pool.find((p) => !p.alive)!;
        Object.assign(o, { alive: true, type, state, x, z, y: 0, yaw: 0, speed: 0, thinkTimer: 99, calm: 99, voiceTimer: 99, fuse: 0 });
        return pool.indexOf(o);
    };
    const ctx = (vx = 0, vz = 0): ZombieContext => ({
        car: new THREE.Vector3(0, 0, 0), carYaw: 0, carVX: vx, carVZ: vz, viewYaw: 0, night: 0, runTime: 0,
        toWorldX: (x) => x, toWorldZ: (z) => z,
    });
    return { zm, pool, put, ctx };
}

describe('a player who just came back (multiplayer)', () => {
    it('is not chased, clawed or blown up until it wears off', () => {
        const { zm, pool, put, ctx } = setup();
        const at = put('woman', 0, 0.9, 'attack'), bomb = put('crawler', 1.5, 0, 'chase');
        const c = { ...ctx(), onFoot: true, night: 1 };
        for (let i = 0; i < 60; i++) {
            const r = zm.update(1 / 60, { ...c, safe: true });
            expect(r.attackers).toBe(0);
            expect(r.explosions.length).toBe(0);
        }
        for (const i of [at, bomb]) expect(['wander', 'idle']).toContain(pool[i].state);
        let hurt = 0;
        for (let i = 0; i < 600; i++) hurt += zm.update(1 / 60, c).attackers;
        expect(hurt).toBeGreaterThan(0);
    });

    it('a friend nearby is still fair game', () => {
        const { zm, pool, put, ctx } = setup();
        const i = put('woman', 0, 5, 'chase');
        const friend = { x: 0, y: 0, z: 14, yaw: 0, vx: 0, vz: 0, foot: true };
        for (let k = 0; k < 120; k++) zm.update(1 / 60, { ...ctx(), onFoot: true, night: 1, safe: true, others: [friend] });
        expect(pool[i].z as number).toBeGreaterThan(5); // towards the friend, away from us
    });
});

describe('zombie kinds, guns and blasts', () => {
    it('automatic aim picks the nearest zombie ahead, preferring crawlers, ignoring ones behind', () => {
        const { zm, put } = setup();
        const behind = put('woman', 0, -5);
        const near = put('woman', 1, 10);
        const crawler = put('crawler', -2, 16);
        const w = GameplayConfig.weapons;
        const target = zm.findTarget(0, 0, 0, 1, w.autoCone, w.range);
        expect(target).not.toBe(behind);
        expect(target).toBe(crawler); // 16 m away but counts as 8: stop it first
        expect([near, crawler]).toContain(target);
    });

    it('a zombie takes 2–3 bullets: it reels and bleeds until the last one kills it; a crawler takes 2', () => {
        const { zm, pool, put, ctx } = setup();
        const c = GameplayConfig.zombies;
        for (let n = 0; n < 20; n++) {
            const i = put('woman', 0, 10);
            pool[i].hp = c.bulletsMin + (n % (c.bulletsMax - c.bulletsMin + 1)); // as spawning would
            const need = pool[i].hp as number;
            let shots = 0, report = emptyReport();
            while (pool[i].state !== 'dying' && shots < 10) {
                report = emptyReport();
                zm.shoot(i, 0, 0, ctx(), report);
                shots++;
                if (pool[i].state !== 'dying') { expect(report.wounds.length).toBe(1); expect(pool[i].stagger).toBeGreaterThan(0); }
            }
            expect(shots).toBe(need);
            expect(shots).toBeGreaterThanOrEqual(c.bulletsMin);
            expect(shots).toBeLessThanOrEqual(c.bulletsMax);
            expect(report.kills.length).toBe(1);
            pool[i].alive = false;
        }
        const cr = put('crawler', 0, 10);
        pool[cr].hp = c.crawlerBullets;
        const first = emptyReport(); zm.shoot(cr, 0, 0, ctx(), first);
        expect(first.explosions.length).toBe(0);
        const second = emptyReport(); zm.shoot(cr, 0, 0, ctx(), second);
        expect(second.explosions.length).toBe(1);
    });

    it('one bullet in the head kills: the head is gone, and the blood pools at the neck', () => {
        const { zm, pool, put, ctx } = setup();
        const i = put('man', 0, 10, 'chase');
        pool[i].hp = 3;
        // A level shot at head height is a headshot, at chest height it isn't.
        const at = zm.headPoint(i, new THREE.Vector3())!, ahead = new THREE.Vector3(0, 0, 1);
        expect(zm.rayTarget(new THREE.Vector3(at.x, at.y, 0), ahead, 50)).toMatchObject({ handle: i, head: true });
        expect(zm.rayTarget(new THREE.Vector3(at.x, at.y - 0.6, 0), ahead, 50)).toMatchObject({ handle: i, head: false });
        const report = emptyReport();
        zm.shoot(i, 0, 0, ctx(), report, true);
        expect(report.kills.length).toBe(1);
        expect(report.headshots.length).toBe(1);
        expect(pool[i]).toMatchObject({ state: 'dying', headless: true });
        let pools = 0, spurts = 0;
        for (let t = 0; t < 3; t += 1 / 60) { const r = zm.update(1 / 60, ctx()); pools += r.landings.length; spurts += r.spurts.length; }
        expect(pools).toBe(1);
        expect(spurts).toBeGreaterThan(10);
        // The next zombie to use its place has a head again.
        (zm as unknown as { place(...a: unknown[]): void }).place(pool[i], 'man', 0, 0, 10, 'idle');
        expect(pool[i].headless).toBe(false);
    });

    it('a blast kills every zombie in range, spares those outside it, and sets crawlers off in a chain', () => {
        const { zm, pool, put, ctx } = setup();
        const r = GameplayConfig.explosions.radius;
        put('woman', 2, 0); put('man', 0, r - 1);
        const far = put('woman', r + 5, 0);
        const crawler = put('crawler', -3, 0);
        const report = emptyReport();
        zm.blast(0, 0, r, ctx(), report);
        expect(report.kills.length).toBe(2);
        expect(pool[far].state).toBe('idle');
        // The crawler goes off a moment later, on its own.
        const later = zm.update(0.5, ctx());
        expect(later.explosions.length).toBe(1);
        expect(pool[crawler].alive).toBe(false);
    });

    it('steers around a tree trunk in the way, and walks through where there is none', () => {
        const { zm, pool, put, ctx } = setup();
        const walker = put('man', 0, 40, 'chase');
        const z = pool[walker];
        // A trunk straight ahead (yaw 0 = facing +Z), 5 m away.
        const trunk = { x: 0, z: 45, cos: 1, sin: 0, hx: 0.4, hz: 0.4 };
        const avoid = (trees: typeof trunk[]) => (zm as unknown as {
            avoidTrees: (z: unknown, yaw: number, trees: unknown[]) => number;
        }).avoidTrees(z, 0, trees);
        expect(Math.abs(avoid([]))).toBeLessThan(1e-9);       // nothing in the way: straight on
        expect(Math.abs(avoid([trunk]))).toBeGreaterThan(0.1); // the tree bends the heading aside

        // Walk it for 20 s with the trunk in the way: it must not end up inside the trunk.
        zm.trees = (x, zz, radius, out) => { if (Math.hypot(trunk.x - x, trunk.z - zz) < radius) out.push(trunk); };
        let minDist = Infinity;
        for (let i = 0; i < 1200; i++) {
            zm.update(1 / 60, ctx());
            minDist = Math.min(minDist, Math.hypot((z.x as number) - trunk.x, (z.z as number) - trunk.z));
        }
        expect(minDist).toBeGreaterThan(trunk.hx + 0.3); // never walked through it
    });

    it('a crawler lights its fuse next to a slow truck, and goes off at once if run over', () => {
        const { zm, pool, put, ctx } = setup();
        const c = put('crawler', 0, 3.4, 'chase'); // just ahead of the bumper
        let report = zm.update(1 / 60, ctx());
        expect(pool[c].state).toBe('fuse');
        let boom = 0;
        for (let i = 0; i < 90 && !boom; i++) { report = zm.update(1 / 60, ctx()); boom = report.explosions.length; }
        expect(boom).toBe(1);

        const run = put('crawler', 0, 2.6, 'chase');
        report = zm.update(1 / 60, ctx(0, 15)); // truck at 54 km/h into it
        expect(report.explosions.length).toBe(1);
        expect(pool[run].alive).toBe(false);
    });
});

describe('pace', () => {
    it('a shambling zombie, even the fastest on the worst night, is slower than a person walking', () => {
        const worst = 1.25 * 1.2 * GameplayConfig.difficulty.maxPace; // the quickest of them (speedMul), mid-lurch, many nights in
        const { dog: _dog, boss: _boss, ...shamblers } = GameplayConfig.zombieTypes; // those two have their own pace (below)
        for (const t of Object.values(shamblers)) expect(t.chaseSpeedNight * worst).toBeLessThan(OnFootConfig.walkSpeed * 0.7);
    });

    it('the boss, even enraged on the worst night, plods slower than you walk; a dog outruns you', () => {
        const b = GameplayConfig.zombies.boss;
        expect(b.walkSpeed * b.enragedSpeed * Math.sqrt(GameplayConfig.difficulty.maxPace)).toBeLessThan(OnFootConfig.walkSpeed);
        expect(b.chargeSpeed).toBeGreaterThan(OnFootConfig.runSpeed); // you can't outrun a charge: step aside
        expect(GameplayConfig.zombieTypes.dog.runSpeed * 0.85).toBeGreaterThan(OnFootConfig.runSpeed);
    });

    /** Forty zombies `dist` away from someone standing still, after `seconds`; how fast each went and how. */
    const hunt = (night: number, pace: number, dist: number, seconds = 2) => {
        const { zm, pool, ctx } = setup();
        const place = (zm as unknown as { place: (...a: unknown[]) => void }).place.bind(zm);
        for (let i = 0; i < 40; i++) place(pool[i], i % 2 ? 'woman' : 'man', i * 100, 0, dist, 'chase');
        const others = Array.from({ length: 40 }, (_, i) => ({ x: i * 100, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, foot: true }));
        for (let i = 0; i < seconds * 60; i++) zm.update(1 / 60, { ...ctx(), night, pace, others });
        return pool.slice(0, 40).map((z) => ({ runs: z.clip === 'sprint', speed: z.speed as number, state: z.state, z: z.z as number }));
    };

    it('at night some break into a run when close: faster than you walk, never faster than you run', () => {
        const running = (night: number, pace = 1, dist = 30) => hunt(night, pace, dist).filter((z) => z.runs);
        const day = running(0), night = running(1), later = running(1, GameplayConfig.difficulty.maxPace);
        expect(day).toHaveLength(0); // slow in the light
        expect(running(0, GameplayConfig.difficulty.maxPace)).toHaveLength(0); // however many nights you've lasted
        expect(night.length).toBeGreaterThan(0);
        expect(later.length).toBeGreaterThan(night.length);
        expect(later.length).toBeLessThan(35); // never all of them
        for (const z of night) expect(z.speed).toBeGreaterThan(OnFootConfig.walkSpeed * 0.95);
        for (const z of later) expect(z.speed).toBeLessThan(OnFootConfig.runSpeed);
        expect(running(1, 1, 130)).toHaveLength(0); // too far off to bother
    });

    it('a house in the way does not stop them: they go round it', () => {
        const { zm, pool, put, ctx } = setup();
        zm.obstacles = [{ x: 0, z: 20, cos: 1, sin: 0, hx: 7, hz: 5 }];
        for (let i = 0; i < 6; i++) Object.assign(pool[put(i % 2 ? 'man' : 'woman', i - 2.5, 35, 'chase')], { gait: i, reluctance: i < 4 ? 0 : 1 });
        for (let i = 0; i < 60 * 25; i++) zm.update(1 / 60, { ...ctx(), night: 1 });
        for (let i = 0; i < 4; i++) expect(Math.hypot(pool[i].x as number, pool[i].z as number)).toBeLessThan(6); // the runners are at the truck
        for (let i = 0; i < 60 * 35; i++) zm.update(1 / 60, { ...ctx(), night: 1 });
        for (let i = 4; i < 6; i++) expect(pool[i].z as number).toBeLessThan(14); // the slow ones are past it too
    });

    it('a fence stops them, and they find the gap beside it', () => {
        const { zm, pool, put, ctx } = setup();
        const half = 5; // along x at z = 12
        zm.obstacles = [{ x: 0, z: 12, cos: 0, sin: 1, hx: 0.08, hz: half, fence: true }];
        const crowd = [0, 1, 2, 3, 4, 5].map((i) => pool[put(i % 2 ? 'man' : 'woman', i - 2.5, 20, 'chase')]);
        for (let i = 0; i < 60 * 40; i++) {
            const before = crowd.map((z) => z.z as number);
            zm.update(1 / 60, { ...ctx(), night: 1 });
            crowd.forEach((z, k) => { if ((before[k] - 12) * ((z.z as number) - 12) < 0) expect(Math.abs(z.x as number)).toBeGreaterThan(half); });
        }
        for (const z of crowd) expect(z.z as number).toBeLessThan(12);
    });

    it('a runner reaches you and claws, instead of running circles round you', () => {
        const crowd = hunt(1, 1, 25, 12), arrived = crowd.filter((z) => Math.abs(z.z) < 2);
        expect(arrived.length).toBeGreaterThanOrEqual(GameplayConfig.zombies.maxGrabbers);
        expect(arrived.filter((z) => z.state === 'attack')).toHaveLength(GameplayConfig.zombies.maxGrabbers); // only so many at once…
        expect(crowd.filter((z) => z.runs)).toHaveLength(0); // …and the rest don't run on the spot
    });
});

describe('a crowd', () => {
    it('does not move in step: gaits, tempo and speed differ, and both ends of a network game agree on them', () => {
        const { zm, pool, ctx } = setup(), guest = setup();
        const place = (zm as unknown as { place: (...a: unknown[]) => void }).place.bind(zm);
        for (let i = 0; i < 16; i++) place(pool[i], 'woman', i * 2, 40, 0, 'chase');
        const crowd = pool.slice(0, 16), kinds = (f: (z: Record<string, unknown>) => unknown) => new Set(crowd.map(f)).size;
        expect(kinds((z) => (z.gait as number) % 4)).toBe(4);
        expect(kinds((z) => (z.tempo as number).toFixed(2))).toBeGreaterThan(8);
        for (let i = 0; i < 120; i++) zm.update(1 / 60, { ...ctx(), night: 1 });
        expect(kinds((z) => (z.speed as number).toFixed(2))).toBeGreaterThan(10);
        const id = (v: number) => v;
        guest.zm.applySnapshot(zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        crowd.forEach((z, i) => { expect(guest.pool[i].gait).toBe(z.gait); expect(guest.pool[i].tempo).toBe(z.tempo); });
    });
});

describe('tunnel zombies', () => {
    // A straight, level 200 m bore along +Z, under a mountain.
    const spot: TunnelSpot = {
        id: 't', ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 200, dx: 0, dz: 1, length: 200, u0: 0, u1: 200,
        cover: new Float32Array(51).fill(40), minX: -40, maxX: 40, minZ: 0, maxZ: 200,
    };
    const tunnelAt = (x: number, z: number) => (Math.abs(x) < 11 && z > 0 && z < 200 ? { spot, u: z, v: -x, floor: 0 } : null);
    const setupTunnel = () => {
        const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0, tunnelAt, tunnelsNear: () => [spot] }, 1);
        (zm as unknown as { pickType: () => string }).pickType = () => 'woman'; // no models loaded here
        return { zm, pool: (zm as unknown as { pool: Record<string, number | string | boolean>[] }).pool };
    };
    const ctx = (z: number, y = 0): ZombieContext => ({
        car: new THREE.Vector3(0, y, z), carYaw: 0, carVX: 0, carVZ: 0, viewYaw: 0, night: 0, runTime: 0,
        toWorldX: (x) => x, toWorldZ: (v) => v,
    });

    it('spawn inside at noon, but not under a truck on the mountain above', () => {
        const { zm, pool } = setupTunnel();
        for (let i = 0; i < 30; i++) (zm as unknown as { spawnInTunnels: (dt: number, c: ZombieContext) => void }).spawnInTunnels(1, ctx(100, 40));
        expect(zm.active).toBe(0);
        for (let i = 0; i < 60; i++) (zm as unknown as { spawnInTunnels: (dt: number, c: ZombieContext) => void }).spawnInTunnels(1, ctx(100));
        expect(zm.active).toBe(GameplayConfig.zombies.tunnel.max);
        for (const z of pool) if (z.alive) expect(tunnelAt(z.x as number, z.z as number)).not.toBeNull();
    });

    it('hunt by night rules at noon inside, stay between the walls, and not outside', () => {
        const { zm, pool } = setupTunnel();
        zm.spawning = false;
        const base = { alive: true, type: 'woman', state: 'idle', y: 0, yaw: 0, speed: 0, thinkTimer: 99, calm: 0, voiceTimer: 99 };
        Object.assign(pool[0], base, { x: 7.9, z: 80 });  // 70 m: beyond day sight, within night sight
        Object.assign(pool[1], base, { x: 60, z: 45 });   // 69 m away, outside
        for (let i = 0; i < 8; i++) zm.update(1 / 60, ctx(10));
        expect(pool[0].state).toBe('chase');
        expect(Math.abs(pool[0].x as number)).toBeLessThanOrEqual(7.4 + 1e-6);
        expect(pool[1].state).toBe('idle');
    });
});

describe('saving while hunted', () => {
    it('only zombies that are after you, and close, count', () => {
        const { zm, pool, put } = setup();
        const safe = GameplayConfig.run.saveSafeDistance;
        put('woman', 5, 0, 'idle');
        put('woman', safe + 5, 0, 'chase');
        expect(zm.hunting(0, 0, safe)).toBe(false);
        const near = put('woman', safe - 5, 0, 'chase');
        expect(zm.hunting(0, 0, safe)).toBe(true);
        pool[near].state = 'dying';
        expect(zm.hunting(0, 0, safe)).toBe(false);
        put('crawler', 2, 0, 'fuse');
        expect(zm.hunting(0, 0, safe)).toBe(true);
    });
});

describe('multiplayer horde', () => {
    it('a zombie goes for the nearest car, and a friend running it down gets the kill and the dent', () => {
        const { zm, pool, put, ctx } = setup();
        const z = put('woman', 100, 2.5, 'chase');
        // The local truck is far away at the origin; a friend's car sits at (100, 0) driving +Z into it.
        const friend = { x: 100, y: 0, z: 0, yaw: 0, vx: 0, vz: 20 };
        const r = zm.update(1 / 60, { ...ctx(), others: [friend] });
        expect(pool[z].state).toBe('dying');
        expect(r.kills).toHaveLength(1);
        expect(r.kills[0].car).toBe(0); // others[0]
        expect(r.others[0].damage).toBeGreaterThan(0);
        expect(r.damage).toBe(0); // the local truck wasn't touched
    });

    it('chasers near a friend head for the friend, not for the far-away local truck', () => {
        const { zm, pool, put, ctx } = setup();
        const z = put('woman', 100, 20, 'chase');
        const friend = { x: 100, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
        for (let i = 0; i < 480; i++) zm.update(1 / 60, { ...ctx(), night: 1, others: [friend] });
        expect(pool[z].z).toBeLessThan(15); // turned round and walked towards (100, 0)
        expect(Math.abs(Number(pool[z].x) - 100)).toBeLessThan(1);
    });

    it('a guest mirrors the host from snapshots, and drops zombies the host no longer sends', () => {
        const host = setup(), guest = setup();
        const a = host.put('man', 5, 10, 'wander');
        host.put('woman', 500, 500, 'wander'); // out of the guest's range
        const id = (v: number) => v;
        const snap = host.zm.snapshot(0, 0, 160, id, id);
        guest.zm.applySnapshot(snap, id, id, 0.1);
        expect(guest.pool[a].alive).toBe(true);
        expect(guest.pool[a].type).toBe('man');
        expect(guest.pool.filter((p) => p.alive)).toHaveLength(1);
        expect(guest.zm.sameZombie(a, host.zm.genOf(a))).toBe(true);
        // It walks on (5 m/s, a snapshot every 0.1 s), then stops; the guest keeps up, carrying it on
        // between snapshots, and ends where it stopped.
        for (const [x, still] of [[5.5, 0], [6, 0], [6.5, 0], [7, 0], [7, 1], [7, 1], [7, 1], [7, 1]]) {
            host.pool[a].x = x;
            guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
            for (let i = 0; i < 6; i++) guest.zm.mirror(1 / 60, new THREE.Vector3());
            if (!still) expect(Math.abs(Number(guest.pool[a].x) - (x + 0.5))).toBeLessThan(0.45); // with it, not a step behind
        }
        for (let i = 0; i < 30; i++) guest.zm.mirror(1 / 60, new THREE.Vector3());
        expect(Number(guest.pool[a].x)).toBeCloseTo(7, 1);
        // Gone on the host → gone on the guest.
        host.pool[a].alive = false;
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        expect(guest.pool[a].alive).toBe(false);
    });

    it('a guest\'s car runs a zombie down at once on their screen; the host does it when told, not before', () => {
        const host = setup(), guest = setup();
        const id = (v: number) => v;
        const a = host.put('man', 0, 2.4, 'chase');
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        // The guest's car at the origin, heading +Z at 15 m/s: the zombie is right at its bumper.
        const car = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 15 };
        const r = emptyReport(), hurt = { damage: 0, slowdown: 0, attackers: 0, contacts: [] };
        const claim = guest.zm.predictRunOver(car, guest.ctx(), r, hurt);
        expect(claim.length).toBe(5);
        expect(claim[0]).toBe(a);
        expect(guest.pool[a].state).toBe('dying');
        expect(hurt.slowdown).toBeGreaterThan(0);
        expect(r.hits.length).toBe(1);
        // The host's next snapshots (it doesn't know yet) leave the falling body alone, and it flies on.
        const z0 = Number(guest.pool[a].z);
        for (let i = 0; i < 3; i++) {
            guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
            for (let k = 0; k < 6; k++) guest.zm.mirror(1 / 60, new THREE.Vector3(), guest.ctx());
        }
        expect(guest.pool[a].alive).toBe(true);
        expect(guest.pool[a].state).toBe('dying');
        expect(Number(guest.pool[a].z)).toBeGreaterThan(z0 + 1);
        // The host, with that car as a friend's that sees to its own run-overs, doesn't kill it itself…
        const friend = { ...car, predicts: true };
        for (let i = 0; i < 3; i++) host.zm.update(1 / 60, { ...host.ctx(), car: new THREE.Vector3(50, 0, 0), others: [friend] });
        expect(host.zm.sameZombie(a, claim[1])).toBe(true);
        // …until the claim comes: then it does, thrown the same way.
        const hr = emptyReport();
        expect(host.zm.runOver(claim[0], claim[1], claim[2], claim[3], claim[4], host.ctx(), hr)).toBe(true);
        expect(hr.kills.length).toBe(1);
        expect(host.zm.runOver(claim[0], claim[1], claim[2], claim[3], claim[4], host.ctx(), emptyReport())).toBe(false); // not twice
    });

    it('a guest\'s sure kill shot drops the zombie at once; a shot it might live through waits for the host', () => {
        const host = setup(), guest = setup();
        const id = (v: number) => v;
        const a = host.put('man', 0, 10, 'chase'), b = host.put('woman', 3, 10, 'chase');
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        const r = emptyReport();
        expect(guest.zm.predictShot(a, 0, 0, 1, true, guest.ctx(), r)).toBe(true); // in the head
        expect(guest.pool[a].state).toBe('dying');
        expect(r.headshots.length).toBe(1);
        // A body shot into a healthy one: it might take more, so the host decides…
        expect(guest.zm.predictShot(b, 0, 0, 1, false, guest.ctx(), emptyReport())).toBe(false);
        expect(guest.pool[b].state).not.toBe('dying');
        // …but enough bullets for the toughest kind surely kill it.
        expect(guest.zm.predictShot(b, 0, 0, GameplayConfig.zombies.bulletsMax, false, guest.ctx(), emptyReport())).toBe(true);
    });

    it('a guest who becomes host takes over the zombies where they stand, and they come for it', () => {
        const host = setup(), guest = setup();
        const a = host.put('woman', 0, 30, 'chase');
        const id = (v: number) => v;
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        const oldGen = guest.zm.genOf(a);
        guest.zm.adoptMirrored(1); // night: they chase
        expect(guest.pool[a].alive).toBe(true);
        expect(guest.pool[a].x).toBe(0);
        expect(guest.pool[a].z).toBe(30);
        expect(guest.zm.genOf(a)).not.toBe(oldGen); // the other screens see it as new
        // Now it runs on this machine: it heads for our truck at the origin.
        for (let i = 0; i < 480; i++) guest.zm.update(1 / 60, { ...guest.ctx(), night: 1 });
        expect(Number(guest.pool[a].z)).toBeLessThan(25);
    });
});

describe('multiplayer horde: two trucks side by side', () => {
    it('a zombie clawing one truck keeps clawing when a friend parks next to it', () => {
        const { zm, pool, put, ctx } = setup();
        // Right in front of the local truck's bumper; the friend is parked 6 m to the side.
        const z = put('woman', 0, 2.9, 'chase');
        const friend = { x: 6, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
        let damage = 0, attacking = 0;
        for (let i = 0; i < 120; i++) {
            const r = zm.update(1 / 60, { ...ctx(), night: 1, others: [friend] });
            damage += r.damage;
            if (pool[z].state === 'attack') attacking++;
            expect(r.others[0].damage).toBe(0); // the friend isn't the one being clawed
        }
        expect(attacking).toBeGreaterThan(100);
        expect(damage).toBeCloseTo(GameplayConfig.zombies.attackDamagePerSecond * GameplayConfig.zombieTypes.woman.clawMultiplier * attacking / 60, 3);
    });
});

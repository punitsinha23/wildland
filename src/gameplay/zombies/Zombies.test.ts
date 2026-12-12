import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZombieManager, emptyReport, type ZombieContext, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { TunnelSpot } from '@/world/TunnelPlacement';
import { GameplayConfig } from '@/config/GameplayConfig';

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

describe('zombie kinds, guns and blasts', () => {
    it('automatic aim picks the nearest zombie ahead, preferring crawlers, ignoring ones behind', () => {
        const { zm, put } = setup();
        const behind = put('runner', 0, -5);
        const near = put('runner', 1, 10);
        const crawler = put('crawler', -2, 16);
        const w = GameplayConfig.weapons;
        const target = zm.findTarget(0, 0, 0, 1, w.autoCone, w.range);
        expect(target).not.toBe(behind);
        expect(target).toBe(crawler); // 16 m away but counts as 8: stop it first
        expect([near, crawler]).toContain(target);
    });

    it('a soldier comes out at night only, and takes 5–6 bullets', () => {
        const { zm, pool, put, ctx } = setup();
        const z = GameplayConfig.zombies;
        expect(z.mixDay.soldier).toBe(0);
        expect(z.mixNight.soldier).toBeGreaterThan(0);
        const place = (zm as unknown as { place: (...a: unknown[]) => void }).place.bind(zm);
        for (let n = 0; n < 20; n++) {
            const i = put('soldier', 0, 10);
            place(pool[i], 'soldier', 0, 0, 10, 'idle');
            let shots = 0;
            while (pool[i].state !== 'dying' && shots < 20) { zm.shoot(i, 0, 0, ctx(), emptyReport()); shots++; }
            expect(shots).toBeGreaterThanOrEqual(5);
            expect(shots).toBeLessThanOrEqual(6);
            pool[i].alive = false;
        }
    });

    it('a zombie takes 2–3 bullets: it reels and bleeds until the last one kills it; a crawler takes 2', () => {
        const { zm, pool, put, ctx } = setup();
        const c = GameplayConfig.zombies;
        for (let n = 0; n < 20; n++) {
            const i = put('runner', 0, 10);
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

    it('a blast kills every zombie in range, spares those outside it, and sets crawlers off in a chain', () => {
        const { zm, pool, put, ctx } = setup();
        const r = GameplayConfig.explosions.radius;
        put('runner', 2, 0); put('walker', 0, r - 1);
        const far = put('runner', r + 5, 0);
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
        const walker = put('walker', 0, 40, 'chase');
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

describe('tunnel zombies', () => {
    // A straight, level 200 m bore along +Z, under a mountain.
    const spot: TunnelSpot = {
        id: 't', ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 200, dx: 0, dz: 1, length: 200, u0: 0, u1: 200,
        cover: new Float32Array(51).fill(40), minX: -40, maxX: 40, minZ: 0, maxZ: 200,
    };
    const tunnelAt = (x: number, z: number) => (Math.abs(x) < 11 && z > 0 && z < 200 ? { spot, u: z, v: -x, floor: 0 } : null);
    const setupTunnel = () => {
        const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0, tunnelAt, tunnelsNear: () => [spot] }, 1);
        (zm as unknown as { pickType: () => string }).pickType = () => 'runner'; // no models loaded here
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
        const base = { alive: true, type: 'runner', state: 'idle', y: 0, yaw: 0, speed: 0, thinkTimer: 99, calm: 0, voiceTimer: 99 };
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
        put('runner', 5, 0, 'idle');
        put('runner', safe + 5, 0, 'chase');
        expect(zm.hunting(0, 0, safe)).toBe(false);
        const near = put('runner', safe - 5, 0, 'chase');
        expect(zm.hunting(0, 0, safe)).toBe(true);
        pool[near].state = 'dying';
        expect(zm.hunting(0, 0, safe)).toBe(false);
        put('crawler', 2, 0, 'fuse');
        expect(zm.hunting(0, 0, safe)).toBe(true);
    });
});

describe('the boss', () => {
    const b = GameplayConfig.zombies.boss;
    const boss = (x: number, z: number, state = 'chase') => {
        const s = setup();
        const i = s.put('boss', x, z, state);
        s.pool[i].hp = b.health;
        return { ...s, o: s.pool[i], i };
    };

    it('comes once or twice on some nights, not on others, and never by day', () => {
        const counts = new Set<number>();
        for (let seed = 1; seed <= 12; seed++) {
            const zm = new ZombieManager(new THREE.Scene(), {}, { height: () => 0, slope: () => 0 }, seed);
            const inner = zm as unknown as { renderers: Map<string, unknown>; spawn: () => void; draw: () => void; pool: Record<string, unknown>[] };
            inner.renderers.set('boss', { duration: () => 1 });
            inner.spawn = inner.draw = () => {}; // only bosses, nothing drawn
            const run = (night: number) => {
                let n = 0;
                for (let t = 0; t < 400; t++) {
                    n += zm.update(1, { ...setup().ctx(), night }).bosses;
                    for (const z of inner.pool) z.alive = false;
                }
                return n;
            };
            expect(run(0)).toBe(0);
            for (let night = 0; night < 2; night++) {
                const n = run(1);
                counts.add(n);
                expect(n).toBeLessThanOrEqual(2);
                expect(run(0)).toBe(0);
            }
        }
        expect([...counts].sort()).toEqual([0, 1, 2]);
    });

    it('does not stop other zombies from spawning', () => {
        const { zm, ctx, pool } = boss(0, 100);
        zm.spawning = true;
        (zm as unknown as { pickType: () => string }).pickType = () => 'runner';
        const night = () => ({ ...ctx(), night: 1 });
        const others = () => pool.filter((z) => z.alive && z.type !== 'boss').length;
        for (let i = 0; i < 100; i++) zm.update(0.1, night());
        expect(others()).toBeGreaterThan(5);
    });

    it('rests after a hit, so a flipped truck has time to get away', () => {
        const { zm, ctx } = boss(0, 3.4);
        let hits = 0;
        for (let t = 0; t < 60 * 4.5; t++) hits += zm.update(1 / 60, ctx()).shoves.length;
        expect(hits).toBe(1);
    });

    it('takes many bullets, and shrugs off a blast', () => {
        const { zm, o, i, ctx } = boss(0, 20);
        zm.blast(0, 20, 7, ctx(), emptyReport());
        expect(o.state).toBe('chase');
        let shots = 0;
        while (o.state !== 'dying' && shots < 999) { zm.shoot(i, 0, 0, ctx(), emptyReport()); shots++; }
        expect(shots).toBe(b.health - b.blastDamage);
    });

    it('cannot be run over: ramming it hurts both and throws the truck back', () => {
        const { zm, o, ctx } = boss(0, 2.6);
        const r = zm.update(1 / 60, ctx(0, 20));
        expect(r.kills.length).toBe(0);
        expect(r.damage).toBeGreaterThan(0.05);
        expect(r.shoves[0].vz).toBeLessThan(-20);
        expect(o.hp).toBeLessThan(b.health);
        expect(zm.update(1 / 60, ctx(0, 20)).shoves.length).toBe(0); // not again next frame
    });

    it('smashes a parked truck, but misses one that drives off during the wind-up', () => {
        const swing = (carZ: number) => {
            const { zm, ctx } = boss(0, 3.4);
            let damage = 0, slams = 0, roars = 0;
            for (let t = 0; t < 80; t++) {
                const c = ctx();
                if (t > 20) c.car.z = carZ;
                const r = zm.update(1 / 60, c);
                damage += r.damage; slams += r.slams.length; roars += r.voices.filter((v) => v.kind === 'attack').length;
            }
            return { damage, slams, roars };
        };
        const parked = swing(0);
        expect(parked.slams).toBe(1);
        expect(parked.roars).toBe(1);
        expect(parked.damage).toBeCloseTo(b.slamDamage);
        expect(swing(-6).damage).toBe(0);
    });
});

describe('multiplayer horde', () => {
    it('a zombie goes for the nearest car, and a friend running it down gets the kill and the dent', () => {
        const { zm, pool, put, ctx } = setup();
        const z = put('runner', 100, 2.5, 'chase');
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
        const z = put('runner', 100, 20, 'chase');
        const friend = { x: 100, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
        for (let i = 0; i < 180; i++) zm.update(1 / 60, { ...ctx(), night: 1, others: [friend] });
        expect(pool[z].z).toBeLessThan(15); // turned round and walked towards (100, 0)
        expect(Math.abs(Number(pool[z].x) - 100)).toBeLessThan(1);
    });

    it('a guest mirrors the host from snapshots, and drops zombies the host no longer sends', () => {
        const host = setup(), guest = setup();
        const a = host.put('walker', 5, 10, 'wander');
        host.put('runner', 500, 500, 'wander'); // out of the guest's range
        const id = (v: number) => v;
        const snap = host.zm.snapshot(0, 0, 160, id, id);
        guest.zm.applySnapshot(snap, id, id, 0.1);
        expect(guest.pool[a].alive).toBe(true);
        expect(guest.pool[a].type).toBe('walker');
        expect(guest.pool.filter((p) => p.alive)).toHaveLength(1);
        expect(guest.zm.sameZombie(a, host.zm.genOf(a))).toBe(true);
        // It walks on; the guest glides after it.
        host.pool[a].x = 7;
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        for (let i = 0; i < 60; i++) guest.zm.mirror(1 / 60, new THREE.Vector3());
        expect(guest.pool[a].x).toBeCloseTo(7, 1);
        // Gone on the host → gone on the guest.
        host.pool[a].alive = false;
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        expect(guest.pool[a].alive).toBe(false);
    });

    it('a guest who becomes host takes over the zombies where they stand, and they come for it', () => {
        const host = setup(), guest = setup();
        const a = host.put('runner', 0, 30, 'chase');
        const id = (v: number) => v;
        guest.zm.applySnapshot(host.zm.snapshot(0, 0, 160, id, id), id, id, 0.1);
        const oldGen = guest.zm.genOf(a);
        guest.zm.adoptMirrored(1); // night: they chase
        expect(guest.pool[a].alive).toBe(true);
        expect(guest.pool[a].x).toBe(0);
        expect(guest.pool[a].z).toBe(30);
        expect(guest.zm.genOf(a)).not.toBe(oldGen); // the other screens see it as new
        // Now it runs on this machine: it heads for our truck at the origin.
        for (let i = 0; i < 120; i++) guest.zm.update(1 / 60, { ...guest.ctx(), night: 1 });
        expect(Number(guest.pool[a].z)).toBeLessThan(25);
    });
});

describe('multiplayer horde: two trucks side by side', () => {
    it('a zombie clawing one truck keeps clawing when a friend parks next to it', () => {
        const { zm, pool, put, ctx } = setup();
        // Right in front of the local truck's bumper; the friend is parked 6 m to the side.
        const z = put('runner', 0, 2.9, 'chase');
        const friend = { x: 6, y: 0, z: 0, yaw: 0, vx: 0, vz: 0 };
        let damage = 0, attacking = 0;
        for (let i = 0; i < 120; i++) {
            const r = zm.update(1 / 60, { ...ctx(), night: 1, others: [friend] });
            damage += r.damage;
            if (pool[z].state === 'attack') attacking++;
            expect(r.others[0].damage).toBe(0); // the friend isn't the one being clawed
        }
        expect(attacking).toBeGreaterThan(100);
        expect(damage).toBeCloseTo(GameplayConfig.zombies.attackDamagePerSecond * GameplayConfig.zombieTypes.runner.clawMultiplier * attacking / 60, 3);
    });
});

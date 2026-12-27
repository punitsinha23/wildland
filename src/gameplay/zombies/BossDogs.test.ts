import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { ZombieManager, emptyReport, type ZombieContext, type ZombieReport, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { ZombieRenderer } from '@/gameplay/zombies/ZombieRenderer';
import { GameplayConfig } from '@/config/GameplayConfig';
import { OnFootConfig } from '@/config/OnFootConfig';

const B = GameplayConfig.zombies.boss, D = GameplayConfig.zombies.dogs;

/** Stands in for a kind's model, so it can spawn (nothing is drawn). */
function fakeRenderer(height: number): ZombieRenderer {
    return {
        capacity: 99, set: () => {}, commit: () => {}, duration: () => 1, pace: () => undefined, steps: () => [0.25, 0.75],
        headAt: (_c: unknown, _t: unknown, _g: unknown, out: THREE.Vector3) => out.set(0, height - 0.18, 0),
    } as unknown as ZombieRenderer;
}

type Z = Record<string, unknown> & { alive: boolean; type: ZombieType; state: string; hp: number; act: string; x: number; z: number };

/** Flat ground, dog and boss "models", spawning on (only those two can come). `tunnel`: the car is in a tunnel. */
function setup(tunnel = false) {
    const zm = new ZombieManager(new THREE.Scene(), {}, {
        height: () => 0, slope: () => 0,
        tunnelAt: tunnel ? () => ({ floor: -1 } as never) : undefined,
    }, 7);
    const renderers = (zm as unknown as { renderers: Map<ZombieType, ZombieRenderer> }).renderers;
    renderers.set('dog', fakeRenderer(0.84));
    renderers.set('boss', fakeRenderer(2.6));
    const pool = (zm as unknown as { pool: Z[] }).pool;
    const place = (zm as unknown as { place: (z: Z, t: ZombieType, x: number, y: number, zz: number, s: string) => void }).place.bind(zm);
    const put = (type: ZombieType, x: number, z: number, state = 'chase') => {
        const o = pool.find((p) => !p.alive)!;
        place(o, type, x, 0, z, state);
        Object.assign(o, { voiceTimer: 99, thinkTimer: 99 });
        return o;
    };
    const ctx = (night = 1, nights = 1): ZombieContext => ({
        car: new THREE.Vector3(0, 0, 0), carYaw: 0, carVX: 0, carVZ: 0, viewYaw: 0, night, runTime: 0, nights,
        onFoot: true, toWorldX: (x) => x, toWorldZ: (z) => z,
    });
    const alive = (t: ZombieType) => pool.filter((p) => p.alive && p.type === t && p.state !== 'dying');
    /** Run for `seconds`, gathering every report. */
    const run = (seconds: number, c: ZombieContext, dt = 0.05): ZombieReport[] => {
        const out: ZombieReport[] = [];
        for (let t = 0; t < seconds; t += dt) out.push(zm.update(dt, c));
        return out;
    };
    return { zm, pool, put, ctx, alive, run };
}

describe('dogs and the boss: when they come', () => {
    it('neither by day', () => {
        const { alive, run, ctx } = setup();
        run(200, ctx(0, 3), 0.25);
        expect(alive('dog').length + alive('boss').length).toBe(0);
    });

    it('dogs from the first night, in small packs, one at a time, with a rest between', () => {
        const { alive, run, ctx, zm } = setup();
        // The boss comes the first night too, and its slam would throw the dogs: leave it out here.
        (zm as unknown as { renderers: Map<ZombieType, ZombieRenderer> }).renderers.delete('boss');
        const reports = run(260, ctx(1, 0), 0.1);
        const dogs = alive('dog');
        const packs = new Map<unknown, number>();
        for (const d of dogs) packs.set(d.pack, (packs.get(d.pack) ?? 0) + 1);
        expect(packs.size).toBeGreaterThan(0);
        expect(packs.size).toBeLessThanOrEqual(D.maxPacks);
        for (const n of packs.values()) { expect(n).toBeGreaterThanOrEqual(D.packMin); expect(n).toBeLessThanOrEqual(D.packMax); }
        expect(reports.some((r) => r.voices.some((v) => v.kind === 'howl'))).toBe(true);
        expect(reports.filter((r) => r.arrivals.some((a) => a.type === 'dog')).length).toBe(1); // the first is still about: no more come
        expect(dogs.length).toBeLessThanOrEqual(3);
    });

    it('the boss from the first night, once, after a while; one at a time; not again that night once killed', () => {
        const { alive, run, ctx, zm, pool } = setup();
        const c = ctx(1, 0);
        run(B.delay - 5, c, 0.25);
        expect(alive('boss').length).toBe(0);
        const reports = run(15, c, 0.25);
        expect(alive('boss').length).toBe(1);
        expect(reports.filter((r) => r.arrivals.some((a) => a.type === 'boss')).length).toBe(1);
        run(60, c, 0.25);
        expect(pool.filter((p) => p.alive && p.type === 'boss').length).toBe(1);
        // Kill it: no other comes that night; the next night one does.
        const boss = alive('boss')[0];
        const report = emptyReport();
        for (let i = 0; i < B.hp; i++) zm.shoot(pool.indexOf(boss), 0, 0, c, report);
        expect(report.kills.filter((k) => k.type === 'boss').length).toBe(1);
        run(B.delay + 20, c, 0.25);
        expect(alive('boss').length).toBe(0);
        run(1, ctx(0, 1), 0.25); // dawn
        run(B.delay + 10, ctx(1, 1), 0.25);
        expect(alive('boss').length).toBe(1);
    });

    it('neither while you are in a tunnel', () => {
        const { alive, run, ctx } = setup(true);
        run(B.delay + 30, ctx(1, 3), 0.25);
        expect(alive('dog').length + alive('boss').length).toBe(0);
    });
});

describe('the boss', () => {
    it('walks your way until it spots you, then runs at you and keeps running, slower than you run', () => {
        const { put, run, ctx, pool } = setup();
        const c = ctx(1, 1), T = GameplayConfig.zombieTypes.boss;
        const boss = put('boss', 0, T.noticeNight + 15, 'wander');
        Object.assign(boss, { cdCall: 99, cdCharge: 99, cdSlam: 99 }); // no roars or charges here
        const start = boss.z;
        run(2, c, 0.05);
        expect(boss.state).toBe('wander');
        expect(boss.z).toBeLessThan(start - 1); // coming closer, walking
        expect(pool.find((p) => p === boss)!.clip).toBe('walk');
        run(16, c, 0.05); // close enough now
        expect(boss.state).toBe('chase');
        expect(boss.clip).toBe('sprint');
        expect(boss.speed as number).toBeGreaterThan(T.walkSpeed * 2);
        expect(B.runSpeed * B.enragedSpeed).toBeLessThan(OnFootConfig.runSpeed);
        boss.z = 6; // right by you: still running, no slowing to a walk
        run(0.5, c, 0.05);
        expect(boss.clip).toBe('sprint');
    });

    it('shakes the ground with every step: lightly walking, harder running; not when dead', () => {
        const { put, run, ctx } = setup();
        const c = ctx(1, 1);
        const boss = put('boss', 0, 60, 'wander');
        Object.assign(boss, { cdCall: 99, cdCharge: 99, cdSlam: 99 });
        const walking = run(3, c, 0.02).flatMap((r) => r.stomps);
        expect(walking.length).toBeGreaterThan(1);
        expect(walking.every((s) => s.power < 1)).toBe(true);
        Object.assign(boss, { state: 'chase' });
        const running = run(3, c, 0.02).flatMap((r) => r.stomps).filter((s) => s.power === 1);
        expect(running.length).toBeGreaterThan(4);
        Object.assign(boss, { state: 'dying' });
        expect(run(2, c, 0.02).flatMap((r) => r.stomps).length).toBe(0);
    });

    it('takes its full health in bullets; a headshot counts more but never kills it outright; a grenade hurts but does not', () => {
        const { zm, put, ctx } = setup();
        const c = ctx();
        const boss = put('boss', 0, 10);
        const i = (zm as unknown as { pool: unknown[] }).pool.indexOf(boss);
        zm.shoot(i, 0, 0, c, emptyReport(), true);
        expect(boss.hp).toBe(B.hp - B.headshot);
        expect(boss.headless).toBe(false);
        zm.blast(0, 10, GameplayConfig.explosions.radius, c, emptyReport());
        expect(boss.state).not.toBe('dying');
        expect(boss.hp).toBeLessThan(B.hp - B.headshot);
        let shots = 0;
        while (boss.state !== 'dying' && shots < 100) { zm.shoot(i, 0, 0, c, emptyReport()); shots++; }
        expect(boss.state).toBe('dying');
        expect(shots).toBeGreaterThan(10);
    });

    it('is too heavy to run over: the truck comes off worse and nearly stops', () => {
        const { zm, put, ctx } = setup();
        const boss = put('boss', 0, 2.6);
        Object.assign(boss, { cdCall: 99, cdCharge: 99, cdSlam: 99 });
        const r = zm.update(0.016, { ...ctx(), onFoot: false, carVZ: 20 });
        expect(boss.state).not.toBe('dying');
        expect(boss.hp).toBeLessThan(B.hp);
        expect(r.slowdown).toBeGreaterThanOrEqual(B.ramSlowdown);
        expect(r.damage).toBeGreaterThan(0);
        expect(r.kills.length).toBe(0);
    });

    it('roars before it charges: stand still and it hits you; step aside once it\'s coming and it runs past, dazed', () => {
        for (const dodge of [false, true]) {
            const { zm, put, ctx } = setup();
            const boss = put('boss', 0, 16);
            Object.assign(boss, { cdCall: 99, cdSlam: 99, cdCharge: 0, yaw: Math.PI });
            const c = ctx();
            zm.spawning = false;
            let roared = false, blows = 0, dazed = false;
            for (let t = 0; t < 6; t += 0.02) {
                const r = zm.update(0.02, c);
                if (boss.act === 'windup') roared ||= r.voices.some((v) => v.kind === 'roar') || roared;
                // It charges in a straight line: the dodger steps sideways (at a walk) once it's coming.
                if (dodge && boss.act === 'charge') c.car.x += 3.6 * 0.02;
                blows += r.blows.length;
                if (boss.act === 'daze') dazed = true;
            }
            expect(roared).toBe(true);
            if (dodge) { expect(blows).toBe(0); expect(dazed).toBe(true); }
            else expect(blows).toBe(1);
            expect(boss.cdCharge).toBeGreaterThan(0); // and it won't do it again for a while
        }
    });

    it('slams the ground next to you after raising its arms, and throws the zombies there (nobody\'s kill)', () => {
        const { zm, put, ctx } = setup();
        const boss = put('boss', 0, 2.5);
        Object.assign(boss, { cdCall: 99, cdCharge: 99, cdSlam: 0 });
        const woman = put('woman', 1.5, 3);
        zm.spawning = false;
        const reports: ZombieReport[] = [];
        for (let t = 0; t < B.slamWindup + 0.3; t += 0.02) reports.push(zm.update(0.02, ctx()));
        const first = reports.findIndex((r) => r.blows.length > 0);
        expect(first).toBeGreaterThan(B.slamWindup / 0.02 - 3); // not before the wind-up
        expect(reports[first].blows[0].damage).toBe(B.slamDamage);
        expect(reports.flatMap((r) => r.quakes).length).toBe(1);
        expect(woman.state).toBe('dying');
        expect(reports.flatMap((r) => r.kills).every((k) => k.byBoss)).toBe(true);
    });

    it('its roar calls the zombies around it after you', () => {
        const { zm, put, ctx } = setup();
        put('boss', 0, 30);
        const far = put('woman', 40, 60, 'wander'), out = put('woman', 0, 30 + B.callRadius + 20, 'wander');
        Object.assign(far, { calm: 99 }); Object.assign(out, { calm: 99 });
        zm.spawning = false;
        for (let t = 0; t < 1.5; t += 0.05) zm.update(0.05, ctx(0.6));
        expect(far.state).toBe('chase');
        expect(out.state).toBe('wander');
    });

    it('gives up on you beyond its range, and leaves at dawn', () => {
        for (const [d, night] of [[B.giveUp + 10, 1], [30, 0]] as const) {
            const { zm, put, ctx } = setup();
            const boss = put('boss', 0, d);
            Object.assign(boss, { cdCall: 99, cdCharge: 99 });
            zm.spawning = false;
            for (let t = 0; t < 0.5; t += 0.05) zm.update(0.05, ctx(night)); // far ones think every 4th frame
            expect(boss.state).toBe('wander');
        }
    });

    it('its health reaches a guest, for the bar', () => {
        const { zm, put, ctx } = setup();
        const boss = put('boss', 0, 20);
        boss.hp = B.hp / 2;
        const guest = setup().zm;
        guest.applySnapshot(zm.snapshot(0, 0, 100, (x) => x, (z) => z), (x) => x, (z) => z, 0.1);
        expect(guest.bossStatus(0, 0, 100)?.hp).toBeCloseTo(0.5, 2);
        expect(zm.bossStatus(0, 0, 100)?.hp).toBeCloseTo(0.5, 2);
        expect(zm.bossStatus(0, 0, 10)).toBeNull();
        void ctx;
    });
});

describe('multiplayer', () => {
    it('a friend on foot is bitten and hit by the boss too (as health, sent to them)', () => {
        const { zm, put, ctx } = setup();
        const friend = { x: 0, y: 0, z: 60, yaw: 0, vx: 0, vz: 0, foot: true };
        put('dog', 0, 57);
        const boss = put('boss', 2, 62);
        Object.assign(boss, { cdCall: 99, cdCharge: 99, cdSlam: 0 });
        zm.spawning = false;
        let foot = 0;
        for (let t = 0; t < 4; t += 0.02) foot += zm.update(0.02, { ...ctx(), others: [friend] }).others[0].foot ?? 0;
        expect(foot).toBeGreaterThanOrEqual(B.slamDamage + D.bite);
    });

    it('a guest hears the boss roar when the host\'s boss starts roaring', () => {
        const host = setup(), guest = setup().zm;
        const boss = host.put('boss', 0, 20);
        Object.assign(boss, { cdCall: 0, cdCharge: 99, cdSlam: 99 });
        host.zm.spawning = false;
        const sync = () => guest.applySnapshot(host.zm.snapshot(0, 0, 100, (x) => x, (z) => z), (x) => x, (z) => z, 0.1);
        sync();
        host.zm.update(0.05, host.ctx());
        expect(boss.clip).toBe('roar');
        sync();
        const heard = guest.mirror(0.05, new THREE.Vector3()).voices.filter((v) => v.kind === 'roar').length;
        expect(heard).toBe(1);
        expect(guest.mirror(0.05, new THREE.Vector3()).voices.filter((v) => v.kind === 'roar').length).toBe(0); // once
    });
});

describe('dogs', () => {
    it('one bullet kills a dog, and so does a slow truck', () => {
        const { zm, put, ctx, pool } = setup();
        const a = put('dog', 0, 10);
        zm.shoot(pool.indexOf(a), 0, 0, ctx(), emptyReport());
        expect(a.state).toBe('dying');
        const b = put('dog', 0, 2.2);
        zm.spawning = false;
        zm.update(0.016, { ...ctx(), onFoot: false, carVZ: D.killSpeed + 1 });
        expect(b.state).toBe('dying');
    });

    it('bite you on foot now and then (never grab), backing off between bites', () => {
        const { zm, put, ctx } = setup();
        put('dog', 3, 0); put('dog', -3, 0); put('dog', 0, -3);
        zm.spawning = false;
        let bites = 0, attackers = 0;
        const seconds = 10;
        for (let t = 0; t < seconds; t += 0.02) { const r = zm.update(0.02, ctx()); bites += r.bites; attackers += r.attackers; }
        expect(attackers).toBe(0);
        expect(bites).toBeGreaterThan(0);
        // At most one bite each per `biteEvery` (± its jitter): dangerous, not instant death.
        expect(bites / D.bite).toBeLessThanOrEqual(3 * Math.ceil(seconds / (D.biteEvery * 0.8)) + 3);
    });

    it('can\'t reach you up in a watchtower: no bites, no blows', () => {
        const { zm, put, ctx } = setup();
        put('dog', 1, 0); put('dog', -1, 0); put('boss', 0, 1.5);
        zm.spawning = false;
        // On foot, `car` is the middle of the body: the cabin floor is 3 m up.
        const up = { ...ctx(), car: new THREE.Vector3(0, 3.06 + OnFootConfig.height / 2, 0) };
        let bites = 0, blows = 0;
        for (let t = 0; t < 10; t += 0.02) { const r = zm.update(0.02, up); bites += r.bites; blows += r.blows.length; }
        expect(bites).toBe(0);
        expect(blows).toBe(0);
    });
});

import { describe, expect, it } from 'vitest';
import { cleanCode, cleanName, packCar, readTrade, unpackCar, type CarState, type FootState } from '@/net/Protocol';
import { emptyCar, INTERP_DELAY_MS, MAX_EXTRAPOLATE_MS, SnapshotBuffer } from '@/net/SnapshotBuffer';

const car = (x: number, vx = 0): CarState => ({ ...emptyCar(), x, vx });

describe('protocol', () => {
    it('packs and unpacks a car', () => {
        const c: CarState = { x: 1234.567, y: 12.3, z: -98.76, qx: 0, qy: 0.7071, qz: 0, qw: 0.7071, vx: 3, vy: 0, vz: -4, steer: 0.2, speed: 5, health: 0.5 };
        const back = unpackCar(JSON.parse(JSON.stringify(packCar(c))));
        expect(back).not.toBeNull();
        expect(back!.x).toBeCloseTo(c.x, 1);
        expect(back!.qy).toBeCloseTo(c.qy, 3);
        expect(back!.health).toBe(0.5);
        expect(unpackCar([1, 2, 3])).toBeNull();
        expect(unpackCar([...packCar(c).slice(0, 12), Number.NaN])).toBeNull();
    });

    it('cleans names and codes', () => {
        expect(cleanName('  Ann   the\tBrave  ')).toBe('Ann the Brave');
        expect(cleanName('<b>x</b>')).toBe('bx/b');
        expect(cleanName('a'.repeat(40))).toHaveLength(16);
        expect(cleanCode(' abcd ')).toBe('ABCD');
        expect(cleanCode('AB1D')).toBeNull();
        expect(cleanCode('ABCDE')).toBeNull();
    });
});

describe('snapshot interpolation', () => {
    it('draws the car between snapshots, a little in the past', () => {
        const b = new SnapshotBuffer();
        const lag = 5000; // their clock is 5 s behind ours: doesn't matter
        for (let i = 0; i <= 10; i++) b.push(i * 50, car(i), i * 50 + lag + 40);
        const out = emptyCar();
        // Newest is x=10 at their t=500; drawn INTERP_DELAY_MS behind it.
        expect(b.sample(500 + lag + 40, out)).toBe(true);
        expect(out.x).toBeCloseTo((500 - INTERP_DELAY_MS) / 50, 1);
    });

    it('knows where the car is now, not just where it\'s drawn: the newest snapshot, carried on', () => {
        const b = new SnapshotBuffer();
        const lag = 5000;
        for (let i = 0; i <= 10; i++) b.push(i * 50, { ...car(i), vx: 20 }, i * 50 + lag + 40);
        const drawn = emptyCar(), now = emptyCar();
        b.sample(500 + lag + 40 + 30, drawn);
        expect(b.newest(500 + lag + 40 + 30, now)).toBe(true);
        expect(now.x).toBeCloseTo(10 + 20 * 0.03, 2); // 30 ms on from the newest at 20 m/s
        expect(now.x).toBeGreaterThan(drawn.x + 1);
    });

    it('rides out jitter without going backwards', () => {
        const b = new SnapshotBuffer();
        const out = emptyCar();
        let lastX = -1;
        for (let i = 0; i < 40; i++) {
            const jitter = (i * 37) % 60; // 0..59 ms late
            b.push(i * 50, car(i), i * 50 + 30 + jitter);
            b.sample(i * 50 + 30 + jitter, out);
            expect(out.x).toBeGreaterThanOrEqual(lastX - 1e-9);
            lastX = out.x;
        }
    });

    it('keeps going briefly when packets stop, then holds', () => {
        const b = new SnapshotBuffer();
        for (let i = 0; i <= 4; i++) b.push(i * 50, car(i * 0.5, 10), i * 50);
        const out = emptyCar();
        b.sample(200 + INTERP_DELAY_MS + 100, out);
        expect(out.x).toBeCloseTo(2 + 10 * 0.1, 3);
        b.sample(200 + INTERP_DELAY_MS + 5000, out);
        expect(out.x).toBeCloseTo(2 + 10 * MAX_EXTRAPOLATE_MS / 1000, 3);
    });

    it('keeps the short delay on a clean connection', () => {
        const b = new SnapshotBuffer(), out = emptyCar();
        for (let i = 0; i < 100; i++) { b.push(i * 50, car(i), i * 50 + 40 + (i % 2) * 5); b.sample(i * 50 + 45, out); }
        expect(b.targetDelay).toBe(INTERP_DELAY_MS);
    });

    it('draws further behind on a bumpy connection, smoothly, instead of guessing ahead', () => {
        // 20 updates a second, most quick, some held up 60–180 ms (TCP head-of-line blocking).
        const b = new SnapshotBuffer(), out = emptyCar();
        const arrivals: { at: number; i: number }[] = [];
        for (let i = 0; i < 400; i++) arrivals.push({ at: i * 50 + 40 + (i % 7 === 3 ? 60 + (i * 53) % 120 : (i * 13) % 20), i });
        arrivals.sort((a, b) => a.at - b.at);
        let next = 0, guessed = 0, frames = 0, lastX = -Infinity, maxStep = 0;
        for (let now = 0; now < 400 * 50; now += 16.7) {
            while (next < arrivals.length && arrivals[next].at <= now) { const { i } = arrivals[next++]; b.push(i * 50, car(i * 0.5, 10), arrivals[next - 1].at); }
            if (!b.sample(now, out)) continue;
            if (now > 5000) {
                frames++;
                if (b.latest && out.x > b.latest.x + 1e-9) guessed++;
                maxStep = Math.max(maxStep, out.x - lastX);
                expect(out.x).toBeGreaterThanOrEqual(lastX - 1e-9);
            }
            lastX = out.x;
        }
        expect(b.targetDelay).toBeGreaterThan(INTERP_DELAY_MS);
        expect(guessed / frames).toBeLessThan(0.02);
        expect(maxStep).toBeLessThan(0.167 * 1.15 + 1e-6); // 10 m/s × 16.7 ms, at most ~10 % faster while catching up
    });

    it('ignores old and duplicate snapshots', () => {
        const b = new SnapshotBuffer();
        b.push(100, car(1), 100);
        b.push(100, car(99), 101);
        b.push(50, car(-99), 102);
        expect(b.latest!.x).toBe(1);
    });
});

describe('a paused friend', () => {
    it('stays perfectly still between slow updates when it says it is not moving', () => {
        const b = new SnapshotBuffer();
        const out = emptyCar();
        const xs = new Set<number>();
        // 4 updates a second, a little jittery, the car parked at x = 50 with zero velocity.
        for (let i = 0; i < 20; i++) {
            const sent = i * 250;
            b.push(sent, car(50, 0), sent + 40 + (i % 3) * 25);
            for (let f = 0; f < 15; f++) {
                b.sample(sent + 40 + f * 16.7, out);
                xs.add(Math.round(out.x * 1000) / 1000);
            }
        }
        expect([...xs]).toEqual([50]);
    });

    it('(the old bug) a stale velocity made it run ahead and snap back', () => {
        const b = new SnapshotBuffer();
        const out = emptyCar();
        let min = Infinity, max = -Infinity;
        for (let i = 0; i < 20; i++) {
            const sent = i * 250;
            b.push(sent, car(50, 8), sent + 40); // parked, but still reporting 8 m/s
            for (let f = 0; f < 15; f++) {
                b.sample(sent + 40 + f * 16.7, out);
                min = Math.min(min, out.x); max = Math.max(max, out.x);
            }
        }
        expect(max - min).toBeGreaterThan(0.5); // metres of jitter: why paused cars now send zero velocity
    });
});

describe('sharing cars', () => {
    it('a passenger says whose car they are in', () => {
        const foot: FootState = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, vx: 0, vz: 0, grounded: true, aiming: false, dead: false, safe: true, gun: 0, reload: -1, shots: 0, throws: 0, ride: 3 };
        expect(unpackCar(packCar({ ...emptyCar(), foot }))!.foot).toEqual(foot);
    });
    it('a player up in a watchtower says whether its door is open', () => {
        const foot: FootState = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, vx: 0, vz: 0, grounded: true, aiming: false, dead: false, doorOpen: true, gun: 0, reload: -1, shots: 0, throws: 0, stance: 'crouch' };
        expect(unpackCar(packCar({ ...emptyCar(), foot }))!.foot).toEqual(foot);
    });
    it('how a player on foot is standing, sliding too, arrives as it was', () => {
        for (const stance of ['crouch', 'prone', 'slide'] as const) {
            const foot: FootState = { x: 1, y: 2, z: 3, yaw: 0, pitch: 0, vx: 0, vz: 0, grounded: true, aiming: false, dead: false, gun: 0, reload: -1, shots: 0, throws: 0, stance };
            expect(unpackCar(packCar({ ...emptyCar(), foot }))!.foot).toEqual(foot);
        }
    });
    it('a traded car arrives whole, and a garbled one not at all', () => {
        const car = { v: 'drifter', p: [1, 2, 3], q: [0, 0, 0, 1], h: 0.5, f: 0.25 };
        expect(readTrade(JSON.parse(JSON.stringify(car)))).toEqual(car);
        expect(readTrade({ ...car, h: 7 })!.h).toBe(1);
        for (const bad of [null, {}, { ...car, p: [1, 2] }, { ...car, q: [0, 0, 0, 'x'] }, { ...car, f: null }]) expect(readTrade(bad)).toBeNull();
    });
    it('after a trade it is drawn where the new car is, not on the way there', () => {
        const b = new SnapshotBuffer(), out = emptyCar();
        for (let i = 0; i < 10; i++) b.push(i * 50, car(0), i * 50);
        b.clear();
        b.push(500, car(8), 500);
        expect(b.sample(510, out)).toBe(true);
        expect(out.x).toBe(8);
    });
});

describe('a friend on foot', () => {
    const foot = (over: Partial<FootState> = {}): FootState => ({
        x: 1, y: 2, z: 3, yaw: 0, pitch: 0.1, vx: 2, vz: 0, grounded: true, aiming: false, dead: false, gun: 1, reload: -1, shots: 4, throws: 2, ...over,
    });
    it('survives the trip, and a driver has none', () => {
        const f = foot({ aiming: true, gun: 2, reload: 0.5 });
        expect(unpackCar(packCar({ ...emptyCar(), foot: f }))!.foot).toEqual(f);
        expect(unpackCar(packCar({ ...emptyCar(), foot: foot({ dead: true, grounded: false }) }))!.foot).toMatchObject({ dead: true, grounded: false, aiming: false });
        expect(unpackCar(packCar(emptyCar()))!.foot).toBeNull();
    });
    it('moves smoothly between two states and turns the short way round', () => {
        const b = new SnapshotBuffer(), out = emptyCar();
        b.push(0, { ...emptyCar(), foot: foot({ x: 0, yaw: 3.1 }) }, 0);
        b.push(100, { ...emptyCar(), foot: foot({ x: 2, yaw: -3.1 }) }, 100);
        b.sample(50 + INTERP_DELAY_MS, out);
        expect(out.foot!.x).toBeCloseTo(1);
        expect(Math.cos(out.foot!.yaw)).toBeCloseTo(-1, 2);
    });
    it('is gone once they get back in', () => {
        const b = new SnapshotBuffer(), out = emptyCar();
        b.push(0, { ...emptyCar(), foot: foot() }, 0);
        b.push(100, emptyCar(), 100);
        b.sample(100 + INTERP_DELAY_MS, out);
        expect(out.foot).toBeNull();
    });
});

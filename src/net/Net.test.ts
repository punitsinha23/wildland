import { describe, expect, it } from 'vitest';
import { cleanCode, cleanName, packCar, unpackCar, type CarState } from '@/net/Protocol';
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

    it('ignores old and duplicate snapshots', () => {
        const b = new SnapshotBuffer();
        b.push(100, car(1), 100);
        b.push(100, car(99), 101);
        b.push(50, car(-99), 102);
        expect(b.latest!.x).toBe(1);
    });
});

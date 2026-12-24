import { describe, expect, it } from 'vitest';
import { RespawnConfig, respawnSpot } from '@/gameplay/revive/Respawn';

const died = { x: 1000, z: 1000 };
const anywhere = () => true;
const away = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

describe('multiplayer respawn', () => {
    it('comes back a bit away from the horde, and is left alone for 10 to 15 seconds', () => {
        const horde = Array.from({ length: 20 }, (_, i) => ({ x: 1000 + (i % 5) * 4, z: 1000 + i }));
        const p = respawnSpot(died, [], horde, anywhere)!;
        expect(away(p, died)).toBeCloseTo(RespawnConfig.distances[0]);
        for (const z of horde) expect(away(p, z)).toBeGreaterThanOrEqual(RespawnConfig.clear);
        expect(RespawnConfig.shield).toBeGreaterThanOrEqual(10);
        expect(RespawnConfig.shield).toBeLessThanOrEqual(15);
    });

    it('goes further out when the horde is spread wide', () => {
        const ring = Array.from({ length: 24 }, (_, i) => ({ x: 1000 + Math.sin(i / 24 * Math.PI * 2) * 60, z: 1000 + Math.cos(i / 24 * Math.PI * 2) * 60 }));
        const p = respawnSpot(died, [], ring, anywhere)!;
        for (const z of ring) expect(away(p, z)).toBeGreaterThanOrEqual(RespawnConfig.clear);
    });

    it('picks the side of the nearest friend still alive', () => {
        const friends = [
            { x: 1000, z: 5000, yaw: 0, health: 1 },  // far
            { x: 1000, z: 800, yaw: 0, health: 0 },   // near, but dead
            { x: 1400, z: 1000, yaw: 0, health: 1 },  // the one
        ];
        expect(respawnSpot(died, friends, [], anywhere)!.x).toBeGreaterThan(1050);
    });

    it('only where there is room; nowhere at all: none', () => {
        expect(respawnSpot(died, [], [], (x) => x < 1000)!.x).toBeLessThan(1000);
        expect(respawnSpot(died, [], [], () => false)).toBeNull();
    });
});

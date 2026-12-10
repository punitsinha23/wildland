import { describe, expect, it } from 'vitest';
import { RespawnConfig, respawnPoint, reviveStats } from '@/gameplay/Respawn';
import { newRunStats } from '@/gameplay/RunStats';

describe('multiplayer respawn', () => {
    const wreck = { x: 1000, z: 1000, yaw: 1 };

    it('comes back where it went down when nobody is about', () => {
        expect(respawnPoint(wreck, [])).toEqual(wreck);
    });

    it('comes back just behind the nearest friend who is still driving, facing their way', () => {
        const friends = [
            { x: 5000, z: 5000, yaw: 0, health: 1 },     // far
            { x: 1100, z: 1000, yaw: 0, health: 0 },     // near, but wrecked too
            { x: 1200, z: 1000, yaw: 0, health: 0.4 },   // the one
        ];
        const p = respawnPoint(wreck, friends);
        expect(p.yaw).toBe(0);
        // Facing +Z, so "behind" is −Z.
        expect(p.z).toBeCloseTo(1000 - RespawnConfig.behind);
        expect(Math.abs(p.x - 1200)).toBeCloseTo(RespawnConfig.aside);
    });

    it('everyone wrecked: back where it went down', () => {
        expect(respawnPoint(wreck, [{ x: 0, z: 0, yaw: 0, health: 0 }])).toEqual(wreck);
    });

    it('patches the truck up but keeps what was earned', () => {
        const s = { ...newRunStats(), health: 0, fuel: 0.8, coins: 120, kills: 33, distance: 4200, time: 900, nights: 2 };
        reviveStats(s);
        expect(s.health).toBe(RespawnConfig.health);
        expect(s.fuel).toBe(0.8); // a fuller tank is kept
        expect(s).toMatchObject({ coins: 120, kills: 33, distance: 4200, time: 900, nights: 2 });
        s.fuel = 0;
        reviveStats(s);
        expect(s.fuel).toBe(RespawnConfig.fuel);
    });
});

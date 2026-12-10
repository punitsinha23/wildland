import { describe, expect, it } from 'vitest';
import { blastDamage, killCredit, pvpRespawnPoint, PvpConfig, ramDamage, ramming } from '@/gameplay/Pvp';

describe('PvP', () => {
    it('blasts hurt most at the centre and nothing past the edge', () => {
        expect(blastDamage(0, 8)).toBeCloseTo(PvpConfig.blastDamage);
        expect(blastDamage(4, 8)).toBeCloseTo(PvpConfig.blastDamage / 2);
        expect(blastDamage(8, 8)).toBe(0);
        expect(blastDamage(20, 8)).toBe(0);
    });

    it('a bump is free; a hard ram hurts, up to a cap', () => {
        expect(ramDamage(PvpConfig.ramSafeSpeed)).toBe(0);
        expect(ramDamage(PvpConfig.ramSafeSpeed + 10)).toBeCloseTo(10 * PvpConfig.ramDamagePerSpeed);
        expect(ramDamage(500)).toBe(PvpConfig.ramMaxDamage);
    });

    it('exactly one of two touching cars is the rammer', () => {
        // Me at the origin driving +X at 20 m/s into a car parked 4 m away along +X.
        const me = ramming(20, 0, 0, 0, 1, 0);
        const them = ramming(0, 0, 20, 0, -1, 0); // the same crash seen from the parked car
        expect(me).toEqual({ closing: 20, iRammed: true });
        expect(them.closing).toBe(20);
        expect(them.iRammed).toBe(false);
        // Driving away from each other: no closing speed.
        expect(ramming(-5, 0, 5, 0, 1, 0).closing).toBeLessThan(0);
    });

    it('credits the kill to a recent attacker only', () => {
        const hit = { by: 3, weapon: 'Rifle', at: 100 };
        expect(killCredit(hit, 100 + PvpConfig.creditSeconds)).toBe(hit);
        expect(killCredit(hit, 100 + PvpConfig.creditSeconds + 0.1)).toBeNull();
        expect(killCredit(null, 100)).toBeNull();
    });

    it('respawns far from the fight', () => {
        const p = pvpRespawnPoint({ x: 50, z: -20, yaw: 0 }, 0.3);
        expect(Math.hypot(p.x - 50, p.z + 20)).toBeCloseTo(PvpConfig.respawnDistance);
    });
});

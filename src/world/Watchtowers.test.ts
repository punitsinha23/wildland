import { describe, it, expect } from 'vitest';
import { clearSpots, colonyTowerSpots, inCabin, towerBox, townTowerSpots, WatchtowerConfig } from '@/world/Watchtowers';
import { HighwayConfig, TownConfig } from '@/world/TerrainGenerator';
import { ColonyConfig } from '@/world/ColonyPlacement';
import type { Plot } from '@/world/TownLayout';

const plot = (u0: number, u1: number, v0: number, v1: number): Plot => ({ model: 'x', u: (u0 + u1) / 2, v: (v0 + v1) / 2, du: u1 - u0, dv: v1 - v0, facing: 1, yaw: 0 });

describe('watchtowers', () => {
    it('the town gets one at each end of the avenue, off the highway and on the flat, stairs toward the town', () => {
        const towers = clearSpots(townTowerSpots(), []);
        expect(towers.length).toBe(2);
        expect(Math.sign(towers[0].u)).toBe(-Math.sign(towers[1].u));
        for (const t of towers) {
            expect(t.facing).toBe(-Math.sign(t.u)); // the stairs run toward the middle of town
            const b = towerBox(t);
            expect(Math.min(Math.abs(b.v0), Math.abs(b.v1))).toBeGreaterThan(HighwayConfig.halfWidth);
            const far = Math.hypot(Math.max(Math.abs(b.u0), Math.abs(b.u1)), Math.max(Math.abs(b.v0), Math.abs(b.v1)));
            expect(far).toBeLessThan(TownConfig.core - 1);
        }
    });

    it('a tower moves along, or across the road, to keep clear of a building; and is left out if it can\'t', () => {
        const [first] = townTowerSpots()[0];
        const side = Math.sign(first.v), out = Math.sign(first.u);
        // A shop where the first place's stairs would be: the next place out along the avenue, same side.
        const shop = plot(out > 0 ? first.u - 8 : first.u + 3, out > 0 ? first.u - 3 : first.u + 8, first.v - 4, first.v + 4);
        const [moved] = clearSpots([townTowerSpots()[0]], [shop]);
        expect(Math.abs(moved.u)).toBeGreaterThan(Math.abs(first.u));
        expect(Math.sign(moved.v)).toBe(side);
        // That whole side of the road built up: across it.
        const [across] = clearSpots([townTowerSpots()[0]], [plot(-200, 200, side > 0 ? 8.5 : -20, side > 0 ? 20 : -8.5)]);
        expect(Math.sign(across.v)).toBe(-side);
        // Both sides built up: no tower at that end.
        expect(clearSpots([townTowerSpots()[0]], [plot(-200, 200, 8.5, 20), plot(-200, 200, -20, -8.5)]).length).toBe(0);
    });

    it('a colony gets one where its street leaves the road and one past the turning circle, inside its pad', () => {
        const towers = clearSpots(colonyTowerSpots(), []);
        expect(towers.length).toBe(2);
        const end = ColonyConfig.core - ColonyConfig.streetEndInset;
        for (const t of towers) {
            const b = towerBox(t);
            const far = Math.hypot(Math.max(Math.abs(b.u0), Math.abs(b.u1)), Math.max(Math.abs(b.v0), Math.abs(b.v1)));
            expect(far).toBeLessThan(ColonyConfig.core);
        }
        // The far one stands beyond the circle, stairs coming down toward it; the near one beside the street.
        const [near, far] = towers;
        expect(towerBox(far).u0).toBeGreaterThan(end + ColonyConfig.circleRadius);
        expect(far.facing).toBe(-1);
        expect(Math.min(Math.abs(towerBox(near).v0), Math.abs(towerBox(near).v1))).toBeGreaterThan(ColonyConfig.streetHalfWidth);
    });

    it('its stairs are no steeper than the walker can climb', () => {
        const s = WatchtowerConfig.stairs;
        const angle = Math.atan2(WatchtowerConfig.floor, s.foot - s.top) * 180 / Math.PI;
        expect(angle).toBeLessThan(48); // Walker: setMaxSlopeClimbAngle(48°)
    });

    it('knows the cabin from the stairs and from underneath', () => {
        const up = WatchtowerConfig.floor;
        expect(inCabin(0, 0, up)).toBe(true);
        expect(inCabin(0.6, 1.3, up)).toBe(false); // the top of the stairs, outside the door
        expect(inCabin(0, 0, 0)).toBe(false);
    });
});

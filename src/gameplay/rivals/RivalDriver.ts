import { RivalConfig } from '@/config/RivalConfig';
import type { ControlState } from '@/input/InputManager';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { Obstacle } from '@/world/Houses';

/** How a rival steers and works the pedals. Plain maths, so it's easy to test. */

/** The parts of the terrain that rivals need (WORLD coordinates). */
export type RivalGround = Pick<TerrainGenerator, 'sample' | 'slope' | 'isUnderwater' | 'nearestRoad' | 'groundAt' | 'normal'>;

export const MAX_SLOPE = 24; // degrees
const BLOCKED = 100;         // cost of water or a cliff
const HALF_WIDTH = 1.7;      // clearance each side (m)

/** Signed difference between two angles, −π..π. */
export function angleDiff(to: number, from: number): number {
    return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function clamp(v: number, lo: number, hi: number): number {
    return Math.max(lo, Math.min(hi, v));
}

export interface HeadingQuery {
    x: number;
    z: number;
    /** Where it's facing. */
    heading: number;
    /** Where it wants to go, or null to wander along the roads. */
    desired: number | null;
    /** Wandering: drift towards this direction. */
    drift?: number;
    /** Trees and houses near it (WORLD coordinates). */
    obstacles?: readonly Obstacle[];
}

/** Try directions either side of the one it wants and take the cheapest that isn't blocked. */
export function chooseHeading(ground: RivalGround, q: HeadingQuery): number {
    const look = RivalConfig.driving.lookAhead;
    const base = q.desired ?? q.heading;
    let best = base;
    let bestCost = Infinity;
    for (let i = -4; i <= 4; i++) {
        const heading = base + i * 0.35; // about 20 degrees
        const sin = Math.sin(heading), cos = Math.cos(heading);
        let cost = Math.abs(i) * 0.35;
        for (const d of [look * 0.4, look]) {
            const x = q.x + sin * d, z = q.z + cos * d;
            const slope = ground.slope(x, z);
            cost += slope / 40;
            if (slope > MAX_SLOPE || ground.isUnderwater(x, z)) cost += BLOCKED;
        }
        if (q.desired === null) {
            const s = ground.sample(q.x + sin * look, q.z + cos * look);
            cost -= Math.max(s.road * 2, s.trail); // roads first, then dirt trails
            if (q.drift !== undefined) cost += Math.abs(angleDiff(q.drift, heading)) * RivalConfig.driving.huntBias;
        } else {
            // Don't swerve between two equally good ways round something.
            cost += Math.abs(angleDiff(heading, q.heading)) * 0.2;
        }
        for (const o of q.obstacles ?? []) {
            const dx = o.x - q.x, dz = o.z - q.z;
            const along = dx * sin + dz * cos, across = Math.abs(dx * cos - dz * sin);
            const radius = Math.hypot(o.hx, o.hz);
            if (along > 0 && along < look + radius && across < radius + HALF_WIDTH) cost += 2 + 6 * (1 - along / (look + radius));
        }
        if (cost < bestCost) { bestCost = cost; best = heading; }
    }
    // Everything ahead is water or cliff: wander back the way it came, or (after a target) push on.
    return bestCost > BLOCKED / 2 && q.desired === null ? q.heading + Math.PI : best;
}

/** Memory for getting unstuck. */
export interface DriveState { stuck: number; reverse: number }

/** Pedals and wheel to face `targetHeading` at `wantSpeed` (m/s). Writes into `out`. */
export function drive(out: ControlState, s: DriveState, heading: number, targetHeading: number,
    speed: number, wantSpeed: number, dt: number): void {
    const cfg = RivalConfig.driving;
    const diff = angleDiff(targetHeading, heading);
    out.boost = false;
    out.handbrake = false;
    out.throttle = out.brake = 0;
    out.steer = clamp(diff * 1.6, -1, 1); // +1 = left, like the player's

    if (s.reverse > 0) {
        s.reverse -= dt;
        out.brake = 1; // from a standstill the brake drives in reverse
        out.steer = -out.steer;
        return;
    }
    if (wantSpeed < 0.5) {
        out.handbrake = true;
        if (speed > 1) out.brake = 1;
        s.stuck = 0;
        return;
    }
    // Slow down for sharp turns.
    const want = Math.max(Math.min(4, wantSpeed), wantSpeed * (1 - 0.65 * Math.min(1, Math.abs(diff) / 1.2)));
    if (speed < want) out.throttle = clamp((want - speed) / 3, 0.25, 1);
    else if (speed > want + 2) out.brake = clamp((speed - want) / 8, 0.1, 1);

    s.stuck = out.throttle > 0 && Math.abs(speed) < cfg.stuckSpeed ? s.stuck + dt : 0;
    if (s.stuck > cfg.stuckTime) {
        s.stuck = 0;
        s.reverse = cfg.reverseTime;
    }
}

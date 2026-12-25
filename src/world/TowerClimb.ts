import { WatchtowerConfig as C } from '@/world/Watchtowers';
import type { Obstacle } from '@/world/Houses';

/**
 * Where a zombie can stand on a watchtower (world/Watchtowers.ts): up the stairs, and in the cabin
 * when its door is open. Zombies have no physics bodies, so this is their floor and their walls.
 * Local coordinates are the tower's own frame: `x` across, `z` toward the foot of the stairs.
 */
export interface ClimbTower {
    /** Middle of the cabin (RENDER space), ground level, and its yaw. */
    x: number; y: number; z: number; cos: number; sin: number;
    /** Its door stands open (as this player sees it). */
    open: boolean;
    /** The stairs, which nobody on the ground can walk through (WatchtowerConfig.stairs.block). */
    ramp: Obstacle;
}
export interface Local { x: number; z: number }

/** The middle of the stairs and the doorway. */
export const STAIR_X = (C.stairs.x0 + C.stairs.x1) / 2;
export const STAIR_FOOT = C.stairs.foot;
/** Nearest a zombie gets to the shut door, from outside: at arm's length, so nothing of it comes through. */
export const DOORSTEP = C.stairs.top + 0.6;
/** Inside is this side of the door. */
const DOOR_Z = C.door.z;
/** How far a zombie's middle strays from the middle of the stairs; and its walls in the cabin. */
const LANE = 0.2, ROOM_X = 0.8, ROOM_BACK = -0.54, ROOM_FRONT = 0.35;

export function toLocal(t: ClimbTower, x: number, z: number, out: Local): Local {
    const dx = x - t.x, dz = z - t.z;
    out.x = dx * t.cos - dz * t.sin;
    out.z = dx * t.sin + dz * t.cos;
    return out;
}
export function toRender(t: ClimbTower, lx: number, lz: number, out: Local): Local {
    out.x = t.x + lx * t.cos + lz * t.sin;
    out.z = t.z - lx * t.sin + lz * t.cos;
    return out;
}

/** Height (m above the tower's ground) of the stairs or the cabin floor at `z`. */
export function climbHeight(z: number): number {
    const s = C.stairs;
    return z <= s.top ? C.floor : Math.max(0, C.floor * (s.foot - z) / (s.foot - s.top));
}

export const inRoom = (l: Local): boolean => Math.abs(l.x) < C.cabin.hx && Math.abs(l.z) < C.cabin.hz;
const onStairs = (l: Local): boolean => l.x > C.stairs.rails[0] && l.x < C.stairs.rails[1] && l.z >= C.cabin.hz && l.z < C.stairs.foot;

/** Is something with its feet `up` metres above the tower's ground on the tower (not under it, or beside it)? */
export function isUp(l: Local, up: number, slack = 0.7): boolean {
    return (inRoom(l) || onStairs(l)) && up > climbHeight(l.z) - slack;
}

/** Keep a climber on the stairs or in the cabin; a shut door keeps it on its side. Returns whether it's inside. */
export function holdOn(l: Local, inside: boolean, open: boolean): boolean {
    if (open) inside = l.z < DOOR_Z;
    else if (!inside) l.z = Math.max(l.z, Math.min(DOORSTEP, Math.max(l.z, DOOR_Z + 0.3) + 0.08)); // (eased back, if it shuts on one)
    const lane = Math.abs(l.x - STAIR_X) <= LANE + 0.05;
    if (inside && (!open || !lane)) l.z = Math.min(l.z, ROOM_FRONT);
    if (l.z <= ROOM_FRONT) {
        l.x = Math.max(-ROOM_X, Math.min(ROOM_X, l.x));
        l.z = Math.max(ROOM_BACK, l.z);
    } else l.x = Math.max(STAIR_X - LANE, Math.min(STAIR_X + LANE, l.x));
    return inside;
}

/** Does the straight line a → b cross the stairs, grown by `r`? */
function crossesStairs(ax: number, az: number, bx: number, bz: number, r: number): boolean {
    const b = C.stairs.block;
    let t0 = 0, t1 = 1;
    for (const [p, d, h] of [[ax - b.x, bx - ax, b.hx + r], [az - b.z, bz - az, b.hz + r]]) {
        if (Math.abs(d) < 1e-6) { if (Math.abs(p) >= h) return false; continue; }
        const u = (-h - p) / d, v = (h - p) / d;
        t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
        if (t0 >= t1) return false;
    }
    return true;
}

/**
 * On the ground, round the stairs: where someone of radius `r` at `from` heads next to get to `to`
 * (tower frame; written to `out`). False if the way there is clear already.
 */
export function roundStairs(from: Local, to: Local, r: number, out: Local): boolean {
    const b = C.stairs.block, thin = r - 0.03;
    let gx = to.x, gz = to.z;
    // Someone against the stairs, or under them: get to the nearest side of them.
    const px = b.hx + r - Math.abs(gx - b.x), pz = b.hz + r - Math.abs(gz - b.z);
    if (px > 0 && pz > 0) {
        if (px < pz) gx = b.x + (gx < b.x ? -1 : 1) * (b.hx + r);
        else gz = b.z + (gz < b.z ? -1 : 1) * (b.hz + r);
    }
    if (!crossesStairs(from.x, from.z, gx, gz, thin)) return false;
    const corner = (i: number): [number, number] => [b.x + (i === 0 || i === 3 ? -1 : 1) * (b.hx + r + 0.2), b.z + (i < 2 ? -1 : 1) * (b.hz + r + 0.2)];
    let best = Infinity;
    for (let i = 0; i < 4; i++) {
        const [x, z] = corner(i), near = Math.hypot(x - from.x, z - from.z);
        if (near < 0.25 || crossesStairs(from.x, from.z, x, z, thin)) continue;
        let rest = Infinity;
        if (!crossesStairs(x, z, gx, gz, thin)) rest = Math.hypot(gx - x, gz - z);
        else for (const j of [(i + 1) % 4, (i + 3) % 4]) {
            const [u, v] = corner(j);
            if (!crossesStairs(u, v, gx, gz, thin)) rest = Math.min(rest, Math.hypot(u - x, v - z) + Math.hypot(gx - u, gz - v));
        }
        if (near + rest < best) { best = near + rest; out.x = x; out.z = z; }
    }
    return best < Infinity;
}

/** The four legs, for steering round them (written to the end of `out`). */
export function towerLegs(t: ClimbTower, out: Obstacle[]): void {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        const at = toRender(t, sx * C.legs.x, sz * C.legs.z, { x: 0, z: 0 });
        out.push({ x: at.x, z: at.z, cos: t.cos, sin: t.sin, hx: 0.2, hz: 0.2 });
    }
}

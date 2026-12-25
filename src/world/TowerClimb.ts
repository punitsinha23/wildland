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
    /** The low end of the stairs, which nobody on the ground can walk through. */
    ramp: Obstacle;
}
export interface Local { x: number; z: number }

/** The middle of the stairs and the doorway. */
export const STAIR_X = (C.stairs.x0 + C.stairs.x1) / 2;
export const STAIR_FOOT = C.stairs.foot;
/** Nearest a zombie gets to the shut door, from outside. */
export const DOORSTEP = C.stairs.top + 0.22;
/** Inside is this side of the door. */
const DOOR_Z = C.door.z;
/** How far a zombie's middle strays from the middle of the stairs; and its walls in the cabin. */
const LANE = 0.2, ROOM_X = 0.8, ROOM_BACK = -0.54, ROOM_FRONT = 0.5;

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
    else if (!inside) l.z = Math.max(l.z, DOORSTEP);
    const lane = Math.abs(l.x - STAIR_X) <= LANE + 0.05;
    if (inside && (!open || !lane)) l.z = Math.min(l.z, ROOM_FRONT);
    if (l.z <= ROOM_FRONT) {
        l.x = Math.max(-ROOM_X, Math.min(ROOM_X, l.x));
        l.z = Math.max(ROOM_BACK, l.z);
    } else l.x = Math.max(STAIR_X - LANE, Math.min(STAIR_X + LANE, l.x));
    return inside;
}

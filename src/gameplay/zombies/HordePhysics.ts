import type RAPIER from '@dimforge/rapier3d-compat';
import { GameplayConfig } from '@/config/GameplayConfig';

/** A zombie touching the truck this frame (RENDER space). `grab`: hanging on and attacking; otherwise just in the way. */
export interface HordeContact { x: number; z: number; grab: boolean; phase: number; /** Blocks like this many zombies (default 1). */ bulk?: number }

type Config = typeof GameplayConfig.horde;

/**
 * What a crowd of zombies does to the truck, as forces on its rigid body (call every
 * physics step, before the world steps):
 *
 * - **Grabbing** zombies hold on: drag against the truck's motion (a few are a nuisance,
 *   twenty can stall it), shove it inward, and heave their side up in a rhythm. Enough
 *   of them on one side rock the truck until it rolls over.
 * - **Blocking** zombies (touching but not attacking) resist being pushed: driving slowly
 *   into a crowd is like pushing into a wall of bodies.
 *
 * Forces act at the zombie's contact point (not the centre of mass), so lifting one side
 * really rolls the truck, and a crowd lifting all round takes weight off the tyres.
 */
export function applyHordeForces(body: RAPIER.RigidBody, contacts: readonly HordeContact[], time: number, dt: number,
    cfg: Config = GameplayConfig.horde): void {
    if (!contacts.length) return;
    const t = body.translation();
    const v = body.linvel();
    const speed = Math.hypot(v.x, v.z);
    const omega = Math.PI * 2 * cfg.rockHz;

    for (const c of contacts) {
        let nx = t.x - c.x, nz = t.z - c.z;           // from the zombie towards the truck
        const d = Math.hypot(nx, nz) || 1;
        nx /= d; nz /= d;
        let fx = 0, fy = 0, fz = 0, height = cfg.grabHeight;
        if (c.grab) {
            // Hold on: drag against the motion (full strength once the truck is really moving).
            const drag = cfg.grabDrag * Math.min(1, speed / 1.5);
            if (speed > 0.01) { fx -= (v.x / speed) * drag; fz -= (v.z / speed) * drag; }
            // Shove inward and heave up, in a shared rhythm (they rock it together) with a bit of individual timing.
            fx += nx * cfg.shove;
            fz += nz * cfg.shove;
            fy += cfg.lift * (0.5 + 0.5 * Math.sin(time * omega + c.phase * 0.8));
        } else {
            // In the way: resists only the part of the truck's motion that's pushing into it.
            const closing = -(v.x * nx + v.z * nz);
            if (closing <= 0) continue;
            const f = cfg.block * (c.bulk ?? 1) * Math.min(1, closing / 2);
            fx += nx * f;
            fz += nz * f;
            height = cfg.blockHeight;
        }
        _impulse.x = fx * dt; _impulse.y = fy * dt; _impulse.z = fz * dt;
        _point.x = c.x + nx * 0.3; _point.y = t.y + height; _point.z = c.z + nz * 0.3;
        body.applyImpulseAtPoint(_impulse, _point, true);
    }
}

/** The truck being rolled on to its roof: which way, and for how much longer (s). */
export interface Flip { side: 1 | -1; left: number }

/** A boss hit the truck: throw it by (vx, vy, vz) m/s. A `slam` also starts rolling it over sideways, away from the boss. */
export function applyShove(body: RAPIER.RigidBody, s: { vx: number; vy: number; vz: number; slam: boolean }, yaw: number): Flip | null {
    const v = body.linvel();
    body.setLinvel({ x: v.x + s.vx, y: v.y + s.vy, z: v.z + s.vz }, true);
    return s.slam ? { side: s.vz * Math.sin(yaw) - s.vx * Math.cos(yaw) >= 0 ? 1 : -1, left: 2.5 } : null;
}

/**
 * Every physics step while the truck is being flipped: roll it about its long axis until it's
 * upside down, then hold it there until it has landed and stopped tumbling. (Just giving it a spin and letting go lands it
 * on its wheels about as often as not.) Returns false once it's over.
 */
export function applyFlip(body: RAPIER.RigidBody, flip: Flip, dt: number, rate = GameplayConfig.zombies.boss.slamRoll): boolean {
    flip.left -= dt;
    if (flip.left <= 0) return false;
    const q = body.rotation();
    const upY = 1 - 2 * (q.x * q.x + q.z * q.z);
    const w = upY > -0.9 ? rate * flip.side : 0;
    // The truck's forward axis (its local +Z) in the world.
    body.setAngvel({ x: 2 * (q.x * q.z + q.w * q.y) * w, y: 2 * (q.y * q.z - q.w * q.x) * w, z: (1 - 2 * (q.x * q.x + q.y * q.y)) * w }, true);
    return true;
}

const _impulse = { x: 0, y: 0, z: 0 };
const _point = { x: 0, y: 0, z: 0 };

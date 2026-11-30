import type RAPIER from '@dimforge/rapier3d-compat';
import { GameplayConfig } from '@/config/GameplayConfig';

/** A zombie touching the truck this frame (RENDER space). `grab`: hanging on and attacking; otherwise just in the way. */
export interface HordeContact { x: number; z: number; grab: boolean; phase: number }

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
            const f = cfg.block * Math.min(1, closing / 2);
            fx += nx * f;
            fz += nz * f;
            height = cfg.blockHeight;
        }
        _impulse.x = fx * dt; _impulse.y = fy * dt; _impulse.z = fz * dt;
        _point.x = c.x + nx * 0.3; _point.y = t.y + height; _point.z = c.z + nz * 0.3;
        body.applyImpulseAtPoint(_impulse, _point, true);
    }
}

const _impulse = { x: 0, y: 0, z: 0 };
const _point = { x: 0, y: 0, z: 0 };

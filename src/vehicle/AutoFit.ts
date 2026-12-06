import * as THREE from 'three';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { DeepPartial } from '@/config/Vehicles';

/** Wheel centres sit this far below the chassis origin, like the hand-tuned Drifter (≈ −0.45 m). */
const WHEEL_CENTRE_Y = -0.45;
/** The chassis box never comes closer to the ground than this (m): low cars don't scrape every bump. */
const MIN_CLEARANCE = 0.25;
/**
 * Lowest allowed static stability factor: half-track ÷ centre-of-mass height. Below ~1.1 a car
 * tips on a side slope taken at speed. A tall body (the Range Rover's roof rack) would otherwise
 * put the centre of mass high over a narrow track, and it rolled in most fast turns on hills.
 */
export const MIN_STABILITY = 1.15;

export interface FitResult {
    /** Measured config values (wheel mounts, chassis box, layout) to merge over the tuned config. */
    measured: DeepPartial<VehicleConfigType>;
    /** For tests and the debug readout. */
    wheels: { centre: THREE.Vector3; radius: number; width: number }[];
}

/**
 * Fit the physics to a vehicle model (GaragePlan.md §5.2). `model` must already face +Z, in
 * metres, x = left. It is MOVED (vertically and along z) so its wheel centres line up with the
 * convention every vehicle shares, then measured:
 *
 * - the four wheels (all parts matching `wheelPattern`, grouped by corner: tyre + rim together;
 *   a spare wheel away from the corners is ignored) → wheel mounts, radii, width
 * - suspension mount height from the static sag, so the wheels rest exactly where they're drawn
 * - the body (everything else) → chassis box (kept ≥ MIN_CLEARANCE off the ground), centre of
 *   mass, zombie hit box, headlight, camera seats and the rifle's window.
 *
 * `cfg` is the vehicle's tuned config (its mass, springs and suspension travel are used).
 */
export function autoFit(model: THREE.Object3D, wheelPattern: RegExp, cfg: VehicleConfigType): FitResult {
    model.updateMatrixWorld(true);
    const wheelMeshes: THREE.Mesh[] = [];
    const bodyMeshes: THREE.Mesh[] = [];
    model.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        (isWheel(o, wheelPattern) ? wheelMeshes : bodyMeshes).push(o as THREE.Mesh);
    });
    if (wheelMeshes.length < 4) throw new Error(`autoFit: found ${wheelMeshes.length} wheel parts (need 4+)`);

    // Group the wheel parts by corner. The axle line is halfway between the extreme wheel centres.
    const centres = wheelMeshes.map((m) => new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3()));
    const zs = centres.map((c) => c.z);
    const midZ = (Math.min(...zs) + Math.max(...zs)) / 2;
    const corners = new Map<string, THREE.Box3>();
    const cornerParts = new Map<string, number>();
    wheelMeshes.forEach((m, i) => {
        const key = `${centres[i].x >= 0 ? 'L' : 'R'}${centres[i].z >= midZ ? 'F' : 'B'}`;
        const box = corners.get(key) ?? new THREE.Box3();
        corners.set(key, box.union(new THREE.Box3().setFromObject(m)));
        cornerParts.set(key, (cornerParts.get(key) ?? 0) + 1);
    });
    if (corners.size !== 4) throw new Error(`autoFit: wheels found in ${corners.size} corners (need 4)`);

    const measure = (key: string) => {
        const b = corners.get(key)!;
        const size = b.getSize(new THREE.Vector3());
        return { centre: b.getCenter(new THREE.Vector3()), radius: size.y / 2, width: Math.min(size.x, size.z) };
    };
    let fl = measure('LF'), fr = measure('RF'), bl = measure('LB'), br = measure('RB');

    // Move the model: wheel centres to WHEEL_CENTRE_Y, axles centred on z = 0.
    const centreY = (fl.centre.y + fr.centre.y + bl.centre.y + br.centre.y) / 4;
    const frontZ0 = (fl.centre.z + fr.centre.z) / 2, rearZ0 = (bl.centre.z + br.centre.z) / 2;
    model.position.y += WHEEL_CENTRE_Y - centreY;
    model.position.z += -(frontZ0 + rearZ0) / 2;
    model.updateMatrixWorld(true);
    [fl, fr, bl, br] = ['LF', 'RF', 'LB', 'RB'].map((k) => {
        const m = measure(k);
        m.centre.y += WHEEL_CENTRE_Y - centreY;
        m.centre.z += -(frontZ0 + rearZ0) / 2;
        return m;
    });

    const radiusFront = (fl.radius + fr.radius) / 2, radiusRear = (bl.radius + br.radius) / 2;
    const track = (Math.abs(fl.centre.x) + Math.abs(fr.centre.x) + Math.abs(bl.centre.x) + Math.abs(br.centre.x)) / 4;
    const frontZ = (fl.centre.z + fr.centre.z) / 2, rearZ = (bl.centre.z + br.centre.z) / 2;

    // Suspension: the mount sits (travel − static sag) above the wheel centre, so at rest the
    // spring is compressed by its own share of the weight and the wheel is where it's drawn.
    const sag = (cfg.mass * 9.81) / 4 / cfg.suspension.stiffness;
    const mountAbove = Math.max(0.05, cfg.suspension.restLength - sag);
    const mountY = WHEEL_CENTRE_Y + mountAbove;

    // Body: everything that isn't a wheel.
    const body = new THREE.Box3();
    for (const m of bodyMeshes) body.union(new THREE.Box3().setFromObject(m));
    if (body.isEmpty()) body.setFromObject(model);
    const ground = WHEEL_CENTRE_Y - (radiusFront + radiusRear) / 2;
    const bottom = Math.max(body.min.y, ground + MIN_CLEARANCE);
    const top = Math.max(body.max.y, bottom + 0.6);
    const halfWidth = Math.min((body.max.x - body.min.x) / 2, track + 0.1) * 0.95;
    const length = body.max.z - body.min.z;
    const height = top - ground;

    const measured: DeepPartial<VehicleConfigType> = {
        wheel: {
            radiusFront, radiusRear, width: (fl.width + fr.width + bl.width + br.width) / 4,
            x: track, frontY: mountY, rearY: mountY, frontZ, rearZ,
        },
        chassis: {
            halfWidth,
            halfHeight: (top - bottom) / 2,
            halfLength: (length / 2) * 0.95,
            offsetY: (top + bottom) / 2,
            offsetZ: (body.max.z + body.min.z) / 2,
        },
        // A little lower than half the height: planted, but a big crowd on one side can still roll it.
        // Never so high over the track that a fast turn on a hill tips it (MIN_STABILITY).
        centerOfMassY: ground + Math.min(height * 0.42, track / MIN_STABILITY),
        layout: {
            hitBox: { halfWidth: (body.max.x - body.min.x) / 2 + 0.05, front: body.max.z, back: body.min.z },
            hoodCamera: { x: 0, y: top + 0.05, z: frontZ * 0.3 },
            // Driver's eye: left seat, a hand below the roof, between the axles.
            cockpitCamera: { x: halfWidth * 0.38, y: Math.max(ground + 1.0, top - 0.42), z: rearZ + (frontZ - rearZ) * 0.42 },
            dashboard: false,
            window: { side: halfWidth + 0.05, height: Math.max(ground + 1.1, top - 0.45), forward: frontZ * 0.25 },
            headlight: { y: Math.min(top - 0.3, ground + 0.75), z: body.max.z - 0.15 },
        },
    };
    return { measured, wheels: [fl, fr, bl, br] };
}

/** A wheel part: its own name or a parent's matches (GLB nodes wrap meshes: Tire1 > Tire1_0). */
function isWheel(o: THREE.Object3D, pattern: RegExp): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (pattern.test(p.name)) return true;
    return false;
}

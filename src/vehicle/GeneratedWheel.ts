import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { VehicleConfigType } from '@/config/VehicleConfig';

/**
 * Wheels for vehicle models that ship without wheel meshes (the Ural truck). Used by the
 * in-game `Vehicle` and by the garage preview, so both show the same wheel.
 *
 * One wheel is a chunky off-road tyre (a ring of tread lugs, so you can see it roll), a painted
 * rim and a hub cap. Its axle runs along X and it is centred on the origin.
 */

const tireMaterial = new THREE.MeshStandardMaterial({ name: 'generated tyre', color: 0x1b1b1a, roughness: 0.95 });
const hubMaterial = new THREE.MeshStandardMaterial({ name: 'generated hub', color: 0x3a3c3d, roughness: 0.5, metalness: 0.6 });
const rimMaterials = new Map<number, THREE.MeshStandardMaterial>();
/** Geometry is shared between wheels of the same size (cache key: radius|width). */
const geometries = new Map<string, { tire: THREE.BufferGeometry; rim: THREE.BufferGeometry; hub: THREE.BufferGeometry }>();

function rimMaterial(color: number): THREE.MeshStandardMaterial {
    let m = rimMaterials.get(color);
    if (!m) {
        m = new THREE.MeshStandardMaterial({ name: 'generated rim', color, roughness: 0.65, metalness: 0.25 });
        rimMaterials.set(color, m);
    }
    return m;
}

function wheelGeometry(radius: number, width: number) {
    const key = `${radius.toFixed(3)}|${width.toFixed(3)}`;
    let g = geometries.get(key);
    if (g) return g;

    // Tyre: a slightly rounded carcass plus two staggered rows of tread lugs (a chevron pattern).
    const parts: THREE.BufferGeometry[] = [
        new THREE.CylinderGeometry(radius * 0.93, radius * 0.93, width, 28, 1, false).rotateZ(Math.PI / 2),
        // Sidewall bulge: a torus where each side meets the tread.
        new THREE.TorusGeometry(radius * 0.84, width * 0.13, 6, 28).rotateY(Math.PI / 2).translate(width * 0.38, 0, 0),
        new THREE.TorusGeometry(radius * 0.84, width * 0.13, 6, 28).rotateY(Math.PI / 2).translate(-width * 0.38, 0, 0),
    ];
    const lugs = 16;
    const m = new THREE.Matrix4();
    for (let i = 0; i < lugs * 2; i++) {
        const side = i % 2 ? 1 : -1;
        const angle = (i / (lugs * 2)) * Math.PI * 2;
        const lug = new THREE.BoxGeometry(width * 0.46, radius * 0.11, radius * 0.2);
        lug.rotateY(side * 0.35); // angled lugs read as a directional tread
        lug.translate(side * width * 0.24, radius * 0.95, 0);
        lug.applyMatrix4(m.makeRotationX(angle));
        parts.push(lug);
    }
    const tire = mergeGeometries(parts.map((p) => p.toNonIndexed()))!;
    parts.forEach((p) => p.dispose());

    // Rim: a dished disc inset on each face; hub: the cap and axle nut sticking out a little.
    const rim = new THREE.CylinderGeometry(radius * 0.56, radius * 0.6, width * 1.02, 20).rotateZ(Math.PI / 2);
    const hub = new THREE.CylinderGeometry(radius * 0.2, radius * 0.24, width * 1.16, 12).rotateZ(Math.PI / 2);
    g = { tire, rim, hub };
    geometries.set(key, g);
    return g;
}

/** One complete wheel (tyre, rim, hub), centred on the origin, axle along X. */
export function generatedWheel(radius: number, width: number, rimColor: number): THREE.Group {
    const g = wheelGeometry(radius, width);
    const wheel = new THREE.Group();
    wheel.name = 'generated wheel';
    const tire = new THREE.Mesh(g.tire, tireMaterial);
    const rim = new THREE.Mesh(g.rim, rimMaterial(rimColor));
    const hub = new THREE.Mesh(g.hub, hubMaterial);
    for (const mesh of [tire, rim, hub]) { mesh.castShadow = mesh !== hub; /* (inside the rim's) */ mesh.receiveShadow = true; }
    wheel.add(tire, rim, hub);
    return wheel;
}

/**
 * Where the tyres of one physics wheel are drawn, along z relative to its mount: one tyre, or
 * for a rear tandem (`model.tandem` > 0) two, either side of the single physics rear wheel.
 */
export function tyreOffsets(config: VehicleConfigType, isFront: boolean): number[] {
    const t = config.model.tandem;
    return !isFront && t > 0 ? [t, -t] : [0];
}

/**
 * Wheel centres (chassis space) with the truck standing still on flat ground: each mount
 * minus the suspension left after the static sag. Order: FL, FR, RL, RR, like VehiclePhysics.
 */
export function restWheelCentres(config: VehicleConfigType): { centre: THREE.Vector3; radius: number; isFront: boolean }[] {
    const { wheel, suspension, mass } = config;
    const sag = Math.min(suspension.restLength, (mass * 9.81) / 4 / suspension.stiffness);
    const drop = suspension.restLength - sag;
    return [
        { centre: new THREE.Vector3(wheel.x, wheel.frontY - drop, wheel.frontZ), radius: wheel.radiusFront, isFront: true },
        { centre: new THREE.Vector3(-wheel.x, wheel.frontY - drop, wheel.frontZ), radius: wheel.radiusFront, isFront: true },
        { centre: new THREE.Vector3(wheel.x, wheel.rearY - drop, wheel.rearZ), radius: wheel.radiusRear, isFront: false },
        { centre: new THREE.Vector3(-wheel.x, wheel.rearY - drop, wheel.rearZ), radius: wheel.radiusRear, isFront: false },
    ];
}

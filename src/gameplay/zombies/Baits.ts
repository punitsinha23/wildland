import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GameplayConfig } from '@/config/GameplayConfig';

/** A bone thrown for the dogs (RENDER space). `down`: it has landed. */
export interface Bait { x: number; y: number; z: number; down: boolean }

interface Thrown extends Bait { from: THREE.Vector3; t: number; flight: number; turn: number; lies: number; chewed: number }

const MOST = 12;

/** Bones thrown as bait: they fly, lie there, and are gone once the dogs have chewed them up (or nobody came for them). */
export class Baits {
    readonly list: Thrown[] = [];
    private mesh: THREE.InstancedMesh | null = null;
    private scene: THREE.Scene;

    constructor(scene: THREE.Scene) { this.scene = scene; }

    /** From a hand to a spot on the ground (RENDER space). */
    throw(from: THREE.Vector3, x: number, z: number): void {
        if (this.list.length >= MOST) this.list.shift();
        this.list.push({ x, y: from.y, z, down: false, from: from.clone(), t: 0, flight: THREE.MathUtils.clamp(Math.hypot(x - from.x, z - from.z) / 13, 0.4, 1.3), turn: Math.random() * 6, lies: 0, chewed: 0 });
    }

    /** `ground`: its height there. `chewing`: is a dog at it? */
    update(dt: number, ground: (x: number, z: number) => number, chewing: (b: Bait) => boolean): void {
        const { chew, lies } = GameplayConfig.bones;
        for (let i = this.list.length - 1; i >= 0; i--) {
            const b = this.list[i];
            b.t += dt;
            b.y = ground(b.x, b.z) + 0.07;
            if (!b.down) { b.down = b.t >= b.flight; continue; }
            b.lies += dt;
            if (chewing(b)) { b.chewed += dt; b.turn += Math.sin(b.t * 9) * dt * 1.5; } // tugged about
            if (b.chewed > chew || b.lies > lies) this.list.splice(i, 1);
        }
        this.draw();
    }

    shift(dx: number, dz: number): void { for (const b of this.list) { b.x -= dx; b.z -= dz; b.from.x -= dx; b.from.z -= dz; } }

    clear(): void { this.list.length = 0; this.draw(); }

    private draw(): void {
        if (!this.list.length && !this.mesh) return;
        if (!this.mesh) {
            this.mesh = new THREE.InstancedMesh(boneGeometry(1.5), boneMaterial, MOST);
            this.mesh.castShadow = true;
            this.mesh.frustumCulled = false;
            this.scene.add(this.mesh);
        }
        this.list.forEach((b, i) => {
            const f = Math.min(1, b.t / b.flight);
            _p.set(b.x, b.y, b.z);
            if (f < 1) { _p.lerpVectors(b.from, _p, f); _p.y += Math.sin(f * Math.PI) * Math.max(1, Math.hypot(b.x - b.from.x, b.z - b.from.z) * 0.22); }
            this.mesh!.setMatrixAt(i, _m.compose(_p, _q.setFromEuler(_e.set((1 - f) * 14, b.turn, 0)), ONE));
        });
        this.mesh.count = this.list.length;
        this.mesh.instanceMatrix.needsUpdate = true;
    }
}

/** A bone about 0.3 m long, lying along x: a shaft and two knobs at each end. */
export function boneGeometry(scale = 1): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(0.02, 0.02, 0.24, 7).rotateZ(Math.PI / 2)];
    for (const x of [-0.125, 0.125]) for (const z of [-0.022, 0.022]) parts.push(new THREE.SphereGeometry(0.034, 7, 5).translate(x, 0, z));
    return mergeGeometries(parts)!.scale(scale, scale, scale);
}
export const boneMaterial = new THREE.MeshStandardMaterial({ color: 0xe4d9bd, roughness: 0.75 });

const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), ONE = new THREE.Vector3(1, 1, 1);

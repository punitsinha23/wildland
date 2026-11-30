import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';

const GRASS = new THREE.Color(0x4f6b2d);
const DRY = new THREE.Color(0x7d7645);
const DIRT = new THREE.Color(0x6b5338);
const ROCK = new THREE.Color(0x77736b);
const MUD = new THREE.Color(0x3b2f22);
const _tmp = new THREE.Color();

/**
 * One fixed square of terrain: a render mesh and a matching Rapier heightfield,
 * both built from the same `height(x, z)` function.
 */
export class TerrainPatch {
    readonly mesh: THREE.Mesh;

    constructor(terrain: TerrainGenerator, physics: PhysicsWorld, size: number, segments: number) {
        this.mesh = this.buildMesh(terrain, size, segments);
        this.buildCollider(terrain, physics, size, segments);
    }

    private buildMesh(terrain: TerrainGenerator, size: number, segments: number): THREE.Mesh {
        const geometry = new THREE.PlaneGeometry(size, size, segments, segments);
        geometry.rotateX(-Math.PI / 2);

        const pos = geometry.attributes.position as THREE.BufferAttribute;
        const colors = new Float32Array(pos.count * 3);
        const w = { grass: 0, dirt: 0, rock: 0, mud: 0 };
        const c = new THREE.Color();

        for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const z = pos.getZ(i);
            const y = terrain.height(x, z);
            pos.setY(i, y);

            // Colour from the same surface weights the tires use, so what you see is what you drive on.
            terrain.surfaceWeights(x, z, w);
            c.copy(GRASS).lerp(DRY, THREE.MathUtils.smoothstep(y, 5, 25));
            c.multiplyScalar(w.grass)
                .add(_tmp.copy(DIRT).multiplyScalar(w.dirt))
                .add(_tmp.copy(ROCK).multiplyScalar(w.rock))
                .add(_tmp.copy(MUD).multiplyScalar(w.mud));
            colors.set([c.r, c.g, c.b], i * 3);
        }
        geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        geometry.computeVertexNormals();

        const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
        const mesh = new THREE.Mesh(geometry, material);
        mesh.receiveShadow = true;
        return mesh;
    }

    private buildCollider(terrain: TerrainGenerator, physics: PhysicsWorld, size: number, segments: number) {
        const n = segments;
        const cell = size / n;
        const half = size / 2;
        // (n+1) x (n+1) samples, column-major: rows run along Z, columns along X.
        const heights = new Float32Array((n + 1) * (n + 1));
        for (let ix = 0; ix <= n; ix++) {
            for (let iz = 0; iz <= n; iz++) {
                heights[ix * (n + 1) + iz] = terrain.height(-half + ix * cell, -half + iz * cell);
            }
        }
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
        const desc = RAPIER.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size })
            .setFriction(0.9);
        physics.world.createCollider(desc, body);
    }
}

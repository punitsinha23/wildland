import * as THREE from 'three';
import type { Piece } from '@/gameplay/zombies/Limbs';
import type { ZombieAsset } from '@/gameplay/zombies/ZombieAsset';

/** Of each kind of part, at most this many lie about: the oldest goes first. */
const MOST = 14;
const LIFE = 60, SINK = 2.5, GRAVITY = 12;

/** A part that's just come off (RENDER space): `at` takes the zombie's rest pose to where the part was. */
export interface LoosePart { type: string; part: number; at: THREE.Matrix4; tint: THREE.Color; vx: number; vy: number; vz: number }

interface Body { pos: THREE.Vector3; turn: THREE.Quaternion; vel: THREE.Vector3; axis: THREE.Vector3; spin: number; scale: number; tint: THREE.Color; age: number; resting: boolean; drip: number; bounced: number }

/** Arms, legs and heads that have come off: they tumble, land and lie there for a while. One draw call for each kind that's about, none otherwise. */
export class SeveredParts {
    private kinds = new Map<string, { mesh: THREE.InstancedMesh; piece: Piece; bodies: Body[] }>();
    private scene: THREE.Scene;
    private assets: Partial<Record<string, ZombieAsset>>;
    private ground: (x: number, z: number) => number;
    /** Something flew by here, still bleeding; and something came down here. */
    onDrip: (x: number, y: number, z: number, vx: number, vy: number, vz: number) => void = () => {};
    onLand: (x: number, y: number, z: number, hard: boolean) => void = () => {};

    constructor(scene: THREE.Scene, assets: Partial<Record<string, ZombieAsset>>, ground: (x: number, z: number) => number) {
        this.scene = scene;
        this.assets = assets;
        this.ground = ground;
    }

    get count(): number { let n = 0; for (const k of this.kinds.values()) n += k.bodies.length; return n; }

    /** Where a part is as it comes off (RENDER space). */
    where(p: LoosePart, out: THREE.Vector3): THREE.Vector3 {
        const kind = this.kind(p.type, p.part);
        return kind ? out.copy(kind.piece.centre).applyMatrix4(p.at) : out.setFromMatrixPosition(p.at).setY(out.y + 1.2);
    }

    add(p: LoosePart): void {
        const kind = this.kind(p.type, p.part);
        if (!kind) return;
        const pos = new THREE.Vector3(), turn = new THREE.Quaternion(), size = new THREE.Vector3();
        _m.makeTranslation(kind.piece.centre).premultiply(p.at).decompose(pos, turn, size);
        if (kind.bodies.length >= MOST) kind.bodies.shift();
        const r = Math.random;
        kind.bodies.push({ pos, turn, vel: new THREE.Vector3(p.vx, p.vy, p.vz), axis: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), spin: 4 + r() * 8, scale: size.x,
            tint: p.tint.clone(), age: 0, resting: false, drip: 0, bounced: 0 });
    }

    /** Behind the loading screen: the shaders built before the first one flies. */
    warmUp(): void {
        for (const [type, a] of Object.entries(this.assets)) for (let part = 1; part <= 5; part++) if (a && this.kind(type, part)) this.kinds.get(type + part)!.mesh.visible = true;
    }

    private kind(type: string, part: number) {
        const key = type + part, asset = this.assets[type];
        let k = this.kinds.get(key);
        if (k || !asset) return k ?? null;
        const piece = part === 5 ? asset.headPiece : asset.limbs?.[part - 1]?.piece;
        if (!piece) return null;
        const material = new THREE.MeshStandardMaterial({ map: asset.map, roughness: 0.8, metalness: 0, alphaTest: 0.4, side: THREE.DoubleSide });
        material.color.setScalar(1.25); // as the zombies are
        torn(material);
        const mesh = new THREE.InstancedMesh(piece.geometry, material, MOST);
        mesh.setColorAt(0, _white);
        mesh.frustumCulled = false;
        mesh.castShadow = true;
        mesh.count = 0;
        mesh.visible = false;
        this.scene.add(mesh);
        this.kinds.set(key, k = { mesh, piece, bodies: [] });
        return k;
    }

    update(dt: number): void {
        for (const k of this.kinds.values()) {
            if (!k.bodies.length) { k.mesh.count = 0; k.mesh.visible = false; continue; }
            if (dt > 0) k.bodies = k.bodies.filter((b) => this.move(b, k.piece, dt));
            k.bodies.forEach((b, i) => {
                k.mesh.setMatrixAt(i, _m.compose(_p.copy(b.pos).setY(b.pos.y - Math.max(0, b.age - (LIFE - SINK)) * 0.12), b.turn, _s.setScalar(b.scale)));
                k.mesh.setColorAt(i, b.tint);
            });
            k.mesh.count = k.bodies.length;
            k.mesh.visible = k.bodies.length > 0;
            k.mesh.instanceMatrix.needsUpdate = true;
            if (k.mesh.instanceColor) k.mesh.instanceColor.needsUpdate = true;
        }
    }

    private move(b: Body, piece: Piece, dt: number): boolean {
        b.age += dt;
        const floor = this.ground(b.pos.x, b.pos.z) + piece.thick * 0.8;
        if (!b.resting) {
            b.vel.y -= GRAVITY * dt;
            b.pos.addScaledVector(b.vel, dt);
            b.turn.premultiply(_q.setFromAxisAngle(b.axis, b.spin * dt)).normalize();
            b.drip += dt;
            if (b.drip > 0.03 && b.age < 1.5) { b.drip = 0; this.onDrip(b.pos.x, b.pos.y, b.pos.z, b.vel.x * 0.5, b.vel.y * 0.5, b.vel.z * 0.5); }
            if (b.pos.y <= floor && b.vel.y < 0) {
                b.pos.y = floor;
                this.onLand(b.pos.x, b.pos.y, b.pos.z, b.bounced === 0);
                b.vel.y = b.bounced++ < 2 && b.vel.y < -1.6 ? -b.vel.y * 0.28 : 0;
                b.vel.x *= 0.45; b.vel.z *= 0.45; b.spin *= 0.45;
                if (!b.vel.y) b.resting = true;
            }
        } else {
            // It comes to lie along the ground.
            b.pos.y += (floor - b.pos.y) * Math.min(1, dt * 12);
            _a.copy(piece.along).applyQuaternion(b.turn);
            _f.set(_a.x, 0, _a.z);
            if (_f.lengthSq() < 1e-4) _f.set(1, 0, 0);
            b.turn.premultiply(_q.setFromUnitVectors(_a, _f.normalize()).slerp(_none, 1 - Math.min(1, dt * 9))).normalize();
        }
        return b.age < LIFE;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void { for (const k of this.kinds.values()) for (const b of k.bodies) { b.pos.x -= dx; b.pos.z -= dz; } }

    clear(): void { for (const k of this.kinds.values()) k.bodies = []; this.update(0); }
}

/** Trim the piece along a ragged edge, bloody it near there, and paint the torn end raw. */
function torn(material: THREE.MeshStandardMaterial): void {
    material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float aCut;\nvarying float vCut;\nvarying vec3 vRest;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCut = aCut;\nvRest = position;');
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', /* glsl */ `#include <common>
                varying float vCut;
                varying vec3 vRest;
                float tHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
                float tNoise(vec3 p) {
                    vec3 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(mix(tHash(i), tHash(i + vec3(1, 0, 0)), f.x), mix(tHash(i + vec3(0, 1, 0)), tHash(i + vec3(1, 1, 0)), f.x), f.y),
                               mix(mix(tHash(i + vec3(0, 0, 1)), tHash(i + vec3(1, 0, 1)), f.x), mix(tHash(i + vec3(0, 1, 1)), tHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
                }`)
            .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
                float tRaw = tNoise(vRest * 120.0);
                if (vCut < -0.5) diffuseColor = vec4(mix(vec3(0.06, 0.003, 0.003), vec3(0.17, 0.012, 0.01), tRaw), 1.0);
                else {
                    if (vCut < 0.012 * (tRaw - 0.5)) discard;
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.12, 0.005, 0.004), 0.93 * smoothstep(0.05 + 0.1 * tNoise(vRest * 40.0), 0.015, vCut));
                }`);
    };
    material.customProgramCacheKey = () => 'zombie-piece';
}

const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _q = new THREE.Quaternion(), _none = new THREE.Quaternion();
const _a = new THREE.Vector3(), _f = new THREE.Vector3(), _white = new THREE.Color(0xffffff);

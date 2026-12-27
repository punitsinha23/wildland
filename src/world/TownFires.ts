import * as THREE from 'three';
import { windUniforms } from '@/environment/Wind';
import RAPIER from '@dimforge/rapier3d-compat';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { Obstacle } from '@/world/Houses';
import { townProps } from '@/world/RoadProps';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';

/** Something burning, in the town's frame (u along the avenue, v across). `smoke`: how high its smoke goes (m). */
export interface FireSpot { kind: 'wreck' | 'barrel'; u: number; v: number; smoke: number }

/** The few wrecks of townProps that burn, one each way along the avenue (the others are long cold), and how high their smoke goes. */
const BURNING = [[36, -5.6, 38], [-70, -4.8, 46]] as const;
/** Oil barrels lit for warmth, at the edge of the avenue. */
const BARRELS = [[13, 7.7], [-33, -7.7], [TownConfig.core - 17, 7.6]] as const;
const BARREL = { radius: 0.3, height: 0.88 };
/** How near (m, from its middle) a fire burns you, and where it's at its worst. */
const HEAT = { wreck: { reach: 3.3, worst: 1.5 }, barrel: { reach: 1.05, worst: 0.6 } };

/** How badly the fires burn someone standing at (u, v) in the town's frame: 0 (not at all) … 1. */
export function fireHeat(fires: readonly FireSpot[], u: number, v: number): number {
    let most = 0;
    for (const f of fires) {
        const h = HEAT[f.kind];
        most = Math.max(most, Math.min(1, (h.reach - Math.hypot(f.u - u, f.v - v)) / (h.reach - h.worst)));
    }
    return most;
}

/** What burns in the town. Same for everyone with the same seed. */
export function townFires(gen: TerrainGenerator): FireSpot[] {
    const props = townProps(gen).map((p) => ({ ...gen.toTown(p.x, p.z), model: p.model }));
    return [
        // A wreck can be missing, when a car you can drive stands in its place: nothing burns there then.
        ...BURNING.filter(([u, v]) => props.some((p) => p.model.includes('wreck') && Math.hypot(p.u - u, p.v - v) < 0.5))
            .map(([u, v, smoke]): FireSpot => ({ kind: 'wreck', u, v, smoke })),
        ...BARRELS.filter(([u, v]) => props.every((p) => Math.hypot(p.u - u, p.v - v) > 3)).map(([u, v]): FireSpot => ({ kind: 'barrel', u, v, smoke: 7 })),
    ];
}

/** Kinds of sprite in the one draw call, in drawing order. */
const SCORCH = 0, SMOKE = 1, FLAME = 2, EMBER = 3;

/**
 * Fires left burning in the town: flames, embers, a column of smoke seen from far off, scorched
 * ground and a flickering glow on it. All of it is one instanced draw, moved by its shader.
 * They burn whoever comes too close on foot (`heatAt`), and light only the ground round them.
 */
export class TownFires {
    /** The barrels (RENDER space), for the zombies to walk round. */
    readonly obstacles: Obstacle[] = [];
    private group = new THREE.Group();
    private body: RAPIER.RigidBody;
    private fires: FireSpot[];
    private barrels: FireSpot[];
    private material = fireMaterial();
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;

    constructor(scene: THREE.Scene, physics: PhysicsWorld, gen: TerrainGenerator, origin: FloatingOrigin) {
        this.gen = gen; this.origin = origin;
        const t = gen.town, fires = townFires(gen);
        this.fires = fires;
        this.barrels = fires.filter((f) => f.kind === 'barrel');
        this.body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setRotation({ x: 0, y: Math.sin(t.yaw / 2), z: 0, w: Math.cos(t.yaw / 2) }));
        this.group.name = 'fires';
        this.group.rotation.y = t.yaw; // local x = v, z = u, as StreetDetails
        this.group.add(sprites(fires, this.material));

        const { radius: r, height: h } = BARREL;
        const outline = [[0, 0], [r, 0], [r, h * 0.32], [r + 0.015, h * 0.34], [r, h * 0.36], [r, h * 0.65], [r + 0.015, h * 0.67], [r, h * 0.69], [r, h], [r - 0.02, h], [r - 0.02, h * 0.75], [0, h * 0.75]];
        const drums = new THREE.InstancedMesh(new THREE.LatheGeometry(outline.map(([x, y]) => new THREE.Vector2(x, y)), 18),
            new THREE.MeshStandardMaterial({ color: 0x4a2c1c, roughness: 0.85, metalness: 0.35, side: THREE.DoubleSide }), Math.max(1, this.barrels.length));
        drums.count = this.barrels.length;
        this.barrels.forEach((b, i) => {
            drums.setMatrixAt(i, new THREE.Matrix4().makeTranslation(b.v, 0, b.u));
            physics.world.createCollider(RAPIER.ColliderDesc.cylinder(h / 2, r).setTranslation(b.v, h / 2, b.u), this.body);
        });
        drums.castShadow = drums.receiveShadow = true;
        this.group.add(drums);
        scene.add(this.group);
        this.shift();
    }

    /** Floating-origin shift (and first placement). */
    shift(): void {
        const t = this.gen.town, o = this.origin, x = o.toRenderX(t.x), z = o.toRenderZ(t.z);
        this.group.position.set(x, t.y, z);
        this.body.setTranslation({ x, y: t.y, z }, false);
        this.obstacles.length = 0;
        for (const b of this.barrels) {
            const p = this.gen.fromTown(b.u, b.v);
            this.obstacles.push({ x: o.toRenderX(p.x), z: o.toRenderZ(p.z), cos: 1, sin: 0, hx: BARREL.radius, hz: BARREL.radius });
        }
    }

    /** How badly someone with their feet at this RENDER spot is burnt: 0 … 1. */
    heatAt(p: THREE.Vector3): number {
        if (Math.abs(p.y - this.group.position.y) > 3) return 0; // above it (on a roof)
        const t = this.gen.toTown(this.origin.toWorldX(p.x), this.origin.toWorldZ(p.z));
        return fireHeat(this.fires, t.u, t.v);
    }

    /** `light`: daylight, 0 … 1. */
    update(time: number, light: number, fog: THREE.FogExp2): void {
        const u = this.material.uniforms;
        u.uTime.value = time % 3600;
        u.uLight.value = light;
        u.uFog.value = fog.density;
        u.uFogColour.value.copy(fog.color);
    }
}

function sprites(fires: FireSpot[], material: THREE.Material): THREE.Mesh {
    const at: number[] = [], how: number[] = []; // x, y, z, size · kind, phase, height, sideways spread
    const add = (f: FireSpot, dx: number, y: number, dz: number, size: number, kind: number, phase: number, height: number) => {
        at.push(f.v + dx, y, f.u + dz, size); how.push(kind, phase, height);
    };
    const golden = (k: number) => (k * 0.618034) % 1;
    for (const f of fires) add(f, 0, 0.03, 0, f.kind === 'wreck' ? 5.5 : 2.6, SCORCH, golden(f.u + 200), f.kind === 'wreck' ? 1 : 0);
    for (const f of fires) {
        const wreck = f.kind === 'wreck', n = wreck ? 32 : 7;
        for (let k = 0; k < n; k++) add(f, 0, wreck ? 1.7 : 1.3, 0, wreck ? 1 : 0.28, SMOKE, (k + 0.5 * golden(k * 7)) / n, f.smoke);
    }
    for (const f of fires) {
        const wreck = f.kind === 'wreck', n = wreck ? 7 : 2;
        for (let k = 0; k < n; k++) {
            const a = k * 2.4, r = wreck ? 0.35 + 0.75 * golden(k + 1) : 0.06;
            add(f, Math.cos(a) * r, wreck ? 0.55 : 0.68, Math.sin(a) * r, wreck ? 0.95 + 0.5 * golden(k * 3 + 1) : 0.34, FLAME, golden(k * 5 + 2) * 40, wreck ? 1.7 + 1.1 * golden(k * 2 + 1) : 0.95);
        }
        for (let k = 0; k < (wreck ? 16 : 6); k++) add(f, 0, wreck ? 1.1 : 0.9, 0, 0.018, EMBER, golden(k + 3), wreck ? 6 : 2.5);
    }
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(2, 2);
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    g.setAttribute('aAt', new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.setAttribute('aHow', new THREE.InstancedBufferAttribute(new Float32Array(how), 3));
    g.instanceCount = how.length / 3;
    const mesh = new THREE.Mesh(g, material);
    mesh.frustumCulled = false; // the smoke reaches far beyond its geometry
    mesh.renderOrder = 5; // after puddles and other flat see-through things
    return mesh;
}

function fireMaterial(): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uWindSteady: windUniforms.uWindSteady, uLight: { value: 1 }, uFog: { value: 0 }, uFogColour: { value: new THREE.Color() } },
        vertexShader: /* glsl */ `
            attribute vec4 aAt;
            attribute vec3 aHow;
            uniform float uTime, uWindSteady;
            varying vec2 vUv;
            varying vec4 vHow; // kind, phase, age, distance
            void main() {
                float kind = aHow.x, phase = aHow.y, age = 0.0;
                vec3 p = aAt.xyz;
                vec2 q = position.xy;
                vec4 view;
                if (kind < 0.5) {
                    view = modelViewMatrix * vec4(p + vec3(q.x, 0.0, q.y) * aAt.w, 1.0);
                } else if (kind < 1.5) {
                    age = fract(uTime * 2.4 / (aHow.z + 14.0) + phase);
                    float h = aHow.z * age, turn = phase * 40.0 + age * 1.5;
                    p.y += h;
                    // Leans over with the wind the higher it gets.
                    p.xz += vec2(0.44, 0.2) * (1.0 + 2.2 * uWindSteady) * h * sqrt(age) + vec2(sin(phase * 50.0 + age * 5.0), cos(phase * 37.0 + age * 4.0)) * aAt.w * (0.25 + 1.6 * age);
                    q = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * q;
                    view = modelViewMatrix * vec4(p, 1.0);
                    view.xy += q * aAt.w * (1.0 + 6.5 * age);
                } else if (kind < 2.5) {
                    p.y += (position.y * 0.5 + 0.5) * aHow.z;
                    view = modelViewMatrix * vec4(p, 1.0);
                    view.x += q.x * aAt.w;
                } else {
                    age = fract(uTime * (0.35 + 0.3 * phase) + phase * 7.0);
                    p.y += aHow.z * age;
                    p.xz += vec2(sin(phase * 90.0 + age * 6.0), cos(phase * 70.0 + age * 5.0)) * (0.25 + 0.9 * age) * min(1.0, aHow.z * 0.25);
                    view = modelViewMatrix * vec4(p, 1.0);
                    view.xy += q * aAt.w;
                }
                vUv = position.xy;
                vHow = vec4(kind, phase, age, length(view.xyz));
                gl_Position = projectionMatrix * view;
            }`,
        fragmentShader: /* glsl */ `
            precision highp float;
            uniform float uTime, uLight, uFog;
            uniform vec3 uFogColour;
            varying vec2 vUv;
            varying vec4 vHow;
            float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
            float noise(vec2 p) {
                vec2 i = floor(p), f = fract(p);
                f = f * f * (3.0 - 2.0 * f);
                return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
            }
            float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.3 + noise(p * 4.3 + 3.1) * 0.15; }
            void main() {
                float kind = vHow.x, phase = vHow.y, age = vHow.z, r = length(vUv), a = 0.0;
                vec3 glow = vec3(0.0), body = vec3(0.0); // light it gives off · colour of what covers the view (by a)
                float f = vHow.w * uFog, clear = exp(-f * f);
                if (kind < 0.5) {
                    if (r > 1.0) discard;
                    a = 0.8 * smoothstep(0.75, 0.15, r + 0.35 * (fbm(vUv * 4.0 + phase * 9.0) - 0.5));
                    body = vec3(0.012, 0.011, 0.01);
                    float flicker = 0.8 + 0.4 * (noise(vec2(uTime * 7.0, phase * 50.0)) - 0.5);
                    glow = vec3(1.0, 0.36, 0.08) * pow(1.0 - r, 1.7) * flicker * mix(0.5, 0.04, uLight);
                } else if (kind < 1.5) {
                    float n = fbm(vUv * 1.7 + phase * 31.0 + vec2(0.0, -uTime * 0.12));
                    a = smoothstep(1.0, 0.15, r + 0.9 * (n - 0.4)) * smoothstep(1.0, 0.8, r);
                    a *= smoothstep(0.0, 0.06, age) * pow(1.0 - age, 1.1) * 0.85;
                    if (a < 0.004) discard;
                    body = mix(vec3(0.06, 0.042, 0.028), vec3(0.3, 0.25, 0.2), age * 0.8 + 0.25 * n) * mix(0.06, 1.0, uLight);
                    body += vec3(0.5, 0.16, 0.03) * smoothstep(0.1, 0.0, age) * 0.35; // lit from below by the fire
                } else if (kind < 2.5) {
                    float y = vUv.y * 0.5 + 0.5;
                    float n = fbm(vec2(vUv.x * 2.6 + phase, y * 3.2 - uTime * 2.1 + phase * 3.0));
                    float x = vUv.x + (noise(vec2(phase * 5.0, y * 2.2 - uTime * 1.7)) - 0.5) * 1.1 * y;
                    float heat = (1.0 - abs(x) * (1.15 + 1.5 * y)) * (1.1 - y) * smoothstep(0.0, 0.12, y) * 1.75 - (1.0 - n) * (0.75 + 1.25 * y);
                    heat = clamp(heat * 1.7, 0.0, 1.0) * smoothstep(1.0, 0.8, abs(vUv.x));
                    if (heat < 0.01) discard;
                    glow = mix(vec3(0.8, 0.07, 0.005), vec3(1.0, 0.3, 0.03), smoothstep(0.1, 0.55, heat));
                    glow = mix(glow, vec3(1.0, 0.62, 0.18), smoothstep(0.65, 1.0, heat)) * smoothstep(0.0, 0.3, heat) * mix(0.55, 1.15, uLight);
                    a = smoothstep(0.0, 0.4, heat) * 0.75;
                } else {
                    glow = vec3(1.0, 0.42, 0.08) * 3.0 * smoothstep(1.0, 0.2, r) * (1.0 - age) * step(0.25, noise(vec2(uTime * 9.0, phase * 80.0)));
                }
                body = mix(uFogColour, body, clear);
                gl_FragColor = vec4(glow * clear + body * a, a);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
            }`,
        // Colours come multiplied by their cover already: fire adds light, smoke hides what's behind, in one draw.
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
    });
}

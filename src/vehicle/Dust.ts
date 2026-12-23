import * as THREE from 'three';
import type { VehiclePhysics } from '@/vehicle/VehiclePhysics';
import type { SurfaceType } from '@/world/Surface';

const MAX = 700;

/** How each surface throws up dust: colour (sRGB), amount, how fast it settles. */
const SURFACE: Record<SurfaceType, { color: [number, number, number]; amount: number; gravity: number; size: number }> = {
    dirt: { color: [0.62, 0.53, 0.42], amount: 1.0, gravity: -0.15, size: 1 },
    mud: { color: [0.32, 0.25, 0.18], amount: 0.8, gravity: -3.5, size: 0.7 },   // heavy clods that fall back
    grass: { color: [0.55, 0.56, 0.42], amount: 0.25, gravity: -0.3, size: 0.8 },
    rock: { color: [0.62, 0.61, 0.58], amount: 0.45, gravity: -0.1, size: 0.9 },
    water: { color: [0.68, 0.79, 0.84], amount: 0.45, gravity: -4.5, size: 1.1 }, // spray that falls back
    asphalt: { color: [0.35, 0.36, 0.36], amount: 0.04, gravity: -0.1, size: 0.45 },
};

/**
 * Dust and dirt kicked up by the wheels: soft, round, fog-aware point sprites.
 * More when sliding sideways, spinning on launch or driving fast on loose ground;
 * a burst when a wheel lands hard.
 */
export class Dust {
    enabled = true;
    private points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
    private pos = new Float32Array(MAX * 3);
    private vel = new Float32Array(MAX * 3);
    private col = new Float32Array(MAX * 3);
    private size = new Float32Array(MAX);
    private alpha = new Float32Array(MAX);
    private age = new Float32Array(MAX);
    private life = new Float32Array(MAX);
    private grav = new Float32Array(MAX);
    private next = 0;
    private carry = [0, 0, 0, 0];
    private wasGrounded = [true, true, true, true];
    private tmp = new THREE.Color();

    constructor(scene: THREE.Scene) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
        const material = new THREE.ShaderMaterial({
            uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), uLight: { value: 1 }, uScale: { value: 600 } },
            vertexShader: /* glsl */ `
                attribute float aSize;
                attribute float aAlpha;
                attribute vec3 color;
                uniform float uScale;
                varying vec3 vColor;
                varying float vAlpha;
                #include <fog_pars_vertex>
                void main() {
                    vColor = color;
                    vAlpha = aAlpha;
                    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
                    float dist = -mvPosition.z;
                    // Dust right in front of the lens would cover the screen (a pale "flash"):
                    // fade it out within ~4 m of the camera and cap the sprite size.
                    vAlpha *= smoothstep(1.2, 4.0, dist);
                    gl_PointSize = min(aSize * uScale / max(dist, 0.1), 160.0);
                    gl_Position = projectionMatrix * mvPosition;
                    #include <fog_vertex>
                }`,
            fragmentShader: /* glsl */ `
                uniform float uLight;
                varying vec3 vColor;
                varying float vAlpha;
                #include <fog_pars_fragment>
                void main() {
                    float d = length(gl_PointCoord - 0.5);
                    float a = vAlpha * smoothstep(0.5, 0.1, d);
                    if (a < 0.01) discard;
                    gl_FragColor = vec4(vColor * uLight, a);
                    #include <colorspace_fragment>
                    #include <fog_fragment>
                }`,
            transparent: true,
            depthWrite: false,
            fog: true,
        });
        this.points = new THREE.Points(g, material);
        this.points.frustumCulled = false;
        this.points.renderOrder = 2;
        scene.add(this.points);
    }

    /** Per frame. `light` 0..1 dims the dust at night; `pixelScale` keeps sizes right at any resolution. */
    update(dt: number, car: VehiclePhysics, throttle: number, light: number, pixelScale: number): void {
        const m = this.points.material;
        m.uniforms.uLight.value = 0.25 + 0.75 * light;
        m.uniforms.uScale.value = pixelScale;
        if (this.enabled) this.emit(dt, car, throttle);
        this.simulate(dt);
    }

    shift(dx: number, dz: number): void {
        for (let i = 0; i < MAX; i++) { this.pos[i * 3] -= dx; this.pos[i * 3 + 2] -= dz; }
    }

    private emit(dt: number, car: VehiclePhysics, throttle: number): void {
        const speed = Math.abs(car.speed);
        car.wheels.forEach((w, i) => {
            const landed = w.grounded && !this.wasGrounded[i];
            this.wasGrounded[i] = w.grounded;
            if (!w.grounded) return;
            const s = SURFACE[w.surface];
            const slide = Math.min(1, w.slip / 4);                                  // sideways sliding
            const launch = throttle * Math.max(0, 1 - speed / 7) * (w.isFront ? 0.5 : 1); // spinning off the line
            const rolling = Math.min(1, speed / 25) * 0.35;                          // a trail at speed
            let rate = (slide * 1.2 + launch * 0.8 + rolling) * s.amount * 55;       // particles / second
            if (landed && w.load > 9000) rate += 600;                                // hard landing burst (one frame)
            this.carry[i] += rate * dt;
            while (this.carry[i] >= 1) {
                this.carry[i] -= 1;
                this.spawn(w.contactPoint, s, car.speed);
            }
        });
    }

    /** A puff of smoke rising from `at` (RENDER space). `dark`: 0 steam … 1 thick black. */
    smoke(at: THREE.Vector3, dark: number): void {
        const i = this.next, grey = 0.75 - 0.66 * dark;
        this.spawn(at, { color: [grey, grey, grey], amount: 1, gravity: 0.9, size: 0.7 + 0.5 * dark }, 0);
        this.pos[i * 3 + 1] = at.y;
        this.vel[i * 3] *= 0.3;
        this.vel[i * 3 + 2] *= 0.3;
        this.life[i] *= 1 + 0.6 * dark;
    }

    /** A bullet's puff off a surface at `at`, blown out along its `normal`; `surface` picks the colour. */
    puff(at: THREE.Vector3, normal: { x: number; y: number; z: number }, surface: SurfaceType): void {
        const r = Math.random, s = SURFACE[surface];
        for (let k = 0; k < 5; k++) {
            const i = this.next;
            this.spawn(at, s, 0);
            const out = 0.6 + r() * 1.6;
            this.pos[i * 3] = at.x + normal.x * 0.05;
            this.pos[i * 3 + 1] = at.y + normal.y * 0.05;
            this.pos[i * 3 + 2] = at.z + normal.z * 0.05;
            this.vel[i * 3] = normal.x * out + (r() - 0.5) * 0.8;
            this.vel[i * 3 + 1] = normal.y * out + (r() - 0.5) * 0.8 + 0.3;
            this.vel[i * 3 + 2] = normal.z * out + (r() - 0.5) * 0.8;
            this.life[i] = 0.5 + r() * 0.7;
            this.grav[i] = -1.05; // past -1: it barely grows (see simulate), so it stays a small puff
            this.size[i] = 0.12 + r() * 0.14;
        }
    }

    private spawn(at: THREE.Vector3, s: (typeof SURFACE)[SurfaceType], forwardSpeed: number): void {
        const i = this.next;
        this.next = (this.next + 1) % MAX;
        const r = Math.random;
        this.pos[i * 3] = at.x + (r() - 0.5) * 0.6;
        this.pos[i * 3 + 1] = at.y + 0.15;
        this.pos[i * 3 + 2] = at.z + (r() - 0.5) * 0.6;
        this.vel[i * 3] = (r() - 0.5) * 2.2;
        this.vel[i * 3 + 1] = 0.6 + r() * 1.6 + (s.gravity < -1 ? 2.5 : 0);
        this.vel[i * 3 + 2] = (r() - 0.5) * 2.2;
        this.age[i] = 0;
        this.life[i] = (1.4 + r() * 1.6) * (s.gravity < -1 ? 0.6 : 1) * (0.8 + Math.min(1, Math.abs(forwardSpeed) / 20) * 0.5);
        this.grav[i] = s.gravity;
        this.size[i] = s.size * (0.5 + r() * 0.4);
        const shade = 0.9 + r() * 0.2;
        this.tmp.setRGB(s.color[0] * shade, s.color[1] * shade, s.color[2] * shade, THREE.SRGBColorSpace);
        this.col[i * 3] = this.tmp.r; this.col[i * 3 + 1] = this.tmp.g; this.col[i * 3 + 2] = this.tmp.b;
    }

    private simulate(dt: number): void {
        const drag = Math.exp(-1.6 * dt);
        for (let i = 0; i < MAX; i++) {
            if (this.life[i] <= 0) { this.alpha[i] = 0; continue; }
            this.age[i] += dt;
            const t = this.age[i] / this.life[i];
            if (t >= 1) { this.life[i] = 0; this.alpha[i] = 0; continue; }
            this.vel[i * 3] *= drag;
            this.vel[i * 3 + 2] *= drag;
            this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * drag + this.grav[i] * dt;
            this.pos[i * 3] += this.vel[i * 3] * dt;
            this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
            this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
            this.size[i] += dt * (this.grav[i] < -1 ? 0.2 : 1.6);                 // dust billows, mud doesn't
            this.alpha[i] = 0.55 * Math.min(1, t * 6) * (1 - t) * (1 - t);
        }
        const g = this.points.geometry;
        for (const a of ['position', 'color', 'aSize', 'aAlpha']) g.attributes[a].needsUpdate = true;
    }
}

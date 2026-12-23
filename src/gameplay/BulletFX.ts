import * as THREE from 'three';

/** Tracers and sparks share one pool (one draw call). */
const MAX = 256;
const TRACER_SPEED = 320;   // m/s: fast, but slow enough to see a few frames of flight
const TRACER_LENGTH = 5;    // m: the bright bolt
const TRACER_MIN_LIFE = 0.05; // s: even a point-blank shot shows for a few frames
const TRACER_WIDTH = 0.035; // m: real width up close; far away it never gets thinner than ~1.6 px
const SPARK_WIDTH = 0.022;
const GRAVITY = 9.8;

const Kind = { Free: 0, Tracer: 1, Spark: 2 } as const;
type Kind = (typeof Kind)[keyof typeof Kind];

/**
 * Bullet effects, in one draw call: tracers (a short glowing bolt that flies from the muzzle to
 * where the bullet stopped) and sparks thrown off whatever it hit. Each one is a strip turned to
 * face the camera, so it has a real width (WebGL lines are 1 px).
 * Positions are RENDER space and move with floating-origin shifts.
 */
export class BulletFX {
    private kind = new Uint8Array(MAX);
    /** Tracer: start and end of the flight. Spark: position and velocity. */
    private a = new Float32Array(MAX * 3);
    private b = new Float32Array(MAX * 3);
    private age = new Float32Array(MAX);
    private life = new Float32Array(MAX);
    private next = 0;
    private from: THREE.InstancedBufferAttribute;
    private to: THREE.InstancedBufferAttribute;
    /** alpha, width (m), heat (0 orange … 1 white). */
    private look: THREE.InstancedBufferAttribute;
    private mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

    constructor(scene: THREE.Scene) {
        const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); // x across -0.5…0.5, y along 0 (tail) … 1 (head)
        const g = new THREE.InstancedBufferGeometry();
        g.index = plane.index;
        g.setAttribute('position', plane.attributes.position);
        g.setAttribute('uv', plane.attributes.uv);
        const attr = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX * n), n).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;
        g.setAttribute('aFrom', this.from = attr(3));
        g.setAttribute('aTo', this.to = attr(3));
        g.setAttribute('aLook', this.look = attr(3));
        g.instanceCount = 0;
        const material = new THREE.ShaderMaterial({
            uniforms: { uPx: { value: 0.001 } },
            vertexShader: /* glsl */ `
                precision highp float;
                attribute vec3 aFrom;
                attribute vec3 aTo;
                attribute vec3 aLook;
                uniform float uPx;
                varying vec2 vUv;
                varying float vAlpha;
                varying float vHeat;
                void main() {
                    vec3 p = mix(aFrom, aTo, position.y);
                    vec3 toCam = cameraPosition - p;
                    vec3 side = cross(aTo - aFrom, toCam);
                    float l = length(side);
                    side = l > 1e-8 ? side / l : vec3(1.0, 0.0, 0.0);
                    // Never thinner than ~1.6 px; what is widened past its real size is dimmed a little.
                    float wanted = length(toCam) * uPx * 1.6;
                    float w = max(aLook.y, wanted);
                    vAlpha = aLook.x * mix(0.55, 1.0, clamp(aLook.y / w, 0.0, 1.0));
                    vHeat = aLook.z;
                    vUv = vec2(position.x * 2.0, position.y);
                    gl_Position = projectionMatrix * viewMatrix * vec4(p + side * w * position.x, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                precision highp float;
                varying vec2 vUv;
                varying float vAlpha;
                varying float vHeat;
                void main() {
                    float across = 1.0 - abs(vUv.x);
                    float core = across * across * across;
                    // Bright at the head, fading towards the tail; a soft tip.
                    float along = vUv.y * vUv.y * smoothstep(1.0, 0.9, vUv.y);
                    float a = vAlpha * along * (0.35 * across + 0.65 * core);
                    if (a < 0.003) discard;
                    vec3 hot = mix(vec3(1.0, 0.42, 0.1), vec3(1.0, 0.93, 0.75), clamp(core * (0.4 + vHeat), 0.0, 1.0));
                    gl_FragColor = vec4(hot * 2.2, a);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
            transparent: true,
            depthWrite: false,
            blending: THREE.AdditiveBlending,
            side: THREE.DoubleSide,
        });
        this.mesh = new THREE.Mesh(g, material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 3;
        // World size of one pixel, per metre from the camera, from whichever camera is drawing.
        this.mesh.onBeforeRender = (renderer, _scene, camera) => {
            const h = renderer.getDrawingBufferSize(_size).y || 1;
            material.uniforms.uPx.value = 2 / (camera.projectionMatrix.elements[5] * h);
        };
        scene.add(this.mesh);
    }

    /** A bullet flying from `from` to `to` (where it stopped). */
    tracer(from: THREE.Vector3, to: THREE.Vector3): void {
        const i = this.take(Kind.Tracer);
        this.a.set([from.x, from.y, from.z], i * 3);
        this.b.set([to.x, to.y, to.z], i * 3);
        const d = from.distanceTo(to);
        this.life[i] = Math.max(TRACER_MIN_LIFE, (d + TRACER_LENGTH * 0.5) / TRACER_SPEED);
    }

    /**
     * A bullet hitting something solid at `at`, whose surface faces `normal`: sparks bounce off it.
     * `hard`: 0 earth (a couple), 0.5 a wall or rock, 1 metal (a shower).
     */
    impact(at: THREE.Vector3, normal: { x: number; y: number; z: number }, hard: number): void {
        const r = Math.random, n = Math.round(3 + hard * 10 + r() * 3);
        for (let k = 0; k < n; k++) {
            const i = this.take(Kind.Spark);
            this.a.set([at.x + normal.x * 0.03, at.y + normal.y * 0.03, at.z + normal.z * 0.03], i * 3);
            // Out of the surface in a wide cone.
            const speed = (3 + r() * 6) * (0.6 + 0.6 * hard);
            const vx = normal.x + (r() - 0.5) * 1.6, vy = normal.y + (r() - 0.5) * 1.6 + 0.4, vz = normal.z + (r() - 0.5) * 1.6;
            const len = Math.hypot(vx, vy, vz) || 1;
            this.b.set([vx / len * speed, vy / len * speed, vz / len * speed], i * 3);
            this.life[i] = 0.12 + r() * 0.25 * (0.5 + hard);
        }
    }

    update(dt: number): void {
        let count = 0;
        for (let i = 0; i < MAX; i++) {
            const kind = this.kind[i];
            if (kind === Kind.Free) continue;
            const t = (this.age[i] += dt) / this.life[i];
            if (t >= 1) { this.kind[i] = Kind.Free; continue; }
            const a = i * 3;
            if (kind === Kind.Tracer) {
                const ax = this.a[a], ay = this.a[a + 1], az = this.a[a + 2];
                const dx = this.b[a] - ax, dy = this.b[a + 1] - ay, dz = this.b[a + 2] - az;
                const d = Math.hypot(dx, dy, dz) || 1;
                // How far the bolt's head has gone: it leaves the barrel already half out.
                const s = TRACER_LENGTH * 0.5 + t * (d + TRACER_LENGTH * 0.5);
                const head = Math.min(d, s) / d, tail = Math.min(d, Math.max(0, s - TRACER_LENGTH)) / d;
                this.from.setXYZ(count, ax + dx * tail, ay + dy * tail, az + dz * tail);
                this.to.setXYZ(count, ax + dx * head, ay + dy * head, az + dz * head);
                this.look.setXYZ(count, 0.95 * (1 - 0.4 * t), TRACER_WIDTH, 0.55);
            } else {
                this.b[a + 1] -= GRAVITY * dt;
                const drag = Math.exp(-3 * dt);
                this.b[a] *= drag; this.b[a + 1] *= drag; this.b[a + 2] *= drag;
                this.a[a] += this.b[a] * dt; this.a[a + 1] += this.b[a + 1] * dt; this.a[a + 2] += this.b[a + 2] * dt;
                // A streak along its flight (as a camera would blur it).
                const k = 0.045;
                this.from.setXYZ(count, this.a[a] - this.b[a] * k, this.a[a + 1] - this.b[a + 1] * k, this.a[a + 2] - this.b[a + 2] * k);
                this.to.setXYZ(count, this.a[a], this.a[a + 1], this.a[a + 2]);
                this.look.setXYZ(count, 1 - t * t, SPARK_WIDTH, 1 - 0.7 * t);
            }
            count++;
        }
        this.mesh.geometry.instanceCount = count;
        this.from.needsUpdate = this.to.needsUpdate = this.look.needsUpdate = true;
    }

    shift(dx: number, dz: number): void {
        for (let i = 0; i < MAX; i++) {
            this.a[i * 3] -= dx; this.a[i * 3 + 2] -= dz;
            if (this.kind[i] === Kind.Tracer) { this.b[i * 3] -= dx; this.b[i * 3 + 2] -= dz; }
        }
    }

    clear(): void {
        this.kind.fill(Kind.Free);
        this.mesh.geometry.instanceCount = 0;
    }

    /** The next slot, the oldest if all are busy. */
    private take(kind: Kind): number {
        const i = this.next;
        this.next = (this.next + 1) % MAX;
        this.kind[i] = kind;
        this.age[i] = 0;
        return i;
    }
}

const _size = new THREE.Vector2();

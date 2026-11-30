import * as THREE from 'three';

const MAX_BIRDS = 48;

interface Bird {
    /** Offset within the flock's formation (metres, flock space: x right, z forward). */
    slot: THREE.Vector3;
    phase: number;
    flapSpeed: number;
    size: number;
}

interface Flock {
    pos: THREE.Vector3;       // render space
    heading: number;          // radians, around Y
    speed: number;            // m/s
    turn: number;             // current turn rate
    wander: number;           // noise phase for steering
    altitude: number;         // metres above the ground it aims for
    birds: Bird[];
}

/**
 * Flocks of simple bird silhouettes (a body and two flapping wings) drifting across the sky
 * around the player. Purely decorative: one instanced draw call, no physics.
 * Wings flap in the vertex shader (each bird has its own phase); flocks wander with smooth
 * random turns, stay within a ring around the camera, and are replaced ahead when they stray.
 */
export class Birds {
    private mesh: THREE.InstancedMesh;
    private flocks: Flock[] = [];
    private time = { value: 0 };
    private visibility = 1;
    private groundHeight: (x: number, z: number) => number;
    private m = new THREE.Matrix4();
    private q = new THREE.Quaternion();
    private s = new THREE.Vector3();
    private p = new THREE.Vector3();
    private euler = new THREE.Euler();

    constructor(scene: THREE.Scene, groundHeight: (x: number, z: number) => number) {
        this.groundHeight = groundHeight;
        // Dark silhouettes against the sky, as birds look in real life — no fog (it would fade
        // them into the sky colour).
        const material = new THREE.MeshBasicMaterial({ color: 0x15171a, side: THREE.DoubleSide, fog: false });
        material.onBeforeCompile = (shader) => {
            shader.uniforms.uTime = this.time;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aWing;')
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    #ifdef USE_INSTANCING
                        // Per-bird phase and flap speed are packed in the instance colour.
                        float phase = instanceColor.r * 6.2831;
                        float speed = 7.0 + instanceColor.g * 5.0;
                        float glide = step(0.82, fract(uTime * 0.07 + instanceColor.b));   // sometimes glide
                        float flap = mix(sin(uTime * speed + phase), 0.15, glide);
                        transformed.y += flap * aWing * 0.55;
                    #endif`)
                .replace('#include <color_vertex>', ''); // instance colour is data, not colour
        };
        this.mesh = new THREE.InstancedMesh(makeBirdGeometry(), material, MAX_BIRDS);
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.frustumCulled = false;
        this.mesh.count = 0;
        this.mesh.name = 'birds';
        scene.add(this.mesh);
    }

    /** Per frame. `daylight` 0..1 — birds only fly by day. */
    update(dt: number, camera: THREE.Vector3, daylight: number): void {
        this.time.value += dt;
        const target = THREE.MathUtils.smoothstep(daylight, 0.25, 0.6);
        this.visibility += (target - this.visibility) * Math.min(1, dt * 0.5);
        if (this.flocks.length === 0) for (let i = 0; i < 4; i++) this.flocks.push(this.spawnFlock(camera, true));

        let n = 0;
        for (let fi = 0; fi < this.flocks.length; fi++) {
            const f = this.flocks[fi];
            // Wander: smooth random turning, plus a pull back towards the player if far away.
            f.wander += dt * 0.15;
            const toCam = Math.atan2(camera.x - f.pos.x, camera.z - f.pos.z);
            const dist = Math.hypot(camera.x - f.pos.x, camera.z - f.pos.z);
            const pull = THREE.MathUtils.smoothstep(dist, 220, 380);
            let desiredTurn = Math.sin(f.wander * 1.7) * 0.12 + Math.sin(f.wander * 0.63) * 0.08;
            desiredTurn += wrap(toCam - f.heading) * pull * 0.5;
            f.turn += (desiredTurn - f.turn) * Math.min(1, dt * 0.8);
            f.heading += f.turn * dt;
            f.pos.x += Math.sin(f.heading) * f.speed * dt;
            f.pos.z += Math.cos(f.heading) * f.speed * dt;
            const ground = this.groundHeight(f.pos.x, f.pos.z);
            f.pos.y += (ground + f.altitude - f.pos.y) * Math.min(1, dt * 0.3);
            if (dist > 520) { this.flocks[fi] = this.spawnFlock(camera, false); continue; }

            // Birds: formation slot, a little individual drift, banking into turns.
            const bank = THREE.MathUtils.clamp(-f.turn * 2.5, -0.5, 0.5);
            const sin = Math.sin(f.heading), cos = Math.cos(f.heading);
            for (const b of f.birds) {
                if (n >= MAX_BIRDS) break;
                const t = this.time.value * 0.4 + b.phase;
                const ox = b.slot.x + Math.sin(t * 1.3) * 1.2;
                const oy = b.slot.y + Math.sin(t * 0.9) * 0.8;
                const oz = b.slot.z + Math.cos(t * 1.1) * 1.2;
                this.p.set(f.pos.x + ox * cos + oz * sin, f.pos.y + oy, f.pos.z - ox * sin + oz * cos);
                this.euler.set(0, f.heading, bank, 'YXZ');
                this.q.setFromEuler(this.euler);
                this.s.setScalar(b.size * this.visibility);
                this.mesh.setMatrixAt(n, this.m.compose(this.p, this.q, this.s));
                this.mesh.setColorAt(n, _c.setRGB(b.phase / 6.2831 % 1, b.flapSpeed, (b.phase * 0.37) % 1));
                n++;
            }
        }
        this.mesh.count = this.visibility > 0.01 ? n : 0;
        this.mesh.instanceMatrix.needsUpdate = true;
        if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const f of this.flocks) { f.pos.x -= dx; f.pos.z -= dz; }
    }

    private spawnFlock(camera: THREE.Vector3, initial: boolean): Flock {
        const r = Math.random;
        const angle = r() * Math.PI * 2;
        const dist = initial ? 90 + r() * 220 : 300 + r() * 120;
        const pos = new THREE.Vector3(camera.x + Math.sin(angle) * dist, 0, camera.z + Math.cos(angle) * dist);
        const altitude = 40 + r() * 60;
        pos.y = this.groundHeight(pos.x, pos.z) + altitude;
        // Head roughly across the player's view, so flocks pass by rather than straight away.
        const heading = angle + Math.PI + (r() - 0.5) * 1.6;
        const count = 5 + Math.floor(r() * 8);
        const birds: Bird[] = [];
        const vee = r() < 0.5; // loose V, or a looser cloud
        for (let i = 0; i < count; i++) {
            const side = i % 2 === 0 ? 1 : -1, rank = Math.ceil(i / 2);
            const slot = vee
                ? new THREE.Vector3(side * rank * 3.4, (r() - 0.5) * 1.8, -rank * 2.9)
                : new THREE.Vector3((r() - 0.5) * 18, (r() - 0.5) * 6, (r() - 0.5) * 16);
            birds.push({ slot, phase: r() * Math.PI * 2, flapSpeed: r(), size: 1.2 + r() * 0.7 }); // a bit larger than life, so they read at a distance
        }
        return { pos, heading, speed: 9 + r() * 5, turn: 0, wander: r() * 100, altitude, birds };
    }
}

const _c = new THREE.Color();

function wrap(a: number): number {
    return Math.atan2(Math.sin(a), Math.cos(a));
}

/**
 * A bird silhouette, ~1.6 m wingspan, facing +Z: a slim body and two swept wings.
 * `aWing` = how far along the wing a vertex is (0 at the body, 1 at the tip) — drives the flap.
 */
function makeBirdGeometry(): THREE.BufferGeometry {
    const pos: number[] = [], wing: number[] = [];
    const tri = (a: number[], b: number[], c: number[], wa: number, wb: number, wc: number) => {
        pos.push(...a, ...b, ...c);
        wing.push(wa, wb, wc);
    };
    // Body: a thin diamond.
    tri([0, 0, 0.45], [0.07, 0, 0], [0, 0, -0.35], 0, 0, 0);
    tri([0, 0, 0.45], [0, 0, -0.35], [-0.07, 0, 0], 0, 0, 0);
    // Wings: swept back, slightly raised elbow; tips flap.
    for (const s of [1, -1]) {
        tri([0, 0, 0.15], [s * 0.42, 0.05, 0.02], [0, 0, -0.12], 0, 0.5, 0);
        tri([s * 0.42, 0.05, 0.02], [s * 0.8, 0.0, -0.22], [0, 0, -0.12], 0.5, 1, 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(wing, 1));
    return g;
}

import * as THREE from 'three';
import { WIND_WAY } from '@/environment/Wind';

const MAX = 40;

/** Your breath in the cold: a small cloud with every breath out, carried off by the wind. */
export class BreathMist {
    readonly points: THREE.Points<THREE.BufferGeometry, THREE.ShaderMaterial>;
    private pos = new Float32Array(MAX * 3);
    private look = new Float32Array(MAX * 2); // size (m), alpha
    private vel = new Float32Array(MAX * 3);
    private age = new Float32Array(MAX).fill(9);
    private next = 0;
    private cycle = 0;
    private owed = 0;

    constructor() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
        g.setAttribute('aLook', new THREE.BufferAttribute(this.look, 2).setUsage(THREE.DynamicDrawUsage));
        this.points = new THREE.Points(g, new THREE.ShaderMaterial({
            transparent: true, depthWrite: false,
            uniforms: { uScale: { value: 600 }, uLight: { value: 1 } },
            vertexShader: /* glsl */ `
                attribute vec2 aLook;
                uniform float uScale;
                varying float vAlpha;
                void main() {
                    vec4 v = modelViewMatrix * vec4(position, 1.0);
                    vAlpha = aLook.y;
                    gl_PointSize = min(uScale * 0.5, aLook.x * uScale / max(0.1, -v.z));
                    gl_Position = projectionMatrix * v;
                }`,
            fragmentShader: /* glsl */ `
                uniform float uLight;
                varying float vAlpha;
                void main() {
                    float r = length(gl_PointCoord - 0.5) * 2.0;
                    gl_FragColor = vec4(vec3(0.62, 0.68, 0.74) * uLight, vAlpha * pow(max(0.0, 1.0 - r), 1.6));
                }`,
        }));
        this.points.frustumCulled = false;
        this.points.visible = false;
        this.points.renderOrder = 4;
    }

    /**
     * Per frame. `cold` 0 … 1 (0 = nothing to see), `winded` 0 … 1 (quicker breaths), from `mouth` out along
     * `way`; `scale`: pixels a metre covers at one metre.
     */
    update(dt: number, cold: number, winded: number, mouth: THREE.Vector3, way: THREE.Vector3, wind: number, light: number, scale: number): void {
        const every = 3.6 - 2.1 * winded, out = 0.8 - 0.3 * winded;
        this.cycle = (this.cycle + dt) % every;
        if (cold > 0.05 && this.cycle < out) {
            for (this.owed += dt * 11; this.owed >= 1; this.owed--) {
                const i = this.next = (this.next + 1) % MAX, r = () => Math.random() - 0.5;
                this.age[i] = 0;
                this.look[i * 2 + 1] = cold; // kept until it's drawn, below
                this.pos.set([mouth.x + r() * 0.04, mouth.y + r() * 0.02, mouth.z + r() * 0.04], i * 3);
                this.vel.set([way.x * 0.8 + r() * 0.4, way.y * 0.8 + 0.08 + r() * 0.2, way.z * 0.8 + r() * 0.4], i * 3);
            }
        }
        let any = false;
        for (let i = 0; i < MAX; i++) {
            const life = 1.5;
            if (this.age[i] >= life) { this.look[i * 2] = this.look[i * 2 + 1] = 0; continue; }
            any = true;
            this.age[i] += dt;
            const a = Math.min(1, this.age[i] / life), drag = Math.exp(-2.2 * dt), carried = 2.6 * wind * a;
            for (let k = 0; k < 3; k++) this.vel[i * 3 + k] *= drag;
            this.pos[i * 3] += (this.vel[i * 3] + WIND_WAY.x * carried) * dt;
            this.pos[i * 3 + 1] += (this.vel[i * 3 + 1] + 0.05) * dt;
            this.pos[i * 3 + 2] += (this.vel[i * 3 + 2] + WIND_WAY.y * carried) * dt;
            this.look[i * 2] = 0.08 + 0.5 * Math.sqrt(a);
            this.look[i * 2 + 1] = 0.075 * cold * Math.min(1, a * 6) * (1 - a) ** 1.5;
        }
        this.points.visible = any;
        if (!any) return;
        this.points.material.uniforms.uScale.value = scale;
        this.points.material.uniforms.uLight.value = 0.1 + 0.9 * light;
        this.points.geometry.attributes.position.needsUpdate = this.points.geometry.attributes.aLook.needsUpdate = true;
    }

    /** The floating origin moved. */
    shift(dx: number, dz: number): void {
        for (let i = 0; i < MAX; i++) { this.pos[i * 3] -= dx; this.pos[i * 3 + 2] -= dz; }
    }
}

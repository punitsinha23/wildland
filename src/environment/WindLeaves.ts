import * as THREE from 'three';
import { WIND_WAY } from '@/environment/Wind';

const BOX = new THREE.Vector3(34, 11, 34);

/**
 * Leaves torn off and blown along in a storm. One draw call; like the rain, each leaf's place is
 * worked out in the shader, in a box that goes with the camera.
 */
export class WindLeaves {
    readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
    private max: number;
    private drift = new THREE.Vector2();
    private clock = 0;

    constructor(max: number) {
        this.max = max;
        const quad = new THREE.PlaneGeometry(1, 1), geo = new THREE.InstancedBufferGeometry();
        geo.index = quad.index;
        geo.setAttribute('position', quad.getAttribute('position'));
        const at = new Float32Array(max * 4);
        for (let i = 0; i < at.length; i++) at[i] = Math.random();
        geo.setAttribute('aAt', new THREE.InstancedBufferAttribute(at, 4));
        geo.instanceCount = 0;
        this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: {
                uClock: { value: 0 }, uDrift: { value: this.drift }, uEye: { value: new THREE.Vector3() }, uBox: { value: BOX },
                uLight: { value: 1 }, uWay: { value: WIND_WAY },
            },
            vertexShader: /* glsl */ `
                attribute vec4 aAt;
                uniform float uClock;
                uniform vec2 uDrift, uWay;
                uniform vec3 uEye, uBox;
                varying vec2 vUv;
                varying float vTone, vFacing;
                void main() {
                    float r = aAt.w, r2 = fract(r * 17.31), t = uClock * (0.8 + 0.5 * r2) + r * 60.0;
                    vec3 p = aAt.xyz * uBox;
                    // Most skim the ground; whirled up and down, and to and fro.
                    p.xz += uDrift + vec2(-uWay.y, uWay.x) * sin(t * 0.9) * 1.6 + uWay * sin(t * 0.6 + 2.0) * 1.5;
                    p.y += sin(t * 1.3) * 0.7 + sin(t * 2.9) * 0.2 - uClock * 0.35;
                    p = mod(p - uEye + uBox * 0.5, uBox) - uBox * 0.5;
                    float away = length(p);
                    // None in your eye, and none popping in at the far side.
                    float size = (0.05 + 0.07 * r2) * smoothstep(1.0, 2.2, away) * (1.0 - smoothstep(0.38, 0.5, max(abs(p.x), abs(p.z)) / uBox.x)) * (1.0 - smoothstep(0.4, 0.5, abs(p.y) / uBox.y));
                    float a = t * 5.0, b = t * 3.3 + r * 9.0;
                    mat3 turn = mat3(cos(a), 0.0, -sin(a), 0.0, 1.0, 0.0, sin(a), 0.0, cos(a)) * mat3(1.0, 0.0, 0.0, 0.0, cos(b), sin(b), 0.0, -sin(b), cos(b));
                    vUv = position.xy * 2.0;
                    vTone = r;
                    vFacing = 0.6 + 0.4 * abs((turn * vec3(0.0, 0.0, 1.0)).y);
                    gl_Position = projectionMatrix * viewMatrix * vec4(uEye + p + turn * (position * vec3(1.0, 0.6, 1.0)) * size, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                uniform float uLight;
                varying vec2 vUv;
                varying float vTone, vFacing;
                void main() {
                    // Pointed at both ends.
                    if (abs(vUv.y) > 1.0 - vUv.x * vUv.x) discard;
                    vec3 c = mix(vec3(0.16, 0.085, 0.03), vec3(0.09, 0.1, 0.03), step(0.55, vTone));
                    gl_FragColor = vec4(c * vFacing * uLight, 1.0);
                }`,
        }));
        this.mesh.frustumCulled = false; // placed by the shader
        this.mesh.visible = false;
    }

    /** Per frame. `power`: the wind 0 … 1; `daylight` 0 … 1. */
    update(dt: number, camera: THREE.Vector3, power: number, steady: number, daylight: number): void {
        // As many as the storm (not the gust) calls for: they don't appear and vanish with every gust.
        const count = Math.floor(this.max * THREE.MathUtils.smoothstep(steady, 0.2, 0.9));
        this.mesh.visible = count > 0;
        if (!count) return;
        this.mesh.geometry.instanceCount = count;
        this.clock = (this.clock + dt * (0.6 + 0.8 * power)) % 3600;
        const go = dt * (1.5 + 11 * power);
        this.drift.set((this.drift.x + WIND_WAY.x * go) % BOX.x, (this.drift.y + WIND_WAY.y * go) % BOX.z);
        const u = this.mesh.material.uniforms;
        u.uClock.value = this.clock;
        u.uEye.value.copy(camera);
        u.uLight.value = 0.12 + 0.88 * daylight;
    }
}

import * as THREE from 'three';
import { WIND_WAY } from '@/environment/Wind';

/**
 * Rain streaks: one draw call. Each drop is a short line whose position is computed in the
 * vertex shader: it falls with time and wraps around a box that follows the camera, so a few
 * thousand lines look like rain everywhere you go. Nothing is updated per drop on the CPU.
 *
 * What keeps it from looking fake: many faint drops rather than a few bright ones; each drop
 * has its own speed, length and brightness; a streak fades from its head to its tail (motion
 * blur, not a stick); and drops very close to the camera fade out, since a streak a metre
 * from your eye would cover half the screen.
 */
export class Rain {
    readonly mesh: THREE.LineSegments;
    private material: THREE.ShaderMaterial;
    private max: number;
    /** How far the wind has carried the drops (within the box). */
    private drift = new THREE.Vector2();

    constructor(maxDrops: number) {
        this.max = maxDrops;
        const pos = new Float32Array(maxDrops * 6);
        const end = new Float32Array(maxDrops * 2);
        const rnd = new Float32Array(maxDrops * 2);
        for (let i = 0; i < maxDrops; i++) {
            const x = Math.random(), y = Math.random(), z = Math.random();
            pos.set([x, y, z, x, y, z], i * 6);
            end[i * 2 + 1] = 1; // second vertex of each line is the streak's tail
            const r = Math.random();
            rnd[i * 2] = rnd[i * 2 + 1] = r; // per-drop variation (speed, length, brightness)
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
        geo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
        this.material = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: {
                uTime: { value: 0 },
                uCenter: { value: new THREE.Vector3() },
                uBox: { value: new THREE.Vector3(40, 24, 40) },
                uFall: { value: 17 },
                uWind: { value: new THREE.Vector2(1.8, 0.9) },
                uDrift: { value: this.drift },
                uLength: { value: 0.42 },
                uOpacity: { value: 0 },
                uBright: { value: 1 },
            },
            vertexShader: /* glsl */ `
                attribute float aEnd;
                attribute float aRand;
                uniform float uTime, uFall, uLength;
                uniform vec3 uCenter, uBox;
                uniform vec2 uWind, uDrift;
                varying float vAlpha;
                void main() {
                    float speed = 0.8 + 0.4 * aRand;                   // light and heavy drops
                    vec3 vel = vec3(uWind.x, -uFall * speed, uWind.y);
                    // Falling, then wrapped into a box centred on the camera.
                    vec3 p = position * uBox + vec3(uDrift.x, vel.y * uTime, uDrift.y);
                    p = mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5 + uCenter;
                    // The tail trails back along the fall direction (longer for faster drops).
                    p -= normalize(vel) * uLength * (0.6 + 0.8 * aRand) * aEnd;
                    float dist = length(p - uCenter);
                    // Close to the eye: fade out (no giant streaks). Far: thin out into the fog.
                    float nearFade = smoothstep(1.5, 5.0, dist);
                    float farFade = 1.0 - smoothstep(uBox.x * 0.3, uBox.x * 0.5, dist);
                    // Bright head, transparent tail; some drops fainter than others.
                    vAlpha = nearFade * farFade * (1.0 - aEnd) * (0.35 + 0.65 * fract(aRand * 7.31));
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                uniform float uOpacity, uBright;
                varying float vAlpha;
                void main() {
                    gl_FragColor = vec4(vec3(0.75, 0.8, 0.88) * uBright, uOpacity * vAlpha);
                }`,
        });
        this.mesh = new THREE.LineSegments(geo, this.material);
        this.mesh.frustumCulled = false; // positions come from the shader
        this.mesh.renderOrder = 3;
        this.mesh.visible = false;
    }

    /** `intensity` 0..1 (more drops and stronger), `daylight` 0..1 (dimmer at night), `wind` 0..1 drives it sideways. */
    update(time: number, dt: number, camera: THREE.Vector3, intensity: number, daylight: number, wind: number): void {
        this.mesh.visible = intensity > 0.01;
        if (!this.mesh.visible) return;
        const u = this.material.uniforms;
        const blow = 2 + 8 * wind, box = u.uBox.value as THREE.Vector3;
        u.uWind.value.copy(WIND_WAY).multiplyScalar(blow);
        this.drift.set((this.drift.x + WIND_WAY.x * blow * dt) % box.x, (this.drift.y + WIND_WAY.y * blow * dt) % box.z);
        u.uTime.value = time % 1000; // keep the float small
        u.uCenter.value.copy(camera);
        u.uOpacity.value = 0.22 + 0.23 * intensity;
        u.uBright.value = 0.3 + 0.7 * daylight;
        this.mesh.geometry.setDrawRange(0, Math.floor(this.max * (0.35 + 0.65 * intensity)) * 2);
    }
}

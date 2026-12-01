import * as THREE from 'three';

/**
 * Rain streaks: one draw call. Each drop is a short line whose position is computed in the
 * vertex shader: it falls with time and wraps around a box that follows the camera, so a few
 * thousand lines look like rain everywhere you go. Nothing is updated per drop on the CPU.
 */
export class Rain {
    readonly mesh: THREE.LineSegments;
    private material: THREE.ShaderMaterial;
    private max: number;

    constructor(maxDrops: number) {
        this.max = maxDrops;
        const pos = new Float32Array(maxDrops * 6);
        const end = new Float32Array(maxDrops * 2);
        for (let i = 0; i < maxDrops; i++) {
            const x = Math.random(), y = Math.random(), z = Math.random();
            pos.set([x, y, z, x, y, z], i * 6);
            end[i * 2 + 1] = 1; // second vertex of each line is the streak's top
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
        this.material = new THREE.ShaderMaterial({
            transparent: true,
            depthWrite: false,
            uniforms: {
                uTime: { value: 0 },
                uCenter: { value: new THREE.Vector3() },
                uBox: { value: new THREE.Vector3(46, 26, 46) },
                uFall: { value: 20 },
                uWind: { value: new THREE.Vector2(2.5, 1.2) },
                uLength: { value: 0.75 },
                uOpacity: { value: 0 },
                uBright: { value: 1 },
            },
            vertexShader: /* glsl */ `
                attribute float aEnd;
                uniform float uTime, uFall, uLength;
                uniform vec3 uCenter, uBox;
                uniform vec2 uWind;
                varying float vFade;
                void main() {
                    vec3 vel = vec3(uWind.x, -uFall, uWind.y);
                    // Falling, then wrapped into a box centred on the camera.
                    vec3 p = position * uBox + vel * uTime;
                    p = mod(p - uCenter + uBox * 0.5, uBox) - uBox * 0.5 + uCenter;
                    // The top end trails back along the fall direction (a streak).
                    p -= normalize(vel) * uLength * aEnd;
                    vec3 d = p - uCenter;
                    vFade = 1.0 - smoothstep(0.25, 0.5, length(d.xz) / uBox.x); // soft edge of the box
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                uniform float uOpacity, uBright;
                varying float vFade;
                void main() {
                    gl_FragColor = vec4(vec3(0.72, 0.78, 0.86) * uBright, uOpacity * vFade);
                }`,
        });
        this.mesh = new THREE.LineSegments(geo, this.material);
        this.mesh.frustumCulled = false; // positions come from the shader
        this.mesh.renderOrder = 3;
        this.mesh.visible = false;
    }

    /** `intensity` 0..1 (more drops and stronger), `daylight` 0..1 (dimmer at night). */
    update(time: number, camera: THREE.Vector3, intensity: number, daylight: number): void {
        this.mesh.visible = intensity > 0.01;
        if (!this.mesh.visible) return;
        const u = this.material.uniforms;
        u.uTime.value = time % 1000; // keep the float small
        u.uCenter.value.copy(camera);
        u.uOpacity.value = 0.25 + 0.3 * intensity;
        u.uBright.value = 0.3 + 0.7 * daylight;
        this.mesh.geometry.setDrawRange(0, Math.floor(this.max * intensity) * 2);
    }
}

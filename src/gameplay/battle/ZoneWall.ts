import * as THREE from 'three';
import type { Circle } from '@/gameplay/battle/Zone';

/** How far the wall reaches below and above the camera (m): it follows you up and down, so it never ends in sight. */
const BELOW = 200;
const ABOVE = 320;

/**
 * The battle zone's edge, drawn in the world: a tall see-through wall of slanted blue
 * stripes that drift upward. Seen through fog from far away, so fog is off.
 */
export class ZoneWall {
    private readonly mesh: THREE.Mesh<THREE.CylinderGeometry, THREE.ShaderMaterial>;

    constructor(scene: THREE.Scene) {
        const geometry = new THREE.CylinderGeometry(1, 1, 1, 360, 1, true); // 1 km round: ~17 m a side
        geometry.translate(0, 0.5, 0); // the bottom at y = 0, so scaling stretches it upward
        const material = new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uRadius: { value: 1 }, uHeight: { value: 1 }, uColor: { value: new THREE.Color('#3aa0ff') } },
            vertexShader: /* glsl */`
                varying vec2 vUv;
                void main() {
                    vUv = uv;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: /* glsl */`
                uniform float uTime, uRadius, uHeight;
                uniform vec3 uColor;
                varying vec2 vUv;
                void main() {
                    // Metres round the wall and up it, so the stripes keep their size however big the circle is.
                    float around = vUv.x * 6.2831853 * uRadius, up = vUv.y * uHeight;
                    float stripe = smoothstep(0.35, 0.5, abs(fract((around + up) / 9.0 + uTime * 0.12) - 0.5) * 2.0);
                    // Fades out towards the top and bottom ends.
                    float ends = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
                    float a = (0.16 + 0.22 * stripe) * ends;
                    gl_FragColor = vec4(uColor * (0.8 + 0.5 * stripe), a);
                }`,
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: false,
        });
        this.mesh = new THREE.Mesh(geometry, material);
        this.mesh.frustumCulled = false;
        this.mesh.renderOrder = 5;
        this.mesh.visible = false;
        scene.add(this.mesh);
    }

    /** Per frame: `c` in RENDER space (null hides it), the camera's height and the time (s). */
    update(c: Circle | null, cameraY: number, time: number): void {
        const show = c !== null && c.r > 0.5;
        this.mesh.visible = show;
        if (!show) return;
        const h = BELOW + ABOVE;
        this.mesh.position.set(c.x, cameraY - BELOW, c.z);
        this.mesh.scale.set(c.r, h, c.r);
        const u = this.mesh.material.uniforms;
        u.uTime.value = time;
        u.uRadius.value = c.r;
        u.uHeight.value = h;
    }

    dispose(): void {
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}

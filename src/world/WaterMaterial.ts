import * as THREE from 'three';

/**
 * Lake water: a standard material (so it picks up the sun, hemisphere light, fog, weather tint
 * and tone mapping exactly like the terrain) with a cheap two-wave ripple normal injected.
 *
 * The ripples are computed in world space, so they stay put when the floating origin shifts;
 * the origin offset is added back to the render-space vertex position to recover it.
 */
export class WaterMaterial {
    readonly material: THREE.MeshStandardMaterial;
    private uniforms = {
        uTime: { value: 0 },
        uOrigin: { value: new THREE.Vector2() },
    };

    constructor() {
        this.material = new THREE.MeshStandardMaterial({
            color: 0x2f6f78,
            transparent: true,
            opacity: 0.82,
            roughness: 0.16,
            metalness: 0.12,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: true,
        });
        this.material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, this.uniforms);
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    uniform vec2 uOrigin;
                    varying vec3 vWaterWorld;`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    // Render space + the floating-origin offset = stable world coordinates.
                    vWaterWorld = (modelMatrix * vec4(transformed, 1.0)).xyz + vec3(uOrigin.x, 0.0, uOrigin.y);`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
                    uniform float uTime;
                    varying vec3 vWaterWorld;`)
                .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
                    {
                        // Two crossing wave trains: enough movement to read as water, no textures.
                        vec2 p = vWaterWorld.xz * 0.35;
                        float t = uTime;
                        vec3 n = normalize(vec3(
                            0.07 * sin(p.x * 1.7 + t * 1.3) + 0.04 * sin(p.y * 3.1 - t * 1.9 + p.x),
                            1.0,
                            0.07 * cos(p.y * 1.5 + t * 1.1) + 0.04 * cos(p.x * 2.7 + t * 1.7 + p.y)
                        ));
                        normal = normalize(mat3(viewMatrix) * n);
                    }`);
        };
    }

    setTime(t: number): void {
        this.uniforms.uTime.value = t;
    }

    /** Keep the ripple pattern anchored to the world across floating-origin shifts. */
    setOriginOffset(x: number, z: number): void {
        this.uniforms.uOrigin.value.set(x, z);
    }

    dispose(): void {
        this.material.dispose();
    }
}

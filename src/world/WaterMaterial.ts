import * as THREE from 'three';

/**
 * The water of lakes and rivers (`aFlow`: which way it runs, 0 for still water): a standard material (so it picks up the sun, hemisphere light, fog, weather tint
 * and tone mapping exactly like the terrain), with:
 *  - depth-aware colour and clarity: every vertex carries how deep the bed is below it
 *    (`aDepth`, metres), so the shallows are clear and pale and the middle dark and opaque,
 *    and the light path gets longer (murkier) at grazing angles;
 *  - noise-based wave normals (several scrolling octaves), calmed with distance so far water
 *    doesn't shimmer;
 *  - a Schlick fresnel sky reflection, coloured from the fog (horizon) and the hemisphere
 *    light (zenith), so it follows time of day and weather for free;
 *  - broken foam where the water actually meets the bed.
 *
 * Waves are computed in world space, so they stay put when the floating origin shifts; the
 * origin offset is added back to the render-space vertex position to recover it.
 */
export class WaterMaterial {
    readonly material: THREE.MeshStandardMaterial;
    private lowPower: boolean;
    private uniforms = {
        uTime: { value: 0 },
        uOrigin: { value: new THREE.Vector2() },
    };

    constructor(lowPower = false) {
        this.lowPower = lowPower;
        this.material = new THREE.MeshStandardMaterial({
            color: 0xffffff, // the real colour comes from depth, below
            transparent: true,
            roughness: 0.07,
            metalness: 0,
            depthWrite: false,
            side: THREE.DoubleSide,
            fog: true,
        });
        this.material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, this.uniforms);
            const noiseHelpers = this.lowPower ? '' : `
                    float wHash(vec2 p) {
                        p = mod(p, 289.0);
                        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
                    }
                    vec3 wNoise(vec2 x) {
                        vec2 i = floor(x), f = fract(x);
                        vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
                        float a = wHash(i), b = wHash(i + vec2(1.0, 0.0));
                        float c = wHash(i + vec2(0.0, 1.0)), d = wHash(i + vec2(1.0, 1.0));
                        float k = a - b - c + d;
                        return vec3(a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y,
                                    du * (vec2(b - a, c - a) + k * u.yx));
                    }`;
            const slopeFunction = this.lowPower
                ? `vec2 wSlope(vec2 p, float t, float calm) {
                        float a = dot(p, vec2(0.8, 0.6)) * 0.7 + t * 0.6;
                        float b = dot(p, vec2(-0.6, 0.8)) * 1.1 - t * 0.45;
                        return vec2(cos(a) * 0.07 + sin(b) * 0.025,
                                    sin(a) * 0.06 + cos(b) * 0.025);
                    }`
                : `vec2 wSlope(vec2 p, float t, float calm) {
                        vec2 s = vec2(0.0);
                        float sw = dot(p, vec2(0.6, 0.8)) * 0.35 + t * 0.55;
                        s += vec2(0.6, 0.8) * 0.35 * cos(sw) * 0.10;
                        float freq = 0.55, amp = 0.22;
                        mat2 rot = mat2(0.8, -0.6, 0.6, 0.8);
                        vec2 dir = vec2(0.7, 0.3);
                        for (int i = 0; i < 4; i++) {
                            vec3 n1 = wNoise(p * freq + dir * t * 0.9);
                            vec3 n2 = wNoise(rot * p * freq * 1.3 - dir.yx * t * 0.7 + 17.0);
                            s += (n1.yz * freq + (rot * n2.yz) * freq * 1.3) * amp * 0.5;
                            freq *= 2.1;
                            amp *= 0.5 * calm;
                            dir = rot * dir;
                        }
                        return s;
                    }`;
            const foamShader = this.lowPower
                ? `float edge = 1.0 - smoothstep(0.0, 0.22, vWaterDepth);
                        float foamWave = sin(vWaterWorld.x * 1.7 + sin(vWaterWorld.z * 1.3 + uTime * 0.5));
                        float foam = edge * smoothstep(-0.35, 0.45, foamWave);
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.82, 0.88, 0.85), foam * 0.55);
                        diffuseColor.a = max(diffuseColor.a, foam * 0.7);`
                : `vec3 fn = wNoise(vWaterWorld.xz * 0.9 + vec2(uTime * 0.08, -uTime * 0.05));
                        vec3 fn2 = wNoise(vWaterWorld.xz * 2.7 - vec2(uTime * 0.11, uTime * 0.06));
                        float edge = 1.0 - smoothstep(0.0, 0.28 + 0.12 * sin(uTime * 0.9 + fn.x * 6.0), vWaterDepth);
                        float foam = edge * smoothstep(0.35, 0.75, fn.x * 0.6 + fn2.x * 0.55);
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.85, 0.9, 0.88), foam * 0.75);
                        diffuseColor.a = max(diffuseColor.a, foam * 0.85);`;
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    uniform vec2 uOrigin;
                    attribute float aDepth;
                    attribute vec2 aFlow;
                    varying vec2 vFlow;
                    varying vec3 vWaterWorld;
                    varying vec3 vWaterRender;
                    varying float vWaterDepth;`)
                .replace('#include <begin_vertex>', `#include <begin_vertex>
                    // Render space + the floating-origin offset = stable world coordinates.
                    vWaterRender = (modelMatrix * vec4(transformed, 1.0)).xyz;
                    vWaterWorld = vWaterRender + vec3(uOrigin.x, 0.0, uOrigin.y);
                    vWaterDepth = aDepth;
                    vFlow = aFlow;`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
                    uniform float uTime;
                    varying vec3 vWaterWorld;
                    varying vec3 vWaterRender;
                    varying float vWaterDepth;
                    varying vec2 vFlow;
                    ${noiseHelpers}
                    ${slopeFunction}`)
                .replace('#include <color_fragment>', `#include <color_fragment>
                    // Light travels further through the water when looking across it.
                    vec3 wView = normalize(cameraPosition - vWaterRender);
                    float wDepth = max(vWaterDepth, 0.0);
                    float wPath = wDepth / max(abs(wView.y), 0.12);
                    {
                        // Clear, pale-green shallows over the bed; deep blue-green in the middle.
                        vec3 shallow = vec3(0.16, 0.36, 0.30);
                        vec3 deep = vec3(0.015, 0.075, 0.09);
                        diffuseColor.rgb = mix(shallow, deep, 1.0 - exp(-wDepth * 0.35));
                        diffuseColor.a = clamp(1.0 - exp(-wPath * 0.9), 0.08, 0.96);

                        // Broken foam where the water meets the bed.
                        ${foamShader}
                    }`)
                .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
                    vec3 wNormal;
                    {
                        // Far water calms down: fine ripples would only alias into shimmer.
                        float dist = length(vViewPosition);
                        float calm = clamp(1.0 - dist / 260.0, 0.25, 1.0);
                        vec2 s;
                        float running = length(vFlow);
                        if (running < 0.05) s = wSlope(vWaterWorld.xz, uTime, calm);
                        else {
                            // A river: the waves ride along with it. Two copies take turns, each starting
                            // over while the other shows, so the pattern never gets stretched.
                            vec2 way = vFlow / running * 1.5;
                            float p0 = fract(uTime / 5.0), p1 = fract(uTime / 5.0 + 0.5);
                            s = mix(wSlope(vWaterWorld.xz - way * p0 * 5.0, uTime * 0.6, calm), wSlope(vWaterWorld.xz - way * p1 * 5.0 + 37.0, uTime * 0.6, calm), abs(p0 * 2.0 - 1.0));
                            s *= 1.15;
                        }
                        s *= mix(0.35, 1.0, calm);
                        // Shallows are a little flatter (waves feel the bottom).
                        s *= mix(0.55, 1.0, smoothstep(0.0, 1.2, vWaterDepth));
                        wNormal = normalize(vec3(-s.x, 1.0, -s.y));
                        normal = normalize(mat3(viewMatrix) * wNormal);
                    }`)
                .replace('#include <opaque_fragment>', `{
                        // Schlick fresnel against the waves: sky at grazing angles, the lake's
                        // own colour (and the bed through it) looking down.
                        float cosV = clamp(dot(wNormal, wView), 0.0, 1.0);
                        float fresnel = 0.02 + 0.98 * pow(1.0 - cosV, 5.0);
                        vec3 r = reflect(-wView, wNormal);
                        vec3 horizon = vec3(0.55, 0.62, 0.68);
                        vec3 zenith = vec3(0.3, 0.45, 0.65);
                        #ifdef USE_FOG
                            horizon = fogColor;
                            zenith = fogColor * 0.75;
                        #endif
                        #if NUM_HEMI_LIGHTS > 0
                            zenith = hemisphereLights[0].skyColor * 0.55;
                        #endif
                        vec3 sky = mix(horizon, zenith, smoothstep(0.0, 0.55, r.y));
                        float refl = fresnel * 0.9;
                        outgoingLight = mix(outgoingLight, sky, refl);
                        diffuseColor.a = mix(diffuseColor.a, 1.0, refl);
                    }
                    #include <opaque_fragment>`);
        };
    }

    setTime(t: number): void {
        this.uniforms.uTime.value = t;
    }

    /** Keep the wave pattern anchored to the world across floating-origin shifts. */
    setOriginOffset(x: number, z: number): void {
        this.uniforms.uOrigin.value.set(x, z);
    }

    dispose(): void {
        this.material.dispose();
    }
}

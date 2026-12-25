import * as THREE from 'three';

/**
 * Years of neglect on a material, in its shader: no textures, nothing to download.
 *  - colours fade and grey out, and the whole surface darkens a little;
 *  - walls get dark rain streaks running down from the top and blotches of soot and damp;
 *  - roofs and other up-facing faces get dirty, with moss in patches.
 * The noise is in world space, so neighbouring houses don't share a pattern; the floating-origin
 * offset keeps it fixed to the world when the origin shifts (`setWeatheringOrigin`).
 */
export interface WeatheringOptions {
    /** 0..1: how much the colours fade towards grey. */
    fade?: number;
    /** 0..1: how dark the streaks and soot get. */
    grime?: number;
}

const offset = { value: new THREE.Vector2() };
/** Wrap period for the origin offset (m): far beyond any visible repeat of the noise. */
const WRAP = 4096;

/** The floating origin moved: keep the weathering where it was in the world. */
export function setWeatheringOrigin(offsetX: number, offsetZ: number): void {
    offset.value.set(((offsetX % WRAP) + WRAP) % WRAP, ((offsetZ % WRAP) + WRAP) % WRAP);
}

/** Patch `material` (MeshStandardMaterial) to look weathered. Returns it. */
export function weather<T extends THREE.MeshStandardMaterial>(material: T, o: WeatheringOptions = {}): T {
    const fade = (o.fade ?? 0.35).toFixed(3), grime = (o.grime ?? 0.5).toFixed(3);
    const previous = material.onBeforeCompile;
    material.onBeforeCompile = (shader, renderer) => {
        previous.call(material, shader, renderer);
        shader.uniforms.uWeatherOffset = offset;
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', `#include <common>
                varying vec3 vWeatherPos;
                varying vec3 vWeatherNormal;`)
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
                {
                    #ifdef USE_INSTANCING
                        mat4 wm = modelMatrix * instanceMatrix;
                    #else
                        mat4 wm = modelMatrix;
                    #endif
                    vWeatherPos = (wm * vec4(transformed, 1.0)).xyz;
                    vWeatherNormal = normalize(mat3(wm) * objectNormal);
                }`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>
                uniform vec2 uWeatherOffset;
                varying vec3 vWeatherPos;
                varying vec3 vWeatherNormal;
                float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
                float wNoise(vec2 p) {
                    vec2 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y);
                }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                {
                    vec3 wp = vWeatherPos + vec3(uWeatherOffset.x, 0.0, uWeatherOffset.y);
                    vec3 n = normalize(vWeatherNormal);
                    // Faded, greyed colours.
                    float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l) * vec3(1.0, 0.97, 0.9), ${fade}) * 0.9;
                    // Along a wall: its horizontal coordinate (works for walls facing any way).
                    float along = abs(n.x) > abs(n.z) ? wp.z : wp.x;
                    // Rain streaks: thin vertical runs, longer and darker in some places.
                    float streak = wNoise(vec2(along * 2.3, wp.y * 0.12)) * wNoise(vec2(along * 0.7 + 13.0, wp.y * 0.05));
                    streak = smoothstep(0.25, 0.6, streak);
                    // Soot and damp blotches.
                    float blotch = smoothstep(0.55, 0.85, wNoise(vec2(along, wp.y) * 0.45 + wp.xz * 0.02) * 0.65 + wNoise(vec2(along, wp.y) * 1.7) * 0.35);
                    float wall = 1.0 - smoothstep(0.5, 0.8, abs(n.y));
                    // Narrow black runs where water has dripped for years, and fine dirt all over.
                    float drip = smoothstep(0.62, 0.9, wNoise(vec2(along * 7.0, wp.y * 0.22))) * smoothstep(0.35, 0.7, wNoise(vec2(along * 0.5 + 31.0, wp.y * 0.3)));
                    float fine = wNoise(vec2(along, wp.y) * 6.0) * 0.5 + wNoise(vec2(along, wp.y) * 17.0) * 0.5;
                    float dirt = (streak * 0.5 + blotch * 0.45 + drip * 0.5 + (fine - 0.4) * 0.25) * wall;
                    // Roofs and ledges: dirty all over, moss in patches.
                    float up = smoothstep(0.45, 0.85, n.y);
                    float moss = smoothstep(0.5, 0.75, wNoise(wp.xz * 0.6)) * up;
                    diffuseColor.rgb *= 1.0 - ${grime} * (dirt * 0.75 + up * 0.35);
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.06, 0.08, 0.035), moss * 0.55 * ${grime});
                }`);
    };
    // Shaders are cached by this key: weathered and plain copies of a material must not share one.
    const key = material.customProgramCacheKey.bind(material);
    material.customProgramCacheKey = () => `${key()}|weather:${fade}:${grime}`;
    material.needsUpdate = true;
    return material;
}

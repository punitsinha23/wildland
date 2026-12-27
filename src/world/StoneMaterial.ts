import * as THREE from 'three';

/** Value noise and a hash, for the stone and tunnel shaders. */
export const NOISE_GLSL = /* glsl */ `
    float sHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float sNoise(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(sHash(i), sHash(i + vec2(1, 0)), f.x), mix(sHash(i + vec2(0, 1)), sHash(i + vec2(1, 1)), f.x), f.y);
    }
    // Tilt a normal by the slope of a height (m) across the screen, as a bump map does.
    vec3 sBump(vec3 pos, vec3 n, float h) {
        vec3 dx = dFdx(pos), dy = dFdy(pos), r1 = cross(dy, n), r2 = cross(n, dx);
        float det = dot(dx, r1);
        vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
        return normalize(abs(det) * n - g);
    }`;

/**
 * Old weathered masonry for bridges and tunnel mouths. The blocks follow the mesh's `uv`, in metres
 * (x along the wall, y up from the ground or the water), so no texture is needed: rows of uneven
 * blocks with sunk joints, streaks of dirt under the top, moss low down.
 */
export function stoneMaterial(): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({ color: 0x8d8574, roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    m.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec2 vWall;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWall = uv;');
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', `#include <common>\nvarying vec2 vWall;\nfloat stoneH;\n${NOISE_GLSL}`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                {
                    const vec2 size = vec2(1.15, 0.52);
                    float row = floor(vWall.y / size.y);
                    float along = vWall.x / size.x + 0.5 * mod(row, 2.0) + 0.35 * sHash(vec2(row, 7.0));
                    vec2 cell = vec2(floor(along), row);
                    vec2 f = vec2(fract(along), fract(vWall.y / size.y)) * size;
                    float edge = min(min(f.x, size.x - f.x), min(f.y, size.y - f.y));
                    float blur = max(fwidth(vWall.x), fwidth(vWall.y)); // far off the joints melt into the wall
                    float near = 1.0 - smoothstep(0.03, 0.2, blur);
                    float block = smoothstep(0.012, 0.055, edge + 0.02 * (sNoise(vWall * 9.0) - 0.5));
                    float grain = 0.6 * sNoise(vWall * 6.0) + 0.4 * sNoise(vWall * 23.0);
                    float patches = sNoise(vWall * 0.35 + 3.0);
                    vec3 c = diffuseColor.rgb * mix(1.0, 0.72 + 0.5 * sHash(cell), near) * (0.8 + 0.4 * grain);
                    c = mix(c, c * vec3(1.08, 0.98, 0.84), sHash(cell + 5.0) * 0.6);
                    c *= mix(1.0, mix(0.42, 1.0, block), near);
                    c *= 0.72 + 0.4 * patches;
                    c *= 1.0 - 0.35 * smoothstep(0.55, 0.9, sNoise(vec2(vWall.x * 1.7, vWall.y * 0.12)));
                    float moss = smoothstep(0.42, 0.75, sNoise(vWall * 0.9 + 11.0) + 0.45 * exp(-max(vWall.y, 0.0) * 0.6) - 0.12);
                    c = mix(c, vec3(0.085, 0.105, 0.04) * (0.7 + 0.6 * grain), moss * 0.6);
                    diffuseColor.rgb = c;
                    stoneH = (block * 0.03 + grain * 0.012) * near;
                }`)
            .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = sBump(-vViewPosition, normal, stoneH);');
    };
    m.customProgramCacheKey = () => 'old-stone';
    return m;
}

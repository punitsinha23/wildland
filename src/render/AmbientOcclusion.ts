import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/** How far around a point things darken it (m). */
const RADIUS = 1.3;
/** It fades out over these distances (m): further off it would only shimmer. */
const FADE_START = 50, FADE_END = 90;

const VERTEX = /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** GLSL: distance along the view (m) from a depth buffer value. Needs `uniform vec2 uNearFar`. */
export const VIEW_Z = /* glsl */ `
    float viewZ(float d) { return uNearFar.x * uNearFar.y / (uNearFar.y - d * (uNearFar.y - uNearFar.x)); }`;

/**
 * Ambient occlusion: how much of the sky each point can't see because something is close by. Soft
 * darkness under cars, where walls meet the ground, in corners.
 *
 * Worked out from the depth buffer the scene was just drawn into (so no second drawing of the scene,
 * and wind-bent or animated models are right by themselves), at half the resolution: for a few
 * directions on the screen it finds how high the surroundings rise (their horizon) and adds up the sky
 * that's left (GTAO, Jimenez et al. 2016), then a blur that stops at edges takes the grain out.
 * A material can ask for less of it by drawing with alpha < 1 (Grass does).
 * The result is `texture`: R = light that's left (0..1), G = distance (m). The output pass applies it.
 */
export class AmbientOcclusionPass extends Pass {
    private ao: THREE.WebGLRenderTarget;
    private blur: THREE.WebGLRenderTarget;
    private quad = new FullScreenQuad();
    private camera: THREE.PerspectiveCamera;
    private aoMaterial = new THREE.ShaderMaterial({
        uniforms: {
            tDepth: { value: null }, tColor: { value: null }, uInverse: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() },
            uNearFar: { value: new THREE.Vector2() }, uScale: { value: 1 },
        },
        vertexShader: VERTEX,
        fragmentShader: /* glsl */ `
            precision highp float;
            uniform highp sampler2D tDepth;
            uniform sampler2D tColor;
            uniform mat4 uInverse;
            uniform vec2 uTexel, uNearFar;
            uniform float uScale; // screen heights per metre, 1 m away
            varying vec2 vUv;
            const float PI = 3.14159265, HALF_PI = 1.57079633;
            const float RADIUS = ${RADIUS.toFixed(2)};
            ${VIEW_Z}
            vec3 viewPos(vec2 uv) {
                float d = texture2D(tDepth, uv).x;
                vec4 p = uInverse * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
                return p.xyz / p.w;
            }
            float horizon(vec2 uv, vec3 p, vec3 v, float low) {
                vec3 s = viewPos(uv) - p;
                float len = length(s);
                // Things further than the radius fade out, so a wall far behind doesn't count.
                return mix(low, dot(s / max(len, 1e-4), v), clamp(2.0 - 2.0 * len / RADIUS, 0.0, 1.0));
            }
            void main() {
                float raw = texture2D(tDepth, vUv).x;
                float z = viewZ(raw);
                if (raw >= 1.0 || z > ${FADE_END.toFixed(1)}) { gl_FragColor = vec4(1.0, min(z, 60000.0), 0.0, 1.0); return; }
                vec3 p = viewPos(vUv), v = -normalize(p);
                // The surface's direction from its neighbours, on each axis from the side that's nearer in depth.
                vec3 l = p - viewPos(vUv - vec2(uTexel.x, 0.0)), r = viewPos(vUv + vec2(uTexel.x, 0.0)) - p;
                vec3 b = p - viewPos(vUv - vec2(0.0, uTexel.y)), t = viewPos(vUv + vec2(0.0, uTexel.y)) - p;
                vec3 n = cross(abs(l.z) < abs(r.z) ? l : r, abs(b.z) < abs(t.z) ? b : t);
                n = dot(n, n) > 1e-20 ? normalize(n) : v; // (no direction at all: normalize would give NaNs, black blots)
                p += n * 0.004 * z; // off the surface a little, or flat ground would shade itself
                float reach = min(RADIUS * uScale / z, 0.16); // screen heights
                vec2 aspect = vec2(uTexel.x / uTexel.y, 1.0);
                float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
                float jitter = fract(noise * 7.31 + 0.37);
                float light = 0.0;
                const int SLICES = 2, STEPS = 4;
                for (int i = 0; i < SLICES; i++) {
                    float phi = (float(i) + noise) * PI / float(SLICES);
                    vec2 dir = vec2(cos(phi), sin(phi));
                    vec3 d3 = vec3(dir, 0.0);
                    vec3 ortho = d3 - dot(d3, v) * v;
                    vec3 axis = normalize(cross(ortho, v));
                    vec3 projected = n - axis * dot(n, axis);
                    float len = max(length(projected), 1e-4);
                    float cosN = clamp(dot(projected, v) / len, -1.0, 1.0);
                    float a = (dot(ortho, projected) < 0.0 ? -1.0 : 1.0) * acos(cosN);
                    float low0 = cos(a + HALF_PI), low1 = cos(a - HALF_PI);
                    float h0 = low0, h1 = low1;
                    for (int s = 0; s < STEPS; s++) {
                        float f = (float(s) + jitter) / float(STEPS);
                        vec2 o = dir * aspect * max(f * f * reach, 1.5 * uTexel.y * float(s + 1));
                        h0 = max(h0, horizon(vUv + o, p, v, low0));
                        h1 = max(h1, horizon(vUv - o, p, v, low1));
                    }
                    float e0 = -acos(clamp(h1, -1.0, 1.0)), e1 = acos(clamp(h0, -1.0, 1.0)), sinN = sin(a);
                    light += len * 0.25 * ((cosN + 2.0 * e0 * sinN - cos(2.0 * e0 - a)) + (cosN + 2.0 * e1 * sinN - cos(2.0 * e1 - a)));
                }
                light = clamp(light / float(SLICES), 0.0, 1.0);
                light = mix(1.0, light, clamp(texture2D(tColor, vUv).a, 0.0, 1.0));
                gl_FragColor = vec4(mix(light, 1.0, smoothstep(${FADE_START.toFixed(1)}, ${FADE_END.toFixed(1)}, z)), z, 0.0, 1.0);
            }`,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    private blurMaterial = new THREE.ShaderMaterial({
        uniforms: { tAo: { value: null }, uStep: { value: new THREE.Vector2() } },
        vertexShader: VERTEX,
        fragmentShader: /* glsl */ `
            precision highp float;
            uniform highp sampler2D tAo;
            uniform vec2 uStep;
            varying vec2 vUv;
            void main() {
                vec2 c = texture2D(tAo, vUv).xy;
                float sum = c.x, total = 1.0;
                for (int i = -3; i <= 3; i++) {
                    if (i == 0) continue;
                    vec2 s = texture2D(tAo, vUv + uStep * float(i)).xy;
                    float w = exp(-0.12 * float(i * i)) * max(0.0, 1.0 - abs(s.y - c.y) / (0.04 * c.y + 0.05));
                    sum += s.x * w;
                    total += w;
                }
                gl_FragColor = vec4(sum / total, c.y, 0.0, 1.0);
            }`,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });

    constructor(camera: THREE.PerspectiveCamera) {
        super();
        this.camera = camera;
        this.needsSwap = false; // leaves the picture alone
        const make = () => new THREE.WebGLRenderTarget(1, 1, {
            type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
        });
        this.ao = make();
        this.blur = make();
    }

    get texture(): THREE.Texture { return this.ao.texture; }

    override setSize(width: number, height: number): void {
        const w = Math.max(1, Math.ceil(width / 2)), h = Math.max(1, Math.ceil(height / 2));
        this.ao.setSize(w, h);
        this.blur.setSize(w, h);
        this.aoMaterial.uniforms.uTexel.value.set(1 / w, 1 / h);
    }

    override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
        const { camera } = this, a = this.aoMaterial.uniforms, b = this.blurMaterial.uniforms;
        a.tDepth.value = read.depthTexture;
        a.tColor.value = read.texture;
        a.uInverse.value.copy(camera.projectionMatrixInverse);
        a.uNearFar.value.set(camera.near, camera.far);
        a.uScale.value = camera.projectionMatrix.elements[5] / 2;
        this.draw(renderer, this.aoMaterial, this.ao);
        b.tAo.value = this.ao.texture;
        b.uStep.value.set(1 / this.ao.width, 0);
        this.draw(renderer, this.blurMaterial, this.blur);
        b.tAo.value = this.blur.texture;
        b.uStep.value.set(0, 1 / this.ao.height);
        this.draw(renderer, this.blurMaterial, this.ao);
    }

    private draw(renderer: THREE.WebGLRenderer, material: THREE.Material, target: THREE.WebGLRenderTarget): void {
        this.quad.material = material;
        renderer.setRenderTarget(target);
        this.quad.render(renderer);
    }

    override dispose(): void {
        this.ao.dispose();
        this.blur.dispose();
        this.aoMaterial.dispose();
        this.blurMaterial.dispose();
        this.quad.dispose();
    }
}

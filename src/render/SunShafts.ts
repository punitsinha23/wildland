import * as THREE from 'three';
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js';

/**
 * Sun rays: from every point on the screen, walk towards the sun and count how much open sky is on the
 * way (read from the scene's depth: nothing there = sky). Buildings and trees in front of the sun cut
 * dark gaps into its glow, which show as rays in the haze. At a quarter of the resolution: they're soft.
 * `texture` R = 0..1; the output pass adds it in the sun's colour. Skipped while the sun is out of view.
 */
export class SunShaftsPass extends Pass {
    /** The sun on the screen (0..1), and how strong its rays are now (0: none, the pass is skipped). */
    readonly sun = new THREE.Vector2();
    strength = 0;
    private target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, format: THREE.RedFormat, depthBuffer: false });
    private quad: FullScreenQuad;
    private material = new THREE.ShaderMaterial({
        uniforms: { tDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } },
        vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
        fragmentShader: /* glsl */ `
            precision highp float;
            uniform highp sampler2D tDepth;
            uniform vec2 uSun;
            uniform float uAspect;
            varying vec2 vUv;
            void main() {
                vec2 to = uSun - vUv;
                float far = length(to * vec2(uAspect, 1.0));
                float glow = pow(max(0.0, 1.0 - far / 1.1), 2.0);
                if (glow <= 0.0) { gl_FragColor = vec4(0.0); return; }
                float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715))));
                float open = 0.0;
                const int STEPS = 20;
                for (int i = 0; i < STEPS; i++) {
                    vec2 at = vUv + to * (float(i) + noise) / float(STEPS);
                    if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) { open += 0.6; continue; } // unknown past the edge
                    open += step(1.0, texture2D(tDepth, at).x);
                }
                open /= float(STEPS);
                gl_FragColor = vec4(glow * open * open, 0.0, 0.0, 1.0);
            }`,
        depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });

    constructor() {
        super();
        this.needsSwap = false; // leaves the picture alone
        this.quad = new FullScreenQuad(this.material);
    }

    get texture(): THREE.Texture { return this.target.texture; }

    override setSize(width: number, height: number): void {
        this.target.setSize(Math.max(1, Math.ceil(width / 4)), Math.max(1, Math.ceil(height / 4)));
        this.material.uniforms.uAspect.value = width / height;
    }

    override render(renderer: THREE.WebGLRenderer, _write: THREE.WebGLRenderTarget, read: THREE.WebGLRenderTarget): void {
        if (this.strength <= 0) return;
        this.material.uniforms.tDepth.value = read.depthTexture;
        this.material.uniforms.uSun.value.copy(this.sun);
        renderer.setRenderTarget(this.target);
        this.quad.render(renderer);
    }

    override dispose(): void {
        this.target.dispose();
        this.material.dispose();
        this.quad.dispose();
    }
}

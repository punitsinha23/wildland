import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { AmbientOcclusionPass, VIEW_Z } from '@/render/AmbientOcclusion';

/**
 * Ambient occlusion, bloom, colour grading and smooth edges. The scene renders into an HDR buffer, bright highlights (sky near
 * the sun, sunsets, headlights) get a soft glow, then the last pass tone-maps to sRGB and,
 * in the same go, adds a touch of saturation/contrast, a time-of-day tint and a soft vignette.
 * It also applies the ambient occlusion (see AmbientOcclusion). Last, SMAA smooths jagged edges.
 * When disabled from the start (Low preset) the scene renders directly, with no extra cost.
 */
export class PostProcessing {
    private enabled = true;
    /** The composer has drawn a frame: every material's shaders are built for its buffer. */
    private composed = false;
    /** Sun glare / glow amount (1 = default, 0 = none). */
    glare = 1;
    private composer: EffectComposer;
    private bloom: UnrealBloomPass;
    private occlusion: AmbientOcclusionPass;
    private smaa: SMAAPass;
    /** The grading, done inside the output pass. */
    private grade = {
        uSaturation: { value: 1 }, uContrast: { value: 1 }, uVignette: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
        tAo: { value: null as THREE.Texture | null }, tDepth: { value: null as THREE.Texture | null },
        uAo: { value: 0 }, uAoSize: { value: new THREE.Vector2(1, 1) }, uNearFar: { value: new THREE.Vector2() },
    };
    private renderer: THREE.WebGLRenderer;
    private scene: THREE.Scene;
    private camera: THREE.PerspectiveCamera;

    constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        // With a depth texture, so the ambient occlusion can read the depth the scene was drawn with.
        this.composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(size.x, size.y, {
            type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(size.x, size.y, THREE.UnsignedIntType),
        }));
        this.composer.addPass(new RenderPass(scene, camera));
        this.occlusion = new AmbientOcclusionPass(camera);
        this.composer.addPass(this.occlusion);
        // Bloom from a quarter of the resolution: soft anyway, and much cheaper on integrated GPUs.
        // (The pass halves the size it's given; the composer gives it the full one.)
        this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.2, 0.3, 7);
        const { bloom } = this, setSize = bloom.setSize;
        bloom.setSize = (w: number, h: number) => setSize.call(bloom, w / 2, h / 2);
        // Only what's brighter than the threshold blooms, and only by how much brighter (with a cap).
        // The stock filter passes the whole pixel: the hazy sky round a low sun (≈ 10–24× white) then
        // bloomed into a white-out over half the screen. A broken pixel (a NaN) never blooms.
        const hp = (this.bloom as unknown as { materialHighPassFilter: THREE.ShaderMaterial }).materialHighPassFilter;
        hp.fragmentShader = /* glsl */ `
            precision highp float;
            uniform sampler2D tDiffuse;
            uniform float luminosityThreshold;
            varying vec2 vUv;
            void main() {
                vec3 c = texture2D(tDiffuse, vUv).rgb;
                if (any(isnan(c))) c = vec3(0.0);
                float v = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
                // Soft knee, then a cap: a glow, never a flood.
                float excess = max(v - luminosityThreshold, 0.0);
                excess = excess * excess / (excess + 0.5 * luminosityThreshold + 1e-3);
                gl_FragColor = vec4(c * (min(excess, 3.0) / v), 1.0);
            }`;
        hp.needsUpdate = true;
        this.composer.addPass(this.bloom);
        const output = new OutputPass();
        Object.assign(output.uniforms, this.grade);
        const { material } = output;
        material.fragmentShader = material.fragmentShader
            .replace('varying vec2 vUv;', `varying vec2 vUv;
                uniform float uSaturation, uContrast, uVignette;
                uniform vec3 uTint;
                uniform highp sampler2D tAo, tDepth;
                uniform float uAo;
                uniform vec2 uAoSize, uNearFar;
                ${VIEW_Z}
                // Half-resolution occlusion: of the four nearest values, those at this pixel's distance.
                float occlusion() {
                    float z = viewZ(texture2D(tDepth, vUv).x);
                    vec2 at = vUv * uAoSize - 0.5, f = fract(at);
                    vec2 base = (floor(at) + 0.5) / uAoSize, px = 1.0 / uAoSize;
                    float sum = 0.0, total = 0.0;
                    for (int i = 0; i < 4; i++) {
                        vec2 o = vec2(mod(float(i), 2.0), floor(float(i) * 0.5));
                        vec2 s = texture2D(tAo, base + o * px).xy;
                        vec2 b = mix(1.0 - f, f, o);
                        float w = (b.x * b.y + 0.01) / (0.02 + abs(s.y - z) / z);
                        sum += s.x * w;
                        total += w;
                    }
                    return sum / total;
                }`)
            .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `gl_FragColor = texture2D( tDiffuse, vUv );
                if (uAo > 0.0) {
                    // Only the sky's light is blocked: what the sun (or a lamp) lights brightly keeps most of it.
                    float bright = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * toneMappingExposure;
                    gl_FragColor.rgb *= mix(1.0, occlusion(), uAo * (1.0 - 0.6 * smoothstep(0.25, 1.2, bright)));
                }`)
            .replace(/\}\s*$/, `
                vec3 c = clamp(gl_FragColor.rgb, 0.0, 1.0);
                c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSaturation);
                c = ((c - 0.5) * uContrast + 0.5) * uTint;
                c *= 1.0 - uVignette * smoothstep(0.35, 0.85, distance(vUv, vec2(0.5)));
                gl_FragColor.rgb = clamp(c, 0.0, 1.0);
            }`);
        this.composer.addPass(output);
        this.smaa = new SMAAPass();
        this.composer.addPass(this.smaa);
    }

    /** Close to death, 0…1: the colour drains away and the dark closes in. Set before setTimeOfDay. */
    fading = 0;

    /**
     * The look of a dead world: drained colours with a faint sickly yellow-green by day, warm at
     * sunrise/sunset, cold and blue at night, and a heavier vignette. (On Low there is no grading
     * pass: the palette, light and fog colours carry the same look on their own.)
     */
    setTimeOfDay(daylight: number, golden: number, gloom = 0): void {
        if (!this.enabled) return;
        const tint = this.grade.uTint.value;
        tint.setRGB(1.0, 1.0, 0.93)
            .lerp(_c.setRGB(1.06, 0.95, 0.85), golden)
            .lerp(_c.setRGB(0.86, 0.93, 1.05), 1 - daylight)
            .lerp(_c.setRGB(0.9, 0.98, 0.88), gloom);
        // In a tunnel: sickly, drained colours, and the dark closing in from the edges.
        this.grade.uSaturation.value = (0.88 + 0.02 * daylight) * (1 - 0.22 * gloom) * (1 - 0.6 * this.fading);
        // Contrast darkens what's already dark until it's plain black: none of that at night.
        this.grade.uContrast.value = 1 + 0.04 * daylight;
        this.grade.uVignette.value = 0.08 + 0.08 * daylight + 0.3 * gloom + 0.35 * this.fading;
        // The sky is very bright in HDR (≈ 2–8× white towards the sun; the disc is capped at 16),
        // the ground ≈ 0.25. By day only the sun and its tight halo bloom — a soft glow round it,
        // not a white-out (the high-pass blooms only the excess, capped); at night headlights,
        // lamps and stars do.
        this.bloom.threshold = 1.2 + 7 * daylight;
        this.bloom.strength = (0.14 + 0.14 * (1 - daylight) + 0.06 * golden) * this.glare;
    }

    /**
     * Turn the effects on or off. Drawing straight to the screen needs other shaders than drawing into
     * the composer's buffer (tone mapping and sRGB move into every material), and compiling them all
     * mid-game froze it for a second or two. So once the composer has been used, "off" keeps its buffer
     * and only skips the bloom and grading; from the next page load on it draws directly.
     */
    setEnabled(on: boolean, occlusion = on, smooth = on): void {
        this.enabled = this.bloom.enabled = on;
        this.occlusion.enabled = on && occlusion;
        this.smaa.enabled = on && smooth;
        if (on) return; // setTimeOfDay sets the grading
        const g = this.grade;
        g.uSaturation.value = g.uContrast.value = 1;
        g.uVignette.value = 0;
        g.uTint.value.setRGB(1, 1, 1);
    }

    setSize(width: number, height: number, pixelRatio: number): void {
        this.composer.setPixelRatio(pixelRatio);
        this.composer.setSize(width, height);
    }

    render(): void {
        if (this.enabled || this.composed) {
            const g = this.grade, ao = this.occlusion;
            g.uAo.value = ao.enabled ? 1 : 0;
            // (Off: no depth texture, or the output pass could read the one of the buffer it draws into.)
            // Buffers swap an odd or even number of times a frame, so which one holds the scene changes.
            g.tAo.value = ao.enabled ? ao.texture : null;
            g.tDepth.value = ao.enabled ? this.composer.readBuffer.depthTexture : null;
            g.uAoSize.value.set(ao.texture.width, ao.texture.height);
            g.uNearFar.value.set(this.camera.near, this.camera.far);
            this.composer.render();
            this.composed = true;
        }
        else this.renderer.render(this.scene, this.camera);
    }
}

const _c = new THREE.Color();

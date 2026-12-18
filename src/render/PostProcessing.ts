import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Bloom + colour grading. The scene renders into an HDR buffer, bright highlights (sky near
 * the sun, sunsets, headlights) get a soft glow, then the last pass tone-maps to sRGB and,
 * in the same go, adds a touch of saturation/contrast, a time-of-day tint and a soft vignette.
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
    /** The grading, done inside the output pass. */
    private grade = {
        uSaturation: { value: 1 }, uContrast: { value: 1 }, uVignette: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
    };
    private renderer: THREE.WebGLRenderer;
    private scene: THREE.Scene;
    private camera: THREE.Camera;

    constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera) {
        this.renderer = renderer;
        this.scene = scene;
        this.camera = camera;
        this.composer = new EffectComposer(renderer);
        this.composer.addPass(new RenderPass(scene, camera));
        // Bloom from a quarter of the resolution: soft anyway, and much cheaper on integrated GPUs.
        // (The pass halves the size it's given; the composer gives it the full one.)
        this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.2, 0.3, 7);
        const { bloom } = this, setSize = bloom.setSize;
        bloom.setSize = (w: number, h: number) => setSize.call(bloom, w / 2, h / 2);
        // Safety net: clamp what feeds the bloom, so a single extreme or broken pixel (a glint,
        // a NaN) can never bloom into a full-screen flash.
        const hp = (this.bloom as unknown as { materialHighPassFilter: THREE.ShaderMaterial }).materialHighPassFilter;
        hp.fragmentShader = hp.fragmentShader.replace(
            'vec4 texel = texture2D( tDiffuse, vUv );',
            'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\tif ( any( isnan( texel.rgb ) ) ) texel.rgb = vec3( 0.0 );\n\t\t\ttexel.rgb = min( texel.rgb, vec3( 30.0 ) );');
        hp.needsUpdate = true;
        this.composer.addPass(this.bloom);
        const output = new OutputPass();
        Object.assign(output.uniforms, this.grade);
        const { material } = output;
        material.fragmentShader = material.fragmentShader
            .replace('varying vec2 vUv;', `varying vec2 vUv;
                uniform float uSaturation, uContrast, uVignette;
                uniform vec3 uTint;`)
            .replace(/\}\s*$/, `
                vec3 c = clamp(gl_FragColor.rgb, 0.0, 1.0);
                c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, uSaturation);
                c = ((c - 0.5) * uContrast + 0.5) * uTint;
                c *= 1.0 - uVignette * smoothstep(0.35, 0.85, distance(vUv, vec2(0.5)));
                gl_FragColor.rgb = clamp(c, 0.0, 1.0);
            }`);
        this.composer.addPass(output);
    }

    /** Close to death, 0…1: the colour drains away and the dark closes in. Set before setTimeOfDay. */
    fading = 0;

    /**
     * The look of a dead world: drained colours with a faint sickly yellow-green by day, warm at
     * sunrise/sunset, cold and grey at night, and a heavier vignette. (On Low there is no grading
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
        this.grade.uSaturation.value = (0.66 + 0.16 * daylight) * (1 - 0.3 * gloom) * (1 - 0.6 * this.fading);
        // Contrast darkens what's already dark until it's plain black: none of that at night.
        this.grade.uContrast.value = 1 + 0.08 * daylight;
        this.grade.uVignette.value = 0.24 + 0.14 * daylight + 0.3 * gloom + 0.35 * this.fading;
        // The sky is very bright in HDR (≈ 2–8× white towards the sun; the disc is capped at 24),
        // the ground ≈ 0.25. By day only the sun and its tight halo bloom — a soft glare, not a
        // white-out; at night headlights, lamps and stars do.
        this.bloom.threshold = 1.2 + 11 * daylight;
        this.bloom.strength = (0.16 + 0.22 * (1 - daylight) + 0.1 * golden) * this.glare;
    }

    /**
     * Turn the effects on or off. Drawing straight to the screen needs other shaders than drawing into
     * the composer's buffer (tone mapping and sRGB move into every material), and compiling them all
     * mid-game froze it for a second or two. So once the composer has been used, "off" keeps its buffer
     * and only skips the bloom and grading; from the next page load on it draws directly.
     */
    setEnabled(on: boolean): void {
        this.enabled = this.bloom.enabled = on;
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
        if (this.enabled || this.composed) { this.composer.render(); this.composed = true; }
        else this.renderer.render(this.scene, this.camera);
    }
}

const _c = new THREE.Color();

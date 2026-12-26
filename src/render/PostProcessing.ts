import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { AmbientOcclusionPass, VIEW_Z } from '@/render/AmbientOcclusion';
import { SunShaftsPass } from '@/render/SunShafts';

/**
 * Ambient occlusion, bloom, colour grading and smooth edges. The scene renders into an HDR buffer, bright highlights (sky near
 * the sun, sunsets, headlights) get a soft glow, then the last pass tone-maps to sRGB and,
 * in the same go, adds a touch of saturation/contrast, a time-of-day tint and a soft vignette.
 * It also applies the ambient occlusion (see AmbientOcclusion), the reflections in puddles, the haze lit
 * by the sun and its rays (see SunShafts): all from the depth of the frame just drawn. Last, SMAA smooths jagged edges.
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
    private shafts = new SunShaftsPass();
    /** Reflections in puddles, sunlit haze and sun rays. */
    private lightEffects = false;
    private sunDirection = new THREE.Vector3(0, 1, 0);
    private sunStrength = 0;
    /** The grading, done inside the output pass. */
    private grade = {
        uSaturation: { value: 1 }, uContrast: { value: 1 }, uVignette: { value: 0 }, uTint: { value: new THREE.Color(1, 1, 1) },
        tAo: { value: null as THREE.Texture | null }, tDepth: { value: null as THREE.Texture | null },
        tShafts: { value: null as THREE.Texture | null }, uLight: { value: 0 }, uShafts: { value: 0 },
        uProj: { value: new THREE.Matrix4() }, uInverse: { value: new THREE.Matrix4() }, uUp: { value: new THREE.Vector3(0, 1, 0) },
        uSunView: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() },
        uSpeed: { value: 0 }, uTurn: { value: new THREE.Vector2() }, uAo: { value: 0 }, uAoSize: { value: new THREE.Vector2(1, 1) }, uNearFar: { value: new THREE.Vector2() },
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
        this.composer.addPass(this.shafts);
        // Bloom from a quarter of the resolution: soft anyway, and much cheaper on integrated GPUs.
        // (The pass halves the size it's given; the composer gives it the full one.)
        this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.2, 0.3, 7);
        const { bloom } = this, setSize = bloom.setSize;
        bloom.setSize = (w: number, h: number) => setSize.call(bloom, w / 2, h / 2);
        // Only what's brighter than the threshold blooms, and only by how much brighter (with a cap).
        // The stock filter passes the whole pixel: the hazy sky round a low sun (≈ 10–24× white) then
        // bloomed into a white-out over half the screen. A broken pixel never blooms: neither a NaN nor
        // an infinite one (the sun glinting off glass can be brighter than the buffer can hold). The blur
        // would spread it over the whole screen, a black or white flash. Told by its bits: some graphics
        // drivers assume there are no NaNs and drop isnan().
        const hp = (this.bloom as unknown as { materialHighPassFilter: THREE.ShaderMaterial }).materialHighPassFilter;
        hp.fragmentShader = /* glsl */ `
            precision highp float;
            uniform sampler2D tDiffuse;
            uniform float luminosityThreshold;
            varying vec2 vUv;
            void main() {
                vec3 c = texture2D(tDiffuse, vUv).rgb;
                uvec3 bits = floatBitsToUint(c) & 0x7f800000u;
                if (bits.r == 0x7f800000u || bits.g == 0x7f800000u || bits.b == 0x7f800000u) c = vec3(0.0);
                float v = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
                // Soft knee, then a cap: a glow, never a flood.
                float excess = max(v - luminosityThreshold, 0.0);
                excess = excess * excess / (excess + 0.5 * luminosityThreshold + 1e-3);
                gl_FragColor = vec4(c * (min(excess, 3.0) / v), 1.0);
            }`;
        hp.needsUpdate = true;
        // The alpha of the picture says what a pixel is (1 + how much of a puddle it is, see TerrainMaterial).
        // See-through things (lamp glows, fire, muzzle flashes, glass) must not add to it, or whatever is
        // behind them mirrors the scene like water: blending leaves the alpha as it was.
        const gl = renderer.getContext(), blend = gl.blendFuncSeparate.bind(gl);
        gl.blendFuncSeparate = (source, target) => blend(source, target, gl.ZERO, gl.ONE);
        // The glow is added to the colour only: the alpha says which pixels are puddles (see TerrainMaterial).
        Object.assign(this.bloom.blendMaterial, {
            blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
            blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
        });
        this.composer.addPass(this.bloom);
        const output = new OutputPass();
        Object.assign(output.uniforms, this.grade);
        const { material } = output;
        material.fragmentShader = material.fragmentShader
            .replace('varying vec2 vUv;', `varying vec2 vUv;
                uniform float uSaturation, uContrast, uVignette, uSpeed;
                uniform vec2 uTurn;
                // The picture, without broken (NaN) or infinitely bright pixels.
                float whole(float v) { return v >= 0.0 ? (v <= 1000.0 ? v : 1000.0) : 0.0; }
                vec4 seenAt(vec2 uv) { vec4 c = texture2D(tDiffuse, uv); return vec4(whole(c.r), whole(c.g), whole(c.b), whole(c.a)); }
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
                }
                uniform sampler2D tShafts;
                uniform float uLight, uShafts;
                uniform mat4 uProj, uInverse;
                uniform vec3 uUp, uSunView, uSunColor, uHaze;
                vec3 viewPos(vec2 uv, float d) {
                    vec4 p = uInverse * vec4(vec3(uv, d) * 2.0 - 1.0, 1.0);
                    return p.xyz / p.w;
                }
                // What a puddle mirrors: follow the ray that bounces off its flat surface until it goes behind
                // something on the screen. Past everything it's the sky, clouds and all. Off the screen we
                // can't know: the puddle keeps the plain sky light it was drawn with.
                vec3 mirrored(vec3 col, vec3 p, float amount) {
                    vec3 v = normalize(p), r = reflect(v, uUp);
                    float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(-v, uUp), 0.0), 5.0);
                    float t = 0.25, last = 0.0, found = 0.0;
                    vec2 at = vUv;
                    for (int i = 0; i < 26; i++) {
                        vec3 q = p + r * t;
                        vec4 c = uProj * vec4(q, 1.0);
                        if (c.w <= 0.0) break;
                        vec2 uv = c.xy / c.w * 0.5 + 0.5;
                        if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) break;
                        float d = texture2D(tDepth, uv).x, behind = -q.z - viewZ(d);
                        at = uv;
                        if (d < 1.0 && behind > 0.0) {
                            if (behind > (t - last) * 2.0 + 0.4) { last = t; t *= 1.3; continue; } // passes behind something thin
                            float a = last, b = t;
                            for (int k = 0; k < 4; k++) { // close in on where it went behind
                                float m = (a + b) * 0.5;
                                vec3 s = p + r * m;
                                vec4 e = uProj * vec4(s, 1.0);
                                at = e.xy / e.w * 0.5 + 0.5;
                                if (-s.z > viewZ(texture2D(tDepth, at).x)) b = m; else a = m;
                            }
                            found = 1.0;
                            break;
                        }
                        found = d >= 1.0 ? 1.0 : 0.0;
                        last = t;
                        t *= 1.3;
                    }
                    vec2 rim = smoothstep(vec2(0.0), vec2(0.08), at) * smoothstep(vec2(0.0), vec2(0.08), 1.0 - at);
                    // Street water is murky: it mirrors a duller picture than the sky it shows.
                    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
                    col = mix(col, mix(vec3(dot(col, LUMA)), col, 0.45) * 0.8, amount);
                    vec3 seen = min(seenAt(at).rgb, vec3(4.0));
                    seen = mix(vec3(dot(seen, LUMA)), seen, 0.6);
                    return mix(col, seen, found * rim.x * rim.y * amount * min(0.85, fresnel * 1.2 + 0.03));
                }`)
            .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `gl_FragColor = seenAt(vUv);
                float puddle = gl_FragColor.a - 1.0; // (TerrainMaterial draws puddles with alpha above 1)
                gl_FragColor.a = 1.0;
                float turning = length(uTurn);
                if (uSpeed > 0.001 || turning > 0.0015) {
                    // Speed: the edges streak outwards from where we're heading; the middle (the road, the car) stays sharp.
                    vec2 out2 = vUv - vec2(0.5, 0.52);
                    float edge = uSpeed * smoothstep(0.24, 0.62, length(out2 * vec2(1.15, 0.8)));
                    // Turning the head: the sides smear along the turn, what's looked at stays sharp.
                    float side = smoothstep(0.1, 0.48, length((vUv - 0.5) * vec2(1.0, 0.7)));
                    vec2 run = out2 * (0.07 * edge) + uTurn * side;
                    if (dot(run, run) > 1e-7) {
                        // Each pixel starts at its own offset, so the few samples read as a smear, not as copies.
                        float at = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
                        vec3 sum = vec3(0.0);
                        for (int i = 0; i < 8; i++) sum += min(seenAt(vUv + uTurn * side * 0.5 - run * ((float(i) + at) / 8.0)).rgb, vec3(8.0));
                        gl_FragColor.rgb = sum / 8.0;
                        puddle *= 1.0 - min(1.0, edge + side * turning * 25.0);
                    }
                }
                if (uAo > 0.0) {
                    // Only the sky's light is blocked: what the sun (or a lamp) lights brightly keeps most of it.
                    float bright = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722)) * toneMappingExposure;
                    gl_FragColor.rgb *= mix(1.0, occlusion(), uAo * (1.0 - 0.6 * smoothstep(0.25, 1.2, bright)));
                }
                if (uLight > 0.0) {
                    float d = texture2D(tDepth, vUv).x;
                    vec3 p = viewPos(vUv, d);
                    if (puddle > 0.02 && d < 1.0) gl_FragColor.rgb = mirrored(gl_FragColor.rgb, p, min(puddle, 1.0));
                    // Haze: the air between here and there catches the light, most of it towards the sun.
                    float toSun = max(0.0, dot(normalize(p), uSunView));
                    float air = d < 1.0 ? 1.0 - exp(-length(p) * 0.0035) : 0.0;
                    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHaze + uSunColor * (0.05 + 0.3 * pow(toSun, 6.0)), air * 0.4 * uLight);
                    if (uShafts > 0.0) gl_FragColor.rgb += uSunColor * texture2D(tShafts, vUv).r * uShafts;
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

    /** Blur towards the edges of the screen, 0…1: how fast we're driving. */
    speedBlur = 0;

    /** How far the picture moves while the "shutter" is open (fractions of the screen): smears the sides as the head turns. */
    readonly turnBlur = new THREE.Vector2();

    /** Close to death, 0…1: the colour drains away and the dark closes in. Set before setTimeOfDay. */
    fading = 0;

    /**
     * Natural colours by day, warm at sunrise/sunset, cold, drained and blue at night, and a vignette. (On Low there is no grading
     * pass: the palette, light and fog colours carry the same look on their own.)
     */
    setTimeOfDay(daylight: number, golden: number, gloom = 0): void {
        if (!this.enabled) return;
        const tint = this.grade.uTint.value;
        tint.setRGB(1.0, 1.0, 0.98)
            .lerp(_c.setRGB(1.06, 0.95, 0.85), golden)
            .lerp(_c.setRGB(0.86, 0.93, 1.05), 1 - daylight)
            .lerp(_c.setRGB(0.9, 0.98, 0.88), gloom);
        // In a tunnel: sickly, drained colours, and the dark closing in from the edges.
        this.grade.uSaturation.value = (0.88 + 0.16 * daylight) * (1 - 0.22 * gloom) * (1 - 0.6 * this.fading);
        // Contrast darkens what's already dark until it's plain black: none of that at night.
        this.grade.uContrast.value = 1 + 0.06 * daylight;
        this.grade.uVignette.value = 0.08 + 0.08 * daylight + 0.3 * gloom + 0.35 * this.fading;
        // The sky is very bright in HDR (up to ≈ 4× white towards the sun; the disc is capped at 16),
        // the ground ≈ 0.25. By day only the sun and its tight halo bloom — a soft glow round it,
        // not a white-out (the high-pass blooms only the excess, capped); at night headlights,
        // lamps and stars do.
        this.bloom.threshold = 1.2 + 3.3 * daylight;
        this.bloom.strength = (0.14 + 0.14 * (1 - daylight) + 0.06 * golden) * this.glare;
    }

    /**
     * Turn the effects on or off. Drawing straight to the screen needs other shaders than drawing into
     * the composer's buffer (tone mapping and sRGB move into every material), and compiling them all
     * mid-game froze it for a second or two. So once the composer has been used, "off" keeps its buffer
     * and only skips the bloom and grading; from the next page load on it draws directly.
     */
    setEnabled(on: boolean, occlusion = on, smooth = on, light = on): void {
        this.enabled = this.bloom.enabled = on;
        this.occlusion.enabled = on && occlusion;
        this.smaa.enabled = on && smooth;
        this.lightEffects = on && light;
        if (on) return; // setTimeOfDay sets the grading
        const g = this.grade;
        g.uSaturation.value = g.uContrast.value = 1;
        g.uVignette.value = 0;
        g.uTint.value.setRGB(1, 1, 1);
    }

    /** The sun (WORLD direction), its colour and strength (0..1; 0 at night and in tunnels), and the colour of the distance. */
    setSun(direction: THREE.Vector3, color: THREE.Color, strength: number, haze: THREE.Color): void {
        this.sunDirection.copy(direction);
        this.sunStrength = strength;
        this.grade.uSunColor.value.copy(color).multiplyScalar(strength);
        this.grade.uHaze.value.copy(haze);
    }

    /** Where the sun is on the screen this frame, for the haze and the rays. */
    private aimLight(): void {
        const g = this.grade, { camera, shafts } = this;
        g.uLight.value = this.lightEffects ? 1 : 0;
        shafts.enabled = false;
        g.uShafts.value = 0;
        if (!this.lightEffects) { g.tShafts.value = null; return; }
        camera.updateMatrixWorld();
        g.uProj.value.copy(camera.projectionMatrix);
        g.uInverse.value.copy(camera.projectionMatrixInverse);
        g.uUp.value.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
        const sun = g.uSunView.value.copy(this.sunDirection).transformDirection(camera.matrixWorldInverse);
        g.tShafts.value = shafts.texture;
        if (sun.z > -0.1 || this.sunStrength <= 0.02) return; // behind us, or down
        _v.copy(sun).multiplyScalar(100).applyMatrix4(camera.projectionMatrix);
        const off = Math.max(Math.abs(_v.x), Math.abs(_v.y));
        shafts.strength = this.sunStrength * (1 - THREE.MathUtils.smoothstep(off, 1, 1.7)); // fades as the sun leaves the view
        if (shafts.strength <= 0.01) return;
        shafts.sun.set(_v.x * 0.5 + 0.5, _v.y * 0.5 + 0.5);
        shafts.enabled = true;
        g.uShafts.value = 0.35 * (shafts.strength / this.sunStrength) * this.glare;
    }

    setSize(width: number, height: number, pixelRatio: number): void {
        this.composer.setPixelRatio(pixelRatio);
        this.composer.setSize(width, height);
    }

    render(): void {
        if (this.enabled || this.composed) {
            const g = this.grade, ao = this.occlusion;
            g.uAo.value = ao.enabled ? 1 : 0;
            g.uSpeed.value = this.enabled ? this.speedBlur : 0;
            if (this.enabled) g.uTurn.value.copy(this.turnBlur); else g.uTurn.value.set(0, 0);
            // (Off: no depth texture, or the output pass could read the one of the buffer it draws into.)
            // Buffers swap an odd or even number of times a frame, so which one holds the scene changes.
            g.tAo.value = ao.enabled ? ao.texture : null;
            g.tDepth.value = ao.enabled || this.lightEffects ? this.composer.readBuffer.depthTexture : null;
            g.uAoSize.value.set(ao.texture.width, ao.texture.height);
            g.uNearFar.value.set(this.camera.near, this.camera.far);
            this.aimLight();
            this.composer.render();
            this.composed = true;
        }
        else this.renderer.render(this.scene, this.camera);
    }
}

const _c = new THREE.Color(), _v = new THREE.Vector3();

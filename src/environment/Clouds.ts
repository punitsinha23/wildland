import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

/**
 * Clouds with a body: heaps of cumulus you look up at from below, with lit tops, dark flat bases and
 * bright rims towards the sun. Marching rays through them for every pixel of every frame would be far too
 * slow, so the whole sky is drawn into a texture a tile at a time (the clouds drift slowly, nobody
 * sees it) and shown on a dome; each finished sky fades into the next.
 *
 * The texture holds how much sun and how much sky light the clouds send back and how solid they are,
 * not their colour, so dawn, dusk, moonlight and storms colour them at once.
 */
const CloudConfig = {
    /** Side of the sky texture (px): normal, and on phones. It's drawn in `tiles`² pieces, one a frame. */
    size: 2040, sizeLow: 1020, tiles: 17,
    /** Height of the bases and of the highest tops (m). */
    base: 2700, top: 5000,
    /** Metres before the shapes, the small detail and the pattern of cover repeat. (The finest detail: a quarter of `detail`.) `wrap`: a multiple of them all. */
    shape: 4000, detail: 800, cover: 24000, wrap: 24000,
    /** Wind (m/s), and how much of your own travel shifts them. */
    wind: [11, 5] as [number, number], parallax: 0.35,
};
const C = CloudConfig;

const QUAD = /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

/** One slice of a 3D noise that repeats: r billowy lumps, g and b finer ones, a smooth waves. */
const NOISE = /* glsl */ `
    precision highp float;
    varying vec2 vUv;
    uniform float uSlice;
    vec3 hash3(vec3 p) {
        p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33);
        return fract((p.xxy + p.yxx) * p.zyx);
    }
    float cells(vec3 p, float n) { // 1 in the middle of a cell, 0 between them
        p *= n; vec3 i = floor(p), f = fract(p); float d = 1.0;
        for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) for (int z = -1; z <= 1; z++) {
            vec3 o = vec3(x, y, z), r = o + hash3(mod(i + o, n) + n) - f;
            d = min(d, dot(r, r));
        }
        return 1.0 - sqrt(d);
    }
    float waves(vec3 p, float n) {
        p *= n; vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
        float v[8];
        for (int k = 0; k < 8; k++) {
            vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1);
            v[k] = dot(hash3(mod(i + o, n) + n * 3.0) * 2.0 - 1.0, f - o);
        }
        return mix(mix(mix(v[0], v[1], u.x), mix(v[2], v[3], u.x), u.y), mix(mix(v[4], v[5], u.x), mix(v[6], v[7], u.x), u.y), u.z);
    }
    void main() {
        vec3 p = vec3(vUv, uSlice);
        float w = 0.5 + 0.75 * (waves(p, 4.0) + 0.5 * waves(p, 8.0) + 0.25 * waves(p, 16.0));
        float a = cells(p, 4.0), b = cells(p, 8.0), c = cells(p, 16.0);
        float lumps = a * 0.625 + b * 0.25 + c * 0.125;
        // Waves pushed up into billows.
        gl_FragColor = clamp(vec4(w * 0.45 + lumps * 0.6, b * 0.6 + c * 0.4, c, w), 0.0, 1.0);
    }`;

/** The dome and the texture share this: the upper half of the sky unfolded onto a square, horizon at its edge. */
const SKY_MAP = /* glsl */ `
    vec2 toMap(vec3 d) { vec2 p = d.xz / (abs(d.x) + abs(d.y) + abs(d.z)); return vec2(p.x + p.y, p.x - p.y) * 0.5 + 0.5; }
    vec3 fromMap(vec2 uv) { vec2 t = uv * 2.0 - 1.0, p = vec2(t.x + t.y, t.x - t.y) * 0.5; return normalize(vec3(p.x, 1.0 - abs(p.x) - abs(p.y), p.y)); }`;

const MARCH = /* glsl */ `
    precision highp float;
    precision highp sampler3D;
    varying vec2 vUv;
    uniform sampler3D uNoise;
    uniform vec2 uOffset;
    uniform vec3 uLight;
    uniform float uCover, uTime;
    const float R = 250000.0; // a rounder world than the real one: the far clouds sink to the horizon
    const float BASE = ${C.base.toFixed(1)}, TOP = ${C.top.toFixed(1)};
    ${SKY_MAP}
    float shell(vec3 d, float h) { float b = R * d.y; return -b + sqrt(b * b + 2.0 * R * h + h * h); }
    float density(vec3 p, bool fine) {
        float h = (p.y + dot(p.xz, p.xz) / (2.0 * R) - BASE) / (TOP - BASE);
        if (h <= 0.0 || h >= 1.0) return 0.0;
        vec3 q = vec3(p.x + uOffset.x, p.y, p.z + uOffset.y);
        // Where there are clouds, and how big: small flat ones at the edge of a group, towers in the middle.
        vec4 g = texture(uNoise, vec3(q.xz / ${C.cover.toFixed(1)}, 0.37).xzy);
        float cover = clamp(uCover + (g.a - 0.5) * 1.7 + (g.r - 0.5) * 0.5, 0.0, 1.0);
        float tall = mix(0.16, 1.0, smoothstep(0.35, 1.0, cover) * (0.55 + 0.45 * g.b));
        float profile = smoothstep(0.0, 0.07, h) * (1.0 - smoothstep(tall * 0.25, tall, h));
        if (profile * cover <= 0.01) return 0.0;
        // Two sizes of billow at odds with each other, so no lump is ever a ball.
        float shape = texture(uNoise, q / ${C.shape.toFixed(1)}).r * 0.72 + texture(uNoise, q.zyx / ${(C.shape / 3).toFixed(1)} + 0.31).a * 0.3;
        float d = shape * (0.4 + 0.6 * profile) - (1.0 - cover * 0.7) + 0.12 * profile;
        d = min(d, profile * 0.6);
        if (d <= 0.0) return 0.0;
        if (fine) {
            // Torn edges: cauliflower heads on top, rags and wisps under them, down to a few metres.
            vec3 w = q + vec3(0.0, -uTime * 2.0, 0.0);
            vec4 n = texture(uNoise, w / ${C.detail.toFixed(1)}), e = texture(uNoise, w.zxy / ${(C.detail / 4).toFixed(1)});
            float lumps = n.r * 0.3 + n.g * 0.3 + n.b * 0.15 + e.r * 0.25;
            float bite = mix(lumps, 1.0 - lumps, smoothstep(0.05, 0.3, h) * 0.8);
            d -= bite * 0.34 * (1.0 - smoothstep(0.0, 0.55, d));
            if (d <= 0.0) return 0.0;
        }
        // Thin at the rim and only slowly solid: that's what makes it look like vapour.
        return clamp(d * d * 9.0 + d * 1.1, 0.0, 1.0);
    }
    float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
    void main() {
        vec3 dir = fromMap(vUv);
        gl_FragColor = vec4(0.0);
        if (dir.y < 0.012) return;
        float t0 = shell(dir, BASE), t1 = min(shell(dir, TOP), t0 + 9000.0);
        const int STEPS = 56;
        float dt = (t1 - t0) / float(STEPS), t = t0 + dt * grain(gl_FragCoord.xy);
        float m = dot(dir, uLight), through = 1.0, sun = 0.0, sky = 0.0;
        // Light goes mostly on ahead: the silver lining; and some comes back.
        float ahead = 0.55 * (1.0 - 0.64) / pow(1.0 + 0.64 - 1.6 * m, 1.5) * 0.35 + 0.62 + 0.14 * m * m;
        for (int i = 0; i < STEPS; i++) {
            vec3 p = dir * t;
            float d = density(p, true);
            if (d > 0.004) {
                float depth = 0.0, s = 55.0;
                vec3 l = p;
                for (int k = 0; k < 5; k++) { l += uLight * s; depth += density(l, k < 2) * s; s *= 1.75; }
                // What gets through directly, and what finds its way through by bouncing about.
                float lit = 0.66 * exp(-depth * 0.0085) + 0.34 * exp(-depth * 0.0017);
                lit *= mix(1.0, 1.0 - 0.7 * exp(-d * 9.0), 0.55); // the creases stay darker
                float h = clamp((p.y + dot(p.xz, p.xz) / (2.0 * R) - BASE) / (TOP - BASE), 0.0, 1.0);
                float gone = 1.0 - exp(-d * dt * 0.026);
                sun += through * gone * lit * ahead;
                sky += through * gone * mix(0.5, 1.0, smoothstep(0.0, 0.55, h)) * (0.65 + 0.35 * (1.0 - d));
                through *= 1.0 - gone;
                if (through < 0.015) { through = 0.0; break; }
            }
            t += dt;
        }
        // Far above them, thin streaks of ice drawn out by the wind.
        if (through > 0.02) {
            vec2 q = dir.xz * shell(dir, 9500.0) + uOffset;
            vec4 a = texture(uNoise, vec3(q.x / 24000.0, 0.71, q.y / 12000.0));
            vec4 b = texture(uNoise, vec3((q.x + a.r * 2600.0) / 8000.0, 0.23, (q.y + a.a * 3800.0) / 2000.0));
            float veil = smoothstep(0.5, 0.85, a.a) * (0.25 + 0.75 * smoothstep(0.3, 0.8, b.a * 0.7 + b.g * 0.3)) * 0.34;
            sun += through * veil * ahead * 0.8;
            sky += through * veil;
            through *= 1.0 - veil;
        }
        // (Square roots: 8 bits go further.)
        gl_FragColor = vec4(sqrt(clamp(sun / 2.5, 0.0, 1.0)), sqrt(clamp(sky, 0.0, 1.0)), 0.0, 1.0 - through);
    }`;

export class Clouds {
    readonly dome: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
    private renderer: THREE.WebGLRenderer;
    private size: number;
    private noise?: THREE.WebGL3DRenderTarget;
    /** The sky fading out, the one fading in, and the one being drawn. */
    private maps: THREE.WebGLRenderTarget[] = [];
    private march: THREE.ShaderMaterial;
    private quad: FullScreenQuad;
    private tile = 0;
    private fade = 0;
    private drift = new THREE.Vector2(Math.random() * C.wrap, Math.random() * C.wrap);
    private last = new THREE.Vector2(NaN, 0);
    private cover = 0;
    /** Where the wind had got to when each of `maps` was drawn. */
    private drawnAt = [new THREE.Vector2(), new THREE.Vector2(), new THREE.Vector2()];

    constructor(renderer: THREE.WebGLRenderer, low: boolean) {
        this.renderer = renderer;
        this.size = low ? C.sizeLow : C.size;
        this.march = new THREE.ShaderMaterial({
            uniforms: { uNoise: { value: null }, uOffset: { value: new THREE.Vector2() }, uLight: { value: new THREE.Vector3(0, 1, 0) }, uCover: { value: 0.4 }, uTime: { value: 0 } },
            vertexShader: QUAD, fragmentShader: MARCH, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        });
        this.quad = new FullScreenQuad(this.march);
        this.dome = new THREE.Mesh(new THREE.SphereGeometry(380, 48, 24), new THREE.ShaderMaterial({
            uniforms: {
                uFrom: { value: null }, uTo: { value: null }, uMix: { value: 0 }, uMoveFrom: { value: new THREE.Vector2() }, uMoveTo: { value: new THREE.Vector2() },
                uSun: { value: new THREE.Color() }, uSky: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() },
            },
            vertexShader: /* glsl */ `
                varying vec3 vDir;
                void main() {
                    vDir = position;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    gl_Position.z = gl_Position.w; // at the far plane, like the rest of the sky
                }`,
            fragmentShader: /* glsl */ `
                precision highp float;
                uniform sampler2D uFrom, uTo;
                uniform float uMix;
                uniform vec2 uMoveFrom, uMoveTo; // how far they've drifted since each was drawn
                uniform vec3 uSun, uSky, uHaze;
                varying vec3 vDir;
                ${SKY_MAP}
                vec4 look(sampler2D map, vec3 d, vec2 move) {
                    return texture2D(map, toMap(normalize(vec3(d.xz + move * d.y / ${(C.base + 500).toFixed(1)}, d.y).xzy)));
                }
                void main() {
                    vec3 d = normalize(vDir);
                    if (d.y < 0.013) discard;
                    vec4 c = mix(look(uFrom, d, uMoveFrom), look(uTo, d, uMoveTo), uMix);
                    if (c.a < 0.004) discard;
                    vec3 col = uSun * c.r * c.r * 2.5 + uSky * c.g * c.g;
                    // Far off they sink into the haze, and melt away at the horizon.
                    float far = exp(-d.y * 6.5);
                    col = mix(col, uHaze * c.a, 0.88 * far);
                    float seen = smoothstep(0.013, 0.12, d.y);
                    gl_FragColor = vec4(col, c.a) * seen; // already multiplied by how solid they are
                    #include <colorspace_fragment>
                }`,
            side: THREE.BackSide, transparent: true, depthWrite: false, fog: false,
            blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        }));
        this.dome.renderOrder = 1.6; // over the sun, the stars and the overcast
        this.dome.frustumCulled = false;
        this.dome.visible = false;
    }

    /**
     * Per frame. (wx, wz): the camera in the WORLD; `light`: where the sun or moon is; `cloud`: 0 fair … 1 storm;
     * the colours are the light they get from the sun, from the sky, and the haze's. A storm's `wind` (0 … 1) drives them along.
     */
    update(dt: number, wx: number, wz: number, light: THREE.Vector3, cloud: number, sun: THREE.Color, sky: THREE.Color, haze: THREE.Color, wind = 0): void {
        dt *= 1 + 1.3 * wind; // (only the drift goes by the time)
        const mu = this.march.uniforms, du = this.dome.material.uniforms, now = mu.uLight.value as THREE.Vector3;
        const moved = Number.isNaN(this.last.x) ? 0 : Math.hypot(wx - this.last.x, wz - this.last.y);
        if (moved > 0 && moved < 60) { // (not a teleport)
            this.drift.x += (wx - this.last.x) * C.parallax;
            this.drift.y += (wz - this.last.y) * C.parallax;
        }
        this.last.set(wx, wz);
        this.drift.x = THREE.MathUtils.euclideanModulo(this.drift.x - C.wind[0] * dt, C.wrap);
        this.drift.y = THREE.MathUtils.euclideanModulo(this.drift.y - C.wind[1] * dt, C.wrap);
        du.uSun.value.copy(sun); du.uSky.value.copy(sky); du.uHaze.value.copy(haze);

        // Everything at once the first time only (it takes a moment). When the light or the weather jumps (the moon
        // taking over from the sun, a time skip) the drawing starts over, and the new sky fades in as always.
        const first = !this.maps.length;
        const jumped = _v.copy(light).setY(Math.max(0.03, light.y)).normalize().dot(now) < 0.94 || Math.abs(cloud - this.cover) > 0.3;
        const start = () => {
            now.copy(light).setY(Math.max(0.03, light.y)).normalize();
            this.cover = cloud;
            mu.uCover.value = 0.46 + 0.44 * cloud;
            mu.uOffset.value.copy(this.drift);
            this.drawnAt[2].copy(this.drift);
            mu.uTime.value = performance.now() / 1000 % 1200;
        };
        const target = this.renderer.getRenderTarget(), clear = this.renderer.autoClear;
        this.renderer.autoClear = false;
        if (first) this.prepare();
        const all = C.tiles * C.tiles;
        if (first) {
            start();
            for (let i = 0; i < all; i++) this.draw(i);
            this.next();
            start();
        } else {
            if (this.tile === 0 || jumped) { this.tile = 0; start(); }
            this.draw(this.tile);
            if (++this.tile >= all) this.next();
        }
        if (first) { du.uFrom.value = du.uTo.value; this.drawnAt[0].copy(this.drawnAt[1]); }
        this.since(this.drawnAt[0], du.uMoveFrom.value);
        this.since(this.drawnAt[1], du.uMoveTo.value);
        this.fade = Math.max(this.fade, this.tile / all); // (never back, when the drawing starts over)
        du.uMix.value = this.fade;
        this.dome.visible = true;
        this.renderer.autoClear = clear;
        this.renderer.setRenderTarget(target);
    }

    /** The way they've drifted since `then` (the short way round where the pattern repeats). */
    private since(then: THREE.Vector2, out: THREE.Vector2): void {
        const half = C.wrap / 2, way = (d: number) => THREE.MathUtils.euclideanModulo(d + half, C.wrap) - half;
        out.set(way(this.drift.x - then.x), way(this.drift.y - then.y));
    }

    private draw(i: number): void {
        const map = this.maps[2], s = this.size / C.tiles;
        map.scissorTest = true;
        map.scissor.set((i % C.tiles) * s, Math.floor(i / C.tiles) * s, s, s);
        this.renderer.setRenderTarget(map);
        this.quad.render(this.renderer);
    }

    /** The sky just drawn starts to fade in over the last one. */
    private next(): void {
        const [from, to, drawn] = this.maps;
        this.maps = [to, drawn, from];
        const [a, b, c] = this.drawnAt;
        this.drawnAt = [b, c, a];
        this.dome.material.uniforms.uFrom.value = to.texture;
        this.dome.material.uniforms.uTo.value = drawn.texture;
        this.tile = this.fade = 0;
    }

    /** The noise (once, on the graphics card) and the textures. */
    private prepare(): void {
        const n = 96, noise = this.noise = new THREE.WebGL3DRenderTarget(n, n, n, { depthBuffer: false });
        noise.texture.wrapS = noise.texture.wrapT = noise.texture.wrapR = THREE.RepeatWrapping;
        noise.texture.minFilter = noise.texture.magFilter = THREE.LinearFilter;
        const slice = new THREE.ShaderMaterial({ uniforms: { uSlice: { value: 0 } }, vertexShader: QUAD, fragmentShader: NOISE, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
        const quad = new FullScreenQuad(slice);
        for (let z = 0; z < n; z++) {
            slice.uniforms.uSlice.value = (z + 0.5) / n;
            this.renderer.setRenderTarget(noise, z);
            quad.render(this.renderer);
        }
        quad.dispose();
        slice.dispose();
        this.march.uniforms.uNoise.value = noise.texture;
        this.maps = [0, 1, 2].map(() => new THREE.WebGLRenderTarget(this.size, this.size, { depthBuffer: false }));
    }

    dispose(): void {
        this.noise?.dispose();
        for (const m of this.maps) m.dispose();
        this.march.dispose();
        this.quad.dispose();
        this.dome.geometry.dispose();
        this.dome.material.dispose();
    }
}

const _v = new THREE.Vector3();

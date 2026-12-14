/**
 * The main menu's living backdrop: one painting brought to life in a shader.
 *
 * `menu-map.png` (made by scripts/build-menu-depth.py) holds, per pixel of the painting:
 * R = depth (0 sky … 1 nearest rocks), G = sky, B = the horde, A = puddles.
 * With it the shader moves near things more than far ones as the pointer (or the phone's tilt)
 * moves, slowly pushes in, drifts cloud shadows, sways the horde, ripples the puddles, bobs the
 * helicopter and flickers its searchlight, pulses the sun, rolls fog between the layers, lifts
 * embers and now and then flashes lightning.
 *
 * Plain WebGL 1, one quad. It draws only while the menu is on screen and the tab is visible,
 * and caps its resolution (and frame rate on phones). If WebGL is missing or the context is
 * lost, the menu keeps the CSS picture underneath.
 */

const IMG_W = 1672;
const IMG_H = 941;

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
    gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// highp: some GPUs (AMD under ANGLE, many phones) give mediump only 10 bits, where the noise and
// pixel maths overflow and the picture goes black.
const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform sampler2D uImg;
uniform sampler2D uMap;
uniform vec2 uScale;     // screen uv -> painting uv (cover fit and push-in)
uniform vec2 uOff;
uniform vec2 uCam;       // parallax offset, in painting uv
uniform float uTime;
uniform float uFlash;    // lightning, 0..1
uniform float uMotion;   // 0 with reduced motion

const vec2 PX = vec2(${IMG_W}.0, ${IMG_H}.0);

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) {
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 3; i++) { v += a * noise(p); p = p * 2.03 + 17.0; a *= 0.5; }
    return v;
}

// Embers: one per grid cell, rising and swaying, fading in and out.
float embers(vec2 q, float scale, float speed, float t) {
    vec2 p = q * scale;
    p.y += t * speed;
    vec2 cell = floor(p);
    vec2 f = fract(p);
    float h = hash(cell);
    if (h > 0.22) return 0.0;
    vec2 c = vec2(0.2 + 0.6 * hash(cell + 3.1), 0.2 + 0.6 * hash(cell + 7.7));
    c.x += 0.18 * sin(t * (0.8 + h * 3.0) + h * 40.0);
    float d = length(f - c);
    float tw = 0.5 + 0.5 * sin(t * (2.0 + h * 9.0) + h * 60.0);
    return smoothstep(0.075, 0.0, d) * tw;
}

void main() {
    float t = uTime;
    vec2 uv = vUv * uScale + uOff;

    // Parallax: refine the depth lookup a few times so edges stay put.
    float d = texture2D(uMap, uv).r;
    for (int i = 0; i < 3; i++) d = texture2D(uMap, uv - uCam * (d - 0.35)).r;
    vec2 p = uv - uCam * (d - 0.35);
    vec4 m = texture2D(uMap, p);
    float sky = m.g, horde = m.b, water = m.a;

    vec2 q = p * PX; // painting pixels

    // Helicopter bob (soft region round it; nothing else nearby is close enough to notice).
    vec2 heli = vec2(1075.0, 185.0) + vec2(sin(t * 0.37) * 3.0, sin(t * 1.3) * 2.5) * uMotion;
    float heliR = length((q - vec2(1075.0, 185.0)) / vec2(130.0, 75.0));
    vec2 bob = (heli - vec2(1075.0, 185.0)) * smoothstep(1.0, 0.55, heliR);
    p -= bob / PX;

    // Clouds breathe: a slow warp inside the sky (not on the helicopter).
    float calm = smoothstep(0.7, 1.1, heliR);
    p.x += sky * calm * uMotion * (0.0016 * sin(q.y * 0.018 + t * 0.21) + 0.0009 * sin(q.y * 0.051 - t * 0.33));
    p.y += sky * calm * uMotion * 0.0009 * sin(q.x * 0.013 + t * 0.17);
    // The horde shuffles.
    p.x += horde * uMotion * 0.0009 * sin(t * 1.9 + q.x * 0.09);
    p.y += horde * uMotion * 0.0005 * sin(t * 3.1 + q.x * 0.13);
    // Puddles ripple.
    p += water * uMotion * vec2(0.0012 * sin(q.y * 0.55 + t * 2.4), 0.0009 * sin(q.x * 0.21 - t * 1.7 + q.y * 0.3));

    vec3 col = texture2D(uImg, clamp(p, vec2(0.001), vec2(0.999))).rgb;

    // Cloud shadows sliding over the sky.
    float cs = fbm(q * vec2(0.0035, 0.007) + vec2(t * 0.05, t * 0.012));
    col *= 1.0 - sky * 0.32 * smoothstep(0.35, 0.8, cs) * uMotion;

    // Sun glow, pulsing.
    float sun = length((q - vec2(975.0, 505.0)) / vec2(420.0, 260.0));
    float pulse = 0.85 + 0.15 * sin(t * 0.9) + 0.05 * sin(t * 2.3);
    col += vec3(1.0, 0.42, 0.12) * exp(-sun * sun * 3.0) * 0.22 * pulse * (1.0 - smoothstep(0.55, 0.8, d));

    // Searchlight: the painted beam flickers and leans a little as the craft drifts.
    vec2 o = heli + vec2(-75.0, 42.0);
    float ang = 2.27 + 0.06 * sin(t * 0.43) * uMotion; // down-left
    vec2 dir = vec2(cos(ang), sin(ang));
    vec2 v = q - o;
    float along = dot(v, dir);
    float across = abs(v.x * dir.y - v.y * dir.x);
    float cone = smoothstep(along * 0.16 + 3.0, along * 0.04, across) * smoothstep(0.0, 18.0, along) * smoothstep(330.0, 60.0, along);
    float flick = 0.75 + 0.25 * noise(vec2(t * 7.0, 0.0));
    col += vec3(1.0, 0.93, 0.78) * cone * 0.32 * flick * (1.0 - smoothstep(0.5, 0.7, d));

    // Fog rolling between the layers: thick behind the survivor, thin in front.
    float fy = smoothstep(560.0, 760.0, q.y) * (1.0 - smoothstep(880.0, 941.0, q.y) * 0.5);
    float fog = fbm(q * vec2(0.004, 0.011) + vec2(-t * 0.06, t * 0.01)) * fbm(q * vec2(0.009, 0.02) + vec2(t * 0.09, 0.0));
    fog = smoothstep(0.08, 0.45, fog) * fy * mix(1.0, 0.25, smoothstep(0.62, 0.85, d));
    col = mix(col, vec3(0.62, 0.42, 0.3), fog * 0.42);

    // Lightning: the clouds light up from behind (bright ones most, dark shapes stay dark).
    float cl = dot(col, vec3(0.299, 0.587, 0.114));
    col += uFlash * vec3(0.7, 0.75, 0.95) * sky * smoothstep(0.08, 0.5, cl) * 0.5;

    // Grade like the CSS picture had: a little less saturated, a little more contrast.
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    col = mix(vec3(l), col, 0.85);
    col = (col - 0.5) * 1.05 + 0.5;

    // Embers, in front of everything.
    vec2 s = vUv * vec2(${IMG_W}.0 / ${IMG_H}.0, 1.0);
    float e = embers(s, 22.0, 0.05, t) + embers(s + 3.7, 13.0, 0.09, t) * 1.3;
    col += vec3(1.0, 0.45, 0.12) * e * uMotion * smoothstep(0.15, 0.6, vUv.y);

    // Film grain.
    col += (hash(vUv * 900.0 + fract(t * 7.3)) - 0.5) * 0.035;

    gl_FragColor = vec4(col, 1.0);
}`;

export class MenuBackdrop {
    readonly canvas: HTMLCanvasElement;
    private gl: WebGLRenderingContext | null = null;
    private u: Record<string, WebGLUniformLocation | null> = {};
    private ready = false;
    private running = false;
    private raf = 0;
    private last = 0;
    private time = Math.random() * 100;
    private flash = 0;
    private nextFlash = 6 + Math.random() * 8;
    private ptr = { x: 0, y: 0, tx: 0, ty: 0 };
    private readonly reduced = matchMedia('(prefers-reduced-motion: reduce)');
    private readonly phone = matchMedia('(pointer: coarse)').matches;

    /** `onReady` runs once both pictures are on the GPU (the caller hides the CSS fallback then). */
    private readonly onReady: (ok: boolean) => void;

    constructor(onReady: (ok: boolean) => void) {
        this.onReady = onReady;
        if (import.meta.env.DEV) (window as unknown as { __backdrop: MenuBackdrop }).__backdrop = this; // tests: __backdrop.lightning()
        this.canvas = document.createElement('canvas');
        this.canvas.className = 'mm-gl';
        this.canvas.setAttribute('aria-hidden', 'true');
        this.init();
    }

    private init(): void {
        const gl = this.canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: 'low-power' });
        if (!gl) { this.onReady(false); return; }
        this.gl = gl;
        const prog = link(gl, VERT, FRAG);
        if (!prog) { this.onReady(false); return; }
        for (const n of ['uImg', 'uMap', 'uScale', 'uOff', 'uCam', 'uTime', 'uFlash', 'uMotion']) this.u[n] = gl.getUniformLocation(prog, n);
        const buf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const loc = gl.getAttribLocation(prog, 'aPos');
        gl.enableVertexAttribArray(loc);
        gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

        this.canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); this.ready = false; this.stop(); this.onReady(false); });

        const small = Math.min(innerWidth, innerHeight * IMG_W / IMG_H) <= 1000;
        Promise.all([load(small ? '/images/menu-bg-small.webp' : '/images/menu-bg.webp'), load('/images/menu-map.png')]).then(([img, map]) => {
            if (gl.isContextLost()) return;
            gl.useProgram(prog);
            upload(gl, 0, img);
            upload(gl, 1, map);
            gl.uniform1i(this.u.uImg, 0);
            gl.uniform1i(this.u.uMap, 1);
            this.ready = true;
            this.onReady(true);
            if (this.running) this.loop(performance.now());
        }, () => this.onReady(false));
    }

    /** Flash lightning now. */
    lightning(): void { this.flash = 1; this.nextFlash = 8 + Math.random() * 12; }

    /** Start drawing (the menu is showing). */
    start(): void {
        if (this.running) return;
        this.running = true;
        addEventListener('pointermove', this.onPointer);
        addEventListener('deviceorientation', this.onTilt);
        document.addEventListener('visibilitychange', this.onVisibility);
        this.last = performance.now();
        if (this.ready) this.loop(this.last);
    }

    /** Stop drawing (the menu is hidden). */
    stop(): void {
        this.running = false;
        cancelAnimationFrame(this.raf);
        removeEventListener('pointermove', this.onPointer);
        removeEventListener('deviceorientation', this.onTilt);
        document.removeEventListener('visibilitychange', this.onVisibility);
    }

    private onPointer = (e: PointerEvent): void => {
        if (e.pointerType !== 'mouse') return;
        this.ptr.tx = (e.clientX / innerWidth) * 2 - 1;
        this.ptr.ty = (e.clientY / innerHeight) * 2 - 1;
    };

    private onTilt = (e: DeviceOrientationEvent): void => {
        if (e.gamma === null || e.beta === null) return;
        const landscape = innerWidth > innerHeight;
        const x = landscape ? e.beta : e.gamma;
        const y = landscape ? -e.gamma : e.beta - 45;
        this.ptr.tx = Math.max(-1, Math.min(1, x / 25));
        this.ptr.ty = Math.max(-1, Math.min(1, y / 25));
    };

    private onVisibility = (): void => {
        cancelAnimationFrame(this.raf);
        if (!document.hidden && this.running && this.ready) { this.last = performance.now(); this.loop(this.last); }
    };

    private loop = (now: number): void => {
        if (!this.running || document.hidden) return;
        this.raf = requestAnimationFrame(this.loop);
        // Phones: 30 fps is plenty for a backdrop.
        if (this.phone && now - this.last < 30) return;
        const dt = Math.min(0.1, (now - this.last) / 1000);
        this.last = now;
        this.draw(dt);
    };

    private draw(dt: number): void {
        const gl = this.gl;
        if (!gl || !this.ready) return;
        const still = this.reduced.matches;
        const motion = still ? 0 : 1;
        if (!still) this.time = (this.time + dt) % 1000;
        const t = this.time;

        // Size: CSS pixels times DPR, capped (and DPR 1 on phones).
        const dpr = this.phone ? 1 : Math.min(devicePixelRatio || 1, 1.5);
        const cw = this.canvas.clientWidth || innerWidth, ch = this.canvas.clientHeight || innerHeight;
        const k = Math.min(dpr, 1920 / cw);
        const w = Math.max(1, Math.round(cw * k)), hgt = Math.max(1, Math.round(ch * k));
        if (this.canvas.width !== w || this.canvas.height !== hgt) { this.canvas.width = w; this.canvas.height = hgt; }
        gl.viewport(0, 0, w, hgt);

        // Pointer, eased; with no pointer it drifts on its own.
        const ease = 1 - Math.exp(-dt * 2.5);
        this.ptr.x += (this.ptr.tx - this.ptr.x) * ease;
        this.ptr.y += (this.ptr.ty - this.ptr.y) * ease;
        const ax = (Math.sin(t * 0.11) * 0.6 + Math.sin(t * 0.047) * 0.4) * motion;
        const ay = Math.sin(t * 0.083 + 1.3) * 0.5 * motion;
        const cx = Math.max(-1, Math.min(1, this.ptr.x * 0.8 + ax * 0.45));
        const cy = Math.max(-1, Math.min(1, this.ptr.y * 0.8 + ay * 0.45));

        // Cover fit like CSS "center 40% / cover", zoomed for parallax margin, slowly pushing in.
        const aspect = w / hgt, img = IMG_W / IMG_H;
        let sx = 1, sy = 1;
        if (aspect > img) sy = img / aspect; else sx = aspect / img;
        const zoom = 1.06 + 0.025 * (0.5 - 0.5 * Math.cos(t * 0.06)) * motion;
        const px = 0.5, py = 0.4;
        const scaleX = sx / zoom, scaleY = sy / zoom;
        const offX = px - scaleX * px, offY = py - scaleY * py; // keep the anchor in place

        // Lightning: a double flicker every 8–20 s.
        if (!still) {
            this.nextFlash -= dt;
            if (this.nextFlash <= 0) this.lightning();
        }
        const f = this.flash;
        this.flash = Math.max(0, this.flash - dt * 3.5);
        const flash = f > 0 ? f * f * (0.4 + 0.6 * Math.abs(Math.sin(f * 14))) : 0;

        gl.uniform2f(this.u.uScale, scaleX, scaleY);
        gl.uniform2f(this.u.uOff, offX, offY);
        gl.uniform2f(this.u.uCam, cx * 0.011, cy * 0.007);
        gl.uniform1f(this.u.uTime, t);
        gl.uniform1f(this.u.uFlash, flash);
        gl.uniform1f(this.u.uMotion, motion);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
}

function load(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.decoding = 'async';
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
    });
}

function upload(gl: WebGLRenderingContext, unit: number, img: HTMLImageElement): void {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    // The map's channels are data: no premultiplying, no colour management.
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, unit === 1 ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
}

function link(gl: WebGLRenderingContext, vs: string, fs: string): WebGLProgram | null {
    const compile = (type: number, src: string) => {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { console.warn('Menu backdrop shader:', gl.getShaderInfoLog(s)); return null; }
        return s;
    };
    const v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return null;
    const p = gl.createProgram()!;
    gl.attachShader(p, v);
    gl.attachShader(p, f);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { console.warn('Menu backdrop link:', gl.getProgramInfoLog(p)); return null; }
    return p;
}

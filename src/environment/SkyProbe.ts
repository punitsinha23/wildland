import * as THREE from 'three';
import type { DayNight } from '@/environment/DayNight';

/**
 * Image-based light from the sky: the sky as the ground sees it (a zenith-to-horizon gradient, a
 * soft glow around the sun, dusty ground bounce underneath) becomes the scene's environment. Every
 * PBR material then gets light from the whole sky, brighter on the side facing the sun and warmer
 * from below, plus matching reflections on paint, glass and metal; that's what keeps the shady side
 * of things readable instead of black.
 *
 * The environment is a prefiltered cube map like the ones PMREMGenerator makes (one mip level per
 * roughness, the last one the diffuse light), but drawn straight from the formula: each level gets
 * the gradient blurred by a few taps and the sun glow widened (a spherical-Gaussian convolution).
 * PMREMGenerator's sampling took ~5–11 ms a rebuild on an integrated GPU; this is a fraction of a
 * millisecond, so it can follow the clock, the weather and tunnels a few times a second. It is always
 * drawn into the same render target, so no shader ever recompiles.
 */
export class SkyProbe {
    private renderer: THREE.WebGLRenderer;
    private probeScene = new THREE.Scene();
    private target: THREE.WebGLCubeRenderTarget;
    private camera: THREE.CubeCamera;
    private uniforms = {
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSun: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        /** Sharpness of the lobe this mip level is blurred with (0: none). */
        uLobe: { value: 0 },
    };
    private since = Infinity;
    private built = false;
    /** What the probe last drew, to skip redrawing while nothing changes (a paused clock, a menu). */
    private last = new Float32Array(15);

    constructor(renderer: THREE.WebGLRenderer) {
        this.renderer = renderer;
        this.target = new THREE.WebGLCubeRenderTarget(PROBE_SIZE, {
            minFilter: THREE.LinearMipmapLinearFilter,
            generateMipmaps: false,
            type: THREE.HalfFloatType,
            colorSpace: THREE.LinearSRGBColorSpace,
            depthBuffer: false,
        });
        // The same layout as PMREMGenerator's: mips down to 8 px, flagged so three uses it as it is.
        const tex = this.target.texture as THREE.Texture & { isPMREMTexture: boolean };
        for (let s = PROBE_SIZE; s >= 8; s >>= 1) (tex.mipmaps as unknown as { width: number; height: number }[]).push({ width: s, height: s });
        tex.isPMREMTexture = true;
        tex.name = 'SkyProbe';
        this.camera = new THREE.CubeCamera(0.1, 10, this.target);

        const dome = new THREE.Mesh(new THREE.BoxGeometry(5, 5, 5), new THREE.ShaderMaterial({
            uniforms: this.uniforms,
            vertexShader: /* glsl */ `
                varying vec3 vDir;
                void main() {
                    vDir = position;
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: /* glsl */ `
                precision highp float;
                uniform vec3 uZenith, uHorizon, uGround, uSun, uSunDir;
                uniform float uLobe;
                varying vec3 vDir;
                // The sky and ground, by height of the direction only.
                vec3 gradient(float y) {
                    vec3 sky = mix(uHorizon, uZenith, pow(clamp(y, 0.0, 1.0), 0.45));
                    // Below: sunlit dust and asphalt bouncing light back up, darker straight down.
                    vec3 ground = uGround * mix(1.0, 0.7, clamp(-y * 1.5, 0.0, 1.0));
                    return mix(ground, sky, smoothstep(-0.06, 0.04, y));
                }
                // A spherical Gaussian round the sun, sharpness n, convolved with this level's lobe.
                float glow(float mu, float n) {
                    float k = uLobe > 0.0 ? n * uLobe / (n + uLobe) : n;
                    float a = uLobe > 0.0 ? uLobe / (n + uLobe) : 1.0;
                    return a * exp(k * (mu - 1.0));
                }
                void main() {
                    vec3 d = normalize(vDir);
                    // The gradient seen through the lobe: 5 taps across heights.
                    vec3 col;
                    if (uLobe > 0.0) {
                        float w = clamp(inversesqrt(uLobe), 0.0, 1.0);
                        col = 0.4 * gradient(d.y)
                            + 0.24 * (gradient(d.y + w) + gradient(d.y - w))
                            + 0.06 * (gradient(d.y + 2.0 * w) + gradient(d.y - 2.0 * w));
                    } else col = gradient(d.y);
                    // The air around the sun glows (forward scattering): a wide warm lobe and a tighter one.
                    float mu = dot(d, uSunDir);
                    col += uSun * (0.55 * glow(mu, 6.0) + 0.25 * glow(mu, 32.0));
                    gl_FragColor = vec4(col, 1.0);
                }`,
            side: THREE.BackSide,
            depthWrite: false,
            depthTest: false,
        }));
        this.probeScene.add(dome);
    }

    /** The prefiltered environment texture (stable: set it on the scene once). */
    get texture(): THREE.Texture { return this.target.texture; }

    /**
     * Follow the current light (`dt`: real seconds since the last call; `gloom`: 0..1 inside a
     * tunnel, where hardly any sky light gets in). Returns true when the texture was redrawn.
     */
    update(dn: DayNight, sunDirection: THREE.Vector3, dt: number, gloom = 0): boolean {
        this.since += dt;
        const st = dn.state, u = this.uniforms;
        // At night the sky light is kept to what the hemisphere light gave before: nights stay dark.
        const dark = 1 - 0.85 * gloom;
        const sky = st.hemiIntensity * (0.4 + 0.6 * st.daylight) * dark;
        // Light reaching the ground: the sun (only above the horizon) and the sky itself.
        const sunLight = st.sunIntensity * (0.25 + Math.max(0, sunDirection.y)) * dark;
        u.uZenith.value.copy(st.hemiSky).multiplyScalar(sky * 0.75);
        u.uHorizon.value.copy(st.fogColor).lerp(st.hemiSky, 0.3).multiplyScalar(sky * 0.9);
        u.uSun.value.copy(st.sunColor).multiplyScalar(st.sunIntensity * 0.12);
        u.uSunDir.value.copy(sunDirection);
        // Ground bounce: dusty ground (albedo ≈ 0.25) lit by the sun and the sky.
        u.uGround.value.copy(st.hemiGround).multiplyScalar(0.12 * sunLight + sky * 0.35)
            .add(_c.copy(st.sunColor).multiplyScalar(0.03 * sunLight));

        const now = [u.uZenith.value, u.uHorizon.value, u.uGround.value, u.uSun.value].flatMap((c) => [c.r, c.g, c.b]);
        now.push(sunDirection.x, sunDirection.y, sunDirection.z);
        let change = this.built ? 0 : Infinity;
        for (let i = 0; i < now.length; i++) change = Math.max(change, Math.abs(now[i] - this.last[i]));
        // Slow drift (the clock, the weather): a few redraws a second. A jump (lightning, a tunnel
        // mouth, a time skip): right away.
        if (change < 0.002 || (this.since < 0.2 && change < 0.05)) return false;
        this.last.set(now);
        this.since = 0;
        this.built = true;

        const levels = this.target.texture.mipmaps.length, maxLod = levels - 1;
        for (let lod = 0; lod < levels; lod++) {
            // PMREMGenerator's roughness per level; GGX lobe ≈ a spherical Gaussian of sharpness
            // 2 / α² (α = roughness²); the last level is the diffuse (cosine) lobe, sharpness ≈ 2.
            const r = maxLod > 0 ? 1 - Math.sqrt(1 - lod / maxLod) : 0;
            u.uLobe.value = lod === 0 ? 0 : lod === maxLod ? 2.1 : Math.max(2.1, 2 / Math.max(1e-4, r ** 4));
            const size = PROBE_SIZE >> lod;
            this.camera.activeMipmapLevel = lod;
            // (The renderer doesn't scale the target's viewport down to the mip level.)
            this.target.viewport.set(0, 0, size, size);
            this.camera.update(this.renderer, this.probeScene);
        }
        this.target.viewport.set(0, 0, PROBE_SIZE, PROBE_SIZE);
        this.camera.activeMipmapLevel = 0;
        return true;
    }

    dispose(): void {
        this.target.dispose();
    }
}

const _c = new THREE.Color();
/** Cube face size of the probe (its finest mip level). */
const PROBE_SIZE = 64;

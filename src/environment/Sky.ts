import * as THREE from 'three';
import { Sky as ThreeSky } from 'three/addons/objects/Sky.js';
import type { DayNight } from '@/environment/DayNight';
import { SkyProbe } from '@/environment/SkyProbe';
import { isTouchDevice } from '@/input/InputManager';
import { Clouds } from '@/environment/Clouds';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { SunShadow } from '@/environment/SunShadow';

/**
 * Sky dome, sun/moon light (with two shadow boxes round the player, see SunShadow), sky light and fog.
 * Colours and directions come from DayNight every frame. The sky light is image-based (SkyProbe:
 * light from the whole sky and reflections on every PBR material); the hemisphere light only adds
 * a little for the few materials that don't take an environment map.
 */
export class Sky {
    readonly sun: SunLight;
    private shadow = new SunShadow();
    readonly hemi: THREE.HemisphereLight;
    readonly sky = new ThreeSky();
    /**
     * Dusk and night: a twilight that glows where the sun went down, deepening into a dark-blue gradient
     * with stars and the moon. It takes over before the sun is down: the sky shader turns
     * black as soon as the sun is about 2° under the horizon.
     */
    private night: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
    /** Rain cloud cover: a grey dome over the sky (and stars) that fades in with the rain. */
    private overcast: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;
    private lightDirection = new THREE.Vector3(0, 1, 0);
    private scene: THREE.Scene;
    private renderer: THREE.WebGLRenderer;
    private skyGain = { value: 0.4 };
    private moonColor = new THREE.Color(0.55, 0.65, 1);
    private probe: SkyProbe;
    private clouds: Clouds;
    private lastElapsed = 0;

    constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
        this.scene = scene;
        this.renderer = renderer;
        this.sun = new SunLight(0xfff1dd, 3);
        this.sun.shadow = this.shadow;
        this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x5a4a32, 0.8);
        this.probe = new SkyProbe(renderer);
        this.scene.environment = this.probe.texture; // before any shader compiles: none needs a rebuild

        this.sky.scale.setScalar(1000);
        const u = this.sky.material.uniforms;
        // Haze around the sun: less of it and more concentrated than the defaults, so looking
        // towards the sun gives a halo, not a sky that's white from edge to edge.
        u['mieCoefficient'].value = 0.002;
        u['mieDirectionalG'].value = 0.88;
        // The stock sky shader makes the sun disc up to ~60 000× white. That overflows the HDR
        // buffer (a black dot in the sun) and floods the whole screen with bloom. Cap it: still
        // far brighter than white, so the sun and its halo keep a soft glare.
        // Its sky is also several times white, which tone-maps to a blank white sheet: brought down
        // (uSky) and its blue deepened.
        u['uSky'] = this.skyGain;
        this.sky.material.fragmentShader = this.sky.material.fragmentShader
            .replace('void main() {', 'uniform float uSky;\nvoid main() {')
            .replace('vec3 texColor = ( Lin + L0 ) * 0.04 + sundiscColor', `vec3 air = ( Lin + L0 ) * 0.04 * uSky;
                air = max( vec3( 0.0 ), mix( vec3( dot( air, vec3( 0.2126, 0.7152, 0.0722 ) ) ), air, 1.25 ) );
                vec3 texColor = air + sundiscColor`)
            .replace('gl_FragColor = vec4( texColor, 1.0 );', 'gl_FragColor = vec4( min( texColor, vec3( 16.0 ) ), 1.0 );');
        u['cloudCoverage'].value = 0; // its flat clouds: see Clouds
        this.sky.material.needsUpdate = true;
        this.scene.add(this.sky);

        this.night = new THREE.Mesh(new THREE.SphereGeometry(400, 32, 16), new THREE.ShaderMaterial({
            uniforms: {
                uOpacity: { value: 0 }, uTime: { value: 0 }, uDusk: { value: 0 }, uStars: { value: 0 }, uMoon: { value: 0 },
                // (Never straight up: the shader builds the disc's sides from it and the vertical.)
                uMoonDir: { value: new THREE.Vector3(0, 0.33, 1).normalize() }, uSunDir: { value: new THREE.Vector3(1, 0, 0) },
            },
            vertexShader: /* glsl */ `
                varying vec3 vDir;
                void main() {
                    vDir = normalize(position);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    gl_Position.z = gl_Position.w; // at the far plane, like the sky shader
                }`,
            fragmentShader: /* glsl */ `
                precision highp float;
                uniform float uOpacity;
                uniform float uTime;
                uniform float uDusk, uStars, uMoon; // how much of the twilight, the stars and the moon there is
                uniform vec3 uMoonDir, uSunDir;
                varying vec3 vDir;
                float hash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
                float n(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
                float soft(vec2 p) {
                    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(n(i), n(i + vec2(1, 0)), f.x), mix(n(i + vec2(0, 1)), n(i + vec2(1, 1)), f.x), f.y);
                }
                void main() {
                    vec3 dir = normalize(vDir);
                    float up = clamp(vDir.y, 0.0, 1.0);
                    vec3 horizon = vec3(0.045, 0.065, 0.11);
                    vec3 zenith = vec3(0.006, 0.01, 0.03);
                    vec3 col = mix(horizon, zenith, pow(up, 0.6));
                    // Twilight: blue overhead, paler low down, and an orange band where the sun is.
                    float toSun = 0.5 + 0.5 * dot(dir.xz, uSunDir.xz); // (evens out overhead, where there's no "towards")
                    vec3 band = vec3(0.5, 0.2, 0.07) * pow(toSun, 3.0) * exp(-up * 7.0);
                    vec3 dusk = mix(vec3(0.07, 0.1, 0.17), vec3(0.012, 0.035, 0.095), pow(up, 0.5)) * (0.6 + 0.5 * toSun * toSun) + band;
                    col = mix(col, dusk, uDusk);
                    // Stars: a few random cells on a direction grid light up, twinkling slightly.
                    vec3 cell = floor(vDir * 260.0);
                    float h = hash(cell);
                    float star = uStars * step(0.9965, h) * smoothstep(0.0, 0.15, vDir.y);
                    star *= 0.6 + 0.4 * sin(uTime * (1.0 + h * 3.0) + h * 40.0);
                    // The moon: a disc about four times its real size, with darker seas and a soft edge.
                    vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir)), top = cross(uMoonDir, side);
                    vec2 m = vec2(dot(dir, side), dot(dir, top)) / 0.02;
                    float away = length(m), front = uMoon * step(0.0, dot(dir, uMoonDir));
                    float disc = front * (1.0 - smoothstep(0.94, 1.0, away));
                    float seas = 0.65 * soft(m * 2.2 + 7.0) + 0.35 * soft(m * 5.5 + 3.0);
                    float angle = away * 0.02;
                    float halo = front * (0.16 * exp(-angle * 28.0) + 0.05 * exp(-angle * 6.0));
                    col += vec3(0.85, 0.9, 1.0) * star * (h - 0.9965) * 280.0 * (1.0 - disc);
                    col += vec3(0.6, 0.72, 1.0) * halo;
                    col = mix(col, vec3(0.95, 0.97, 1.0) * mix(0.55, 1.5, smoothstep(0.2, 0.7, seas)), disc);
                    gl_FragColor = vec4(col, uOpacity);
                    #include <colorspace_fragment>
                }`,
            side: THREE.BackSide,
            transparent: true,
            depthWrite: false,
            fog: false,
        }));
        this.night.renderOrder = 1; // after the sky box
        this.night.frustumCulled = false;
        this.scene.add(this.night);

        this.overcast = new THREE.Mesh(new THREE.SphereGeometry(390, 32, 16), new THREE.ShaderMaterial({
            uniforms: { uOpacity: { value: 0 }, uColor: { value: new THREE.Color() }, uTime: { value: 0 } },
            vertexShader: /* glsl */ `
                varying vec3 vDir;
                void main() {
                    vDir = normalize(position);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                    gl_Position.z = gl_Position.w;
                }`,
            fragmentShader: /* glsl */ `
                uniform float uOpacity, uTime;
                uniform vec3 uColor;
                varying vec3 vDir;
                float n(vec2 p) { return fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453); }
                float soft(vec2 p) { // value noise, smooth enough for cloud mottling
                    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(n(i), n(i + vec2(1, 0)), f.x), mix(n(i + vec2(0, 1)), n(i + vec2(1, 1)), f.x), f.y);
                }
                void main() {
                    float up = clamp(vDir.y, 0.0, 1.0);
                    vec2 uv = vDir.xz / (0.25 + up) * 3.0 + uTime * 0.02;
                    float cloud = 0.5 * soft(uv) + 0.3 * soft(uv * 2.3) + 0.2 * soft(uv * 5.1 - uTime * 0.015);
                    // Heavy, dark and ragged overhead (smoke and storm), lighter toward the horizon
                    // where the fog takes over.
                    vec3 col = uColor * mix(0.95, 0.42, pow(up, 0.5)) * (0.6 + 0.65 * smoothstep(0.25, 0.85, cloud));
                    gl_FragColor = vec4(col, uOpacity * smoothstep(-0.05, 0.1, vDir.y + 0.05));
                    #include <colorspace_fragment>
                }`,
            side: THREE.BackSide,
            transparent: true,
            depthWrite: false,
            fog: false,
        }));
        this.overcast.renderOrder = 1.5; // over the sky and the stars
        this.overcast.frustumCulled = false;
        this.overcast.visible = false;
        this.scene.add(this.overcast);

        this.clouds = new Clouds(renderer, isTouchDevice());
        this.scene.add(this.clouds.dome);

        this.sky.renderOrder = 0.9; // after all that's solid: only what shows of it is painted
        this.sun.castShadow = true;
        this.shadow.autoUpdate = false; // see follow()
        this.setShadowMapSize(1024);
        this.scene.add(this.sun, this.hemi);

        // Fog colour ≈ sky horizon so the terrain edge melts into the sky.
        this.scene.fog = new THREE.FogExp2(0xc3d3e0, 0.0022);
    }

    /** Apply the current time of day to sky, lights and fog. */
    apply(dn: DayNight, elapsed: number): void {
        const st = dn.state;
        const u = this.sky.material.uniforms;
        u['sunPosition'].value.copy(dn.sunDirection);
        u['rayleigh'].value = st.rayleigh;
        u['turbidity'].value = st.turbidity;
        this.overcast.material.uniforms.uTime.value = elapsed;
        // The dome is all there before the sky shader goes black (sun height −0.04); its twilight then
        // sinks into the night, and the stars and the moon come out of it.
        const smooth = THREE.MathUtils.smoothstep, h = st.sunHeight, n = this.night.material.uniforms;
        const nightAmount = 1 - smooth(h, -0.025, 0.09);
        n.uOpacity.value = nightAmount;
        n.uTime.value = elapsed;
        n.uDusk.value = smooth(h, -0.26, 0);
        n.uStars.value = 1 - smooth(h, -0.2, -0.05);
        n.uMoon.value = 1 - smooth(h, -0.12, -0.02);
        n.uSunDir.value.copy(dn.sunDirection).setY(0).normalize();
        this.night.visible = nightAmount > 0.001;

        // One directional light: the sun by day, the moon (opposite the sun) at night.
        const night = st.sunIntensity < st.moonIntensity;
        // The moon is kept low (about 18° to 30° up), so it hangs over the streets in view and rakes across them.
        // Always up to date: the dome is drawn from before the moon gives any light.
        const moon = n.uMoonDir.value as THREE.Vector3;
        moon.copy(dn.sunDirection).negate().setY(0).normalize().setY(0.33 + 0.25 * Math.max(0, -dn.sunDirection.y)).normalize();
        if (night) {
            this.lightDirection.copy(moon); // the disc is where the light comes from
            this.sun.color.copy(this.moonColor);
            this.sun.intensity = st.moonIntensity;
        } else {
            this.lightDirection.copy(dn.sunDirection);
            this.lightDirection.y = Math.max(0.03, this.lightDirection.y);
            this.lightDirection.normalize();
            this.sun.color.copy(st.sunColor);
            this.sun.intensity = Math.max(st.sunIntensity, st.moonIntensity);
        }

        this.hemi.color.copy(st.hemiSky);
        this.hemi.groundColor.copy(st.hemiGround);
        this.hemi.intensity = st.hemiIntensity * 0.2;
        // Sky light: the probe sees the sun's real direction (below the horizon too: no glow then).
        this.probe.update(dn, dn.sunDirection, Math.max(0, elapsed - this.lastElapsed), this.gloom);
        this.lastElapsed = elapsed;
        (this.scene.fog as THREE.FogExp2).color.copy(st.fogColor);
        this.renderer.toneMappingExposure = st.exposure;
    }

    /** Shadow map resolution (0 turns sun shadows off). */
    setShadowMapSize(size: number): void {
        this.sun.castShadow = size > 0;
        if (size > 0) {
            this.shadow.setSize(size);
            this.sun.shadow.map?.dispose();
            this.sun.shadow.map = null; // re-created at the new size on the next render
            this.sun.shadow.needsUpdate = true;
        }
    }

    /**
     * Fog that is ~95% thick just before the edge of the loaded world, so chunks
     * appear out of the haze instead of popping in.
     */
    setViewDistance(metres: number) {
        this.baseFog = 1.75 / (metres * 0.92);
        this.setRain(this.rain, this.cloud);
    }

    /**
     * Rain (0..1) closes the fog in (about half the view distance in a downpour); cloud cover
     * (0..1, at least the rain) draws the cloud layer and thickens the haze a little.
     */
    setRain(rain: number, cloud = rain): void {
        this.rain = rain;
        this.cloud = cloud;
        const fog = this.scene.fog as THREE.FogExp2;
        fog.density = this.baseFog * (1 + 0.3 * cloud + 1.1 * rain);
        this.overcast.visible = cloud > 0.01;
        // Under storm clouds the light is diffuse: shadows go soft and faint.
        this.sun.shadow.intensity = 1 - 0.65 * cloud;
        const u = this.overcast.material.uniforms;
        u.uOpacity.value = Math.min(1, cloud * 1.4);
        u.uColor.value.copy(fog.color);
    }

    /** Inside a tunnel (0..1): dusty air. Call after setRain. */
    setGloom(gloom: number): void {
        this.gloom = gloom;
        const fog = this.scene.fog as THREE.FogExp2;
        fog.density = THREE.MathUtils.lerp(fog.density, 0.0065, gloom);
    }
    private gloom = 0;
    private baseFog = 0.0022;
    private rain = 0;
    private cloud = 0;

    /**
     * Keep the shadow boxes centred on what the player is looking at. The shadows are
     * redrawn every second frame, or every frame while something moves `fast`: its shadow would
     * visibly lag behind it otherwise. In between, the old map stays right where it was drawn.
     */
    follow(target: THREE.Vector3, fast: boolean) {
        const { sun, shadow } = this, jumped = shadow.centre.distanceToSquared(target) > 4; // a teleport, or the origin moved
        shadow.centre.copy(target);
        sun.position.copy(this.lightDirection); // a SunLight shines from its position towards the origin
        this.shadowsSkipped = !(fast || jumped || this.shadowsSkipped);
        if (!this.shadowsSkipped) shadow.needsUpdate = true;
    }
    private shadowsSkipped = false;

    /** Keep the sky box centred on the camera so the camera can never leave it. */
    centerOn(cameraPosition: THREE.Vector3) {
        this.sky.position.copy(cameraPosition);
        this.night.position.copy(cameraPosition);
        this.overcast.position.copy(cameraPosition);
        this.clouds.dome.position.copy(cameraPosition);
    }

    /** Draw a bit more of the clouds (after `apply`). (wx, wz): the camera in the WORLD, `dt`: real seconds. */
    drawClouds(dn: DayNight, dt: number, wx: number, wz: number, wind = 0): void {
        if (this.gloom > 0.5) return; // deep in a tunnel: there's no sky
        const st = dn.state, h = st.sunHeight, up = THREE.MathUtils.smoothstep(h, -0.11, 0.14), storm = this.cloud;
        // Up there the sun still shines a while after it has set for us, redder and redder.
        _sun.copy(st.sunColor).lerp(_c.setRGB(1, 0.3, 0.12), 1 - THREE.MathUtils.smoothstep(h, -0.1, 0.08)).multiplyScalar(1.75 * up * (1 - 0.72 * storm));
        const moon = 1 - THREE.MathUtils.smoothstep(h, -0.14, -0.08);
        _sun.add(_c.copy(this.moonColor).multiplyScalar(0.12 * moon * (1 - 0.7 * storm)));
        _air.copy(st.hemiSky).multiplyScalar((0.13 + 0.85 * st.daylight) * (1 - 0.45 * storm));
        const light = h > -0.11 ? dn.sunDirection : this.night.material.uniforms.uMoonDir.value as THREE.Vector3;
        this.clouds.update(dt, wx, wz, light, storm, _sun, _air, (this.scene.fog as THREE.FogExp2).color, wind);
    }
}

const _sun = new THREE.Color(), _air = new THREE.Color(), _c = new THREE.Color();

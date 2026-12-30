import * as THREE from 'three';
import { variant, type ClipName, type ZombieAsset } from '@/gameplay/zombies/ZombieAsset';

/** Parts of the texture less solid than this are holes. */
const CUTOUT = 0.4;

/** 32³ random values, smoothed by the GPU's own filtering and repeating: noise for one texture read. */
let grain: THREE.Data3DTexture | undefined;
function noise(): THREE.Data3DTexture {
    if (!grain) {
        const n = 32, data = new Uint8Array(n ** 3);
        let s = 1;
        for (let i = 0; i < data.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; data[i] = s >>> 24; }
        grain = new THREE.Data3DTexture(data, n, n, n);
        grain.format = THREE.RedFormat;
        grain.minFilter = grain.magFilter = THREE.LinearFilter;
        grain.wrapS = grain.wrapT = grain.wrapR = THREE.RepeatWrapping;
        grain.needsUpdate = true;
    }
    return grain;
}

/** Stands in for a detail texture until it has loaded: smooth, and as rough as plain skin. */
let flat: THREE.DataTexture | undefined;
function flatDetail(): THREE.DataTexture {
    if (!flat) { flat = new THREE.DataTexture(new Uint8Array([128, 128, 200, 255]), 1, 1); flat.needsUpdate = true; }
    return flat;
}

/**
 * Draws every zombie in ONE instanced draw call (plus one for the shadow map).
 *
 * Each instance has its own transform (instanceMatrix), tint (instanceColor) and animation
 * state `aFrames = (rowA, rowB, mix, gone)` (`gone`: which parts are off, see goneMask, and after the point how badly it's hurt): the vertex shader reads the bone matrices for two
 * baked frames from the animation texture and blends them. rowA/rowB are consecutive
 * frames of one clip (smooth playback) or frames of two clips (a cross-fade).
 */
export class ZombieRenderer {
    readonly mesh: THREE.InstancedMesh;
    private frames: THREE.InstancedBufferAttribute;
    private asset: ZombieAsset;
    /** How many zombies this renderer can draw. */
    readonly capacity: number;

    constructor(scene: THREE.Scene, asset: ZombieAsset, max: number) {
        this.asset = asset;
        this.capacity = max;
        const geometry = asset.geometry.clone();
        this.frames = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
        this.frames.setUsage(THREE.DynamicDrawUsage);
        if (!geometry.getAttribute('aCut')) geometry.setAttribute('aCut', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 4).fill(-1), 4)); // keeps its limbs
        geometry.setAttribute('aFrames', this.frames);

        const material = new THREE.MeshStandardMaterial({
            map: asset.map, roughness: 0.85, metalness: 0,
            alphaTest: CUTOUT, side: THREE.DoubleSide, // strands of hair and torn cloth are single sheets
        });
        material.color.setScalar(1.25); // lift them a little, so they read against the dirt
        skinWithTexture(material, asset, true);
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: asset.map, alphaTest: CUTOUT });
        skinWithTexture(depth, asset, false);

        this.mesh = new THREE.InstancedMesh(geometry, material, max);
        this.mesh.customDepthMaterial = depth;
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.castShadow = true;
        this.mesh.receiveShadow = false;
        this.mesh.frustumCulled = false; // spread over hundreds of metres; skinning moves them anyway
        this.mesh.count = 0;
        this.mesh.setColorAt(0, new THREE.Color()); // creates instanceColor
        scene.add(this.mesh);
    }

    /** Bumps, wetness and fresh blood (if this kind has a detail texture), or plain colour. */
    setDetail(on: boolean): void {
        const material = this.mesh.material as THREE.MeshStandardMaterial, load = this.asset.loadDetail;
        if (!load || on === !!material.normalMap) return;
        material.normalMap = on ? flatDetail() : null; // the shader is built now, not when the picture arrives
        material.normalScale.set(1.3, -1.3); // glTF UVs run down the image
        material.needsUpdate = true;
        if (on) load().then((t) => { if (material.normalMap) material.normalMap = t; })
            .catch((err) => console.warn('Zombie detail texture failed to load, continuing without it:', err));
    }

    /** Write one instance. `time` in seconds into `clip`, done the way that goes with its `gait`; optional cross-fade from another clip. */
    set(i: number, matrix: THREE.Matrix4, tint: THREE.Color, clip: ClipName, time: number, gait: number,
        fromClip?: ClipName, fromTime = 0, fade = 1, gone = 0, hurt = 0): void {
        gone += Math.min(0.95, Math.max(0, hurt * 0.95));
        this.mesh.setMatrixAt(i, matrix);
        this.mesh.setColorAt(i, tint);
        const a = this.frameOf(clip, time, gait);
        if (fromClip && fade < 1) {
            // Cross-fade: previous clip's current frame → new clip's current frame.
            const b = this.frameOf(fromClip, fromTime, gait);
            this.frames.setXYZW(i, b.row, a.row, fade, gone);
        } else {
            this.frames.setXYZW(i, a.row, a.next, a.t, gone);
        }
    }

    /** After all `set` calls of a frame. */
    commit(count: number): void {
        this.mesh.count = count;
        this.mesh.instanceMatrix.needsUpdate = true;
        if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
        this.frames.needsUpdate = true;
    }

    /** The middle of its skull at this moment (or of the cut neck), in the zombie's own space. */
    headAt(clip: ClipName, time: number, gait: number, out: THREE.Vector3, neck = false): THREE.Vector3 {
        const { head } = this.asset;
        return out.copy(neck ? head.neck : head.centre).applyMatrix4(this.boneAt(head.bone, clip, time, gait, _bone));
    }

    /** What a bone does at this moment: from the rest pose to where it is, in the zombie's own space. */
    boneAt(bone: number, clip: ClipName, time: number, gait: number, out: THREE.Matrix4): THREE.Matrix4 {
        const { animTexture } = this.asset, data = animTexture.image.data as unknown as Uint16Array;
        const o = (this.frameOf(clip, time, gait).row * animTexture.image.width + bone * 3) * 4;
        const m = (k: number) => THREE.DataUtils.fromHalfFloat(data[o + k]);
        return out.set(m(0), m(1), m(2), m(3), m(4), m(5), m(6), m(7), m(8), m(9), m(10), m(11), 0, 0, 0, 1);
    }

    /** Its arms and legs in the rest pose (see Limbs), if it can lose them; and its head's bone. */
    get limbs() { return this.asset.limbs; }
    get headBone(): number { return this.asset.head.bone; }

    duration(clip: ClipName, gait: number): number {
        return variant(this.asset, clip, gait).duration;
    }

    /** When a walking clip's feet come down (fractions of its loop), if the model says. */
    steps(clip: ClipName, gait: number): number[] | undefined {
        return variant(this.asset, clip, gait).steps;
    }

    /** Ground a walking clip covers, played at normal speed (m/s). */
    pace(clip: ClipName, gait: number): number | undefined {
        return variant(this.asset, clip, gait).pace;
    }

    /** Texture rows around `time` in a clip, and how far between them we are. */
    private frameOf(name: ClipName, time: number, gait: number): { row: number; next: number; t: number } {
        const c = variant(this.asset, name, gait);
        let f = time * c.fps;
        if (c.loop) f = ((f % c.frames) + c.frames) % c.frames;
        else f = Math.min(Math.max(f, 0), c.frames - 1);
        const i = Math.floor(f);
        const next = c.loop ? (i + 1) % c.frames : Math.min(i + 1, c.frames - 1);
        return { row: c.start + i, next: c.start + next, t: f - i };
    }
}

const _bone = new THREE.Matrix4();

/**
 * Patch a built-in material so it skins vertices from the baked animation texture.
 * Our attributes: aBone (4 bone slots), aWeight (4 weights), aFrames (rowA, rowB, mix, gone), aHead
 * (see Neck.ts) and aCut (see Limbs.ts): a part that's gone has its skin dropped, the torn stump
 * shows, and blood runs down from it.
 */
function skinWithTexture(material: THREE.Material, asset: ZombieAsset, normals: boolean): void {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uAnim = { value: asset.animTexture };
        shader.uniforms.uNeck = { value: asset.head.neck };
        shader.uniforms.uStumps = { value: Array.from({ length: 4 }, (_, i) => asset.limbs?.[i]?.cut ?? new THREE.Vector3()) };
        shader.uniforms.uMouth = { value: new THREE.Vector4(asset.mouth.x, asset.mouth.y, asset.mouth.z, asset.gore) };
        shader.uniforms.uNoise = { value: noise() };
        shader.vertexShader = shader.vertexShader
            .replace('#include <skinning_pars_vertex>', /* glsl */ `
                #include <skinning_pars_vertex>
                uniform highp sampler2D uAnim;
                attribute vec4 aBone;
                attribute vec4 aWeight;
                attribute vec4 aFrames;
                attribute float aHead;
                attribute vec4 aCut;
                varying vec4 vCut;
                flat varying int vGone;
                flat varying float vHurt;
                varying vec3 vRest;
                varying vec2 vHead;
                flat varying float vSeed;
                mat4 zBone(float row, float bone) {
                    int x = int(bone) * 3, y = int(row);
                    vec4 r0 = texelFetch(uAnim, ivec2(x, y), 0);
                    vec4 r1 = texelFetch(uAnim, ivec2(x + 1, y), 0);
                    vec4 r2 = texelFetch(uAnim, ivec2(x + 2, y), 0);
                    // The texture stores matrix rows; mat4() takes columns.
                    return mat4(r0.x, r1.x, r2.x, 0.0,  r0.y, r1.y, r2.y, 0.0,
                                r0.z, r1.z, r2.z, 0.0,  r0.w, r1.w, r2.w, 1.0);
                }
                mat4 zBlend(float bone) {
                    return zBone(aFrames.x, bone) * (1.0 - aFrames.z) + zBone(aFrames.y, bone) * aFrames.z;
                }
                mat4 zombieSkin() {
                    return zBlend(aBone.x) * aWeight.x + zBlend(aBone.y) * aWeight.y
                         + zBlend(aBone.z) * aWeight.z + zBlend(aBone.w) * aWeight.w;
                }`)
            .replace('#include <skinbase_vertex>', /* glsl */ `
                #include <skinbase_vertex>
                mat4 zSkin = zombieSkin();
                ${normals ? 'objectNormal = normalize(mat3(zSkin) * objectNormal);' : ''}`)
            .replace('#include <begin_vertex>', /* glsl */ `
                #include <begin_vertex>
                vRest = position;
                vSeed = 0.0;
                #ifdef USE_INSTANCING_COLOR
                    vSeed = fract(dot(instanceColor.rgb, vec3(37.0, 71.0, 113.0))); // its tint never changes, so neither do its stains
                #endif
                vGone = int(aFrames.w);
                vHurt = fract(aFrames.w);
                vHead = vec2(aHead, float(vGone & 1));
                vCut = aCut;
                transformed = (zSkin * vec4(transformed, 1.0)).xyz;
                if (aHead < 0.0 && ((vGone >> int(-aHead - 0.5)) & 1) == 0) transformed = vec3(0.0); // a torn neck (-1) or stump (-2 ... -5): nothing to see yet`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', /* glsl */ `
                #include <common>
                uniform vec3 uNeck;
                uniform vec3 uStumps[4];
                flat varying float vHurt;
                varying vec4 vCut;
                flat varying int vGone;
                #ifdef USE_NORMALMAP
                    uniform mediump sampler3D uNoise;
                    uniform vec4 uMouth;
                #endif
                varying vec3 vRest;
                varying vec2 vHead;
                flat varying float vSeed;
                float zHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
                float zNoise(vec3 p) {
                    vec3 i = floor(p), f = fract(p);
                    f = f * f * (3.0 - 2.0 * f);
                    return mix(mix(mix(zHash(i), zHash(i + vec3(1, 0, 0)), f.x), mix(zHash(i + vec3(0, 1, 0)), zHash(i + vec3(1, 1, 0)), f.x), f.y),
                               mix(mix(zHash(i + vec3(0, 0, 1)), zHash(i + vec3(1, 0, 1)), f.x), mix(zHash(i + vec3(0, 1, 1)), zHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
                }`)
            .replace('#include <map_fragment>', /* glsl */ `
                #include <map_fragment>
                float zBlood = 0.0;
                if (vHurt > 0.1 && vHead.x > -0.5) {
                    // Every wound leaves it bloodier: soaked patches, with runs down from them.
                    vec3 p = vRest + vSeed * 31.0;
                    float n = zNoise(p * 7.0) * 0.55 + zNoise(p * 19.0) * 0.2 + zNoise(vec3(p.x * 42.0, p.y * 3.5, p.z * 42.0)) * 0.25;
                    zBlood = smoothstep(0.0, 0.09, n - 0.72 + vHurt * 0.3) * 0.9;
                    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.006, 0.005) * (0.6 + 0.8 * zNoise(p * 60.0)), zBlood);
                }
                #ifdef USE_NORMALMAP
                    vec3 zDetail = texture2D(normalMap, vNormalMapUv).xyz; // read once, for the bumps and the roughness
                    float zWet = 0.0;
                    float zGrey = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
                    // (Not on the eyes: the smoothest thing there is in the detail texture.)
                    if (zDetail.b > 0.18 && dot(vViewPosition, vViewPosition) < 1600.0) { // too small to see beyond 40 m
                        vec3 q = vRest + vSeed * 19.0;
                        float fine = texture(uNoise, q.yzx * 1.5 + q.zxy * 1.1).r; // (askew, so its grid doesn't show)
                        float n = texture(uNoise, q * 0.3).r * 0.6 + texture(uNoise, q.zxy * 0.8 - q * 0.35).r * 0.25 + fine * 0.15;
                        // It has been eating: round the mouth, and down the front in runs.
                        vec3 m = vRest - uMouth.xyz;
                        float mouth = 1.0 - smoothstep(0.02, 0.09, length(m));
                        float runs = texture(uNoise, vec3(q.x * 1.4, q.y * 0.1, q.z * 1.4)).r;
                        float bib = smoothstep(-0.5, 0.0, m.y) * step(m.y, 0.0) * smoothstep(0.16, 0.03, abs(m.x)) * smoothstep(-0.16, -0.04, m.z);
                        zWet = smoothstep(0.59, 0.72, n + (mouth * 0.2 + bib * runs * 0.3) * uMouth.w - (1.0 - uMouth.w) * 0.05);
                        // Thin at the edges and dark where it's thick, with the skin or cloth still showing through.
                        vec3 blood = mix(vec3(0.13, 0.007, 0.005), vec3(0.03, 0.002, 0.002), fine) * (0.45 + 3.0 * zGrey);
                        diffuseColor.rgb = mix(diffuseColor.rgb, blood, zWet * 0.85);
                    }
                #endif
                if (vGone > 1) {
                    if (vHead.x < -1.5) {
                        // Raw flesh, with the pale end of the bone in the middle.
                        float n = zNoise(vRest * 160.0), bone = 1.0 - smoothstep(0.012, 0.018, length(vRest - uStumps[clamp(int(-vHead.x - 1.5), 0, 3)]) - 0.028);
                        diffuseColor = vec4(mix(mix(vec3(0.10, 0.004, 0.004), vec3(0.30, 0.02, 0.018), n), vec3(0.45, 0.30, 0.22), bone * (0.4 + 0.6 * n)), 1.0);
                        zBlood = 1.0;
                    } else for (int i = 0; i < 4; i++) {
                        if (((vGone >> (i + 1)) & 1) == 0) continue;
                        if (vCut[i] > 0.012 * (zNoise(vRest * 90.0) - 0.5)) discard; // a ragged edge
                        float near = smoothstep(0.05 + 0.13 * zNoise(vRest * 40.0), 0.01, -vCut[i]) * step(length(vRest - uStumps[i]), 0.24);
                        zBlood = max(zBlood, near);
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.13, 0.006, 0.005), near * 0.93);
                    }
                }
                if (vHead.y > 0.5 && vHead.x > -1.5) {
                    if (vHead.x > 0.5 + 0.35 * (zNoise(vRest * 90.0) - 0.5)) discard; // a ragged edge
                    if (vHead.x < 0.0) {
                        // Raw flesh, with the spine's pale stump in the middle.
                        float bone = 1.0 - smoothstep(0.011, 0.016, length(vRest.xz - uNeck.xz));
                        float n = zNoise(vRest * 160.0);
                        diffuseColor = vec4(mix(mix(vec3(0.10, 0.004, 0.004), vec3(0.30, 0.02, 0.018), n), vec3(0.45, 0.30, 0.22), bone * (0.4 + 0.6 * n)), 1.0);
                        zBlood = 1.0;
                    } else {
                        // Runs down the neck and chest in streaks, thinner further down.
                        float below = uNeck.y - vRest.y;
                        float reach = 0.07 + 0.3 * pow(zNoise(vec3(vRest.x * 55.0, vRest.y * 2.5, vRest.z * 55.0)), 2.0);
                        float down = smoothstep(reach, reach * 0.65, below) * step(length(vRest.xz - uNeck.xz), 0.2);
                        zBlood = max(zBlood, down);
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.006, 0.005), down * 0.93);
                    }
                }`)
            .replace('#include <roughnessmap_fragment>', /* glsl */ `
                #include <roughnessmap_fragment>
                #ifdef USE_NORMALMAP
                    roughnessFactor = mix(0.35 + 0.65 * zDetail.b, 0.3, zWet);
                #endif
                roughnessFactor = mix(roughnessFactor, 0.5, zBlood);`)
            .replace('#include <normal_fragment_maps>', /* glsl */ `
                #ifdef USE_NORMALMAP
                    vec2 zBump = zDetail.xy * 2.0 - 1.0;
                    float zUp = sqrt(max(0.0, 1.0 - dot(zBump, zBump)));
                    normal = normalize(tbn * vec3(zBump * normalScale * (1.0 - 0.6 * zWet), zUp)); // blood fills the pores
                #endif`);
    };
    // Distinct program cache key from the unpatched built-in material.
    material.customProgramCacheKey = () => (normals ? 'zombie-skin' : 'zombie-skin-depth');
}

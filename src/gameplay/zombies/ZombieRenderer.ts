import * as THREE from 'three';
import { variant, type ClipName, type ZombieAsset } from '@/gameplay/zombies/ZombieAsset';

/** Parts of the texture less solid than this are holes. */
const CUTOUT = 0.4;

/**
 * Draws every zombie in ONE instanced draw call (plus one for the shadow map).
 *
 * Each instance has its own transform (instanceMatrix), tint (instanceColor) and animation
 * state `aFrames = (rowA, rowB, mix, headless)`: the vertex shader reads the bone matrices for two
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

    /** Write one instance. `time` in seconds into `clip`, done the way that goes with its `gait`; optional cross-fade from another clip. */
    set(i: number, matrix: THREE.Matrix4, tint: THREE.Color, clip: ClipName, time: number, gait: number,
        fromClip?: ClipName, fromTime = 0, fade = 1, headless = false): void {
        this.mesh.setMatrixAt(i, matrix);
        this.mesh.setColorAt(i, tint);
        const a = this.frameOf(clip, time, gait);
        if (fromClip && fade < 1) {
            // Cross-fade: previous clip's current frame → new clip's current frame.
            const b = this.frameOf(fromClip, fromTime, gait);
            this.frames.setXYZW(i, b.row, a.row, fade, headless ? 1 : 0);
        } else {
            this.frames.setXYZW(i, a.row, a.next, a.t, headless ? 1 : 0);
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
        const { head, animTexture } = this.asset;
        const data = animTexture.image.data as unknown as Uint16Array;
        const o = (this.frameOf(clip, time, gait).row * animTexture.image.width + head.bone * 3) * 4;
        const m = (k: number) => THREE.DataUtils.fromHalfFloat(data[o + k]);
        const { x, y, z } = neck ? head.neck : head.centre;
        return out.set(m(0) * x + m(1) * y + m(2) * z + m(3), m(4) * x + m(5) * y + m(6) * z + m(7), m(8) * x + m(9) * y + m(10) * z + m(11));
    }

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

/**
 * Patch a built-in material so it skins vertices from the baked animation texture.
 * Our attributes: aBone (4 bone slots), aWeight (4 weights), aFrames (rowA, rowB, mix, headless)
 * and aHead (see Neck.ts): with its head shot off, the head's skin is dropped, the torn neck
 * shows, and blood runs down from it.
 */
function skinWithTexture(material: THREE.Material, asset: ZombieAsset, normals: boolean): void {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uAnim = { value: asset.animTexture };
        shader.uniforms.uNeck = { value: asset.head.neck };
        shader.vertexShader = shader.vertexShader
            .replace('#include <skinning_pars_vertex>', /* glsl */ `
                #include <skinning_pars_vertex>
                uniform highp sampler2D uAnim;
                attribute vec4 aBone;
                attribute vec4 aWeight;
                attribute vec4 aFrames;
                attribute float aHead;
                varying vec3 vRest;
                varying vec2 vHead;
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
                vHead = vec2(aHead, aFrames.w);
                transformed = (zSkin * vec4(transformed, 1.0)).xyz;
                if (aHead < 0.0 && aFrames.w < 0.5) transformed = vec3(0.0); // the torn neck: nothing to see yet`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', /* glsl */ `
                #include <common>
                uniform vec3 uNeck;
                varying vec3 vRest;
                varying vec2 vHead;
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
                if (vHead.y > 0.5) {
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
                        zBlood = smoothstep(reach, reach * 0.65, below) * step(length(vRest.xz - uNeck.xz), 0.2);
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.006, 0.005), zBlood * 0.93);
                    }
                }`)
            .replace('#include <roughnessmap_fragment>', /* glsl */ `
                #include <roughnessmap_fragment>
                roughnessFactor = mix(roughnessFactor, 0.5, zBlood);`);
    };
    // Distinct program cache key from the unpatched built-in material.
    material.customProgramCacheKey = () => (normals ? 'zombie-skin' : 'zombie-skin-depth');
}

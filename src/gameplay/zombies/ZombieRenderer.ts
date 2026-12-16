import * as THREE from 'three';
import { variant, type ClipName, type ZombieAsset } from '@/gameplay/zombies/ZombieAsset';

/** Parts of the texture less solid than this are holes. */
const CUTOUT = 0.4;

/**
 * Draws every zombie in ONE instanced draw call (plus one for the shadow map).
 *
 * Each instance has its own transform (instanceMatrix), tint (instanceColor) and animation
 * state `aFrames = (rowA, rowB, mix)`: the vertex shader reads the bone matrices for two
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
        this.frames = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
        this.frames.setUsage(THREE.DynamicDrawUsage);
        geometry.setAttribute('aFrames', this.frames);

        const material = new THREE.MeshStandardMaterial({
            map: asset.map, roughness: 0.85, metalness: 0,
            alphaTest: CUTOUT, side: THREE.DoubleSide, // strands of hair and torn cloth are single sheets
        });
        material.color.setScalar(1.25); // lift them a little, so they read against the dirt
        skinWithTexture(material, asset.animTexture, true);
        const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: asset.map, alphaTest: CUTOUT });
        skinWithTexture(depth, asset.animTexture, false);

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
        fromClip?: ClipName, fromTime = 0, fade = 1): void {
        this.mesh.setMatrixAt(i, matrix);
        this.mesh.setColorAt(i, tint);
        const a = this.frameOf(clip, time, gait);
        if (fromClip && fade < 1) {
            // Cross-fade: previous clip's current frame → new clip's current frame.
            const b = this.frameOf(fromClip, fromTime, gait);
            this.frames.setXYZ(i, b.row, a.row, fade);
        } else {
            this.frames.setXYZ(i, a.row, a.next, a.t);
        }
    }

    /** After all `set` calls of a frame. */
    commit(count: number): void {
        this.mesh.count = count;
        this.mesh.instanceMatrix.needsUpdate = true;
        if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
        this.frames.needsUpdate = true;
    }

    duration(clip: ClipName, gait: number): number {
        return variant(this.asset, clip, gait).duration;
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
 * Our attributes: aBone (4 bone slots), aWeight (4 weights), aFrames (rowA, rowB, mix).
 */
function skinWithTexture(material: THREE.Material, animTexture: THREE.DataTexture, normals: boolean): void {
    material.onBeforeCompile = (shader) => {
        shader.uniforms.uAnim = { value: animTexture };
        shader.vertexShader = shader.vertexShader
            .replace('#include <skinning_pars_vertex>', /* glsl */ `
                #include <skinning_pars_vertex>
                uniform highp sampler2D uAnim;
                attribute vec4 aBone;
                attribute vec4 aWeight;
                attribute vec3 aFrames;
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
                transformed = (zSkin * vec4(transformed, 1.0)).xyz;`);
    };
    // Distinct program cache key from the unpatched built-in material.
    material.customProgramCacheKey = () => (normals ? 'zombie-skin' : 'zombie-skin-depth');
}

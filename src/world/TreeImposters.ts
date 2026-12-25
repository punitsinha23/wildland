import * as THREE from 'three';
import type { VegetationAsset } from '@/world/VegetationAssets';

/** One kind of tree to take a picture of; `dead`: drawn with the brown, thinned-out leaves. */
export interface ImposterTree { asset: VegetationAsset; dead: boolean }

/** Pictures per row and column, and each one's size in pixels (a power of two, so they stay apart in the smaller mip levels). */
const GRID = 4;
const TILE = 256;
/** What a picture shows of a tree (models are 1 tall): a square this big, starting a little below the ground. */
export const IMPOSTER_SIZE = 1.2;
export const IMPOSTER_BASE = -0.04;

/** The leaf shading shared by the real trees and their pictures (GLSL). */
export const LEAF_CUT = { live: 0.45, dying: 0.93 };
export const DYING_COLOR = new THREE.Color(0.75, 0.5, 0.28);
/** Tired leaves: the fresh green drained a little towards olive. */
export const TIRED_LEAVES = 'diffuseColor.rgb = mix(diffuseColor.rgb, vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(1.15, 1.0, 0.62), 0.22);';
/** Darker low down, lighter at the crown. */
export const CROWN_LIGHT = (height: string) => `diffuseColor.rgb *= mix(0.72, 1.12, smoothstep(0.05, 0.95, ${height}));`;

/**
 * Far trees as flat pictures (2 triangles instead of 700–2100) that turn to face you. The pictures
 * are taken of the real models when the game starts: their colours in one texture and the way their
 * surfaces face in another, so the sun, the night and the fog light them like the real ones.
 *
 * All of them are one InstancedMesh, so a whole forest is a single draw call. An instance's matrix
 * holds its place and size, and in its z scale which picture it shows (see `write`).
 */
export class TreeImposters {
    readonly mesh: THREE.InstancedMesh;
    private colors = target(THREE.SRGBColorSpace);
    private normals = target(THREE.NoColorSpace);
    private trees: ImposterTree[];
    private renderer: THREE.WebGLRenderer;

    constructor(renderer: THREE.WebGLRenderer, trees: ImposterTree[], shared: { uTime: { value: number }; uFill: { value: number } }) {
        if (trees.length > GRID * GRID) throw new Error(`TreeImposters: room for ${GRID * GRID} trees, not ${trees.length}`);
        this.renderer = renderer;
        this.trees = trees;
        this.mesh = this.build(256, this.material(shared));
        this.bake();
        // The pictures live only on the graphics card: take them again if it was reset.
        renderer.domElement.addEventListener('webglcontextrestored', () => this.bake());
    }

    /** An instance matrix: tree `picture` at (x, y, z), `size` tall, `mirrored` so neighbours differ. */
    static write(out: Float32Array, at: number, x: number, y: number, z: number, size: number, picture: number, mirrored: boolean): void {
        out.fill(0, at, at + 16);
        out[at] = out[at + 5] = size;
        out[at + 10] = picture * 2 + (mirrored ? 2 : 1);
        out[at + 12] = x; out[at + 13] = y; out[at + 14] = z;
        out[at + 15] = 1;
    }

    private build(capacity: number, material: THREE.Material): THREE.InstancedMesh {
        const quad = new THREE.PlaneGeometry(IMPOSTER_SIZE, IMPOSTER_SIZE).translate(0, IMPOSTER_SIZE / 2 + IMPOSTER_BASE, 0);
        const mesh = new THREE.InstancedMesh(quad, material, capacity);
        mesh.name = 'far trees';
        mesh.setColorAt(0, new THREE.Color(1, 1, 1)); // allocates instanceColor
        mesh.frustumCulled = false; // Vegetation only lists the ones in view
        mesh.count = 0;
        return mesh;
    }

    private material(shared: { uTime: { value: number }; uFill: { value: number } }): THREE.MeshStandardMaterial {
        const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, alphaTest: LEAF_CUT.live });
        mat.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, shared, { uColors: { value: this.colors.texture }, uNormals: { value: this.normals.texture } });
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    uniform float uTime;
                    varying vec2 vPicture;
                    varying float vH, vFlip;
                    varying vec3 vToEye;`)
                .replace('#include <begin_vertex>', `
                    // Stand upright and turn to the camera. The z scale only carries the picture's number.
                    float code = instanceMatrix[2].z - 1.0, size = instanceMatrix[0].x;
                    float tile = floor(code * 0.5 + 0.01);
                    vFlip = code - tile * 2.0 > 0.5 ? -1.0 : 1.0;
                    vec2 toEye = cameraPosition.xz - (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xz;
                    toEye /= max(length(toEye), 0.001);
                    vToEye = vec3(toEye.x, 0.0, toEye.y);
                    vH = position.y;
                    // The same sway as the real trees.
                    float phase = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.23, sway = vH * vH * 0.018;
                    vec3 transformed = vec3(toEye.y * position.x + sin(uTime * 1.3 + phase) * sway, position.y,
                        (-toEye.x * position.x + cos(uTime * 1.1 + phase * 1.3) * sway * 0.7) * size / instanceMatrix[2].z);
                    vPicture = (vec2(mod(tile, ${GRID}.0), floor(tile / ${GRID}.0)) + vec2((uv.x - 0.5) * vFlip + 0.5, uv.y)) / ${GRID}.0;`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
                    uniform float uFill;
                    uniform sampler2D uColors, uNormals;
                    varying vec2 vPicture;
                    varying float vH, vFlip;
                    varying vec3 vToEye;`)
                .replace('#include <map_fragment>', `
                    vec4 picture = texture2D(uColors, vPicture);
                    // Smaller mip levels mix in the empty space round the leaves: take it out of the colour
                    // again, and don't let the tree thin away.
                    diffuseColor.rgb *= picture.rgb / max(picture.a, 0.01);
                    vec2 texel = vPicture * ${GRID * TILE}.0, ddx = dFdx(texel), ddy = dFdy(texel);
                    diffuseColor.a = picture.a * (1.0 + max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy)))) * 0.15);`)
                .replace('#include <color_fragment>', `#include <color_fragment>
                    ${CROWN_LIGHT('vH')}`)
                .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
                    vec4 facing = texture2D(uNormals, vPicture);
                    vec3 turned = facing.rgb / max(facing.a, 0.01) * 2.0 - 1.0;
                    turned.x *= vFlip;
                    normal = normalize((viewMatrix * vec4(vec3(vToEye.z, 0.0, -vToEye.x) * turned.x + vec3(0.0, turned.y, 0.0) + vToEye * turned.z, 0.0)).xyz);`)
                .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                    totalEmissiveRadiance += diffuseColor.rgb * uFill;`);
        };
        mat.customProgramCacheKey = () => 'tree-imposter';
        return mat;
    }

    /** Photograph every tree from the front: colours into one target, surface directions into the other. */
    private bake(): void {
        const { renderer } = this, scene = new THREE.Scene(), half = IMPOSTER_SIZE / 2;
        const camera = new THREE.OrthographicCamera(-half, half, IMPOSTER_BASE + IMPOSTER_SIZE, IMPOSTER_BASE, 0, 4);
        camera.position.z = 2;
        const before = renderer.getRenderTarget(), clear = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha();
        renderer.setClearColor(0x000000, 0);
        this.trees.forEach(({ asset, dead }, i) => {
            const meshes = asset.parts.map((p) => new THREE.Mesh(p.geometry, bakeMaterial(p.texture, p.alpha, dead)));
            scene.add(...meshes);
            for (const t of [this.colors, this.normals]) {
                for (const m of meshes) m.material.uniforms.uFacing.value = t === this.normals;
                for (const box of [t.viewport, t.scissor]) box.set((i % GRID) * TILE, Math.floor(i / GRID) * TILE, TILE, TILE);
                t.texture.generateMipmaps = i === this.trees.length - 1; // once they're all there
                renderer.setRenderTarget(t);
                renderer.render(scene, camera);
            }
            scene.remove(...meshes);
            for (const m of meshes) m.material.dispose();
        });
        renderer.setRenderTarget(before);
        renderer.setClearColor(clear, alpha);
    }

    /** Room for at least `count` trees. */
    reserve(count: number): void {
        if (this.mesh.instanceMatrix.count >= count) return;
        const capacity = Math.ceil(count * 1.5), { mesh } = this;
        mesh.dispose(); // frees the old buffers on the graphics card
        mesh.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    }
}

function target(colorSpace: THREE.ColorSpace): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(GRID * TILE, GRID * TILE, {
        colorSpace, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
    });
    t.scissorTest = true;
    return t;
}

function bakeMaterial(texture: THREE.Texture | null, leaves: boolean, dead: boolean): THREE.ShaderMaterial {
    const dying = leaves && dead;
    return new THREE.ShaderMaterial({
        side: leaves ? THREE.DoubleSide : THREE.FrontSide,
        vertexColors: !texture,
        uniforms: { uMap: { value: texture }, uTint: { value: dying ? DYING_COLOR : new THREE.Color(1, 1, 1) }, uFacing: { value: false } },
        vertexShader: /* glsl */ `
            varying vec2 vAt; varying vec3 vTint, vNormal;
            void main() {
                vAt = uv; vNormal = normal;
                #ifdef USE_COLOR
                    vTint = color;
                #else
                    vTint = vec3(1.0);
                #endif
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: /* glsl */ `
            uniform sampler2D uMap; uniform vec3 uTint; uniform bool uFacing;
            varying vec2 vAt; varying vec3 vTint, vNormal;
            void main() {
                vec4 diffuseColor = vec4(vTint * uTint, 1.0);
                ${texture ? 'diffuseColor *= texture2D(uMap, vAt);' : ''}
                ${leaves ? `vec2 texel = vAt * vec2(textureSize(uMap, 0)), ddx = dFdx(texel), ddy = dFdy(texel);
                diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(ddx, ddx), dot(ddy, ddy)))) * 0.3;
                if (diffuseColor.a < ${dying ? LEAF_CUT.dying : LEAF_CUT.live}) discard;
                ${TIRED_LEAVES}` : ''}
                vec3 n = normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0);
                gl_FragColor = vec4(uFacing ? n * 0.5 + 0.5 : diffuseColor.rgb, 1.0);
            }`,
    });
}

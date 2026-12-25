import * as THREE from 'three';

export type VegetationKind = 'tree' | 'conifer' | 'bare' | 'rock' | 'stump' | 'log' | 'tuft';

export interface VegetationAsset {
    name: string;
    kind: VegetationKind;
    tris: number;
    /** Size in normalised units (trees: height 1, props: largest side 1). */
    size: [number, number, number];
    trunkRadius: number;
    /** Drawn together with the same instance matrices. Base at the origin. */
    parts: VegetationPart[];
}

/**
 * One draw of an asset. Untextured parts are flat-shaded and vertex-coloured (the old pack);
 * textured parts carry UVs, and `alpha` parts are cut-out leaf cards (alpha-tested, two-sided).
 */
export interface VegetationPart {
    geometry: THREE.BufferGeometry;
    texture: THREE.Texture | null;
    alpha: boolean;
}

interface FilePart { texture: string; alpha: boolean; positions: string; uvs: string; normals?: string }
interface AssetFile {
    positionScale: number;
    uvScale?: number;
    assets: {
        name: string; kind: VegetationKind; tris: number; size: [number, number, number]; trunkRadius: number;
        positions?: string; colors?: string; parts?: FilePart[];
    }[];
}

/**
 * Loads public/models/vegetation.json — rocks and props extracted from the Sketchfab low-poly
 * pack by scripts/extract-vegetation.mjs, and the textured trees from scripts/build-real-trees.mjs
 * (their textures, in public/models/trees/, are loaded here too).
 */
export async function loadVegetationAssets(url = import.meta.env.BASE_URL + 'models/vegetation.json'): Promise<VegetationAsset[]> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const file = (await res.json()) as AssetFile;
    const base = url.slice(0, url.lastIndexOf('/') + 1);
    const textures = new Map<string, Promise<THREE.Texture>>();
    const texture = (path: string) => {
        let t = textures.get(path);
        if (!t) {
            t = new THREE.TextureLoader().loadAsync(base + path).then((tex) => {
                tex.flipY = false;                      // glTF uv convention
                tex.colorSpace = THREE.SRGBColorSpace;
                tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
                tex.anisotropy = 4;
                return tex;
            });
            textures.set(path, t);
        }
        return t;
    };
    return Promise.all(file.assets.map(async (a) => {
        const parts: VegetationPart[] = a.parts
            ? await Promise.all(a.parts.map(async (p) => ({
                geometry: texturedGeometry(p, file.positionScale, file.uvScale ?? 1 / 2048),
                texture: await texture(p.texture),
                alpha: p.alpha,
            })))
            : [{ geometry: colouredGeometry(a.positions!, a.colors!, file.positionScale), texture: null, alpha: false }];
        return { name: a.name, kind: a.kind, tris: a.tris, size: a.size, trunkRadius: a.trunkRadius, parts };
    }));
}

function colouredGeometry(positions64: string, colors64: string, positionScale: number): THREE.BufferGeometry {
    const q = new Int16Array(base64ToBytes(positions64).buffer);
    const c = base64ToBytes(colors64);
    const positions = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) positions[i] = q[i] * positionScale;
    const colors = new Float32Array(c.length);
    const col = new THREE.Color();
    for (let i = 0; i < c.length; i += 3) {
        col.setRGB(c[i] / 255, c[i + 1] / 255, c[i + 2] / 255, THREE.SRGBColorSpace); // → linear
        colors[i] = col.r; colors[i + 1] = col.g; colors[i + 2] = col.b;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.computeVertexNormals(); // non-indexed → flat normals
    geometry.computeBoundingSphere();
    return geometry;
}

function texturedGeometry(p: FilePart, positionScale: number, uvScale: number): THREE.BufferGeometry {
    const q = new Int16Array(base64ToBytes(p.positions).buffer);
    const u = new Int16Array(base64ToBytes(p.uvs).buffer);
    const positions = new Float32Array(q.length);
    for (let i = 0; i < q.length; i++) positions[i] = q[i] * positionScale;
    const uvs = new Float32Array(u.length);
    for (let i = 0; i < u.length; i++) uvs[i] = u[i] * uvScale;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    if (p.normals) {
        const n = new Int8Array(base64ToBytes(p.normals).buffer);
        const normals = new Float32Array(n.length);
        for (let i = 0; i < n.length; i++) normals[i] = n[i] / 127;
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geometry.userData.smooth = true;
    } else {
        geometry.computeVertexNormals(); // non-indexed → flat normals
    }
    geometry.computeBoundingSphere();
    return geometry;
}

function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

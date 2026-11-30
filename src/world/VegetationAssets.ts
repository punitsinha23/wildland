import * as THREE from 'three';

export type VegetationKind = 'tree' | 'conifer' | 'bare' | 'rock' | 'stump' | 'log' | 'tuft';

export interface VegetationAsset {
    name: string;
    kind: VegetationKind;
    tris: number;
    /** Size in normalised units (trees: height 1, props: largest side 1). */
    size: [number, number, number];
    trunkRadius: number;
    /** Flat-shaded, vertex-coloured, base at the origin. */
    geometry: THREE.BufferGeometry;
}

interface AssetFile {
    positionScale: number;
    assets: { name: string; kind: VegetationKind; tris: number; size: [number, number, number]; trunkRadius: number; positions: string; colors: string }[];
}

/**
 * Loads public/models/vegetation.json — the trees, rocks and props extracted from the
 * Sketchfab low-poly pack by scripts/extract-vegetation.mjs.
 */
export async function loadVegetationAssets(url = import.meta.env.BASE_URL + 'models/vegetation.json'): Promise<VegetationAsset[]> {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    const file = (await res.json()) as AssetFile;
    return file.assets.map((a) => {
        const q = new Int16Array(base64ToBytes(a.positions).buffer);
        const c = base64ToBytes(a.colors);
        const positions = new Float32Array(q.length);
        for (let i = 0; i < q.length; i++) positions[i] = q[i] * file.positionScale;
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
        return { name: a.name, kind: a.kind, tris: a.tris, size: a.size, trunkRadius: a.trunkRadius, geometry };
    });
}

function base64ToBytes(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

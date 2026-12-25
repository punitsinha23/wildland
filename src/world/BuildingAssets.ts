import * as THREE from 'three';
import { weather } from '@/render/Weathering';

/**
 * Buildings built by scripts/build-buildings.mjs (public/models/buildings/): small-town shops and
 * wooden houses. Each model: metres, standing on y = 0, centred in x/z, its front towards +Z.
 */
export interface BuildingPart {
    geometry: THREE.BufferGeometry;
    /** Index into the pack's textures (one material per texture, shared by every model using it). */
    texture: number;
}

export interface BuildingModel {
    name: string;
    /** Overall size (m). */
    size: THREE.Vector3;
    /** Solid boxes in the model's own space: about one per house. Empty for models you can drive over. */
    colliders: THREE.Box3[];
    parts: BuildingPart[];
}

export interface BuildingPack {
    models: Map<string, BuildingModel>;
    /** One material per texture, in the same order as `BuildingPart.texture`. */
    materials: THREE.MeshStandardMaterial[];
}

interface Entry { offset: number; length: number; type: string }
export interface BuildingsMeta {
    textures: string[];
    models: Record<string, {
        size: number[];
        colliders: { min: number[]; max: number[] }[];
        parts: { texture: number; position: Entry; normal: Entry; uv: Entry; index: Entry }[];
    }>;
}

/** The models from buildings.json + buildings.bin (pure: no textures, no fetch). */
export function parseBuildings(meta: BuildingsMeta, bin: ArrayBuffer): Map<string, BuildingModel> {
    const f32 = (e: Entry) => new Float32Array(bin, e.offset, e.length);
    const out = new Map<string, BuildingModel>();
    for (const [name, m] of Object.entries(meta.models)) {
        const parts = m.parts.map((p) => {
            const g = new THREE.BufferGeometry();
            g.setAttribute('position', new THREE.BufferAttribute(f32(p.position), 3));
            g.setAttribute('normal', new THREE.BufferAttribute(f32(p.normal), 3));
            g.setAttribute('uv', new THREE.BufferAttribute(f32(p.uv), 2));
            g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(p.position.length).fill(1), 3)); // paint (see Yards.paint)
            g.setIndex(new THREE.BufferAttribute(p.index.type === 'Uint32Array'
                ? new Uint32Array(bin, p.index.offset, p.index.length)
                : new Uint16Array(bin, p.index.offset, p.index.length), 1));
            g.computeBoundingSphere();
            return { geometry: g, texture: p.texture };
        });
        out.set(name, {
            name,
            size: new THREE.Vector3().fromArray(m.size),
            colliders: m.colliders.map((c) => new THREE.Box3(new THREE.Vector3().fromArray(c.min), new THREE.Vector3().fromArray(c.max))),
            parts,
        });
    }
    return out;
}

/** Load the pack (`sharp`: textures at full size, else half: a quarter of the graphics memory): geometry first, then every texture (a failed texture leaves that material plain grey). */
export async function loadBuildings(sharp = true): Promise<BuildingPack> {
    const dir = import.meta.env.BASE_URL + 'models/buildings/';
    const [meta, bin] = await Promise.all([
        fetch(dir + 'buildings.json').then((r) => { if (!r.ok) throw new Error(`buildings.json: HTTP ${r.status}`); return r.json() as Promise<BuildingsMeta>; }),
        fetch(dir + 'buildings.bin').then((r) => { if (!r.ok) throw new Error(`buildings.bin: HTTP ${r.status}`); return r.arrayBuffer(); }),
    ]);
    const loader = new THREE.TextureLoader();
    const materials = await Promise.all(meta.textures.map(async (file) => {
        // Weathered: faded paint, rain streaks, soot and dirty, mossy roofs (render/Weathering.ts).
        const material = weather(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }), { fade: 0.35, grime: 0.55 });
        try {
            const map = await loader.loadAsync(dir + file);
            map.colorSpace = THREE.SRGBColorSpace;
            map.flipY = false; // UVs keep the glTF convention
            map.wrapS = map.wrapT = THREE.RepeatWrapping; // facades repeat along the walls
            map.anisotropy = 8; // walls are mostly seen at a slant along the street
            if (!sharp) (map as THREE.Texture).image = halved(map.image as HTMLImageElement);
            material.map = map;
        } catch (err) {
            console.warn(`Building texture ${file} failed to load:`, err);
        }
        return material;
    }));
    return { models: parseBuildings(meta, bin), materials };
}

function halved(image: HTMLImageElement): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, image.width >> 1);
    canvas.height = Math.max(1, image.height >> 1);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
}

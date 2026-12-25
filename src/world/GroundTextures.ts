import * as THREE from 'three';

/** Layers in the ground textures, top to bottom in the image (see scripts/build-ground.py). */
export const GROUND_LAYERS = ['grass', 'dirt', 'rock', 'mud', 'asphalt'] as const;
/** Metres per repeat, by layer. Each divides TerrainMaterial's WRAP, so the origin shift never shows. */
export const GROUND_TILES = [3, 2.25, 6, 3, 2.25] as const;

export interface GroundTextures {
    /** Colour (sRGB), ambient occlusion included. */
    color: THREE.DataArrayTexture;
    /** R, G = normal x, y; B = roughness. */
    normal: THREE.DataArrayTexture;
    /** Average colour (linear) per layer: the shader divides by it, so the palette keeps deciding the colour. */
    means: THREE.Vector3[];
}

/** Stand-ins until the real ones are loaded (the shader doesn't read them before that). */
export function placeholderGround(): GroundTextures {
    const make = () => {
        const t = new THREE.DataArrayTexture(new Uint8Array(4 * GROUND_LAYERS.length).fill(128), 1, 1, GROUND_LAYERS.length);
        t.needsUpdate = true;
        return t;
    };
    return { color: make(), normal: make(), means: GROUND_LAYERS.map(() => new THREE.Vector3(1, 1, 1)) };
}

/** Load the scanned ground textures at `size` pixels per layer (they are 1024 on disk). */
export async function loadGround(size: number): Promise<GroundTextures> {
    const dir = import.meta.env.BASE_URL + 'textures/';
    const [colour, normal] = await Promise.all([strip(dir + 'ground-color.webp', size), strip(dir + 'ground-normal.webp', size)]);
    return { color: arrayTexture(colour, size, true), normal: arrayTexture(normal, size, false), means: layerMeans(colour, GROUND_LAYERS.length) };
}

/** Average linear colour of each layer of an sRGB strip (a sample of its pixels is plenty). */
export function layerMeans(data: Uint8Array, layers: number): THREE.Vector3[] {
    const perLayer = data.length / layers;
    const c = new THREE.Color();
    return Array.from({ length: layers }, (_, l) => {
        const mean = new THREE.Vector3();
        let n = 0;
        for (let i = l * perLayer; i < (l + 1) * perLayer; i += 4 * 37, n++) {
            c.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace);
            mean.x += c.r; mean.y += c.g; mean.z += c.b;
        }
        return mean.divideScalar(n);
    });
}

async function strip(url: string, size: number): Promise<Uint8Array> {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size * GROUND_LAYERS.length;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('no 2D canvas');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return new Uint8Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
}

function arrayTexture(data: Uint8Array, size: number, srgb: boolean): THREE.DataArrayTexture {
    const t = new THREE.DataArrayTexture(data, size, size, GROUND_LAYERS.length);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = srgb ? 4 : 1; // the bumps fade out before a grazing view would blur them
    t.needsUpdate = true;
    t.onUpdate = () => { t.image.data = null as unknown as Uint8Array<ArrayBuffer>; }; // on the GPU now: free the copy in memory
    return t;
}

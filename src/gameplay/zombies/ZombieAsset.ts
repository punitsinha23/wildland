import * as THREE from 'three';

/** One baked animation: rows [start, start + frames) of the animation texture. */
export interface ZombieClip {
    name: ClipName;
    start: number;
    frames: number;
    fps: number;
    duration: number;
    loop: boolean;
}
export type ClipName = 'idle' | 'walk' | 'run' | 'attack' | 'fallBack' | 'fallForward';

/** The zombie as built by scripts/build-zombie.mjs: one skinned geometry + baked animations. */
export interface ZombieAsset {
    geometry: THREE.BufferGeometry;
    /** Bone matrices per frame: row = frame, 3 RGBA texels per bone. */
    animTexture: THREE.DataTexture;
    clips: Record<ClipName, ZombieClip>;
    map: THREE.Texture;
    emissiveMap: THREE.Texture | null;
    height: number;
}

interface Entry { offset: number; length: number }
interface Meta {
    animTexture: { width: number; height: number };
    height: number;
    clips: ZombieClip[];
    layout: Record<'position' | 'normal' | 'uv' | 'skinIndex' | 'skinWeight' | 'index' | 'anim', Entry & { type: string }>;
}

/** Load public/<base>.json + .bin and the textures (emissive optional: glowing eyes). */
/** `flipY`: false for models that came from glTF (their UVs expect the image top row at v = 0). */
export async function loadZombieAsset(base: string, texture: string, emissive: string | null, flipY = true): Promise<ZombieAsset> {
    const root = import.meta.env.BASE_URL;
    const [meta, bin] = await Promise.all([
        fetch(root + base + '.json').then((r) => { if (!r.ok) throw new Error(`${base}.json: HTTP ${r.status}`); return r.json() as Promise<Meta>; }),
        fetch(root + base + '.bin').then((r) => { if (!r.ok) throw new Error(`${base}.bin: HTTP ${r.status}`); return r.arrayBuffer(); }),
    ]);
    const tl = new THREE.TextureLoader();
    const [map, emissiveMap] = await Promise.all([tl.loadAsync(root + texture), emissive ? tl.loadAsync(root + emissive) : null]);
    map.colorSpace = THREE.SRGBColorSpace;
    map.flipY = flipY;
    if (emissiveMap) emissiveMap.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;

    const L = meta.layout;
    const f32 = (e: Entry) => new Float32Array(bin, e.offset, e.length);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(f32(L.position), 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(f32(L.normal), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(f32(L.uv), 2));
    // Named aBone / aWeight so they never clash with three's own skinning attributes.
    geometry.setAttribute('aBone', new THREE.BufferAttribute(new Uint8Array(bin, L.skinIndex.offset, L.skinIndex.length), 4));
    geometry.setAttribute('aWeight', new THREE.BufferAttribute(f32(L.skinWeight), 4));
    const index = L.index.type === 'Uint32Array'
        ? new Uint32Array(bin, L.index.offset, L.index.length)
        : new Uint16Array(bin, L.index.offset, L.index.length);
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    // A generous bound: the poses (arms out, falling over) reach beyond the bind pose.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2);

    const { width, height } = meta.animTexture;
    const animTexture = new THREE.DataTexture(new Uint16Array(bin, L.anim.offset, L.anim.length), width, height,
        THREE.RGBAFormat, THREE.HalfFloatType);
    animTexture.minFilter = animTexture.magFilter = THREE.NearestFilter;
    animTexture.needsUpdate = true;

    const clips = Object.fromEntries(meta.clips.map((c) => [c.name, c])) as Record<ClipName, ZombieClip>;
    return { geometry, animTexture, clips, map, emissiveMap, height: meta.height };
}

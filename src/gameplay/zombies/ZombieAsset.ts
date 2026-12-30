import * as THREE from 'three';
import { addNeck, type HeadInfo } from '@/gameplay/zombies/Neck';
import { addLimbs, headPiece, LIMB_BONES, type LimbInfo, type Piece } from '@/gameplay/zombies/Limbs';

/** One baked animation: rows [start, start + frames) of the animation texture. */
export interface ZombieClip {
    name: ClipName;
    start: number;
    frames: number;
    fps: number;
    duration: number;
    loop: boolean;
    /** Walking clips: the speed (m/s) at which the feet don't slide. */
    pace?: number;
    /** Walking clips: when each foot comes down, as fractions (0…1) of the loop (only some models have them). */
    steps?: number[];
}
/** `run` is the hunting shamble, arms out; `sprint` is a real run; `crawl` is what's left to one that has lost a leg. */
export type ClipName = 'idle' | 'walk' | 'run' | 'sprint' | 'attack' | 'fallBack' | 'fallForward' | 'roar' | 'crawl';

/** The zombie as built by scripts/build-people.mjs: one skinned geometry + baked animations. */
export interface ZombieAsset {
    geometry: THREE.BufferGeometry;
    /** Bone matrices per frame: row = frame, 3 RGBA texels per bone. */
    animTexture: THREE.DataTexture;
    /** One or more ways to do each move (see `variant`). */
    clips: Record<ClipName, ZombieClip[]>;
    map: THREE.Texture;
    /** Bumps (red, green) and roughness (blue), laid out like `map`; fetched when first wanted. */
    loadDetail?: () => Promise<THREE.Texture>;
    height: number;
    /** Where its head is, to hit it and to take it off. */
    head: HeadInfo;
    /** Its arms and legs, for those that can lose them (see Part), and the head on its own. */
    limbs?: LimbInfo[];
    headPiece?: Piece;
    /** Its mouth in the rest pose (m): blood gathers round it. */
    mouth: THREE.Vector3;
    /** How much fresh blood goes on top of what its picture has (0…1). */
    gore: number;
}

/** Which of a zombie's clips for a move goes with its `gait` (any whole number). */
export function variant(asset: ZombieAsset, name: ClipName, gait: number): ZombieClip {
    const all = asset.clips[name] ?? asset.clips.idle; // a move this kind doesn't have (only the boss roars)
    return all[gait % all.length];
}

interface Entry { offset: number; length: number }
interface Meta {
    animTexture: { width: number; height: number };
    height: number;
    length?: number;
    clips: ZombieClip[];
    layout: Record<'position' | 'normal' | 'uv' | 'skinIndex' | 'skinWeight' | 'index' | 'anim', Entry & { type: string }>;
}

/** Zombies that share a picture share one copy of it. */
const textures = new Map<string, Promise<THREE.Texture>>();

function loadTexture(url: string, colour = true): Promise<THREE.Texture> {
    let texture = textures.get(url);
    if (!texture) {
        texture = new THREE.TextureLoader().loadAsync(url).then((map) => {
            if (colour) map.colorSpace = THREE.SRGBColorSpace;
            map.flipY = false; // glTF UVs: the image's top row is v = 0
            map.anisotropy = colour ? 4 : 1; // bumps seen edge-on don't need the extra reads
            return map;
        });
        texture.catch(() => textures.delete(url)); // a later try may do better
        textures.set(url, texture);
    }
    return texture;
}

/** Load public/<base>.json + .bin and the texture. */
export async function loadZombieAsset(base: string, texture: string, detail?: string, gore = 1, kind = ''): Promise<ZombieAsset> {
    const root = import.meta.env.BASE_URL;
    const [meta, bin, map] = await Promise.all([
        fetch(root + base + '.json').then((r) => { if (!r.ok) throw new Error(`${base}.json: HTTP ${r.status}`); return r.json() as Promise<Meta>; }),
        fetch(root + base + '.bin').then((r) => { if (!r.ok) throw new Error(`${base}.bin: HTTP ${r.status}`); return r.arrayBuffer(); }),
        loadTexture(root + texture),
    ]);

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
    const head = addNeck(geometry);
    const loose = kind === 'boss' || kind === 'crawler' ? undefined : headPiece(geometry, head);
    const bones = LIMB_BONES[kind], limbs = bones && addLimbs(geometry, bones);
    // A generous bound: the poses (arms out, falling over) reach beyond the bind pose.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 2);

    const { width, height } = meta.animTexture;
    const animTexture = new THREE.DataTexture(new Uint16Array(bin, L.anim.offset, L.anim.length), width, height,
        THREE.RGBAFormat, THREE.HalfFloatType);
    animTexture.minFilter = animTexture.magFilter = THREE.NearestFilter;
    animTexture.needsUpdate = true;

    const clips = {} as Record<ClipName, ZombieClip[]>;
    for (const c of meta.clips) (clips[c.name] ??= []).push(c);
    return { geometry, animTexture, clips, map, gore, loadDetail: detail ? () => loadTexture(root + detail, false) : undefined, height: meta.height, head, limbs, headPiece: loose,
        // A person's is below and in front of the skull's middle; a dog's (longer than it's tall) is out along the snout.
        mouth: meta.length && meta.length > meta.height ? head.centre.clone().add(new THREE.Vector3(0, -0.05, 0.1)) : head.neck.clone().add(new THREE.Vector3(0, 0.07, 0.11)) };
}

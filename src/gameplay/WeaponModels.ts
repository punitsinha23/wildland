import * as THREE from 'three';
import type { WeaponModelName } from '@/config/WeaponDefs';

interface Entry { offset: number; length: number; type: string }
interface Meta {
    triangles: number;
    length: number;
    size: number[];
    /** Barrel tip in the model's own space (origin = roof pivot, +Z = forward). */
    muzzle: number[];
    position: Entry;
    normal: Entry;
    uv: Entry;
    index: Entry;
}

export interface WeaponModel {
    name: WeaponModelName;
    geometry: THREE.BufferGeometry;
    /** Bounding size in metres. */
    size: THREE.Vector3;
    /** Muzzle point in the model's own space. */
    muzzle: THREE.Vector3;
}

/** Shared UV-textured finish from the weapon pack's GradientCG skin. */
const skin = new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'models/weapons/GradientCG.png');
skin.colorSpace = THREE.SRGBColorSpace;
skin.wrapS = skin.wrapT = THREE.RepeatWrapping;
export const weaponMaterial = new THREE.MeshStandardMaterial({
    color: 0xb9c1c8, map: skin, metalness: 0.42, roughness: 0.48,
});

let data: Promise<{ meta: Record<string, Meta>; bin: ArrayBuffer }> | null = null;
const cache = new Map<WeaponModelName, WeaponModel>();

/** Load public/models/weapons.json + weapons.bin (once) and build the requested model. */
export async function loadWeaponModel(name: WeaponModelName): Promise<WeaponModel> {
    const hit = cache.get(name);
    if (hit) return hit;
    data ??= Promise.all([
        fetch(import.meta.env.BASE_URL + 'models/weapons.json').then((r) => {
            if (!r.ok) throw new Error(`weapons.json: HTTP ${r.status}`);
            return r.json() as Promise<Record<string, Meta>>;
        }),
        fetch(import.meta.env.BASE_URL + 'models/weapons.bin').then((r) => {
            if (!r.ok) throw new Error(`weapons.bin: HTTP ${r.status}`);
            return r.arrayBuffer();
        }),
    ]).then(([meta, bin]) => ({ meta, bin }));

    const { meta, bin } = await data;
    const m = meta[name];
    if (!m) throw new Error(`weapons.json has no "${name}"`);
    const f32 = (e: Entry) => new Float32Array(bin, e.offset, e.length);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(f32(m.position), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(f32(m.normal), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(f32(m.uv), 2));
    g.setIndex(new THREE.BufferAttribute(m.index.type === 'Uint32Array'
        ? new Uint32Array(bin, m.index.offset, m.index.length)
        : new Uint16Array(bin, m.index.offset, m.index.length), 1));
    g.computeBoundingSphere();
    const model: WeaponModel = {
        name,
        geometry: g,
        size: new THREE.Vector3().fromArray(m.size),
        muzzle: new THREE.Vector3().fromArray(m.muzzle),
    };
    cache.set(name, model);
    return model;
}

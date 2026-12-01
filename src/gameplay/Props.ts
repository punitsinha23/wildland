import * as THREE from 'three';

/** Static models built by scripts/build-props.mjs. */
export type PropName = 'house1' | 'house4' | 'house5' | 'cottage' | 'grenade' | 'rifle';

export interface Prop {
    /** Vertex-coloured, metres, facing +Z, standing on y = 0, centred in x/z. */
    geometry: THREE.BufferGeometry;
    /** Overall size (m). */
    size: THREE.Vector3;
    /** Collision box in the model's own space (houses: from their collider mesh). */
    collider: THREE.Box3;
}

export type Props = Record<PropName, Prop>;

interface Entry { offset: number; length: number; type: string }
interface Meta {
    size: number[];
    collider: { min: number[]; max: number[] };
    position: Entry; normal: Entry; color: Entry; index: Entry;
}

/** One material for every prop: colours are in the vertices, so models can share it and draw in one call each. */
export const propMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0.05 });

/** Load public/models/props.json + props.bin. */
export async function loadProps(): Promise<Props> {
    const root = import.meta.env.BASE_URL;
    const [meta, bin] = await Promise.all([
        fetch(root + 'models/props.json').then((r) => { if (!r.ok) throw new Error(`props.json: HTTP ${r.status}`); return r.json() as Promise<Record<PropName, Meta>>; }),
        fetch(root + 'models/props.bin').then((r) => { if (!r.ok) throw new Error(`props.bin: HTTP ${r.status}`); return r.arrayBuffer(); }),
    ]);
    const f32 = (e: Entry) => new Float32Array(bin, e.offset, e.length);
    const out = {} as Props;
    for (const [name, m] of Object.entries(meta) as [PropName, Meta][]) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(f32(m.position), 3));
        g.setAttribute('normal', new THREE.BufferAttribute(f32(m.normal), 3));
        g.setAttribute('color', new THREE.BufferAttribute(f32(m.color), 3));
        g.setIndex(new THREE.BufferAttribute(m.index.type === 'Uint32Array'
            ? new Uint32Array(bin, m.index.offset, m.index.length)
            : new Uint16Array(bin, m.index.offset, m.index.length), 1));
        g.computeBoundingSphere();
        out[name] = {
            geometry: g,
            size: new THREE.Vector3().fromArray(m.size),
            collider: new THREE.Box3(new THREE.Vector3().fromArray(m.collider.min), new THREE.Vector3().fromArray(m.collider.max)),
        };
    }
    return out;
}

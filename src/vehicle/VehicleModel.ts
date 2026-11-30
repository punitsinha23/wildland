import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import type { VehicleConfigType } from '@/config/VehicleConfig';

/** Names (case-insensitive) of model parts we don't want: baked exhaust-smoke puffs. */
const DROP = /^smoke/i;

/**
 * Loads the vehicle's visual model and normalises it into chassis space:
 * faces +Z, metres, wheels sitting on the suspension mounts.
 * Wheels are left as children named /wheel/ for Vehicle to pick out.
 */
export async function loadVehicleModel(config: VehicleConfigType): Promise<THREE.Group> {
    const url = import.meta.env.BASE_URL + config.model.url;
    const fbx = await new FBXLoader().loadAsync(url);

    fbx.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.geometry = compactGroups(o.geometry);
        o.material = Array.isArray(o.material) ? o.material.map(toStandard) : toStandard(o.material);
    });
    fbx.children.filter((c) => DROP.test(c.name)).forEach((c) => fbx.remove(c));

    // Model faces +X in centimetres → rotate to face +Z, scale to metres, then offset.
    const root = new THREE.Group();
    fbx.rotation.y = -Math.PI / 2;
    fbx.scale.setScalar(config.model.scale);
    const o = config.model.offset;
    fbx.position.set(o.x, o.y, o.z);
    root.add(fbx);
    root.updateMatrixWorld(true);
    return root;
}

/** FBX gives Phong materials; convert to PBR so they match the terrain lighting. */
function toStandard(m: THREE.Material): THREE.Material {
    const src = m as THREE.MeshPhongMaterial;
    const name = src.name.toLowerCase();
    const isGlass = name.includes('glass');
    const isLight = name === 'light';
    return new THREE.MeshStandardMaterial({
        name: src.name,
        color: src.color,
        map: src.map,
        roughness: isGlass ? 0.15 : 0.75,
        metalness: isGlass ? 0.3 : 0.05,
        emissive: isLight ? new THREE.Color(0xfff2cc) : new THREE.Color(0x000000),
        emissiveIntensity: isLight ? 0.8 : 0,
        flatShading: false,
    });
}

/**
 * The FBX loader leaves meshes split into hundreds of tiny material groups (one per run of
 * faces), and every group is a separate draw call — 336 for this truck, doubled by the shadow
 * pass. Reorder the triangles so each material's faces are contiguous: one group per material.
 */
function compactGroups(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
    if (geometry.groups.length <= 1) return geometry;
    const count = geometry.index ? geometry.index.count : geometry.attributes.position.count;
    const source = geometry.index ? geometry.index.array : null;
    const byMaterial = new Map<number, number[]>();
    for (const g of geometry.groups) {
        const list = byMaterial.get(g.materialIndex ?? 0) ?? [];
        const end = Math.min(g.start + g.count, count);
        for (let i = g.start; i < end; i++) list.push(source ? source[i] : i);
        byMaterial.set(g.materialIndex ?? 0, list);
    }
    const index: number[] = [];
    const out = geometry.clone();
    out.clearGroups();
    for (const [material, list] of [...byMaterial].sort((a, b) => a[0] - b[0])) {
        out.addGroup(index.length, list.length, material);
        for (const v of list) index.push(v);
    }
    out.setIndex(index);
    return out;
}

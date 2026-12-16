import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import { vehicleConfig, type DeepPartial, type VehicleDef } from '@/config/Vehicles';
import { autoFit } from '@/vehicle/AutoFit';

/**
 * A model ready to hand to `Vehicle`: turned to face +Z, in metres, with its wheels on the
 * shared convention (centres at y ≈ −0.45, axle midpoint at z = 0) when auto-fit is used.
 * `measured` holds the physics/layout values read from the model, to merge over the tune.
 */
export interface LoadedVehicleModel {
    model: THREE.Group;
    measured: DeepPartial<VehicleConfigType>;
}

/**
 * Load a vehicle's visual model and normalise it into chassis space (GaragePlan.md §5.1):
 * - `.fbx` goes through the FBX loader (Phong → PBR, material groups compacted);
 *   `.glb` / `.gltf` use the glTF loader, which already has PBR materials.
 * - The model is turned so a part matching `front` ends up at the front (+Z).
 * - It is scaled so its long side is `length` metres (or by the explicit `scale`).
 * - Parts matching `drop` are removed.
 * - With `autoFit`, the wheels are measured and the model is shifted onto the shared
 *   wheel convention; the measured config comes back for the caller to merge.
 */
export async function loadVehicleModel(def: VehicleDef): Promise<LoadedVehicleModel> {
    const url = import.meta.env.BASE_URL + def.model.url;
    const ext = def.model.url.split('.').pop()?.toLowerCase();
    const holder = new THREE.Group();
    holder.name = `${def.name} model`;

    const model = ext === 'fbx'
        ? await loadFbx(url)
        : ext === 'glb' || ext === 'gltf' ? await loadGltf(url) : null;
    if (!model) throw new Error(`Unsupported vehicle model "${def.model.url}"`);
    holder.add(model);

    if (def.model.drop) {
        const drop = new RegExp(def.model.drop, 'i');
        const doomed: THREE.Object3D[] = [];
        holder.traverse((o) => { if (o !== holder && drop.test(o.name)) doomed.push(o); });
        for (const o of doomed) o.removeFromParent();
    }

    // Turn the model so its front (a part matching `front`) faces +Z. The long axis of the
    // bounding box says which way it started; the matched part says which end is the front.
    if (def.model.front) {
        holder.rotation.y = frontYaw(holder, new RegExp(def.model.front, 'i'));
        holder.updateMatrixWorld(true);
    } else if (def.model.yaw !== undefined) {
        holder.rotation.y = def.model.yaw;
        holder.updateMatrixWorld(true);
    }

    // Scale: from the target length when given, otherwise the explicit scale (the Drifter).
    let scale = def.model.scale ?? 1;
    if (def.model.length) {
        const size = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
        const longest = Math.max(size.x, size.z);
        if (longest > 1e-6) scale = def.model.length / longest;
    }
    holder.scale.setScalar(scale);

    const o = def.model.offset;
    if (o) holder.position.set(o.x, o.y, o.z);
    holder.updateMatrixWorld(true);

    // Measure the wheels and body, and shift the model onto the shared wheel convention.
    let measured: DeepPartial<VehicleConfigType> = {};
    if (def.model.autoFit) {
        const fit = autoFit(holder, new RegExp(def.model.wheels, 'i'), vehicleConfig(def));
        measured = fit.measured;
        const cockpit = def.model.cockpit;
        if (cockpit) {
            measured.layout = { ...measured.layout, cockpitCamera: { ...cockpit } };
        }
        holder.updateMatrixWorld(true);
    }
    if (def.model.cut) cutOut(holder, new THREE.Box3(new THREE.Vector3(...def.model.cut.min), new THREE.Vector3(...def.model.cut.max)));
    return { model: holder, measured };
}

/** Remove every triangle that lies wholly inside `box` (the space the model sits in). */
function cutOut(root: THREE.Object3D, box: THREE.Box3): void {
    const v = new THREE.Vector3();
    root.updateMatrixWorld(true);
    root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh || mesh.geometry.groups.length > 1) return;
        const g = mesh.geometry, at = g.attributes.position, n = g.index ? g.index.count : at.count, keep: number[] = [];
        const inside = (i: number) => box.containsPoint(v.fromBufferAttribute(at, i).applyMatrix4(mesh.matrixWorld));
        for (let i = 0; i < n; i += 3) {
            const t = [0, 1, 2].map((k) => (g.index ? g.index.getX(i + k) : i + k));
            if (!t.every(inside)) keep.push(...t);
        }
        if (keep.length === n) return;
        mesh.geometry = g.clone();
        mesh.geometry.setIndex(keep);
    });
}

/** Load an FBX and make it look like the rest of the game (PBR, shadows, compact groups). */
async function loadFbx(url: string): Promise<THREE.Group> {
    const root = await new FBXLoader().loadAsync(url);
    root.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = true;
        o.receiveShadow = true;
        o.geometry = compactGroups(o.geometry);
        o.material = Array.isArray(o.material) ? o.material.map(toStandard) : toStandard(o.material);
    });
    // Old baked exhaust smoke.
    root.children.filter((c) => /^smoke/i.test(c.name)).forEach((c) => root.remove(c));
    return root;
}

/** Load a GLB/glTF scene; its materials are already PBR. */
async function loadGltf(url: string): Promise<THREE.Group> {
    const gltf = await new GLTFLoader().loadAsync(url);
    gltf.scene.traverse((o) => {
        if (!(o instanceof THREE.Mesh)) return;
        o.castShadow = true;
        o.receiveShadow = true;
        // Clear enough to see who's driving.
        for (const m of [o.material].flat() as THREE.Material[]) if (/glass/i.test(m.name) && m.transparent) m.opacity = Math.min(m.opacity, 0.25);
    });
    return gltf.scene;
}

/**
 * Yaw that brings the model's front to +Z. The long side of the bounding box is the car's
 * length; a mesh named by `front` tells us which end of it is the front.
 */
function frontYaw(root: THREE.Object3D, front: RegExp): number {
    const size = new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3());
    const c = new THREE.Vector3();
    let count = 0;
    root.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh || !namedBy(o, front)) return;
        c.add(new THREE.Box3().setFromObject(o).getCenter(new THREE.Vector3()));
        count++;
    });
    if (!count) return 0;
    c.divideScalar(count);

    // Long axis X: front at +X needs −90°, at −X +90°. Long axis Z: front at −Z needs 180°.
    if (size.x > size.z) return c.x >= 0 ? -Math.PI / 2 : Math.PI / 2;
    return c.z >= 0 ? 0 : Math.PI;
}

/** A part matches when its own name or an ancestor's does (GLB nodes wrap their meshes). */
function namedBy(o: THREE.Object3D, pattern: RegExp): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (pattern.test(p.name)) return true;
    return false;
}

/** FBX gives Phong materials; convert to PBR so they match the terrain lighting. */
function toStandard(m: THREE.Material): THREE.Material {
    const src = m as THREE.MeshPhongMaterial;
    const name = src.name.toLowerCase();
    const isWindow = name === 'window', isGlass = isWindow || name.includes('glass');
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
        // Windows you can see the driver through, and the bodywork's inside behind them.
        transparent: isWindow, opacity: isWindow ? 0.5 : 1,
        side: name === 'carpaint' ? THREE.DoubleSide : THREE.FrontSide,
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

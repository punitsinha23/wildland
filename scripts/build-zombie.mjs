/**
 * Turns the zombie asset pack (rigged FBX + one FBX per animation, ~13 MB) into a small,
 * GPU-friendly asset the game can draw as one instanced mesh:
 *
 *   public/models/zombie.json   layout, clip table
 *   public/models/zombie.bin    merged mesh (metres, Y up) + baked animation texture
 *
 * The 14 skinned parts become ONE geometry whose skin indices point into the 55 bones that
 * actually move vertices. Every animation is sampled at FPS frames per second into a
 * texture: one row per frame, 3 RGBA texels per bone (the top 3 rows of its 4×4 skinning
 * matrix, in half floats). The vertex shader then skins any number of zombies, each at
 * its own clip and time, in a single draw call.
 *
 *   node scripts/build-zombie.mjs <folder with Zombie1.FBX and animations/>
 */
import fs from 'node:fs';
import path from 'node:path';

// FBXLoader touches `document` for textures; we only need geometry, bones and clips.
globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }) };
const THREE = await import('three');
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const { mergeGeometries, mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');

const FPS = 30;
const CM = 0.01; // model units → metres
/** Clips we keep: game name → file, and whether it loops. */
const CLIPS = [
    ['idle', 'Zombie@Z_Idle.FBX', true],
    ['walk', 'Zombie@Z_Walk_InPlace.FBX', true],
    ['run', 'Zombie@Z_Run_InPlace.FBX', true],
    ['attack', 'Zombie@Z_Attack.FBX', true],
    ['fallBack', 'Zombie@Z_FallingBack.FBX', false],
    ['fallForward', 'Zombie@Z_FallingForward.FBX', false],
];

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-zombie.mjs <zombie folder>'); process.exit(1); }
const load = (f) => new FBXLoader().parse(fs.readFileSync(path.join(dir, f)).buffer, '');

const model = load('Zombie1.FBX');
model.updateMatrixWorld(true);
const meshes = [];
model.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });

// --- 1. Bones that actually move vertices ----------------------------------------------
const slotOf = new Map(); // bone name → slot
const slots = [];         // { bone, inverse }
for (const mesh of meshes) {
    const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    for (let i = 0; i < si.count; i++) {
        for (let k = 0; k < 4; k++) {
            if (sw.getComponent(i, k) <= 0) continue;
            const j = si.getComponent(i, k);
            const bone = mesh.skeleton.bones[j];
            if (!slotOf.has(bone.name)) {
                slotOf.set(bone.name, slots.length);
                slots.push({ bone, inverse: mesh.skeleton.boneInverses[j].clone() });
            }
        }
    }
}

// --- 2. One merged geometry in bind space (Y up, metres), skin indices → slots ----------
const toMetres = new THREE.Matrix4().makeScale(CM, CM, CM);
const parts = meshes.map((mesh) => {
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.attributes.position.clone());
    g.setAttribute('normal', src.attributes.normal.clone());
    g.setAttribute('uv', src.attributes.uv.clone());
    // bindMatrix == the mesh's world matrix here (checked), so this is the pose the bones were bound in.
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toMetres, mesh.bindMatrix));
    const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    const idx = new Uint8Array(si.count * 4), w = new Float32Array(si.count * 4);
    for (let i = 0; i < si.count; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += Math.max(0, sw.getComponent(i, k));
        for (let k = 0; k < 4; k++) {
            const wk = Math.max(0, sw.getComponent(i, k));
            w[i * 4 + k] = sum > 0 ? wk / sum : (k === 0 ? 1 : 0);
            idx[i * 4 + k] = wk > 0 ? slotOf.get(mesh.skeleton.bones[si.getComponent(i, k)].name) : 0;
        }
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    return g;
});
const geometry = mergeVertices(mergeGeometries(parts), 1e-5);
geometry.computeBoundingBox();

// --- 3. Bake every clip: per frame, per slot, K = S · boneWorld · boneInverse · S⁻¹ --------
const S = toMetres, Sinv = new THREE.Matrix4().makeScale(1 / CM, 1 / CM, 1 / CM);
const mixer = new THREE.AnimationMixer(model);
const rows = [];
const clipTable = [];
const K = new THREE.Matrix4();
for (const [name, file, loop] of CLIPS) {
    const clip = load('animations/' + file).animations[0];
    const action = mixer.clipAction(clip);
    // One-shots must hold their last pose: the default (repeat) would wrap t = duration back to frame 0.
    if (!loop) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
    action.reset().play();
    // Looping clips: N frames, the last wraps to the first. One-shots: include the final pose.
    const n = Math.max(2, Math.round(clip.duration * FPS));
    const count = loop ? n : n + 1;
    clipTable.push({ name, start: rows.length, frames: count, fps: FPS, duration: clip.duration, loop });
    for (let f = 0; f < count; f++) {
        mixer.setTime(Math.min(clip.duration - 1e-4, f / FPS));
        model.updateMatrixWorld(true);
        const row = new Float32Array(slots.length * 12);
        slots.forEach((s, j) => {
            K.multiplyMatrices(s.bone.matrixWorld, s.inverse).premultiply(S).multiply(Sinv);
            const e = K.elements; // column-major
            // Rows 0..2 of the matrix, each as one RGBA texel.
            row.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], j * 12);
        });
        rows.push(row);
    }
    action.stop();
    mixer.uncacheAction(clip);
}

// --- 4. Write ---------------------------------------------------------------------------
const toHalf = THREE.DataUtils.toHalfFloat;
const anim = new Uint16Array(rows.length * slots.length * 12);
rows.forEach((r, i) => { for (let k = 0; k < r.length; k++) anim[i * r.length + k] = toHalf(r[k]); });

const chunks = [];
let offset = 0;
const add = (name, typed) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    chunks.push(bytes);
    const entry = { offset, length: typed.length, type: typed.constructor.name };
    offset += bytes.byteLength;
    return entry;
};
const a = geometry.attributes;
const index = geometry.index.array.length < 65536 ? new Uint16Array(geometry.index.array) : new Uint32Array(geometry.index.array);
const layout = {
    position: add('position', new Float32Array(a.position.array)),
    normal: add('normal', new Float32Array(a.normal.array)),
    uv: add('uv', new Float32Array(a.uv.array)),
    skinIndex: add('skinIndex', new Uint8Array(a.skinIndex.array)),
    skinWeight: add('skinWeight', new Float32Array(a.skinWeight.array)),
    index: add('index', index),
    anim: add('anim', anim),
};
const outDir = path.resolve('public/models');
fs.writeFileSync(path.join(outDir, 'zombie.bin'), Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
const box = geometry.boundingBox;
const meta = {
    vertices: a.position.count, triangles: index.length / 3, bones: slots.length,
    animTexture: { width: slots.length * 3, height: rows.length, format: 'RGBA half float' },
    height: box.max.y - box.min.y, footY: box.min.y,
    clips: clipTable, layout,
};
fs.writeFileSync(path.join(outDir, 'zombie.json'), JSON.stringify(meta, null, 1));
console.log(`zombie: ${meta.vertices} vertices, ${meta.triangles} triangles, ${meta.bones} bones, ` +
    `${rows.length} frames (${clipTable.map((c) => `${c.name} ${c.frames}`).join(', ')}), ` +
    `height ${meta.height.toFixed(2)} m, ${(offset / 1024).toFixed(0)} KB`);

/**
 * Turns a rigged zombie (FBX or glTF, with its animations) into a small, GPU-friendly asset
 * the game draws as one instanced mesh:
 *
 *   public/models/<out>.json   layout, clip table
 *   public/models/<out>.bin    merged mesh (metres, Y up, facing +Z, feet at y = 0) + baked animation texture
 *
 * All skinned parts become ONE geometry whose skin indices point into the bone "slots" that
 * actually move vertices. Every animation is sampled at FPS frames per second into a
 * texture: one row per frame, 3 RGBA texels per slot (the top 3 rows of its 4×4 skinning
 * matrix, in half floats). The vertex shader then skins any number of zombies, each at its
 * own clip and time, in a single draw call.
 *
 *   node scripts/build-zombie.mjs runner  <unzipped zombie pack folder (Zombie1.FBX + animations/)>
 *   node scripts/build-zombie.mjs walker  <path to walker scene.gltf>
 *   node scripts/build-zombie.mjs crawler <path to crawler scene.gltf>
 *   node scripts/build-zombie.mjs soldier assets/models/characters/zombie_soldier.glb
 *
 * (Colour textures are converted by hand into public/textures/<kind>.jpg.)
 */
import fs from 'node:fs';
import path from 'node:path';

// The loaders touch a few browser globals; we only need geometry, bones and clips.
globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }) };
globalThis.ProgressEvent ??= class extends Event { constructor(t, o = {}) { super(t); Object.assign(this, o); } };
const THREE = await import('three');
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { mergeGeometries, mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');

const FPS = 30;

/**
 * Per zombie: where the clips come from (game clip name → source clip, loop?), output name,
 * height in metres, extra yaw so it faces +Z, and an optional triangle budget.
 * Game clip names are fixed: idle, walk, run, attack, fallBack, fallForward.
 */
const PRESETS = {
    runner: {
        out: 'zombie', height: null /* keep the model's own size (1.79 m) */, yaw: 0,
        load: (dir) => loadFbxPack(dir, {
            idle: ['Zombie@Z_Idle.FBX', true], walk: ['Zombie@Z_Walk_InPlace.FBX', true], run: ['Zombie@Z_Run_InPlace.FBX', true],
            attack: ['Zombie@Z_Attack.FBX', true], fallBack: ['Zombie@Z_FallingBack.FBX', false], fallForward: ['Zombie@Z_FallingForward.FBX', false],
        }),
    },
    walker: {
        out: 'walker', height: 1.75, yaw: 0,
        load: (file) => loadGltfPack(file, {
            idle: ['idle01', true], walk: ['walk01', true], run: ['walk02', true],
            attack: ['attack01', true], fallBack: ['death', false], fallForward: ['down', false],
        }),
    },
    crawler: {
        out: 'crawler', height: null, length: 1.9 /* nose to toes, lying down */, yaw: 0, maxTriangles: 6000,
        load: (file) => loadGltfPack(file, {
            idle: ['Crawl', true], walk: ['Crawl', true], run: ['Crawl', true],
            attack: ['Crawl', true], fallBack: ['Crawl', false], fallForward: ['Crawl', false],
        }),
    },
};

// The soldier has one death, used for both falls, and it's slow: played faster so he drops like the others.
PRESETS.soldier = {
    out: 'soldier', height: 1.84, yaw: 0, maxTriangles: 5000,
    load: (file) => loadGltfPack(file, {
        idle: ['zombie_02_Idle', true], walk: ['zombie_02_Walk', true], run: ['zombie_02_Run', true],
        attack: ['zombie_02_Attack', true, 1.75], fallBack: ['zombie_02_Death', false, 3.4], fallForward: ['zombie_02_Death', false, 3.4],
    }),
};

const [presetName, src] = process.argv.slice(2);
const preset = PRESETS[presetName];
if (!preset || !src) {
    console.error(`usage: node scripts/build-zombie.mjs <${Object.keys(PRESETS).join('|')}> <source>`);
    process.exit(1);
}

// --- loading -------------------------------------------------------------------------------

function fileBytes(f) {
    const b = fs.readFileSync(f);
    return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); // exactly this file's bytes
}

/** FBX model + one FBX per animation. Returns { root, clips: [{ name, clip, loop }] }. */
async function loadFbxPack(dir, map) {
    const load = (f) => new FBXLoader().parse(fileBytes(path.join(dir, f)), '');
    const root = load('Zombie1.FBX');
    const clips = Object.entries(map).map(([name, [file, loop]]) => ({ name, clip: load('animations/' + file).animations[0], loop }));
    return { root, clips, unitScale: 0.01 /* centimetres */ };
}

/**
 * A .gltf (or .glb) with its .bin inlined and textures stripped (we only need mesh, skin and clips).
 * `map`: game clip → [source clip, loop?, speed (default 1)].
 */
async function loadGltfPack(file, map) {
    const raw = fs.readFileSync(file);
    const isGlb = raw.toString('latin1', 0, 4) === 'glTF', jsonEnd = isGlb ? 20 + raw.readUInt32LE(12) : raw.length;
    const j = JSON.parse(raw.toString('utf8', isGlb ? 20 : 0, jsonEnd));
    // A .glb has one buffer: the chunk after the JSON (8 bytes of chunk header).
    for (const b of j.buffers) b.uri = 'data:application/octet-stream;base64,' + (isGlb ? raw.subarray(jsonEnd + 8, jsonEnd + 8 + b.byteLength) : fs.readFileSync(path.join(path.dirname(file), b.uri))).toString('base64');
    delete j.images; delete j.textures; delete j.samplers;
    for (const m of j.materials || []) {
        delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture; delete m.extensions;
        if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
    }
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(JSON.stringify(j), '', res, rej));
    const byName = new Map(gltf.animations.map((c) => [c.name, c]));
    const sped = new Set();
    const clips = Object.entries(map).map(([name, [source, loop, speed = 1]]) => {
        const clip = byName.get(source);
        if (!clip) throw new Error(`clip "${source}" not found (have: ${[...byName.keys()].join(', ')})`);
        if (speed !== 1 && !sped.has(clip)) {
            sped.add(clip);
            for (const t of clip.tracks) t.times = t.times.map((x) => x / speed);
            clip.resetDuration();
        }
        return { name, clip, loop };
    });
    return { root: gltf.scene, clips, unitScale: 1 };
}

const { root: model, clips, unitScale } = await preset.load(src);
model.updateMatrixWorld(true);
const meshes = [];
model.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });

// --- 1. Bone slots ---------------------------------------------------------------------------
// A slot is a bone as seen by one mesh: K = meshWorld · bindMatrixInverse · boneWorld · boneInverse.
// Meshes that agree on those matrices share slots, so usually a slot is just a bone.
const key = (m) => m.elements.map((x) => x.toFixed(4)).join(',');
const slotOf = new Map(); // slotKey → slot index
const slots = [];         // { mesh, bone, inverse }
const meshSlots = meshes.map((mesh) => {
    const local = new Map(); // bone index in this mesh's skeleton → slot
    const si = mesh.geometry.attributes.skinIndex, sw = mesh.geometry.attributes.skinWeight;
    const frame = key(new THREE.Matrix4().multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse));
    for (let i = 0; i < si.count; i++) {
        for (let k = 0; k < 4; k++) {
            if (sw.getComponent(i, k) <= 0) continue;
            const j = si.getComponent(i, k);
            if (local.has(j)) continue;
            const bone = mesh.skeleton.bones[j], inverse = mesh.skeleton.boneInverses[j];
            const sk = bone.name + '|' + frame + '|' + key(inverse);
            if (!slotOf.has(sk)) { slotOf.set(sk, slots.length); slots.push({ mesh, bone, inverse }); }
            local.set(j, slotOf.get(sk));
        }
    }
    return local;
});

// --- 2. One merged geometry in bind space, skin indices → slots --------------------------------
const parts = meshes.map((mesh, mi) => {
    const src = mesh.geometry;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', src.attributes.position.clone());
    g.setAttribute('normal', src.attributes.normal.clone());
    g.setAttribute('uv', src.attributes.uv.clone());
    if (src.index) g.setIndex(src.index.clone());
    g.applyMatrix4(mesh.bindMatrix); // the space the bone inverses expect
    const si = src.attributes.skinIndex, sw = src.attributes.skinWeight;
    const idx = new Uint8Array(si.count * 4), w = new Float32Array(si.count * 4);
    for (let i = 0; i < si.count; i++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += Math.max(0, sw.getComponent(i, k));
        for (let k = 0; k < 4; k++) {
            const wk = Math.max(0, sw.getComponent(i, k));
            w[i * 4 + k] = sum > 0 ? wk / sum : (k === 0 ? 1 : 0);
            idx[i * 4 + k] = wk > 0 ? meshSlots[mi].get(si.getComponent(i, k)) : 0;
        }
    }
    g.setAttribute('skinIndex', new THREE.BufferAttribute(idx, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(w, 4));
    return g.index ? g : g; // mergeGeometries needs all indexed or all not; normalise below
});
const allIndexed = parts.every((g) => g.index);
let geometry = mergeVertices(mergeGeometries(allIndexed ? parts : parts.map((g) => (g.index ? g.toNonIndexed() : g))), 1e-6);
if (slots.length > 255) throw new Error(`${slots.length} bone slots: more than fit in a Uint8 skin index`);

// --- 3. Fewer triangles if the model is heavy -------------------------------------------------
if (preset.maxTriangles && geometry.index.count / 3 > preset.maxTriangles) {
    const { MeshoptSimplifier } = await import('meshoptimizer');
    await MeshoptSimplifier.ready;
    const before = geometry.index.count / 3;
    const indices = new Uint32Array(geometry.index.array);
    const positions = new Float32Array(geometry.attributes.position.array);
    const [simplified] = MeshoptSimplifier.simplify(indices, positions, 3, preset.maxTriangles * 3, 0.05, ['LockBorder']);
    geometry = compact(geometry, simplified);
    console.log(`simplified ${before} → ${geometry.index.count / 3} triangles`);
}

/** Keep only the vertices `indices` uses, renumbered. */
function compact(g, indices) {
    const remap = new Int32Array(g.attributes.position.count).fill(-1);
    let n = 0;
    for (const i of indices) if (remap[i] < 0) remap[i] = n++;
    const out = new THREE.BufferGeometry();
    for (const [name, attr] of Object.entries(g.attributes)) {
        const size = attr.itemSize, Arr = attr.array.constructor;
        const a = new Arr(n * size);
        for (let i = 0; i < remap.length; i++) if (remap[i] >= 0) for (let k = 0; k < size; k++) a[remap[i] * size + k] = attr.array[i * size + k];
        out.setAttribute(name, new THREE.BufferAttribute(a, size, attr.normalized));
    }
    out.setIndex(new THREE.BufferAttribute(Uint32Array.from(indices, (i) => remap[i]), 1));
    return out;
}

// --- 4. Bake every clip: per frame, per slot, K = meshWorld · bindMatrixInverse · boneWorld · boneInverse ---
const mixer = new THREE.AnimationMixer(model);
const rawRows = []; // Float32Array per frame: 16 floats per slot (full matrices, before the final scale)
const clipTable = [];
const K = new THREE.Matrix4();
const baked = new Map(); // clip + loop → its table entry, so aliases (crawler: one clip for all) are baked once
for (const { name, clip, loop } of clips) {
    const same = baked.get(clip.uuid + loop);
    if (same) { clipTable.push({ ...same, name }); continue; }
    const action = mixer.clipAction(clip);
    // One-shots must hold their last pose: the default (repeat) would wrap t = duration back to frame 0.
    if (!loop) { action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; }
    action.reset().play();
    const n = Math.max(2, Math.round(clip.duration * FPS));
    const count = loop ? n : n + 1; // looping: the last frame wraps to the first
    const entry = { name, start: rawRows.length, frames: count, fps: FPS, duration: clip.duration, loop };
    clipTable.push(entry);
    baked.set(clip.uuid + loop, entry);
    for (let f = 0; f < count; f++) {
        mixer.setTime(Math.min(clip.duration - 1e-4, f / FPS));
        model.updateMatrixWorld(true);
        const row = new Float32Array(slots.length * 16);
        slots.forEach((s, j) => {
            K.multiplyMatrices(s.mesh.matrixWorld, s.mesh.bindMatrixInverse).multiply(s.bone.matrixWorld).multiply(s.inverse);
            row.set(K.elements, j * 16);
        });
        rawRows.push(row);
    }
    action.stop();
    mixer.uncacheAction(clip);
}

// --- 5. Normalise: metres, facing +Z, feet on y = 0 --------------------------------------------
// Measure the pose in the first frame of the first clip (idle / crawl).
const pos = geometry.attributes.position, sIdx = geometry.attributes.skinIndex, sW = geometry.attributes.skinWeight;
const posed = new THREE.Box3();
const v = new THREE.Vector3(), acc = new THREE.Vector3(), tmp = new THREE.Vector3(), M = new THREE.Matrix4();
for (let i = 0; i < pos.count; i++) {
    acc.set(0, 0, 0);
    for (let k = 0; k < 4; k++) {
        const w = sW.getComponent(i, k);
        if (w <= 0) continue;
        M.fromArray(rawRows[0], sIdx.getComponent(i, k) * 16);
        acc.addScaledVector(tmp.fromBufferAttribute(pos, i).applyMatrix4(M), w);
    }
    posed.expandByPoint(v.copy(acc));
}
const rawSize = posed.getSize(new THREE.Vector3());
const s = preset.height ? preset.height / rawSize.y : preset.length ? preset.length / Math.max(rawSize.x, rawSize.z) : unitScale;
const N = new THREE.Matrix4().makeTranslation(0, -posed.min.y * s, 0)
    .multiply(new THREE.Matrix4().makeRotationY(preset.yaw))
    .multiply(new THREE.Matrix4().makeScale(s, s, s));
const Ninv = N.clone().invert();
// Vertices go through N; bone matrices become N · K · N⁻¹, so posed = N · K · p.
geometry.applyMatrix4(N);
// Keep normals unit length after scaling.
geometry.attributes.normal && geometry.normalizeNormals();
const rows = rawRows.map((raw) => {
    const out = new Float32Array(slots.length * 12);
    for (let j = 0; j < slots.length; j++) {
        K.fromArray(raw, j * 16).premultiply(N).multiply(Ninv);
        const e = K.elements; // column-major; store rows 0..2, one RGBA texel each
        out.set([e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]], j * 12);
    }
    return out;
});

// --- 6. Write ----------------------------------------------------------------------------------
const toHalf = THREE.DataUtils.toHalfFloat;
const anim = new Uint16Array(rows.length * slots.length * 12);
rows.forEach((r, i) => { for (let k = 0; k < r.length; k++) anim[i * r.length + k] = toHalf(r[k]); });

const chunks = [];
let offset = 0;
const add = (typed) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    chunks.push(bytes);
    const entry = { offset, length: typed.length, type: typed.constructor.name };
    offset += bytes.byteLength;
    return entry;
};
const a = geometry.attributes;
const index = a.position.count < 65536 ? new Uint16Array(geometry.index.array) : new Uint32Array(geometry.index.array);
const layout = {
    position: add(new Float32Array(a.position.array)),
    normal: add(new Float32Array(a.normal.array)),
    uv: add(new Float32Array(a.uv.array)),
    skinIndex: add(new Uint8Array(a.skinIndex.array)),
    skinWeight: add(new Float32Array(a.skinWeight.array)),
    index: add(index),
    anim: add(anim),
};
const outDir = path.resolve('public/models');
fs.writeFileSync(path.join(outDir, preset.out + '.bin'), Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
geometry.computeBoundingBox();
const box = geometry.boundingBox;
const meta = {
    vertices: a.position.count, triangles: index.length / 3, bones: slots.length,
    animTexture: { width: slots.length * 3, height: rows.length, format: 'RGBA half float' },
    height: rawSize.y * s, length: Math.max(rawSize.x, rawSize.z) * s, footY: box.min.y,
    clips: clipTable, layout,
};
fs.writeFileSync(path.join(outDir, preset.out + '.json'), JSON.stringify(meta, null, 1));
console.log(`${preset.out}: ${meta.vertices} vertices, ${meta.triangles} triangles, ${meta.bones} bone slots, ` +
    `${rows.length} frames (${clipTable.map((c) => `${c.name} ${c.frames}`).join(', ')}), ` +
    `posed size ${(rawSize.x * s).toFixed(2)} × ${(rawSize.y * s).toFixed(2)} × ${(rawSize.z * s).toFixed(2)} m, ${(offset / 1024).toFixed(0)} KB`);

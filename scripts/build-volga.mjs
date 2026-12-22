/**
 * Builds public/models/vehicles/volga.glb from old_car_post-apocaluptic.glb
 * ("Old Car post-apocaluptic" by KIFIR, CC-BY-4.0, a rusty GAZ-24 Volga).
 *
 * The source is ONE mesh with the wheels baked in, and one alpha-blended material for everything.
 * The game needs separate wheel parts (vehicle/AutoFit.ts measures them, Vehicle.ts spins and
 * steers them) and an opaque body (a fully blended car sorts and shadows badly). So:
 * - the mesh is split into connected islands; the four tyres are the ~0.94-unit-tall islands at
 *   wheel height, and every island inside a tyre (rim, hub cap, bolts) joins it → wheel_F[LR],
 *   wheel_B[LR]; the roof-rack spare, axles and everything else stay in `body`;
 * - body triangles whose texture is see-through at their centre become `glass` (own material);
 * - an optional meshopt pass trims triangles (UV seams locked so the texture stays put);
 * - textures are shrunk and re-encoded (JPEG), tangents dropped (three derives them).
 *
 *   node scripts/build-volga.mjs [--keep 0.6]   (fraction of triangles to keep; default 0.6)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
globalThis.self = globalThis; globalThis.window = globalThis;
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { MeshoptSimplifier } = await import('three/addons/libs/meshopt_simplifier.module.js');

const SRC = 'assets/models/vehicles/old_car_post-apocaluptic.glb';
const OUT = 'public/models/vehicles/volga.glb';
const keepArg = process.argv.indexOf('--keep');
const KEEP = keepArg > 0 ? Number(process.argv[keepArg + 1]) : 0.6;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'volga-'));

// ---- read the glb: JSON, images, and a copy without images for GLTFLoader in Node ----
const buf = fs.readFileSync(SRC);
const jl = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(20, 20 + jl).toString());
const bin = buf.subarray(20 + jl + 8);
const image = (texIndex) => {
    const bv = json.bufferViews[json.images[json.textures[texIndex].source].bufferView];
    return bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
};
const srcMat = json.materials[0];
const stripped = structuredClone(json);
stripped.images = []; stripped.textures = []; stripped.materials = [{ name: srcMat.name }];
const js = Buffer.from(JSON.stringify(stripped));
const jc = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
const rest = buf.subarray(20 + jl);
const head = Buffer.alloc(20);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + jc.length + rest.length, 8); head.writeUInt32LE(jc.length, 12); head.write('JSON', 16);
const glb = Buffer.concat([head, jc, rest]);
const gltf = await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
gltf.scene.updateMatrixWorld(true);
let src;
gltf.scene.traverse((o) => { if (o.isMesh) src = o; });
const geo = src.geometry.clone().applyMatrix4(src.matrixWorld);
const P = geo.attributes.position, N = geo.attributes.normal, UV = geo.attributes.uv, I = geo.index.array;

// ---- textures (python/PIL): re-encoded files for the output, and the alpha channel as raw bytes ----
const py = (code, ...args) => execFileSync('python3', ['-I', '-c', code, ...args]);
const tex = {};
for (const [key, index, size, quality] of [
    ['color', srcMat.pbrMetallicRoughness.baseColorTexture.index, 1024, 85],
    ['orm', srcMat.pbrMetallicRoughness.metallicRoughnessTexture.index, 512, 85],
    ['normal', srcMat.normalTexture.index, 1024, 90],
    ['emissive', srcMat.emissiveTexture.index, 512, 85],
]) {
    const inFile = path.join(TMP, `${key}.src`), outFile = path.join(TMP, `${key}.jpg`);
    fs.writeFileSync(inFile, image(index));
    py(`import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB').resize((int(sys.argv[3]),) * 2, Image.LANCZOS)
im.save(sys.argv[2], quality=int(sys.argv[4]))`, inFile, outFile, String(size), String(quality));
    tex[key] = fs.readFileSync(outFile);
}
const ALPHA = 256;
fs.writeFileSync(path.join(TMP, 'a.src'), image(srcMat.pbrMetallicRoughness.baseColorTexture.index));
py(`import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGBA').getchannel('A').resize((int(sys.argv[3]),) * 2, Image.BILINEAR)
open(sys.argv[2], 'wb').write(im.tobytes())`, path.join(TMP, 'a.src'), path.join(TMP, 'a.raw'), String(ALPHA));
const alpha = fs.readFileSync(path.join(TMP, 'a.raw'));
const alphaAt = (u, v) => {
    const x = ((Math.floor((u - Math.floor(u)) * ALPHA) % ALPHA) + ALPHA) % ALPHA;
    const y = ((Math.floor((v - Math.floor(v)) * ALPHA) % ALPHA) + ALPHA) % ALPHA;
    return alpha[y * ALPHA + x];
};

// ---- islands: vertices welded by position, then joined through triangles ----
const n = P.count, parent = new Int32Array(n).map((_, i) => i);
const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
const weld = new Map();
for (let i = 0; i < n; i++) {
    const k = `${P.getX(i).toFixed(3)},${P.getY(i).toFixed(3)},${P.getZ(i).toFixed(3)}`;
    if (weld.has(k)) parent[find(i)] = find(weld.get(k)); else weld.set(k, i);
}
for (let t = 0; t < I.length; t += 3) { parent[find(I[t + 1])] = find(I[t]); parent[find(I[t + 2])] = find(I[t]); }
const islands = new Map();
const v = new THREE.Vector3();
for (let t = 0; t < I.length; t += 3) {
    const r = find(I[t]);
    if (!islands.has(r)) islands.set(r, { tris: [], box: new THREE.Box3() });
    const e = islands.get(r);
    e.tris.push(t);
    for (let k = 0; k < 3; k++) e.box.expandByPoint(v.fromBufferAttribute(P, I[t + k]));
}
const all = [...islands.values()];
const whole = new THREE.Box3(); all.forEach((e) => whole.union(e.box));

// Tyres: round in Y/Z (the car's length is along Z), ~a third of the car's height, touching the ground.
const size = (b) => b.getSize(new THREE.Vector3()), centre = (b) => b.getCenter(new THREE.Vector3());
const tyres = all.filter((e) => {
    const s = size(e.box);
    return Math.abs(s.y - s.z) < 0.05 * s.y && s.y > 0.25 * size(whole).y && s.x < s.y * 0.7
        && e.box.min.y < whole.min.y + 0.02 * size(whole).y;
});
if (tyres.length !== 4) throw new Error(`expected 4 tyres, found ${tyres.length}`);
// Parts of a wheel: islands centred on the tyre's axle and no bigger than the tyre (rims, caps, bolts).
const wheelOf = new Map();
for (const e of all) {
    if (tyres.includes(e)) { wheelOf.set(e, e); continue; }
    const c = centre(e.box), s = size(e.box);
    for (const t of tyres) {
        const tc = centre(t.box), ts = size(t.box);
        if (Math.hypot(c.y - tc.y, c.z - tc.z) < ts.y * 0.12 && s.y <= ts.y * 1.02 && s.z <= ts.z * 1.02 && s.x <= ts.x * 1.5
            && Math.abs(c.x - tc.x) < ts.x * 0.5 + s.x * 0.5) { wheelOf.set(e, t); break; }
    }
}

// Final frame: metres (the source is in centimetres), centred in X/Z, wheels on y = 0.
// The front is the short-overhang end at −Z; the game turns it round using the wheel_F names.
const S = 0.01, cx = centre(whole).x, cz = centre(whole).z, y0 = whole.min.y;
const tcz = tyres.map((t) => centre(t.box).z);
const midZ = (Math.min(...tcz) + Math.max(...tcz)) / 2;
const frontIsLowZ = (Math.min(...tcz) - whole.min.z) < (whole.max.z - Math.max(...tcz));
const wheelName = (t) => {
    const c = centre(t.box);
    const front = frontIsLowZ ? c.z < midZ : c.z > midZ;
    // Car faces −Z here when frontIsLowZ: its left is +X. (Only F/B matters to the game.)
    const left = frontIsLowZ ? c.x > cx : c.x < cx;
    return `wheel_${front ? 'F' : 'B'}${left ? 'L' : 'R'}`;
};

// ---- gather triangles into parts ----
const parts = new Map(); // name → triangle start indices
const add = (name, t) => { if (!parts.has(name)) parts.set(name, []); parts.get(name).push(t); };
let glassTris = 0;
for (const e of all) {
    const tyre = wheelOf.get(e);
    for (const t of e.tris) {
        if (tyre) { add(wheelName(tyre), t); continue; }
        let u = 0, w = 0;
        for (let k = 0; k < 3; k++) { u += UV.getX(I[t + k]) / 3; w += UV.getY(I[t + k]) / 3; }
        if (alphaAt(u, w) < 200) { add('glass', t); glassTris++; } else add('body', t);
    }
}

// ---- per part: compact vertices, optional simplification ----
await MeshoptSimplifier.ready;
function build(tris, keep) {
    const map = new Map(), pos = [], nor = [], uv = [], idx = [];
    for (const t of tris) for (let k = 0; k < 3; k++) {
        const i = I[t + k];
        let j = map.get(i);
        if (j === undefined) {
            j = pos.length / 3; map.set(i, j);
            pos.push((P.getX(i) - cx) * S, (P.getY(i) - y0) * S, (P.getZ(i) - cz) * S);
            nor.push(N.getX(i), N.getY(i), N.getZ(i));
            uv.push(UV.getX(i), UV.getY(i));
        }
        idx.push(j);
    }
    let index = new Uint32Array(idx);
    if (keep < 1 && tris.length > 200) {
        const target = Math.floor(index.length * keep / 3) * 3;
        const [out] = MeshoptSimplifier.simplify(index, new Float32Array(pos), 3, target, 0.004, ['LockBorder']);
        index = out;
    }
    return { pos: new Float32Array(pos), nor: new Float32Array(nor), uv: new Float32Array(uv), index };
}

// ---- write the glb ----
const chunks = [], views = [], accessors = [];
let offset = 0;
const view = (data, target) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - bytes.length % 4) % 4;
    chunks.push(bytes, Buffer.alloc(pad));
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(target ? { target } : {}) });
    offset += bytes.length + pad;
    return views.length - 1;
};
const accessor = (data, type, componentType, extra = {}) => {
    const count = data.length / { SCALAR: 1, VEC2: 2, VEC3: 3 }[type];
    accessors.push({ bufferView: view(data, componentType === 5125 ? 34963 : 34962), componentType, count, type, ...extra });
    return accessors.length - 1;
};
const images = ['color', 'orm', 'normal', 'emissive'].map((k) => ({ mimeType: 'image/jpeg', bufferView: view(tex[k]) }));
const T = { color: 0, orm: 1, normal: 2, emissive: 3 };
const materials = [
    {
        name: 'Body', doubleSided: true,
        pbrMetallicRoughness: { baseColorTexture: { index: T.color }, metallicRoughnessTexture: { index: T.orm } },
        occlusionTexture: { index: T.orm }, normalTexture: { index: T.normal },
        emissiveTexture: { index: T.emissive }, emissiveFactor: [1, 1, 1],
    },
    {
        name: 'Glass', doubleSided: true, alphaMode: 'BLEND',
        pbrMetallicRoughness: { baseColorTexture: { index: T.color }, baseColorFactor: [0.55, 0.6, 0.62, 0.55], metallicFactor: 0.1, roughnessFactor: 0.25 },
    },
];
const meshes = [], nodes = [];
const report = [];
for (const [name, tris] of [...parts].sort(([a], [b]) => a.localeCompare(b))) {
    const isWheel = name.startsWith('wheel_');
    const g = build(tris, name === 'glass' ? 1 : KEEP);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < g.pos.length; i++) { min[i % 3] = Math.min(min[i % 3], g.pos[i]); max[i % 3] = Math.max(max[i % 3], g.pos[i]); }
    const prim = {
        attributes: {
            POSITION: accessor(g.pos, 'VEC3', 5126, { min, max }),
            NORMAL: accessor(g.nor, 'VEC3', 5126),
            TEXCOORD_0: accessor(g.uv, 'VEC2', 5126),
        },
        indices: accessor(g.index, 'SCALAR', 5125),
        material: name === 'glass' ? 1 : 0,
    };
    meshes.push({ name, primitives: [prim] });
    nodes.push({ name, mesh: meshes.length - 1 });
    report.push(`${name.padEnd(9)} ${String(tris.length).padStart(6)} → ${String(g.index.length / 3).padStart(6)} tris${isWheel ? '' : ''}`);
}
const binary = Buffer.concat(chunks);
const out = {
    asset: { version: '2.0', generator: 'scripts/build-volga.mjs', copyright: 'Old Car post-apocaluptic by KIFIR (CC-BY-4.0)' },
    scene: 0, scenes: [{ name: 'Volga', nodes: [nodes.length] }],
    nodes: [...nodes, { name: 'Volga', children: nodes.map((_, i) => i) }],
    meshes, materials,
    textures: images.map((_, i) => ({ sampler: 0, source: i })),
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    images, accessors, bufferViews: views, buffers: [{ byteLength: binary.length }],
};
const outJson = Buffer.from(JSON.stringify(out));
const outJc = Buffer.concat([outJson, Buffer.alloc((4 - outJson.length % 4) % 4, 0x20)]);
const outHead = Buffer.alloc(12);
outHead.write('glTF', 0); outHead.writeUInt32LE(2, 4); outHead.writeUInt32LE(12 + 8 + outJc.length + 8 + binary.length, 8);
const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.write(type, 4); return b; };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.concat([outHead, ch(outJc.length, 'JSON'), outJc, ch(binary.length, 'BIN\0'), binary]));
fs.rmSync(TMP, { recursive: true, force: true });

console.log(report.join('\n'));
console.log(`size ${size(whole).toArray().map((x) => (x * S).toFixed(2)).join(' × ')} m, front at ${frontIsLowZ ? '−Z' : '+Z'}, glass tris ${glassTris}`);
console.log(`wrote ${OUT}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);

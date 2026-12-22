/**
 * Makes the heavy wrecked car light enough to stand about the roads in numbers:
 * 24 MB / 98,000 triangles → a few hundred KB / ~7,000 triangles. Also swaps its
 * KHR_materials_pbrSpecularGlossiness materials (dropped by three.js, so the car came out
 * untextured) for ordinary ones with the same colour texture.
 *
 *   node scripts/build-wreck.mjs [input.glb] [output.glb] [triangles]     (needs python3 + Pillow)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Matrix3, Matrix4, Object3D, Vector3 } from 'three';
import { MeshoptSimplifier } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';

const [input = 'assets/models/vehicles/wrecked_car.glb', output = 'public/models/environment/wrecked_car.glb', target = '7000'] = process.argv.slice(2);
const TEXTURE = 1024;
await MeshoptSimplifier.ready;

const file = fs.readFileSync(input), jsonLength = file.readUInt32LE(12);
const gltf = JSON.parse(file.toString('utf8', 20, 20 + jsonLength)), bin = 20 + jsonLength + 8;
const TYPES = { 5121: [Uint8Array, 1], 5123: [Uint16Array, 2], 5125: [Uint32Array, 4], 5126: [Float32Array, 4] };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
function read(i) {
    const a = gltf.accessors[i], view = gltf.bufferViews[a.bufferView], n = SIZE[a.type], [T, bytes] = TYPES[a.componentType];
    const stride = view.byteStride ?? n * bytes, out = new T(a.count * n), start = bin + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    for (let v = 0; v < a.count; v++) out.set(new T(file.buffer.slice(file.byteOffset + start + v * stride, file.byteOffset + start + v * stride + n * bytes)), v * n);
    return out;
}

// Everything in one space, gathered per material.
const groups = new Map();
(function walk(list, parent) {
    for (const i of list) {
        const node = gltf.nodes[i], o = new Object3D();
        if (node.matrix) o.matrix.fromArray(node.matrix);
        else { o.position.fromArray(node.translation ?? [0, 0, 0]); o.quaternion.fromArray(node.rotation ?? [0, 0, 0, 1]); o.scale.fromArray(node.scale ?? [1, 1, 1]); o.updateMatrix(); }
        const world = new Matrix4().multiplyMatrices(parent, o.matrix), nm = new Matrix3().getNormalMatrix(world), v = new Vector3();
        if (node.mesh !== undefined) for (const p of gltf.meshes[node.mesh].primitives) {
            const g = groups.get(p.material) ?? { pos: [], nor: [], uv: [], idx: [] };
            groups.set(p.material, g);
            const base = g.pos.length / 3, pos = read(p.attributes.POSITION), nor = read(p.attributes.NORMAL), uv = read(p.attributes.TEXCOORD_0);
            for (let k = 0; k < pos.length; k += 3) {
                g.pos.push(...v.fromArray(pos, k).applyMatrix4(world));
                g.nor.push(...v.fromArray(nor, k).applyMatrix3(nm).normalize());
            }
            for (const c of uv) g.uv.push(c);
            for (const c of read(p.indices)) g.idx.push(base + c);
        }
        walk(node.children ?? [], world);
    }
})(gltf.scenes[gltf.scene ?? 0].nodes, new Matrix4());

const before = [...groups.values()].reduce((n, g) => n + g.idx.length / 3, 0);
const chunks = [], views = [], accessors = [], images = [], materials = [], primitives = [];
let offset = 0, after = 0;
const addView = (bytes, kind) => {
    const pad = (4 - (offset % 4)) % 4; chunks.push(Buffer.alloc(pad)); offset += pad;
    views.push({ buffer: 0, byteOffset: offset, byteLength: bytes.length, ...(kind && { target: kind }) });
    chunks.push(bytes); offset += bytes.length; return views.length - 1;
};
const addAccessor = (array, type, componentType, kind, extra = {}) => {
    accessors.push({ bufferView: addView(Buffer.from(array.buffer, array.byteOffset, array.byteLength), kind), componentType, count: array.length / SIZE[type], type, ...extra });
    return accessors.length - 1;
};
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wreck-'));
for (const [m, g] of groups) {
    const material = gltf.materials[m], spec = material.extensions?.KHR_materials_pbrSpecularGlossiness, info = spec?.diffuseTexture ?? material.pbrMetallicRoughness?.baseColorTexture;
    const want = Math.max(60, Math.round((Number(target) * g.idx.length) / 3 / before)) * 3;
    const pos = new Float32Array(g.pos), span = [0, 1, 2].map((a) => { let lo = Infinity, hi = -Infinity; for (let i = a; i < pos.length; i += 3) { lo = Math.min(lo, pos[i]); hi = Math.max(hi, pos[i]); } return [lo, hi]; });
    // Sloppy as a fallback: torn metal is many loose pieces, which the careful simplifier keeps.
    let [idx] = MeshoptSimplifier.simplify(new Uint32Array(g.idx), pos, 3, want, 0.05, ['Prune']);
    if (idx.length > want * 1.6) [idx] = MeshoptSimplifier.simplifySloppy(new Uint32Array(g.idx), pos, 3, null, want, 0.2);
    const map = new Map(), P = [], N = [], U = [], I = [];
    for (const i of idx) {
        if (!map.has(i)) { map.set(i, map.size); P.push(...pos.subarray(i * 3, i * 3 + 3)); N.push(...g.nor.slice(i * 3, i * 3 + 3)); U.push(...g.uv.slice(i * 2, i * 2 + 2)); }
        I.push(map.get(i));
    }
    after += I.length / 3;
    console.log(`material ${m} (${material.alphaMode ?? 'OPAQUE'}): ${g.idx.length / 3} → ${I.length / 3} triangles, colour uv${info?.texCoord ?? 0}`);
    let texture;
    if (info) {
        const image = gltf.images[gltf.textures[info.index].source], view = gltf.bufferViews[image.bufferView];
        const alpha = material.alphaMode === 'BLEND', from = path.join(tmp, `${m}.png`), to = path.join(tmp, `${m}.${alpha ? 'out.png' : 'jpg'}`);
        fs.writeFileSync(from, file.subarray(bin + view.byteOffset, bin + view.byteOffset + view.byteLength));
        execFileSync('python3', ['-I', '-c', 'import sys;from PIL import Image;i=Image.open(sys.argv[1]);i=i.convert("RGBA" if sys.argv[4]=="1" else "RGB");s=int(sys.argv[3]);i.thumbnail((s,s));i.save(sys.argv[2],**({} if sys.argv[4]=="1" else {"quality":86}))', from, to, String(alpha ? TEXTURE / 4 : TEXTURE), alpha ? '1' : '0']);
        images.push({ bufferView: addView(fs.readFileSync(to)), mimeType: alpha ? 'image/png' : 'image/jpeg' });
        texture = images.length - 1;
    }
    materials.push({ name: `wreck_${m}`, doubleSided: true, ...(material.alphaMode && { alphaMode: material.alphaMode }),
        pbrMetallicRoughness: { baseColorFactor: spec?.diffuseFactor ?? [1, 1, 1, 1], ...(texture !== undefined && { baseColorTexture: { index: texture } }), metallicFactor: 0.1, roughnessFactor: 0.85 } });
    primitives.push({ material: materials.length - 1, mode: 4, indices: addAccessor(new Uint32Array(I), 'SCALAR', 5125, 34963), attributes: {
        POSITION: addAccessor(new Float32Array(P), 'VEC3', 5126, 34962, { min: span.map((s) => s[0]), max: span.map((s) => s[1]) }),
        NORMAL: addAccessor(new Float32Array(N), 'VEC3', 5126, 34962), TEXCOORD_0: addAccessor(new Float32Array(U), 'VEC2', 5126, 34962) } });
}
fs.rmSync(tmp, { recursive: true });
chunks.push(Buffer.alloc((4 - (offset % 4)) % 4)); const body = Buffer.concat(chunks);
let json = Buffer.from(JSON.stringify({ asset: { ...gltf.asset, generator: 'build-wreck.mjs' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: 'WreckedCar' }], meshes: [{ primitives }],
    materials, textures: images.map((_, i) => ({ source: i })), images, accessors, bufferViews: views, buffers: [{ byteLength: body.length }] }));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const head = (n, t) => { const b = Buffer.alloc(8); b.writeUInt32LE(n, 0); b.writeUInt32LE(t, 4); return b; };
const top = Buffer.alloc(12); top.writeUInt32LE(0x46546c67, 0); top.writeUInt32LE(2, 4); top.writeUInt32LE(12 + 8 + json.length + 8 + body.length, 8);
fs.writeFileSync(output, Buffer.concat([top, head(json.length, 0x4e4f534a), json, head(body.length, 0x004e4942), body]));
console.log(`${before} → ${after} triangles, ${(fs.statSync(output).size / 1024).toFixed(0)} KB`);

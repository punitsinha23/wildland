/**
 * Builds public/models/firstaid.glb (the first-aid pickup) from first_aid.glb in assets/models:
 * "First aid" by Krystian, CC-BY-NC-4.0 (non-commercial use only!).
 *
 * - stood on its edge, leaning back a little, so the red cross on the lid shows as it spins;
 * - textures shrunk to 512 px JPEGs; a faint glow of its own colour so it reads at night.
 *
 *   node scripts/build-firstaid.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SRC = 'assets/models/props/first_aid.glb', OUT = 'public/models/firstaid.glb', SIZE = 512, LEAN = -0.2;
const raw = fs.readFileSync(SRC);
const jsonLength = raw.readUInt32LE(12);
const j = JSON.parse(raw.toString('utf8', 20, 20 + jsonLength));
const bin = raw.subarray(28 + jsonLength);
const view = (i) => { const v = j.bufferViews[i]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };

// Textures: colour, occlusion/roughness/metal, normal (the specular one isn't worth its size).
const m = j.materials[0], pbr = m.pbrMetallicRoughness;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'firstaid-'));
const jpegs = [pbr.baseColorTexture, pbr.metallicRoughnessTexture, m.normalTexture].map((t, k) => {
    const from = path.join(tmp, `${k}.src`), to = path.join(tmp, `${k}.jpg`);
    fs.writeFileSync(from, view(j.images[j.textures[t.index].source].bufferView));
    execFileSync('python3', ['-I', '-c', `import sys
from PIL import Image
Image.open(sys.argv[1]).convert('RGB').resize((${SIZE},) * 2, Image.LANCZOS).save(sys.argv[2], quality=86)`, from, to]);
    return fs.readFileSync(to);
});
fs.rmSync(tmp, { recursive: true });

// Geometry bytes as they are (tangents dropped), then the images.
const chunks = [], bufferViews = [], accessors = [];
let length = 0;
const addView = (bytes, extra = {}) => {
    const pad = (4 - (length % 4)) % 4;
    chunks.push(Buffer.alloc(pad), bytes);
    length += pad;
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, ...extra });
    length += bytes.length;
    return bufferViews.length - 1;
};
const BYTES = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }, COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3 };
const addAccessor = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView], size = BYTES[a.componentType] * COUNT[a.type], stride = v.byteStride ?? size;
    const from = view(a.bufferView).subarray(a.byteOffset ?? 0), out = Buffer.alloc(size * a.count);
    for (let n = 0; n < a.count; n++) from.copy(out, n * size, n * stride, n * stride + size);
    accessors.push({ ...a, bufferView: addView(out), byteOffset: 0 });
    return accessors.length - 1;
};
const p = j.meshes[0].primitives[0];
const attributes = Object.fromEntries(['POSITION', 'NORMAL', 'TEXCOORD_0'].map((k) => [k, addAccessor(p.attributes[k])]));
const indices = addAccessor(p.indices);
const images = jpegs.map((b) => ({ bufferView: addView(b), mimeType: 'image/jpeg' }));

const out = {
    asset: { version: '2.0', generator: 'build-firstaid.mjs', extras: j.asset.extras },
    scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'FirstAid', rotation: [0, -Math.sin(LEAN / 2), Math.cos(LEAN / 2), 0] /* turned the right way up, then leaning */ }],
    meshes: [{ primitives: [{ attributes, indices, material: 0 }] }],
    materials: [{
        pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicRoughnessTexture: { index: 1 } },
        occlusionTexture: { index: 1 }, normalTexture: { index: 2 },
        emissiveTexture: { index: 0 }, emissiveFactor: [0.3, 0.3, 0.3], doubleSided: true,
    }],
    textures: images.map((_, source) => ({ source, sampler: 0 })), samplers: [{ magFilter: 9729, minFilter: 9987 }],
    images, accessors, bufferViews, buffers: [{ byteLength: length }],
};
const pad4 = (b, fill) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
const json = pad4(Buffer.from(JSON.stringify(out)), 0x20), body = pad4(Buffer.concat(chunks), 0);
const header = Buffer.alloc(20), binHeader = Buffer.alloc(8);
header.write('glTF', 0, 'latin1'); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + json.length + body.length, 8);
header.writeUInt32LE(json.length, 12); header.write('JSON', 16, 'latin1');
binHeader.writeUInt32LE(body.length, 0); binHeader.write('BIN\0', 4, 'latin1');
fs.writeFileSync(OUT, Buffer.concat([header, json, binHeader, body]));
console.log(`${OUT}: ${accessors[indices].count / 3} triangles, ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB`);

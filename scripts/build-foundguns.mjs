/**
 * Packs the weapons you can find in the world from the weapons pack into public/models/hands/found.glb,
 * and draws their outlines for the HUD (public/images/guns/<id>.webp).
 *
 * Each gun becomes one mesh node named after its id: metres, +Z out of the muzzle, +Y up, with the
 * middle of the grip (where the right hand goes) at the origin. Textures become 512 px JPEGs.
 *
 *   node scripts/build-foundguns.mjs [weapons pack folder]      (needs python3 + Pillow)
 * What's in it, and where the hands go: src/config/FoundWeapons.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { FoundWeapons } from '../src/config/FoundWeapons.ts';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const PACK = process.argv[2] ?? 'assets/models/weapons/weapons-pack';
const OUT = 'public/models/hands/found.glb', ART = 'public/images/guns';

THREE.TextureLoader.prototype.load = () => new THREE.Texture(); // Node can't decode images; not needed here
const b = fs.readFileSync(path.join(PACK, 'source/Weapons Pack.fbx'));
const pack = new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), '');
pack.updateMatrixWorld(true);

const chunks = [], bufferViews = [], accessors = [];
let size = 0;
const view = (bytes, target) => {
    const pad = (4 - size % 4) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes); size += bytes.length;
    return bufferViews.length - 1;
};
const accessor = (array, componentType, type, count, target, extra = {}) => {
    accessors.push({ bufferView: view(Buffer.from(array.buffer, array.byteOffset, array.byteLength), target), componentType, type, count, ...extra });
    return accessors.length - 1;
};
const python = (code, ...args) => execFileSync('python3', ['-I', '-c', code, ...args]);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guns-'));
fs.mkdirSync(ART, { recursive: true });
const nodes = [], meshes = [], materials = [], textures = [], images = [];
for (const [id, spec] of Object.entries(FoundWeapons)) {
    const source = pack.getObjectByName(spec.mesh);
    if (!source) throw new Error(`no "${spec.mesh}" in the pack`);
    let g = source.geometry.clone().applyMatrix4(source.matrixWorld);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    g.computeBoundingBox();
    const { min, max } = g.boundingBox;
    // Its middle, side to side: of the barrel (things stick out further back), or of the whole thing.
    const at = g.attributes.position, tip = [Infinity, -Infinity];
    for (let i = 0; i < at.count; i++) if (spec.kind === 'melee' || at.getX(i) < min.x + 4) { tip[0] = Math.min(tip[0], at.getZ(i)); tip[1] = Math.max(tip[1], at.getZ(i)); }
    g.translate(-min.x - spec.grip[0], -min.y - spec.grip[1], -(tip[0] + tip[1]) / 2);
    // The pack's muzzles point along −X: turn them to +Z, centimetres → metres.
    g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(1, 0, 0)));
    g.scale(0.01, 0.01, 0.01);
    g = mergeVertices(g, 1e-5);
    g.computeBoundingBox();
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setY(i, 1 - uv.getY(i)); // glTF counts from the top
    const n = g.attributes.position.count, index = n < 65536 ? Uint16Array.from(g.index.array) : Uint32Array.from(g.index.array);
    const box = g.boundingBox;
    const jpg = path.join(tmp, `${id}.jpg`);
    python('import sys\nfrom PIL import Image\nImage.open(sys.argv[1]).convert("RGB").resize((512, 512), Image.LANCZOS).save(sys.argv[2], quality=82)', path.join(PACK, 'textures', spec.texture), jpg);
    images.push({ bufferView: view(fs.readFileSync(jpg)), mimeType: 'image/jpeg' });
    textures.push({ source: images.length - 1, sampler: 0 });
    materials.push({ name: id, pbrMetallicRoughness: { baseColorTexture: { index: textures.length - 1 }, metallicFactor: 0, roughnessFactor: 0.6 } });
    meshes.push({ name: id, primitives: [{
        attributes: {
            POSITION: accessor(new Float32Array(g.attributes.position.array), 5126, 'VEC3', n, 34962, { min: box.min.toArray(), max: box.max.toArray() }),
            NORMAL: accessor(new Float32Array(g.attributes.normal.array), 5126, 'VEC3', n, 34962),
            TEXCOORD_0: accessor(new Float32Array(uv.array), 5126, 'VEC2', n, 34962),
        },
        indices: accessor(index, n < 65536 ? 5123 : 5125, 'SCALAR', index.length, 34963),
        material: materials.length - 1,
    }] });
    nodes.push({ name: id, mesh: meshes.length - 1 });

    // The outline, muzzle to the left, as white on nothing.
    const p = g.attributes.position, tris = [];
    for (let i = 0; i < index.length; i += 3) tris.push([0, 1, 2].map((k) => [-p.getZ(index[i + k]), p.getY(index[i + k])]));
    fs.writeFileSync(path.join(tmp, 'tris.json'), JSON.stringify(tris));
    python(`import sys, json
from PIL import Image, ImageDraw
t = json.load(open(sys.argv[1])); W, H, K = 414, 132, 4
xs = [p[0] for a in t for p in a]; ys = [p[1] for a in t for p in a]
s = min((W - 6) / (max(xs) - min(xs)), (H - 6) / (max(ys) - min(ys))) * K
ox = (W * K - (max(xs) - min(xs)) * s) / 2; oy = (H * K + (max(ys) - min(ys)) * s) / 2
m = Image.new('L', (W * K, H * K), 0); d = ImageDraw.Draw(m)
for a in t: d.polygon([(ox + (x - min(xs)) * s, oy - (y - min(ys)) * s) for x, y in a], fill=255, outline=255)
m = m.resize((W, H), Image.LANCZOS); im = Image.new('RGBA', (W, H), (255, 255, 255, 0)); im.putalpha(m); im.save(sys.argv[2], lossless=True)`,
    path.join(tmp, 'tris.json'), path.join(ART, `${id}.webp`));
    console.log(id, `${index.length / 3} triangles, muzzle ${box.max.z.toFixed(3)} m ahead, back ${box.min.z.toFixed(3)}, top ${box.max.y.toFixed(3)}`);
}
fs.rmSync(tmp, { recursive: true });
const pad = (buf, fill) => Buffer.concat([buf, Buffer.alloc((4 - buf.length % 4) % 4, fill)]);
const bin = pad(Buffer.concat(chunks), 0);
const json = pad(Buffer.from(JSON.stringify({
    asset: { version: '2.0', generator: 'build-foundguns.mjs' }, scene: 0, scenes: [{ nodes: nodes.map((_, i) => i) }],
    nodes, meshes, materials, textures, images, samplers: [{ magFilter: 9729, minFilter: 9987 }], accessors, bufferViews, buffers: [{ byteLength: bin.length }],
})), 0x20);
const head = Buffer.alloc(20), mid = Buffer.alloc(8);
head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + json.length + bin.length, 8); head.writeUInt32LE(json.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
mid.writeUInt32LE(bin.length, 0); mid.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(OUT, Buffer.concat([head, json, mid, bin]));
console.log(`${OUT}: ${((28 + json.length + bin.length) / 1024).toFixed(0)} KB`);

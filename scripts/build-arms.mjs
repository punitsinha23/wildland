/**
 * Builds the empty first-person hands (public/models/hands/arms.glb) from the download in assets/models:
 * - first-person_arm__hand_-_fingerless_gloves.glb: "First-Person Arm & Hand - Fingerless Gloves" by Exactly, CC-BY-4.0
 *
 * The download is one stiff mesh with both arms in it and no bones. Here:
 * - it is split into two meshes, `left` and `right`, each with its origin at the elbow end and turned
 *   into the camera's frame (−Z ahead, +Y the back of the hand), so the game can swing them separately;
 * - the straight fingers get a relaxed curl, and a morph target `fist` closes the hand for running;
 * - textures are shrunk and re-encoded as JPEG; tangents are dropped.
 *
 *   node scripts/build-arms.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const SRC = 'assets/models/weapons/first-person_arm__hand_-_fingerless_gloves.glb', OUT = 'public/models/hands/arms.glb';
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'arms-'));
const buf = fs.readFileSync(SRC), jl = buf.readUInt32LE(12);
const g = JSON.parse(buf.subarray(20, 20 + jl).toString()), bin = buf.subarray(28 + jl);
const viewOf = (i) => { const v = g.bufferViews[i]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };

const read = (i) => {
    const a = g.accessors[i], src = viewOf(a.bufferView), n = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    const [size, get] = { 5126: [4, 'readFloatLE'], 5125: [4, 'readUInt32LE'], 5123: [2, 'readUInt16LE'] }[a.componentType];
    const step = g.bufferViews[a.bufferView].byteStride ?? size * n, at = a.byteOffset ?? 0;
    return Array.from({ length: a.count }, (_, k) => Array.from({ length: n }, (_, c) => src[get](at + k * step + c * size)));
};
const prim = g.meshes[0].primitives[0];
const P = read(prim.attributes.POSITION), N = read(prim.attributes.NORMAL), UV = read(prim.attributes.TEXCOORD_0), I = read(prim.indices).flat();

// ---- bending the hand. In the download: fingers +z, back of the hand +x, thumbs towards y = 0. ----
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** The knuckles (z), and for each finger (by |y|, the index finger first) how far out it reaches and its middle line (x). */
const KNUCKLE = 0.235;
/** Gaps between the fingers (|y|): index, middle, ring, little. */
const EDGES = [0, 0.28, 0.35, 0.423, 1];
const finger = (p) => { const y = Math.abs(p[1]); return EDGES.findIndex((e, i) => i > 0 && y < e); };
const FINGERS = new Map();
for (const p of P) if (p[2] > 0.33 && Math.abs(p[1]) > 0.19) {
    const f = FINGERS.get(finger(p)) ?? { tip: 0, sum: 0, n: 0 };
    f.tip = Math.max(f.tip, p[2]); f.sum += p[0]; f.n++;
    FINGERS.set(finger(p), f);
}
console.log('fingers:', [...FINGERS].sort((a, b) => a[0] - b[0]).map(([k, f]) => `${k}: tip ${f.tip.toFixed(2)} x ${(f.sum / f.n).toFixed(3)}`).join(', '));

/** Position (and normal) with the three finger joints bent by these angles (degrees) and the thumb folded in by `thumb`. */
function bend(p, n, joints, thumb) {
    const side = Math.sign(p[1]) || 1;
    let [x, y, z] = p, [nx, ny, nz] = n;
    if (Math.abs(y) < 0.222 && z > 0.02 && z < 0.31) {
        // The thumb turns about its root, across the palm and under the fingers.
        const w = smooth(0.222, 0.17, Math.abs(y)), a = (thumb * Math.PI / 180) * w * side;
        const ry = 0.235 * side, rz = 0.1, c = Math.cos(a), s = Math.sin(a);
        [y, z] = [ry + (y - ry) * c + (z - rz) * s, rz - (y - ry) * s + (z - rz) * c];
        [ny, nz] = [ny * c + nz * s, -ny * s + nz * c];
        x += 0.06 * w * thumb / 45; // up against the curled fingers
        return [[x, y, z], [nx, ny, nz]];
    }
    if (z <= KNUCKLE) return [p, n];
    const f = FINGERS.get(finger(p)) ?? [...FINGERS.values()][0], length = f.tip - KNUCKLE, mid = f.sum / f.n;
    const at = [[0, 0.07], [0.42 * length, 0.42 * length + 0.05], [0.7 * length, 0.7 * length + 0.04]];
    const angle = (s) => joints.reduce((sum, deg, k) => sum + deg * smooth(at[k][0], at[k][1], s), 0) * Math.PI / 180;
    // Walk along the finger's middle line, then step off it to the skin.
    const steps = 40, s = z - KNUCKLE, ds = s / steps;
    let cx = mid, cz = KNUCKLE;
    for (let k = 0; k < steps; k++) { const a = angle((k + 0.5) * ds); cx -= Math.sin(a) * ds; cz += Math.cos(a) * ds; }
    const a = angle(s), c = Math.cos(a), sn = Math.sin(a), d = x - mid;
    return [[cx + d * c, y, cz + d * sn], [nx * c - nz * sn, ny, nx * sn + nz * c]];
}

// ---- output ----
const chunks = [], views = [], accessors = [];
let size = 0;
const addView = (bytes, target) => {
    const pad = (4 - size % 4) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...(target ? { target } : {}) });
    chunks.push(bytes); size += bytes.length;
    return views.length - 1;
};
const addFloats = (rows, type) => {
    const out = Buffer.alloc(rows.length * rows[0].length * 4);
    rows.flat().forEach((v, k) => out.writeFloatLE(v, k * 4));
    const ends = (fn) => rows[0].map((_, c) => rows.reduce((m, r) => fn(m, Math.fround(r[c])), fn === Math.min ? Infinity : -Infinity));
    accessors.push({ bufferView: addView(out, 34962), componentType: 5126, count: rows.length, type, min: ends(Math.min), max: ends(Math.max) });
    return accessors.length - 1;
};

const RELAXED = [[22, 24, 14], 12], FIST = [[78, 92, 55], 42];
const meshes = [['left', -1], ['right', 1]].map(([name, side]) => {
    const index = new Map(), tris = [];
    for (let t = 0; t < I.length; t += 3) {
        const tri = [I[t], I[t + 1], I[t + 2]];
        if (Math.sign(P[tri[0]][1]) !== side) continue;
        for (const v of tri) { if (!index.has(v)) index.set(v, index.size); tris.push(index.get(v)); }
    }
    const verts = [...index.keys()];
    const elbow = verts.filter((v) => P[v][2] < -0.45).reduce((m, v) => [m[0] + P[v][0], m[1] + P[v][1], m[2] + 1], [0, 0, 0]);
    const ox = elbow[0] / elbow[2], oy = elbow[1] / elbow[2];
    // Into the camera's frame: right = +y, up = +x, ahead (−Z) = +z.
    const turn = ([x, y, z]) => [y, x, -z], place = ([x, y, z]) => turn([x - ox, y - oy, z + 0.5]);
    const a = verts.map((v) => bend(P[v], N[v], ...RELAXED)), b = verts.map((v) => bend(P[v], N[v], ...FIST));
    const pos = a.map(([p]) => place(p)), nor = a.map(([, n]) => turn(n));
    const minus = (u, v) => u.map((x, i) => x - v[i]);
    const ib = Buffer.alloc(tris.length * 2);
    tris.forEach((v, k) => ib.writeUInt16LE(v, k * 2));
    accessors.push({ bufferView: addView(ib, 34963), componentType: 5123, count: tris.length, type: 'SCALAR' });
    const indices = accessors.length - 1;
    return {
        name, weights: [0], extras: { targetNames: ['fist'] },
        primitives: [{
            mode: 4, material: 0, indices,
            attributes: { POSITION: addFloats(pos, 'VEC3'), NORMAL: addFloats(nor, 'VEC3'), TEXCOORD_0: addFloats(verts.map((v) => UV[v]), 'VEC2') },
            targets: [{
                POSITION: addFloats(b.map(([p], i) => minus(place(p), pos[i])), 'VEC3'),
                NORMAL: addFloats(b.map(([, n], i) => minus(turn(n), nor[i])), 'VEC3'),
            }],
        }],
    };
});

const jpeg = (texture, px) => {
    const a = path.join(TMP, 'in'), b = path.join(TMP, 'out.jpg');
    fs.writeFileSync(a, viewOf(g.images[g.textures[texture.index].source].bufferView));
    execFileSync('python3', ['-I', '-c', `import sys
from PIL import Image
n = int(sys.argv[3])
Image.open(sys.argv[1]).convert('RGB').resize((n, n), Image.LANCZOS).save(sys.argv[2], quality=86)`, a, b, String(px)]);
    return { bufferView: addView(fs.readFileSync(b)), mimeType: 'image/jpeg' };
};
const m = g.materials[0];
const images = [jpeg(m.pbrMetallicRoughness.baseColorTexture, 1024), jpeg(m.normalTexture, 512)];
const json = {
    asset: { version: '2.0', generator: 'scripts/build-arms.mjs', extras: g.asset.extras },
    scene: 0, scenes: [{ nodes: [0, 1] }], nodes: meshes.map((x, i) => ({ name: x.name, mesh: i })), meshes,
    materials: [{ name: 'arms', doubleSided: true, normalTexture: { index: 1 }, pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 } }],
    textures: [{ source: 0, sampler: 0 }, { source: 1, sampler: 0 }], images,
    samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
    accessors, bufferViews: views, buffers: [{ byteLength: size }],
};
const js = Buffer.from(JSON.stringify(json)), jp = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
const bp = Buffer.concat([...chunks, Buffer.alloc((4 - size % 4) % 4)]);
const head = Buffer.alloc(12), h1 = Buffer.alloc(8), h2 = Buffer.alloc(8);
head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jp.length + bp.length, 8);
h1.writeUInt32LE(jp.length, 0); h1.write('JSON', 4);
h2.writeUInt32LE(bp.length, 0); h2.write('BIN\0', 4);
fs.writeFileSync(OUT, Buffer.concat([head, h1, jp, h2, bp]));
fs.rmSync(TMP, { recursive: true });
console.log(`${OUT}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, ${I.length / 3} triangles`);

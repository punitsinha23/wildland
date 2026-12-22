/**
 * Replaces the trees in public/models/vegetation.json with the textured trees from
 *   low_poly_trees_free.glb   ("Low Poly Trees Free" by Nicholas-3D, CC-BY-4.0): 3 trees, bark + leaf cards
 *   tree_low_poly_lowpoly.glb ("Tree low poly lowpoly" by 00amza, CC-BY-4.0): 2 trees, one atlas texture
 * Rocks, logs, stumps, tufts and the bare tree from extract-vegetation.mjs are kept, so run this
 * after that script if you ever rebuild the pack.
 *
 * The leaves are alpha cut-out cards, so (unlike the old vertex-coloured trees) these assets carry
 * UVs and a texture per part: { texture, alpha, positions, uvs, normals? }. Each tree has a bark
 * part (opaque) and a leaf part (alpha-tested). Leaf normals point out from the crown centre, so a
 * canopy shades like one soft round mass instead of a jumble of flat cards.
 *
 *   node scripts/build-trees.mjs
 * Writes public/models/vegetation.json (trees replaced) and public/models/trees/*.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
globalThis.self = globalThis; globalThis.window = globalThis;
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');

const OUT_DIR = 'public/models/trees';
const POS = 8192;  // int16 position scale (models are ≤ ~1.2 units across after normalising)
const UV = 2048;   // int16 uv scale: bark uvs tile up to ±16

/** The glb's JSON and binary chunk, plus a copy with the images stripped (GLTFLoader in Node can't decode them). */
function readGlb(file) {
    const b = fs.readFileSync(file);
    const jl = b.readUInt32LE(12);
    const json = JSON.parse(b.subarray(20, 20 + jl).toString());
    const bin = b.subarray(20 + jl + 8);
    const images = json.images.map((im) => {
        const bv = json.bufferViews[im.bufferView];
        return bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    });
    const stripped = structuredClone(json);
    stripped.images = []; stripped.textures = [];
    for (const m of stripped.materials) {
        delete m.normalTexture;
        if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
    }
    const js = Buffer.from(JSON.stringify(stripped));
    const jc = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
    const rest = b.subarray(20 + jl);
    const head = Buffer.alloc(20);
    head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(20 + jc.length + rest.length, 8);
    head.writeUInt32LE(jc.length, 12); head.write('JSON', 16);
    const glb = Buffer.concat([head, jc, rest]);
    return { json, images, glb: glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) };
}

/**
 * Textures: shrunk, and the fully transparent pixels of leaf images filled with the average leaf
 * colour so mip-mapping doesn't bleed black fringes into the cut-out edges.
 */
function writeTexture(bytes, out, size, bleed) {
    const tmp = `${OUT_DIR}/.src`;
    fs.writeFileSync(tmp, bytes);
    execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image
src, out, size, bleed = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4] == '1'
im = Image.open(src)
im = im.convert('RGBA' if out.endswith('.png') else 'RGB').resize((size, size), Image.LANCZOS)
if bleed:
    px = im.load(); n = 0; acc = [0, 0, 0]
    for y in range(size):
        for x in range(size):
            r, g, b, a = px[x, y]
            if a > 128: acc[0] += r; acc[1] += g; acc[2] += b; n += 1
    avg = tuple(c // max(1, n) for c in acc)
    for y in range(size):
        for x in range(size):
            if px[x, y][3] < 8: px[x, y] = avg + (0,)
im.save(out, optimize=True) if out.endswith('.png') else im.save(out, quality=85)
`, tmp, out, String(size), bleed ? '1' : '0']);
    fs.unlinkSync(tmp);
}

/** One tree: its meshes' triangles in world space, split into parts by a function of (material, mean u). */
function collect(root, partOf) {
    const parts = new Map();
    const v = new THREE.Vector3();
    root.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry, pos = g.attributes.position, uv = g.attributes.uv;
        const idx = g.index ? g.index.array : [...Array(pos.count).keys()];
        for (let t = 0; t < idx.length; t += 3) {
            const tri = [idx[t], idx[t + 1], idx[t + 2]];
            const u = tri.reduce((a, i) => a + uv.getX(i), 0) / 3;
            const key = partOf(o.material.name, u);
            if (!parts.has(key)) parts.set(key, { p: [], uv: [] });
            const part = parts.get(key);
            for (const i of tri) {
                v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
                part.p.push(v.x, v.y, v.z);
                part.uv.push(uv.getX(i), uv.getY(i));
            }
        }
    });
    return parts;
}

const b64 = (typed) => Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength).toString('base64');

/** Normalise one tree (trunk base at the origin, height 1) and pack it. */
function pack(name, parts, textures) {
    const bark = parts.get('bark');
    let minY = Infinity, maxY = -Infinity;
    for (const { p } of parts.values()) for (let i = 1; i < p.length; i += 3) { minY = Math.min(minY, p[i]); maxY = Math.max(maxY, p[i]); }
    // The trunk base: bark vertices in the lowest 4 % of the tree.
    const h = maxY - minY, base = new THREE.Box3();
    for (let i = 0; i < bark.p.length; i += 3) if (bark.p[i + 1] < minY + h * 0.04) base.expandByPoint(new THREE.Vector3(bark.p[i], bark.p[i + 1], bark.p[i + 2]));
    const cx = (base.min.x + base.max.x) / 2, cz = (base.min.z + base.max.z) / 2, s = 1 / h;
    const box = new THREE.Box3();
    const out = [];
    let tris = 0;
    for (const [key, { p, uv }] of parts) {
        const n = p.length / 3;
        const pos = new Int16Array(p.length), uvs = new Int16Array(uv.length);
        const local = new Float32Array(p.length);
        for (let i = 0; i < n; i++) {
            local[i * 3] = (p[i * 3] - cx) * s;
            local[i * 3 + 1] = (p[i * 3 + 1] - minY) * s;
            local[i * 3 + 2] = (p[i * 3 + 2] - cz) * s;
            box.expandByPoint(new THREE.Vector3(local[i * 3], local[i * 3 + 1], local[i * 3 + 2]));
        }
        for (let i = 0; i < p.length; i++) pos[i] = Math.round(local[i] * POS);
        for (let i = 0; i < uv.length; i++) uvs[i] = Math.round(uv[i] * UV);
        const entry = { texture: textures[key], alpha: key === 'leaf', positions: b64(pos), uvs: b64(uvs) };
        if (key === 'leaf') {
            // Normals from the crown centre (squashed a little, so tops face the sky more than the sides).
            const c = new THREE.Box3().setFromArray(local).getCenter(new THREE.Vector3());
            const nrm = new Int8Array(p.length), d = new THREE.Vector3();
            for (let i = 0; i < n; i++) {
                d.set(local[i * 3] - c.x, (local[i * 3 + 1] - c.y) * 1.4 + 0.08, local[i * 3 + 2] - c.z).normalize();
                nrm[i * 3] = Math.round(d.x * 127); nrm[i * 3 + 1] = Math.round(d.y * 127); nrm[i * 3 + 2] = Math.round(d.z * 127);
            }
            entry.normals = b64(nrm);
        }
        out.push(entry);
        tris += n / 3;
    }
    out.sort((a, b) => Number(a.alpha) - Number(b.alpha)); // bark first
    const size = box.getSize(new THREE.Vector3());
    return {
        name, kind: 'tree', tris,
        size: size.toArray().map((x) => +x.toFixed(3)),
        trunkRadius: +(Math.max(base.max.x - base.min.x, base.max.z - base.min.z) * s / 2).toFixed(4),
        parts: out,
    };
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const trees = [];

// Pack A: three trees, each a Bark mesh (tiling bark texture) and a Leaf mesh (cut-out branch cards).
{
    const { json, images, glb } = readGlb('assets/models/nature/low_poly_trees_free.glb');
    const img = (mat) => images[json.textures[json.materials.find((m) => m.name === mat).pbrMetallicRoughness.baseColorTexture.index].source];
    writeTexture(img('Bark'), `${OUT_DIR}/bark-a.jpg`, 256, false);
    writeTexture(img('Leaf'), `${OUT_DIR}/leaves-a.png`, 512, true);
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    gltf.scene.updateMatrixWorld(true);
    const roots = [];
    gltf.scene.traverse((o) => { if (o.isMesh && !roots.includes(o.parent)) roots.push(o.parent); });
    for (const r of roots) trees.push(pack(`tree_${trees.length}`, collect(r, (m) => (m === 'Bark' ? 'bark' : 'leaf')),
        { bark: 'trees/bark-a.jpg', leaf: 'trees/leaves-a.png' }));
}

// Pack B: two trees in one atlas; bark is the right-hand strip of the texture (u ≥ 0.65).
{
    const { images, glb } = readGlb('assets/models/nature/tree_low_poly_lowpoly.glb');
    writeTexture(images[0], `${OUT_DIR}/tree-b.png`, 256, true);
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    gltf.scene.updateMatrixWorld(true);
    const meshes = [];
    gltf.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const m of meshes) trees.push(pack(`tree_${trees.length}`, collect(m, (_, u) => (u >= 0.65 ? 'bark' : 'leaf')),
        { bark: 'trees/tree-b.png', leaf: 'trees/tree-b.png' }));
}

const file = 'public/models/vegetation.json';
const veg = JSON.parse(fs.readFileSync(file, 'utf8'));
veg.assets = [...veg.assets.filter((a) => a.kind !== 'tree' && a.kind !== 'conifer'), ...trees];
veg.uvScale = 1 / UV;
veg.source = 'low_poly_tree_pack.glb (props), low_poly_trees_free.glb + tree_low_poly_lowpoly.glb (trees)';
const text = JSON.stringify(veg);
fs.writeFileSync(file, text);
for (const t of trees) console.log(t.name.padEnd(8), `tris ${String(t.tris).padStart(4)}  size ${t.size.join(' × ')}  trunkR ${t.trunkRadius}`);
console.log(`wrote ${file}: ${veg.assets.length} assets, ${(text.length / 1024).toFixed(0)} KB`);

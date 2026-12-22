/**
 * Turns the Sketchfab building packs into files the game can draw with instancing:
 *
 *   public/models/buildings/buildings.json   per model: size, collision boxes, parts (texture + offsets into the .bin)
 *   public/models/buildings/buildings.bin    positions, normals, UVs, indices
 *   public/models/buildings/*.jpg            the textures, shrunk
 *
 * Two packs, both CC-BY-4.0 (credited in src/config/Credits.ts):
 *  - rural_buildings_set_-_low_poly_models.glb: 20 separate buildings, already in metres.
 *    Each texture repeats over the walls (UVs past 0..1), so textures stay separate (no atlas).
 *  - low_poly_city_v2.glb: a whole suburb merged into ONE mesh on a 1-unit lot grid. It is cut
 *    into lots (houses that touch each other), duplicates are dropped, and it is scaled so a lot
 *    is SUBURB_SCALE metres. The road network and the ground plane are left out: the game
 *    draws its own streets.
 *
 * Every model stands on y = 0, centred in x/z. UVs keep the glTF convention (v down), so the
 * game loads the textures with flipY = false. Needs Python 3 with Pillow (PIL) for the textures.
 *
 *   node scripts/build-buildings.mjs [folder with the .glb files, default: the project root]
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

globalThis.self = globalThis;
globalThis.window = globalThis;
const THREE = await import('three');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { mergeGeometries } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');

const RURAL_FILE = 'assets/models/buildings/rural_buildings_set_-_low_poly_models.glb';
const SUBURB_FILE = 'assets/models/buildings/low_poly_city_v2.glb';
/** Metres per suburb grid unit (one lot): houses come out ~9 m tall. */
const SUBURB_SCALE = 20;
/** Longest side of a rural texture after shrinking (px). Sources are 2048. */
const RURAL_TEXTURE_MAX = 1024;
/** The suburb texture is an atlas of the whole town: keep its full size. */
const SUBURB_TEXTURE_MAX = 2048;
/**
 * Suburb colliders come from a height grid of each lot (cells of COLLIDER_CELL m): cells where
 * the model is at least COLLIDER_MIN_TOP tall are house, and each patch of them gets one box.
 * Lawns, fences and garden walls stay drivable. (Houses are 4–9 m; some are joined to their
 * lot's base, so "which pieces touch" can't tell a house from its garden.)
 */
const COLLIDER_CELL = 1;
const COLLIDER_MIN_TOP = 3;
/**
 * Suburb road network: triangles whose top is this low (m, after scaling) are ground (roads 0 m,
 * kerbs 0.2 m, low garden walls 1 m) and are left out; house walls (3–5 m) stay.
 */
const GROUND_CUT = 1.2;

const srcDir = path.resolve(process.argv[2] ?? '.');
const outDir = path.resolve('public/models/buildings');
fs.mkdirSync(outDir, { recursive: true });

// --- reading a .glb without its images (GLTFLoader can't decode them in Node) ---------------

function readGlb(file) {
    const b = fs.readFileSync(file);
    const jsonLength = b.readUInt32LE(12);
    const json = JSON.parse(b.toString('utf8', 20, 20 + jsonLength));
    const binStart = 20 + jsonLength + 8;
    const bin = b.subarray(binStart, binStart + b.readUInt32LE(20 + jsonLength));
    return { b, json, jsonLength, bin };
}

/** Bytes of image `i` in the .glb. */
function imageBytes({ json, bin }, i) {
    const view = json.bufferViews[json.images[i].bufferView];
    const start = view.byteOffset ?? 0;
    return { bytes: bin.subarray(start, start + view.byteLength), mime: json.images[i].mimeType };
}

/** Material name → index of its base-colour image (metal-rough or the old spec-gloss extension). */
function baseColourImages(json) {
    const out = new Map();
    for (const m of json.materials ?? []) {
        const t = m.pbrMetallicRoughness?.baseColorTexture ?? m.extensions?.KHR_materials_pbrSpecularGlossiness?.diffuseTexture;
        if (t) out.set(m.name, json.textures[t.index].source);
    }
    return out;
}

/** Parse the scene with images, textures and material extensions removed. */
async function loadScene(glb) {
    const j = structuredClone(glb.json);
    j.images = [];
    j.textures = [];
    j.samplers = [];
    for (const m of j.materials ?? []) {
        delete m.extensions;
        if (m.pbrMetallicRoughness) { delete m.pbrMetallicRoughness.baseColorTexture; delete m.pbrMetallicRoughness.metallicRoughnessTexture; }
        delete m.normalTexture; delete m.occlusionTexture; delete m.emissiveTexture;
    }
    j.extensionsUsed = [];
    j.extensionsRequired = [];
    const text = Buffer.from(JSON.stringify(j));
    const jsonChunk = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 0x20)]);
    const rest = glb.b.subarray(20 + glb.jsonLength);
    const head = Buffer.alloc(20);
    head.write('glTF', 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(20 + jsonChunk.length + rest.length, 8);
    head.writeUInt32LE(jsonChunk.length, 12);
    head.write('JSON', 16);
    const all = Buffer.concat([head, jsonChunk, rest]);
    const gltf = await new GLTFLoader().parseAsync(all.buffer.slice(all.byteOffset, all.byteOffset + all.byteLength), '');
    gltf.scene.updateMatrixWorld(true);
    return gltf.scene;
}

// --- textures ------------------------------------------------------------------------------

const textures = [];
const textureByKey = new Map();
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-buildings-'));

/** Shrink image `i` of `glb` into public/models/buildings/<name>.jpg once; its index in `textures`. */
function texture(glb, i, name, maxSize) {
    const key = `${name}:${i}`;
    if (textureByKey.has(key)) return textureByKey.get(key);
    const { bytes, mime } = imageBytes(glb, i);
    const src = path.join(tmp, `${name}-${i}.${mime === 'image/png' ? 'png' : 'jpg'}`);
    fs.writeFileSync(src, bytes);
    const file = `${name}-${textures.length}.jpg`;
    execFileSync('python3', ['-c', `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
k = min(1, int(sys.argv[3]) / max(im.size))
if k < 1: im = im.resize((max(1, round(im.width * k)), max(1, round(im.height * k))), Image.LANCZOS)
im.save(sys.argv[2], 'JPEG', quality=82, optimize=True, progressive=True)
`, src, path.join(outDir, file), String(maxSize)], { stdio: 'inherit' });
    textures.push(file);
    textureByKey.set(key, textures.length - 1);
    return textures.length - 1;
}

// --- output buffer -------------------------------------------------------------------------

const chunks = [];
let offset = 0;
const add = (typed) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); offset += pad; }
    chunks.push(new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength));
    const e = { offset, length: typed.length, type: typed.constructor.name };
    offset += typed.byteLength;
    return e;
};

const models = {};
const round3 = (v) => +v.toFixed(3);

/**
 * Store one model. `parts`: [{ texture, geometry }] already in model space (metres, any
 * position); `colliders`: Box3[] in the same space. Centres it in x/z and stands it on y = 0.
 */
function addModel(name, set, parts, colliders) {
    const box = new THREE.Box3();
    for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    const centre = box.getCenter(new THREE.Vector3());
    const move = new THREE.Matrix4().makeTranslation(-centre.x, -box.min.y, -centre.z);
    let triangles = 0;
    const outParts = parts.map(({ texture: tex, geometry: g }) => {
        g.applyMatrix4(move);
        g.normalizeNormals();
        triangles += g.index.count / 3;
        return {
            texture: tex,
            position: add(new Float32Array(g.attributes.position.array)),
            normal: add(new Float32Array(g.attributes.normal.array)),
            uv: add(new Float32Array(g.attributes.uv.array)),
            index: add(g.attributes.position.count < 65536 ? new Uint16Array(g.index.array) : new Uint32Array(g.index.array)),
        };
    });
    const size = box.getSize(new THREE.Vector3());
    models[name] = {
        set,
        triangles,
        size: size.toArray().map(round3),
        colliders: colliders.map((c) => c.clone().applyMatrix4(move)).map((c) => ({ min: c.min.toArray().map(round3), max: c.max.toArray().map(round3) })),
        parts: outParts,
    };
    console.log(`${name.padEnd(22)} ${String(triangles).padStart(5)} tris  ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} m  ${parts.length} part(s), ${colliders.length} collider(s)`);
}

/** Boxes around the tall parts of `geom` (see COLLIDER_CELL), standing on y = 0. */
function heightGridColliders(geom) {
    geom.computeBoundingBox();
    const bb = geom.boundingBox, cell = COLLIDER_CELL;
    const nx = Math.ceil((bb.max.x - bb.min.x) / cell) + 1, nz = Math.ceil((bb.max.z - bb.min.z) / cell) + 1;
    const top = new Float32Array(nx * nz).fill(-Infinity);
    const p = geom.attributes.position, ix = geom.index.array;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let t = 0; t < ix.length; t += 3) {
        a.fromBufferAttribute(p, ix[t]); b.fromBufferAttribute(p, ix[t + 1]); c.fromBufferAttribute(p, ix[t + 2]);
        // Sample the triangle densely enough that no grid cell it covers is skipped.
        const n = Math.max(1, Math.ceil(Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a)) / (cell * 0.5)));
        for (let i = 0; i <= n; i++) {
            for (let j = 0; j <= n - i; j++) {
                const u = i / n, v = j / n, w = 1 - u - v;
                const x = a.x * w + b.x * u + c.x * v, y = a.y * w + b.y * u + c.y * v, z = a.z * w + b.z * u + c.z * v;
                const k = Math.floor((z - bb.min.z) / cell) * nx + Math.floor((x - bb.min.x) / cell);
                if (y > top[k]) top[k] = y;
            }
        }
    }
    // Patches of tall cells (4-neighbours) → one box each, from the ground to their highest point.
    const seen = new Uint8Array(nx * nz), out = [];
    for (let k0 = 0; k0 < top.length; k0++) {
        if (seen[k0] || top[k0] < COLLIDER_MIN_TOP) continue;
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = 0;
        const stack = [k0];
        seen[k0] = 1;
        while (stack.length) {
            const k = stack.pop(), x = k % nx, z = (k - x) / nx;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); y1 = Math.max(y1, top[k]);
            for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const X = x + dx, Z = z + dz, kk = Z * nx + X;
                if (X < 0 || Z < 0 || X >= nx || Z >= nz || seen[kk] || top[kk] < COLLIDER_MIN_TOP) continue;
                seen[kk] = 1;
                stack.push(kk);
            }
        }
        out.push(new THREE.Box3(
            new THREE.Vector3(Math.max(bb.min.x, bb.min.x + x0 * cell), bb.min.y, Math.max(bb.min.z, bb.min.z + z0 * cell)),
            new THREE.Vector3(Math.min(bb.max.x, bb.min.x + (x1 + 1) * cell), y1, Math.min(bb.max.z, bb.min.z + (z1 + 1) * cell)),
        ));
    }
    return out;
}

/** Only position, normal, uv (so geometries from different meshes merge), indexed. */
function clean(g) {
    const out = new THREE.BufferGeometry();
    for (const a of ['position', 'normal', 'uv']) {
        if (!g.attributes[a]) throw new Error(`mesh without ${a}`);
        out.setAttribute(a, g.attributes[a].clone());
    }
    out.setIndex(g.index ? g.index.clone() : [...Array(g.attributes.position.count).keys()]);
    return out;
}

// --- 1. rural buildings ----------------------------------------------------------------------

{
    const glb = readGlb(path.join(srcDir, RURAL_FILE));
    const images = baseColourImages(glb.json);
    const scene = await loadScene(glb);
    let root = null;
    scene.traverse((o) => { if (!root && o.name === 'RootNode') root = o; });
    if (!root) throw new Error(`${RURAL_FILE}: no RootNode`);
    for (const building of root.children) {
        const byTexture = new Map();
        building.traverse((o) => {
            if (!o.isMesh) return;
            for (const [k, m] of [o.material].flat().entries()) {
                const img = images.get(m.name);
                if (img === undefined) throw new Error(`${building.name}: material ${m.name} has no texture`);
                let g = clean(o.geometry);
                if (o.geometry.groups.length > 1) throw new Error(`${building.name}: multi-material mesh not handled`);
                void k;
                g.applyMatrix4(o.matrixWorld);
                const list = byTexture.get(img) ?? [];
                list.push(g);
                byTexture.set(img, list);
            }
        });
        const parts = [...byTexture].map(([img, list]) => ({ texture: texture(glb, img, 'rural', RURAL_TEXTURE_MAX), geometry: mergeGeometries(list) }));
        const box = new THREE.Box3();
        for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
        const name = building.name.replace(/^Rural_/, '').replace(/_(\d+)$/, '$1').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
        addModel(name, 'rural', parts, [box]);
    }
}

// --- 2. the suburb, cut into lots -------------------------------------------------------------

{
    const glb = readGlb(path.join(srcDir, SUBURB_FILE));
    const images = baseColourImages(glb.json);
    const scene = await loadScene(glb);
    const meshes = [];
    scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    if (meshes.length !== 1) throw new Error(`${SUBURB_FILE}: expected one merged mesh, found ${meshes.length}`);
    const mesh = meshes[0];
    const tex = texture(glb, images.get(mesh.material.name), 'suburb', SUBURB_TEXTURE_MAX);
    const g = clean(mesh.geometry);
    g.applyMatrix4(mesh.matrixWorld);
    g.applyMatrix4(new THREE.Matrix4().makeScale(SUBURB_SCALE, SUBURB_SCALE, SUBURB_SCALE));
    const pos = g.attributes.position, index = g.index.array;
    const triCount = index.length / 3;

    // Islands: triangles joined by shared corners (welded by position, since UV seams split vertices).
    const weld = new Map(), vid = new Int32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
        const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
        if (!weld.has(k)) weld.set(k, weld.size);
        vid[i] = weld.get(k);
    }
    const v = new THREE.Vector3();
    const islandsOf = (tris) => {
        const parent = new Map();
        const find = (a) => { let r = a; while (parent.get(r) !== r) r = parent.get(r); parent.set(a, r); return r; };
        const join = (a, b) => { parent.set(find(a), find(b)); };
        for (const t of tris) for (let k = 0; k < 3; k++) { const w = vid[index[t * 3 + k]]; if (!parent.has(w)) parent.set(w, w); }
        for (const t of tris) { join(vid[index[t * 3]], vid[index[t * 3 + 1]]); join(vid[index[t * 3 + 1]], vid[index[t * 3 + 2]]); }
        const out = new Map();
        for (const t of tris) {
            const r = find(vid[index[t * 3]]);
            let isl = out.get(r);
            if (!isl) out.set(r, isl = { tris: [], box: new THREE.Box3() });
            isl.tris.push(t);
            for (let k = 0; k < 3; k++) isl.box.expandByPoint(v.fromBufferAttribute(pos, index[t * 3 + k]));
        }
        return [...out.values()];
    };
    // The ground plane and the road network span (almost) the whole town. Their flat parts
    // (roads, pavements, kerbs, low garden walls) go: the game draws its own streets. But some
    // house walls are joined to the pavement, so their tall triangles stay and are split again.
    const town = new THREE.Box3().setFromBufferAttribute(pos).getSize(new THREE.Vector3());
    const kept = [];
    for (const isl of islandsOf([...Array(triCount).keys()])) {
        const s = isl.box.getSize(new THREE.Vector3());
        if (s.x < town.x * 0.5 && s.z < town.z * 0.5) { kept.push(...isl.tris); continue; }
        for (const t of isl.tris) {
            const top = Math.max(pos.getY(index[t * 3]), pos.getY(index[t * 3 + 1]), pos.getY(index[t * 3 + 2]));
            if (top > GROUND_CUT) kept.push(t);
        }
    }
    const pieces = islandsOf(kept);

    // Lots: pieces whose footprints touch.
    const lp = pieces.map((_, i) => i);
    const lfind = (a) => { while (lp[a] !== a) a = lp[a] = lp[lp[a]]; return a; };
    const m = 0.02 * SUBURB_SCALE;
    for (let a = 0; a < pieces.length; a++) {
        for (let b = a + 1; b < pieces.length; b++) {
            const A = pieces[a].box, B = pieces[b].box;
            if (A.min.x - m <= B.max.x && B.min.x - m <= A.max.x && A.min.z - m <= B.max.z && B.min.z - m <= A.max.z) lp[lfind(a)] = lfind(b);
        }
    }
    const lots = new Map();
    pieces.forEach((p, i) => { const r = lfind(i); const l = lots.get(r) ?? []; l.push(p); lots.set(r, l); });

    // One geometry per lot, plus a shape key that's the same for copies, even turned by 90°:
    // triangle count, footprint (sides sorted), height and surface area.
    const keyOf = (geom) => {
        geom.computeBoundingBox();
        const s = geom.boundingBox.getSize(new THREE.Vector3());
        const p = geom.attributes.position, ix = geom.index.array;
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        let area = 0;
        for (let i = 0; i < ix.length; i += 3) {
            a.fromBufferAttribute(p, ix[i]); b.fromBufferAttribute(p, ix[i + 1]); c.fromBufferAttribute(p, ix[i + 2]);
            area += b.sub(a).cross(c.sub(a)).length() / 2;
        }
        return [ix.length / 3, ...[s.x, s.z].sort((x, y) => x - y).map((x) => x.toFixed(0)), s.y.toFixed(0), Math.round(area / 5)].join('|');
    };
    const seen = new Set();
    const lotsOut = [];
    for (const lot of lots.values()) {
        const tris = lot.flatMap((p) => p.tris);
        const remap = new Map(), P = [], N = [], U = [], I = [];
        for (const t of tris) {
            for (let k = 0; k < 3; k++) {
                const i = index[t * 3 + k];
                let j = remap.get(i);
                if (j === undefined) {
                    j = remap.size;
                    remap.set(i, j);
                    P.push(pos.getX(i), pos.getY(i), pos.getZ(i));
                    N.push(g.attributes.normal.getX(i), g.attributes.normal.getY(i), g.attributes.normal.getZ(i));
                    U.push(g.attributes.uv.getX(i), g.attributes.uv.getY(i));
                }
                I.push(j);
            }
        }
        const geom = new THREE.BufferGeometry();
        geom.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
        geom.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
        geom.setIndex(I);
        const key = keyOf(geom);
        if (seen.has(key)) continue;
        seen.add(key);
        const colliders = heightGridColliders(geom);
        lotsOut.push({ geom, colliders, tris: tris.length });
    }
    // Biggest lots first, so names stay stable if the pack is rebuilt.
    lotsOut.sort((a, b) => b.tris - a.tris);
    lotsOut.forEach((l, i) => addModel(`lot${i + 1}`, 'suburb', [{ texture: tex, geometry: l.geom }], l.colliders));
    console.log(`suburb: ${lots.size} lots, ${lotsOut.length} different`);
}

fs.writeFileSync(path.join(outDir, 'buildings.bin'), Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
fs.writeFileSync(path.join(outDir, 'buildings.json'), JSON.stringify({ textures, models }, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
const kb = (f) => (fs.statSync(path.join(outDir, f)).size / 1024).toFixed(0);
console.log(`buildings.bin ${kb('buildings.bin')} KB, textures ${textures.map((t) => `${t} ${kb(t)} KB`).join(', ')}`);

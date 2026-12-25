/**
 * Turns the Sketchfab building pack into files the game can draw with instancing:
 *
 *   public/models/buildings/buildings.json   per model: size, collision boxes, parts (texture + offsets into the .bin)
 *   public/models/buildings/buildings.bin    positions, normals, UVs, indices
 *   public/models/buildings/*.jpg            the textures, shrunk
 *
 * From rural_buildings_set_-_low_poly_models.glb (CC-BY-4.0, credited in src/config/Credits.ts):
 * separate buildings, already in metres. Each texture repeats over the walls (UVs past 0..1), so
 * textures stay separate (no atlas). Some of its models are left out (SKIP).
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
/** Left out: too plain or blurry next to the others (diners, tin hut, mobile homes, trailers, the house on stilts). */
const SKIP = new Set(['diner1', 'diner2', 'quonset_hut1', 'unmobile_home1', 'trailer_h1', 'trailer_h2', 'wooden_building1']);
/** Longest side of a texture (px): the size they come in. The game halves them on weaker settings (BuildingAssets.ts). */
const RURAL_TEXTURE_MAX = 2048;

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

// --- rural buildings ----------------------------------------------------------------------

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
        const name = building.name.replace(/^Rural_/, '').replace(/_(\d+)$/, '$1').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
        if (SKIP.has(name)) continue;
        const parts = [...byTexture].map(([img, list]) => ({ texture: texture(glb, img, 'rural', RURAL_TEXTURE_MAX), geometry: mergeGeometries(list) }));
        const box = new THREE.Box3();
        for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
        addModel(name, 'rural', parts, [box]);
    }
}

fs.writeFileSync(path.join(outDir, 'buildings.bin'), Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
fs.writeFileSync(path.join(outDir, 'buildings.json'), JSON.stringify({ textures, models }, null, 1));
fs.rmSync(tmp, { recursive: true, force: true });
const kb = (f) => (fs.statSync(path.join(outDir, f)).size / 1024).toFixed(0);
console.log(`buildings.bin ${kb('buildings.bin')} KB, textures ${textures.map((t) => `${t} ${kb(t)} KB`).join(', ')}`);

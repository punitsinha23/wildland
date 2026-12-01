/**
 * Turns the static models (houses, grenade, rifle) into one small file the game can draw
 * with one instanced call per model:
 *
 *   public/models/props.json   per prop: size, collision box, offsets into the .bin
 *   public/models/props.bin    positions, normals, vertex colours, indices
 *
 * Colours are baked into the vertices: plain material colours as they are, and textured
 * parts (the "PublicBuilding" houses use a 256 px palette of flat swatches) by sampling the
 * texture at each vertex's UV. So no textures are needed at run time.
 * Each model is scaled to a real-world size, faces +Z, stands on y = 0, centred in x/z.
 * Meshes using a material called "Collider" are left out of the visible model; their
 * bounding box becomes the collision box.
 *
 *   node scripts/build-props.mjs <folder with the unzipped packs>
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }) };
const THREE = await import('three');
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');
const { mergeGeometries } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');

/**
 * name → source FBX (relative to the packs folder), palette texture (optional), and the
 * size to scale to: `height` or `length` (longest horizontal side) in metres, plus a yaw.
 */
const PROPS = {
    house1: { fbx: 'low-poly-house-1/source/inner/PublicBuilding_7C.fbx', palette: 'low-poly-house-1/textures/Texture_buildings3_256.png', height: 7 },
    house4: { fbx: 'low-poly-house-4/source/inner/PublicBuilding_4C.fbx', palette: 'low-poly-house-4/textures/Texture_buildings3_256.png', height: 7.5 },
    house5: { fbx: 'low-poly-house-5/source/inner/PublicBuilding_3C.fbx', palette: 'low-poly-house-5/textures/Texture_buildings3_256.png', height: 7 },
    cottage: { fbx: 'stylizes-low-poly-house/source/house.fbx', height: 6.5 },
    grenade: { fbx: 'granade-low-poly/source/granade.fbx', height: 0.14 },
    rifle: { fbx: 'low-poly-m4-assault-rifle/source/m4.fbx', length: 0.95 },
};

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-props.mjs <packs folder>'); process.exit(1); }

const bytes = (f) => { const b = fs.readFileSync(f); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };

/** Minimal PNG reader (8-bit RGB / RGBA / palette, non-interlaced): enough for small palette textures. */
function readPng(file) {
    const b = fs.readFileSync(file);
    let p = 8, w = 0, h = 0, depth = 0, type = 0, plte = null;
    const idat = [];
    while (p < b.length) {
        const len = b.readUInt32BE(p), kind = b.toString('latin1', p + 4, p + 8), data = b.subarray(p + 8, p + 8 + len);
        if (kind === 'IHDR') { w = data.readUInt32BE(0); h = data.readUInt32BE(4); depth = data[8]; type = data[9]; if (data[12]) throw new Error('interlaced PNG'); }
        else if (kind === 'PLTE') plte = data;
        else if (kind === 'IDAT') idat.push(data);
        p += 12 + len;
    }
    if (depth !== 8) throw new Error(`PNG bit depth ${depth} not supported`);
    const bpp = { 2: 3, 6: 4, 3: 1 }[type];
    if (!bpp) throw new Error(`PNG colour type ${type} not supported`);
    const raw = zlib.inflateSync(Buffer.concat(idat)), stride = w * bpp;
    const px = new Uint8Array(h * stride);
    for (let y = 0; y < h; y++) {
        const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? px[y * stride + x - bpp] : 0, up = y ? px[(y - 1) * stride + x] : 0, ul = y && x >= bpp ? px[(y - 1) * stride + x - bpp] : 0;
            let v = src[x];
            if (f === 1) v += a; else if (f === 2) v += up; else if (f === 3) v += (a + up) >> 1;
            else if (f === 4) { const pp = a + up - ul, pa = Math.abs(pp - a), pb = Math.abs(pp - up), pc = Math.abs(pp - ul); v += pa <= pb && pa <= pc ? a : pb <= pc ? up : ul; }
            px[y * stride + x] = v & 255;
        }
    }
    /** sRGB 0..1 colour at (u, v), v up like UVs. */
    return (u, v) => {
        const x = Math.min(w - 1, Math.max(0, Math.floor(u * w))), y = Math.min(h - 1, Math.max(0, Math.floor((1 - v) * h)));
        const i = y * stride + x * bpp;
        const c = type === 3 ? plte.subarray(px[i] * 3, px[i] * 3 + 3) : px.subarray(i, i + 3);
        return [c[0] / 255, c[1] / 255, c[2] / 255];
    };
}

const entries = {};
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

const lin = new THREE.Color();
for (const [name, spec] of Object.entries(PROPS)) {
    const model = new FBXLoader().parse(bytes(path.join(dir, spec.fbx)), '');
    model.updateMatrixWorld(true);
    const palette = spec.palette ? readPng(path.join(dir, spec.palette)) : null;
    const visible = [], collider = new THREE.Box3();
    model.traverse((o) => {
        if (!o.isMesh) return;
        const mats = [o.material].flat();
        const src = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
        src.applyMatrix4(o.matrixWorld);
        if (mats.every((m) => /collider/i.test(m.name))) { src.computeBoundingBox(); collider.union(src.boundingBox); return; }
        // Vertex colours: from the palette (textured materials) or the material colour, per material group.
        const n = src.attributes.position.count;
        const col = new Float32Array(n * 3);
        const groups = src.groups.length ? src.groups : [{ start: 0, count: n, materialIndex: 0 }];
        const uv = src.attributes.uv;
        for (const g of groups) {
            const m = mats[g.materialIndex] ?? mats[0];
            if (/collider/i.test(m.name)) continue;
            for (let i = g.start; i < g.start + g.count; i++) {
                if (palette && m.map && uv) {
                    const [r, gg, b] = palette(uv.getX(i), uv.getY(i));
                    lin.setRGB(r, gg, b, THREE.SRGBColorSpace);
                } else lin.copy(m.color); // FBXLoader gives material colours in linear space already
                col.set([lin.r, lin.g, lin.b], i * 3);
            }
        }
        // Drop faces that belong to collider materials inside a mixed mesh.
        const keep = [];
        for (const g of groups) if (!/collider/i.test((mats[g.materialIndex] ?? mats[0]).name)) for (let i = g.start; i < g.start + g.count; i++) keep.push(i);
        const out = new THREE.BufferGeometry();
        const pick = (attr, size) => { const a = new Float32Array(keep.length * size); keep.forEach((v, k) => { for (let c = 0; c < size; c++) a[k * size + c] = attr.array[v * size + c]; }); return new THREE.BufferAttribute(a, size); };
        out.setAttribute('position', pick(src.attributes.position, 3));
        out.setAttribute('normal', pick(src.attributes.normal, 3));
        out.setAttribute('color', pick(new THREE.BufferAttribute(col, 3), 3));
        visible.push(out);
    });
    let g = mergeGeometries(visible);
    g.computeBoundingBox();
    const size = g.boundingBox.getSize(new THREE.Vector3());
    const s = spec.height ? spec.height / size.y : spec.length / Math.max(size.x, size.z);
    const center = g.boundingBox.getCenter(new THREE.Vector3());
    const norm = new THREE.Matrix4().makeRotationY(spec.yaw ?? 0)
        .multiply(new THREE.Matrix4().makeScale(s, s, s))
        .multiply(new THREE.Matrix4().makeTranslation(-center.x, -g.boundingBox.min.y, -center.z));
    g.applyMatrix4(norm);
    g.normalizeNormals();
    g = indexed(g);
    g.computeBoundingBox();
    let box = collider.isEmpty() ? g.boundingBox.clone() : collider.clone().applyMatrix4(norm);
    const final = g.boundingBox.getSize(new THREE.Vector3());
    entries[name] = {
        triangles: g.index.count / 3,
        size: final.toArray().map((v) => +v.toFixed(3)),
        collider: { min: box.min.toArray().map((v) => +v.toFixed(3)), max: box.max.toArray().map((v) => +v.toFixed(3)), fromColliderMesh: !collider.isEmpty() },
        position: add(new Float32Array(g.attributes.position.array)),
        normal: add(new Float32Array(g.attributes.normal.array)),
        color: add(new Float32Array(g.attributes.color.array)),
        index: add(g.attributes.position.count < 65536 ? new Uint16Array(g.index.array) : new Uint32Array(g.index.array)),
    };
    console.log(`${name}: ${entries[name].triangles} triangles, ${final.x.toFixed(2)} × ${final.y.toFixed(2)} × ${final.z.toFixed(2)} m` +
        (collider.isEmpty() ? '' : ', collider mesh'));
}

/** Share identical vertices (non-indexed FBX → indexed), keeping hard edges where normals or colours differ. */
function indexed(g) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, c = g.attributes.color.array;
    const map = new Map(), idx = [], P = [], N = [], C = [];
    for (let i = 0; i < p.length / 3; i++) {
        const k = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2], c[i * 3], c[i * 3 + 1], c[i * 3 + 2]].map((v) => v.toFixed(4)).join();
        let j = map.get(k);
        if (j === undefined) { j = P.length / 3; map.set(k, j); P.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); N.push(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]); C.push(c[i * 3], c[i * 3 + 1], c[i * 3 + 2]); }
        idx.push(j);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    out.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    out.setIndex(idx);
    return out;
}

const outDir = path.resolve('public/models');
fs.writeFileSync(path.join(outDir, 'props.bin'), Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
fs.writeFileSync(path.join(outDir, 'props.json'), JSON.stringify(entries, null, 1));
console.log(`props.bin ${(offset / 1024).toFixed(0)} KB`);

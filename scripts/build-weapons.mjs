/**
 * Packs the roof-mounted guns from public/models/weapons/guns.fbx into one small file the game
 * draws with one shared material:
 *
 *   public/models/weapons.json   per gun: size, muzzle point, offsets into the .bin
 *   public/models/weapons.bin    positions, normals, UVs, indices
 *
 * Each gun keeps its UVs so the supplied GradientCG.png skin can be applied in game. Each is
 * scaled to a real-world length, faces +Z, is centred in x/z and stands on
 * y = 0 — the roof mount's pivot sits at that origin, and `muzzle` is the tip of the barrel.
 *
 *   node scripts/build-weapons.mjs
 */
import fs from 'node:fs';

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }) };
const THREE = await import('three');
const { FBXLoader } = await import('three/examples/jsm/loaders/FBXLoader.js');

/**
 * weapon model name (see config/WeaponDefs.ts) → mesh node in Guns.fbx and target length (m).
 * All 14 models face +Z; the stock end is −Z and the muzzle +Z (checked by comparing both ends).
 */
const GUNS = {
    lmg: { mesh: 'MG1', length: 1.15 },
    hmg: { mesh: 'MG3', length: 1.3 },
    sniper: { mesh: 'SNIPER1', length: 1.45 },
    launcher: { mesh: 'GL1', length: 1.05 },
    rpg: { mesh: 'RPG', length: 1.55 },
};

const source = 'public/models/weapons/guns.fbx';
const b = fs.readFileSync(source);
const root = new FBXLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '');
root.updateMatrixWorld(true);

const nodes = new Map();
root.traverse((o) => { if (o.isMesh) nodes.set(o.name, o); });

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

for (const [name, spec] of Object.entries(GUNS)) {
    const mesh = nodes.get(spec.mesh);
    if (!mesh) throw new Error(`Guns.fbx has no mesh "${spec.mesh}" (found: ${[...nodes.keys()].join(', ')})`);

    // World space (the pack lays the models out in a grid), one material.
    let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    g.applyMatrix4(mesh.matrixWorld);
    if (!g.attributes.normal) g.computeVertexNormals();

    // Scale by the length (z), then centre x/z and stand on y = 0.
    g.computeBoundingBox();
    const size0 = g.boundingBox.getSize(new THREE.Vector3());
    const s = spec.length / size0.z;
    const box0 = g.boundingBox;
    const centre = box0.getCenter(new THREE.Vector3());
    const norm = new THREE.Matrix4().makeScale(s, s, s)
        .multiply(new THREE.Matrix4().makeTranslation(-centre.x, -box0.min.y, -centre.z));
    g.applyMatrix4(norm);
    g.normalizeNormals();
    g.computeBoundingBox();
    const box = g.boundingBox;

    // The muzzle is the centre of the front face (the last 6% of the length): tracers and
    // projectiles leave from there.
    const pos = g.attributes.position;
    const v = new THREE.Vector3();
    const front = [];
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        if (v.z > box.max.z - spec.length * 0.06) front.push(v.clone());
    }
    const muzzle = front.length
        ? front.reduce((a, p) => a.add(p), new THREE.Vector3()).multiplyScalar(1 / front.length)
        : new THREE.Vector3(0, box.getCenter(new THREE.Vector3()).y, box.max.z);

    const packed = indexed(g);
    entries[name] = {
        triangles: packed.index.count / 3,
        length: spec.length,
        size: box.getSize(new THREE.Vector3()).toArray().map((n) => +n.toFixed(3)),
        muzzle: muzzle.toArray().map((n) => +n.toFixed(3)),
        position: add(new Float32Array(packed.attributes.position.array)),
        normal: add(new Float32Array(packed.attributes.normal.array)),
        uv: add(new Float32Array(packed.attributes.uv.array)),
        index: add(packed.attributes.position.count < 65536 ? new Uint16Array(packed.index.array) : new Uint32Array(packed.index.array)),
    };
    console.log(`${name} (${spec.mesh}): ${entries[name].triangles} triangles, ${box.getSize(new THREE.Vector3()).toArray().map((n) => n.toFixed(2)).join(' × ')} m, muzzle ${muzzle.toArray().map((n) => n.toFixed(2)).join(', ')}`);
}

/** Share identical vertices (non-indexed FBX → indexed), keeping hard edges where normals differ. */
function indexed(g) {
    const p = g.attributes.position.array, n = g.attributes.normal.array, uv = g.attributes.uv.array;
    const map = new Map(), idx = [], P = [], N = [], UV = [];
    for (let i = 0; i < p.length / 3; i++) {
        const k = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2], n[i * 3], n[i * 3 + 1], n[i * 3 + 2], uv[i * 2], uv[i * 2 + 1]].map((v) => v.toFixed(4)).join();
        let j = map.get(k);
        if (j === undefined) {
            j = P.length / 3;
            map.set(k, j);
            P.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);
            N.push(n[i * 3], n[i * 3 + 1], n[i * 3 + 2]);
            UV.push(uv[i * 2], uv[i * 2 + 1]);
        }
        idx.push(j);
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    out.setIndex(idx);
    return out;
}

const outDir = 'public/models';
fs.writeFileSync(`${outDir}/weapons.bin`, Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength))));
fs.writeFileSync(`${outDir}/weapons.json`, JSON.stringify(entries, null, 1));
console.log(`weapons.bin ${(offset / 1024).toFixed(0)} KB`);

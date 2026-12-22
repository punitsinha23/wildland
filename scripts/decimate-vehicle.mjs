/**
 * Prepares and decimates heavy vehicle GLBs for phones (target ≤ 15,000 triangles).
 *
 * Specifically for `range_rover_classic_1991_low_poly.glb`:
 * - Strips the diorama ground slab and rocks (`Ground`, `Rock1`, `Rock2`).
 * - Un-tilts the car from the rock pose into a clean level Y-up, +Z-forward frame,
 *   and aligns the drooped rear-left wheel (`Tire2`, `Rims2`, `Circle009`) to match the others.
 * - Converts `KHR_materials_unlit` (`MeshBasicMaterial`) to PBR `MeshStandardMaterial`
 *   so the vehicle receives sun lighting, shadows, and headlights.
 * - Simplifies high-triangle meshes with `SimplifyModifier` (meshoptimizer) while
 *   preserving UVs, normals, and separate wheel nodes (`Tire1-4`, `Rims1-4`).
 * - Writes `public/models/vehicles/rangerover.glb`.
 *
 *   node scripts/decimate-vehicle.mjs [input.glb] [output.glb] [targetTriangles]
 */
import fs from 'node:fs';
import path from 'node:path';

class MockImageBitmap {
    constructor(width = 1, height = 1, bytes = null, mimeType = 'image/png') {
        this.width = width;
        this.height = height;
        this._bytes = bytes;
        this._mimeType = mimeType;
    }
    close() {}
}
globalThis.ImageBitmap = MockImageBitmap;
globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.ProgressEvent ??= class extends Event { constructor(t, o = {}) { super(t); Object.assign(this, o); } };
globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
        blob.arrayBuffer().then((ab) => {
            this.result = ab;
            this.onloadend?.({ target: this });
        });
    }
};
globalThis.document = {
    createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {}, setAttribute() {} }),
    createElement: (tag) => {
        if (tag !== 'canvas') return { style: {} };
        const canvas = {
            width: 1, height: 1, _bytes: null, _mimeType: 'image/png',
            getContext: () => ({
                translate() {}, scale() {},
                drawImage(img) {
                    canvas._bytes = img?._bytes ?? null;
                    canvas._mimeType = img?._mimeType ?? 'image/png';
                },
                putImageData() {},
            }),
            toBlob(cb, mime = 'image/png') {
                const bytes = canvas._bytes ?? new Uint8Array(0);
                cb(new Blob([bytes], { type: canvas._mimeType || mime }));
            },
        };
        return canvas;
    },
};

const THREE = await import('three');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js');
const { SimplifyModifier } = await import('three/examples/jsm/modifiers/SimplifyModifier.js');
const { MeshoptSimplifier } = await import('three/examples/jsm/libs/meshopt_simplifier.module.js');
const { mergeVertices } = await import('three/examples/jsm/utils/BufferGeometryUtils.js');

const inPath = process.argv[2] ?? 'assets/models/vehicles/range_rover_classic_1991_low_poly.glb';
const outPath = process.argv[3] ?? 'public/models/vehicles/rangerover.glb';
const targetTotalTris = Number(process.argv[4] ?? 13500);

const buf = fs.readFileSync(inPath);
const arrayBuf = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

// Extract raw embedded PNG/JPEG bytes from the GLB so GLTFExporter preserves textures losslessly in Node.
const embeddedImages = [];
if (buf.readUInt32LE(0) === 0x46546c67) {
    const jsonLen = buf.readUInt32LE(12);
    const gltfJson = JSON.parse(buf.toString('utf8', 20, 20 + jsonLen));
    const binOffset = 20 + jsonLen + 8;
    for (const img of gltfJson.images ?? []) {
        if (img.bufferView !== undefined) {
            const bv = gltfJson.bufferViews[img.bufferView];
            const start = binOffset + (bv.byteOffset ?? 0);
            embeddedImages.push({ bytes: buf.subarray(start, start + bv.byteLength), mimeType: img.mimeType || 'image/png' });
        }
    }
}

function makeMockBitmap(rec) {
    let w = 256, h = 256;
    if (rec?.bytes && rec.bytes.length > 24 && rec.bytes[0] === 0x89 && rec.bytes[1] === 0x50) {
        w = rec.bytes.readUInt32BE(16);
        h = rec.bytes.readUInt32BE(20);
    }
    return new MockImageBitmap(w, h, rec?.bytes ?? null, rec?.mimeType ?? 'image/png');
}

let imgLoadIdx = 0;
THREE.ImageBitmapLoader.prototype.load = function (_url, onLoad) {
    const bmp = makeMockBitmap(embeddedImages[imgLoadIdx++]);
    setTimeout(() => onLoad?.(bmp), 0);
};
THREE.TextureLoader.prototype.load = function (_url, onLoad) {
    const bmp = makeMockBitmap(embeddedImages[imgLoadIdx++]);
    const t = new THREE.Texture(bmp);
    t.needsUpdate = true;
    setTimeout(() => onLoad?.(t), 0);
    return t;
};

const gltf = await new Promise((res, rej) => new GLTFLoader().parse(arrayBuf, '', res, rej));
gltf.scene.updateMatrixWorld(true);

const DROP = process.argv[5] ? new RegExp(process.argv[5], 'i') : /^(Ground|Rock\d*)$/i;
const countTris = (g) => (g.index ? g.index.count / 3 : g.attributes.position.count / 3);

// Measure original triangles.
let origTris = 0;
gltf.scene.traverse((o) => { if (o.isMesh) origTris += countTris(o.geometry); });

// Build a clean leveled root: align to Body's un-tilted frame (-X = +Y up, -Y = +Z fwd, +Z = +X left).
const bodyNode = gltf.scene.getObjectByName('Body');
let alignMatrix = new THREE.Matrix4();
if (bodyNode) {
    const invBody = bodyNode.matrixWorld.clone().invert();
    // Body axes: X=down, Y=back, Z=left -> want X'=left(Z), Y'=up(-X), Z'=forward(-Y)
    const basis = new THREE.Matrix4().set(
        0, 0, 1, 0,
        -1, 0, 0, 0,
        0, -1, 0, 0,
        0, 0, 0, 1,
    );
    alignMatrix = basis.multiply(invBody);
}

const outScene = new THREE.Scene();
outScene.name = 'RangeRover';
const meshes = [];

gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    const nodeName = o.parent?.name && o.parent.name !== 'Root' ? o.parent.name : o.name;
    if (DROP.test(nodeName) || DROP.test(o.name)) return;

    const geom = o.geometry.clone();
    geom.applyMatrix4(o.matrixWorld);
    geom.applyMatrix4(alignMatrix);

    // Level the drooped rear-left corner (Tire2 / Rims2 / Circle009) to match Tire4 / Rims4 / Circle008.
    if (/^(Tire2|Rims2|Circle009)/i.test(nodeName)) {
        const refName = nodeName.startsWith('Tire') ? 'Tire4_0' : nodeName.startsWith('Rims') ? 'Rims4_0' : 'Circle008_0';
        const refObj = gltf.scene.getObjectByName(refName);
        if (refObj) {
            const bSelf = new THREE.Box3().setFromBufferAttribute(geom.attributes.position);
            const refGeom = refObj.geometry.clone();
            refGeom.applyMatrix4(refObj.matrixWorld);
            refGeom.applyMatrix4(alignMatrix);
            const bRef = new THREE.Box3().setFromBufferAttribute(refGeom.attributes.position);
            const dy = bRef.getCenter(new THREE.Vector3()).y - bSelf.getCenter(new THREE.Vector3()).y;
            geom.translate(0, dy, 0);
        }
    }

    const mat = toStandard(o.material);
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = o.name;
    meshes.push(mesh);
});

// Centre X and place wheel bottoms near y = 0.
const fullBox = new THREE.Box3();
for (const m of meshes) {
    m.geometry.computeBoundingBox();
    fullBox.union(m.geometry.boundingBox);
}
const center = fullBox.getCenter(new THREE.Vector3());
for (const m of meshes) {
    m.geometry.translate(-center.x, -fullBox.min.y, -center.z);
    m.geometry.computeBoundingBox();
}

// Budget triangles per mesh: keep Body_0 and Interior_0 sharp, aggressively reduce tiny high-poly Circle008..011 and wheels.
const beforeCleanTris = meshes.reduce((s, m) => s + countTris(m.geometry), 0);
await MeshoptSimplifier.ready;
const modifier = new SimplifyModifier();

const fixedCaps = new Map();
for (const m of meshes) {
    const t = countTris(m.geometry);
    if (/^Circle/i.test(m.name)) fixedCaps.set(m, Math.min(t, 80));
    else if (/^Rims/i.test(m.name)) fixedCaps.set(m, Math.min(t, 350));
    else if (/^Tire/i.test(m.name)) fixedCaps.set(m, Math.min(t, 450));
    else if (/^Plane00[34]/i.test(m.name)) fixedCaps.set(m, Math.min(t, 60));
}

const cappedSum = [...fixedCaps.values()].reduce((a, b) => a + b, 0);
const remainingBudget = Math.max(2000, targetTotalTris - cappedSum);
const uncappedTris = meshes.filter((m) => !fixedCaps.has(m)).reduce((s, m) => s + countTris(m.geometry), 0);
const bodyScale = Math.min(1, remainingBudget / Math.max(1, uncappedTris));

function simplifySloppyGeom(geometry, targetTris) {
    const g = geometry.index ? geometry : mergeVertices(geometry, 1e-4);
    const index = g.getIndex();
    const posAttr = g.getAttribute('position');
    const positions = new Float32Array(posAttr.count * 3);
    for (let i = 0; i < posAttr.count; i++) {
        positions[i * 3] = posAttr.getX(i);
        positions[i * 3 + 1] = posAttr.getY(i);
        positions[i * 3 + 2] = posAttr.getZ(i);
    }
    const targetIdx = Math.min(index.count, Math.max(12, targetTris * 3));
    const [indices] = MeshoptSimplifier.simplifySloppy(index.array, positions, 3, null, targetIdx, 0.2);
    const [remap, unique] = MeshoptSimplifier.compactMesh(indices);
    const out = new THREE.BufferGeometry();
    for (const name in g.attributes) {
        const attr = g.getAttribute(name);
        const itemSize = attr.itemSize;
        const arr = new attr.array.constructor(unique * itemSize);
        for (let i = 0; i < remap.length; i++) {
            const dst = remap[i];
            if (dst !== 0xffffffff) {
                for (let c = 0; c < itemSize; c++) arr[dst * itemSize + c] = attr.array[i * itemSize + c];
            }
        }
        out.setAttribute(name, new THREE.BufferAttribute(arr, itemSize, attr.normalized));
    }
    out.setIndex(new THREE.BufferAttribute(indices, 1));
    out.computeVertexNormals();
    return out;
}

let finalTris = 0;
for (const m of meshes) {
    const t = countTris(m.geometry);
    const target = fixedCaps.get(m) ?? Math.max(24, Math.floor(t * bodyScale));
    if (target < t * 0.95) {
        let g = m.geometry;
        if (!g.index) g = mergeVertices(g, 1e-4);
        const vCount = g.attributes.position.count;
        const keepRatio = Math.max(0.02, target / t);
        const removeVerts = Math.floor(vCount * (1 - keepRatio));
        if (removeVerts > 0 && vCount - removeVerts >= 12) {
            let simplified = await modifier.modify(g, removeVerts);
            if (countTris(simplified) > target * 1.35) {
                simplified = simplifySloppyGeom(g, target);
            }
            simplified.computeVertexNormals();
            m.geometry = simplified;
        }
    }
    finalTris += countTris(m.geometry);
    outScene.add(m);
}

outScene.updateMatrixWorld(true);
const outBox = new THREE.Box3().setFromObject(outScene);
const outSize = outBox.getSize(new THREE.Vector3());

const exporter = new GLTFExporter();
const glb = await new Promise((res, rej) => exporter.parse(outScene, res, rej, { binary: true }));
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, Buffer.from(glb));

console.log(`${inPath} (${Math.round(origTris)} tris, ${(buf.length / 1024).toFixed(0)} KB) -> ${outPath} (${Math.round(finalTris)} tris, ${(glb.byteLength / 1024).toFixed(0)} KB)`);
console.log(`Stripped diorama tris: ${Math.round(origTris - beforeCleanTris)}; size: ${outSize.toArray().map((n) => n.toFixed(2)).join(' × ')} m`);

function toStandard(m) {
    if (Array.isArray(m)) return m.map(toStandard);
    const name = (m.name || '').toLowerCase();
    const isGlass = name.includes('glass');
    return new THREE.MeshStandardMaterial({
        name: m.name,
        color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
        map: m.map ?? null,
        roughness: isGlass ? 0.15 : 0.72,
        metalness: isGlass ? 0.3 : 0.08,
        transparent: isGlass || Boolean(m.transparent),
        opacity: isGlass ? 0.45 : (m.opacity ?? 1),
        side: m.side ?? THREE.FrontSide,
    });
}

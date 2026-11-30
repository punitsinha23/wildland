// Dev helper: load the tree pack and list its connected pieces (used to design extract-vegetation.mjs).
import fs from 'node:fs';
globalThis.self = globalThis; globalThis.window = globalThis;
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');

export async function loadPieces(file) {
    const buf = fs.readFileSync(file);
    const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
    gltf.scene.updateMatrixWorld(true);
    const pieces = [];
    gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const g = o.geometry.index ? o.geometry : o.geometry; // all indexed in this pack
        const pos = g.attributes.position, idx = g.index;
        const color = o.material.color.clone();
        // Union-find over vertices; merge vertices at the same (quantized) position too.
        const n = pos.count, parent = new Int32Array(n).map((_, i) => i);
        const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
        const unite = (a, b) => { a = find(a); b = find(b); if (a !== b) parent[a] = b; };
        const seen = new Map();
        for (let i = 0; i < n; i++) {
            const k = `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
            if (seen.has(k)) unite(i, seen.get(k)); else seen.set(k, i);
        }
        for (let t = 0; t < idx.count; t += 3) { unite(idx.getX(t), idx.getX(t + 1)); unite(idx.getX(t), idx.getX(t + 2)); }
        const groups = new Map();
        for (let t = 0; t < idx.count; t += 3) {
            const r = find(idx.getX(t));
            if (!groups.has(r)) groups.set(r, []);
            groups.get(r).push(idx.getX(t), idx.getX(t + 1), idx.getX(t + 2));
        }
        const v = new THREE.Vector3();
        for (const tri of groups.values()) {
            // World-space triangles (non-indexed) for this piece.
            const p = new Float32Array(tri.length * 3);
            const box = new THREE.Box3();
            tri.forEach((vi, k) => { v.fromBufferAttribute(pos, vi).applyMatrix4(o.matrixWorld); p.set([v.x, v.y, v.z], k * 3); box.expandByPoint(v); });
            pieces.push({ mesh: o.name, material: o.material.name, color, positions: p, tris: tri.length / 3, box });
        }
    });
    return pieces;
}

if (process.argv[2]) {
    const pieces = await loadPieces(process.argv[2]);
    const all = new THREE.Box3(); pieces.forEach((p) => all.union(p.box));
    console.log('scene box', all.min.toArray().map(Math.round), all.max.toArray().map(Math.round), 'pieces', pieces.length);
    const byMat = {};
    for (const p of pieces) {
        const s = p.box.getSize(new THREE.Vector3());
        (byMat[p.material] ??= []).push(`${p.tris}t sz[${s.toArray().map((x) => x.toFixed(0))}] y0 ${p.box.min.y.toFixed(0)}`);
    }
    for (const [m, list] of Object.entries(byMat)) console.log(m.padEnd(10), `#${p => 0}`.slice(0, 0), list.length, 'pieces:', list.slice(0, 12).join(' | '), list.length > 12 ? '…' : '');
}

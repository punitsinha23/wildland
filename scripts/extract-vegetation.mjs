/**
 * Splits low_poly_tree_pack.glb (one Sketchfab diorama) into individual, game-ready assets:
 * trees, bare trees, rocks, logs, stumps and grass tufts. Each asset gets its base at the origin,
 * Y up, unit height (trees) or unit size (props), and material colours baked into vertex colours
 * so the game can draw every copy of an asset in a single instanced draw call.
 *
 *   node scripts/extract-vegetation.mjs assets/models/nature/low_poly_tree_pack.glb [--list]
 * Writes public/models/vegetation.json.
 */
import fs from 'node:fs';
import { loadPieces } from './vegetation-pieces.mjs';
const THREE = await import('three');

const [file, flag] = process.argv.slice(2);
const pieces = (await loadPieces(file)).filter((p) => {
    const s = p.box.getSize(new THREE.Vector3());
    if (p.box.min.y > 350) return false;                        // clouds
    if (s.y < 0.5 && s.x * s.z > 200 && p.tris < 10) return false; // flat ground decal
    return true;
});

const BROWN = new Set(['Tree1_Tr', '0035_Tan', 'Color_C0']);
// A trunk: brown, standing on the ground, taller than ~20 units and more upright than lying.
const isTrunk = (p) => BROWN.has(p.material) && p.box.min.y < 5 && p.box.max.y - p.box.min.y > 20
    && (p.box.max.y - p.box.min.y) > Math.max(p.box.max.x - p.box.min.x, p.box.max.z - p.box.min.z) * 0.5;
// Stumps, mushrooms and their rings are separate little props, never part of a tree.
const PROP = new Set(['Color_C2', 'FrontCol', 'Color_02']);

// 1. Rocks and grass tufts are always single pieces. Everything else (trunks, branches,
//    foliage, stumps, logs) is grouped by overlapping bounding boxes.
const SOLO = new Set(['0134_Dim', '0077_Da']);
const solo = pieces.filter((p) => SOLO.has(p.material));
// Props: prop-coloured pieces plus the small brown pieces touching them (stump bodies, mushroom stems).
const propSeeds = pieces.filter((p) => PROP.has(p.material));
const nearProp = (p) => propSeeds.some((q) => q.box.clone().expandByScalar(1).intersectsBox(p.box));
const props = pieces.filter((p) => !SOLO.has(p.material) && (PROP.has(p.material)
    || (p.material === 'Color_C0' && p.box.max.y - p.box.min.y < 30 && nearProp(p))));
const rest = pieces.filter((p) => !SOLO.has(p.material) && !props.includes(p));
const n = rest.length, parent = [...Array(n).keys()];
const find = (x) => { while (parent[x] !== x) x = parent[x] = parent[parent[x]]; return x; };
const pad = new THREE.Vector3(0.5, 0.5, 0.5);
const boxes = rest.map((p) => p.box.clone().expandByVector(pad));
for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (boxes[i].intersectsBox(boxes[j])) parent[find(i)] = find(j);
let clusters = new Map();
rest.forEach((p, i) => { const r = find(i); if (!clusters.has(r)) clusters.set(r, []); clusters.get(r).push(p); });
for (const p of solo) clusters.set(Symbol(), [p]);
// Props cluster among themselves.
{
    const m = props.length, par = [...Array(m).keys()];
    const f = (x) => { while (par[x] !== x) x = par[x] = par[par[x]]; return x; };
    for (let i = 0; i < m; i++) for (let j = i + 1; j < m; j++)
        if (props[i].box.clone().expandByScalar(0.5).intersectsBox(props[j].box)) par[f(i)] = f(j);
    const g = new Map();
    props.forEach((p, i) => { const r = f(i); if (!g.has(r)) g.set(r, []); g.get(r).push(p); });
    for (const list of g.values()) clusters.set(Symbol(), list);
}

// 2. Split clusters that contain several trees: each piece goes to the nearest trunk (in XZ).
const objects = [];
for (const list of clusters.values()) {
    const trunks = list.filter(isTrunk);
    if (trunks.length <= 1) { objects.push(list); continue; }
    const groups = trunks.map((t) => [t]);
    const c = new THREE.Vector3(), tc = new THREE.Vector3();
    for (const p of list) {
        if (trunks.includes(p)) continue;
        p.box.getCenter(c);
        let best = 0, bd = Infinity;
        trunks.forEach((t, k) => { t.box.getCenter(tc); const d = Math.hypot(c.x - tc.x, c.z - tc.z); if (d < bd) { bd = d; best = k; } });
        groups[best].push(p);
    }
    objects.push(...groups);
}

// 3. Classify.
const GREENS = new Set(['0077_Dar', '0014_Dar', 'Color_E0', '0077_Da']);
function classify(list) {
    const box = new THREE.Box3(); list.forEach((p) => box.union(p.box));
    const s = box.getSize(new THREE.Vector3());
    const mats = new Set(list.map((p) => p.material));
    const tris = list.reduce((a, p) => a + p.tris, 0);
    const hasTrunk = list.some(isTrunk);
    const green = list.filter((p) => GREENS.has(p.material)).length;
    let kind = 'other';
    if (mats.size === 1 && mats.has('0077_Da')) kind = 'tuft';
    else if (mats.size === 1 && mats.has('0134_Dim')) kind = 'rock';
    else if (mats.has('Color_02')) kind = Math.max(s.x, s.z) > s.y * 2.5 && Math.min(s.x, s.z) < Math.max(s.x, s.z) * 0.7 ? 'log' : 'stump';
    else if (mats.has('Color_C2') || mats.has('FrontCol')) kind = 'barrel';
    else if (mats.has('0014_Dar')) kind = 'conifer';
    else if (hasTrunk && green > 0) kind = 'tree';
    else if (!green && s.y > 60 && (mats.has('Foregrou') || mats.has('Tree1_Tr'))) kind = 'bare';
    else if (mats.has('Color_C2') || mats.has('FrontCol')) kind = 'stump';
    else if (mats.has('Color_02')) kind = 'mushroom';
    else if (BROWN.has([...mats][0]) && s.y < 25 && Math.max(s.x, s.z) > 40) kind = 'log';
    return { kind, box, size: s, tris, mats: [...mats] };
}
const assets = objects.map((list) => ({ list, ...classify(list) }));

if (flag === '--list') {
    assets.sort((a, b) => a.kind.localeCompare(b.kind) || a.box.min.x - b.box.min.x);
    for (const a of assets) console.log(a.kind.padEnd(8), `tris ${String(a.tris).padStart(5)}  size ${a.size.toArray().map((x) => x.toFixed(0)).join('×').padEnd(14)} at x ${a.box.min.x.toFixed(0).padStart(5)}  pieces ${a.list.length}  mats ${a.mats.join(',')}`);
    process.exit(0);
}

// 4. Export: dedupe, normalise, bake colours, pack.
//    Trees: scaled so height = 1 (the game picks a height per instance).
//    Props: scaled so the largest dimension = 1.
//    The original ground plane (y = 0) stays at y = 0, so half-buried rocks stay half-buried.
//    Positions: int16 (÷ 8192), colours: sRGB bytes, flat triangles (normals rebuilt on load).
const MAX_TRIS = 2000; // skip the one 6 400-triangle tree: too heavy for a forest
// Left out: the barrel (not a wild object) and the one tree with near-black foliage.
const keep = new Set(['tree', 'conifer', 'bare', 'rock', 'stump', 'log', 'tuft']);
const isDarkTree = (a) => a.kind === 'tree' && a.mats.includes('Vegetati');
const seen = new Set();
const out = [];
for (const a of assets) {
    if (!keep.has(a.kind) || a.tris > MAX_TRIS || isDarkTree(a)) continue;
    const isTree = a.kind === 'tree' || a.kind === 'conifer' || a.kind === 'bare';
    // Duplicates: same kind, same triangle count, same proportions.
    const norm = isTree ? a.box.max.y : Math.max(a.size.x, a.size.y, a.size.z);
    const dims = [a.size.x, a.size.y, a.size.z].map((x) => x / norm).sort();
    const sig = `${a.kind}:${a.tris}:${dims.map((x) => Math.round(x * 10)).join(',')}`;
    if (seen.has(sig)) continue;
    seen.add(sig);

    // Horizontal centre: the trunk base for trees, the box centre for props.
    const trunks = a.list.filter(isTrunk);
    const base = new THREE.Box3();
    (isTree && trunks.length ? trunks : a.list).forEach((p) => base.union(p.box));
    const cx = (base.min.x + base.max.x) / 2, cz = (base.min.z + base.max.z) / 2;
    const scale = 1 / (isTree ? a.box.max.y : Math.max(a.size.x, a.size.y, a.size.z));

    const verts = a.list.reduce((k, p) => k + p.positions.length / 3, 0);
    const pos = new Int16Array(verts * 3);
    const col = new Uint8Array(verts * 3);
    let v = 0;
    for (const p of a.list) {
        const c = p.color.clone().convertLinearToSRGB();
        const rgb = [c.r, c.g, c.b].map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255));
        for (let i = 0; i < p.positions.length; i += 3, v++) {
            pos[v * 3] = Math.round((p.positions[i] - cx) * scale * 8192);
            pos[v * 3 + 1] = Math.round(p.positions[i + 1] * scale * 8192);
            pos[v * 3 + 2] = Math.round((p.positions[i + 2] - cz) * scale * 8192);
            col.set(rgb, v * 3);
        }
    }
    out.push({
        name: `${a.kind}_${out.filter((o) => o.kind === a.kind).length}`,
        kind: a.kind,
        tris: a.tris,
        // Size in normalised units (trees: height 1). Footprint radius helps place colliders.
        size: a.size.toArray().map((x) => +(x * scale).toFixed(3)),
        trunkRadius: isTree && trunks.length ? +(Math.max(base.max.x - base.min.x, base.max.z - base.min.z) * scale / 2).toFixed(4) : 0,
        positions: Buffer.from(pos.buffer).toString('base64'),
        colors: Buffer.from(col.buffer).toString('base64'),
    });
}
out.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
const json = JSON.stringify({ source: 'low_poly_tree_pack.glb (Sketchfab)', positionScale: 1 / 8192, assets: out });
fs.writeFileSync('public/models/vegetation.json', json);
for (const o of out) console.log(o.name.padEnd(12), `tris ${String(o.tris).padStart(4)}  size ${o.size.join(' × ')}  trunkR ${o.trunkRadius}`);
console.log(`wrote public/models/vegetation.json: ${out.length} assets, ${(json.length / 1024).toFixed(0)} KB`);

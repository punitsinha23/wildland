/**
 * Replaces the trees in public/models/vegetation.json with natural-looking ones grown by ez-tree
 * (https://github.com/dgreenheck/ez-tree, MIT), with its photographed leaves and bark.
 * Rocks, logs and stumps are kept. Get the package first (it isn't a dependency of the game):
 *
 *   npm pack @dgreenheck/ez-tree && tar xzf dgreenheck-ez-tree-*.tgz     (into some folder outside the repo)
 *   node scripts/build-real-trees.mjs <that folder>/package
 *
 * Its presets have 7 000–20 000 triangles; the recipes below keep to about 1 000, with fewer,
 * bigger leaf branches. Same file format as build-trees.mjs, plus smooth bark normals.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as THREE from 'three';

const pkg = process.argv[2];
if (!pkg) throw new Error('usage: node scripts/build-real-trees.mjs <ez-tree package folder>');
// The library loads its textures as it starts; Node has no images, and we only want the shapes.
globalThis.self = globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, set src(_) {} }), createElement: () => ({ style: {} }) };
const { Tree } = await import(path.resolve(pkg, 'build/ez-tree.es.js'));

const OUT = 'public/models/trees', POS = 8192, UV = 2048;
const b64 = (t) => Buffer.from(t.buffer, t.byteOffset, t.byteLength).toString('base64');

/** Common to the broadleaf trees; each recipe changes some of it. */
const broadleaf = (o) => ({
    preset: 'Oak Medium', bark: 'oak', leaf: 'oak', levels: 2, children: { 0: 11, 1: 4 }, sections: { 0: 5, 1: 3, 2: 1 }, segments: { 0: 6, 1: 3, 2: 3 },
    length: { 0: 34, 1: 15, 2: 8 }, angle: { 1: 52, 2: 46 }, start: { 1: 0.5, 2: 0.3 }, radius: { 0: 1.3, 1: 0.6, 2: 0.5 }, leaves: 9, size: 6, single: true, ...o,
});
// Seeds: picked for even crowns (some leave the tip of the trunk as a lone tuft above the rest).
const RECIPES = [
    { name: 'oak_a', kind: 'tree', ...broadleaf({ seed: 23 }) },
    { name: 'oak_b', kind: 'tree', ...broadleaf({ seed: 57, length: { 0: 31, 1: 18, 2: 9 }, angle: { 1: 60, 2: 48 } }) },
    { name: 'ash_a', kind: 'tree', ...broadleaf({ seed: 54, leaf: 'ash', length: { 0: 40, 1: 14, 2: 8 }, angle: { 1: 44, 2: 42 } }) },
    { name: 'pine_a', kind: 'conifer', preset: 'Pine Medium', bark: 'pine', leaf: 'pine', seed: 26, levels: 1, children: { 0: 46 }, sections: { 0: 7, 1: 2 }, segments: { 0: 6, 1: 3 }, length: { 0: 50, 1: 17 }, start: { 1: 0.24 }, leaves: 9, size: 4, single: true },
    { name: 'pine_b', kind: 'conifer', preset: 'Pine Medium', bark: 'pine', leaf: 'pine', seed: 7, levels: 1, children: { 0: 40 }, sections: { 0: 7, 1: 2 }, segments: { 0: 6, 1: 3 }, length: { 0: 50, 1: 14 }, start: { 1: 0.32 }, leaves: 9, size: 3.8, single: true },
    // Dead: nothing but branches.
    { name: 'dead_a', kind: 'bare', ...broadleaf({ seed: 8, length: { 0: 30, 1: 17, 2: 9 }, children: { 0: 9, 1: 5 }, leaves: 0, size: 1 }) },
    { name: 'dead_b', kind: 'bare', ...broadleaf({ seed: 30, children: { 0: 7, 1: 5 }, length: { 0: 34, 1: 14, 2: 8 }, leaves: 0, size: 1 }) },
];

function grow(r) {
    const t = new Tree();
    t.loadPreset(r.preset);
    const o = t.options, b = o.branch;
    o.seed = r.seed;
    b.levels = r.levels;
    for (const k of ['children', 'sections', 'segments', 'length', 'angle', 'start', 'radius']) Object.assign(b[k], r[k] ?? {});
    Object.assign(o.leaves, { count: r.leaves, size: r.size, billboard: r.single ? 'single' : 'double', sizeVariance: 0.35 });
    t.generate();
    return t;
}

/** One mesh as loose triangles: positions, uvs, normals. */
function loose(mesh) {
    const g = mesh.geometry.toNonIndexed();
    return { p: g.attributes.position.array, uv: g.attributes.uv.array, n: g.attributes.normal.array };
}

const assets = RECIPES.map((r) => {
    const t = grow(r), bark = loose(t.branchesMesh), leaf = loose(t.leavesMesh);
    if (r.kind === 'bare') leaf.p = leaf.uv = leaf.n = new Float32Array(0);
    const box = new THREE.Box3();
    for (const { p } of [bark, leaf]) for (let i = 0; i < p.length; i += 3) box.expandByPoint(new THREE.Vector3(p[i], p[i + 1], p[i + 2]));
    const s = 1 / box.max.y;
    const crown = new THREE.Box3().setFromArray(leaf.p).getCenter(new THREE.Vector3());
    const parts = [[bark, false, `trees/bark-${r.bark}.jpg`], [leaf, true, `trees/leaves-${r.leaf}.png`]].filter(([m]) => m.p.length).map(([m, alpha, texture]) => {
        const pos = new Int16Array(m.p.length), uv = new Int16Array(m.uv.length), nrm = new Int8Array(m.p.length), d = new THREE.Vector3();
        for (let i = 0; i < pos.length; i++) pos[i] = Math.round(m.p[i] * s * POS);
        for (let i = 0; i < uv.length; i += 2) { uv[i] = Math.round(m.uv[i] * UV); uv[i + 1] = Math.round((1 - m.uv[i + 1]) * UV); } // the game keeps glTF's v, top down
        for (let i = 0; i < pos.length; i += 3) {
            // Leaves shade like one soft round crown, not a jumble of flat cards. A conifer's crown is round only seen from above.
            if (alpha) d.set(m.p[i] - crown.x, r.kind === 'conifer' ? 0.45 * Math.hypot(m.p[i], m.p[i + 2]) + 1 : (m.p[i + 1] - crown.y) * 1.3 + 2, m.p[i + 2] - crown.z).normalize();
            else d.set(m.n[i], m.n[i + 1], m.n[i + 2]).normalize();
            nrm[i] = Math.round(d.x * 127); nrm[i + 1] = Math.round(d.y * 127); nrm[i + 2] = Math.round(d.z * 127);
        }
        return { texture, alpha, positions: b64(pos), uvs: b64(uv), normals: b64(nrm) };
    });
    const tris = (bark.p.length + leaf.p.length) / 9, size = box.getSize(new THREE.Vector3()).multiplyScalar(s);
    console.log(r.name.padEnd(8), `${tris} tris (${leaf.p.length / 9} leaves)  size ${size.toArray().map((x) => x.toFixed(2)).join(' × ')}`);
    return { name: r.name, kind: r.kind, tris, size: size.toArray().map((x) => +x.toFixed(3)), trunkRadius: +(r.kind === 'conifer' ? 0.02 : 1.3 * s * 0.8).toFixed(4), parts };
});

// Textures: cropped to the branch itself (less empty card to draw), shrunk, and the see-through pixels given the
// leaves' average colour so the smaller mip levels don't bleed dark edges.
execFileSync('python3', ['-I', '-c', `
import sys
from PIL import Image
src, out = sys.argv[1], sys.argv[2]
for n in ('oak', 'pine'):
    Image.open(f'{src}/bark/{n}_color_1k.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).save(f'{out}/bark-{n}.jpg', quality=84)
for n in ('oak', 'ash', 'pine'):
    im = Image.open(f'{src}/leaves/{n}_color.png').convert('RGBA').resize((512, 512), Image.LANCZOS)
    if n != 'pine':
        # One branch across a whole card makes leaves the size of a hand mirror: a spray of many small
        # ones instead, growing up and outwards from the stem, the ones behind darker.
        import random
        rnd = random.Random(7)
        card = Image.new('RGBA', (512, 512))
        N = 64
        for k in range(N):
            f = k / (N - 1)                      # back to front
            side, up = rnd.uniform(-1, 1), rnd.random()
            x, y = 256 + side * 150 * (0.35 + 0.65 * up), 500 - up * 330
            size, turn, shade = int(rnd.uniform(95, 135)), -side * 62 + rnd.uniform(-22, 22), 0.55 + 0.5 * f
            b = im.resize((size, size), Image.LANCZOS)
            r, g, bl, a = b.split()
            b = Image.merge('RGBA', [c.point(lambda v: min(255, int(v * shade))) for c in (r, g, bl)] + [a])
            sheet = Image.new('RGBA', (512, 512))
            sheet.paste(b, (int(x - size / 2), int(y - size)))   # its stem starts at (x, y)
            card.alpha_composite(sheet.rotate(turn, Image.BICUBIC, center=(x, y)))
        im = card
    solid = [p for p in im.getdata() if p[3] > 128]
    avg = tuple(sum(p[i] for p in solid) // len(solid) for i in range(3))
    im.putdata([p if p[3] > 40 else avg + (p[3],) for p in im.getdata()])
    im.save(f'{out}/leaves-{n}.png', optimize=True)
`, path.resolve(pkg, 'src/lib/assets'), OUT], { stdio: 'inherit' });

const file = 'public/models/vegetation.json';
const veg = JSON.parse(fs.readFileSync(file, 'utf8'));
veg.assets = [...veg.assets.filter((a) => !['tree', 'conifer', 'bare'].includes(a.kind)), ...assets];
veg.uvScale = 1 / UV;
veg.source = 'low_poly_tree_pack.glb (props), ez-tree (trees)';
fs.writeFileSync(file, JSON.stringify(veg));
console.log(`wrote ${file}: ${veg.assets.length} assets, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);

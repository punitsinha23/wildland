/**
 * Builds the first-person hands (public/models/hands/{pistol,m4}.glb) from the downloads in
 * assets/models:
 * - animated_pistol.glb: "animated pistol" by DJMaesen, CC-BY-4.0
 * - m4_-_fps_weapon_animations_pack_v.1.glb: "M4 - FPS Weapon Animations Pack (v.1)" by BarcodeGames, CC-BY-4.0
 *
 * Works on the glTF JSON directly (skins and bones must survive untouched):
 * - the artists' long takes are cut into the clips the game plays: draw, fire, reload. Every clip
 *   gets a track for every animated bone (held at the idle pose if the take lacks it), so switching
 *   clips never leaves a part behind;
 * - the M4's specular/glossiness materials become metal/rough (three no longer reads the former);
 * - textures are shrunk and re-encoded as JPEG; tangents, spare UV sets and unseen parts are dropped.
 *
 *   node scripts/build-hands.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'hands-'));
const OUT = 'public/models/hands';
fs.mkdirSync(OUT, { recursive: true });

/** Clips: [source animation, from s, to s]. `idle`: the pose for tracks a take doesn't have. */
const MODELS = [
    {
        src: 'assets/models/weapons/animated_pistol.glb', out: 'pistol.glb', idle: ['allanims', 7.5],
        clips: { draw: ['allanims', 5.7, 7.5], fire: ['allanims', 0, 0.46], reload: ['allanims', 0.46, 2.3] },
        drop: [],
        materials: {
            talon: { color: 1024, normal: 512, orm: 512 },
            arms: { color: 512, normal: 512, orm: 256 },
        },
    },
    {
        src: 'assets/models/weapons/m4_-_fps_weapon_animations_pack_v.1.glb', out: 'm4.glb', idle: ['Reload', 0],
        clips: { draw: ['Draw', 9, 10], fire: ['Fire', 7.5, 8.1], reload: ['Reload', 0, 3] },
        drop: [/^Mag2_M4/, /^Bullet5/], // the spare magazine and loose rounds are never in view
        materials: {
            Hand_D: { color: 512, normal: 512, roughness: 0.75, metalness: 0 },
            Glove_D: { color: 512, normal: 512, roughness: 0.9, metalness: 0 },
            M4_D: { color: 1024, normal: 512, roughness: 0.55, metalness: 0.35 },
        },
    },
];

const jpeg = (bytes, size) => {
    const a = path.join(TMP, 'in'), b = path.join(TMP, 'out.jpg');
    fs.writeFileSync(a, bytes);
    execFileSync('python3', ['-I', '-c', `import sys
from PIL import Image
n = int(sys.argv[3])
Image.open(sys.argv[1]).convert('RGB').resize((n, n), Image.LANCZOS).save(sys.argv[2], quality=86)`, a, b, String(size)]);
    return fs.readFileSync(b);
};

for (const m of MODELS) {
    const buf = fs.readFileSync(m.src);
    const jl = buf.readUInt32LE(12);
    const g = JSON.parse(buf.subarray(20, 20 + jl).toString());
    const bin = buf.subarray(20 + jl + 8);
    const view = (i) => { const v = g.bufferViews[i]; return bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength); };

    // ---- output buffer ----
    const chunks = [], views = [], accessors = [];
    let size = 0;
    const addView = (bytes, target) => {
        const pad = (4 - size % 4) % 4;
        if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
        views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length, ...(target ? { target } : {}) });
        chunks.push(bytes); size += bytes.length;
        return views.length - 1;
    };
    const COMPONENT = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }, COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
    const copied = new Map();
    const copyAccessor = (i, target) => {
        if (copied.has(i)) return copied.get(i);
        const a = g.accessors[i], src = view(a.bufferView), stride = COMPONENT[a.componentType] * COUNT[a.type];
        const step = g.bufferViews[a.bufferView].byteStride ?? stride, at = a.byteOffset ?? 0;
        const out = Buffer.alloc(stride * a.count);
        for (let k = 0; k < a.count; k++) src.copy(out, k * stride, at + k * step, at + k * step + stride);
        accessors.push({ ...a, bufferView: addView(out, target), byteOffset: 0 });
        copied.set(i, accessors.length - 1);
        return accessors.length - 1;
    };
    const floats = (i) => {
        const a = g.accessors[i], src = view(a.bufferView), n = COUNT[a.type], at = a.byteOffset ?? 0;
        if (a.componentType !== 5126) throw new Error('expected float animation data');
        return Array.from({ length: a.count }, (_, k) => Array.from({ length: n }, (_, c) => src.readFloatLE(at + (k * n + c) * 4)));
    };
    const addFloats = (rows, type, range) => {
        const out = Buffer.alloc(rows.length * rows[0].length * 4);
        rows.flat().forEach((v, k) => out.writeFloatLE(v, k * 4));
        const t = rows.map((r) => r[0]);
        accessors.push({ bufferView: addView(out), componentType: 5126, count: rows.length, type, ...(range ? { min: [Math.min(...t)], max: [Math.max(...t)] } : {}) });
        return accessors.length - 1;
    };

    // ---- meshes ----
    for (const node of g.nodes) if (node.mesh !== undefined && m.drop.some((re) => re.test(node.name))) delete node.mesh;
    const used = [...new Set(g.nodes.filter((n) => n.mesh !== undefined).map((n) => n.mesh))];
    const meshes = used.map((i) => ({
        name: g.meshes[i].name,
        primitives: g.meshes[i].primitives.map((p) => ({
            material: p.material, mode: p.mode ?? 4, indices: copyAccessor(p.indices, 34963),
            attributes: Object.fromEntries(Object.entries(p.attributes)
                .filter(([k]) => !/^TANGENT|^TEXCOORD_[1-9]|^COLOR/.test(k)).map(([k, v]) => [k, copyAccessor(v, 34962)])),
        })),
    }));
    for (const node of g.nodes) if (node.mesh !== undefined) node.mesh = used.indexOf(node.mesh);
    const skins = g.skins.map((s) => ({ ...s, inverseBindMatrices: copyAccessor(s.inverseBindMatrices) }));

    // ---- materials ----
    const images = [], textures = [];
    const addTexture = (ref, px) => {
        const bytes = jpeg(view(g.images[g.textures[ref.index].source].bufferView), px);
        images.push({ bufferView: addView(bytes), mimeType: 'image/jpeg' });
        textures.push({ source: images.length - 1, sampler: 0 });
        return { index: textures.length - 1 };
    };
    const usedMats = [...new Set(meshes.flatMap((x) => x.primitives.map((p) => p.material)))];
    const materials = usedMats.map((i) => {
        const s = g.materials[i], want = m.materials[s.name], sg = s.extensions?.KHR_materials_pbrSpecularGlossiness;
        const out = { name: s.name, doubleSided: s.doubleSided ?? false, normalTexture: addTexture(s.normalTexture, want.normal) };
        if (sg) out.pbrMetallicRoughness = {
            baseColorFactor: sg.diffuseFactor, baseColorTexture: addTexture(sg.diffuseTexture, want.color),
            metallicFactor: want.metalness, roughnessFactor: want.roughness,
        };
        else out.pbrMetallicRoughness = {
            baseColorTexture: addTexture(s.pbrMetallicRoughness.baseColorTexture, want.color),
            metallicRoughnessTexture: addTexture(s.pbrMetallicRoughness.metallicRoughnessTexture, want.orm),
        };
        return out;
    });
    for (const x of meshes) for (const p of x.primitives) p.material = usedMats.indexOf(p.material);

    // ---- clips ----
    const tracks = new Map(); // animation name → Map('node.path' → { times, values })
    for (const a of g.animations) {
        tracks.set(a.name, new Map(a.channels.map((c) => {
            const s = a.samplers[c.sampler];
            if (s.interpolation && s.interpolation !== 'LINEAR') throw new Error(`unsupported interpolation ${s.interpolation}`);
            return [`${c.target.node}.${c.target.path}`, { times: floats(s.input).map((r) => r[0]), values: floats(s.output) }];
        })));
    }
    const sample = ({ times, values }, t) => {
        let k = 0;
        while (k < times.length - 1 && times[k + 1] <= t) k++;
        if (k >= times.length - 1 || t <= times[k]) return values[k];
        const f = (t - times[k]) / (times[k + 1] - times[k]), a = values[k], b = values[k + 1];
        const sign = a.length === 4 && a.reduce((s, v, i) => s + v * b[i], 0) < 0 ? -1 : 1;
        const v = a.map((x, i) => x + (b[i] * sign - x) * f);
        if (v.length !== 4) return v;
        const len = Math.hypot(...v);
        return v.map((x) => x / len);
    };
    const needed = new Set(Object.values(m.clips).flatMap(([name]) => [...tracks.get(name).keys()]));
    const animations = Object.entries(m.clips).map(([name, [src, from, to]]) => {
        const samplers = [], channels = [];
        for (const key of needed) {
            const dot = key.indexOf('.'), node = Number(key.slice(0, dot)), p = key.slice(dot + 1);
            const track = tracks.get(src).get(key);
            const idle = tracks.get(m.idle[0]).get(key);
            let times, values;
            if (track) {
                times = [from, ...track.times.filter((t) => t > from + 1e-4 && t < to - 1e-4), to];
                values = times.map((t) => sample(track, t));
                times = times.map((t) => t - from);
            } else if (idle) { times = [0]; values = [sample(idle, m.idle[1])]; } else continue;
            // Parts that don't move need one key, not one per frame.
            if (values.every((v) => v.every((x, i) => Math.abs(x - values[0][i]) < 1e-5))) { times = [0]; values = [values[0]]; }
            samplers.push({ input: addFloats(times.map((t) => [t]), 'SCALAR', true), output: addFloats(values, p === 'rotation' ? 'VEC4' : 'VEC3'), interpolation: 'LINEAR' });
            channels.push({ sampler: samplers.length - 1, target: { node, path: p } });
        }
        return { name, samplers, channels };
    });

    // ---- write ----
    const out = {
        asset: { version: '2.0', generator: 'scripts/build-hands.mjs', extras: g.asset.extras },
        scene: g.scene ?? 0, scenes: g.scenes, nodes: g.nodes, meshes, skins, materials, textures, images,
        samplers: [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }],
        animations, accessors, bufferViews: views, buffers: [{ byteLength: size }],
    };
    const js = Buffer.from(JSON.stringify(out)), jp = Buffer.concat([js, Buffer.alloc((4 - js.length % 4) % 4, 0x20)]);
    const bp = Buffer.concat([...chunks, Buffer.alloc((4 - size % 4) % 4)]);
    const head = Buffer.alloc(12), h1 = Buffer.alloc(8), h2 = Buffer.alloc(8);
    head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + jp.length + bp.length, 8);
    h1.writeUInt32LE(jp.length, 0); h1.write('JSON', 4);
    h2.writeUInt32LE(bp.length, 0); h2.write('BIN\0', 4);
    const file = path.join(OUT, m.out);
    fs.writeFileSync(file, Buffer.concat([head, h1, jp, h2, bp]));
    const tris = meshes.reduce((n, x) => n + x.primitives.reduce((k, p) => k + accessors[p.indices].count / 3, 0), 0);
    console.log(`${file}: ${(fs.statSync(file).size / 1024).toFixed(0)} KB, ${tris} triangles, ${meshes.length} meshes, clips ${Object.keys(m.clips).join(', ')}`);
}
fs.rmSync(TMP, { recursive: true });

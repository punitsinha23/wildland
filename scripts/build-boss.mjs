/**
 * Turns the boss ("Bloodthirsty Zombie Monster", a static glTF frozen mid-stride, no skeleton)
 * into the same asset format as build-zombie.mjs, so the game draws it like any other zombie:
 *
 *   public/models/boss.json + boss.bin   simplified mesh + baked animation texture
 *
 * (Its colour texture is public/textures/boss.jpg, converted from the model's PNG.)
 * There is no rig in the source, so this script makes one: 13 bones placed by hand for THIS
 * model, skin weights from each vertex's position, and clips written as joint angles.
 *
 *   node scripts/build-boss.mjs <unzipped folder with scene.gltf + scene.bin>
 */
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer';

const HEIGHT = 2.7;          // metres: one and a half times a normal zombie (1.79 m)
const MAX_TRIANGLES = 16000;
const FPS = 60; // finer than the other zombies: it's big and slow, so steps would show

const dir = process.argv[2];
if (!dir) { console.error('usage: node scripts/build-boss.mjs <unzipped model folder>'); process.exit(1); }

// --- 1. Read the glTF (quantised attributes), centred and scaled to 1 unit tall ------------------
const gltf = JSON.parse(fs.readFileSync(path.join(dir, 'scene.gltf'), 'utf8'));
const bin = fs.readFileSync(path.join(dir, 'scene.bin'));
function accessor(i) {
    const a = gltf.accessors[i], view = gltf.bufferViews[a.bufferView];
    const size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
    const [bytes, read, max] = { 5120: [1, 'readInt8', 127], 5121: [1, 'readUInt8', 255], 5122: [2, 'readInt16LE', 32767], 5123: [2, 'readUInt16LE', 65535], 5125: [4, 'readUInt32LE', 1], 5126: [4, 'readFloatLE', 1] }[a.componentType];
    const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = view.byteStride ?? size * bytes;
    const out = new Array(a.count * size), k1 = a.normalized ? 1 / max : 1;
    for (let n = 0; n < a.count; n++) for (let k = 0; k < size; k++) out[n * size + k] = bin[read](base + n * stride + k * bytes) * k1;
    return out;
}
const uvScale = gltf.materials[0].pbrMetallicRoughness.baseColorTexture.extensions?.KHR_texture_transform?.scale ?? [1, 1];
const verts = [], seen = new Map(), tris = []; // verts: [x y z nx ny nz u v], exact duplicates welded
for (const mesh of gltf.meshes) for (const p of mesh.primitives) {
    const P = accessor(p.attributes.POSITION), N = accessor(p.attributes.NORMAL), T = accessor(p.attributes.TEXCOORD_0);
    const ids = [];
    for (let i = 0; i < P.length / 3; i++) {
        const l = Math.hypot(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]) || 1;
        const v = [P[i * 3], P[i * 3 + 1], P[i * 3 + 2], N[i * 3] / l, N[i * 3 + 1] / l, N[i * 3 + 2] / l, T[i * 2] * uvScale[0], T[i * 2 + 1] * uvScale[1]];
        const key = v.map((x) => x.toFixed(4)).join();
        if (!seen.has(key)) { seen.set(key, verts.length); verts.push(v); }
        ids.push(seen.get(key));
    }
    for (const i of accessor(p.indices)) tris.push(ids[i]);
}
const box = new THREE.Box3();
for (const v of verts) box.expandByPoint(new THREE.Vector3(v[0], v[1], v[2]));
const centre = box.getCenter(new THREE.Vector3()).toArray(), tall = box.max.y - box.min.y;
for (const v of verts) for (let k = 0; k < 3; k++) v[k] = (v[k] - centre[k]) / tall;

// --- 2. Simplify, keep only the vertices still used ---------------------------------------------
await MeshoptSimplifier.ready;
const [simplified] = MeshoptSimplifier.simplifyWithAttributes(
    Uint32Array.from(tris), Float32Array.from(verts.flatMap((v) => v.slice(0, 3))), 3,
    Float32Array.from(verts.flatMap((v) => v.slice(3))), 5, [0.2, 0.2, 0.2, 0.3, 0.3], null, MAX_TRIANGLES * 3, 0.1);
const remap = new Map(), kept = [];
const index = Array.from(simplified, (i) => {
    if (!remap.has(i)) { remap.set(i, kept.length); kept.push(verts[i]); }
    return remap.get(i);
});

// --- 3. The skeleton, in model units (1 unit tall, y −0.5…0.5, facing +Z; "R" = +X) -------------
// The legs as they're frozen in the model: R striding forward, L trailing, up on its toes.
const LEGS = {
    L: { hip: [-0.08, 0.02, -0.02], knee: [-0.09, -0.25, 0.0], ankle: [-0.07, -0.38, -0.26], footPitch: 0.95 },
    R: { hip: [0.08, 0.02, 0.0], knee: [0.07, -0.13, 0.27], ankle: [0.11, -0.41, 0.18], footPitch: 0 },
};
for (const l of Object.values(LEGS)) {
    const seg = (a, b) => { const dy = b[1] - a[1], dz = b[2] - a[2], d = Math.hypot(dy, dz); return { y: dy / d, z: dz / d, len: d, angle: Math.atan2(dz, -dy) /* forward of straight down */ }; };
    l.thigh = seg(l.hip, l.knee); l.shin = seg(l.knee, l.ankle);
}
const BONES = [ // name, parent, joint
    ['pelvis', -1, [0, 0.05, -0.03]], ['chest', 0, [0, 0.12, 0]], ['head', 1, [-0.026, 0.34, 0.2]],
    ['armL', 1, [-0.17, 0.32, 0.1]], ['foreL', 3, [-0.26, 0.18, 0.08]],
    ['armR', 1, [0.17, 0.32, 0.1]], ['foreR', 5, [0.26, 0.18, 0.15]],
    ['thighL', 0, LEGS.L.hip], ['shinL', 7, LEGS.L.knee], ['footL', 8, LEGS.L.ankle],
    ['thighR', 0, LEGS.R.hip], ['shinR', 10, LEGS.R.knee], ['footR', 11, LEGS.R.ankle],
];
const B = Object.fromEntries(BONES.map(([name], i) => [name, i]));
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Which bones move a vertex: { bone index: weight }. */
function weigh([x, y, z]) {
    const w = {}, add = (b, k) => { if (k > 0.001) w[b] = (w[b] ?? 0) + k; };
    const side = x < 0 ? 'L' : 'R', ax = Math.abs(x);
    // The arms hang clear of the body, so they're simply everything far enough out.
    // Below the elbow the edge is sharp, so rags on the trousers right beside a hand stay with the leg
    // (the R hand ends at y −0.15; the L claws curl further in, low down).
    const edge = x < 0 && y < -0.25 ? 0.172 : 0.184;
    const arm = x > 0 && y < -0.15 ? 0 : y > 0.2 ? smooth(0.125, 0.19, ax) : smooth(edge - 0.004, edge, ax);
    const fore = 1 - smooth(0.12, 0.24, y);
    add(B['fore' + side], arm * fore); add(B['arm' + side], arm * (1 - fore));
    const body = 1 - arm;
    if (body <= 0.001) return w;
    if (y > 0.22) {
        const head = smooth(0.17, 0.25, z) * smooth(0.24, 0.31, y) * (1 - smooth(0.06, 0.09, Math.abs(x + 0.026)));
        add(B.head, body * head); add(B.chest, body * (1 - head));
        return w;
    }
    const chest = smooth(0.06, 0.2, y);
    add(B.chest, body * chest);
    const lower = body * (1 - chest);
    const right = z > 0.1 ? (x > -0.06 ? 1 : 0) // only the striding leg reaches this far forward…
        : z < -0.05 && y < -0.14 ? 0            // …and only the trailing one this far back
        : y < -0.14 ? (x > 0 ? 1 : 0) : smooth(-0.03, 0.03, x);
    for (const [k, part] of [['L', 1 - right], ['R', right]]) {
        const l = LEGS[k];
        // How far past a joint, along the direction halfway between its two bones.
        const past = (joint, dy, dz) => ((y - joint[1]) * dy + (z - joint[2]) * dz) / Math.hypot(dy, dz);
        const thigh = y < -0.14 ? 1 : smooth(-0.04, 0.12, past(l.hip, l.thigh.y, l.thigh.z));
        const shin = smooth(-0.05, 0.05, past(l.knee, l.thigh.y + l.shin.y, l.thigh.z + l.shin.z));
        const foot = shin * smooth(-0.03, 0.04, past(l.ankle, l.shin.y, l.shin.z));
        add(B.pelvis, lower * part * (1 - thigh));
        add(B['thigh' + k], lower * part * thigh * (1 - shin));
        add(B['shin' + k], lower * part * thigh * (shin - foot));
        add(B['foot' + k], lower * part * thigh * foot);
    }
    return w;
}

// --- 4. Clips: joint angles (radians, about X unless an array [x, y, z]) as a function of 0…1 ----
// Negative X swings a limb forward / bends the body back.
const TAU = Math.PI * 2, sin = Math.sin, cos = Math.cos;
/**
 * Pose the legs by where they should END UP: thigh angle (forward of straight down), knee bend
 * and foot pitch (toes down) for each. Undoes the frozen stride, and sets the pelvis height
 * so the lower foot stands on the ground.
 */
function legs(tL, kL, fL, tR, kR, fR, hop = 0) {
    const out = {};
    let y = null;
    for (const [k, t, knee, f] of [['L', tL, kL, fL], ['R', tR, kR, fR]]) {
        const l = LEGS[k], thigh = l.thigh.angle - t, shin = l.shin.angle - (t - knee), foot = f - l.footPitch; // world rotations
        out['thigh' + k] = thigh; out['shin' + k] = shin - thigh; out['foot' + k] = foot - shin;
        const down = l.thigh.len * cos(t) + l.shin.len * cos(t - knee) + 0.09 * cos(f) + 0.11 * Math.max(0, sin(f));
        // The lower foot carries it; a soft maximum, so the weight rolls over from one foot to the other.
        const h = down - 0.5 - l.hip[1];
        y = y === null ? h : (y + h + Math.sqrt((y - h) ** 2 + 0.0004)) / 2;
    }
    return { ...out, y: y + hop };
}
const arms = (x, outward, fore) => ({ armL: [x, 0, -outward], armR: [x, 0, outward], foreL: fore, foreR: fore });
function stride(p, swing, bend, lean, armSwing, hop) {
    const a = p * TAU, l = sin(a);
    // A knee bends, toes trailing, while its leg travels forward.
    const lift = (c) => ((1 + c) / 2) ** 2; // eases in and out, no snap as the foot leaves the ground
    const lL = lift(cos(a)), lR = lift(-cos(a));
    return {
        ...legs(0.3 + l * swing, 0.45 + lL * bend, lL * 0.5, 0.3 - l * swing, 0.45 + lR * bend, lR * 0.5, hop * cos(a) ** 2),
        pelvis: [0, l * 0.1, 0], chest: [lean, -l * 0.22, l * 0.05], head: [-lean * 0.7, l * 0.1, 0],
        armL: [l * armSwing - 0.2, 0, -0.1], armR: [-l * armSwing - 0.2, 0, 0.1], foreL: -0.3, foreR: -0.3,
    };
}
const CLIPS = [
    ['idle', 2.6, true, (p) => ({ ...legs(0.35, 0.55, 0, 0.2, 0.5, 0), chest: 0.04 * sin(p * TAU), head: [0.05 * sin(p * TAU + 1), 0.2 * sin(p * TAU), 0], ...arms(0.03 * sin(p * TAU), 0.05, -0.1) })],
    ['walk', 1.6, true, (p) => stride(p, 0.42, 0.55, 0.05, 0.35, 0)],
    ['run', 0.62, true, (p) => stride(p, 0.65, 0.9, 0.15, 0.7, 0.02)],
    // Rear up, claws overhead (0…0.5), bring them down (hits at 0.58 = slamAt / swingSeconds), recover.
    ['attack', 1.6, true, (p) => {
        const up = smooth(0, 0.45, p) * (1 - smooth(0.49, 0.58, p)), hit = smooth(0.49, 0.58, p) * (1 - smooth(0.7, 1, p));
        return {
            ...legs(0.4 + 0.3 * hit - 0.15 * up, 0.5 + 0.4 * hit - 0.2 * up, 0, 0.1 + 0.4 * hit, 0.4 + 0.5 * hit - 0.15 * up, 0),
            chest: -0.5 * up + 0.4 * hit, head: 0.25 * up - 0.4 * hit,
            ...arms(-2.1 * up - 0.9 * hit, 0.15 * up, -0.5 * up - 0.2 * hit),
        };
    }],
    // Topples about its feet (`tip`), onto its back or its face, limbs going slack.
    ['fallBack', 1.2, false, (p) => {
        const t = p * p, q = smooth(0.2, 1, p);
        return { ...legs(0.3 - 0.1 * q, 0.5 - 0.1 * q, 0.5 * q, 0.2 + 0.2 * q, 0.5 + 0.2 * q, 0.4 * q), tip: -1.4 * t, tipY: 0.02 * t, chest: -0.35 * q, head: -0.25 * q, ...arms(-0.2 * q, 0.4 * q, -0.2) };
    }],
    ['fallForward', 1.2, false, (p) => {
        const t = p * p, q = smooth(0.2, 1, p);
        return { ...legs(0.3 - 0.3 * q, 0.5 - 0.3 * q, 0.9 * q, 0.2 - 0.1 * q, 0.5 - 0.2 * q, 0.9 * q), tip: 1.4 * t, tipY: 0.16 * t, chest: -0.2 * q, head: [-0.5 * q, 0.4 * q, 0], ...arms(0.8 * q, 0.3 * q, 0.1) };
    }],
];

function pose(angles) {
    const out = [];
    const root = new THREE.Matrix4();
    if (angles.tip) { // the whole body about its feet
        root.makeTranslation(0, -0.5 + (angles.tipY ?? 0), 0).multiply(new THREE.Matrix4().makeRotationX(angles.tip))
            .multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0));
    }
    root.multiply(new THREE.Matrix4().makeTranslation(0, angles.y ?? 0, 0));
    for (const [name, parent, j] of BONES) {
        const a = angles[name] ?? 0, [x, y, z] = Array.isArray(a) ? a : [a, 0, 0];
        out.push((parent < 0 ? root.clone() : out[parent].clone())
            .multiply(new THREE.Matrix4().makeTranslation(...j))
            .multiply(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(x, y, z, 'XYZ')))
            .multiply(new THREE.Matrix4().makeTranslation(-j[0], -j[1], -j[2])));
    }
    return out;
}

// --- 5. Model units → metres, feet on y = 0 --------------------
const N = new THREE.Matrix4().makeScale(HEIGHT, HEIGHT, HEIGHT).multiply(new THREE.Matrix4().makeTranslation(0, 0.5, 0));
const Ninv = N.clone().invert();
const rows = [], clips = [];
for (const [name, duration, loop, fn] of CLIPS) {
    const n = Math.round(duration * FPS), frames = loop ? n : n + 1; // looping: the last frame wraps to the first
    clips.push({ name, start: rows.length, frames, fps: FPS, duration, loop });
    for (let f = 0; f < frames; f++) {
        rows.push(pose(fn(f / n)).flatMap((m) => {
            const e = m.premultiply(N).multiply(Ninv).elements;
            return [e[0], e[4], e[8], e[12], e[1], e[5], e[9], e[13], e[2], e[6], e[10], e[14]];
        }));
    }
}

// --- 6. Write (same layout as build-zombie.mjs) --------------------------------------------------
const skinIndex = [], skinWeight = [];
for (const v of kept) {
    const top = Object.entries(weigh(v)).sort((a, b) => b[1] - a[1]).slice(0, 4);
    const sum = top.reduce((t, [, k]) => t + k, 0);
    for (let k = 0; k < 4; k++) { skinIndex.push(top[k] ? +top[k][0] : 0); skinWeight.push(top[k] ? top[k][1] / sum : 0); }
}
const p = new THREE.Vector3();
const chunks = [];
let offset = 0;
const add = (typed) => {
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    chunks.push(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength));
    const entry = { offset, length: typed.length, type: typed.constructor.name };
    offset += typed.byteLength;
    return entry;
};
const layout = {
    position: add(Float32Array.from(kept.flatMap((v) => p.set(v[0], v[1], v[2]).applyMatrix4(N).toArray()))),
    normal: add(Float32Array.from(kept.flatMap((v) => v.slice(3, 6)))),
    uv: add(Float32Array.from(kept.flatMap((v) => v.slice(6)))),
    skinIndex: add(Uint8Array.from(skinIndex)),
    skinWeight: add(Float32Array.from(skinWeight)),
    index: add(kept.length < 65536 ? Uint16Array.from(index) : Uint32Array.from(index)),
    anim: add(Uint16Array.from(rows.flat(), (x) => THREE.DataUtils.toHalfFloat(x))),
};
fs.writeFileSync('public/models/boss.bin', Buffer.concat(chunks));
fs.writeFileSync('public/models/boss.json', JSON.stringify({
    vertices: kept.length, triangles: index.length / 3, bones: BONES.length,
    animTexture: { width: BONES.length * 3, height: rows.length, format: 'RGBA half float' },
    height: HEIGHT, length: HEIGHT * 0.72, footY: 0, clips, layout,
}, null, 1));
console.log(`boss: ${kept.length} vertices, ${index.length / 3} triangles, ${rows.length} frames, ${(offset / 1024).toFixed(0)} KB`);

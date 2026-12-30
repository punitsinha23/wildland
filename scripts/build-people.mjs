/**
 * Builds the zombies (a woman, a man, and one that crawls) in the format build-zombie.mjs describes:
 *
 *   public/models/zombie-{woman,man,crawler}.json + .bin   simplified mesh + baked animation texture
 *
 * The woman comes rigged, with a shambling walk; a second model of her has an attack. The man is a
 * statue with no skeleton, so his is made here: joints placed by hand for THIS model, each vertex given
 * to the nearest body part, and the borders between parts smoothed.
 *
 * Neither has every move the game needs. The rest come from zombies the game used before
 * (scripts/zombie-moves: how each of their bones turns, frame by frame) and are carried over bone by bone.
 *
 *   node scripts/build-people.mjs assets/models/characters/fuse_female_zombie_1.glb assets/models/characters/zombie_hard_attack_animation.glb assets/models/characters/Zombie_Male_AAA
 *
 * (Textures: scripts/zombie-textures.py.)
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MeshoptSimplifier } from 'meshoptimizer';

globalThis.self = globalThis;
globalThis.window = globalThis;
globalThis.ProgressEvent ??= class extends Event { constructor(t, o = {}) { super(t); Object.assign(this, o); } };
const THREE = await import('three');
const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
await MeshoptSimplifier.ready;

const FPS = 30;
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// The body parts every skeleton here is described with; `L` is +X (everyone faces +Z).
const PARTS = ['pelvis', 'spine', 'spine1', 'chest', 'neck', 'head',
    ...['L', 'R'].flatMap((s) => ['clav', 'arm', 'fore', 'hand', 'thigh', 'shin', 'foot', 'toe'].map((p) => p + s))];

// --- 1. Frames -----------------------------------------------------------------------------------
// A part's frame in its rest pose: along the bone, and which way its front faces. Two skeletons whose
// frames line up are in the same pose, whatever pose each was modelled in.

/** Rotation whose X axis is `along` and whose Y axis is (as near as can be) `front`. */
function frame(along, front) {
    const x = along.clone().normalize(), y = front.clone().addScaledVector(x, -front.dot(x)).normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
}
const FRONT = V(0, 0, 1), UP = V(0, 1, 0);
/** Frames for a skeleton standing straight, arms out (T) or down and out (A). `J`: joint positions. */
export function uprightFrames(J) {
    const F = {}, dir = (a, b) => J[b].clone().sub(J[a]);
    for (const [p, next] of [['pelvis', 'spine'], ['spine', 'spine1'], ['spine1', 'chest'], ['chest', 'neck'], ['neck', 'head']]) F[p] = frame(p === 'pelvis' ? UP : dir(p, next), FRONT);
    F.head = frame(UP, FRONT);
    for (const s of ['L', 'R']) {
        F['clav' + s] = frame(UP, FRONT);
        F['arm' + s] = frame(dir('arm' + s, 'fore' + s), FRONT);
        F['fore' + s] = frame(dir('fore' + s, 'hand' + s), FRONT);
        F['hand' + s] = F['fore' + s]; // hands hang from the forearm the way each model has them
        F['thigh' + s] = frame(dir('thigh' + s, 'shin' + s), FRONT);
        F['shin' + s] = frame(dir('shin' + s, 'foot' + s), FRONT);
        const toes = dir('foot' + s, 'toe' + s).setY(0);
        F['foot' + s] = F['toe' + s] = frame(toes, UP);
    }
    return F;
}

// --- 2. Moves: where they come from ----------------------------------------------------------------
// A move is, per frame: how each part turned (world), where the pelvis is, and how low the body
// reaches; in units of the leg length of whoever made it.

function legLength(J) { return J.thighL.distanceTo(J.shinL) + J.shinL.distanceTo(J.footL); }

/** From a baked zombie: `slots` says which of its (unnamed) bones is which part. */
function bakedMoves(file, slots) {
    const meta = JSON.parse(fs.readFileSync(`scripts/zombie-moves/${file}.json`)), raw = fs.readFileSync(`scripts/zombie-moves/${file}.bin`);
    const bin = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), L = meta.layout;
    const arr = (k, T) => new T(bin, L[k].offset, L[k].length);
    const P = arr('position', Float32Array), SI = arr('skinIndex', Uint8Array), SW = arr('skinWeight', Float32Array);
    const anim = Float32Array.from(arr('anim', Uint16Array), THREE.DataUtils.fromHalfFloat), n = meta.bones, rows = anim.length / (n * 12);
    const K = (row, b) => { const o = (row * n + b) * 12, a = anim; return new THREE.Matrix4().set(a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 6], a[o + 7], a[o + 8], a[o + 9], a[o + 10], a[o + 11], 0, 0, 0, 1); };
    // Where each bone's skin is, on average.
    const centre = Array.from({ length: n }, () => V(0, 0, 0)), weight = new Float32Array(n);
    for (let i = 0; i < SI.length; i++) { const v = (i >> 2) * 3; centre[SI[i]].add(V(P[v], P[v + 1], P[v + 2]).multiplyScalar(SW[i])); weight[SI[i]] += SW[i]; }
    centre.forEach((c, i) => c.divideScalar(weight[i] || 1));
    // A joint is the one point two neighbouring bones always agree on: least squares over all frames,
    // leaning slightly towards the middle of the two (a hinge agrees along its whole axis).
    const joint = (p, c) => {
        const A = new Float64Array(9), B = new Float64Array(3), guess = centre[p].clone().add(centre[c]).multiplyScalar(0.5);
        for (let f = 0; f < rows; f += 3) {
            const a = K(f, c).elements, b = K(f, p).elements;
            for (let r = 0; r < 3; r++) {
                const m = [a[r] - b[r], a[4 + r] - b[4 + r], a[8 + r] - b[8 + r]], t = b[12 + r] - a[12 + r];
                for (let i = 0; i < 3; i++) { B[i] += m[i] * t; for (let k = 0; k < 3; k++) A[i * 3 + k] += m[i] * m[k]; }
            }
        }
        const lean = (A[0] + A[4] + A[8]) * 0.01 + 1e-9;
        for (let i = 0; i < 3; i++) { A[i * 4] += lean; B[i] += lean * guess.getComponent(i); }
        return V(...B).applyMatrix3(new THREE.Matrix3().set(...A).invert());
    };
    const s = slots, J = { pelvis: centre[s.pelvis], spine: joint(s.pelvis, s.spine) };
    J.spine1 = s.spine1 === s.spine ? J.spine : joint(s.spine, s.spine1);
    J.chest = s.chest === s.spine1 ? centre[s.chest] : joint(s.spine1, s.chest);
    J.neck = joint(s.chest, s.neck); J.head = joint(s.neck, s.head);
    for (const k of ['L', 'R']) {
        J['clav' + k] = joint(s.chest, s['clav' + k]); J['arm' + k] = joint(s['clav' + k], s['arm' + k]);
        J['fore' + k] = joint(s['arm' + k], s['fore' + k]); J['hand' + k] = joint(s['fore' + k], s['hand' + k]);
        J['thigh' + k] = joint(s.pelvis, s['thigh' + k]); J['shin' + k] = joint(s['thigh' + k], s['shin' + k]);
        J['foot' + k] = joint(s['shin' + k], s['foot' + k]); J['toe' + k] = centre[s['toe' + k]];
    }
    const F = uprightFrames(J), unit = Math.cbrt(K(0, s.pelvis).determinant()) * legLength(J);
    return Object.fromEntries(meta.clips.map((c) => [c.name, {
        duration: c.duration, frames: Array.from({ length: c.frames }, (_, f) => {
            const row = c.start + f, M = Array.from({ length: n }, (_, b) => K(row, b));
            const turn = {};
            for (const p of PARTS) turn[p] = turnOf(M[s[p]]).multiply(F[p]);
            return { turn, pelvis: J.pelvis.clone().applyMatrix4(M[s.pelvis]).divideScalar(unit), low: lowest(P, SI, SW, M) / unit };
        }),
    }]));
}
const turnOf = (m) => { const q = new THREE.Quaternion(); m.decompose(V(0, 0, 0), q, V(0, 0, 0)); return q; };
function lowest(P, SI, SW, M) {
    let low = Infinity;
    for (let i = 0; i < P.length / 3; i++) {
        let y = 0;
        for (let k = 0; k < 4; k++) { const w = SW[i * 4 + k]; if (w > 0) { const e = M[SI[i * 4 + k]].elements; y += w * (e[1] * P[i * 3] + e[5] * P[i * 3 + 1] + e[9] * P[i * 3 + 2] + e[13]); } }
        low = Math.min(low, y);
    }
    return low;
}

/**
 * A rigged .glb (textures left out): its merged skin in rest pose, its joints, and one of its clips (`clip`: which).
 * `face`: turn it to face +Z (left is +X) and stand it on the origin, for a model made facing elsewhere.
 */
export async function loadRigged(file, names, clipIndex = 0, { face = false } = {}) {
    const raw = fs.readFileSync(file), end = 20 + raw.readUInt32LE(12), j = JSON.parse(raw.toString('utf8', 20, end));
    j.buffers[0].uri = 'data:application/octet-stream;base64,' + raw.subarray(end + 8).toString('base64');
    delete j.images; delete j.textures; delete j.samplers;
    j.materials = j.materials.map((m) => ({ name: m.name }));
    const gltf = await new Promise((res, rej) => new GLTFLoader().parse(JSON.stringify(j), '', res, rej));
    const meshes = [];
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
    // Every bone any of the meshes uses, with its rest position.
    const bones = new Map(); // bone → { inverse }
    for (const m of meshes) m.skeleton.bones.forEach((b, i) => bones.has(b) || bones.set(b, { mesh: m, inverse: m.skeleton.boneInverses[i].clone(), rest: V(0, 0, 0).setFromMatrixPosition(m.skeleton.boneInverses[i].clone().invert()) }));
    const list = [...bones.keys()];
    const find = (n) => { const b = list.find((o) => names(o.name) === n); if (!b) throw new Error(`${file}: no bone for ${n}`); return b; };
    const part = Object.fromEntries(PARTS.map((p) => [p, find(p)]));
    // The turn (and shift) that faces it the right way: from left hip to right hip must point along −X.
    const fix = new THREE.Matrix4();
    if (face) {
        const across = bones.get(part.thighR).rest.clone().sub(bones.get(part.thighL).rest).setY(0).normalize();
        fix.makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(across, V(-1, 0, 0)));
        const centre = bones.get(part.pelvis).rest.clone().applyMatrix4(fix);
        // …and its lowest point (the soles) on the ground, skinned as it stands at the start of its first clip
        // (taken to be standing), as `at` poses it: neither the bind matrix nor the mesh's own transform alone
        // says where that is. Every clip of the file gets the same shift. The turn is about Y: heights stay.
        const probe = new THREE.AnimationMixer(gltf.scene);
        probe.clipAction(gltf.animations[0]).play();
        probe.setTime(0);
        gltf.scene.updateMatrixWorld(true);
        let floor = Infinity;
        const v = V(0, 0, 0);
        for (const m of meshes) {
            const p = m.geometry.attributes.position;
            for (let i = 0; i < p.count; i++) floor = Math.min(floor, m.applyBoneTransform(i, v.fromBufferAttribute(p, i)).applyMatrix4(m.matrixWorld).y);
        }
        probe.stopAllAction();
        probe.uncacheRoot(gltf.scene);
        fix.premultiply(new THREE.Matrix4().makeTranslation(-centre.x, -floor, -centre.z));
    }
    const unfix = fix.clone().invert();
    for (const b of bones.values()) b.rest.applyMatrix4(fix);
    const J = Object.fromEntries(PARTS.map((p) => [p, bones.get(part[p]).rest]));
    const mixer = new THREE.AnimationMixer(gltf.scene), clip = gltf.animations[clipIndex];
    mixer.clipAction(clip).play();
    /** Skinning matrix of every bone at `t`, rest space → scene. */
    const at = (t) => {
        mixer.setTime(Math.min(clip.duration - 1e-4, t)); gltf.scene.updateMatrixWorld(true);
        return new Map(list.map((b) => { const { mesh, inverse } = bones.get(b); return [b, fix.clone().multiply(mesh.matrixWorld).multiply(mesh.bindMatrixInverse).multiply(b.matrixWorld).multiply(inverse).multiply(unfix)]; }));
    };
    /** A mesh's bind matrix, then the turn: its vertices into rest space. */
    const bind = (m) => fix.clone().multiply(m.bindMatrix);
    return { meshes, bones, list, part, J, at, bind, duration: clip.duration };
}
/** A rigged model's own clip as a move. */
export function ownMove(rig) {
    const F = uprightFrames(rig.J), P = [], SI = [], SW = [];
    for (const m of rig.meshes) {
        const g = m.geometry.attributes, p = V(0, 0, 0);
        for (let i = 0; i < g.position.count; i += 3) {
            P.push(...p.fromBufferAttribute(g.position, i).applyMatrix4(rig.bind(m)).toArray());
            for (let k = 0; k < 4; k++) { SI.push(rig.list.indexOf(m.skeleton.bones[g.skinIndex.getComponent(i, k)])); SW.push(g.skinWeight.getComponent(i, k)); }
        }
    }
    const frames = [];
    for (let f = 0; f <= Math.round(rig.duration * FPS); f++) {
        const M = rig.at(f / FPS), unit = Math.cbrt(M.get(rig.part.pelvis).determinant()) * legLength(rig.J), turn = {};
        for (const p of PARTS) turn[p] = turnOf(M.get(rig.part[p])).multiply(F[p]);
        frames.push({ turn, pelvis: rig.J.pelvis.clone().applyMatrix4(M.get(rig.part.pelvis)).divideScalar(unit), low: lowest(P, SI, SW, rig.list.map((b) => M.get(b))) / unit });
    }
    return { duration: rig.duration, frames };
}

const mix = (a, b, t) => ({
    turn: Object.fromEntries(PARTS.map((p) => [p, a.turn[p].clone().slerp(b.turn[p], t)])),
    pelvis: a.pelvis.clone().lerp(b.pelvis, t), low: a.low + (b.low - a.low) * t,
});
/** The pose at `t` seconds. */
function sample(move, t, loop) {
    const n = move.frames.length, x = (t / move.duration) * (loop ? n : n - 1), i = Math.floor(x + 1e-6);
    return mix(move.frames[loop ? i % n : Math.min(i, n - 1)], move.frames[loop ? (i + 1) % n : Math.min(i + 1, n - 1)], Math.max(0, x - i));
}
/** Cut [from, to] (s) out of a move and make it loop: its last `blend` seconds ease into what came before `from`. */
export function cut(move, from, to, blend) {
    const n = Math.round((to - from) * FPS), frames = [];
    for (let f = 0; f < n; f++) {
        const t = from + f / FPS, k = smooth(to - blend, to, t), a = sample(move, t, false);
        frames.push(k > 0 ? mix(a, sample(move, Math.max(0, t - (to - from)), false), k) : a);
    }
    return { duration: to - from, frames };
}
/** Play on the spot: drop the steady travel of a walk, or (`still`) all of it. */
export function onTheSpot(move, still = false) {
    const a = move.frames[0].pelvis, b = move.frames.at(-1).pelvis, n = move.frames.length;
    const mid = move.frames.reduce((s, f, i) => s.add(f.pelvis).addScaledVector(b.clone().sub(a), -i / (n - 1)), V(0, 0, 0)).divideScalar(n);
    return { ...move, travel: b.z - a.z, frames: move.frames.map((f, i) => {
        const gone = still ? f.pelvis : mid.clone().addScaledVector(b.clone().sub(a), i / (n - 1));
        return { ...f, pelvis: V(f.pelvis.x - gone.x, f.pelvis.y, f.pelvis.z - gone.z) };
    }) };
}
export const lasting = (move, duration) => ({ ...move, duration });
/** One move's legs and body with another's arms (`k`: how far they get there), in step. */
export function withArms(move, arms, k) {
    return { ...move, frames: move.frames.map((f, i) => {
        const a = sample(arms, (i / move.frames.length) * arms.duration, true), turn = { ...f.turn };
        for (const p of ['clav', 'arm', 'fore', 'hand']) for (const s of ['L', 'R']) turn[p + s] = f.turn[p + s].clone().slerp(a.turn[p + s], typeof k === 'number' ? k : k[s]);
        return { ...f, turn };
    }) };
}

/** The same move with left and right swapped. */
export function mirrored(move) {
    const other = (p) => (/[LR]$/.test(p) ? p.slice(0, -1) + (p.endsWith('L') ? 'R' : 'L') : p), m = new THREE.Matrix4();
    const flip = (q) => { // reflected in x; a part's third axis changes hands with it
        const e = m.makeRotationFromQuaternion(q).elements;
        for (const i of [0, 4, 8]) e[i] *= -1;
        for (const i of [8, 9, 10]) e[i] *= -1;
        return new THREE.Quaternion().setFromRotationMatrix(m);
    };
    return { ...move, frames: move.frames.map((f) => ({ ...f, pelvis: V(-f.pelvis.x, f.pelvis.y, f.pelvis.z), turn: Object.fromEntries(PARTS.map((p) => [p, flip(f.turn[other(p)])])) })) };
}
/** Less of a hunch (`k` 0…1), and the head up, looking at you. */
export function upright(move, k) {
    const straight = frame(UP, FRONT);
    return { ...move, frames: move.frames.map((f) => {
        const turn = { ...f.turn };
        for (const p of ['spine', 'spine1', 'chest', 'neck', 'head']) turn[p] = f.turn[p].clone().slerp(straight, p === 'head' ? Math.min(1, k * 1.5) : k);
        return { ...f, turn };
    }) };
}

/** Longer steps (`k` > 1): the thighs swing further from straight down, the knees bend as they did. */
export function striding(move, k) {
    const down = frame(V(0, -1, 0), FRONT);
    return { ...move, frames: move.frames.map((f) => {
        const turn = { ...f.turn };
        for (const s of ['L', 'R']) {
            const from = f.turn['thigh' + s], rel = down.clone().invert().multiply(from);
            if (rel.w < 0) rel.set(-rel.x, -rel.y, -rel.z, -rel.w);
            const half = Math.acos(Math.min(1, rel.w)), grow = half > 1e-4 ? Math.sin(half * k) / Math.sin(half) : 1;
            const to = down.clone().multiply(new THREE.Quaternion(rel.x * grow, rel.y * grow, rel.z * grow, Math.cos(half * k)));
            const extra = to.clone().multiply(from.clone().invert());
            for (const p of ['thigh', 'shin', 'foot', 'toe']) turn[p + s] = extra.clone().multiply(f.turn[p + s]);
        }
        return { ...f, turn };
    }) };
}
/**
 * Weight in a walk or run: the upper body rolls over the leg it stands on (`roll`°) and the shoulders twist
 * against the hips (`twist`°), in step with the legs (read from how far forward each thigh is swung), and
 * the head lags a little behind the chest. A big body that moves like this stops looking carved.
 */
export function swaying(move, roll, twist) {
    const swing = (q) => { const d = V(1, 0, 0).applyQuaternion(q); return Math.atan2(d.z, -d.y); }; // thigh forward of straight down
    const s = move.frames.map((f) => swing(f.turn.thighL) - swing(f.turn.thighR));
    const top = Math.max(...s.map(Math.abs)) || 1, n = s.length;
    // Each part's turn here is its own (not added to its parent's): [share of the roll, share of the twist].
    const share = { pelvis: [0.35, -0.35], spine: [0.5, 0.4], spine1: [0.7, 0.7], chest: [0.85, 1], neck: [0.55, 0.5], head: [0.25, 0.15] };
    const turnBy = (kr, kt, u, du) => new THREE.Quaternion().setFromEuler(new THREE.Euler(0, kt * twist * u * Math.PI / 180, kr * roll * du * Math.PI / 180, 'YXZ'));
    return { ...move, frames: move.frames.map((f, i) => {
        const u = s[i] / top, du = Math.max(-1, Math.min(1, (s[(i + 1) % n] - s[(i - 1 + n) % n]) / (2 * top) * n / (2 * Math.PI))); // the swing's rate (−1…1), a quarter beat on
        const turn = { ...f.turn };
        for (const [p, [kr, kt]] of Object.entries(share)) turn[p] = turnBy(kr, kt, u, du).multiply(f.turn[p]);
        // The arms hang from the chest: they go where it goes.
        const chest = turnBy(...share.chest, u, du);
        for (const sd of ['L', 'R']) for (const p of ['clav', 'arm', 'fore', 'hand']) turn[p + sd] = chest.clone().multiply(f.turn[p + sd]);
        return { ...f, turn };
    }) };
}

/** Throw the upper body forward by `deg`, eyes still ahead. */
export function leaning(move, deg) {
    const share = { pelvis: 0.25, spine: 0.5, spine1: 0.8, neck: 0.7, head: 0.25 };
    return { ...move, frames: move.frames.map((f) => ({ ...f, turn: Object.fromEntries(PARTS.map((p) => {
        const k = /^(thigh|shin|foot|toe)/.test(p) ? 0 : share[p] ?? 1;
        return [p, new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), k * deg * Math.PI / 180).multiply(f.turn[p])];
    })) })) };
}

// --- 2b. Moves made here ---------------------------------------------------------------------------

const RAD = Math.PI / 180, STRAIGHT = frame(UP, FRONT), DOWN = V(0, -1, 0);
/** A wave that fits `k` (whole) times into a loop. */
const wave = (u, k, at = 0) => Math.sin(2 * Math.PI * (k * u + at));
/** An arm part pointing along `d` ([out to its side, up, ahead]); `roll`: 0 = thumb up, 90 = palm down. */
function pointing(s, d, roll) {
    const sg = s === 'L' ? 1 : -1, to = V(d[0] * sg, d[1], d[2]).normalize();
    return new THREE.Quaternion().setFromAxisAngle(to, sg * roll * RAD)
        .multiply(new THREE.Quaternion().setFromUnitVectors(DOWN, to)).multiply(frame(DOWN, FRONT));
}
/** Between keys [when, upper arm, forearm], easing in and out of each. */
function armAt(keys, u) {
    u -= Math.floor(u);
    const i = keys.findLastIndex((k) => k[0] <= u), a = keys[i], b = keys[i + 1] ?? [1 + keys[0][0], keys[0][1], keys[0][2]];
    const t = smooth(a[0], b[0], u), m = (p, q) => p.map((x, k) => x + (q[k] - x) * t);
    return [m(a[1], b[1]), m(a[2], b[2])];
}
/** Put an arm (and its drooping, clawed hand) somewhere, `k` of the way from where it is. */
function setArm(turn, s, [upper, fore], roll = 60, k = 1) {
    turn['arm' + s] = turn['arm' + s].clone().slerp(pointing(s, upper, roll * 0.6), k);
    turn['fore' + s] = turn['fore' + s].clone().slerp(pointing(s, fore, roll), k);
    turn['hand' + s] = turn['hand' + s].clone().slerp(pointing(s, [fore[0], fore[1] - 0.45, fore[2]], roll), k);
}
/** Bend the upper body: `pitch` forward, `yaw` to its left, `roll` to its right (degrees), more of it the higher up; the arms go along. */
function bend(turn, pitch, yaw, roll, head = [0, 0, 0]) {
    const by = (k) => new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * k * RAD, yaw * k * RAD, -roll * k * RAD, 'YXZ'));
    const share = { pelvis: 0.35, spine: 0.8, spine1: 1, chest: 1.1, neck: 0.8 };
    for (const [p, k] of Object.entries(share)) turn[p] = by(k).multiply(turn[p]);
    for (const s of ['L', 'R']) for (const [p, k] of [['clav', 1], ['arm', 0.6], ['fore', 0.5], ['hand', 0.5]]) turn[p + s] = by(k).multiply(turn[p + s]);
    turn.head = new THREE.Quaternion().setFromEuler(new THREE.Euler(head[0] * RAD, head[1] * RAD, -head[2] * RAD, 'YXZ')).multiply(turn.head);
}
/** A new move from `move`: `change(turn, u)` alters each pose (u 0…1 through it). `times`: go round it more than once. */
function altered(move, change, { loop = true, times = 1 } = {}) {
    const n = move.frames.length * times;
    return { ...move, duration: move.duration * times, ...(move.travel ? { travel: move.travel * times } : {}), frames: Array.from({ length: n }, (_, i) => {
        const f = move.frames[i % move.frames.length], turn = Object.fromEntries(PARTS.map((p) => [p, f.turn[p].clone()]));
        change(turn, i / (loop ? n : n - 1));
        return { ...f, turn };
    }) };
}

/** Standing there: hunched, swaying, the head lolling and now and then jerking. */
const loitering = (move, times) => altered(upright(move, 0.4), (turn, u) => {
    const jerk = Math.exp(-(((u - 0.62) / 0.025) ** 2)) - 0.6 * Math.exp(-(((u - 0.68) / 0.03) ** 2));
    bend(turn, 15 + 2.5 * wave(u, 2), 5 * wave(u, 1, 0.2), 4 * wave(u, 1), [12 + 4 * wave(u, 2, 0.3) - 10 * jerk, 9 * wave(u, 1, 0.5) + 22 * jerk, 15 + 5 * wave(u, 1, 0.1) + 10 * jerk]);
}, { times });
/** Wandering: bent over, heavy on each step, the head hanging to one side. */
const trudging = (move, lean, tilt) => altered(swaying(upright(move, 0.35), 8, 9), (turn, u) =>
    bend(turn, lean + 3 * wave(u, 2), 0, 0, [8 + 5 * wave(u, 2, 0.3), 6 * wave(u, 1, 0.4), tilt + 5 * wave(u, 1)]));
/** Hunting: thrown forward at you, eyes on you. `arms`: how far each one reaches out (the rest of it hangs). */
const hunting = (move, lean, arms, tilt) => altered(swaying(upright(move, 0.6), 7, 10), (turn, u) => {
    // Never still, never together: each hand opens and grasps in its own time.
    for (const [s, at] of [['L', 0], ['R', 0.37]]) {
        const a = wave(u, 2, at), b = wave(u, 3, at + 0.2);
        setArm(turn, s, [[0.2 + 0.08 * b, -0.12 + 0.16 * a, 1], [-0.08 + 0.1 * a, 0.2 + 0.2 * b, 1]], 62, arms[s]);
    }
    bend(turn, lean + 3 * wave(u, 2, 0.1), 4 * wave(u, 1), 0, [3 + 5 * wave(u, 2, 0.4), 4 * wave(u, 3), tilt + 7 * wave(u, 1, 0.3)]);
});
/** Running at you, clawing the air in step. */
const charging = (move, lean, arms, tilt) => altered(swaying(upright(move, 0.5), 6, 12), (turn, u) => {
    for (const [s, at] of [['L', 0], ['R', 0.5]]) setArm(turn, s, [[0.25, 0.05 + 0.4 * wave(u, 1, at), 1], [-0.05, 0.35 + 0.35 * wave(u, 1, at + 0.1), 1]], 65, arms[s]);
    bend(turn, lean, 0, 0, [2 + 5 * wave(u, 2), 0, tilt + 5 * wave(u, 1)]);
});

/** Attacking: the legs braced as in `stance`, the body made new. `change(turn, u)`. */
function braced(stance, from, to, duration, change) {
    const n = Math.round(duration * FPS), a = sample(stance, from, false), b = sample(stance, to, false);
    return { duration, frames: Array.from({ length: n }, (_, i) => {
        const u = i / n, f = mix(a, b, 0.5 - 0.5 * Math.cos(2 * Math.PI * u)), turn = { ...f.turn };
        for (const p of ['spine', 'spine1', 'chest', 'neck', 'head', 'clavL', 'clavR']) turn[p] = STRAIGHT.clone();
        change(turn, u);
        return { ...f, turn };
    }) };
}
/** One arm's swipe: out at you, hauled back over the shoulder, down across your face, dragged in. */
const SWIPE = [[0, [0.25, -0.1, 1], [0, 0.25, 1]], [0.28, [0.6, 0.6, 0.35], [0.15, 1, 0.35]], [0.44, [0.05, 0.12, 1], [-0.2, -0.1, 1]], [0.6, [0, -0.55, 0.8], [-0.45, -0.45, 0.8]], [0.8, [0.25, -0.45, 0.75], [0, 0.1, 1]]];
const raking = (stance) => braced(stance, 0.85, 1.35, 1.25, (turn, u) => {
    setArm(turn, 'L', armAt(SWIPE, u), 65); setArm(turn, 'R', armAt(SWIPE, u + 0.5), 65);
    const strike = Math.max(0, wave(u, 2, -0.15));
    bend(turn, 22 + 13 * strike, -20 * wave(u, 1, -0.12), 6 * wave(u, 1), [-8 - 4 * strike, 14 * wave(u, 1, -0.12), 10 * wave(u, 1, 0.25)]);
});
/** Both hands out to get hold of you, hauling you in, the teeth going for you as they do. */
const GRAB = [[0, [0.22, 0, 1], [-0.05, 0.1, 1]], [0.4, [0.22, 0.08, 1], [-0.15, 0.12, 1]], [0.62, [0.5, -0.5, 0.65], [-0.25, 0.3, 1]], [0.8, [0.45, -0.4, 0.7], [-0.2, 0.35, 1]]];
const grabbing = (stance) => braced(stance, 0.9, 1.2, 1.5, (turn, u) => {
    setArm(turn, 'L', armAt(GRAB, u), 55); setArm(turn, 'R', armAt(GRAB, u + 0.07), 70);
    const bite = smooth(0.42, 0.62, u) * (1 - smooth(0.78, 0.98, u));
    bend(turn, 20 + 20 * bite + 2 * wave(u, 5), 5 * wave(u, 3), 4 * wave(u, 2), [-10 + 14 * bite, 5 * wave(u, 4) * bite, 12 + 8 * wave(u, 1)]);
});
/** Shot: the chest is punched back, the arms and head are left behind, then thrown out as it hits the ground. */
const blownBack = (move, duration, wide) => altered(lasting(move, duration), (turn, u) => {
    const t = u * duration, left = smooth(0, 0.1, t) * (1 - smooth(0.22, 0.5, t)), out = smooth(0.25, 0.5, t) * (1 - 0.35 * smooth(0.6, 0.9, t));
    // Pointing here is as if it still stood; the fall has laid the chest back, so the arms go with it.
    const laid = turn.chest.clone().multiply(STRAIGHT.clone().invert());
    for (const s of ['L', 'R']) {
        const arm = { ...turn };
        setArm(arm, s, left > 0 ? [[0.35, 0.15, 1], [0.1, 0.1, 1]] : [[1, 0, 0], [1, 0, 0]], 40);
        const flung = { ...turn };
        setArm(flung, s, [[1, wide[s], 0.12], [0.8, wide[s] + 0.45, 0.1]], 20);
        for (const p of ['arm', 'fore', 'hand']) turn[p + s].slerp(laid.clone().multiply(arm[p + s]), left * 0.85).slerp(laid.clone().multiply(flung[p + s]), out * 0.8);
    }
    turn.head.premultiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), 28 * left * RAD));
}, { loop: false });

// --- 3. The bodies ---------------------------------------------------------------------------------

/** Where each material's texture sits in the packed one: x, y, width, height (0…1). Must match zombie-textures.py. */
const ATLAS = {
    woman: { Body: [0, 0, 0.5, 0.5], Hair: [0.5, 0, 0.5, 0.5], Bottom: [0, 0.5, 0.5, 0.5], material: [0.5, 0.5, 0.5, 0.5] },
    man: {
        ZombieMan_Body_MAT: [0, 0, 0.5, 0.5], ZombieMale_Head_V2_MAT: [0.5, 0, 0.5, 0.5], ZombieMan_LowerBody_MAT: [0, 0.5, 0.5, 0.5],
        ZombieMan_ShortClothes_MAT: [0.5, 0.5, 0.25, 0.5], Hair_MAT: [0.75, 0.5, 0.25, 0.375], Zombie_Eyes_MAT: [0.75, 0.875, 0.125, 0.125],
    },
};
const intoCell = ([x, y, w, h], u, v) => [x + (u - Math.floor(u - 1e-9)) * w, y + (v - Math.floor(v - 1e-9)) * h];

/** Fewer triangles; keeps texture seams and creases in place as well as it can. Returns the kept indices. */
function simplify(part, target, flags = []) {
    if (part.index.length / 3 <= target) return part.index;
    const attrs = new Float32Array(part.p.length / 3 * 5);
    for (let i = 0; i < part.p.length / 3; i++) { attrs.set(part.n.slice(i * 3, i * 3 + 3), i * 5); attrs.set(part.uv.slice(i * 2, i * 2 + 2), i * 5 + 3); }
    return MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(part.index), Float32Array.from(part.p), 3, attrs, 5, [0.3, 0.3, 0.3, 1, 1], null, target * 3, 0.05, flags)[0];
}

function mergeParts(parts) {
    const out = { p: [], n: [], uv: [], si: [], sw: [], index: [] };
    for (const part of parts) {
        const map = new Map();
        for (const i of simplify(part, part.triangles, part.flags)) {
            if (!map.has(i)) {
                map.set(i, out.p.length / 3);
                for (const [k, size] of [['p', 3], ['n', 3], ['uv', 2], ['si', 4], ['sw', 4]]) for (let c = 0; c < size; c++) out[k].push(part[k][i * size + c]);
            }
            out.index.push(map.get(i));
        }
    }
    return out;
}

/** A body with its own rig (the woman, the boss), so only the bones that move skin matter. `atlas`: where each material's texture went. */
export function womanBody(rig, triangles, atlas = ATLAS.woman) {
    // A budget of { head, body }: the head is thinned out on its own, so the face keeps its shape (their shared edge stays put).
    const split = (part) => {
        if (typeof part.triangles !== 'object') return [part];
        const { index, triangles: t } = part, head = [], body = [];
        for (let i = 0; i < index.length; i += 3) (index.slice(i, i + 3).every((v) => part.p[v * 3 + 1] > rig.J.neck.y) ? head : body).push(...index.slice(i, i + 3));
        return [{ ...part, index: head, triangles: t.head, flags: ['LockBorder'] }, { ...part, index: body, triangles: t.body, flags: ['LockBorder'] }];
    };
    const M0 = rig.at(0);
    const parts = rig.meshes.map((m) => {
        const g = m.geometry, a = g.attributes, name = m.material.name, part = { p: [], n: [], uv: [], si: [], sw: [], index: [...g.index.array], triangles: triangles[name] };
        const v = V(0, 0, 0), bind = rig.bind(m), nm = new THREE.Matrix3().getNormalMatrix(bind);
        for (let i = 0; i < a.position.count; i++) {
            part.p.push(...v.fromBufferAttribute(a.position, i).applyMatrix4(bind).toArray());
            part.n.push(...v.fromBufferAttribute(a.normal, i).applyMatrix3(nm).normalize().toArray());
            part.uv.push(...intoCell(atlas[name], a.uv.getX(i), a.uv.getY(i)));
            const w = [0, 1, 2, 3].map((k) => Math.max(0, a.skinWeight.getComponent(i, k))), sum = w[0] + w[1] + w[2] + w[3] || 1;
            for (let k = 0; k < 4; k++) { part.si.push(w[k] > 0 ? rig.list.indexOf(m.skeleton.bones[a.skinIndex.getComponent(i, k)]) : 0); part.sw.push(w[k] / sum); }
        }
        return part;
    });
    // Bones that aren't a body part (fingers…) keep the bend they have in her own clip, relative to their parent.
    const partOf = new Map(PARTS.map((p) => [rig.part[p], p]));
    const bones = rig.list.map((b) => {
        const parent = rig.list.indexOf(b.parent);
        const bend = parent < 0 ? new THREE.Quaternion() : turnOf(M0.get(b.parent)).invert().multiply(turnOf(M0.get(b)));
        return { part: partOf.get(b) ?? null, parent, rest: rig.bones.get(b).rest, bend };
    });
    return { mesh: mergeParts(parts.flatMap(split)), bones, J: rig.J, F: uprightFrames(rig.J) };
}

/** The man: a statue, given a skeleton. All in his own units (cm), as he was modelled: twisted, left arm out. */
function manBody(dir, triangles) {
    const J = {
        pelvis: V(2.2, 97, 5), spine: V(2.2, 106, 6), spine1: V(2, 117, 5), chest: V(1, 129, 4), neck: V(-1.5, 151, 2.5), head: V(0, 160, 4.5),
        armL: V(5, 143.5, -12), foreL: V(4.5, 124.5, -31), handL: V(27, 116.2, -28.6),
        armR: V(-12.8, 143.5, 15.5), foreR: V(-18, 115, 19.3), handR: V(-15, 88, 22.8),
        thighL: V(11.3, 91, 3.2), shinL: V(12, 50, 2.5), footL: V(17.6, 9, -7.2), toeL: V(8, 2, 2.5),
        thighR: V(-7.2, 91, 8.5), shinR: V(-8.7, 50, 15.2), footR: V(-12.9, 9, 9.3), toeR: V(-9.5, 2, 22),
    };
    const yaw = (deg) => V(Math.sin(deg * Math.PI / 180), 0, Math.cos(deg * Math.PI / 180));
    const to = (a, b) => J[b].clone().sub(J[a]);
    const F = { // which way each part faces: he's wound up from the feet to the shoulders
        pelvis: frame(UP, yaw(16)), spine: frame(to('spine', 'spine1'), yaw(26)), spine1: frame(to('spine1', 'chest'), yaw(37)), chest: frame(UP, yaw(48)),
        neck: frame(to('neck', 'head'), yaw(36)), head: frame(UP, yaw(27)),
        armL: frame(to('armL', 'foreL'), to('foreL', 'handL')), foreL: frame(to('foreL', 'handL'), to('foreL', 'armL')),
        armR: frame(to('armR', 'foreR'), yaw(48)), foreR: frame(to('foreR', 'handR'), yaw(48)),
        thighL: frame(to('thighL', 'shinL'), yaw(-10)), shinL: frame(to('shinL', 'footL'), yaw(-30)), footL: frame(to('footL', 'toeL').setY(0), UP),
        thighR: frame(to('thighR', 'shinR'), yaw(15)), shinR: frame(to('shinR', 'footR'), yaw(14)), footR: frame(to('footR', 'toeR').setY(0), UP),
    };
    const names = Object.keys(F), id = Object.fromEntries(names.map((n, i) => [n, i]));
    const PARENT = { spine: 'pelvis', spine1: 'spine', chest: 'spine1', neck: 'chest', head: 'neck', armL: 'chest', foreL: 'armL', armR: 'chest', foreR: 'armR', thighL: 'pelvis', shinL: 'thighL', footL: 'shinL', thighR: 'pelvis', shinR: 'thighR', footR: 'shinR' };
    const bones = names.map((n) => ({ part: n, parent: n === 'pelvis' ? -1 : id[PARENT[n]], rest: J[n], bend: null }));

    const gltf = JSON.parse(fs.readFileSync(path.join(dir, 'Zombie_Male_AAA.gltf'), 'utf8')), bin = fs.readFileSync(path.join(dir, 'Zombie_Male_AAA.bin'));
    const read = (i) => {
        const a = gltf.accessors[i], view = gltf.bufferViews[a.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3 }[a.type];
        const [bytes, fn] = { 5123: [2, 'readUInt16LE'], 5125: [4, 'readUInt32LE'], 5126: [4, 'readFloatLE'] }[a.componentType];
        const base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = view.byteStride ?? bytes * size, out = [];
        for (let k = 0; k < a.count; k++) for (let c = 0; c < size; c++) out.push(bin[fn](base + k * stride + c * bytes));
        return out;
    };
    const parts = gltf.meshes.map((mesh) => {
        const pr = mesh.primitives[0], name = gltf.materials[pr.material].name;
        const p = read(pr.attributes.POSITION), n = read(pr.attributes.NORMAL), uv = read(pr.attributes.TEXCOORD_0);
        let index = read(pr.indices);
        // Same place = same weights, whatever the texture does there.
        const welded = new Map(), w = [], at = [];
        for (let i = 0; i < p.length / 3; i++) { const k = [0, 1, 2].map((c) => p[i * 3 + c].toFixed(3)).join(); if (!welded.has(k)) { welded.set(k, at.length); at.push(V(p[i * 3], p[i * 3 + 1], p[i * 3 + 2])); } w.push(welded.get(k)); }
        const near = at.map(() => new Set());
        for (let t = 0; t < index.length; t += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { near[w[index[t + a]]].add(w[index[t + b]]); near[w[index[t + b]]].add(w[index[t + a]]); }

        let weights;
        if (name === 'Hair_MAT' || name === 'Zombie_Eyes_MAT') weights = at.map(() => ({ [id.head]: 1 }));
        else {
            const arms = name === 'ZombieMan_Body_MAT' ? { L: flood(at, near, V(35, 108, -24), (v) => v.z < -14.5), R: flood(at, near, V(-15, 80, 28), (v) => v.y < 134) } : { L: new Set(), R: new Set() };
            const label = at.map((v, i) => id[whichPart(v, arms.L.has(i) ? 'L' : arms.R.has(i) ? 'R' : null, J, name)]);
            weights = label.map((l) => ({ [l]: 1 }));
            // Soften the borders: each vertex takes on some of its neighbours, a few times over.
            for (let round = 0; round < 14; round++) weights = weights.map((own, i) => {
                const sum = {}, k = 1 / (near[i].size + 1);
                for (const o of [own, ...[...near[i]].map((x) => weights[x])]) for (const b in o) sum[b] = (sum[b] ?? 0) + o[b] * k;
                return sum;
            });
        }
        const si = [], sw = [];
        for (const i of w) {
            const top = Object.entries(weights[i]).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((t, x) => t + x[1], 0);
            for (let k = 0; k < 4; k++) { si.push(top[k] ? +top[k][0] : 0); sw.push(top[k] ? top[k][1] / sum : 0); }
        }
        const cell = [];
        for (let i = 0; i < uv.length; i += 2) cell.push(...intoCell(ATLAS.man[name], uv[i], uv[i + 1]));
        return { p, n, uv: cell, si, sw, index, triangles: triangles[name] };
    });
    return { mesh: mergeParts(parts), bones, J, F };
}

/** The vertices joined to the one nearest `from` without leaving where `inside` holds. */
function flood(at, near, from, inside) {
    let start = 0;
    at.forEach((v, i) => { if (v.distanceTo(from) < at[start].distanceTo(from)) start = i; });
    const seen = new Set([start]), stack = [start];
    while (stack.length) for (const k of near[stack.pop()]) if (!seen.has(k) && inside(at[k])) { seen.add(k); stack.push(k); }
    return seen;
}

/** Which of the man's bones a point on him belongs to. `arm`: known to be on that arm, below the armpit. */
function whichPart(v, arm, J, mesh) {
    const past = (a, b) => v.clone().sub(J[a]).dot(J[b].clone().sub(J[a]).normalize()); // how far along a bone
    if (mesh === 'ZombieMan_Body_MAT' || mesh === 'ZombieMan_ShortClothes_MAT') {
        for (const s of ['L', 'R']) {
            const out = J['arm' + s].clone().sub(J.chest).setY(0).normalize(); // the cap of the shoulder
            const cap = mesh === 'ZombieMan_Body_MAT' && !arm && v.y > (s === 'L' ? 133 : 134) && v.clone().sub(J['arm' + s]).dot(out) > 0.5;
            if (arm !== s && !cap) continue;
            if (cap) return 'arm' + s;
            const elbow = J['fore' + s].clone().sub(J['arm' + s]).normalize().add(J['hand' + s].clone().sub(J['fore' + s]).normalize());
            return v.clone().sub(J['fore' + s]).dot(elbow) > 0 ? 'fore' + s : 'arm' + s;
        }
    }
    if (mesh === 'ZombieMale_Head_V2_MAT') {
        const ahead = (v.x - J.neck.x) * Math.sin(0.5) + (v.z - J.neck.z) * Math.cos(0.5);
        if (v.y > 159.5 || (v.y > 151.5 && ahead > 6.5)) return 'head';
        if (v.y > 150) return 'neck';
    }
    const legs = mesh === 'ZombieMan_ShortClothes_MAT' ? -1 : 84 + Math.abs(v.x - 2.2) * 0.55; // the shirt hangs from the hips
    if (v.y < legs) {
        const s = v.x > 2.2 ? 'L' : 'R';
        if (v.y < 50) return mesh === 'ZombieMan_Body_MAT' && past('shin' + s, 'foot' + s) > J['shin' + s].distanceTo(J['foot' + s]) - 1 ? 'foot' + s : 'shin' + s;
        return 'thigh' + s;
    }
    return v.y < 103 ? 'pelvis' : v.y < 112 ? 'spine' : v.y < 124 ? 'spine1' : 'chest';
}

// --- 4. Put a body through its moves and write it -----------------------------------------------------

/** Skinning matrices for one pose (rest space → metres), standing as high as the pose's maker did. */
function poseBody(body, pose, s) {
    const turn = [], M = [], leg = legLength(body.J);
    const order = body.order ??= body.bones.map((_, i) => i).sort((a, b) => depth(body, a) - depth(body, b));
    for (const i of order) {
        const b = body.bones[i];
        turn[i] = b.part ? pose.turn[b.part].clone().multiply(body.F[b.part].clone().invert())
            : b.parent < 0 ? new THREE.Quaternion() : turn[b.parent].clone().multiply(b.bend ?? new THREE.Quaternion());
        const at = b.part === 'pelvis' ? pose.pelvis.clone().multiplyScalar(leg) : b.parent < 0 ? b.rest.clone() : b.rest.clone().applyMatrix4(M[b.parent]);
        M[i] = new THREE.Matrix4().makeRotationFromQuaternion(turn[i]).setPosition(at.sub(b.rest.clone().applyQuaternion(turn[i])));
    }
    const { p, si, sw } = body.mesh, lift = pose.low * leg - lowest(p, si, sw, M);
    return M.map((m) => { const e = m.elements; return [e[0], e[4], e[8], e[12] * s, e[1], e[5], e[9], (e[13] + lift) * s, e[2], e[6], e[10], e[14] * s]; });
}
const depth = (body, i) => { let d = 0; while ((i = body.bones[i].parent) >= 0) d++; return d; };

/**
 * When each foot comes down in a looping walk or run, as fractions (0…1) of the loop: the frames where a
 * foot drops to within a little of the lowest it gets, having been higher. The game shakes the ground there.
 */
function footfalls(track) {
    const n = track.length, out = [];
    for (const k of [0, 1]) {
        const ups = track.map((t) => t[k].up), lo = Math.min(...ups), hi = Math.max(...ups), near = lo + (hi - lo) * 0.12;
        for (let f = 0; f < n; f++) if (ups[f] <= near && ups[(f - 1 + n) % n] > near) out.push(+(f / n).toFixed(3));
    }
    // A foot that wobbles at the bottom counts once.
    return out.sort((a, b) => a - b).filter((u, i, all) => i === 0 || u - all[i - 1] > 0.15).filter((u, i, all) => i === 0 || i < all.length - 1 || all[0] + 1 - u > 0.15);
}

/** `pace`: ground speed (m/s) of a walking clip, where its feet can't tell. */
export function write(out, body, height, clips, pace = {}) {
    const { mesh } = body, n = mesh.p.length / 3;
    let top = -Infinity, bottom = Infinity;
    for (let i = 0; i < n; i++) { top = Math.max(top, mesh.p[i * 3 + 1]); bottom = Math.min(bottom, mesh.p[i * 3 + 1]); }
    const s = height / (top - bottom);
    // Only bones with skin on them go into the texture.
    const used = [...new Set(mesh.si.filter((_, i) => mesh.sw[i] > 0))].sort((a, b) => a - b), slot = new Map(used.map((b, i) => [b, i]));
    const rows = [], table = [], done = new Map(), feet = ['footL', 'footR'].map((p) => body.bones.findIndex((b) => b.part === p));
    for (const [name, move, loop] of clips) {
        const same = done.get(move);
        if (same) { table.push({ ...same, name }); continue; }
        const steps = Math.max(2, Math.round(move.duration * FPS)), frames = loop ? steps : steps + 1;
        const entry = { name, start: rows.length, frames, fps: FPS, duration: move.duration, loop };
        table.push(entry); done.set(move, entry);
        const track = [];
        for (let f = 0; f < frames; f++) {
            const M = poseBody(body, sample(move, (f / steps) * move.duration, loop), s);
            rows.push(used.flatMap((b) => M[b]));
            track.push(feet.map((b) => { const r = body.bones[b].rest, m = M[b], y = (k) => m[k] * r.x * s + m[k + 1] * r.y * s + m[k + 2] * r.z * s + m[k + 3]; return { up: y(4), z: y(8) }; }));
        }
        if (pace[name]) entry.pace = pace[name];
        else if (move.travel) entry.pace = +(move.travel * legLength(body.J) * s / move.duration).toFixed(2);
        else if (name === 'sprint') {
            // Both feet leave the ground in a run, so only count a foot while it's down.
            const floor = Math.min(...track.flatMap((t) => t.map((foot) => foot.up)));
            let back = 0, n = 0;
            for (let f = 0; f < frames; f++) for (const k of [0, 1]) {
                const a = track[f][k], b = track[(f + 1) % frames][k];
                if (a.up < floor + 0.05 && b.up < floor + 0.05) { back += a.z - b.z; n++; }
            }
            entry.pace = +(back / n * FPS).toFixed(2);
        } else if (name === 'walk' || name === 'run') {
            // How fast the foot on the ground goes back = how fast the zombie should go forward.
            let back = 0;
            for (let f = 0; f < frames; f++) { const a = track[f], b = track[(f + 1) % frames], foot = a[0].up + b[0].up < a[1].up + b[1].up ? 0 : 1; back += a[foot].z - b[foot].z; }
            entry.pace = +(back / move.duration).toFixed(2);
        }
        if (loop && (name === 'walk' || name === 'run' || name === 'sprint')) entry.steps = footfalls(track);
    }
    const chunks = []; let offset = 0;
    const add = (typed) => {
        const pad = (4 - (offset % 4)) % 4;
        if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
        chunks.push(Buffer.from(typed.buffer, typed.byteOffset, typed.byteLength));
        const entry = { offset, length: typed.length, type: typed.constructor.name };
        offset += typed.byteLength;
        return entry;
    };
    const layout = {
        position: add(Float32Array.from(mesh.p, (x) => x * s)), normal: add(Float32Array.from(mesh.n)), uv: add(Float32Array.from(mesh.uv)),
        skinIndex: add(Uint8Array.from(mesh.si, (b, i) => (mesh.sw[i] > 0 ? slot.get(b) : 0))), skinWeight: add(Float32Array.from(mesh.sw)),
        index: add(Uint16Array.from(mesh.index)), anim: add(Uint16Array.from(rows.flat(), (x) => THREE.DataUtils.toHalfFloat(x))),
    };
    fs.writeFileSync(`public/models/${out}.bin`, Buffer.concat(chunks));
    fs.writeFileSync(`public/models/${out}.json`, JSON.stringify({
        vertices: n, triangles: mesh.index.length / 3, bones: used.length, animTexture: { width: used.length * 3, height: rows.length, format: 'RGBA half float' },
        height, footY: 0, clips: table, layout,
    }, null, 1));
    console.log(`${out}: ${n} vertices, ${mesh.index.length / 3} triangles, ${used.length} bones, ${rows.length} frames, ${(offset / 1024).toFixed(0)} KB; ${table.filter((c) => c.pace).map((c) => `${c.name} ${c.pace} m/s`).join(', ')}`);
}

// --- 5. Go -------------------------------------------------------------------------------------------
const side = (L, R) => Object.fromEntries(['clav', 'arm', 'fore', 'hand', 'thigh', 'shin', 'foot', 'toe'].flatMap((p, i) => [[p + 'L', L[i]], [p + 'R', R[i]]]));
/** The moves of the zombies the game used before (scripts/zombie-moves), by which of their bones is which part. */
export const oldMoves = {
    runner: () => bakedMoves('runner', { pelvis: 3, spine: 2, spine1: 1, chest: 0, neck: 24, head: 22, ...side([21, 6, 4, 5, 31, 30, 32, 33], [29, 38, 39, 40, 34, 35, 36, 37]) }),
    walker: () => bakedMoves('walker', { pelvis: 2, spine: 5, spine1: 6, chest: 6, neck: 7, head: 1, ...side([8, 16, 10, 11, 3, 27, 28, 29], [9, 36, 30, 31, 4, 47, 48, 49]) }),
    crawler: () => bakedMoves('crawler', { pelvis: 49, spine: 48, spine1: 47, chest: 43, neck: 45, head: 0, ...side([44, 18, 16, 11, 50, 37, 38, 39], [46, 34, 33, 29, 51, 40, 41, 42]) }),
};

const MIXAMO = { Hips: 'pelvis', Spine: 'spine', Spine1: 'spine1', Spine2: 'chest', Neck: 'neck', Head: 'head', Shoulder: 'clav', Arm: 'arm', ForeArm: 'fore', Hand: 'hand', UpLeg: 'thigh', Leg: 'shin', Foot: 'foot', ToeBase: 'toe' };
const BIPED = { Pelvis: 'pelvis', Spine: 'spine', Spine1: 'spine1', Spine2: 'chest', Neck: 'neck', Head: 'head', Clavicle: 'clav', UpperArm: 'arm', Forearm: 'fore', Hand: 'hand', Thigh: 'thigh', Calf: 'shin', Foot: 'foot', Toe0: 'toe' };
/** Mixamo bone names, with or without their 'mixamorig' prefix ('mixamorig:LeftArm_16', 'LeftArm_016'). */
export const mixamo = (n) => { const m = /^(?:mixamorig:?_?)?(Left|Right)?([A-Za-z]+\d?)_\d+$/.exec(n); return m && MIXAMO[m[2]] ? MIXAMO[m[2]] + (m[1] ? m[1][0] : '') : null; };
const biped = (n) => { const m = /^Bip0*1_(?:([LR])_)?([A-Za-z]+\d?)_\d+$/.exec(n); return m && BIPED[m[2]] ? BIPED[m[2]] + (m[1] ?? '') : null; };

// Run as a script (not imported, as build-boss.mjs does): build the woman, the man and the crawler.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
const [womanFile, attackFile, manDir] = process.argv.slice(2);
if (!manDir) { console.error('usage: node scripts/build-people.mjs <woman.glb> <attack.glb> <man folder>'); process.exit(1); }
const runner = oldMoves.runner(), walker = oldMoves.walker(), crawler = oldMoves.crawler();
const womanRig = await loadRigged(womanFile, mixamo), attackRig = await loadRigged(attackFile, biped);

const shamble = onTheSpot(ownMove(womanRig)); shamble.frames.pop(); // the last frame is the first one again
const lunge = ownMove(attackRig);
const attack = onTheSpot(cut(lunge, 0, 3, 0.35), true); // grab, then a wide swipe; the rest is just standing up again

const woman = womanBody(womanRig, { Body: { head: 3000, body: 3600 }, Hair: 1500, Bottom: 420, material: 700 });
const man = manBody(manDir, { ZombieMan_Body_MAT: 3000, ZombieMale_Head_V2_MAT: 1900, Zombie_Eyes_MAT: 120, ZombieMan_LowerBody_MAT: 1300, ZombieMan_ShortClothes_MAT: 700, Hair_MAT: 1300 });

// Several ways to do each move: the game gives every zombie its own, so a crowd doesn't march in step.
// Hunting is `run` in the game (only its name: it's a lurching walk); `sprint` is a real run.
const lurch = upright(shamble, 0.45);
const wander = [trudging(lasting(walker.walk, 1.75), 14, 14), trudging(lasting(mirrored(walker.run), 2.2), 17, -12), trudging(lasting(mirrored(walker.walk), 1.6), 11, -18)];
const hunts = [
    hunting(lasting(lurch, 1.8), 22, { L: 1, R: 0.95 }, 10),
    hunting(lasting(mirrored(lurch), 1.95), 26, { L: 0.95, R: 0.12 }, -14), // one arm reaching, one dead
    hunting(lasting(walker.walk, 1.5), 28, { L: 0.95, R: 1 }, 16),
    hunting(lasting(walker.run, 1.95), 24, { L: 0.2, R: 1 }, -9),
];
// Really running (only some do, once they're close).
const sprint = striding(runner.run, 1.2);
const sprints = [charging(sprint, 24, { L: 1, R: 1 }, 8), charging(mirrored(sprint), 28, { L: 0.9, R: 0.25 }, -12), charging(sprint, 20, { L: 0.35, R: 1 }, 14)];
const rake = raking(attack), grab = grabbing(attack);
// Only the runner has a real fall onto its back (the walker's starts lying down).
const thrown = blownBack(runner.fallBack, 1.1, { L: 0.35, R: -0.1 }), thrown2 = mirrored(blownBack(runner.fallBack, 1.2, { L: -0.25, R: 0.6 }));
// With a leg gone they drag themselves along by the arms.
const crawl = crawler.walk, crawl2 = mirrored(crawl);
const clips = (idle, order, fallForward) => [
    ['idle', idle, true], ['idle', mirrored(idle), true],
    ...wander.map((m) => ['walk', m, true]), ...order.map((i) => ['run', hunts[i], true]), ...sprints.map((m) => ['sprint', m, true]),
    ['attack', rake, true], ['attack', grab, true], ['attack', mirrored(rake), true],
    ['fallBack', thrown, false], ['fallBack', thrown2, false],
    ['fallForward', fallForward, false], ['fallForward', mirrored(fallForward), false],
    ['crawl', crawl, true],
];
write('zombie-woman', woman, 1.84, clips(loitering(runner.idle, 1), [0, 1, 2, 3], runner.fallForward), { crawl: 0.5 });
write('zombie-man', man, 1.95, clips(loitering(walker.idle, 2), [1, 2, 3, 0], walker.fallForward), { crawl: 0.5 });
write('zombie-crawler', man, 1.95, [...['idle', 'walk', 'run', 'attack'].flatMap((n) => [[n, crawl, true], [n, crawl2, true]]), ['fallBack', crawler.fallBack, false], ['fallForward', crawler.fallBack, false]], { walk: 0.5, run: 0.5 });
}

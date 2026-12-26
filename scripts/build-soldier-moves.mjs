/**
 * How the soldier goes down when he dies: captured falls (scripts/zombie-moves, see build-people.mjs)
 * carried over to his skeleton, and set on the ground by the shape of his own body.
 *
 *   node scripts/build-soldier-moves.mjs      (after build-soldier.py)
 *
 * Writes public/models/soldier-moves.json: per fall and frame, how far each joint is turned from the
 * T-pose (in the soldier's own space; int16 quaternions, base64) and where the hips are (m).
 */
import fs from 'node:fs';
import * as THREE from 'three';
import { oldMoves, uprightFrames } from './build-people.mjs';

const FPS = 30, V = (...a) => new THREE.Vector3(...a);
const raw = fs.readFileSync('public/models/soldier.glb'), end = 20 + raw.readUInt32LE(12), g = JSON.parse(raw.toString('utf8', 20, end)), blob = raw.subarray(end + 8);
const read = (i) => {
    const a = g.accessors[i], n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type], T = { 5121: Uint8Array, 5123: Uint16Array, 5126: Float32Array }[a.componentType];
    const at = (g.bufferViews[a.bufferView].byteOffset ?? 0) + (a.byteOffset ?? 0);
    return new T(new Uint8Array(blob.subarray(at, at + a.count * n * T.BYTES_PER_ELEMENT)).buffer);
};
// His joints: parents, and where they rest.
const joints = g.skins[0].joints.map((j) => g.nodes[j]), names = joints.map((j) => j.name), parent = {}, rest = {}, J = {};
for (const j of joints) for (const c of j.children ?? []) parent[g.nodes[c].name] = j.name;
for (const j of joints) rest[j.name] = V(...(j.translation ?? [0, 0, 0]));
const where = (n) => (parent[n] ? where(parent[n]).clone().add(rest[n]) : rest[n]);
for (const n of names) J[n] = where(n);
// The same joints, by the names the moves use: one more in the back, none in the fingers.
J.pelvis = J.hips; J.spine1 = J.spine.clone().lerp(J.chest, 0.5);
const F = uprightFrames(J), from = (n) => ({ hips: 'pelvis', spine: 'spine1' })[n] ?? n;
const BONES = names.filter((n) => !/^(fingers|tips|thumb)/.test(n));
const leg = J.thighL.distanceTo(J.shinL) + J.shinL.distanceTo(J.footL);

// His body without the kit (that may sink into the grass): the kit's vertices come after the original's.
const { attributes } = g.meshes[0].primitives[0], bodyCount = g.meshes[0].extras.body;
const P = read(attributes.POSITION), SI = read(attributes.JOINTS_0), SW = read(attributes.WEIGHTS_0);
const finger = (n) => n.replace(/fingers|tips|thumb/, 'hand');
/** The joint each vertex follows most, and the vertices of some joints. */
const main = Array.from({ length: bodyCount }, (_, i) => finger(names[SI[i * 4]]));
const vertices = (test) => main.flatMap((n, i) => (test.test(n) ? [i] : []));
const ALL = vertices(/./), TRUNK = vertices(/^(hips|spine|chest)/), LIMB = {};
for (const s of ['L', 'R']) { LIMB['thigh' + s] = vertices(new RegExp(`^(shin|foot|toe)${s}`)); LIMB['arm' + s] = vertices(new RegExp(`^(fore|hand)${s}`)); }

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const X = V(1, 0, 0);

/** Where vertices are in a pose. */
function posed(Q, hips, list) {
    const at = {}, place = (n) => (at[n] ??= parent[n] ? rest[n].clone().applyQuaternion(Q[parent[n]]).add(place(parent[n])) : hips.clone());
    const full = names.map(finger), v = V();
    return list.map((i) => {
        const sum = V();
        for (let k = 0; k < 4; k++) { const w = SW[i * 4 + k] / 255, n = full[SI[i * 4 + k]]; if (w) sum.addScaledVector(v.set(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]).sub(J[n]).applyQuaternion(Q[n]).add(place(n)), w); }
        return sum;
    });
}
/** Lowest point, a few stray ones aside. */
const low = (pts) => pts.map((p) => p.y).sort((a, b) => a - b)[Math.floor(pts.length * 0.03)];

/** Turn everything from `joint` down about the axis `axis`, by `angle`. */
function swing(Q, joint, axis, angle) {
    const by = new THREE.Quaternion().setFromAxisAngle(axis, angle);
    const under = (n) => (n ? n === joint || under(parent[n]) : false);
    for (const n of BONES) if (under(n)) Q[n].premultiply(by);
}

function fall(move) {
    const frames = [], n = move.frames.length, start = move.frames[0].pelvis;
    for (let f = 0; f < n; f++) {
        const m = move.frames[f], Q = {}, settle = smooth(0.45, 0.95, f / (n - 1));
        for (const b of BONES) Q[b] = m.turn[from(b)].clone().multiply(F[from(b)].clone().invert()).normalize();
        const hips = m.pelvis.clone().sub(start).multiplyScalar(leg).setY(0);
        if (settle > 0) {
            // Gone limp, the back no longer arches: it lies more in line with the hips.
            for (const [joint, share] of [['spine', 0.5], ['chest', 0.8]]) {
                const by = Q[joint].clone().slerp(Q.hips, share * settle).multiply(Q[joint].clone().invert()), under = (n) => (n ? n === joint || under(parent[n]) : false);
                for (const n of BONES) if (under(n)) Q[n].premultiply(by);
            }
            // The trunk level: its lowest points up at the shoulders and down at the seat equally low.
            for (let k = 0; k < 6; k++) {
                const pts = posed(Q, hips, TRUNK).sort((a, b) => a.z - b.z), third = Math.floor(pts.length / 3), a = pts.slice(0, third), b = pts.slice(-third);
                const mean = (l) => l.reduce((s, p) => s + p.z, 0) / l.length, turn = Math.atan2(low(b) - low(a), mean(b) - mean(a));
                swing(Q, 'hips', X, turn * settle * (k ? 0.5 : 1));
                if (settle < 1) break;
            }
            // Legs and arms down (or up) to the ground the trunk lies on.
            for (const joint of Object.keys(LIMB)) for (let k = 0; k < 4; k++) {
                const ground = low(posed(Q, hips, TRUNK)), pts = posed(Q, hips, LIMB[joint]), base = posed(Q, hips, vertices(new RegExp(`^${joint}$`)));
                const c = (l) => l.reduce((s, p) => s.add(p), V()).divideScalar(l.length), out = c(pts).sub(c(base)), far = Math.hypot(out.x, out.z);
                if (far < 0.08) break;
                const angle = Math.max(-0.5, Math.min(0.5, Math.atan2(low(pts) - ground, far * 1.6)));
                swing(Q, joint, V(out.z, 0, -out.x).normalize(), angle * settle);
                if (settle < 1) break;
            }
        }
        const pts = posed(Q, hips, ALL), lowest = Math.min(...pts.map((p) => p.y));
        hips.y = -(lowest + (low(pts) - lowest) * settle) - 0.02 * settle; // he sinks into the grass a little
        frames.push({ Q, hips });
    }
    const data = new Int16Array(frames.length * BONES.length * 4);
    frames.forEach(({ Q }, f) => BONES.forEach((b, i) => Q[b].toArray().forEach((x, k) => { data[(f * BONES.length + i) * 4 + k] = Math.round(x * 32767); })));
    return { frames: frames.length, hips: frames.flatMap(({ hips }) => hips.toArray().map((x) => +x.toFixed(4))), turns: Buffer.from(data.buffer).toString('base64') };
}

const runner = oldMoves.runner(), walker = oldMoves.walker();
const falls = {
    /** Hit from the front, onto his back; and two ways onto his face. */
    back: fall(runner.fallBack),
    forward: fall(runner.fallForward),
    crumple: fall(walker.fallForward),
};
fs.writeFileSync('public/models/soldier-moves.json', JSON.stringify({ fps: FPS, bones: BONES, falls }));
for (const [k, f] of Object.entries(falls)) console.log(k, f.frames, 'frames; hips', f.hips.slice(0, 3), '→', f.hips.slice(-3));

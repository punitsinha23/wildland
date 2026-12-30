import * as THREE from 'three';
import type { HeadInfo } from '@/gameplay/zombies/Neck';

/** What can come off a zombie. 0 is the body itself; left is its own left. */
export const Part = { body: 0, armL: 1, armR: 2, legL: 3, legR: 4, head: 5 } as const;
/** `lost` is a set of these: bit 1 … 4 for Part 1 … 4. */
export const ARMS = 0b00110, LEGS = 0b11000;
/** A flag for the shader: the head gone (bit 0) and which limbs. */
export const goneMask = (headless: boolean, lost: number): number => (headless ? 1 : 0) | lost;

/** Which bone slots make up a limb: the upper arm or thigh, the one below it, and everything that hangs on that. */
export interface LimbBones { upper: number; lower: number; rest: readonly number[] }
const to = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/** Per model, in the order of Part (left arm, right arm, left leg, right leg). See the bone order in scripts/build-people.mjs. */
export const LIMB_BONES: Partial<Record<string, readonly LimbBones[]>> = {
    woman: [{ upper: 7, lower: 8, rest: to(9, 24) }, { upper: 26, lower: 27, rest: to(28, 43) }, { upper: 44, lower: 45, rest: [46, 47] }, { upper: 48, lower: 49, rest: [50, 51] }],
    man: [{ upper: 6, lower: 7, rest: [] }, { upper: 8, lower: 9, rest: [] }, { upper: 10, lower: 11, rest: [12] }, { upper: 13, lower: 14, rest: [15] }],
};

/** A part that's come off: its own mesh about its own middle, the torn end and all. */
export interface Piece {
    geometry: THREE.BufferGeometry;
    /** Its middle and its long axis, in the zombie's rest pose. */
    centre: THREE.Vector3;
    along: THREE.Vector3;
    /** How thick it lies on the ground (m). */
    thick: number;
}
/** One limb in the rest pose (m): shoulder or hip, elbow or knee, hand or foot, and where it's cut. */
export interface LimbInfo { upper: number; lower: number; joint: THREE.Vector3; bend: THREE.Vector3; end: THREE.Vector3; cut: THREE.Vector3; piece: Piece }

const SPOKES = 14;
/** How far out from the cut `aCut` still counts (m). */
const FAR = 0.2;

/**
 * Work out each limb of a body, add a torn stump for when it's gone, and make the piece that comes off.
 *
 * Every vertex gets `aCut`: for each limb, how far (m) beyond its cut it is, below zero for all that stays.
 * The stumps have `aHead` −2 … −5 (the torn neck is −1, see addNeck, which goes first) and hide inside the skin.
 */
export function addLimbs(g: THREE.BufferGeometry, bones: readonly LimbBones[]): LimbInfo[] {
    const P = g.getAttribute('position'), n = P.count, I = g.getIndex()!;
    const cut = new Float32Array(n * 4).fill(-FAR), limbs: LimbInfo[] = [];
    const caps: { torn: Torn; bone: number; limb: number }[] = [], p = new THREE.Vector3();
    bones.forEach((b, l) => {
        const upper = weightOf(g, [b.upper]), lower = weightOf(g, [b.lower, ...b.rest]);
        const middle = (w: (i: number) => number) => {
            const out = new THREE.Vector3();
            let sum = 1e-9;
            for (let i = 0; i < n; i++) { const k = w(i); if (k > 0) { out.addScaledVector(p.fromBufferAttribute(P, i), k); sum += k; } }
            return out.divideScalar(sum);
        };
        // A joint is where the skin is shared between the bones either side of it.
        const joint = middle((i) => Math.max(0, Math.min(upper[i] + lower[i], 1 - upper[i] - lower[i]) - 0.15));
        const bend = middle((i) => Math.max(0, Math.min(upper[i], lower[i]) - 0.15));
        const end = bend.clone(), dir = bend.clone().sub(joint).normalize(), at = joint.clone().lerp(bend, 0.5);
        const beyond = new Float32Array(n).fill(-FAR);
        for (let i = 0; i < n; i++) {
            if (upper[i] + lower[i] <= 0.5) continue;
            p.fromBufferAttribute(P, i);
            if (lower[i] > 0.8 && p.distanceTo(bend) > end.distanceTo(bend)) end.copy(p);
            // (Below the elbow it's all beyond the cut, however the arm is bent.)
            beyond[i] = THREE.MathUtils.clamp(Math.max(p.sub(at).dot(dir), lower[i] > 0.5 ? 0.06 : -FAR), -FAR, FAR);
        }
        for (let i = 0; i < n; i++) cut[i * 4 + l] = beyond[i];
        const edge = crossing(P, I, beyond), torn = tear(edge, dir, 0.16);
        caps.push({ torn, bone: b.upper, limb: l });
        limbs.push({ upper: b.upper, lower: b.lower, joint, bend, end, cut: torn.centre, piece: pieceOf(g, beyond, tear(edge, dir.clone().negate(), 0.16), end.clone().sub(joint)) });
    });

    // The stumps go on the end of the body's own mesh.
    const pos: number[] = [], index: number[] = [], bone: number[] = [], weight: number[] = [], flag: number[] = [];
    for (const { torn, bone: b, limb } of caps) {
        const first = n + pos.length / 3;
        pos.push(...torn.pos);
        index.push(...torn.index.map((i) => i + first));
        for (let i = 0; i < torn.pos.length / 3; i++) { bone.push(b, 0, 0, 0); weight.push(1, 0, 0, 0); flag.push(-2 - limb); }
    }
    const extra = pos.length / 3;
    grow(g, 'position', pos);
    grow(g, 'normal', caps.flatMap(({ torn }) => normalsOf(torn)));
    grow(g, 'uv', new Array(extra * 2).fill(0));
    grow(g, 'aBone', bone);
    grow(g, 'aWeight', weight);
    grow(g, 'aHead', flag);
    const all = new Float32Array((n + extra) * 4).fill(-FAR);
    all.set(cut);
    g.setAttribute('aCut', new THREE.BufferAttribute(all, 4));
    const faces = new Uint32Array(I.count + index.length);
    faces.set(I.array); faces.set(index, I.count);
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    return limbs;
}

/** The head as a piece of its own (`g` after addNeck). */
export function headPiece(g: THREE.BufferGeometry, head: HeadInfo): Piece {
    const share = g.getAttribute('aHead'), beyond = Float32Array.from({ length: share.count }, (_, i) => (share.getX(i) - 0.5) * 0.2);
    const up = head.centre.clone().sub(head.neck).normalize();
    return pieceOf(g, beyond, tear(crossing(g.getAttribute('position'), g.getIndex()!, beyond), up.clone().negate(), 0.075), up);
}

function weightOf(g: THREE.BufferGeometry, slots: readonly number[]): Float32Array {
    const B = g.getAttribute('aBone'), W = g.getAttribute('aWeight'), out = new Float32Array(B.count);
    for (let i = 0; i < out.length; i++) for (let k = 0; k < 4; k++) if (slots.includes(B.getComponent(i, k))) out[i] += W.getComponent(i, k);
    return out;
}

/** Where a surface `value` = 0 goes through the skin. */
function crossing(P: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, I: THREE.BufferAttribute, value: Float32Array): THREE.Vector3[] {
    const out: THREE.Vector3[] = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let t = 0; t < I.count; t += 3) for (let e = 0; e < 3; e++) {
        const i = I.getX(t + e), j = I.getX(t + ((e + 1) % 3));
        if (value[i] * value[j] >= 0) continue;
        out.push(a.fromBufferAttribute(P, i).clone().lerp(b.fromBufferAttribute(P, j), value[i] / (value[i] - value[j])));
    }
    return out;
}

interface Torn { pos: number[]; index: number[]; centre: THREE.Vector3 }

/** A torn end that fills the cut through `edge` and bulges out along `out`, the bone sticking out of the middle. `near`: loose cloth further out than this (m) isn't part of it. */
function tear(edge: readonly THREE.Vector3[], out: THREE.Vector3, near: number): Torn {
    const centre = new THREE.Vector3();
    for (const p of edge) centre.add(p);
    centre.divideScalar(Math.max(1, edge.length));
    const u = new THREE.Vector3(1, 0, 0);
    if (Math.abs(out.x) > 0.7) u.set(0, 0, 1);
    u.addScaledVector(out, -u.dot(out)).normalize();
    const v = new THREE.Vector3().crossVectors(u, out); // (u × v points back in, so the faces look out)
    const skin = edge.map((p) => { const d = p.clone().sub(centre); return { a: Math.atan2(d.dot(v), d.dot(u)), r: Math.hypot(d.dot(u), d.dot(v)), h: d.dot(out) }; }).filter((p) => p.r < near);
    const rings = [{ r: 0.7, up: -0.05 }, { r: 0.97, up: -0.004 }, { r: 0.66, up: 0.014 }, { r: 0.3, up: 0.008 }, { r: 0.22, up: 0.045 }];
    const pos: number[] = [], index: number[] = [], q = new THREE.Vector3();
    rings.forEach((ring, k) => {
        for (let s = 0; s < SPOKES; s++) {
            const ang = (s / SPOKES) * Math.PI * 2;
            let r = 0, h = 0, w = 1e-6;
            for (const p of skin) {
                const d = Math.atan2(Math.sin(p.a - ang), Math.cos(p.a - ang)), f = Math.exp(-d * d * 12);
                r += p.r * f; h += p.h * f; w += f;
            }
            const radius = skin.length ? r / w : 0.05, ragged = k === 2 || k === 4 ? 0.014 * Math.sin(s * 5.3 + k) * Math.cos(s * 2.1) : 0;
            q.copy(centre).addScaledVector(u, Math.cos(ang) * radius * ring.r).addScaledVector(v, Math.sin(ang) * radius * ring.r)
                .addScaledVector(out, (h / w) * Math.min(1, ring.r * 1.2) + ring.up + ragged);
            pos.push(q.x, q.y, q.z);
        }
    });
    for (let k = 0; k < rings.length - 1; k++) for (let s = 0; s < SPOKES; s++) {
        const o = k * SPOKES, t = (s + 1) % SPOKES;
        index.push(o + s, o + SPOKES + s, o + t, o + t, o + SPOKES + s, o + SPOKES + t);
    }
    const last = (rings.length - 1) * SPOKES;
    for (let s = 1; s < SPOKES - 1; s++) index.push(last, last + s + 1, last + s);
    return { pos, index, centre };
}

function normalsOf(t: Torn): number[] {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(t.pos, 3));
    g.setIndex(t.index);
    g.computeVertexNormals();
    return Array.from(g.getAttribute('normal').array);
}

function grow(g: THREE.BufferGeometry, name: string, more: ArrayLike<number>): void {
    const old = g.getAttribute(name), was = old.array as Float32Array;
    const all = new (was.constructor as Float32ArrayConstructor)(was.length + more.length);
    all.set(was); all.set(more, was.length);
    g.setAttribute(name, new THREE.BufferAttribute(all, old.itemSize));
}

/** Everything `beyond` a cut, with a torn end: `aCut` is how far from the cut (m), −1 on the raw flesh. */
function pieceOf(g: THREE.BufferGeometry, beyond: Float32Array, torn: Torn, along: THREE.Vector3): Piece {
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), U = g.getAttribute('uv'), I = g.getIndex()!;
    const pos: number[] = [], normal: number[] = [], uv: number[] = [], cut: number[] = [], index: number[] = [], slot = new Map<number, number>();
    const centre = new THREE.Vector3();
    for (let t = 0; t < I.count; t += 3) {
        const v = [I.getX(t), I.getX(t + 1), I.getX(t + 2)];
        // (Those the cut goes through too: the shader trims them.)
        if (!v.some((i) => beyond[i] > 0) || v.some((i) => beyond[i] < -FAR * 0.9)) continue;
        for (const i of v) {
            if (!slot.has(i)) {
                slot.set(i, pos.length / 3);
                pos.push(P.getX(i), P.getY(i), P.getZ(i)); normal.push(N.getX(i), N.getY(i), N.getZ(i)); uv.push(U.getX(i), U.getY(i)); cut.push(beyond[i]);
                centre.x += P.getX(i); centre.y += P.getY(i); centre.z += P.getZ(i);
            }
            index.push(slot.get(i)!);
        }
    }
    const many = pos.length / 3;
    centre.divideScalar(Math.max(1, many));
    index.push(...torn.index.map((i) => i + many));
    pos.push(...torn.pos); normal.push(...normalsOf(torn));
    for (let i = 0; i < torn.pos.length / 3; i++) { uv.push(0, 0); cut.push(-1); }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3).applyMatrix4(new THREE.Matrix4().makeTranslation(-centre.x, -centre.y, -centre.z)));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3));
    out.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    out.setAttribute('aCut', new THREE.Float32BufferAttribute(cut, 1));
    out.setIndex(index);
    const axis = along.clone().normalize();
    let thick = 0;
    for (let i = 0; i < many; i++) {
        const d = new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]).sub(centre);
        thick += d.addScaledVector(axis, -d.dot(axis)).length();
    }
    return { geometry: out, centre, along: axis, thick: thick / Math.max(1, many) };
}

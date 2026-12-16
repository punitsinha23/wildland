import * as THREE from 'three';

/** What a zombie's head is made of, for shooting it off. Positions are in the rest pose (m). */
export interface HeadInfo {
    /** The head's bone slot in the animation texture. */
    bone: number;
    /** Middle of the skull, and of the neck where it's cut. */
    centre: THREE.Vector3;
    neck: THREE.Vector3;
}

/** Spokes of the torn neck. */
const SPOKES = 18;

/**
 * Work out which skin belongs to the head, and add a torn neck for when it's gone.
 *
 * Every vertex gets `aHead`: 0…1, how much of it moves with the head (the shader cuts where that
 * passes a half, so the cut follows the neck's own skin and takes the hair along), or −1 for the
 * torn neck, which sits hidden inside the skin until then.
 */
export function addNeck(g: THREE.BufferGeometry): HeadInfo {
    const P = g.getAttribute('position'), B = g.getAttribute('aBone'), W = g.getAttribute('aWeight'), I = g.getIndex()!;
    const n = P.count, sum: { y: number; w: number }[] = [];
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) {
        const s = (sum[B.getComponent(i, k)] ??= { y: 0, w: 0 }), w = W.getComponent(i, k);
        s.w += w; s.y += P.getY(i) * w;
    }
    // The bones have no names, but the head is the highest one with a good deal of skin on it.
    let bone = 0, top = -Infinity;
    sum.forEach((s, b) => { if (s.w > n * 0.05 && s.y / s.w > top) { top = s.y / s.w; bone = b; } });

    const head = new Float32Array(n), beside: number[] = [], centre = new THREE.Vector3();
    let many = 0;
    for (let i = 0; i < n; i++) {
        for (let k = 0; k < 4; k++) if (B.getComponent(i, k) === bone) head[i] += W.getComponent(i, k);
        if (head[i] > 0.5) { centre.x += P.getX(i); centre.y += P.getY(i); centre.z += P.getZ(i); many++; }
        // Whoever shares skin with the head is the neck.
        if (head[i] > 0.1 && head[i] < 0.9) for (let k = 0; k < 4; k++) {
            const b = B.getComponent(i, k);
            if (b !== bone) beside[b] = (beside[b] ?? 0) + W.getComponent(i, k);
        }
    }
    centre.divideScalar(Math.max(1, many));
    let neckBone = bone, most = 0;
    beside.forEach((w, b) => { if (w > most) { most = w; neckBone = b; } });

    // Where the cut goes through the skin.
    const cut: THREE.Vector3[] = [], a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let t = 0; t < I.count; t += 3) for (let e = 0; e < 3; e++) {
        const i = I.getX(t + e), j = I.getX(t + ((e + 1) % 3));
        if ((head[i] - 0.5) * (head[j] - 0.5) >= 0) continue;
        cut.push(a.fromBufferAttribute(P, i).clone().lerp(b.fromBufferAttribute(P, j), (0.5 - head[i]) / (head[j] - head[i])));
    }
    const neck = new THREE.Vector3();
    for (const p of cut) neck.add(p);
    neck.divideScalar(Math.max(1, cut.length));
    // Loose hair crosses the cut too, further out: the neck is what's near the middle.
    const skin = cut.filter((p) => Math.hypot(p.x - neck.x, p.z - neck.z) < 0.075);

    const pos: number[] = [], index: number[] = [];
    const rings = [{ r: 0.7, up: -0.05 }, { r: 0.97, up: -0.004 }, { r: 0.62, up: 0.016 }, { r: 0.28, up: 0.012 }, { r: 0.2, up: 0.042 }];
    for (const [k, ring] of rings.entries()) for (let s = 0; s < SPOKES; s++) {
        const ang = (s / SPOKES) * Math.PI * 2;
        let r = 0, y = 0, w = 1e-6;
        for (const p of skin) {
            const d = Math.abs(Math.atan2(Math.sin(Math.atan2(p.z - neck.z, p.x - neck.x) - ang), Math.cos(Math.atan2(p.z - neck.z, p.x - neck.x) - ang)));
            const f = Math.exp(-d * d * 12);
            r += Math.hypot(p.x - neck.x, p.z - neck.z) * f; y += (p.y - neck.y) * f; w += f;
        }
        const radius = skin.length ? r / w : 0.055, torn = k === 2 || k === 4 ? 0.018 * Math.sin(s * 5.3 + k) * Math.cos(s * 2.1) : 0;
        pos.push(neck.x + Math.cos(ang) * radius * ring.r, neck.y + (y / w) * Math.min(1, ring.r * 1.2) + ring.up + torn, neck.z + Math.sin(ang) * radius * ring.r);
    }
    for (let k = 0; k < rings.length - 1; k++) for (let s = 0; s < SPOKES; s++) {
        const o = n + k * SPOKES, q = (s + 1) % SPOKES;
        index.push(o + s, o + SPOKES + s, o + q, o + q, o + SPOKES + s, o + SPOKES + q);
    }
    const last = n + (rings.length - 1) * SPOKES;
    for (let s = 1; s < SPOKES - 1; s++) index.push(last, last + s + 1, last + s);

    const extra = pos.length / 3, cap = new THREE.BufferGeometry();
    cap.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    cap.setIndex(index.map((i) => i - n));
    cap.computeVertexNormals();
    const grow = (name: string, size: number, more: ArrayLike<number>) => {
        const old = g.getAttribute(name).array as Float32Array | Uint8Array;
        const all = new (old.constructor as Float32ArrayConstructor)(old.length + extra * size);
        all.set(old as Float32Array); all.set(more, old.length);
        g.setAttribute(name, new THREE.BufferAttribute(all, size));
    };
    const each = (...v: number[]) => Array.from({ length: extra }, () => v).flat();
    grow('position', 3, pos);
    grow('normal', 3, cap.getAttribute('normal').array);
    grow('uv', 2, each(0, 0));
    grow('aBone', 4, each(neckBone, bone, 0, 0));
    grow('aWeight', 4, each(0.5, 0.5, 0, 0)); // the skin at the cut is half of each, too
    const flags = new Float32Array(n + extra).fill(-1);
    flags.set(head);
    g.setAttribute('aHead', new THREE.BufferAttribute(flags, 1));
    const faces = new Uint32Array(I.count + index.length);
    faces.set(I.array); faces.set(index, I.count);
    g.setIndex(new THREE.BufferAttribute(faces, 1));
    return { bone, centre, neck };
}

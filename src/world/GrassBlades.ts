import * as THREE from 'three';

/**
 * A clump of thin, slightly curved grass blades (~3 triangles per blade), 1 unit tall.
 * Vertex colour runs from a dark root to a light tip; `uv.y` is the height along the
 * blade (0 root → 1 tip) for the wind shader; `side` (x, z) points from the blade's middle to its
 * edge, so the shader can widen far blades. Instances tint it to the local ground colour.
 */
export function makeGrassClump(seed: number, blades = 16): THREE.BufferGeometry {
    let s = seed * 9301 + 49297;
    const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
    const pos: number[] = [], col: number[] = [], uv: number[] = [], edge: number[] = [];
    for (let b = 0; b < blades; b++) {
        const angle = rnd() * Math.PI * 2;
        const r = Math.sqrt(rnd()) * 0.28;
        const bx = Math.cos(angle) * r, bz = Math.sin(angle) * r;
        const h = 0.55 + rnd() * 0.45;                  // blade height (clump is ~1 tall)
        const w = 0.006 + rnd() * 0.004;                 // half width at the root: 1–2 cm across once scaled
        const facing = rnd() * Math.PI;                  // blade plane orientation
        const lean = (rnd() - 0.2) * 0.35;               // how far the tip bends out
        const fx = Math.cos(facing), fz = Math.sin(facing);
        const ox = Math.cos(angle), oz = Math.sin(angle); // lean outward from the clump centre
        // 3 segments: root, mid, upper, tip (tip is a point).
        const seg = [0, 0.45, 0.8, 1];
        const pts = seg.map((t) => {
            const width = w * (1 - t) ** 0.8;
            const bend = lean * t * t;
            return { t, x: bx + ox * bend, y: h * t, z: bz + oz * bend, width };
        });
        const shade = 0.85 + rnd() * 0.3;
        const pushV = (p: typeof pts[0], side: number) => {
            pos.push(p.x + fx * p.width * side, p.y, p.z + fz * p.width * side);
            const c = (0.45 + 0.75 * p.t) * shade;       // dark root → light tip
            col.push(c, c, c);
            uv.push(side * 0.5 + 0.5, p.t);
            edge.push(fx * p.width * side, fz * p.width * side);
        };
        for (let k = 0; k < 3; k++) {
            const a = pts[k], c = pts[k + 1];
            if (k < 2) {
                pushV(a, -1); pushV(a, 1); pushV(c, 1);
                pushV(a, -1); pushV(c, 1); pushV(c, -1);
            } else {
                pushV(a, -1); pushV(a, 1); pushV(c, 0);
            }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('side', new THREE.Float32BufferAttribute(edge, 2));
    // Normals pointing up-ish: grass lit like the ground it grows from (no dark backfaces).
    const nrm = new Float32Array(pos.length);
    for (let i = 0; i < nrm.length; i += 3) { nrm[i] = 0; nrm[i + 1] = 1; nrm[i + 2] = 0; }
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    g.computeBoundingSphere();
    return g;
}

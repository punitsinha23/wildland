import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { stoneMaterial } from '@/world/StoneMaterial';
import { TunnelConfig, archHeight, floorAt, type TunnelSpot } from '@/world/TunnelPlacement';

export const PORTAL_STONE = stoneMaterial();

/** The stone front: how far (m) its face stands before the portal and how far it goes back into the hill. */
const FACE = 1.35, BACK = 2.6;
/** Its height over the floor, half the width of the part with the arch in it, and the wings running down into the cutting. */
const TOP = 12.6, HALF = TunnelConfig.halfWidth + 2.6, WING = 9, WING_END = 3.2, FOOT = -1.5;

/** One front in its own frame: x across, y up from the floor, z out of the hill (0 at the portal). Not indexed; uv in metres. */
function front(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = [], hw = TunnelConfig.halfWidth;
    const shape = new THREE.Shape([
        [-HALF - WING, FOOT], [HALF + WING, FOOT], [HALF + WING, WING_END], [HALF, TOP - 1.6], [HALF, TOP], [-HALF, TOP], [-HALF, TOP - 1.6], [-HALF - WING, WING_END],
    ].map(([x, y]) => new THREE.Vector2(x, y)));
    const hole = new THREE.Path();
    // (A little wider than the lining that comes through it, or the two would show through each other.)
    const gap = 0.15, wide = hw + gap;
    hole.moveTo(-wide, FOOT + 0.2);
    for (let k = 0; k <= 24; k++) { const c = -Math.cos(Math.PI * k / 24); hole.lineTo(wide * c, archHeight(hw * c) + gap); }
    hole.lineTo(wide, FOOT + 0.2);
    hole.closePath();
    shape.holes.push(hole);
    const wall = new THREE.ExtrudeGeometry(shape, { depth: FACE + BACK, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -BACK);
    metres(wall);
    parts.push(wall.index ? wall.toNonIndexed() : wall);

    const box = (w: number, h: number, d: number, x: number, y: number, z: number, turn = 0) => {
        const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
        metres(g);
        parts.push(g.rotateZ(turn).translate(x, y, z));
    };
    // The arch stones, every other one standing out further, and the keystone.
    const count = 21;
    for (let k = 0; k < count; k++) {
        const a = Math.PI * (k + 0.5) / count, b = TunnelConfig.height - TunnelConfig.wallHeight, key = k === (count - 1) / 2;
        const x = -hw * Math.cos(a), y = TunnelConfig.wallHeight + b * Math.sin(a);
        const nx = x / (hw * hw), ny = (y - TunnelConfig.wallHeight) / (b * b), n = Math.hypot(nx, ny), long = key ? 1.7 : k % 2 ? 1.05 : 1.3;
        const step = Math.PI / count * Math.hypot(hw * Math.sin(a), b * Math.cos(a));
        box(step * (key ? 1.05 : 0.95), long, key ? 0.6 : 0.4, x + nx / n * (long / 2 - 0.06), y + ny / n * (long / 2 - 0.06), FACE + (key ? 0.16 : 0.06), Math.atan2(ny, nx) - Math.PI / 2);
    }
    for (const side of [1, -1]) {
        for (let y = 0; y < 4; y++) box(y % 2 ? 1.05 : 1.35, 1.08, 0.4, side * (hw + (y % 2 ? 0.46 : 0.61)), y * 1.13 + 0.55, FACE + 0.06); // jambs
        box(1.5, TOP + 1.2, 0.8, side * (HALF - 0.3), (TOP + 1.2) / 2 - 0.3, FACE + 0.15); // piers
        box(1.9, 0.35, 1.2, side * (HALF - 0.3), TOP + 0.95, FACE + 0.15);
        // The wings' sloping coping.
        const dy = WING_END - (TOP - 1.6), l = Math.hypot(WING, dy);
        box(l, 0.35, FACE + BACK + 0.4, side * (HALF + WING / 2), (WING_END + TOP - 1.6) / 2 + 0.12, (FACE - BACK) / 2 + 0.1, side * Math.atan2(dy, WING));
    }
    box(HALF * 2, 0.4, 1.0, 0, TOP + 0.1, FACE - 0.3); // coping, and a string course over the arch
    box(HALF * 2 - 1.8, 0.28, 0.3, 0, TOP - 0.95, FACE + 0.1);
    return mergeGeometries(parts)!;
}

/** The blocks of the stone shader keep their size: uv in metres along and up each face. */
function metres(g: THREE.BufferGeometry): void {
    const p = g.getAttribute('position'), n = g.getAttribute('normal'), uv = g.getAttribute('uv');
    for (let i = 0; i < p.count; i++) {
        const nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i));
        uv.setXY(i, nx > 0.6 ? p.getZ(i) : p.getX(i), ny > 0.6 ? p.getZ(i) + 4 : p.getY(i));
    }
}

let shared: THREE.BufferGeometry | null = null;

/** Both stone fronts of a tunnel, relative to its end A (x, z) with world Y. */
export function portalGeometry(t: TunnelSpot): THREE.BufferGeometry {
    shared ??= front();
    return mergeGeometries([[t.u0, -1], [t.u1, 1]].map(([u, way]) => {
        const g = shared!.clone();
        g.rotateY(Math.atan2(way * t.dx, way * t.dz));
        return g.translate(u * t.dx, floorAt(t, u), u * t.dz);
    }))!;
}

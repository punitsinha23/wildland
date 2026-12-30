import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { Fly, flyTexture, Mark, markTexture } from '@/gameplay/zombies/BloodTextures';

const MAX_DROPS = 1400;
const MAX_CHUNKS = 160;
const MAX_MARKS = 600;
const GRAVITY = 11;
/** Seconds until blood on the ground has dried brown. */
const DRY = 70;

/** A flying droplet (drawn as a streak along its flight) or a puff of mist (grows and thins out). */
interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; maxLife: number; size: number; mist: boolean; cell: number; shade: number }
/** A bit of flesh or bone: tumbles through the air, then lies on the ground until `life` runs out. */
interface Chunk { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; size: number; rx: number; ry: number; spin: number; resting: boolean; bone: boolean }
/** Blood on the ground. `sx`/`sz` its size (m) along and across `angle`; it spreads to full size over `spread` seconds. */
interface MarkOnGround { x: number; y: number; z: number; nx: number; ny: number; nz: number; sx: number; sz: number; angle: number; cell: number; spread: number; age: number; shade: number }
type Kind = keyof typeof Mark;

/**
 * Blood, in three draw calls:
 * - droplets and mist: little pictures that face the camera, droplets stretched along their
 *   flight; where they come down they leave spots;
 * - bits of flesh that tumble, land and lie there for a while;
 * - marks on the ground: splatters, pools that slowly spread under a body, the trail it leaves
 *   sliding, and the truck's bloody tyre tracks. They dry from dark red to brown; the oldest are
 *   reused past MAX_MARKS.
 *
 * Everything is lit by the scene, so it's dark at night and shines wet in the headlights.
 * Positions are in RENDER space and move with floating-origin shifts.
 */
export class BloodFX {
    private drops: Drop[] = [];
    private chunks: Chunk[] = [];
    private marks: MarkOnGround[] = [];
    private nextMark = 0;
    private dropMesh: THREE.InstancedMesh;
    private chunkMesh: THREE.InstancedMesh;
    private markMesh: THREE.InstancedMesh;
    private dropLook: THREE.InstancedBufferAttribute;
    private markLook: THREE.InstancedBufferAttribute;
    private groundY: (x: number, z: number) => number;
    /** How much there is of it: 1 all, less with the gore turned down (then no flesh, trails or fountains either). */
    level = 1;

    /** `groundY`: terrain height at a RENDER-space point. */
    constructor(scene: THREE.Scene, groundY: (x: number, z: number) => number) {
        this.groundY = groundY;
        const look = (n: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedBufferAttribute;

        const dropGeo = new THREE.PlaneGeometry(1, 1);
        dropGeo.setAttribute('aLook', this.dropLook = look(MAX_DROPS));
        this.dropMesh = new THREE.InstancedMesh(dropGeo,
            cells(new THREE.MeshLambertMaterial({ color: 0x7c0806, map: flyTexture(), transparent: true, depthWrite: false }), 4, 1, true), MAX_DROPS);
        this.dropMesh.renderOrder = 2;

        this.chunkMesh = new THREE.InstancedMesh(lump(), new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0 }), MAX_CHUNKS);
        this.chunkMesh.castShadow = true;

        const markGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
        markGeo.setAttribute('aLook', this.markLook = look(MAX_MARKS));
        this.markMesh = new THREE.InstancedMesh(markGeo, cells(new THREE.MeshStandardMaterial({
            map: markTexture(), roughness: 0.8, metalness: 0,
            transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
        }), 4, 2, false), MAX_MARKS);
        this.markMesh.receiveShadow = true;
        this.markMesh.renderOrder = 1;
        for (const m of [this.dropMesh, this.chunkMesh, this.markMesh]) {
            m.frustumCulled = false;
            m.count = 0;
            m.setColorAt(0, _color.set(0xffffff)); // creates instanceColor
        }
        scene.add(this.dropMesh, this.chunkMesh, this.markMesh);
    }

    /** Behind the loading screen: have the shaders built before the first blood flows (there's none to draw yet). */
    warmUp(): void { this.dropMesh.visible = this.chunkMesh.visible = this.markMesh.visible = true; }

    /** A body run down, blown up or shot dead at (x, y, z), thrown at (vx, vz) m/s: the harder, the messier. */
    hit(x: number, y: number, z: number, vx: number, vz: number): void {
        const speed = Math.hypot(vx, vz), fx = speed ? vx / speed : 0, fz = speed ? vz / speed : 0;
        const force = speed ? Math.min(1, Math.max(0.3, speed / 16)) : 1;
        this.burst(x, y + 1.1, z, fx, fz, { drops: 95 * force, push: Math.max(2, speed * 0.6), wide: 1.5 + 2 * force, up: 1 + 3.2 * force, height: 0.45, size: 0.034 });
        this.mist(x, y + 1.1, z, fx * speed * 0.3, fz * speed * 0.3, Math.round(4 + 8 * force), 0.5);
        this.bits(x, y + 0.9, z, fx, fz, Math.round(10 * force * force), speed * 0.6, 0.055, 0.15);
        if (speed) this.mark('spray', x + fx * 1.1, z + fz * 1.1, 1 + force, 1.8 + 1.6 * force, Math.atan2(fx, fz));
        else this.mark('splat', x, z, 3, 3);
    }

    /**
     * A bullet going into flesh at (x, y, z), flying along (dx, dz): it bursts back out of the hole, at whoever
     * fired (the side they can see), and more sprays out of the far side and onto the ground behind.
     */
    wound(x: number, y: number, z: number, dx: number, dz: number): void {
        const k = this.drops.length > 450 ? 0.4 : 1; // buckshot, a long burst: each hit adds less
        const nx = x - dx * 0.08, nz = z - dz * 0.08;
        this.burst(nx, y, nz, -dx, -dz, { drops: 36 * k, push: 2.4, wide: 1.3, up: 1.9, height: 0.06, size: 0.034 });
        this.mist(nx - dx * 0.1, y, nz - dz * 0.1, -dx * 0.9, -dz * 0.9, Math.ceil(6 * k), 0.36);
        this.burst(x + dx * 0.35, y, z + dz * 0.35, dx, dz, { drops: 42 * k, push: 5, wide: 1.2, up: 1.7, height: 0.08, size: 0.034 });
        this.mist(x + dx * 0.4, y, z + dz * 0.4, dx * 1.8, dz * 1.8, Math.ceil(4 * k), 0.4);
        if (k === 1) this.bits(x + dx * 0.3, y, z + dz * 0.3, dx, dz, 2, 3, 0.03, 0.1);
        this.mark('spray', x + dx * 1.5, z + dz * 1.5, 0.7 + Math.random() * 0.4, 1.3 + Math.random() * 0.7, Math.atan2(dx, dz));
        if (k === 1) this.mark('splat', x + dx * 0.2, z + dz * 0.2, 0.45 + Math.random() * 0.4);
    }

    /** A head shot off at (x, y, z) by a bullet flying along (dx, dz): most of it goes out of the far side. */
    head(x: number, y: number, z: number, dx: number, dz: number): void {
        this.burst(x, y, z, dx, dz, { drops: 60, push: 4.6, wide: 1.6, up: 2.4, height: 0.12, size: 0.03 });
        this.burst(x, y, z, -dx, -dz, { drops: 12, push: 1.6, wide: 1.2, up: 1.5, height: 0.1, size: 0.02 });
        this.mist(x + dx * 0.1, y, z + dz * 0.1, dx * 2, dz * 2, 11, 0.42);
        this.bits(x, y, z, dx, dz, 12, 3.4, 0.034, 0.4);
        this.mark('spray', x + dx * 1.7, z + dz * 1.7, 1.3, 2.6, Math.atan2(dx, dz));
    }

    /** A neck pumping blood, for this frame: `force` 1 … 0. */
    spurt(x: number, y: number, z: number, force: number, dt: number): void {
        // In beats, like the heart behind it.
        if (this.level < 1) return;
        const beat = 0.35 + 0.65 * Math.max(0, Math.sin(force * 22)), n = 170 * dt * (0.3 + force) * beat;
        for (let i = Math.random(); i < n; i++) {
            this.fly(x + (Math.random() - 0.5) * 0.05, y, z + (Math.random() - 0.5) * 0.05, (Math.random() - 0.5) * 0.9, (0.6 + 2.2 * force * beat) * (0.7 + Math.random() * 0.5), (Math.random() - 0.5) * 0.9, 0.014 + Math.random() * 0.016);
        }
    }

    /** Where an arm, a leg or a head has just come off, at (x, y, z), and the way it went. */
    stump(x: number, y: number, z: number, dx: number, dz: number): void {
        this.burst(x, y, z, dx, dz, { drops: 90, push: 3.6, wide: 1.7, up: 3, height: 0.12, size: 0.038 });
        this.burst(x, y, z, -dx, -dz, { drops: 20, push: 1.6, wide: 1.3, up: 1.6, height: 0.1, size: 0.026 });
        this.mist(x, y, z, dx * 1.4, dz * 1.4, 8, 0.4);
        this.bits(x, y, z, dx, dz, 9, 2.8, 0.036, 0.3);
        this.mark('splat', x, z, 0.9 + Math.random() * 0.5);
        this.mark('spray', x + dx * 1.2, z + dz * 1.2, 1, 1.9, Math.atan2(dx, dz));
    }

    /** A drop off something flying past. */
    drip(x: number, y: number, z: number, vx: number, vy: number, vz: number): void {
        for (let i = 0; i < 2; i++) this.fly(x, y, z, vx + Math.random() - 0.5, vy + Math.random() - 0.5, vz + Math.random() - 0.5, 0.016 + Math.random() * 0.014);
    }

    /** A part came down here: `hard`, the first time. */
    land(x: number, z: number, hard: boolean): void {
        if (hard) this.mark('splat', x, z, 0.5 + Math.random() * 0.3);
        else this.mark('pool', x, z, 0.4, 0.35, Math.random() * 6.28, 6);
    }

    /** Blood running out of a body lying here: a pool that spreads slowly. */
    pool(x: number, z: number, size = 1.5 + Math.random() * 0.8): void {
        size *= 0.4 + 0.6 * this.level;
        this.mark('pool', x, z, size, size * (0.75 + Math.random() * 0.4), Math.random() * 6.28, 9);
    }

    /** A long smear along `yaw` (0 = +Z): a body sliding, a bloody tyre. `length` and `width` in metres. */
    smear(x: number, z: number, yaw: number, length: number, width: number): void {
        if (this.level < 1 && length > 1.3) return; // (a body's: a tyre's is shorter)
        this.mark('smear', x, z, width * 1.5, length * 1.25, yaw);
    }

    // --- making it ---------------------------------------------------------------

    private burst(x: number, y: number, z: number, fx: number, fz: number, o: { drops: number; push: number; wide: number; up: number; height: number; size: number }): void {
        const r = Math.random;
        for (let i = 0; i < o.drops * this.level; i++) {
            const push = o.push * (0.15 + r() * 1.1), side = (r() + r() - 1) * 2 * o.wide;
            // Many fine drops, a few heavy ones.
            this.fly(x + (r() - 0.5) * 0.15, y + (r() - 0.5) * 2 * o.height, z + (r() - 0.5) * 0.15, fx * push + fz * side + (r() - 0.5), o.up * (r() * 1.3 - 0.25), fz * push - fx * side + (r() - 0.5), o.size * (0.3 + 0.9 * r() ** 3));
        }
    }

    private fly(x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number): void {
        if (this.drops.length >= MAX_DROPS) this.drops.shift();
        this.drops.push({ x, y, z, vx, vy, vz, life: 2.5, maxLife: 2.5, size, mist: false, cell: Fly.drop[Math.random() < 0.6 ? 0 : 1], shade: 0.55 + Math.random() * 0.6 });
    }

    private mist(x: number, y: number, z: number, vx: number, vz: number, count: number, size: number): void {
        for (let i = 0; i < count * this.level; i++) {
            if (this.drops.length >= MAX_DROPS) this.drops.shift();
            const r = Math.random, life = 0.35 + r() * 0.5;
            this.drops.push({ x: x + (r() - 0.5) * size * 0.5, y: y + (r() - 0.5) * size * 0.6, z: z + (r() - 0.5) * size * 0.5, vx: vx * (0.3 + r()) + (r() - 0.5) * 1.2, vy: (r() - 0.2) * 1.1, vz: vz * (0.3 + r()) + (r() - 0.5) * 1.2,
                life, maxLife: life, size: size * (0.6 + r() * 0.8), mist: true, cell: Fly.mist[i % 2], shade: 0.7 + r() * 0.4 });
        }
    }

    /** Flesh, and a share `bony` of splintered bone. */
    private bits(x: number, y: number, z: number, fx: number, fz: number, count: number, push: number, size: number, bony: number): void {
        if (this.level < 1) return;
        const r = Math.random;
        for (let i = 0; i < count; i++) {
            if (this.chunks.length >= MAX_CHUNKS) this.chunks.shift();
            const p = push * (0.2 + r()), side = (r() - 0.5) * 4;
            this.chunks.push({ x, y: y + (r() - 0.5) * 0.2, z, vx: fx * p + fz * side, vy: 1 + r() * 3, vz: fz * p - fx * side,
                life: 25 + r() * 10, size: size * (0.45 + r() * 0.9), rx: r() * 6, ry: r() * 6, spin: 6 + r() * 10, resting: false, bone: r() < bony });
        }
    }

    /** `width` × `length` metres, the length along `yaw` (0 = +Z). */
    private mark(kind: Kind, x: number, z: number, width: number, length = width, yaw = Math.random() * 6.28, spread = 0.12): void {
        const e = 0.6; // terrain normal from height differences
        const hx = this.groundY(x + e, z) - this.groundY(x - e, z);
        const hz = this.groundY(x, z + e) - this.groundY(x, z - e);
        const n = _n.set(-hx, 2 * e, -hz).normalize(), options = Mark[kind];
        const p: MarkOnGround = { x, y: this.groundY(x, z) + 0.03, z, nx: n.x, ny: n.y, nz: n.z, sx: width, sz: length, angle: yaw,
            cell: options[Math.floor(Math.random() * options.length)], spread, age: 0, shade: 0.75 + Math.random() * 0.4 };
        if (this.marks.length < MAX_MARKS) this.marks.push(p);
        else this.marks[this.nextMark++ % MAX_MARKS] = p;
    }

    // --- every frame -------------------------------------------------------------

    /** `camera`: droplets and mist face it. */
    update(dt: number, camera?: THREE.Camera): void {
        if (dt > 0) this.move(dt);
        if (camera) { camera.getWorldPosition(_eye); }

        this.drops.forEach((d, i) => {
            const t = 1 - d.life / d.maxLife;
            _pos.set(d.x, d.y, d.z);
            _toEye.copy(_eye).sub(_pos);
            const away = _toEye.length();
            _toEye.divideScalar(away || 1);
            _vel.set(d.vx, d.vy, d.vz);
            const speed = _vel.length();
            let long: number, thick: number, alpha: number;
            if (d.mist) {
                _right.crossVectors(UP, _toEye).normalize();
                long = thick = d.size * (0.35 + 1.1 * Math.sqrt(t));
                alpha = 0.62 * (1 - t) * Math.min(1, t * 12) * Math.min(1, away / 1.2);
            } else {
                // Along its flight, as it looks from here.
                _right.copy(_vel).addScaledVector(_toEye, -_vel.dot(_toEye));
                const across = _right.length();
                if (across > 1e-3) _right.divideScalar(across); else _right.crossVectors(UP, _toEye).normalize();
                // Never thinner than about a pixel, or it would flicker.
                thick = Math.max(d.size, away * 0.0016);
                long = thick * 1.5 + Math.min(0.22, across * 0.018);
                alpha = Math.min(1, (d.size / thick) * 1.1) * 0.95;
                if (speed < 0.1) long = thick;
            }
            _up.crossVectors(_toEye, _right);
            _mat.makeBasis(_right.multiplyScalar(long), _up.multiplyScalar(thick), _toEye).setPosition(_pos);
            this.dropMesh.setMatrixAt(i, _mat);
            this.dropMesh.setColorAt(i, _color.setScalar(d.shade));
            this.dropLook.setXY(i, d.cell, alpha);
        });
        this.show(this.dropMesh, this.drops.length, this.dropLook);

        this.chunks.forEach((c, i) => {
            _quat.setFromEuler(_euler.set(c.rx, c.ry, 0));
            _mat.compose(_pos.set(c.x, c.y, c.z), _quat, c.bone ? _scale.set(c.size, c.size * 0.25, c.size * 0.6) : _scale.set(c.size, c.size * 0.6, c.size * 0.8));
            this.chunkMesh.setMatrixAt(i, _mat);
            this.chunkMesh.setColorAt(i, c.bone ? _color.setRGB(0.42, 0.27, 0.2) : _color.setRGB(0.11, 0.008, 0.007));
        });
        this.show(this.chunkMesh, this.chunks.length);

        this.marks.forEach((p, i) => {
            _n.set(p.nx, p.ny, p.nz);
            _quat.setFromUnitVectors(UP, _n).multiply(_spin.setFromAxisAngle(UP, p.angle));
            const k = Math.min(1, p.age / p.spread), s = 0.3 + 0.7 * (1 - (1 - k) * (1 - k)), dry = Math.min(1, p.age / DRY);
            _mat.compose(_pos.set(p.x, p.y + (i % 8) * 0.0008, p.z), _quat, _scale.set(s * p.sx, 1, s * p.sz));
            this.markMesh.setMatrixAt(i, _mat);
            this.markMesh.setColorAt(i, _color.setRGB(0.115, 0.004, 0.003).lerp(_dried, dry).multiplyScalar(p.shade));
            this.markLook.setXY(i, p.cell, 1);
        });
        this.show(this.markMesh, this.marks.length, this.markLook);
    }

    private show(mesh: THREE.InstancedMesh, count: number, look?: THREE.InstancedBufferAttribute): void {
        mesh.count = count;
        mesh.visible = count > 0;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        if (look) look.needsUpdate = true;
    }

    private move(dt: number): void {
        const thin = Math.max(0, 1 - 4 * dt), air = Math.max(0, 1 - 0.9 * dt);
        this.drops = this.drops.filter((d) => {
            d.life -= dt;
            d.vy -= (d.mist ? GRAVITY * 0.12 : GRAVITY) * dt; // mist hangs in the air
            const k = d.mist ? thin : air;
            d.vx *= k; d.vz *= k;
            if (d.mist) d.vy *= k;
            d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
            if (d.life <= 0) return false;
            if (d.y > this.groundY(d.x, d.z) - (d.mist ? 0.3 : 0)) return true;
            // Down: some of the drops leave a spot, drawn out the way they were going.
            if (!d.mist && Math.random() < 0.3) {
                const size = (0.03 + d.size * 4.5) * (0.4 + 0.9 * Math.random() ** 2), run = Math.hypot(d.vx, d.vz);
                this.mark('drop', d.x, d.z, size, size * (1 + Math.min(1.6, run * 0.25)), Math.atan2(d.vx, d.vz));
            }
            return false;
        });
        this.chunks = this.chunks.filter((c) => {
            c.life -= dt;
            if (!c.resting) {
                c.vy -= GRAVITY * dt;
                c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
                c.rx += c.spin * dt; c.ry += c.spin * 0.7 * dt;
                const g = this.groundY(c.x, c.z) + c.size * 0.4;
                if (c.y <= g) {
                    c.y = g;
                    if (Math.abs(c.vy) < 2.5) { c.resting = true; this.mark('drop', c.x, c.z, 0.12 + c.size * 3); }
                    else { c.vy *= -0.25; c.vx *= 0.5; c.vz *= 0.5; } // one small bounce
                }
            }
            return c.life > 0;
        });
        for (const p of this.marks) p.age += dt;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const d of this.drops) { d.x -= dx; d.z -= dz; }
        for (const c of this.chunks) { c.x -= dx; c.z -= dz; }
        for (const p of this.marks) { p.x -= dx; p.z -= dz; }
    }

    clear(): void {
        this.drops = [];
        this.chunks = [];
        this.marks = [];
        this.nextMark = 0;
        this.update(0);
    }
}

/**
 * Draw each instance with its own cell of the picture (`aLook.x`) and see-through-ness (`aLook.y`).
 * `sprite`: always facing the camera, so it's lit as if it faced up and towards you.
 */
function cells<T extends THREE.Material>(material: T, cols: number, rows: number, sprite: boolean): T {
    material.onBeforeCompile = (shader) => {
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nattribute vec2 aLook;\nvarying float vAlpha;')
            .replace('#include <uv_vertex>', `#include <uv_vertex>
                vAlpha = aLook.y;
                vMapUv = (uv + vec2(mod(aLook.x, ${cols}.0), floor(aLook.x / ${cols}.0))) / vec2(${cols}.0, ${rows}.0);`);
        if (sprite) shader.vertexShader = shader.vertexShader.replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
                transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(0.0, 0.0, 0.8));`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying float vAlpha;')
            .replace('#include <map_fragment>', '#include <map_fragment>\n\tdiffuseColor.a *= vAlpha;');
    };
    material.customProgramCacheKey = () => `blood-${cols}-${rows}-${sprite}`;
    return material;
}

/** A torn lump, smooth but uneven. */
function lump(): THREE.BufferGeometry {
    const raw = new THREE.IcosahedronGeometry(1, 2);
    raw.deleteAttribute('uv'); raw.deleteAttribute('normal');
    const g = mergeVertices(raw), p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
        const k = 1 + 0.28 * Math.sin(x * 4.1 + y * 2.3) * Math.cos(z * 3.7 - y) + 0.14 * Math.sin(y * 9 + z * 7);
        p.setXYZ(i, x * k, y * k, z * k);
    }
    g.computeVertexNormals();
    return g;
}

const UP = new THREE.Vector3(0, 1, 0);
const _dried = new THREE.Color(0.04, 0.009, 0.006);
const _color = new THREE.Color();
const _pos = new THREE.Vector3();
const _eye = new THREE.Vector3();
const _toEye = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _right = new THREE.Vector3();
const _up = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _n = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _spin = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();

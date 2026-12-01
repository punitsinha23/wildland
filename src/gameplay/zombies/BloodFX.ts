import * as THREE from 'three';

const MAX_DROPS = 1200;
const MAX_CHUNKS = 160;
const MAX_POOLS = 400;
const DROPS_PER_KILL = 90;
const MIST_PER_KILL = 26;
const CHUNKS_PER_KILL = 8;
const GRAVITY = 14;

/** A flying droplet or mist puff. Mist (`shrink`) is bigger, short-lived and shrinks away. */
interface Drop { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; maxLife: number; size: number; shrink: boolean }
/** A gore chunk: tumbles through the air, then lies on the ground until `life` runs out. */
interface Chunk { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; size: number; rx: number; ry: number; spin: number; resting: boolean }
/** A pool or smear on the ground. `sx`/`sz` stretch it (smears are long and thin, along `angle`). */
interface Pool { x: number; y: number; z: number; nx: number; ny: number; nz: number; size: number; sx: number; sz: number; angle: number; grow: number }

/**
 * Blood for zombie kills, in three draw calls:
 * - droplets and red mist bursting from the hit along the truck's travel;
 * - gore chunks that tumble, land and lie there for a while;
 * - pools and smears on the ground: where it was hit, where the body lands, the trail it
 *   leaves sliding, and the truck's bloody tyre tracks. The oldest are reused past MAX_POOLS.
 *
 * Positions are in RENDER space and move with floating-origin shifts.
 */
export class BloodFX {
    private drops: Drop[] = [];
    private chunks: Chunk[] = [];
    private pools: Pool[] = [];
    private nextPool = 0;
    private dropMesh: THREE.InstancedMesh;
    private chunkMesh: THREE.InstancedMesh;
    private poolMesh: THREE.InstancedMesh;
    private groundY: (x: number, z: number) => number;

    /** `groundY`: terrain height at a RENDER-space point. */
    constructor(scene: THREE.Scene, groundY: (x: number, z: number) => number) {
        this.groundY = groundY;
        this.dropMesh = new THREE.InstancedMesh(
            new THREE.IcosahedronGeometry(1, 0),
            new THREE.MeshStandardMaterial({ color: 0xa00c0c, emissive: 0x2a0000, roughness: 0.3, metalness: 0.1 }),
            MAX_DROPS);
        this.chunkMesh = new THREE.InstancedMesh(
            new THREE.DodecahedronGeometry(1, 0),
            new THREE.MeshStandardMaterial({ color: 0x5a0a0a, emissive: 0x140000, roughness: 0.45, metalness: 0.05 }),
            MAX_CHUNKS);
        this.chunkMesh.castShadow = true;
        this.poolMesh = new THREE.InstancedMesh(
            new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
            new THREE.MeshStandardMaterial({
                color: 0x6a0606, roughness: 0.2, metalness: 0.05, alphaMap: splotchTexture(),
                transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4,
            }),
            MAX_POOLS);
        this.poolMesh.receiveShadow = true;
        this.poolMesh.renderOrder = 1;
        for (const m of [this.dropMesh, this.chunkMesh, this.poolMesh]) { m.frustumCulled = false; m.count = 0; }
        scene.add(this.dropMesh, this.chunkMesh, this.poolMesh);
    }

    /** A kill: droplets, mist and chunks thrown along the truck's travel (vx, vz in m/s), and a pool. */
    hit(x: number, y: number, z: number, vx: number, vz: number): void {
        const speed = Math.hypot(vx, vz) || 1;
        const fx = vx / speed, fz = vz / speed;
        const r = Math.random;
        const throwOut = (push: number, sideSpread: number, up: number) => {
            const side = (r() - 0.5) * 2 * sideSpread;
            return { vx: fx * push + fz * side, vy: up, vz: fz * push - fx * side };
        };
        for (let i = 0; i < DROPS_PER_KILL; i++) {
            if (this.drops.length >= MAX_DROPS) this.drops.shift();
            const v = throwOut(speed * (0.2 + r() * 0.75), 2 + r() * 3, 1 + r() * 6.5);
            this.drops.push({ x: x + (r() - 0.5) * 0.5, y: y + 0.7 + r() * 0.9, z: z + (r() - 0.5) * 0.5, ...v,
                life: 2.5, maxLife: 2.5, size: 0.03 + r() * 0.055, shrink: false });
        }
        for (let i = 0; i < MIST_PER_KILL; i++) {
            if (this.drops.length >= MAX_DROPS) this.drops.shift();
            const v = throwOut(speed * (0.3 + r() * 0.4), 2.5, 1 + r() * 2.5);
            const life = 0.35 + r() * 0.35;
            this.drops.push({ x: x + (r() - 0.5) * 0.6, y: y + 0.9 + r() * 0.7, z: z + (r() - 0.5) * 0.6, ...v,
                life, maxLife: life, size: 0.12 + r() * 0.16, shrink: true });
        }
        for (let i = 0; i < CHUNKS_PER_KILL; i++) {
            if (this.chunks.length >= MAX_CHUNKS) this.chunks.shift();
            const v = throwOut(speed * (0.35 + r() * 0.6), 2.5, 2.5 + r() * 4);
            this.chunks.push({ x: x + (r() - 0.5) * 0.4, y: y + 0.6 + r() * 0.8, z: z + (r() - 0.5) * 0.4, ...v,
                life: 25 + r() * 10, size: 0.06 + r() * 0.1, rx: r() * 6, ry: r() * 6, spin: 6 + r() * 10, resting: false });
        }
        this.pool(x, z, 2 + r() * 0.8);
        // A splattered streak in the direction of travel.
        this.smear(x + fx * 1.5, z + fz * 1.5, Math.atan2(fx, fz), 3 + r() * 1.5, 0.9);
    }

    /** A bullet that didn't kill: a short spurt out of the far side, a few drops on the ground. */
    wound(x: number, y: number, z: number, dx: number, dz: number): void {
        const r = Math.random;
        for (let i = 0; i < 16; i++) {
            if (this.drops.length >= MAX_DROPS) this.drops.shift();
            const push = 1.5 + r() * 3, side = (r() - 0.5) * 1.6;
            this.drops.push({ x, y, z, vx: dx * push + dz * side, vy: 0.5 + r() * 2.5, vz: dz * push - dx * side,
                life: 1.5, maxLife: 1.5, size: 0.025 + r() * 0.035, shrink: false });
        }
        this.add(x + dx * 0.8, z + dz * 0.8, 0.5 + r() * 0.4, 1, 1, r() * Math.PI * 2);
    }

    /** A round pool of blood on the ground (a body landed here). */
    pool(x: number, z: number, size = 2.2 + Math.random() * 1): void {
        this.add(x, z, size, 1, 1, Math.random() * Math.PI * 2);
    }

    /**
     * A long smear along `yaw` (0 = +Z): a body sliding, a bloody tyre. `length` and
     * `width` in metres.
     */
    smear(x: number, z: number, yaw: number, length: number, width: number): void {
        this.add(x, z, 1, width, length, yaw);
    }

    private add(x: number, z: number, size: number, sx: number, sz: number, angle: number): void {
        const e = 0.6; // terrain normal from height differences
        const hx = this.groundY(x + e, z) - this.groundY(x - e, z);
        const hz = this.groundY(x, z + e) - this.groundY(x, z - e);
        const n = _n.set(-hx, 2 * e, -hz).normalize();
        const p: Pool = { x, y: this.groundY(x, z) + 0.03, z, nx: n.x, ny: n.y, nz: n.z, size, sx, sz, angle, grow: 0.15 };
        if (this.pools.length < MAX_POOLS) this.pools.push(p);
        else this.pools[this.nextPool++ % MAX_POOLS] = p;
    }

    update(dt: number): void {
        if (dt > 0) {
            this.drops = this.drops.filter((d) => {
                d.life -= dt;
                d.vy -= (d.shrink ? GRAVITY * 0.25 : GRAVITY) * dt; // mist hangs in the air
                if (d.shrink) { const k = Math.max(0, 1 - 3 * dt); d.vx *= k; d.vz *= k; }
                d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
                return d.life > 0 && d.y > this.groundY(d.x, d.z) - 0.05;
            });
            this.chunks = this.chunks.filter((c) => {
                c.life -= dt;
                if (!c.resting) {
                    c.vy -= GRAVITY * dt;
                    c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt;
                    c.rx += c.spin * dt; c.ry += c.spin * 0.7 * dt;
                    const g = this.groundY(c.x, c.z) + c.size * 0.5;
                    if (c.y <= g) {
                        c.y = g;
                        if (Math.abs(c.vy) < 2.5) { c.resting = true; this.add(c.x, c.z, 0.35 + c.size * 3, 1, 1, c.rx); }
                        else { c.vy *= -0.3; c.vx *= 0.5; c.vz *= 0.5; } // one small bounce
                    }
                }
                return c.life > 0;
            });
            for (const p of this.pools) p.grow = Math.min(1, p.grow + dt * 1.6);
        }
        this.drops.forEach((d, i) => {
            _pos.set(d.x, d.y, d.z);
            const s = d.shrink ? d.size * (d.life / d.maxLife) : d.size;
            _scale.set(s, d.shrink ? s : s * 1.6, s); // droplets a little stretched, like falling drops
            _mat.compose(_pos, IDENTITY, _scale);
            this.dropMesh.setMatrixAt(i, _mat);
        });
        this.dropMesh.count = this.drops.length;
        this.dropMesh.instanceMatrix.needsUpdate = true;

        this.chunks.forEach((c, i) => {
            _quat.setFromEuler(_euler.set(c.rx, c.ry, 0));
            _mat.compose(_pos.set(c.x, c.y, c.z), _quat, _scale.set(c.size, c.size * 0.7, c.size));
            this.chunkMesh.setMatrixAt(i, _mat);
        });
        this.chunkMesh.count = this.chunks.length;
        this.chunkMesh.instanceMatrix.needsUpdate = true;

        this.pools.forEach((p, i) => {
            _n.set(p.nx, p.ny, p.nz);
            _quat.setFromUnitVectors(UP, _n).multiply(_spin.setFromAxisAngle(UP, p.angle));
            // Spreads out over the first moment, like it's soaking in.
            const s = p.size * (0.35 + 0.65 * easeOut(p.grow));
            _mat.compose(_pos.set(p.x, p.y, p.z), _quat, _scale.set(s * p.sx, 1, s * p.sz));
            this.poolMesh.setMatrixAt(i, _mat);
        });
        this.poolMesh.count = this.pools.length;
        this.poolMesh.instanceMatrix.needsUpdate = true;
    }

    /** Floating-origin shift. */
    shift(dx: number, dz: number): void {
        for (const d of this.drops) { d.x -= dx; d.z -= dz; }
        for (const c of this.chunks) { c.x -= dx; c.z -= dz; }
        for (const p of this.pools) { p.x -= dx; p.z -= dz; }
    }

    clear(): void {
        this.drops = [];
        this.chunks = [];
        this.pools = [];
        this.nextPool = 0;
        this.update(0);
    }
}

/** Irregular round splotch with a few satellite drops, as an alpha map. */
function splotchTexture(): THREE.DataTexture {
    const n = 128;
    const data = new Uint8Array(n * n * 4);
    const blobs = [{ x: 0.5, y: 0.5, r: 0.3 }];
    for (let i = 0; i < 7; i++) {
        const a = Math.random() * Math.PI * 2, d = 0.22 + Math.random() * 0.18;
        blobs.push({ x: 0.5 + Math.cos(a) * d, y: 0.5 + Math.sin(a) * d, r: 0.04 + Math.random() * 0.09 });
    }
    for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
            const u = x / n, v = y / n;
            const ang = Math.atan2(v - 0.5, u - 0.5);
            const wobble = 1 + 0.18 * Math.sin(ang * 5 + 1) + 0.1 * Math.sin(ang * 11);
            let a = 0;
            for (const b of blobs) {
                const r = b === blobs[0] ? b.r * wobble : b.r;
                const d = Math.hypot(u - b.x, v - b.y) / r;
                a = Math.max(a, 1 - smooth(0.75, 1, d));
            }
            const k = Math.round(a * 235);
            data.set([k, k, k, 255], (y * n + x) * 4);
        }
    }
    const t = new THREE.DataTexture(data, n, n);
    t.needsUpdate = true;
    return t;
}

function smooth(a: number, b: number, x: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

function easeOut(t: number): number {
    return 1 - (1 - t) * (1 - t);
}

const UP = new THREE.Vector3(0, 1, 0);
const IDENTITY = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _n = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _spin = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _mat = new THREE.Matrix4();

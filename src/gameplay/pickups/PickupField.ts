import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { TerrainGenerator } from '@/world/TerrainGenerator';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { GameplayConfig } from '@/config/GameplayConfig';
import { FOUND_GUN_IDS, type FoundGunId } from '@/config/OnFootConfig';
import { AMMO_PICKUP, AMMO_PICKUPS, ammoOfPickup, isAmmoPickup, pickupsInCell, type PickupSpot, type PickupType } from '@/gameplay/pickups/PickupPlacement';
import { AMMO_TYPES, Ammo, type AmmoType } from '@/config/Ammo';

/** A model as instanceable parts: each part becomes one InstancedMesh (one draw call). */
interface ModelPart { geometry: THREE.BufferGeometry; material: THREE.Material }

interface Kind {
    parts: THREE.InstancedMesh[];
    /** A glowing outline round each part, in the pickup's colour. */
    outlines: THREE.InstancedMesh[];
    /** A soft glow round the whole thing, facing the camera. */
    halo: THREE.InstancedMesh;
    colour: THREE.Color;
    active: PickupSpot[];
}

/** Seeded pickups plus things dropped during the run (zombie kills drop coins and fuel). */
export type ItemType = PickupType | 'coin';

/** Something picked up this frame. `value`: coins for a coin, 1 otherwise. */
export interface Collected { id: string; type: ItemType; value: number }

/** A dropped item: pops up, lands, and (coins) flies to the truck when it's close. */
interface Drop {
    id: string;
    type: ItemType;
    value: number;
    x: number; y: number; z: number; // WORLD coordinates
    vx: number; vy: number; vz: number;
    ttl: number;
}

const MAX_PER_KIND = 128;
const MAX_COINS = 96;
/** Coins stay where they fell for this long (s): drive over them to pick them up. */
const COIN_LIFETIME = 120;
const TYPES: PickupType[] = ['fuel', 'repair', ...AMMO_PICKUPS, 'grenade', ...FOUND_GUN_IDS];
/** Glow colour per pickup: orange fuel, green repair, red grenade, gold for a gun, and each kind of ammo its own (see Ammo). */
const GLOW_COLOUR: Record<PickupType, number> = {
    fuel: 0xffa040, repair: 0x6cff8a, grenade: 0xff5050,
    ...Object.fromEntries(AMMO_TYPES.map((t) => [AMMO_PICKUP[t], Ammo[t].colour])) as Record<(typeof AMMO_PICKUP)[AmmoType], number>,
    ...Object.fromEntries(FOUND_GUN_IDS.map((id) => [id, 0xffd23c])) as Record<FoundGunId, number>,
};

/**
 * The pickups around the car: which ones exist (from the seeded placement), drawing them
 * (bobbing, spinning, shining with a coloured outline and glow so you can find them), and collecting them.
 *
 * Works in WORLD coordinates and converts to render space each frame, so floating-origin
 * shifts need no special handling.
 */
export class PickupField {
    private kinds = {} as Record<PickupType, Kind>;
    private cache = new Map<string, PickupSpot[]>();
    private collected = new Set<string>();
    private centerCX = NaN;
    private centerCZ = NaN;
    private time = 0;
    private group = new THREE.Group();
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private spawnX: number;
    private spawnZ: number;
    private cfg = GameplayConfig.pickups;
    private drops: Drop[] = [];
    private nextDrop = 1;
    private coins: THREE.InstancedMesh;
    private abundance = 1;

    constructor(scene: THREE.Scene, gen: TerrainGenerator, origin: FloatingOrigin, spawnWX: number, spawnWZ: number) {
        this.gen = gen;
        this.origin = origin;
        this.spawnX = spawnWX;
        this.spawnZ = spawnWZ;
        const haloGeo = new THREE.PlaneGeometry(1, 1);
        for (const type of TYPES) {
            const colour = new THREE.Color(GLOW_COLOUR[type]);
            const halo = new THREE.InstancedMesh(haloGeo, haloMaterial(colour), MAX_PER_KIND);
            halo.frustumCulled = false; // instances spread over ~1 km; one big bound isn't worth computing
            halo.count = 0;
            halo.renderOrder = 2;
            this.group.add(halo);
            this.kinds[type] = { parts: [], outlines: [], halo, colour, active: [] };
            this.setModel(type, type === 'repair' ? placeholderRepairKit() : isAmmoPickup(type) ? ammoBox(ammoOfPickup(type)) : placeholderFuelCan()); // grenade and the found guns get real models via setModel
        }
        const coin = new THREE.CylinderGeometry(0.2, 0.2, 0.05, 16).rotateX(Math.PI / 2);
        this.coins = new THREE.InstancedMesh(coin, new THREE.MeshStandardMaterial({
            color: 0xffc83d, metalness: 0.9, roughness: 0.25, emissive: 0x7a4a00,
        }), MAX_COINS);
        this.coins.frustumCulled = false;
        this.coins.castShadow = true;
        this.coins.count = 0;
        this.group.add(this.coins);
        scene.add(this.group);
    }

    /** How common pickups are (difficulty; 1 = normal). */
    setAbundance(abundance: number): void {
        this.abundance = abundance;
        this.cache.clear();
        this.centerCX = this.centerCZ = NaN; // recompute what's around the car
    }

    /** Drop something at a WORLD position (zombie kill). It pops up and lands on the ground. */
    drop(type: ItemType, worldX: number, worldZ: number, y: number, value = 1, angle = Math.random() * Math.PI * 2, id?: string, life?: number): string | null {
        if (type === 'coin') {
            if (!Number.isFinite(value) || value <= 0) return null;
            if (this.drops.filter((d) => d.type === 'coin').length >= MAX_COINS) return null;
        }
        if (id && this.drops.some((d) => d.id === id)) return null; // already have it (a repeated message)
        const a = Number.isFinite(angle) ? angle : 0;
        id ??= `drop:${this.nextDrop++}`;
        this.drops.push({
            id, type, value: type === 'coin' ? Math.floor(value) : 1, x: worldX, y: y + 0.6, z: worldZ,
            vx: Math.sin(a) * 1.5, vy: 5, vz: Math.cos(a) * 1.5, ttl: life ?? (type === 'coin' ? COIN_LIFETIME : 120),
        });
        return id;
    }

    /** Load the model files named in GameplayConfig (if any); the placeholders stay on failure. */
    async loadModels(): Promise<void> {
        const jobs: [PickupType, string | null, number][] = [['fuel', this.cfg.fuelModel, this.cfg.height], ['repair', this.cfg.repairModel, this.cfg.repairHeight]];
        await Promise.all(jobs.map(async ([type, url, height]) => {
            if (!url) return;
            try {
                this.setModel(type, await loadModel(import.meta.env.BASE_URL + url, height));
            } catch (err) {
                console.warn(`Pickup model ${url} failed to load, using the placeholder:`, err);
            }
        }));
    }

    /** Swap a pickup type's model. */
    setModel(type: PickupType, parts: ModelPart[]): void {
        const k = this.kinds[type];
        for (const m of [...k.parts, ...k.outlines]) { this.group.remove(m); m.dispose(); }
        k.parts = parts.map((p) => {
            const m = new THREE.InstancedMesh(p.geometry, p.material, MAX_PER_KIND);
            m.castShadow = true;
            m.frustumCulled = false;
            m.count = 0;
            this.group.add(m);
            return m;
        });
        k.outlines = parts.map((p) => {
            const m = new THREE.InstancedMesh(withOutlineNormals(p.geometry), outlineMaterial(k.colour), MAX_PER_KIND);
            m.frustumCulled = false;
            m.count = 0;
            m.renderOrder = 1;
            this.group.add(m);
            return m;
        });
    }

    /**
     * Per frame. Keeps the set of nearby pickups current, animates them and, if `collect`,
     * picks up any the car is touching that `accept` agrees to. Returns what was picked up.
     */
    update(dt: number, carRender: THREE.Vector3, collect: boolean, accept: (type: PickupType, id: string) => boolean = () => true): Collected[] {
        this.time += dt;
        const carWX = this.origin.toWorldX(carRender.x), carWZ = this.origin.toWorldZ(carRender.z);
        const cx = Math.floor(carWX / this.cfg.cellSize), cz = Math.floor(carWZ / this.cfg.cellSize);
        if (cx !== this.centerCX || cz !== this.centerCZ) {
            this.centerCX = cx;
            this.centerCZ = cz;
            this.refresh();
        }

        const taken: Collected[] = [];
        this.updateDrops(dt, carWX, carWZ, collect, accept, taken);
        if (collect) {
            const r2 = this.cfg.pickupRadius ** 2;
            for (const type of TYPES) {
                const k = this.kinds[type];
                k.active = k.active.filter((p) => {
                    const dx = p.x - carWX, dz = p.z - carWZ;
                    if (dx * dx + dz * dz > r2 || Math.abs(p.y + 0.5 - carRender.y) > 4 || !accept(p.type, p.id)) return true;
                    this.collected.add(p.id);
                    taken.push({ id: p.id, type: p.type, value: 1 });
                    return false;
                });
            }
        }
        this.draw();
        return taken;
    }

    /** Nearest not-yet-collected pickup of a type within `maxDist` metres (world coords), for the compass. */
    nearest(type: PickupType, worldX: number, worldZ: number, maxDist: number): PickupSpot | null {
        const size = this.cfg.cellSize;
        const R = Math.ceil(maxDist / size);
        const cx = Math.floor(worldX / size), cz = Math.floor(worldZ / size);
        let best: PickupSpot | null = null;
        let bestD = maxDist * maxDist;
        for (let dz = -R; dz <= R; dz++) {
            for (let dx = -R; dx <= R; dx++) {
                for (const p of this.spots(cx + dx, cz + dz)) {
                    if (p.type !== type || this.collected.has(p.id)) continue;
                    const d = (p.x - worldX) ** 2 + (p.z - worldZ) ** 2;
                    if (d < bestD) { bestD = d; best = p; }
                }
            }
        }
        return best;
    }

    isTaken(id: string): boolean { return this.collected.has(id); }

    /** Somebody else (a rival) picked this one up. */
    /** Pickup `id` is gone (taken by someone else in multiplayer): a seeded one or a drop. */
    take(id: string): void {
        if (id.startsWith('drop:')) { this.drops = this.drops.filter((d) => d.id !== id); return; }
        this.collected.add(id);
        for (const type of TYPES) this.kinds[type].active = this.kinds[type].active.filter((p) => p.id !== id);
    }

    /** New run: every pickup is back, nothing dropped. */
    reset(): void {
        this.collected.clear();
        this.drops = [];
        this.centerCX = NaN;
    }

    /** Ids of the seeded pickups taken this run (for a saved game). */
    get collectedIds(): string[] {
        return [...this.collected];
    }

    /** Loading a saved game: these pickups are already gone. */
    restoreCollected(ids: string[]): void {
        this.collected = new Set(ids);
        this.centerCX = NaN; // rebuild the visible lists
    }

    get activeCount(): number {
        return TYPES.reduce((n, t) => n + this.kinds[t].active.length, 0);
    }

    // --- internals -------------------------------------------------------------

    private spots(cx: number, cz: number): PickupSpot[] {
        const key = cx + ',' + cz;
        let s = this.cache.get(key);
        if (!s) {
            if (this.cache.size > 4000) this.cache.clear(); // long drives: don't grow forever
            s = pickupsInCell(this.gen, cx, cz, this.spawnX, this.spawnZ, this.cfg, this.abundance);
            this.cache.set(key, s);
        }
        return s;
    }

    /** The car entered a new cell: recompute which pickups are close enough to show. */
    private refresh(): void {
        const R = this.cfg.activeRadiusCells;
        for (const type of TYPES) this.kinds[type].active = [];
        for (let dz = -R; dz <= R; dz++) {
            for (let dx = -R; dx <= R; dx++) {
                for (const p of this.spots(this.centerCX + dx, this.centerCZ + dz)) {
                    const k = this.kinds[p.type];
                    if (!this.collected.has(p.id) && k.active.length < MAX_PER_KIND) k.active.push(p);
                }
            }
        }
    }

    /** Dropped items: fall, land, wait to be driven over (or expire); collect what the truck touches. */
    private updateDrops(dt: number, carX: number, carZ: number, collect: boolean,
        accept: (type: PickupType, id: string) => boolean, taken: Collected[]): void {
        const r2 = this.cfg.pickupRadius ** 2;
        this.drops = this.drops.filter((d) => {
            d.ttl -= dt;
            if (d.ttl <= 0) return false;
            const dx = carX - d.x, dz = carZ - d.z;
            // Ballistic pop, then rest on the ground.
            const ground = this.gen.height(d.x, d.z);
            d.vy -= 18 * dt;
            d.x += d.vx * dt; d.y += d.vy * dt; d.z += d.vz * dt;
            if (d.y < ground + 0.05) { d.y = ground + 0.05; d.vx = d.vz = d.vy = 0; }
            if (collect && dx * dx + dz * dz < r2 && (d.type === 'coin' || accept(d.type, d.id))) {
                taken.push({ id: d.id, type: d.type, value: d.type === 'coin' ? d.value : 1 });
                return false;
            }
            return true;
        });
    }

    private draw(): void {
        let coins = 0;
        for (const d of this.drops) {
            if (d.type !== 'coin') continue;
            _pos.set(this.origin.toRenderX(d.x), d.y + 0.25, this.origin.toRenderZ(d.z));
            _quat.setFromAxisAngle(UP, this.time * 4 + coins);
            _mat.compose(_pos, _quat, ONE);
            this.coins.setMatrixAt(coins++, _mat);
        }
        this.coins.count = coins;
        this.coins.instanceMatrix.needsUpdate = true;

        // Every glow breathes together, slowly.
        glowPulse.value = 0.75 + 0.25 * Math.sin(this.time * 2.6);
        for (const type of TYPES) {
            const k = this.kinds[type];
            // Seeded pickups nearby plus any of this type dropped during the run.
            const dropped = this.drops.filter((d) => d.type === type).map((d) => ({ id: d.id, type, x: d.x, z: d.z, y: d.y - 0.45 }));
            const list = dropped.length ? [...k.active, ...dropped] : k.active;
            list.slice(0, MAX_PER_KIND).forEach((p, i) => {
                // Each pickup bobs and spins at its own phase so they don't move in lockstep.
                const phase = (p.x * 0.37 + p.z * 0.71) % 6.28;
                const x = this.origin.toRenderX(p.x), z = this.origin.toRenderZ(p.z);
                _pos.set(x, p.y + 0.45 + Math.sin(this.time * 2 + phase) * 0.12, z);
                _quat.setFromAxisAngle(UP, this.time * 1.1 + phase);
                _mat.compose(_pos, _quat, ONE);
                for (const m of k.parts) m.setMatrixAt(i, _mat);
                for (const m of k.outlines) m.setMatrixAt(i, _mat);
                _pos.y += 0.3; // round the middle of the thing (the shader turns it to the camera)
                _mat.compose(_pos, IDENTITY, HALO_SIZE);
                k.halo.setMatrixAt(i, _mat);
            });
            for (const m of [...k.parts, ...k.outlines, k.halo]) {
                m.count = Math.min(list.length, MAX_PER_KIND);
                m.instanceMatrix.needsUpdate = true;
            }
        }
    }
}

const UP = new THREE.Vector3(0, 1, 0);
const ONE = new THREE.Vector3(1, 1, 1);
const IDENTITY = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _mat = new THREE.Matrix4();

/** How bright the glows are this moment (they breathe slowly): shared by every outline and halo. */
const glowPulse = { value: 1 };
const HALO_SIZE = new THREE.Vector3(1.25, 1.25, 1.25);
/** Outline width (m). */
const OUTLINE = 0.03;

/**
 * Normals for the outline: the average at each corner of all the faces meeting there, so pushing the
 * outline out along them leaves no gaps at the corners of boxy models.
 */
function withOutlineNormals(source: THREE.BufferGeometry): THREE.BufferGeometry {
    const geo = source.clone();
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    const pos = geo.getAttribute('position'), nor = geo.getAttribute('normal');
    const sums = new Map<string, THREE.Vector3>(), key = (i: number) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
    for (let i = 0; i < pos.count; i++) {
        const k = key(i);
        const v = sums.get(k) ?? sums.set(k, new THREE.Vector3()).get(k)!;
        v.x += nor.getX(i); v.y += nor.getY(i); v.z += nor.getZ(i);
    }
    const out = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
        const v = sums.get(key(i))!, l = v.length() || 1;
        out.set([v.x / l, v.y / l, v.z / l], i * 3);
    }
    geo.setAttribute('outlineNormal', new THREE.BufferAttribute(out, 3));
    return geo;
}

/** The outline: the model's back faces pushed out a little, in flat colour, so a rim of it shows all round. */
function outlineMaterial(colour: THREE.Color): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms: { uColor: { value: colour }, uPulse: glowPulse, uWidth: { value: OUTLINE } },
        vertexShader: /* glsl */ `
            attribute vec3 outlineNormal;
            uniform float uWidth;
            void main() {
                vec4 p = vec4(position + outlineNormal * uWidth, 1.0);
                #ifdef USE_INSTANCING
                    p = instanceMatrix * p;
                #endif
                gl_Position = projectionMatrix * modelViewMatrix * p;
            }`,
        fragmentShader: /* glsl */ `
            uniform vec3 uColor;
            uniform float uPulse;
            void main() {
                // Brighter than white at the peak, so it glows (blooms) a little after dark.
                gl_FragColor = vec4(uColor * (0.9 + 1.1 * uPulse), 1.0);
                #include <colorspace_fragment>
            }`,
        side: THREE.BackSide,
        fog: false,
    });
}

/** The halo: a soft round glow that always faces the camera, so a pickup shines from further away. */
function haloMaterial(colour: THREE.Color): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
        uniforms: { uColor: { value: colour }, uPulse: glowPulse },
        vertexShader: /* glsl */ `
            varying vec2 vUv;
            void main() {
                vUv = uv;
                vec4 centre = vec4(0.0, 0.0, 0.0, 1.0);
                float size = 1.0;
                #ifdef USE_INSTANCING
                    centre = instanceMatrix * centre;
                    size = length(instanceMatrix[0].xyz);
                #endif
                vec4 view = modelViewMatrix * centre;
                // Never smaller than a few pixels' worth far off: you still see it shining across a field.
                size = max(size, -view.z * 0.045);
                view.xy += position.xy * size;
                gl_Position = projectionMatrix * view;
            }`,
        fragmentShader: /* glsl */ `
            uniform vec3 uColor;
            uniform float uPulse;
            varying vec2 vUv;
            void main() {
                float r = length(vUv - 0.5) * 2.0;
                float a = pow(max(0.0, 1.0 - r), 2.2) * (0.35 + 0.35 * uPulse);
                gl_FragColor = vec4(uColor * a, 1.0);
                #include <colorspace_fragment>
            }`,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
    });
}

/** Build one vertex-coloured geometry from coloured boxes/cylinders (one draw call for the whole model). */
function coloured(parts: [THREE.BufferGeometry, number][]): ModelPart {
    const c = new THREE.Color();
    const geos = parts.map(([g, hex]) => {
        const geo = g.index ? g.toNonIndexed() : g;
        c.setHex(hex, THREE.SRGBColorSpace);
        const n = geo.getAttribute('position').count;
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
        geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        return geo;
    });
    const geometry = mergeGeometries(geos)!;
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.25, emissive: 0x220500 });
    return { geometry, material };
}

/** Red jerry can, ~0.9 m tall (larger than life so it reads at driving speed). */
function placeholderFuelCan(): ModelPart[] {
    const red = 0xc4261b, dark = 0x2a2a2a, brass = 0xb8902e;
    return [coloured([
        [new THREE.BoxGeometry(0.62, 0.78, 0.26).translate(0, 0.39, 0), red],
        [new THREE.BoxGeometry(0.5, 0.6, 0.3).translate(0, 0.38, 0), red],            // the X-ridge bulge
        [new THREE.BoxGeometry(0.42, 0.06, 0.08).translate(-0.04, 0.86, 0), dark],     // handle bar
        [new THREE.BoxGeometry(0.06, 0.1, 0.08).translate(-0.22, 0.81, 0), dark],
        [new THREE.BoxGeometry(0.06, 0.1, 0.08).translate(0.14, 0.81, 0), dark],
        [new THREE.CylinderGeometry(0.055, 0.065, 0.16, 10).rotateZ(-0.5).translate(0.25, 0.84, 0), brass], // spout
    ])];
}

/**
 * A box of ammo: an olive army ammo can with a carry handle, a band in its kind's colour (the same as
 * its glow and the HUD) and its rounds standing on the lid, so it never passes for a gun. The kinds
 * differ by that colour first; the can's size and the rounds on top back it up: a long can of tall
 * rounds for the sniper, fat red shells, short pistol rounds, rifle rounds.
 */
function ammoBox(kind: AmmoType): ModelPart[] {
    const olive = 0x4d5a2c, rim = 0x3a4421, dark = 0x22251a, band = Ammo[kind].colour, brass = 0xc9a03c, tip = 0x9a6a32, red = 0xb3262a;
    // The can: length × height × depth.
    const [l, hgt, d] = kind === 'sniper' ? [0.95, 0.34, 0.3] : kind === 'pistol' ? [0.55, 0.36, 0.3] : kind === 'shells' ? [0.62, 0.42, 0.34] : [0.7, 0.44, 0.34];
    const top = hgt + 0.07;
    const rounds: [THREE.BufferGeometry, number][] = [];
    const spots = [-0.16, -0.06, 0.04, 0.14].map((x, i) => [x * l / 0.7, i % 2 ? 0.05 : -0.05]);
    for (const [x, z] of spots) {
        if (kind === 'shells') { // fat red shells with brass heads
            rounds.push([new THREE.CylinderGeometry(0.045, 0.045, 0.14, 10).translate(x, top + 0.07, z), red]);
            rounds.push([new THREE.CylinderGeometry(0.048, 0.048, 0.035, 10).translate(x, top + 0.0175, z), brass]);
        } else {
            const len = kind === 'sniper' ? 0.24 : kind === 'pistol' ? 0.08 : 0.16, r = kind === 'sniper' ? 0.032 : 0.03;
            rounds.push([new THREE.CylinderGeometry(r, r, len, 8).translate(x, top + len / 2, z), brass]);
            rounds.push([new THREE.ConeGeometry(r, len * 0.45, 8).translate(x, top + len + len * 0.225, z), tip]);
        }
    }
    const part = coloured([
        [new THREE.BoxGeometry(l, hgt, d).translate(0, hgt / 2, 0), olive],                  // the can
        [new THREE.BoxGeometry(l + 0.04, 0.07, d + 0.04).translate(0, hgt + 0.02, 0), rim],  // the lid
        [new THREE.BoxGeometry(l + 0.012, 0.1, d + 0.012).translate(0, hgt * 0.55, 0), band], // its colour
        [new THREE.BoxGeometry(0.1, 0.16, 0.06).translate(l / 2 - 0.02, hgt * 0.85, 0), dark], // the latch
        [new THREE.BoxGeometry(0.3, 0.04, 0.05).translate(0, hgt + 0.1, -d * 0.3), dark],      // handle grip
        [new THREE.BoxGeometry(0.04, 0.06, 0.05).translate(-0.13, hgt + 0.07, -d * 0.3), dark],
        [new THREE.BoxGeometry(0.04, 0.06, 0.05).translate(0.13, hgt + 0.07, -d * 0.3), dark],
        ...rounds,
    ]);
    const m = part.material as THREE.MeshStandardMaterial;
    m.metalness = 0.35;
    m.roughness = 0.6;
    m.emissive.setHex(0x0a0c04);
    return [part];
}

/** Green toolbox with a white cross. */
function placeholderRepairKit(): ModelPart[] {
    const green = 0x2f8a4a, white = 0xf2f2f2, dark = 0x2a2a2a;
    const part = coloured([
        [new THREE.BoxGeometry(0.72, 0.44, 0.42).translate(0, 0.22, 0), green],
        [new THREE.BoxGeometry(0.3, 0.08, 0.02).translate(0, 0.24, 0.215), white],
        [new THREE.BoxGeometry(0.08, 0.3, 0.02).translate(0, 0.24, 0.215), white],
        [new THREE.BoxGeometry(0.3, 0.08, 0.02).translate(0, 0.24, -0.215), white],
        [new THREE.BoxGeometry(0.08, 0.3, 0.02).translate(0, 0.24, -0.215), white],
        [new THREE.BoxGeometry(0.36, 0.06, 0.06).translate(0, 0.52, 0), dark],
        [new THREE.BoxGeometry(0.05, 0.1, 0.06).translate(-0.16, 0.47, 0), dark],
        [new THREE.BoxGeometry(0.05, 0.1, 0.06).translate(0.16, 0.47, 0), dark],
    ]);
    (part.material as THREE.MeshStandardMaterial).emissive.setHex(0x031a08);
    return [part];
}

/** Any glTF/GLB: each mesh becomes a part, baked into one frame, scaled to `height`, base at y = 0. */
async function loadModel(url: string, height: number): Promise<ModelPart[]> {
    const gltf = await new GLTFLoader().loadAsync(url);
    const root = gltf.scene;
    root.updateMatrixWorld(true);
    const parts: ModelPart[] = [];
    root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrixWorld);
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        parts.push({ geometry, material });
    });
    if (!parts.length) throw new Error('no meshes in model');
    const box = new THREE.Box3();
    for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!); }
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const s = height / Math.max(size.y, 1e-6);
    for (const p of parts) p.geometry.translate(-center.x, -box.min.y, -center.z).scale(s, s, s);
    return parts;
}

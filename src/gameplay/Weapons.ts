import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { propMaterial } from '@/gameplay/Props';

const TRACERS = 12;

interface Grenade {
    mesh: THREE.Mesh;
    from: THREE.Vector3;
    to: THREE.Vector3;
    /** Seconds since thrown; it flies for `flight` s, then lies there until `fuse` runs out. */
    t: number;
    flight: number;
    fuse: number;
}

/**
 * The truck's weapons:
 * - a rifle, fired from the front side window facing the target (no gun model on show:
 *   just the muzzle flash at the window and a tracer). Which zombie is hit is decided by
 *   the caller (Game asks ZombieManager), so this class only does ammo, timing and visuals.
 * - grenades: lobbed in an arc to a point, then go off after a short fuse. Game turns the
 *   explosion into kills (they never hurt the truck).
 * Positions are RENDER space.
 */
export class Weapons {
    hasGun = false;
    ammo = 0;
    grenades = 0;
    private cfg = GameplayConfig.weapons;
    private cooldown = 0;
    /** Where shots leave the truck: the front side window on the target's side (truck space). */
    private muzzle = new THREE.Object3D();
    private flash: THREE.Sprite;
    private flashTime = 0;
    private tracerGeo = new THREE.BufferGeometry();
    private tracerPos = new Float32Array(TRACERS * 6);
    private tracerLife = new Float32Array(TRACERS);
    private nextTracer = 0;
    private tracers: THREE.LineSegments;
    private flying: Grenade[] = [];
    private grenadeGeo: THREE.BufferGeometry;
    private scene: THREE.Scene;

    /** `truck`: the vehicle's root (shots leave from its windows). */
    constructor(scene: THREE.Scene, truck: THREE.Object3D, grenade: { geometry: THREE.BufferGeometry } | undefined) {
        this.scene = scene;
        this.setTruck(truck);
        this.flash = new THREE.Sprite(new THREE.SpriteMaterial({
            color: 0xffd080, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        }));
        this.flash.scale.setScalar(0.5);
        this.flash.visible = false;
        this.muzzle.add(this.flash);

        this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3).setUsage(THREE.DynamicDrawUsage));
        this.tracers = new THREE.LineSegments(this.tracerGeo, new THREE.LineBasicMaterial({
            color: 0xffe090, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        }));
        this.tracers.frustumCulled = false;
        scene.add(this.tracers);
        // Thrown grenades are shown larger than life so you can follow them.
        this.grenadeGeo = grenade ? grenade.geometry.clone().scale(2.5, 2.5, 2.5) : new THREE.SphereGeometry(0.15, 8, 6);
        this.reset();
    }

    /** Move the firing point onto a new vehicle and take its window position from the layout. */
    setTruck(truck: THREE.Object3D): void {
        const window = VehicleConfig.layout.window;
        this.muzzle.removeFromParent();
        this.muzzle.position.set(-window.side, window.height, window.forward);
        truck.add(this.muzzle);
    }

    /** Take the muzzle off the current vehicle (before its model is disposed). */
    detachTruck(): void {
        this.muzzle.removeFromParent();
    }

    /** Pick up a rifle (or more ammo if you already have one). Returns rounds added. */
    addGun(): number {
        const before = this.ammo;
        this.hasGun = true;
        this.ammo = Math.min(this.cfg.maxAmmo, this.ammo + this.cfg.ammoPerPickup);
        return this.ammo - before;
    }

    addGrenades(n = 1): number {
        const before = this.grenades;
        this.grenades = Math.min(this.cfg.maxGrenades, this.grenades + n);
        return this.grenades - before;
    }

    get canTakeGun(): boolean { return this.ammo < this.cfg.maxAmmo; }
    get canTakeGrenade(): boolean { return this.grenades < this.cfg.maxGrenades; }

    /** Where shots come from (RENDER space). */
    muzzlePosition(out: THREE.Vector3): THREE.Vector3 {
        return this.muzzle.getWorldPosition(out);
    }

    /**
     * Per frame. If `trigger` is held and a round is ready, fires at `aim` (RENDER space; null =
     * straight ahead) from the window on that side. Returns true on the frames it fires.
     */
    update(dt: number, aim: THREE.Vector3 | null, trigger: boolean): boolean {
        this.cooldown -= dt;
        this.flashTime -= dt;
        this.flash.visible = this.flashTime > 0;
        for (let i = 0; i < TRACERS; i++) this.tracerLife[i] = Math.max(0, this.tracerLife[i] - dt);
        this.drawTracers();
        if (!this.hasGun) return false;

        // Fire from the side the target is on (+x is the truck's left).
        if (aim) {
            const local = this.muzzle.parent!.worldToLocal(_v.copy(aim));
            this.muzzle.position.x = (local.x >= 0 ? 1 : -1) * VehicleConfig.layout.window.side;
        }

        if (!trigger || this.cooldown > 0 || this.ammo <= 0) return false;
        this.cooldown = 1 / this.cfg.fireRate;
        this.ammo--;
        this.flashTime = 0.05;
        this.flash.material.rotation = Math.random() * Math.PI;
        this.flash.scale.setScalar(0.35 + Math.random() * 0.3);
        // Tracer from the window to the target (or off into the distance ahead).
        const from = this.muzzlePosition(_a);
        const to = aim ? _b.copy(aim) : this.muzzle.parent!.localToWorld(_b.set(0, 1, 60));
        this.tracerPos.set([from.x, from.y, from.z, to.x, to.y, to.z], this.nextTracer * 6);
        this.tracerLife[this.nextTracer] = 0.06;
        this.nextTracer = (this.nextTracer + 1) % TRACERS;
        return true;
    }

    /** Throw a grenade from the gun mount to `target` (RENDER space). Returns false if none left. */
    throw(target: THREE.Vector3): boolean {
        if (this.grenades <= 0) return false;
        this.grenades--;
        const mesh = new THREE.Mesh(this.grenadeGeo, propMaterial);
        mesh.castShadow = true;
        this.scene.add(mesh);
        const from = this.muzzle.getWorldPosition(new THREE.Vector3());
        const flight = THREE.MathUtils.clamp(from.distanceTo(target) / 14, 0.45, 1.2);
        this.flying.push({ mesh, from, to: target.clone(), t: 0, flight, fuse: flight + this.cfg.grenadeFuse });
        return true;
    }

    /** Grenades in flight: move them; returns where any went off this frame (RENDER space). */
    updateGrenades(dt: number, ground: (x: number, z: number) => number): THREE.Vector3[] {
        const booms: THREE.Vector3[] = [];
        this.flying = this.flying.filter((g) => {
            g.t += dt;
            const f = Math.min(1, g.t / g.flight);
            // A lob: straight line plus a parabola on top, landing on the ground at the target.
            g.to.y = ground(g.to.x, g.to.z) + 0.1;
            g.mesh.position.lerpVectors(g.from, g.to, f);
            g.mesh.position.y += Math.sin(f * Math.PI) * Math.max(2, g.from.distanceTo(g.to) * 0.35);
            g.mesh.rotation.x += dt * 10 * (1 - f);
            if (g.t < g.fuse) return true;
            booms.push(g.mesh.position.clone());
            this.scene.remove(g.mesh);
            return false;
        });
        return booms;
    }

    shift(dx: number, dz: number): void {
        for (const g of this.flying) { g.from.x -= dx; g.from.z -= dz; g.to.x -= dx; g.to.z -= dz; g.mesh.position.x -= dx; g.mesh.position.z -= dz; }
        for (let i = 0; i < TRACERS; i++) { this.tracerPos[i * 6] -= dx; this.tracerPos[i * 6 + 2] -= dz; this.tracerPos[i * 6 + 3] -= dx; this.tracerPos[i * 6 + 5] -= dz; }
    }

    /** New run: the rifle with `startAmmo` rounds (no gun if that's 0), no grenades. */
    reset(): void {
        this.hasGun = this.cfg.startAmmo > 0;
        this.ammo = this.cfg.startAmmo;
        this.grenades = 0;
        for (const g of this.flying) this.scene.remove(g.mesh);
        this.flying = [];
        this.tracerLife.fill(0);
    }

    /** Loading a saved game: the gun, rounds and grenades it had. */
    restore(w: { hasGun: boolean; ammo: number; grenades: number }): void {
        this.hasGun = w.hasGun;
        this.ammo = w.ammo;
        this.grenades = w.grenades;
    }

    private drawTracers(): void {
        // Spent tracers collapse to a point (invisible) instead of resizing the buffer.
        for (let i = 0; i < TRACERS; i++) {
            if (this.tracerLife[i] > 0) continue;
            this.tracerPos[i * 6 + 3] = this.tracerPos[i * 6];
            this.tracerPos[i * 6 + 4] = this.tracerPos[i * 6 + 1];
            this.tracerPos[i * 6 + 5] = this.tracerPos[i * 6 + 2];
        }
        (this.tracerGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }
}

const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

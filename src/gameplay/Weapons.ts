import * as THREE from 'three';
import { Ammo, startingAmmo, type AmmoType } from '@/config/Ammo';
import { GameplayConfig } from '@/config/GameplayConfig';
import { VehicleConfig } from '@/config/VehicleConfig';
import { weaponDef, type WeaponDef, type WeaponId } from '@/config/WeaponDefs';
import { propMaterial } from '@/gameplay/Props';

const TRACERS = 12;
interface Projectile {
    kind: 'grenade' | 'rocket';
    mesh: THREE.Mesh;
    from: THREE.Vector3;
    to: THREE.Vector3;
    /** Seconds since fired; it flies for `flight` s, then waits until `fuse` for a grenade. */
    t: number;
    flight: number;
    fuse: number;
    /** Blast radius when it goes off (m). */
    radius: number;
}

/** Where a projectile went off this frame. */
export interface WeaponBoom { x: number; y: number; z: number; radius: number; kind: 'grenade' | 'rocket' }

/**
 * The standard rifle and the garage selected weapon share the same side-window firing point.
 * The selected weapon spends its own reserve first, then the rifle becomes active. Which zombie
 * is hit is decided by the caller (Game asks ZombieManager); this class handles ammo, timing,
 * projectile visuals and muzzle placement. Positions are RENDER space.
 */
export class Weapons {
    hasGun = false;
    grenades = 0;
    private def: WeaponDef = weaponDef('rifle');
    private activeDef: WeaponDef = weaponDef('rifle');
    /** Rounds carried of each kind (the car's rifle fires rifle rounds); the garage weapon's are its own. */
    private stock = startingAmmo();
    private equippedAmmo = 0;
    private cooldown = 0;
    /** All weapons fire from a side window; shop weapons are ammo upgrades, not roof mounts. */
    private muzzle = new THREE.Object3D();
    private flash: THREE.Sprite;
    private flashTime = 0;
    private tracerGeo = new THREE.BufferGeometry();
    private tracerPos = new Float32Array(TRACERS * 6);
    private tracerLife = new Float32Array(TRACERS);
    private nextTracer = 0;
    private tracers: THREE.LineSegments;
    private flying: Projectile[] = [];
    private grenadeGeo: THREE.BufferGeometry;
    private rocketGeo: THREE.BufferGeometry;
    private scene: THREE.Scene;
    private truck: THREE.Object3D | null = null;

    /** `truck`: the vehicle's root (shots leave from its side window). */
    constructor(scene: THREE.Scene, truck: THREE.Object3D, grenade: { geometry: THREE.BufferGeometry } | undefined,
        def: WeaponDef = weaponDef('rifle')) {
        this.scene = scene;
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
        // Nose cone pointing +Z (the direction of flight).
        this.rocketGeo = new THREE.ConeGeometry(0.09, 0.4, 8, 1, true).rotateX(Math.PI / 2);
        this.def = def;
        this.setTruck(truck);
        this.placeMuzzle();
        this.reset();
    }

    /** Which weapon is equipped (for saves and the HUD). */
    get weaponId(): WeaponId { return this.def.id; }
    get activeWeaponId(): WeaponId { return this.activeDef.id; }
    get weapon(): WeaponDef { return this.activeDef; }
    get ammo(): number { return this.activeDef.model ? this.equippedAmmo : this.stock.rifle; }
    get rifleAmmoCount(): number { return this.stock.rifle; }
    /** Rounds carried of a kind (null: a gun that needs none). */
    ammoOf(type: AmmoType | null): number { return type ? this.stock[type] : 0; }
    /** All four kinds (for saves and the bag). */
    get ammoStock(): Record<AmmoType, number> { return { ...this.stock }; }
    get equippedAmmoCount(): number { return this.equippedAmmo; }
    get equippedWeapon(): WeaponDef { return this.def; }
    get hasEquippedWeapon(): boolean { return this.def.model !== null; }

    /** Apply the empty reserve fallback before aim range and HUD state are read. */
    prepare(): void {
        const rifle = weaponDef('rifle');
        let nextDef = this.activeDef;
        if (this.activeDef.model && this.equippedAmmo <= 0) nextDef = rifle;
        else if (!this.activeDef.model && this.stock.rifle <= 0 && this.def.model && this.equippedAmmo > 0) nextDef = this.def;
        if (nextDef !== this.activeDef) {
            this.activeDef = nextDef;
            this.cooldown = 0;
            this.placeMuzzle();
        }
    }

    /** Rounds fired by hand, on foot. */
    spend(type: AmmoType, rounds = 1): void { this.stock[type] = Math.max(0, this.stock[type] - rounds); }

    /** Switch between the garage weapon and standard rifle when both have ammunition. */
    switchWeapon(): boolean {
        if (!this.def.model) return false;
        const next = this.activeDef.model ? weaponDef('rifle') : this.def;
        const rounds = next.model ? this.equippedAmmo : this.stock.rifle;
        if (rounds <= 0) return false;
        this.activeDef = next;
        this.cooldown = 0;
        this.placeMuzzle();
        return true;
    }

    /** Move the weapon muzzle to a newly selected vehicle. */
    setTruck(truck: THREE.Object3D): void {
        this.muzzle.removeFromParent();
        this.truck = truck;
        this.placeMuzzle();
    }

    /** Take the gun off the current vehicle (before its model is disposed). */
    detachTruck(): void {
        this.muzzle.removeFromParent();
        this.truck = null;
    }

    /** Equip another garage weapon while parked; its ammo resets at the next run start. */
    setWeapon(def: WeaponDef): void {
        this.def = def;
        this.activeDef = def.model && this.equippedAmmo > 0 ? def : weaponDef('rifle');
        this.placeMuzzle();
    }

    /** Put every weapon's muzzle at the driver's side window. */
    private placeMuzzle(): void {
        if (!this.truck) return;
        this.muzzle.removeFromParent();
        const window = VehicleConfig.layout.window;
        this.truck.add(this.muzzle);
        this.muzzle.position.set(-window.side, window.height, window.forward);
    }

    /** A box of ammo of one kind (never refills the garage weapon). Returns the rounds added. */
    addAmmo(type: AmmoType = 'rifle', boxes = 1): number {
        if (type === 'rifle') this.hasGun = true;
        const before = this.stock[type];
        this.stock[type] = Math.min(Ammo[type].max, before + Ammo[type].perPickup * boxes);
        return this.stock[type] - before;
    }
    /** Compatibility name used by the pickup/event layer: a box of rifle rounds. */
    addGun(): number { return this.addAmmo('rifle'); }

    addGrenades(n = 1): number {
        const before = this.grenades;
        this.grenades = Math.min(GameplayConfig.weapons.maxGrenades, this.grenades + n);
        return this.grenades - before;
    }

    /** Room for more of this kind? */
    canTake(type: AmmoType): boolean { return this.stock[type] < Ammo[type].max; }
    get canTakeAmmo(): boolean { return this.canTake('rifle'); }
    get canTakeGun(): boolean { return this.canTakeAmmo; }
    get canTakeGrenade(): boolean { return this.grenades < GameplayConfig.weapons.maxGrenades; }

    /** Where shots come from (RENDER space). */
    muzzlePosition(out: THREE.Vector3): THREE.Vector3 {
        return this.muzzle.getWorldPosition(out);
    }

    /**
     * Per frame. If `trigger` is held and a round is ready, fires at `aim` (RENDER space; null =
     * straight ahead). Returns true on the frames it fires; the caller applies bullet damage
     * (projectiles explode on their own, see `updateProjectiles`).
     */
    update(dt: number, aim: THREE.Vector3 | null, trigger: boolean): boolean {
        this.prepare();
        this.cooldown -= dt;
        this.flashTime -= dt;
        this.flash.visible = this.flashTime > 0;
        for (let i = 0; i < TRACERS; i++) this.tracerLife[i] = Math.max(0, this.tracerLife[i] - dt);
        this.drawTracers();
        if (!this.hasGun) return false;

        if (aim) {
            // The rifle fires from the side the target is on (+x is the truck's left).
            const local = this.muzzle.parent!.worldToLocal(_v.copy(aim));
            this.muzzle.position.x = (local.x >= 0 ? 1 : -1) * VehicleConfig.layout.window.side;
        }

        if (!trigger || this.cooldown > 0 || this.ammo <= 0) return false;
        this.cooldown = 1 / this.activeDef.fireRate;
        if (this.activeDef.model) this.equippedAmmo--;
        else this.stock.rifle--;
        this.flashTime = 0.05;
        this.flash.material.rotation = Math.random() * Math.PI;
        this.flash.scale.setScalar((this.activeDef.shot === 'bullet' ? 0.35 : 0.6) + Math.random() * 0.3);
        if (this.activeDef.shot === 'bullet') {
            // Tracer from the muzzle to the target (or off into the distance ahead).
            const from = this.muzzlePosition(_a);
            const to = aim ? _b.copy(aim) : this.muzzle.parent!.localToWorld(_b.set(0, 1, this.activeDef.range));
            this.addTracer(from, to);
        } else {
            this.launch(this.activeDef, aim);
        }
        return true;
    }

    /** Per frame on foot, when the car's gun is left alone: let the last streaks fade. */
    idle(dt: number): void {
        this.flash.visible = false;
        for (let i = 0; i < TRACERS; i++) this.tracerLife[i] = Math.max(0, this.tracerLife[i] - dt);
        this.drawTracers();
    }

    /** Draw a bullet's streak (RENDER space). Rivals use it too. */
    addTracer(from: THREE.Vector3, to: THREE.Vector3): void {
        this.tracerPos.set([from.x, from.y, from.z, to.x, to.y, to.z], this.nextTracer * 6);
        this.tracerLife[this.nextTracer] = 0.06;
        this.nextTracer = (this.nextTracer + 1) % TRACERS;
    }

    /** Fire a grenade round or rocket from the window at `aim` (RENDER space). */
    private launch(def: WeaponDef, aim: THREE.Vector3 | null): void {
        const from = this.muzzlePosition(new THREE.Vector3());
        const to = (aim ?? this.muzzle.parent!.localToWorld(new THREE.Vector3(0, 1, def.range))).clone();
        const kind = def.shot === 'rocket' ? 'rocket' : 'grenade';
        const mesh = new THREE.Mesh(kind === 'rocket' ? this.rocketGeo : this.grenadeGeo,
            kind === 'rocket' ? rocketMaterial : propMaterial);
        mesh.castShadow = true;
        this.scene.add(mesh);
        const dist = from.distanceTo(to);
        const flight = kind === 'rocket' ? Math.max(0.1, dist / 70) : THREE.MathUtils.clamp(dist / 14, 0.45, 1.2);
        this.flying.push({
            kind, mesh, from, to, t: 0, flight,
            fuse: kind === 'rocket' ? flight : flight,
            radius: def.blastRadius ?? GameplayConfig.explosions.radius,
        });
    }

    /** Throw a hand grenade from the window (or `hand`, on foot) to `target` (RENDER space). Returns false if none left. */
    throwGrenade(target: THREE.Vector3, hand?: THREE.Vector3): boolean {
        if (this.grenades <= 0) return false;
        this.grenades--;
        const mesh = new THREE.Mesh(this.grenadeGeo, propMaterial);
        mesh.castShadow = true;
        this.scene.add(mesh);
        const from = hand?.clone() ?? this.muzzle.getWorldPosition(new THREE.Vector3());
        const flight = THREE.MathUtils.clamp(from.distanceTo(target) / 14, 0.45, 1.2);
        this.flying.push({
            kind: 'grenade', mesh, from, to: target.clone(), t: 0, flight,
            fuse: flight + GameplayConfig.weapons.grenadeFuse,
            radius: GameplayConfig.explosions.radius,
        });
        return true;
    }
    throw(target: THREE.Vector3, hand?: THREE.Vector3): boolean { return this.throwGrenade(target, hand); }

    /** Projectiles in flight: move them; returns where any went off this frame (RENDER space). */
    updateProjectiles(dt: number, ground: (x: number, z: number) => number): WeaponBoom[] {
        const booms: WeaponBoom[] = [];
        this.flying = this.flying.filter((g) => {
            g.t += dt;
            const f = Math.min(1, g.t / g.flight);
            if (g.kind === 'rocket') {
                g.mesh.position.lerpVectors(g.from, g.to, f);
                g.mesh.lookAt(g.to);
                if (g.t < g.fuse) return true;
            } else {
                // A lob: straight line plus a parabola on top, landing on the ground at the target.
                g.to.y = ground(g.to.x, g.to.z) + 0.1;
                g.mesh.position.lerpVectors(g.from, g.to, f);
                g.mesh.position.y += Math.sin(f * Math.PI) * Math.max(2, g.from.distanceTo(g.to) * 0.35);
                g.mesh.rotation.x += dt * 10 * (1 - f);
                if (g.t < g.fuse) return true;
            }
            booms.push({ x: g.mesh.position.x, y: g.mesh.position.y, z: g.mesh.position.z, radius: g.radius, kind: g.kind });
            this.scene.remove(g.mesh);
            return false;
        });
        return booms;
    }
    updateGrenades(dt: number, ground: (x: number, z: number) => number): WeaponBoom[] { return this.updateProjectiles(dt, ground); }

    shift(dx: number, dz: number): void {
        for (const g of this.flying) { g.from.x -= dx; g.from.z -= dz; g.to.x -= dx; g.to.z -= dz; g.mesh.position.x -= dx; g.mesh.position.z -= dz; }
        for (let i = 0; i < TRACERS; i++) { this.tracerPos[i * 6] -= dx; this.tracerPos[i * 6 + 2] -= dz; this.tracerPos[i * 6 + 3] -= dx; this.tracerPos[i * 6 + 5] -= dz; }
    }

    /** New run: selected weapon ammo plus a standard rifle as a fallback. */
    reset(): void {
        this.hasGun = true;
        const rifle = weaponDef('rifle');
        this.stock = startingAmmo();
        this.equippedAmmo = this.def.model ? this.def.ammo.start : 0;
        this.activeDef = this.def.model ? this.def : rifle;
        this.grenades = 0;
        this.cooldown = 0;
        this.placeMuzzle();
        for (const g of this.flying) this.scene.remove(g.mesh);
        this.flying = [];
        this.tracerLife.fill(0);
    }

    /** Loading a saved game: the gun, rounds and grenades it had. */
    restore(w: { hasGun: boolean; ammo: number; grenades: number; rifleAmmo?: number; equippedAmmo?: number; activeWeaponId?: WeaponId; stock?: Partial<Record<AmmoType, number>> }): void {
        this.hasGun = w.hasGun;
        const rifle = weaponDef('rifle');
        // (Saves from before the four kinds have only the rifle rounds: the rest start empty.)
        this.stock = { ...startingAmmo(), pistol: 0, shells: 0, sniper: 0, ...w.stock };
        this.stock.rifle = w.stock?.rifle ?? w.rifleAmmo ?? (this.def.model ? rifle.ammo.start : w.ammo);
        this.equippedAmmo = w.equippedAmmo ?? (this.def.model ? w.ammo : 0);
        this.activeDef = w.activeWeaponId === this.def.id && this.def.model && this.equippedAmmo > 0
            ? this.def
            : this.stock.rifle > 0 ? rifle : this.def.model && this.equippedAmmo > 0 ? this.def : rifle;
        this.grenades = w.grenades;
        this.placeMuzzle();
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

const rocketMaterial = new THREE.MeshStandardMaterial({ color: 0xd8d2c4, metalness: 0.4, roughness: 0.5, emissive: 0x552200, emissiveIntensity: 0.5 });
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();

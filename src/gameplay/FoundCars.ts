import * as THREE from 'three';
import { FoundCarConfig } from '@/config/FoundCarConfig';
import { isVehicleId, type VehicleId } from '@/config/VehicleIds';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import type { RivalCars } from '@/gameplay/rivals/RivalCars';
import type { Vehicle } from '@/vehicle/Vehicle';
import { townCars, type CarSpot } from '@/world/CarPlacement';
import type { Obstacle } from '@/world/Houses';
import type { TerrainGenerator } from '@/world/TerrainGenerator';

/** A car the player drove and left: where it stands, and what's left of it. `y` finds the right floor in a tunnel. */
export interface LeftCar extends CarSpot { y: number }

/** For a saved game: which of the world's cars have been driven off, and the ones the player left. */
export interface FoundCarsSave { taken: string[]; left: LeftCar[] }

/** One that's standing there right now. */
export interface ParkedCar { spot: CarSpot; car: Vehicle; config: VehicleConfigType }

/** A dead car can't be driven again. */
export const isDead = (c: Pick<CarSpot, 'health'>) => c.health <= 0;

/**
 * The cars standing about near the player: the seeded ones (world/CarPlacement.ts) and those the
 * player got out of for good. Each is the same model you'd drive, held still and solid. They are
 * put there as you come near and taken away again behind you; positions are kept in WORLD space.
 */
export class FoundCars {
    readonly shown = new Map<string, ParkedCar>();
    /** Single-player only: off in a match. */
    private _enabled = true;
    private taken = new Set<string>();
    private left: LeftCar[] = [];
    private nextLeft = 1;
    private town: CarSpot[] | null = null;
    private gen: TerrainGenerator;
    private origin: FloatingOrigin;
    private cars: Pick<RivalCars, 'create' | 'remove' | 'ensure' | 'config' | 'rideHeight'>;

    constructor(gen: TerrainGenerator, origin: FloatingOrigin, cars: FoundCars['cars']) {
        this.gen = gen;
        this.origin = origin;
        this.cars = cars;
    }

    set enabled(on: boolean) {
        this._enabled = on;
        if (!on) this.hideAll();
    }

    /** New run: every car is back where it was, and the ones you left are gone. */
    reset(saved?: FoundCarsSave): void {
        this.hideAll();
        this.taken = new Set(saved?.taken);
        this.left = structuredClone(saved?.left ?? []);
        this.nextLeft = 1 + this.left.reduce((n, c) => Math.max(n, Number(c.id.split(':')[2]) || 0), 0);
    }

    save(): FoundCarsSave { return { taken: [...this.taken], left: structuredClone(this.left) }; }

    /** Per frame with the player's WORLD position. Puts out at most one car per frame (building one takes a moment). */
    update(wx: number, wz: number): void {
        if (!this._enabled) return;
        const { show, hide, max } = FoundCarConfig;
        for (const [id, p] of this.shown) if (Math.hypot(p.spot.x - wx, p.spot.z - wz) > hide) this.take(id);
        if (this.shown.size >= max) return;
        let next: CarSpot | null = null, nextD = show;
        this.each((c) => {
            const d = Math.hypot(c.x - wx, c.z - wz);
            if (d < nextD && !this.shown.has(c.id)) { next = c; nextD = d; }
        });
        if (next) this.put(next);
    }

    /** The nearest car that still runs, for the compass (WORLD). Looks a little further every call until it has seen all in range. */
    nearest(wx: number, wz: number): CarSpot | null {
        if (!this._enabled) return null;
        let best: CarSpot | null = null, bestD = FoundCarConfig.searchRange;
        this.each((c) => {
            const d = Math.hypot(c.x - wx, c.z - wz);
            if (d < bestD && !isDead(c)) { best = c; bestD = d; }
        });
        return best;
    }

    /** The player drives this one off: it's no longer standing there. */
    drive(id: string): void {
        this.take(id);
        const i = this.left.findIndex((c) => c.id === id);
        if (i >= 0) this.left.splice(i, 1);
        else this.taken.add(id);
    }

    /** The player leaves a car here for good. */
    leave(car: Omit<LeftCar, 'id'>): void {
        const c = { ...car, id: `car:left:${this.nextLeft++}` };
        this.left.push(c);
        if (this._enabled) this.put(c);
    }

    /** How a car stands at a spot: on its wheels, tilted with the ground (RENDER space). */
    pose(at: { x: number; z: number; yaw: number; y?: number }, vehicle: VehicleId, car: Vehicle): { position: THREE.Vector3; rotation: THREE.Quaternion } {
        const n = this.gen.normal(at.x, at.z, { x: 0, y: 1, z: 0 }, 1.5);
        const floor = this.gen.groundAt(at.x, at.y === undefined ? Infinity : at.y + 1, at.z);
        const inTunnel = floor < this.gen.height(at.x, at.z) - 0.5; // the slope is the mountain's, not the floor's
        const up = inTunnel ? UP.clone() : new THREE.Vector3(n.x, n.y, n.z);
        const rotation = new THREE.Quaternion().setFromUnitVectors(UP, up).multiply(new THREE.Quaternion().setFromAxisAngle(UP, at.yaw));
        const position = new THREE.Vector3(this.origin.toRenderX(at.x), floor, this.origin.toRenderZ(at.z)).addScaledVector(up, this.cars.rideHeight(vehicle, car));
        return { position, rotation };
    }

    /** Footprints for zombies and rivals to keep out of (RENDER space). */
    obstacles(out: Obstacle[]): void {
        for (const p of this.shown.values()) out.push(carBox(p.car, p.config));
    }

    shift(dx: number, dz: number): void {
        for (const p of this.shown.values()) p.car.shift(dx, dz);
    }

    // --- internals -------------------------------------------------------------------------

    private put(spot: CarSpot): void {
        const car = this.cars.create(spot.vehicle), config = this.cars.config(spot.vehicle);
        if (!car || !config) { void this.cars.ensure(spot.vehicle); return; } // its model is on the way: next time
        car.body.setEnabled(true);
        car.setParked(true);
        const { position, rotation } = this.pose(spot, spot.vehicle, car);
        car.moveTo(position, rotation, 0, 0, 0, true);
        this.shown.set(spot.id, { spot, car, config });
    }

    /** Take it out of the scene (it's still part of the world). */
    private take(id: string): void {
        const p = this.shown.get(id);
        if (!p) return;
        this.cars.remove(p.car);
        this.shown.delete(id);
    }

    private hideAll(): void {
        for (const id of [...this.shown.keys()]) this.take(id);
    }

    /** Replacement cars live in the town/suburbs; rural roads and isolated farmhouses stay empty. */
    private each(fn: (c: CarSpot) => void): void {
        const visit = (c: CarSpot | null) => { if (c && !this.taken.has(c.id)) fn(c); };
        for (const c of this.left) fn(c);
        for (const c of this.town ??= townCars(this.gen)) visit(c);
    }
}

const UP = new THREE.Vector3(0, 1, 0);

/** A car's footprint (RENDER space). */
export function carBox(car: Vehicle, config: Pick<VehicleConfigType, 'layout'>): Obstacle {
    const b = config.layout.hitBox, p = car.root.position, yaw = car.yaw;
    const cos = Math.cos(yaw), sin = Math.sin(yaw), mid = (b.front + b.back) / 2;
    return { x: p.x + sin * mid, z: p.z + cos * mid, cos, sin, hx: b.halfWidth, hz: (b.front - b.back) / 2 };
}

/** Distance (m) from a point to a footprint's edge (0 inside). */
export function boxDistance(c: Obstacle, x: number, z: number): number {
    const dx = x - c.x, dz = z - c.z;
    return Math.hypot(Math.max(0, Math.abs(dx * c.cos - dz * c.sin) - c.hx), Math.max(0, Math.abs(dx * c.sin + dz * c.cos) - c.hz));
}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown, fallback: number) => num(v) ? Math.min(1, Math.max(0, v)) : fallback;

/** Check stored JSON (a saved game); anything unusable is left out. */
export function sanitizeFoundCars(raw: unknown): FoundCarsSave {
    const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
    const taken = Array.isArray(r.taken) ? r.taken.filter((id): id is string => typeof id === 'string' && id.startsWith('car:')) : [];
    const left: LeftCar[] = [];
    for (const c of Array.isArray(r.left) ? r.left as Record<string, unknown>[] : []) {
        if (!c || typeof c !== 'object' || !isVehicleId(c.vehicle) || !num(c.x) || !num(c.y) || !num(c.z) || !num(c.yaw)) continue;
        left.push({ id: `car:left:${left.length + 1}`, vehicle: c.vehicle, x: c.x, y: c.y, z: c.z, yaw: c.yaw, health: share(c.health, 0), fuel: share(c.fuel, 0) });
    }
    return { taken, left };
}

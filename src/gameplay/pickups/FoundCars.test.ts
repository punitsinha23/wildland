import { beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { FoundCarConfig } from '@/config/FoundCarConfig';
import { vehicleConfig, vehicleDef } from '@/config/Vehicles';
import type { VehicleId } from '@/config/VehicleIds';
import { FloatingOrigin } from '@/core/FloatingOrigin';
import { boxDistance, carBox, FoundCars, sanitizeFoundCars } from '@/gameplay/pickups/FoundCars';
import { RivalCars } from '@/gameplay/rivals/RivalCars';
import { sanitizeSavedRun } from '@/gameplay/run/SaveGame';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { Vehicle } from '@/vehicle/Vehicle';
import { colonyCars, houseCarInCell, ownCarSpot, ownedCarFor, roadCarInCell, townCars, type CarSpot } from '@/world/CarPlacement';
import { toColony } from '@/world/ColonyPlacement';
import { colonyPlan, townPlan } from '@/world/SettlementPlan';
import { streetDistance } from '@/world/TownLayout';
import { TerrainGenerator } from '@/world/TerrainGenerator';

const SEEDS = ['wildlands', 'a', 'zombie'];

function roadCars(gen: TerrainGenerator, r = 6): CarSpot[] {
    const size = FoundCarConfig.cellSize, cx = Math.floor(gen.town.x / size), cz = Math.floor(gen.town.z / size), out: CarSpot[] = [];
    for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) { const c = roadCarInCell(gen, cx + dx, cz + dz); if (c) out.push(c); }
    return out;
}

describe('where cars are left', () => {
    it('is the same for the same seed', () => {
        const a = new TerrainGenerator('a'), b = new TerrainGenerator('a');
        expect(townCars(a)).toEqual(townCars(b));
        expect(roadCars(a, 2)).toEqual(roadCars(b, 2));
    });

    it('your own car waits in town: near the start, on tarmac, clear of the other cars and players', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed), start = gen.startPoint(), taken = townCars(gen);
            const spots = [0, 1, 2, 3].map((seat) => ownCarSpot(gen, seat));
            spots.forEach((p, i) => {
                const d = Math.hypot(p.x - start.x, p.z - start.z);
                expect(d, seed).toBeGreaterThan(15);
                expect(d, seed).toBeLessThan(110);
                const t = gen.toTown(p.x, p.z);
                expect(gen.townStreets.some((s) => streetDistance(s, t.u, t.v).d < s.halfWidth), seed).toBe(true);
                for (const c of [...taken, ...spots.slice(0, i)]) expect(Math.hypot(c.x - p.x, c.z - p.z), seed).toBeGreaterThan(6);
            });
        }
    });

    it('by the road: on dry, gentle ground at its edge, pointing along it', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed), cars = roadCars(gen);
            expect(cars.length, seed).toBeGreaterThan(15);
            let along = 0;
            for (const c of cars) {
                expect(gen.isUnderwater(c.x, c.z), c.id).toBe(false);
                expect(gen.slope(c.x, c.z), c.id).toBeLessThanOrEqual(FoundCarConfig.maxSlope);
                expect(c.health).toBeGreaterThan(0);
                expect(c.fuel).toBeGreaterThan(0);
                // Its nose and tail are about as much on the road as its middle.
                const at = (d: number) => gen.sample(c.x + Math.sin(c.yaw) * d, c.z + Math.cos(c.yaw) * d).trail;
                const side = (d: number) => gen.sample(c.x + Math.cos(c.yaw) * d, c.z - Math.sin(c.yaw) * d).trail;
                if (Math.abs(at(1.5) - at(-1.5)) < Math.abs(side(1.5) - side(-1.5))) along++;
            }
            expect(along / cars.length, seed).toBeGreaterThan(0.9);
        }
    });

    it('in town: a few at the kerbs, clear of the buildings, of each other and of the start', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed), cars = townCars(gen);
            expect(cars.length, seed).toBeGreaterThanOrEqual(3); // a small town now: most cars are out in the colonies
            expect(cars.length, seed).toBeLessThan(25);
            const plots = townPlan(gen.seedHash);
            expect(plots.length).toBeGreaterThan(10);
            cars.forEach((c, i) => {
                const { u, v } = gen.toTown(c.x, c.z);
                expect(Math.hypot(u, v), c.id).toBeGreaterThan(FoundCarConfig.startClear - 1);
                for (const p of plots) expect(Math.abs(u - p.u) > p.du / 2 + 1 || Math.abs(v - p.v) > p.dv / 2 + 1, `${c.id} in ${p.model}`).toBe(true);
                for (const o of cars.slice(i + 1)) expect(Math.hypot(o.x - c.x, o.z - c.z), `${c.id} ${o.id}`).toBeGreaterThan(7);
            });
        }
    });

    it('in colonies: one or two on the street, clear of the houses', () => {
        for (const seed of SEEDS) {
            const gen = new TerrainGenerator(seed), t = gen.town;
            const sites = gen.coloniesNear(t.x, t.z, 2500);
            expect(sites.length, seed).toBeGreaterThan(3);
            for (const site of sites) {
                const cars = colonyCars(gen, site), plots = colonyPlan(site, gen.seedHash);
                expect(cars.length, site.id).toBeGreaterThanOrEqual(1);
                expect(cars.length, site.id).toBeLessThanOrEqual(2);
                for (const c of cars) {
                    expect(gen.sample(c.x, c.z).road, `${c.id} on the street`).toBeGreaterThan(0.5);
                    const { u, v } = toColony(site, c.x, c.z);
                    for (const p of plots) expect(Math.abs(u - p.u) > p.du / 2 + 1 || Math.abs(v - p.v) > p.dv / 2 + 1, `${c.id} in ${p.model}`).toBe(true);
                }
            }
        }
    });

    it('are only cars the player owns (the starter car when nothing else is)', () => {
        const ids = Array.from({ length: 200 }, (_, i) => `car:test:${i}`);
        expect(new Set(ids.map((id) => ownedCarFor(id, ['volga'], 1)))).toEqual(new Set(['volga']));
        const two = ids.map((id) => ownedCarFor(id, ['volga', 'ferrari'], 1));
        expect(new Set(two)).toEqual(new Set(['volga', 'ferrari']));
        expect(ids.map((id) => ownedCarFor(id, ['volga', 'ferrari'], 1))).toEqual(two); // stable
    });

    it('outside houses: in front, not in the walls', () => {
        const gen = new TerrainGenerator('wildlands');
        let n = 0;
        for (let cx = -4; cx <= 4; cx++) for (let cz = -4; cz <= 4; cz++) {
            const c = houseCarInCell(gen, cx, cz);
            if (!c) continue;
            n++;
            for (const h of gen.housesInCell(cx, cz)) expect(Math.hypot(h.x - c.x, h.z - c.z), c.id).toBeGreaterThan(8);
        }
        expect(n).toBeGreaterThan(3);
    }, 20_000);
});

describe('cars standing about', () => {
    beforeAll(async () => { await RAPIER.init(); });

    function setup() {
        const gen = new TerrainGenerator('wildlands'), origin = new FloatingOrigin(2000), physics = new PhysicsWorld(1 / 60), scene = new THREE.Scene();
        const found = new FoundCars(gen, origin, {
            create: (id: VehicleId) => new Vehicle(physics, vehicleConfig(vehicleDef(id)), new THREE.Vector3(0, -1000, 0)),
            remove: (car: Vehicle) => physics.world.removeRigidBody(car.body),
            ensure: async () => {}, config: (id: VehicleId) => vehicleConfig(vehicleDef(id)), rideHeight: RivalCars.rideHeight,
        });
        const around = (x: number, z: number) => { for (let i = 0; i < 80; i++) found.update(x, z); };
        return { gen, physics, scene, found, around };
    }

    it('appear as you come near, on their wheels, and go again behind you', () => {
        const { gen, physics, found, around } = setup(), t = gen.town;
        around(t.x, t.z);
        expect(found.shown.size).toBeGreaterThan(3);
        expect(found.shown.size).toBeLessThanOrEqual(FoundCarConfig.max);
        for (const { spot, car } of found.shown.values()) {
            const h = car.position.y - gen.height(spot.x, spot.z);
            expect(h).toBeGreaterThan(0.4);
            expect(h).toBeLessThan(1.8);
            expect(car.body.isFixed()).toBe(true);
        }
        const bodies = physics.world.bodies.len();
        expect(bodies).toBe(found.shown.size);
        found.enabled = false;
        expect(found.shown.size).toBe(0);
        expect(physics.world.bodies.len()).toBe(0);
        around(t.x, t.z);
        expect(found.shown.size).toBe(0); // a match: none
    }, 20_000);

    it('drive one off and it is gone; the one you leave stays, dead, and a save remembers both', () => {
        const { gen, found, around } = setup(), t = gen.town;
        around(t.x, t.z);
        const first = [...found.shown.values()][0];
        found.drive(first.spot.id);
        found.leave({ vehicle: 'volga', x: t.x, y: t.y + 1, z: t.z, yaw: 1, health: 0, fuel: 0.4 });
        around(t.x, t.z);
        const check = () => {
            expect(found.shown.has(first.spot.id)).toBe(false);
            expect([...found.shown.values()].filter((p) => p.spot.health === 0).length).toBe(1);
        };
        check();
        let near: CarSpot | null = null;
        for (let i = 0; i < 300; i++) near = found.nearest(t.x, t.z);
        expect(near!.health).toBeGreaterThan(0); // never points at the dead one, though it's right here
        const save = sanitizeFoundCars(JSON.parse(JSON.stringify(found.save())));
        found.reset();
        around(t.x, t.z);
        expect(found.shown.has(first.spot.id)).toBe(true); // new run: back in its place
        found.reset(save);
        around(t.x, t.z);
        check();
    }, 20_000);

    it('knows when you are standing next to one', () => {
        const physics = new PhysicsWorld(1 / 60), config = vehicleConfig(vehicleDef('volga'));
        const v = new Vehicle(physics, config, new THREE.Vector3(10, 1, 10));
        v.resetAt(10, 1, 10, Math.PI / 2); // facing +X
        v.render(1);
        const box = carBox(v, config);
        expect(boxDistance(box, 10, 10)).toBe(0);
        expect(boxDistance(box, 10, 10 + config.layout.hitBox.halfWidth + 1)).toBeCloseTo(1, 3);
        expect(boxDistance(box, 10 + config.layout.hitBox.front + 1, 10)).toBeCloseTo(1, 3);
    });
});

describe('saves', () => {
    const raw = { version: 1, seed: 's', savedAt: 1, car: { x: 1, z: 2, yaw: 0 }, stats: { health: 0 } };
    it('an old save has no cars and starts at the wheel; junk is dropped', () => {
        const s = sanitizeSavedRun(raw)!;
        expect(s.foot).toBeUndefined();
        expect(s.cars).toEqual({ taken: [], left: [] });
        const j = sanitizeSavedRun({ ...raw, foot: { x: 'no' }, cars: { taken: [1, 'car:a'], left: [null, { vehicle: 'tank', x: 1, y: 1, z: 1, yaw: 0 }] } })!;
        expect(j.foot).toBeUndefined();
        expect(j.cars).toEqual({ taken: ['car:a'], left: [] });
    });
    it('keeps where you stood', () => {
        expect(sanitizeSavedRun({ ...raw, foot: { x: 5, z: 6, yaw: 1, health: 0.5 } })!.foot).toEqual({ x: 5, z: 6, yaw: 1, health: 0.5 });
    });
});

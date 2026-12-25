import { FoundCarConfig } from '@/config/FoundCarConfig';
import { VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { HouseConfig } from '@/world/HousePlacement';
import { TownConfig, type TerrainGenerator } from '@/world/TerrainGenerator';
import { colonyCarSpots, fromColony, type ColonySite } from '@/world/ColonyPlacement';

/** A car somebody left behind, in WORLD coordinates. `id` is stable: same seed, same car. */
export interface CarSpot {
    id: string;
    vehicle: VehicleId;
    x: number;
    z: number;
    yaw: number;
    /** 0..1 */
    health: number;
    fuel: number;
}

type Config = typeof FoundCarConfig;
type Roll = (k: number) => number;

/** The car by the road (or trail) in one cell of the car grid, if it has one. Pure: seed and cell only. */
export function roadCarInCell(gen: TerrainGenerator, cx: number, cz: number, cfg: Config = FoundCarConfig): CarSpot | null {
    const r: Roll = (k) => hash01(cx, cz, k, gen.seedHash);
    if (r(1) >= cfg.chance) return null;
    const trail = (x: number, z: number) => gen.sample(x, z).trail;
    for (let k = 0; k < cfg.tries; k++) {
        const x = (cx + r(20 + k * 2)) * cfg.cellSize, z = (cz + r(21 + k * 2)) * cfg.cellSize;
        const s = gen.sample(x, z);
        // On the edge of a road, off the town and its streets, and not where one runs through a tunnel.
        if (s.trail < cfg.verge[0] || s.trail > cfg.verge[1] || s.town > 0 || !Number.isNaN(s.tunnelFloor)) continue;
        if (s.height < gen.waterLevel(x, z) + 0.3 || gen.slope(x, z) > cfg.maxSlope) continue;
        // Parked along the road: across the way it gets more or less of it.
        const e = 1.5, gx = trail(x + e, z) - trail(x - e, z), gz = trail(x, z + e) - trail(x, z - e);
        if (Math.hypot(gx, gz) < 0.02) continue;
        const yaw = Math.atan2(gz, -gx) + (r(2) < 0.5 ? Math.PI : 0) + (r(3) - 0.5) * 0.35;
        if (housesBy(gen, x, z)) continue;
        return { id: `car:road:${cx}:${cz}`, x, z, yaw, ...condition(r, cfg) };
    }
    return null;
}

/** The car outside the first house of a group (cells of the house grid), if it has one. */
export function houseCarInCell(gen: TerrainGenerator, cx: number, cz: number, cfg: Config = FoundCarConfig): CarSpot | null {
    const r: Roll = (k) => hash01(cx, cz, k + 1000, gen.seedHash);
    if (r(1) >= cfg.houseChance) return null;
    const h = gen.housesInCell(cx, cz)[0];
    if (!h) return null;
    // In front of the house and a little to one side, still on its levelled ground or the verge beyond it.
    const side = r(2) < 0.5 ? 1 : -1, out = HouseConfig.footprint + 4.5;
    const x = h.x + Math.sin(h.yaw) * out + Math.cos(h.yaw) * side * 2, z = h.z + Math.cos(h.yaw) * out - Math.sin(h.yaw) * side * 2;
    if (gen.slope(x, z) > cfg.maxSlope || gen.isUnderwater(x, z)) return null;
    return { id: `car:house:${cx}:${cz}`, x, z, yaw: h.yaw + side * (Math.PI / 2 + (r(3) - 0.5) * 0.5), ...condition(r, cfg) };
}

/** Cars parked at the kerbs of the town's streets and its avenue. */
export function townCars(gen: TerrainGenerator, cfg: Config = FoundCarConfig): CarSpot[] {
    const out: CarSpot[] = [];
    const reach = TownConfig.core - 12, streets = gen.townStreets;
    const lines = [{ dir: 'u' as const, at: 0, from: -reach, to: reach, halfWidth: 9 }, ...streets];
    lines.forEach((s, i) => {
        for (const side of [-1, 1]) {
            for (let k = 0, along = s.from + 14; along < s.to - 14; k++, along += cfg.townSpacing) {
                const r: Roll = (n) => hash01(i * 2 + (side + 1) / 2, k, n + 2000, gen.seedHash);
                if (r(1) >= cfg.townChance) continue;
                // Narrow streets: one side or the other, so there's always a way past.
                if (s.halfWidth < 6 && (hash01(i, k, 1999, gen.seedHash) < 0.5) !== (side < 0)) continue;
                // Half on the pavement in the narrow streets, on the shoulder of the avenue.
                const off = s.at + side * (s.halfWidth - 0.3), at = along + r(2) * 20;
                const u = s.dir === 'u' ? at : off, v = s.dir === 'u' ? off : at;
                if (Math.hypot(u, v) > reach || Math.hypot(u, v) < cfg.startClear) continue;
                // Not in the mouth of a street it isn't parked in.
                const blocks = lines.some((o) => o !== s && o.dir !== s.dir && Math.abs(at - o.at) < o.halfWidth + 5);
                if (blocks) continue;
                const p = gen.fromTown(u, v);
                // Along the street: the town frame's u is the avenue's own heading.
                const yaw = gen.town.yaw + (s.dir === 'u' ? 0 : Math.PI / 2) + (r(3) < 0.5 ? Math.PI : 0) + (r(4) - 0.5) * 0.12;
                out.push({ id: `car:town:${i}:${side}:${k}`, x: p.x, z: p.z, yaw, ...condition(r, cfg) });
            }
        }
    });
    return out;
}

/** The cars parked in one colony's street (one or two, at the kerb). */
export function colonyCars(gen: TerrainGenerator, site: ColonySite, cfg: Config = FoundCarConfig): CarSpot[] {
    return colonyCarSpots(site, gen.seedHash).map((spot, k) => {
        const p = fromColony(site, spot.u, spot.v);
        return { id: `car:${site.id}:${k}`, x: p.x, z: p.z, yaw: site.yaw + spot.yaw + (spot.roll(4) - 0.5) * 0.12, ...condition(spot.roll, cfg) };
    });
}

/**
 * Which car a seeded spot holds, from the ones the player owns: the spot's own roll, weighted by
 * how common each is. The same spot gives the same car as long as the list doesn't change.
 */
export function ownedCarFor(id: string, owned: readonly VehicleId[], seed: number, cfg: Config = FoundCarConfig): VehicleId {
    if (owned.length <= 1) return owned[0] ?? VEHICLE_IDS[0];
    let h = seed;
    for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
    let pick = hash01(h, 0, 3001, seed) * owned.reduce((sum, v) => sum + cfg.shares[v], 0);
    for (const v of owned) { pick -= cfg.shares[v]; if (pick < 0) return v; }
    return owned[owned.length - 1];
}

function condition(r: Roll, cfg: Config): Pick<CarSpot, 'vehicle' | 'health' | 'fuel'> {
    let pick = r(10) * VEHICLE_IDS.reduce((sum, id) => sum + cfg.shares[id], 0);
    let vehicle: VehicleId = VEHICLE_IDS[0];
    for (const id of VEHICLE_IDS) { vehicle = id; pick -= cfg.shares[id]; if (pick < 0) break; }
    const between = ([a, b]: number[], t: number) => a + (b - a) * t;
    return { vehicle, health: between(cfg.health, r(11)), fuel: between(cfg.fuel, r(12)) };
}

/** A house (or the car in front of one) would be in the way here. */
function housesBy(gen: TerrainGenerator, x: number, z: number): boolean {
    const size = HouseConfig.cellSize, clear = HouseConfig.footprint + 14;
    for (let cz = Math.floor((z - clear) / size); cz <= Math.floor((z + clear) / size); cz++) {
        for (let cx = Math.floor((x - clear) / size); cx <= Math.floor((x + clear) / size); cx++) {
            if (gen.housesInCell(cx, cz).some((h) => Math.hypot(h.x - x, h.z - z) < clear)) return true;
        }
    }
    return false;
}

/** Deterministic 0..1 from integers (same family as the other placement hashes). */
function hash01(ix: number, iz: number, salt: number, seed: number): number {
    let h = seed ^ Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iz, 0x165667b1) ^ Math.imul(salt, 0x9e3779b1) ^ 0x3ad8025f;
    h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
}

/**
 * Where your own car waits when a new run starts: at the kerb of one of the town's cross streets, a
 * minute's walk from where you stand, clear of the cars left there. `seat`: players of one game each get their own.
 */
export function ownCarSpot(gen: TerrainGenerator, seat = 0): { x: number; z: number; yaw: number } {
    const taken = townCars(gen), spots: { x: number; z: number; yaw: number }[] = [];
    for (const s of gen.townStreets) if (s.dir === 'v') for (const v of [-46, -37, -28, 28, 37, 46]) for (const side of [-1, 1]) {
        const p = gen.fromTown(s.at + side * (s.halfWidth - 1.9), v);
        // Parked on the right.
        spots.push({ ...p, yaw: gen.town.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2) });
    }
    const free = spots.filter((p) => taken.every((c) => Math.hypot(c.x - p.x, c.z - p.z) > 8));
    const list = free.length ? free : spots, first = Math.floor(hash01(1, 2, 7500, gen.seedHash) * list.length);
    // Far enough apart in the list that no two players' cars touch.
    return list[(first + seat * 5) % list.length];
}

import { describe, it, expect, beforeAll } from 'vitest';
import RAPIER from '@dimforge/rapier3d-compat';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { TunnelConfig, archHeight, coverAt, floorAt, tunnelPoint, type TunnelSpot } from '@/world/TunnelPlacement';
import { buildChunk } from '@/world/ChunkBuilder';
import { buildRoofCollider, buildTubeCollider, buildTubeGeometry, tubeRange } from '@/world/MountainTunnels';
import { PhysicsWorld } from '@/physics/PhysicsWorld';

const SEED = 'wildlands';

/** All tunnels in a block of cells around the origin. */
function tunnels(gen: TerrainGenerator, r = 6): TunnelSpot[] {
    const out: TunnelSpot[] = [];
    for (let cz = -r; cz < r; cz++) for (let cx = -r; cx < r; cx++) out.push(...gen.tunnelsInCell(cx, cz));
    return out;
}

describe('Tunnels', () => {
    const gen = new TerrainGenerator(SEED);
    const list = tunnels(gen);
    const t = list[0];

    it('exist in the mountains and are seeded', () => {
        expect(list.length).toBeGreaterThan(3);
        const again = tunnels(new TerrainGenerator(SEED)).map((s) => s.id);
        expect(again).toEqual(list.map((s) => s.id));
        expect(tunnels(new TerrainGenerator('another-seed')).map((s) => s.id)).not.toEqual(again);
    }, 20_000);

    it('have a gentle floor that starts and ends on the ground, with real mountain over the bore', () => {
        for (const s of list) {
            expect(Math.abs(s.by - s.ay) / s.length).toBeLessThanOrEqual(TunnelConfig.maxGrade + 1e-6);
            expect(s.length).toBeGreaterThanOrEqual(TunnelConfig.minLength);
            expect(s.length).toBeLessThanOrEqual(TunnelConfig.maxLength + 1e-6);
            expect(Math.abs(gen.height(s.ax, s.az) - s.ay)).toBeLessThan(1);
            expect(Math.abs(gen.height(s.bx, s.bz) - s.by)).toBeLessThan(1);
            for (let u = s.u0; u <= s.u1; u += 8) {
                expect(coverAt(s, u)).toBeGreaterThan(TunnelConfig.height);
            }
        }
    });

    it('start and end on the paved road network, with a paved approach into each portal', () => {
        for (const s of list) {
            expect(gen.baseSample(s.ax, s.az).roadDistance).toBeLessThan(2);
            expect(gen.baseSample(s.bx, s.bz).roadDistance).toBeLessThan(2);
        }
        const u = Math.max(2, t.u0 - 6);
        const p = tunnelPoint(t, u, 0);
        expect(gen.sample(p.x, p.z).road).toBeGreaterThan(0.75);
        expect(gen.surface(p.x, p.z)).toBe('asphalt');
    });

    it('stay inside their own cell', () => {
        const c = TunnelConfig.cellSize;
        for (const s of list) {
            expect(Math.floor(s.minX / c)).toBe(Math.floor(s.maxX / c));
            expect(Math.floor(s.minZ / c)).toBe(Math.floor(s.maxZ / c));
        }
    });

    it('keep the mountain on top but put the ground (for things inside) on the floor', () => {
        const u = (t.u0 + t.u1) / 2;
        const p = tunnelPoint(t, u, 0);
        const floor = floorAt(t, u);
        const s = gen.sample(p.x, p.z);
        expect(s.height).toBeGreaterThan(floor + TunnelConfig.height);   // the mountain is still drawn
        expect(s.tunnelFloor).toBeCloseTo(floor, 5);
        expect(gen.groundAt(p.x, floor + 2, p.z)).toBeCloseTo(floor, 5); // in the tunnel
        expect(gen.groundAt(p.x, s.height + 2, p.z)).toBe(s.height);      // on the mountain
        expect(gen.tunnelAt(p.x, p.z)?.spot.id).toBe(t.id);
        expect(gen.surface(p.x, p.z, floor + 1)).toBe('asphalt');
    });

    it('cut the approach down to the floor in front of each portal', () => {
        const u = Math.max(2, t.u0 - 6);
        const p = tunnelPoint(t, u, 0);
        expect(gen.height(p.x, p.z)).toBeLessThan(floorAt(t, u) + 0.5);
        expect(gen.sample(p.x, p.z).trail).toBeGreaterThan(0.9); // no trees or grass in the cut
    });

    it('give the physics heightfield the floor under the bore', () => {
        const u = (t.u0 + t.u1) / 2;
        const p = tunnelPoint(t, u, 0);
        const size = 128, n = 64, cell = size / n;
        const cx = Math.floor(p.x / size), cz = Math.floor(p.z / size);
        const chunk = buildChunk(gen, cx, cz, n, size, true);
        const ix = Math.round((p.x - cx * size) / cell), iz = Math.round((p.z - cz * size) / cell);
        const wx = cx * size + ix * cell, wz = cz * size + iz * cell;
        const s = gen.sample(wx, wz);
        expect(Number.isNaN(s.tunnelFloor)).toBe(false);
        expect(chunk.colliderHeights![ix * (n + 1) + iz]).toBeCloseTo(s.tunnelFloor, 4);
        expect(chunk.positions[(iz * (n + 1) + ix) * 3 + 1]).toBeCloseTo(s.height, 4); // drawn: the mountain
    });

    it('build a tube big enough for the far chase camera, and a roof over the bore', () => {
        expect(archHeight(0)).toBe(TunnelConfig.height);
        expect(archHeight(TunnelConfig.halfWidth)).toBe(TunnelConfig.wallHeight);
        expect(archHeight(4)).toBeGreaterThan(8); // the far camera (5.5 m over the car, a few m off centre) fits
        const g = buildTubeGeometry(t);
        expect(g.getAttribute('position').count).toBeGreaterThan(100);
        const tube = buildTubeCollider(t);
        expect(tube.indices.length % 3).toBe(0);
        const roof = buildRoofCollider(t, (x, z) => gen.height(x, z));
        expect(roof).not.toBeNull();
        const { start, end } = tubeRange(t);
        expect(start).toBeLessThan(t.u0);
        expect(end).toBeGreaterThan(t.u1);
    });
});

describe('Tunnel physics', () => {
    beforeAll(async () => { await RAPIER.init(); });

    it('a ray down inside the tunnel hits the floor, and from above hits the mountain', () => {
        const gen = new TerrainGenerator(SEED);
        const t = tunnels(gen)[0];
        const physics = new PhysicsWorld(1 / 60);
        const body = physics.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(t.ax, 0, t.az));
        const tube = buildTubeCollider(t);
        physics.world.createCollider(RAPIER.ColliderDesc.trimesh(tube.vertices, tube.indices), body);
        const roof = buildRoofCollider(t, (x, z) => gen.height(x, z))!;
        physics.world.createCollider(RAPIER.ColliderDesc.trimesh(roof.vertices, roof.indices), body);
        // A flat stand-in for the heightfield floor at the middle of the tunnel.
        const u = (t.u0 + t.u1) / 2, p = tunnelPoint(t, u, 0), floor = floorAt(t, u);
        physics.world.createCollider(RAPIER.ColliderDesc.cuboid(4, 0.1, 4).setTranslation(p.x, floor - 0.1, p.z));
        physics.world.step();

        const down = { x: 0, y: -1, z: 0 };
        const inside = physics.castRay({ x: p.x, y: floor + 3, z: p.z }, down, 10);
        expect(inside!.point.y).toBeCloseTo(floor, 1);
        const top = gen.height(p.x, p.z);
        const above = physics.castRay({ x: p.x, y: top + 20, z: p.z }, down, 1000);
        expect(Math.abs(above!.point.y - top)).toBeLessThan(2); // lands on the roof, not in the tunnel
        // Sideways from the middle, a ray hits the wall.
        const side = physics.castRay({ x: p.x, y: floor + 2, z: p.z }, { x: -t.dz, y: 0, z: t.dx }, 50);
        expect(side!.distance).toBeCloseTo(TunnelConfig.halfWidth, 0);
    });
});

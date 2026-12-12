import { newTerrainSample, TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';
import { placeVegetation } from '@/world/VegetationPlacement';
import { grassColor } from '@/world/TerrainPalette';

/** Everything needed to show (and optionally collide with) one terrain chunk. Pure data, transferable. */
export interface ChunkData {
    cx: number;
    cz: number;
    segments: number;
    size: number;
    /** Vertex positions relative to the chunk's corner (x, z in 0..size; y = world height). Grid then skirt. */
    positions: Float32Array;
    normals: Float32Array;
    colors: Float32Array;
    /** Surface weights per vertex as bytes: grass, dirt, rock, mud (the shader blends the palette with them). */
    surface: Uint8Array;
    /** Per vertex, 0..255: how much of a worn trail this is (lighter, packed earth). */
    trail: Uint8Array;
    /** Per vertex road distance, road coverage and dashed centre-line phase (4 floats). */
    roadInfo: Float32Array;
    /** Per vertex half-width of the painted road (decimetres; 0 = none): picks the lane markings. */
    roadWidth: Uint8Array;
    /** Trees, rocks and logs in this chunk (see VegetationPlacement: 8 floats each). */
    vegetation: Float32Array;
    /** Heights for a Rapier heightfield, column-major (ix * (n + 1) + iz). Only for collider-resolution chunks. */
    colliderHeights?: Float32Array;
    minY: number;
    maxY: number;
}


/**
 * Build one chunk's geometry data from the height function.
 * Vertices are sampled at absolute world coordinates, so neighbouring chunks share
 * exactly the same edge heights, and normals come from the height function itself
 * (not the mesh), so lighting has no seams between chunks or LODs.
 *
 * Layout: (n+1)² grid vertices (row-major: z outer, x inner), then a skirt of
 * 4·(n+1) vertices hanging below the edges to hide cracks between LOD levels.
 */
export function buildChunk(gen: TerrainGenerator, cx: number, cz: number, segments: number, size: number,
    withCollider: boolean): ChunkData {
    const n = segments;
    const cell = size / n;
    const x0 = cx * size;
    const z0 = cz * size;
    const gridCount = (n + 1) * (n + 1);
    const vertCount = gridCount + 4 * (n + 1);

    const positions = new Float32Array(vertCount * 3);
    const normals = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const surface = new Uint8Array(vertCount * 4);
    const trail = new Uint8Array(vertCount);
    const roadInfo = new Float32Array(vertCount * 4);
    const roadWidth = new Uint8Array(vertCount);
    const grass: [number, number, number] = [0, 0, 0];
    const s: TerrainSample = newTerrainSample();
    const nrm = { x: 0, y: 1, z: 0 };
    const w = { grass: 0, dirt: 0, rock: 0, mud: 0 };
    let minY = Infinity, maxY = -Infinity;
    // Rapier heightfield: column-major, rows along Z, columns along X. Inside a tunnel bore it
    // follows the tunnel floor, not the mountain drawn on top (MountainTunnels adds the roof).
    const colliderHeights = withCollider ? new Float32Array(gridCount) : undefined;

    for (let j = 0; j <= n; j++) {
        for (let i = 0; i <= n; i++) {
            const wx = x0 + i * cell;
            const wz = z0 + j * cell;
            gen.sample(wx, wz, s);
            gen.normal(wx, wz, nrm);
            gen.surfaceWeightsFrom(s, nrm.y, wx, wz, w);
            const v = (j * (n + 1) + i) * 3;
            positions[v] = i * cell;
            positions[v + 1] = s.height;
            positions[v + 2] = j * cell;
            if (colliderHeights) colliderHeights[i * (n + 1) + j] = TerrainGenerator.colliderHeight(s);
            normals[v] = nrm.x; normals[v + 1] = nrm.y; normals[v + 2] = nrm.z;

            // The vertex colour is just the local grass colour (lush ↔ dry); the shader blends
            // it with the dirt, trail, rock and mud colours using the surface weights.
            grassColor(gen.dryness(wx, wz, s.height, s.valley), grass);
            colors[v] = grass[0]; colors[v + 1] = grass[1]; colors[v + 2] = grass[2];
            trail[j * (n + 1) + i] = Math.round(s.trail * 255);
            const ri = (j * (n + 1) + i) * 4;
            roadInfo[ri] = s.roadDistance * s.roadSide; // signed: |d| interpolated across the centre line never reaches 0
            roadInfo[ri + 1] = s.road;
            roadInfo[ri + 2] = s.roadPhaseSin;
            roadInfo[ri + 3] = s.roadPhaseCos;
            roadWidth[j * (n + 1) + i] = Math.min(255, Math.round(s.roadWidth * 10));
            const sv = (j * (n + 1) + i) * 4;
            surface[sv] = w.grass * 255; surface[sv + 1] = w.dirt * 255; surface[sv + 2] = w.rock * 255; surface[sv + 3] = w.mud * 255;
            if (s.height < minY) minY = s.height;
            if (s.height > maxY) maxY = s.height;
        }
    }

    // Skirt: copy each edge vertex and drop it down. Depth scales with cell size.
    const depth = Math.max(2, cell * 1.5);
    let k = gridCount;
    const edge = (i: number, j: number) => {
        const src = (j * (n + 1) + i) * 3;
        const dst = k * 3;
        positions[dst] = positions[src];
        positions[dst + 1] = positions[src + 1] - depth;
        positions[dst + 2] = positions[src + 2];
        normals.copyWithin(dst, src, src + 3);
        colors.copyWithin(dst, src, src + 3);
        surface.copyWithin(k * 4, (src / 3) * 4, (src / 3) * 4 + 4);
        trail[k] = trail[src / 3];
        roadInfo.copyWithin(k * 4, (src / 3) * 4, (src / 3) * 4 + 4);
        roadWidth[k] = roadWidth[src / 3];
        k++;
    };
    for (let i = 0; i <= n; i++) edge(i, 0);   // north (z = 0)
    for (let i = 0; i <= n; i++) edge(i, n);   // south (z = size)
    for (let j = 0; j <= n; j++) edge(0, j);   // west  (x = 0)
    for (let j = 0; j <= n; j++) edge(n, j);   // east  (x = size)

    const vegetation = placeVegetation(gen, cx, cz, size);
    return { cx, cz, segments: n, size, positions, normals, colors, surface, trail, roadInfo, roadWidth, vegetation, colliderHeights, minY: minY - depth, maxY };
}

/** Triangle indices for a chunk with `n` segments (grid + skirts). Same for every chunk of that LOD, so cache it. */
export function buildChunkIndex(n: number): Uint32Array {
    const gridCount = (n + 1) * (n + 1);
    const out: number[] = [];
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const a = j * (n + 1) + i;
            const b = a + (n + 1);   // next row (+z)
            const c = a + 1;         // next column (+x)
            const d = b + 1;
            out.push(a, b, c, c, b, d); // counter-clockwise seen from above
        }
    }
    // Skirt strips: both windings, so they hide cracks from any viewing side.
    const strip = (gridIdx: (t: number) => number, skirtStart: number) => {
        for (let t = 0; t < n; t++) {
            const g0 = gridIdx(t), g1 = gridIdx(t + 1);
            const s0 = skirtStart + t, s1 = skirtStart + t + 1;
            out.push(g0, s0, g1, g1, s0, s1, g0, g1, s0, g1, s1, s0);
        }
    };
    strip((t) => t, gridCount);                                   // north
    strip((t) => n * (n + 1) + t, gridCount + (n + 1));           // south
    strip((t) => t * (n + 1), gridCount + 2 * (n + 1));           // west
    strip((t) => t * (n + 1) + n, gridCount + 3 * (n + 1));       // east
    return new Uint32Array(out);
}

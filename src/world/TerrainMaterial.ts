import * as THREE from 'three';
import { createNoise4D } from 'simplex-noise';
import alea from 'alea';
import { Palette } from '@/world/TerrainPalette';
import { TunnelConfig } from '@/world/TunnelPlacement';
import { GROUND_LAYERS, GROUND_TILES, loadGround, placeholderGround } from '@/world/GroundTextures';

/** Most tunnel bores the terrain shader cuts holes for at once (the nearest ones). */
export const MAX_SHADER_TUNNELS = 8;

/** One tunnel bore as the terrain shader sees it, in RENDER space. */
export interface ShaderTunnel {
    ax: number; ay: number; az: number; by: number;
    dx: number; dz: number; length: number;
    /** Along-distance range (from A) of the tube: terrain inside the bore is cut away there. */
    uStart: number; uEnd: number;
}

/** Paved road colours (linear RGB), shared with the road inside tunnels so the two match. */
export const RoadColors = {
    asphalt: [0.065, 0.071, 0.074],
    yellow: [0.72, 0.59, 0.22],
    white: [0.72, 0.71, 0.62],
} as const;
/** How opaquely the painted lines cover the asphalt. */
export const RoadPaint = { yellow: 0.9, white: 0.78 } as const;
const vec3 = (c: readonly number[]) => `vec3(${c.join(', ')})`;

/** Metres per repeat of the detail texture. */
const TILE = 6;
/** Floating-origin offsets are wrapped to this period so the pattern never jumps (multiple of TILE·8). */
const WRAP = 4608;

/** GLSL: reading one scanned layer. `gSurface`: the bump to add to the normal (world space) and the roughness. */
const GROUND_PARS = /* glsl */ `
    uniform float uGroundOn, uWet, uGroundReach;
    float gKeep = 1.0;
    float gPuddle = 0.0;
    uniform highp sampler2DArray uGroundColor, uGroundNormal;
    uniform vec3 uGroundMean[${GROUND_LAYERS.length}];
    const float GROUND_TILE[${GROUND_LAYERS.length}] = float[](${GROUND_TILES.map((t) => t.toFixed(2)).join(', ')});
    vec4 gSurface = vec4(0.0, 0.0, 0.0, 0.92);
    float gFar, gNear;
    // Colour relative to the layer's average (≈ 1), and in 'bump' the normal's x, y (in the image) and roughness (w).
    vec3 ground(int layer, vec2 at, vec2 dx, vec2 dy, out vec4 bump) {
        float k = 1.0 / GROUND_TILE[layer];
        // Close by the texture itself; further off a bigger, turned copy, so the repeat never lines up
        // into a grid. Both are read only in the short stretch where one fades into the other.
        vec3 c = vec3(0.0);
        if (gFar < 0.99) c = textureGrad(uGroundColor, vec3(at * k, layer), dx * k, dy * k).rgb;
        if (gFar > 0.01) {
            mat2 m = mat2(0.8, 0.6, -0.6, 0.8) * (k * 0.23);
            c = mix(c, textureGrad(uGroundColor, vec3(m * at, layer), m * dx, m * dy).rgb, gFar);
        }
        bump = vec4(0.0, 0.0, 0.0, 0.92);
        if (gNear > 0.01) {
            vec3 n = textureGrad(uGroundNormal, vec3(at * k, layer), dx * k, dy * k).rgb;
            bump = mix(bump, vec4(n.xy * 2.0 - 1.0, 0.0, clamp(n.z, 0.45, 1.0)), gNear);
        }
        return mix(vec3(1.0), c / uGroundMean[layer], gKeep);
    }`;

/**
 * Stylised-realistic terrain shading.
 *
 * The mesh carries surface weights (grass, dirt, rock, mud), a trail amount and the local grass
 * colour. Per pixel the shader:
 *  1. roughens the weights with a soft noise, so grass/dirt/rock borders are ragged and organic
 *     instead of smooth gradients;
 *  2. blends the palette colours (dirt → worn trail, rock → pale high rock) with those weights;
 *  3. adds soft detail (clumps, mottling, strata);
 *  4. with `setDetail(true)`, lays scanned textures over it (GroundTextures): their colour RELATIVE to
 *     their average, so the palette still sets the colour and distant ground looks the same, plus
 *     their bumps and roughness close by.
 * Rock is triplanar so cliffs don't smear.
 */
export class TerrainMaterial {
    readonly material: THREE.MeshStandardMaterial;
    private uniforms = {
        uDetail: { value: null as THREE.Texture | null },
        uTexOffset: { value: new THREE.Vector2() },
        uDirt: { value: new THREE.Color().fromArray(Palette.dirt) },
        uTrail: { value: new THREE.Color().fromArray(Palette.trail) },
        uRock: { value: new THREE.Color().fromArray(Palette.rock) },
        uRockHigh: { value: new THREE.Color().fromArray(Palette.rockHigh) },
        uMud: { value: new THREE.Color().fromArray(Palette.mud) },
        uGroundOn: { value: 0 },
        uWet: { value: 0 },
        /** The scanned ground fades out by this far (m): from there on the plain palette, which is its average. */
        uGroundReach: { value: 1e6 },
        uGroundColor: { value: null as THREE.DataArrayTexture | null },
        uGroundNormal: { value: null as THREE.DataArrayTexture | null },
        uGroundMean: { value: [] as THREE.Vector3[] },
        uTunnelCount: { value: 0 },
        uTunnelA: { value: Array.from({ length: MAX_SHADER_TUNNELS }, () => new THREE.Vector4()) },
        uTunnelB: { value: Array.from({ length: MAX_SHADER_TUNNELS }, () => new THREE.Vector4()) },
        uTunnelC: { value: Array.from({ length: MAX_SHADER_TUNNELS }, () => new THREE.Vector2()) },
    };

    constructor() {
        this.uniforms.uDetail.value = makeDetailTexture(256);
        const blank = placeholderGround();
        this.uniforms.uGroundColor.value = blank.color;
        this.uniforms.uGroundNormal.value = blank.normal;
        this.uniforms.uGroundMean.value = blank.means;
        this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 });
        this.material.onBeforeCompile = (shader) => {
            Object.assign(shader.uniforms, this.uniforms);
            shader.vertexShader = shader.vertexShader
                .replace('#include <common>', `#include <common>
                    attribute vec4 surface;
                    attribute float trail;
                    attribute vec4 roadInfo;
                    attribute float roadWidth;
                    varying float vRoadWidth;
                    varying vec4 vSurface;
                    varying float vTrail;
                    varying vec4 vRoadInfo;
                    varying vec3 vTerrainPos;
                    varying vec3 vTerrainNormal;`)
                .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
                    vSurface = surface;
                    vTrail = trail;
                    vRoadInfo = roadInfo;
                    vRoadWidth = roadWidth * 0.1;
                    vTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
                    vTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);`);
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', `#include <common>
                    uniform sampler2D uDetail;
                    uniform vec2 uTexOffset;
                    uniform vec3 uDirt, uTrail, uRock, uRockHigh, uMud;
                    ${GROUND_PARS}
                    uniform int uTunnelCount;
                    uniform vec4 uTunnelA[${MAX_SHADER_TUNNELS}]; // A.x, A.y, A.z, length
                    uniform vec4 uTunnelB[${MAX_SHADER_TUNNELS}]; // dir.x, dir.z, B.y, unused
                    uniform vec2 uTunnelC[${MAX_SHADER_TUNNELS}]; // uStart, uEnd
                    varying vec4 vSurface;
                    varying float vTrail;
                    varying vec4 vRoadInfo;
                    varying float vRoadWidth;
                    varying vec3 vTerrainPos;
                    varying vec3 vTerrainNormal;`)
                // Tunnel portals: the mountain mesh is one height per point, so where a tunnel
                // bore passes through the ground, cut that ground away (the tube mesh is behind it).
                .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
                    for (int i = 0; i < ${MAX_SHADER_TUNNELS}; i++) {
                        if (i >= uTunnelCount) break;
                        vec4 ta = uTunnelA[i], tb = uTunnelB[i];
                        vec2 r = vTerrainPos.xz - ta.xz;
                        float u = dot(r, tb.xy);
                        // (And a little way out in front: from far off the coarse ground there would stand in the mouth.)
                        if (u < max(0.0, uTunnelC[i].x - 14.0) || u > min(ta.w, uTunnelC[i].y + 14.0)) continue;
                        float v = abs(r.y * tb.x - r.x * tb.y) / ${TunnelConfig.halfWidth.toFixed(1)};
                        if (v > 1.0) continue;
                        float y = vTerrainPos.y - mix(ta.y, tb.z, clamp(u / ta.w, 0.0, 1.0));
                        float ceilingY = ${TunnelConfig.wallHeight.toFixed(2)} + ${(TunnelConfig.height - TunnelConfig.wallHeight).toFixed(2)} * sqrt(max(0.0, 1.0 - v * v));
                        if (y > 0.15 && y < ceilingY) discard;
                    }`)
                .replace('#include <color_fragment>', `#include <color_fragment>
                    {
                        vec3 p = vTerrainPos + vec3(uTexOffset.x, 0.0, uTexOffset.y);
                        vec2 uv = p.xz / ${TILE.toFixed(1)};
                        vec4 d = texture2D(uDetail, uv);
                        vec4 macro = texture2D(uDetail, uv * 0.125 + 0.37);
                        vec3 bw = pow(abs(normalize(vTerrainNormal)), vec3(4.0));
                        bw /= (bw.x + bw.y + bw.z);
                        float rockDetail = texture2D(uDetail, p.zy / ${TILE.toFixed(1)}).b * bw.x
                                         + d.b * bw.y
                                         + texture2D(uDetail, p.xy / ${TILE.toFixed(1)}).b * bw.z;

                        // 1. Ragged, organic borders between surfaces.
                        vec4 w = vSurface * (0.35 + 0.8 * macro.gbra + 0.45 * d.gbra);
                        w = pow(w, vec4(1.6));
                        w /= max(dot(w, vec4(1.0)), 0.0001);

                        // 2. Palette blend (diffuseColor already holds the local grass colour).
                        float trailAmt = smoothstep(0.15, 0.75, vTrail + (d.g - 0.5) * 0.35);
                        vec3 dirt = mix(uDirt, uTrail, trailAmt);
                        vec3 rock = mix(uRock, uRockHigh, smoothstep(220.0, 380.0, vTerrainPos.y));
                        vec3 grass = diffuseColor.rgb * (0.9 + 0.2 * macro.r);
                        vec3 mud = uMud;

                        // Scanned ground. Only the layers that show here are read. Derivatives are taken
                        // first: inside the branches they'd be undefined.
                        vec3 pdx = dFdx(p), pdy = dFdy(p);
                        float eye = distance(vTerrainPos, cameraPosition);
                        gFar = smoothstep(14.0, 32.0, eye);
                        gNear = 1.0 - smoothstep(22.0, 45.0, eye);
                        gKeep = 1.0 - smoothstep(uGroundReach * 0.55, uGroundReach, eye);
                        float road0 = smoothstep(0.08, 0.88, vRoadInfo.y);
                        // Solid road hides the soil, except along its crumbling edge.
                        if (uGroundOn > 0.5 && gKeep > 0.0 && (road0 < 0.99 || abs(vRoadInfo.x) > vRoadWidth - 4.0)) {
                            vec4 lum = vec4(1.0);
                            vec4 bump[4];
                            bump[0] = bump[1] = bump[2] = bump[3] = vec4(0.0, 0.0, 0.0, 0.92);
                            vec3 t;
                            if (w.x > 0.03) { t = ground(0, p.xz, pdx.xz, pdy.xz, bump[0]); grass *= t; lum.x = dot(t, vec3(0.333)); bump[0].xyz = vec3(bump[0].x, 0.0, -bump[0].y); }
                            if (w.y > 0.03) { t = ground(1, p.xz, pdx.xz, pdy.xz, bump[1]); dirt *= t; lum.y = dot(t, vec3(0.333)); bump[1].xyz = vec3(bump[1].x, 0.0, -bump[1].y); }
                            if (w.w > 0.03) { t = ground(3, p.xz, pdx.xz, pdy.xz, bump[3]); mud *= t; lum.w = dot(t, vec3(0.333)); bump[3].xyz = vec3(bump[3].x, 0.0, -bump[3].y); }
                            if (w.z > 0.03) {
                                vec4 b; vec3 tint = vec3(0.0); vec4 sum = vec4(0.0); float total = 0.0;
                                if (bw.y > 0.05) { tint += ground(2, p.xz, pdx.xz, pdy.xz, b) * bw.y; sum += vec4(b.x, 0.0, -b.y, b.w) * bw.y; total += bw.y; }
                                if (bw.x > 0.05) { tint += ground(2, p.zy, pdx.zy, pdy.zy, b) * bw.x; sum += vec4(0.0, -b.y, b.x, b.w) * bw.x; total += bw.x; }
                                if (bw.z > 0.05) { tint += ground(2, p.xy, pdx.xy, pdy.xy, b) * bw.z; sum += vec4(b.x, -b.y, 0.0, b.w) * bw.z; total += bw.z; }
                                rock *= tint / total;
                                lum.z = dot(tint, vec3(0.333)) / total;
                                bump[2] = sum / total;
                            }
                            // The higher (brighter) bits of each surface show through first where two meet.
                            w *= clamp(lum, 0.35, 1.8);
                            w /= max(dot(w, vec4(1.0)), 0.0001);
                            gSurface = bump[0] * w.x + bump[1] * w.y + bump[2] * w.z + bump[3] * w.w;
                        }
                        vec3 col = grass * w.x + dirt * w.y + rock * w.z + mud * w.w;

                        // 3. Gentle painterly detail.
                        float detail = dot(w, vec4(d.r, d.g, rockDetail, d.a));
                        col *= 0.8 + 0.4 * detail;

                        // Asphalt; fine aggregate keeps it matte. The markings follow the road's
                        // half-width: town streets (~3.5 m) a faint dashed white centre line,
                        // two-lane roads (4.2 m) a dashed yellow centre and white edges, highways
                        // (9 m) a double yellow centre, dashed white lane lines and white edges.
                        float paved = smoothstep(0.08, 0.88, vRoadInfo.y);
                        float roadDist = abs(vRoadInfo.x);
                        float hw = vRoadWidth;
                        float highway = smoothstep(6.0, 7.5, hw);
                        float street = 1.0 - smoothstep(3.7, 4.0, hw);
                        vec3 asphalt = ${vec3(RoadColors.asphalt)} * (0.82 + 0.28 * d.g) * mix(1.0, 0.92, highway);
                        // Years without upkeep: the asphalt has faded to grey in big patches, its
                        // edges crumble into the verge, dust and leaves drift onto it, and it's
                        // cracked and potholed with weeds in the cracks. Fine detail fades with
                        // distance (it would only shimmer). Skipped off the road.
                        float paint = 1.0;
                        vec3 grassHere = col;
                        if (paved > 0.002) {
                            vec4 tar = vec4(0.0, 0.0, 0.0, 0.92);
                            float far = smoothstep(35.0, 90.0, eye);
                            if (uGroundOn > 0.5) {
                                // (Its grain is faint: brought out a little.)
                                if (gKeep > 0.0) asphalt *= max(vec3(0.3), mix(vec3(1.0), ground(4, p.xz, pdx.xz, pdy.xz, tar), 1.6));
                                tar.xyz = vec3(tar.x, 0.0, -tar.y);
                                // Two darker bands worn by the wheels in every lane.
                                float laneOff = abs(abs(roadDist - 4.2 * highway) - 2.1);
                                float worn = 1.0 - smoothstep(0.1, 0.42, abs(laneOff - 0.8));
                                asphalt *= 1.0 - 0.2 * worn * smoothstep(0.3, 0.6, macro.g) * (1.0 - street);
                                // Oil: dark, smoother spots where cars stood, here and there.
                                vec2 cell = floor(p.xz / 3.2), h = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
                                vec2 from = fract(p.xz / 3.2) - (0.3 + 0.4 * h);
                                float oil = step(h.x, 0.16) * (1.0 - smoothstep(0.03, 0.07 + 0.12 * h.y, length(from) + (d.g - 0.5) * 0.12)) * (1.0 - far);
                                asphalt *= 1.0 - 0.6 * oil;
                                tar.w = mix(tar.w, 0.4, oil);
                            }
                            float faded = texture2D(uDetail, p.xz / 37.0 + 0.61).a;
                            // Sun-bleached: grey overall, paler in big patches.
                            asphalt *= 1.55;
                            asphalt = mix(asphalt, ${vec3(RoadColors.asphalt)} * 2.6 * (0.85 + 0.3 * d.r), smoothstep(0.42, 0.68, faded) * 0.85);
                            // Crumbling edges: the verge eats into the road along a ragged line.
                            float ragged = (texture2D(uDetail, p.xz / 4.0 + 0.3).g - 0.5) * 2.6 + (macro.b - 0.5) * 2.0;
                            float crumble = smoothstep(hw - 1.7, hw - 0.1, roadDist + ragged);
                            paved *= 1.0 - 0.85 * crumble;
                            // Dust and dead leaves, more towards the edges.
                            float dust = smoothstep(0.55, 0.78, texture2D(uDetail, p.xz / 9.0 + 0.17).g) * (0.3 + 0.5 * smoothstep(hw * 0.4, hw, roadDist));
                            asphalt = mix(asphalt, uTrail * 0.55, dust * 0.6);
                            // Potholes: clustered, dark and muddy inside, a lighter broken rim.
                            float ph = texture2D(uDetail, p.xz / 7.0 + 0.43).a + (macro.a - 0.5) * 0.5;
                            float hole = smoothstep(0.64, 0.68, ph);
                            float rim = smoothstep(0.6, 0.64, ph) * (1.0 - hole);
                            asphalt = mix(asphalt, asphalt * 1.6, rim * 0.6);
                            asphalt = mix(asphalt, uMud * 0.55, hole);
                            // Cracks: thin lines along noise contours, two scales; weeds grow in some.
                            float c1 = texture2D(uDetail, p.xz / 11.0 + 0.27).g;
                            float c2 = texture2D(uDetail, p.xz / 4.3 + 0.71).r;
                            float crack = max(
                                1.0 - smoothstep(0.0, 0.009 + fwidth(c1) * 1.2, abs(c1 - 0.5)),
                                (1.0 - smoothstep(0.0, 0.007 + fwidth(c2) * 1.2, abs(c2 - 0.5))) * 0.8);
                            // Only in stretches of badly broken road, not an even web everywhere.
                            float broken = smoothstep(0.44, 0.6, texture2D(uDetail, p.xz / 29.0 + 0.83).g + (macro.r - 0.5) * 0.4);
                            crack *= broken * (1.0 - far) * mix(1.0, 0.5, uGroundOn); // (the scan has its own fine wear)
                            vec3 crackCol = mix(vec3(0.012), grassHere * 0.7, smoothstep(0.55, 0.7, d.r));
                            asphalt = mix(asphalt, crackCol, crack * 0.85);
                            // Paint: worn thin, gone in stretches, never over holes and cracks.
                            paint = (0.25 + 0.4 * smoothstep(0.3, 0.7, d.g)) * smoothstep(0.44, 0.54, texture2D(uDetail, p.xz / 19.0 + 0.09).b + (d.r - 0.5) * 0.25)
                                  * (1.0 - hole) * (1.0 - crack) * (1.0 - dust * 0.7);
                            gSurface = mix(gSurface, tar, paved);
                        }
                        col = mix(col, asphalt, paved);
                        float dash = smoothstep(-0.08, 0.08, vRoadInfo.w);
                        float line = 0.0;
                        // Two-lane road: dashed yellow centre.
                        float centre = (1.0 - smoothstep(0.055, 0.12, roadDist)) * dash * (1.0 - highway) * (1.0 - street);
                        // Highway: two solid yellow lines either side of the centre.
                        float doubleYellow = smoothstep(0.1, 0.16, roadDist) * (1.0 - smoothstep(0.3, 0.36, roadDist)) * highway;
                        col = mix(col, ${vec3(RoadColors.yellow)}, max(centre, doubleYellow) * paved * paint * ${RoadPaint.yellow});
                        // White: the street's dashed centre, the highway's lane dashes, and edge lines (not on streets).
                        float lane = abs(roadDist - hw * 0.47);
                        line = max(line, (1.0 - smoothstep(0.07, 0.13, lane)) * dash * highway);
                        line = max(line, (1.0 - smoothstep(0.05, 0.1, roadDist)) * dash * street * 0.7);
                        float edge = hw - 0.85;
                        line = max(line, smoothstep(edge - 0.2, edge, roadDist) * (1.0 - smoothstep(edge + 0.2, edge + 0.44, roadDist)) * (1.0 - street));
                        col = mix(col, ${vec3(RoadColors.white)}, line * paved * paint * ${RoadPaint.white});
                        // Water. The ground darkens and shines when it's wet; puddles stand in the low spots
                        // of flat roads (a few never dry out) and, in the rain, of bare earth.
                        if (uGroundOn > 0.5) {
                            float soak = uWet * (1.0 - 0.5 * w.x * (1.0 - paved));
                            float low = texture2D(uDetail, p.xz / 27.0 + 0.19).a * 0.84 + texture2D(uDetail, p.xz / 7.7 + 0.53).a * 0.16
                                + 0.05 * smoothstep(hw * 0.5, hw * 0.95, roadDist) * paved;
                            float level = mix(0.6, 0.52, uWet);
                            float where = max(paved, uWet * (w.y + w.w)) * smoothstep(0.985, 0.996, normalize(vTerrainNormal).y);
                            float damp = smoothstep(level - 0.07, level, low) * where;
                            gPuddle = smoothstep(level, level + 0.018, low) * where;
                            col *= 1.0 - 0.45 * max(soak, damp);
                            gSurface.w = mix(gSurface.w, 0.42, max(soak * 0.8, damp * 0.6));
                            col = mix(col, col * 0.4, gPuddle);
                            gSurface = mix(gSurface, vec4(0.0, 0.0, 0.0, 0.05), gPuddle);
                        }
                        diffuseColor.rgb = col;
                    }`)
                // Not see-through: above 1 it tells the output pass how much of a mirror this is.
                .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n gl_FragColor.a = 1.0 + gPuddle;')
                .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gSurface.w;')
                .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                    normal = normalize(normal + (viewMatrix * vec4(gSurface.xyz, 0.0)).xyz);`);
        };
    }

    /** How wet the ground is (0..1, Weather.wetness). */
    setWet(wet: number): void { this.uniforms.uWet.value = wet; }

    /** Scanned ground textures on or off (a uniform: no shader rebuild). Loaded the first time they're wanted. */
    setDetail(on: boolean, size = 1024, reach = Infinity): void {
        this.detail = on;
        this.uniforms.uGroundReach.value = Math.min(reach, 1e6);
        this.uniforms.uGroundOn.value = on && this.loaded ? 1 : 0;
        if (!on || this.loading) return;
        this.loading = true;
        loadGround(size).then((g) => {
            if (this.disposed) { g.color.dispose(); g.normal.dispose(); return; }
            const u = this.uniforms;
            u.uGroundColor.value?.dispose();
            u.uGroundNormal.value?.dispose();
            u.uGroundColor.value = g.color;
            u.uGroundNormal.value = g.normal;
            u.uGroundMean.value = g.means;
            this.loaded = true;
            u.uGroundOn.value = this.detail ? 1 : 0;
        }).catch((err) => console.warn('Ground textures failed to load; using the plain ground:', err));
    }
    private detail = false;
    private loading = false;
    private loaded = false;
    private disposed = false;

    /** The tunnel bores near the camera (render space), nearest first. Extra ones are ignored. */
    setTunnels(list: readonly ShaderTunnel[]): void {
        const n = Math.min(MAX_SHADER_TUNNELS, list.length);
        this.uniforms.uTunnelCount.value = n;
        for (let i = 0; i < n; i++) {
            const t = list[i];
            this.uniforms.uTunnelA.value[i].set(t.ax, t.ay, t.az, t.length);
            this.uniforms.uTunnelB.value[i].set(t.dx, t.dz, t.by, 0);
            this.uniforms.uTunnelC.value[i].set(t.uStart, t.uEnd);
        }
    }

    /** Keep texture coordinates continuous across floating-origin shifts. */
    setOriginOffset(offsetX: number, offsetZ: number): void {
        this.uniforms.uTexOffset.value.set(mod(offsetX, WRAP), mod(offsetZ, WRAP));
    }

    dispose(): void {
        this.material.dispose();
        this.disposed = true;
        this.uniforms.uDetail.value?.dispose();
        this.uniforms.uGroundColor.value?.dispose();
        this.uniforms.uGroundNormal.value?.dispose();
    }
}

function mod(a: number, n: number): number {
    return ((a % n) + n) % n;
}

/**
 * Seamlessly tiling, soft "painterly" detail texture made with 4D noise on a torus
 * (u and v each wrap around a circle, so opposite edges match).
 *   R grass: soft clumps   G dirt: mottled with a few pebbles   B rock: soft strata   A mud: smooth blotches
 */
function makeDetailTexture(size: number): THREE.DataTexture {
    const noise = createNoise4D(alea('terrain-detail-v2'));
    const data = new Uint8Array(size * size * 4);
    const fbm = (u: number, v: number, freq: number, octaves: number, salt: number) => {
        let sum = 0, amp = 1, norm = 0, f = freq;
        for (let o = 0; o < octaves; o++) {
            const a = u * Math.PI * 2, b = v * Math.PI * 2;
            const r = f / (Math.PI * 2);
            sum += noise(Math.cos(a) * r + salt, Math.sin(a) * r, Math.cos(b) * r, Math.sin(b) * r + salt) * amp;
            norm += amp; amp *= 0.5; f *= 2;
        }
        return sum / norm; // −1..1
    };
    const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const u = x / size, v = y / size;
            const grass = 0.5 + 0.38 * fbm(u, v, 5, 3, 1.7) + 0.12 * fbm(u, v, 22, 2, 2.9);
            const pebble = smooth(0.55, 0.75, fbm(u, v, 30, 2, 5.1));
            const dirt = 0.5 + 0.3 * fbm(u, v, 4, 3, 3.3) - 0.18 * pebble;
            const strata = 0.5 + 0.5 * Math.sin((v + 0.15 * fbm(u, v, 3, 2, 7.7)) * Math.PI * 2 * 6);
            const rock = 0.45 + 0.25 * strata + 0.25 * fbm(u, v, 6, 3, 9.2);
            const mud = 0.5 + 0.35 * fbm(u, v, 3, 2, 12.4);
            const i = (y * size + x) * 4;
            data[i] = clampByte(grass);
            data[i + 1] = clampByte(dirt);
            data[i + 2] = clampByte(rock);
            data[i + 3] = clampByte(mud);
        }
    }
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
}

function clampByte(x: number): number {
    return Math.max(0, Math.min(255, Math.round(x * 255)));
}

# Wildlands — Settlements & Roads Plan

Make the world worth exploring: a real road hierarchy (lanes, highways), house colonies of
10–20 homes, and later towns and a few cities. Everything stays a pure function of the seed, so
multiplayer still only sends the seed, and none of today's terrain code has to be rewritten.

---

## 1. Decisions (defaults; change any of them here)

| Question | Decision | Why |
|---|---|---|
| How it plugs in | **A new overlay layer** (`src/world/settlements/`), applied inside `TerrainGenerator.sample()` the way tunnels already are (`carveTunnels`) | Tunnels prove the pattern: precomputed shapes per cell, a bounding-box check per sample, then flatten, clear and `pave()`. The base terrain stays as it is. |
| Existing roads | **Keep them** as the 2-lane country roads; keep dirt trails as they are | They already look good and tunnels depend on them. New road types are added *around* them. |
| Road types | **Highway** (4 lanes) → **2-lane** (today's paved roads) → **1-lane** (settlement access) → **streets** (inside settlements) → **dirt trails** (today) | Five levels give the "where am I going" feeling without a full road graph for the whole world. |
| Where things go | **Regions** of 2048 m. Each may hold one settlement site: none / farm / colony / town; a **city** is rare (about 1 region in 25) and needs flat ground | Same idea as `HouseConfig.cellSize` and `TunnelConfig.cellSize`, at a bigger scale. |
| Highways | Link **neighbouring towns and cities**. Each highway depends only on its two end sites, so any chunk can work it out alone | No global road graph, so the world stays endless and streamable. |
| Ground under settlements | **Flattened to a pad** (one height per settlement, blended out at the edge) | Buildings never float or sink, and streets are drivable. |
| Turning it on | `WorldConfig.settlements` flag + **`worldVersion`** number | With the flag off, the world must be **byte-identical** to today's (a test checks this). |
| Old saves / co-op worlds | Saved with `worldVersion: 1` → loaded with settlements **off** | A saved run never wakes up inside a building. |
| Multiplayer | `worldVersion` goes in `MatchInfo`; **bump `PROTOCOL_VERSION`** | Two players on different world versions would see different worlds, with no error to warn them. |
| Assets | Sketchfab, **CC0 or CC-BY only**, credited in `Credits.ts`; prefer **modular kits** over one-off buildings | CC-BY must be credited. Kits give many buildings from a few models. |

---

## 2. How it fits the current code

In our favour:
- **Everything is `(seed, x, z)` → result.** `TerrainGenerator` is the single source of truth, and the
  worker, the colliders, houses and vegetation all ask it the same questions.
- **Tunnels are an overlay already**: `cellTunnels()` precomputes per cell (cached), and
  `carveTunnels()` changes `height`, `trail` (keeps trees/houses away) and paints a road with `pave()`.
  Settlements reuse exactly these three levers.
- **Road painting is a shader**: `TerrainSample.road`, `roadDistance`, `roadPhase*`, `roadTangent*`
  feed `TerrainMaterial`. New road types only need one or two more fields (lane count, marking style).
- **Houses** (`HousePlacement.ts` / `Houses.ts`) already do seeded spots, instanced drawing and colliders.
  They grow into a general `Buildings` system.

Watch out for:
- **`sample()` is hot.** It runs for every vertex of every chunk (64×64 near the car) on the worker,
  plus physics and placement. The overlay must reject quickly: one region lookup, then a bounding-box
  test, and do nothing in the 95% of the world without settlements.
- **Two threads, two caches.** The worker and the main thread each build their own region cache.
  That's fine because both are pure, but the cache must be bounded (an LRU like the tunnel cells).
- **Order of overlays matters.** Base terrain → paved roads → **settlements** → tunnels → lakes.
  Highways must not end in a lake; tunnels must not cut through a town.
- **`HousePlacement` lonely farms** must not land inside a settlement pad: they ask the overlay first.
- **Zombies steer around trees** with `TreeField`. Buildings need the same lookup (`BuildingField`),
  or the horde walks through walls.

---

## 3. Architecture

```
TerrainGenerator.sample(x, z)
  ├─ base terrain, trails, today's paved roads          (unchanged)
  ├─ settlements.apply(x, z, out)                        NEW
  │     region = regionAt(x, z)            ← cached, pure, per 2048 m cell
  │     ├─ highways near (x, z)?  → flatten bed, pave(4 lanes)
  │     ├─ access road?           → pave(1 lane)
  │     └─ inside a pad?          → flatten to pad height, streets → pave(street), trail = 1 on plots
  ├─ carveTunnels                                        (unchanged)
  └─ lakes                                               (unchanged)
```

### New code
| File | Role |
|---|---|
| `world/settlements/Regions.ts` | Pure: region → site (type, centre, radius, pad height) from seed + terrain checks (flat enough, no lake, not in mountains). |
| `world/settlements/RoadNet.ts` | Pure: highway and access-road polylines (sampled every ~20 m), each with a bounding box. A small grid per region for "segments near (x, z)". |
| `world/settlements/Layout.ts` | Pure: a settlement's streets and plots. Colony = one access road + loop or cul-de-sac with plots on both sides. Town/city = a rotated grid of blocks, avenues, plots. |
| `world/settlements/Settlements.ts` | The overlay: `apply(x, z, out)` and queries (`buildingsInChunk`, `isInsidePad`). |
| `world/Buildings.ts` | Grown from `Houses.ts`: instanced models per type, box colliders within the collider ring, cheap far LOD. |
| `world/BuildingField.ts` | Nearby-building obstacles for zombie steering (like `TreeField`). |
| `tools/worldmap.html` (dev only) | **Top-down 2D map of a seed**: roads by type, pads, plots, buildings. The main bug-catching tool. |

### Road data sent to the shader
`TerrainSample` gains `roadKind` (0 trail, 1 street, 2 one-lane, 3 two-lane, 4 highway). The shader picks
width and markings from it: no line / dashed centre / double solid + lane dashes. `pave()` already
chooses "the road that covers most", so overlaps (junctions) keep working.

---

## 4. Avoiding bugs

1. **Flag off = no change.** A test samples a grid of points for a few seeds and compares
   height/surface/road with settlements off against today's values (a stored snapshot).
2. **Determinism.** The same seed gives the same regions, roads and buildings, whichever chunk asks first
   and whether the worker or the main thread asks (as `World.test.ts` does for tunnels).
3. **Seams.** A point near a region edge gives the same answer from both sides. Highways belong to the
   pair of regions, never to one.
4. **Invariants as tests**, for many seeds:
   no building on a road or overlapping another building; no settlement in a lake; highway grade ≤ 8%
   (or it becomes a tunnel/cut); every colony connects to a road; the spawn point is never inside a building.
5. **Speed budget.** A benchmark test: `sample()` with settlements on stays within ~10% of today's time
   outside settlements.
6. **Look at it.** The 2D world map shows 10 km × 10 km of a seed in a second. Most layout bugs are
   obvious there long before you drive to them.

---

## 5. Milestones

Each milestone is playable and can ship alone.

### W0: Plumbing (no visible change)
Flag, `worldVersion` in saves and `MatchInfo`, an empty overlay hooked into `sample()`, the "flag off =
identical" test, the 2D world map tool.

### W1: Road hierarchy
`roadKind` in the sample and the shader (widths and markings). Highways between region sites
(sites only, no buildings yet). 1-lane access roads from a site to the nearest paved road
(`nearestRoad` already exists).

### W2: Colonies
10–20 houses on a flattened pad: access road, a loop or cul-de-sac, plots facing the street, fences.
Uses the 4 house models we already have. Lonely farms stay out of pads.

### W3: Buildings system
`Houses.ts` → `Buildings.ts`: more model types, far LOD, colliders only near the car, `BuildingField` for zombies.
Asset pipeline for Sketchfab models (decimate, merge, texture size, as `scripts/build-props.mjs` does).

### W4: Towns, then a city
Grid layout, downtown → suburbs by distance from the centre, a highway through it.
A town (~50 buildings) first; a city (~200+) only once performance is measured.

### W5: Life in settlements
More zombies in towns, loot and fuel stations, street lights at night, wrecked cars, signs pointing to
the next town (makes exploring feel purposeful).

---

## 6. Risks

| Risk | Mitigation |
|---|---|
| `sample()` gets slow and chunks stream in late | Fast rejects, per-region cache, benchmark test; profile before W4. |
| Too many draw calls / triangles in a city | Instancing per model, modular kits, far LOD or boxes past ~300 m, a triangle budget per building (house ≤ 5k, block ≤ 10k). |
| Colliders: hundreds of buildings | Boxes only, only within the collider ring (as trees do). |
| Highways over steep mountains | Route along low noise; past the max grade, hand the stretch to the tunnel builder or drop the highway. |
| Old saves and mixed-version rooms | `worldVersion` in saves and `MatchInfo`, protocol bump. |
| Sketchfab licences | CC0 / CC-BY only, credit each, keep the source link in `Credits.ts`. |

---

## 7. Open questions

- Is it fine that **new** worlds look different from today's for the same seed? (Default: yes, behind `worldVersion: 2`.)
- How often should cities appear? (Default: ~1 per 25 regions, so roughly one every 10 km.)
- Should highways allow higher speed / a speed bonus, or only look different?

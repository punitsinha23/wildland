# Wildlands — Implementation Plan

Browser-based third-person open-world off-road **survival** driving game: drive a procedurally generated wilderness, scavenge fuel to keep going, and run down zombies to earn coins for upgrades. Single-player first; co-op multiplayer is the final milestone.

> **Current direction (M11, Dec 2026):** the game is moving from a low-poly driving game to a darker, scarier **survival** game. You can leave the car on foot in first person, you have your own health, and a wrecked car means finding another one. See *Milestone 11*. Everything must still run on phones.
Stack: TypeScript · Three.js · Rapier (`@dimforge/rapier3d-compat`) · Vite · static deploy on Vercel.

---

## 0. Feasibility Summary

**Verdict: feasible.** Every piece of the spec has been done in the browser before, and the stack fits the job.

| Area | Difficulty | Notes |
|---|---|---|
| Vite + TS + Three.js setup | Easy | An afternoon. |
| Raycast vehicle (4 wheels, springs, grip) | Medium | Code is ~300–500 lines. **Tuning the feel takes the most time.** |
| Seeded noise terrain + chunks | Medium | Standard technique (fBm + ridged noise). |
| Streaming without stutter | Medium–Hard | Needs a Web Worker for generation and spreading collider creation over several frames. |
| Floating origin | Medium | Needed: Rapier and the GPU both use 32-bit floats, so things start to jitter past ~5–10 km. |
| "Realistic" visuals on integrated GPU | Hard | Ryzen 3 5300U (Vega 6) will manage about 720p at 30–60 FPS with careful budgets. Aim for **stylised-realistic**, not AAA. |
| Day/night, weather, audio, menus | Easy–Medium | Mostly content work. |
| Fuel / pickups / coins | Easy | Seeded per-chunk placement, same as vegetation. |
| Zombie hordes (100+) on integrated GPU | Medium–Hard | Needs pooling, instanced rendering, no physics body per zombie, and lower AI update rates far away. |
| Multiplayer | Hard | Needs a separate game server (Vercel is static). Seed-based world keeps the traffic small. |

**Main risks and how we handle them**
1. *Vehicle feel never gets good* → build a debug tuning panel early (lil-gui) and keep all handling constants in one config file.
2. *Frame hitches when chunks load* → generate heights in a worker, create at most 1 Rapier heightfield collider per frame, and only give colliders to chunks near the car.
3. *GPU too slow* → pixel ratio 1, one shadow-casting light with a small, tight shadow frustum, instanced vegetation with distance culling, quality presets from day one.
4. *Scope creep* → follow the milestone order strictly; no infinite world until driving is fun (Principle 9).

---

## 1. Key Technical Decisions

| Decision | Choice | Why |
|---|---|---|
| Rapier package | `@dimforge/rapier3d-compat` | WASM is embedded in the package, so Vite needs no plugin. Call `await RAPIER.init()` once at startup. |
| Vehicle model | **Custom raycast vehicle** on a single Rapier rigid body (chassis). Wheels are visual only. | This is what the spec asks for, and it gives full control over arcade handling. Rapier's built-in `DynamicRayCastVehicleController` stays available as a fallback/reference. |
| Physics step | Fixed 60 Hz with an accumulator; render interpolates between steps | Same behaviour at any frame rate. |
| Terrain collision | Rapier `heightfield` collider per chunk, only within ~1 chunk ring of the car | Much cheaper than trimeshes; distant chunks don't need collision. |
| Terrain source of truth | One pure function `height(x, z, seed)` | Rendering, physics, vegetation placement and camera collision all sample it, so they always agree and chunk edges always line up. |
| Noise | `simplex-noise` + `alea` (seeded PRNG), or a small hand-written simplex | Deterministic per seed. |
| Terrain shading | `MeshStandardMaterial` + `onBeforeCompile` to blend grass/dirt/rock/mud by slope, height and a noise mask | Keeps Three.js lighting, fog and shadows working with very little shader code. |
| Vegetation | `InstancedMesh` per chunk per type, positions from a hash of (chunk, seed) | One draw call per type per chunk, and the same trees appear every visit. |
| Sky | `three/examples/jsm/objects/Sky` + `HemisphereLight` + `DirectionalLight` + `FogExp2` | Cheap, looks natural, and fog hides chunk pop-in. |
| UI | Plain DOM/CSS overlay (no framework) | Light; easy to swap for a framework later. |
| Dev tooling | `lil-gui` (tuning), `stats.js` (FPS), ESLint + Prettier, Vitest for pure logic (noise, chunk math) | |

---

## 2. Project Structure (spec structure with a few additions)

```text
wildlands/
├── public/{models,textures}/...
├── src/
│   ├── main.ts                    # bootstrap: Rapier init → Game
│   ├── config/
│   │   ├── VehicleConfig.ts       # every handling constant in one place
│   │   ├── WorldConfig.ts         # seed, chunk size, view distance
│   │   └── Settings.ts            # quality presets, saved to localStorage
│   ├── core/
│   │   ├── Game.ts                # owns the systems, runs the main loop
│   │   ├── Renderer.ts
│   │   ├── Scene.ts
│   │   ├── Time.ts                # fixed-step accumulator + interpolation alpha
│   │   ├── FloatingOrigin.ts      # NEW: shifts world back to origin
│   │   └── Debug.ts               # NEW: lil-gui + stats
│   ├── physics/
│   │   └── PhysicsWorld.ts        # NEW: wraps the Rapier world, raycast helpers
│   ├── vehicle/
│   │   ├── Vehicle.ts             # visual model + glue
│   │   ├── VehiclePhysics.ts      # engine, brakes, grip, anti-roll
│   │   ├── Suspension.ts          # per-wheel raycast spring/damper
│   │   └── VehicleController.ts   # input → throttle/steer/brake (with smoothing)
│   ├── world/
│   │   ├── World.ts
│   │   ├── Noise.ts
│   │   ├── TerrainGenerator.ts    # height(x,z) + biome/material masks
│   │   ├── TerrainWorker.ts       # NEW: builds chunk height arrays off the main thread
│   │   ├── ChunkManager.ts        # load/unload, LOD, collider budget
│   │   ├── TerrainMaterial.ts     # NEW: slope/height material blending
│   │   └── Vegetation.ts
│   ├── camera/FollowCamera.ts
│   ├── input/InputManager.ts      # key map, ready for rebinding/gamepad
│   ├── environment/{Sky.ts,Lighting.ts,DayNight.ts,Weather.ts}
│   ├── audio/AudioManager.ts      # Milestone 5
│   ├── gameplay/                  # Milestones 6–8
│   │   ├── Fuel.ts                # tank, burn rate, out-of-fuel
│   │   ├── Health.ts              # vehicle damage
│   │   ├── Pickups.ts             # seeded fuel / repair / coin pickups
│   │   ├── RunStats.ts            # distance, kills, coins, time
│   │   ├── Progression.ts         # coins, upgrades (UpgradeConfig)
│   │   └── zombies/{ZombieManager.ts,ZombieAI.ts,ZombieRenderer.ts}
│   └── ui/{HUD.ts,MainMenu.ts,PauseMenu.ts,SettingsMenu.ts,GameOver.ts,Garage.ts}
├── index.html
├── package.json
├── tsconfig.json
└── vite.config.ts
```

**Architecture rules**
- Systems communicate through `Game` and plain data (e.g. `VehicleState`), not by reaching into each other.
- Input produces an abstract `ControlState { throttle, brake, steer, handbrake, boost }`. Later a network or AI driver can produce the same object, which keeps multiplayer possible.
- World generation is pure and seed-driven, so any client can rebuild the same world from the seed.

---

## 3. Milestones

Each milestone ends with a playable build and a manual test checklist. Don't start the next one until the current one passes.

### Milestone 0 — Project Setup (½ day)
- [ ] `npm create vite@latest . -- --template vanilla-ts`
- [ ] `npm i three @dimforge/rapier3d-compat simplex-noise alea`
- [ ] `npm i -D @types/three lil-gui stats.js vitest eslint prettier`
- [ ] Strict `tsconfig`, path alias `@/` → `src/`
- [ ] Folder skeleton from §2; `main.ts` awaits `RAPIER.init()` and starts `Game`
- [ ] Game loop with `Time.ts` fixed step (1/60 s, max 5 substeps per frame)
- [ ] Vercel: build `npm run build`, output `dist/`

**Done when:** `npm run dev` shows a spinning cube with an FPS counter, and `npm run build` succeeds.

### Milestone 1 — Basic Driving Prototype (3–5 days)
- [ ] Renderer: antialias off by default, `pixelRatio = 1`, ACES tone mapping, sRGB output
- [ ] Sky shader, sun `DirectionalLight` (casts shadows), `HemisphereLight`, fog
- [ ] **Single** fixed terrain patch (e.g. 512 m × 512 m) from `height(x,z)` using 2–3 noise octaves; mesh + Rapier heightfield
- [ ] Placeholder SUV: box chassis + 4 cylinder wheels (~1800 kg, ~4.5 m × 2 m)
- [ ] `InputManager` with WASD / Space / Shift / R / C
- [ ] First raycast vehicle: 4 down-rays, spring force, engine force on rear (later all) wheels, simple sideways grip
- [ ] `FollowCamera`: spring-damped follow behind the car, looks slightly ahead
- [ ] R = reset: put the car upright above the terrain at its current position
- [ ] Debug panel to tune spring, damping, grip, engine power live

**Done when:** you can drive around the hills, the car doesn't fall through the ground, and the camera follows smoothly.

### Milestone 2 — Vehicle Physics (1–2 weeks; the most important milestone)
Per-wheel physics step (in `Suspension.ts` / `VehiclePhysics.ts`):
1. Cast a ray from the wheel mount along the chassis' down axis, length = rest length + wheel radius.
2. Compression → spring force `k·x` plus damper `c·v` along the hit normal; apply it at the wheel position.
3. Find the contact patch's local forward/side velocity.
4. Longitudinal force: engine torque from a simple torque curve × gear ratio, or brake force opposing wheel velocity.
5. Lateral force: `-sideVelocity · gripCoefficient`, capped by `μ · normalLoad` (friction circle). Lowering rear μ with the handbrake gives drifting.
6. Spin wheel meshes from ground speed; move them to match suspension travel; steer front wheels (with speed-sensitive steering).

Extras:
- [ ] Anti-roll bars (force from the left/right compression difference)
- [ ] Mild downforce and angular damping in the air for controllable jumps; small air-steering torque (arcade)
- [ ] Per-surface friction (grass/dirt/rock/mud) read from the terrain material mask
- [ ] Boost (Shift): temporary extra engine force
- [ ] Automatic flip recovery hint, or auto-reset if upside-down for over 3 s
- [ ] Center of mass lowered below the chassis box for stability
- [ ] Chassis collider = convex hull/box with low friction, so body hits slide instead of sticking

Test checklist: climbs 30° slopes, slides on 45°+, lands a 10 m drop without bouncing wildly, handbrake turn drifts, doesn't flip on every small bump, reverse works, stops on a hill with the brake held.

**Done when:** a friend finds it fun to drive for 10 minutes.

### Milestone 3 — Procedural Open World (1–2 weeks)
**Terrain function** (`TerrainGenerator.ts`):
```
base     = fbm(x,z, 5 octaves, freq 1/800)           // rolling hills
mountain = ridged(x,z, 5 octaves, freq 1/2500)       // peaks and ridges
mask     = smoothstep(0.4, 0.7, fbm(x,z, freq 1/6000)) // where mountains appear
valleys  = carve with a low-frequency |noise| → river-valley shapes
height   = base*60 + mountain*mask*450 - valleys*80
```
Use domain warping (offset x,z by another noise) for more natural shapes. Also output a **trail mask** (constant ~7 m wide: width comes from the estimated distance to the noise's zero line, so it never gets narrower than the truck; the ground is cleared over a further 14 m verge so the sides are gentle slopes, not banks) (thin lines along a low-frequency noise contour, flattened and dirt-textured) so natural driving paths appear.

**Chunks** (`ChunkManager.ts`):
- Chunk size 128 m. Grid resolution by LOD: 64 / 32 / 16 / 8 segments.
- Visible radius ~6 chunks (≈ 800 m) on medium; fog ends just before the edge.
- Collision radius: 3×3 chunks around the car (heightfield colliders).
- Skirts (extra downward strip on each chunk edge) hide cracks between LOD levels.
- Load queue sorted by distance; the worker returns `Float32Array` heights (transferable); main thread builds at most N geometries + 1 collider per frame.
- Unload: `geometry.dispose()`, remove collider, give instance buffers back to a pool.
- Normals computed from the height function (not per chunk), so lighting has no seams.

**Floating origin** (`FloatingOrigin.ts`):
- When the car is more than 1024 m from the origin, shift everything by the car's offset: chunk meshes, the Rapier bodies (`setTranslation`), camera and lights. Keep a 64-bit `worldOffset` (JS numbers) for terrain sampling and coordinates.

Tests (Vitest): height is the same at shared chunk edges; same seed gives the same world; a different seed gives a different world.

**Done when:** you can drive 20 km in a straight line with no seams, jitter or big stutters, and memory stays flat (check in DevTools).

### Milestone 4 — Environment & Graphics (1–2 weeks)
- [ ] Terrain material: 4 tiling textures (grass, dirt, rock, mud), 512–1024 px, as KTX2/Basis or WebP; blend by slope/height/noise/trail mask; triplanar mapping only on steep rock
- [ ] Trees: 2–3 low-poly conifer/broadleaf models, `InstancedMesh`, culled per chunk; billboard impostors beyond ~300 m (Medium/High)
- [ ] Rocks: 3 instanced variants; large ones get simple colliders when near the car
- [ ] Grass: instanced blade clumps only within ~60 m, with a vertex-shader wind sway, density from the quality setting
- [ ] Shadows: one 2048 (High) / 1024 (Low) shadow map whose frustum follows the car (~80 m box); vegetation casts shadows only on High
- [ ] Day/night: sun angle drives the Sky shader, light colour and intensity, and fog colour; time-scale setting
- [ ] Weather (stretch): rain particles (instanced points), darker fog, lower tire grip when wet
- [ ] Dust/dirt particles from wheels when sliding

**Done when:** screenshots look like a natural mountain landscape at 30+ FPS on the target laptop (Medium preset).

### Milestone 5 — Game Shell (1 week)
The frame every later feature plugs into. No new gameplay yet.
- [x] Game state machine in `Game`: `menu → loading → playing ⇄ paused → gameOver → menu`. While paused, render but don't step physics or the game clock, and suspend audio
- [x] Main menu (Play, Settings, seed input), loading screen until the chunks and colliders around the spawn point are ready
- [x] Pause menu (Esc): Resume, Settings, Quit to menu
- [x] HUD (`src/ui/HUD.ts`) with slots for everything the game loop will need: speed (km/h), gear, compass, **fuel gauge, vehicle health bar, coin counter**, a small message/toast line. FPS and coordinates on Debug only. Update the DOM at most ~10×/s
- [x] Game-over screen (reason, distance driven, coins, kills) and Restart; the reasons arrive in M6/M7
- [x] Settings menu (moves the player-facing options out of lil-gui): quality preset, render distance, shadows, vegetation density, resolution scale, invert camera, key rebinding, volume sliders
- [x] Camera modes (C): chase / far chase / hood; mouse-drag orbit in any mode
- [x] Camera collision: sample the terrain along the line from the car to the camera and pull the camera in or up when a hill blocks the view
- [x] Remaining audio: tire skid, landing thud, wind; master / engine / effects volumes
- [x] Save settings + seed to `localStorage` through a `SaveService` interface (see §6)

**Done when:** someone can open the URL, start a run, pause, change settings, quit and restart without instructions.

### Milestone 6 — Fuel & Survival Loop (1 week)
The first real game: keep moving or die.
- [x] Fuel (`gameplay/run/Survival.ts`): tank capacity and burn rate in `VehicleConfig` (~6½ min at full throttle). Burn grows with throttle and boost, plus a small idle burn. At 0 the engine force drops to 0, and the run ends a few seconds after the car stops
- [x] Fuel pickups (jerry cans): placed per chunk from a hash of (chunk, seed), like vegetation, so the same world has the same cans. Rarer the further you get from spawn. Each can lives in an "already collected" set keyed by its id, so unloading and reloading a chunk doesn't respawn it during the run
- [x] Pickup = distance check against the car (no physics body needed); glow/bob animation so cans can be found at dusk; sound + HUD toast
- [x] Vehicle health: damage from hard landings and high-speed impacts (use the impulse/velocity change you already read for the landing thud). 0 health → game over
- [x] Repair kits: rarer pickup, same system as fuel
- [x] `gameplay/Pickups.ts` is generic (`type`, `position`, `id`) so coins and later items reuse it
- [x] Low-fuel warning (HUD flash + sound); a far-off fuel can shows as a compass marker when fuel < 25%
- [x] Inventory: a pickup you can't use right now (tank/health ≥ 95%) is carried (max 3 each); keys 1 / 2 use them, a carried can is poured in automatically when the tank drops below 15%, and a carried kit is used automatically only when the truck would be wrecked
- [x] Damage is per crash and based on speed lost, kept minimal since zombies are the real danger (tree at 50 km/h ≈ 1%, 100 km/h ≈ 4%, one hit max 8%)

Model note: pickups use a built-in jerry can / toolbox until a model file is set in `GameplayConfig.pickups.fuelModel` / `repairModel` (any glTF/GLB, auto-scaled).

**Done when:** a run has tension. You can run out of fuel, and finding a can feels like relief.

### Milestone 7 — Zombies (1–2 weeks)
Uses the rigged zombie pack (idle, walk, run, attack, two falls), baked for GPU instancing.
- [x] `gameplay/zombies/ZombieManager.ts`: a fixed-size **pool** (e.g. 60–120 max on Medium). Never create or dispose zombies during play
- [x] Spawning: in a ring 40–120 m around the car, outside the camera view, on walkable slopes only. Density goes up at night and the longer the run lasts
- [x] Despawn zombies that fall > 200 m behind, and return them to the pool
- [x] AI (plain state machine, no navmesh): idle/wander → notice (further at night) → chase → attack; movement follows `height(x,z)`; far zombies update every 4th frame
- [x] Zombies steer around trees (`world/TreeField.ts`: the same seeded placement as the visible trees, one 10 m spatial grid around the truck; `ZombieManager` slides the chase heading along the trunk tangent and pushes the body out if it still clips one). Walkers/ runners/ crawlers all avoid them; the test walks a walker past a trunk for 20 s and checks it never passes through
- [x] No Rapier body per zombie. Hits are a cheap check of car-box vs zombie-capsule each physics step
- [x] Car hits zombie: speed above a threshold kills it (ragdoll-lite: fling + fade, or a simple death anim later), costs a little vehicle health and slows the car. Below the threshold the zombie clings and does damage over time until shaken off
- [x] Each kill drops **coins** (pickup from M6) + chance of fuel
- [x] Rendering: one `InstancedMesh` for capsules now. When real models arrive: GPU-skinned instancing or a small number of `SkinnedMesh` close by + baked vertex-animation instancing far away (decide when the asset is ready)
- [x] Hit splat + coin sounds (synthesised)
- [x] Blood (`BloodFX.ts`, 3 draw calls): droplet spray + red mist + gore chunks on a kill, pools where it's hit and lands, smears where bodies slide, bloody tyre tracks for 30 m
- [x] Day vs night: by day a few stragglers (4) that notice you only close up (14 m), jog after you and give up after ~7 s; at night the horde (30 within 120 m of the truck, +2 per minute survived, max 45) notices you from 85 m, sprints, never gives up, and one sighting pulls in every zombie within 45 m. Night zombies spawn twice as fast
- [x] At most 12 zombies hang on at once (the rest crowd and block): all 12 on one side roll a truck that sits still; split round it they can't
- [x] Horde physics (`HordePhysics.ts`): zombies hanging on drag the truck (≈20 stall it), shove it and rock their side up in rhythm (≈20 on one side roll it over); zombies in the way resist being pushed. They grab on below ~22 km/h and are shaken off above ~32 km/h. Tested in `Horde.test.ts`
- [x] Music follows the light: no music by day (just wind and surroundings; the day track and birds were removed in M11), `music/night.mp3` (thriller) fading in at dusk
- [x] Heavier truck: 2600 kg (was 2000) with suspension, anti-roll, brakes, boost and air control scaled to match; torque 600 N·m (slightly less power per kg, so it feels heavier)
- [x] Zombie voices, positional (max 4 groans at once): recorded groans (`zombie-groan.mp3`, 3 takes picked at random) while wandering, the same faster and grittier while chasing, recorded death grunt (`zombie-death.mp3`) when hit; synthesised fallback if a file fails
- [x] Squish sound when a zombie goes under the truck (wet squelch + bone cracks, synthesised)
- [x] Debug panel: spawn rate, max count, speed, aggro radius

Performance budget: zombies < 2 ms per frame CPU for 100 active, ≤ 3 extra draw calls.

Asset pipeline: `node scripts/build-zombie.mjs <unzipped zombie pack>` bakes the FBX + animations into `public/models/zombie.{json,bin}` (585 KB): one merged skinned mesh + an animation texture; all zombies draw in one instanced call (GPU skinning).

**Done when:** at night a horde chases you, you plough through it, and coins and fuel spill out, at 30+ FPS on the target laptop.

### Milestone 7.5 — More zombies, weapons and houses
- [x] Asset pipeline: `scripts/build-zombie.mjs <runner|walker|crawler> <source>` (FBX or glTF; crawler simplified 30.6k → 6k triangles) and `scripts/build-props.mjs` (houses, grenade, rifle → one vertex-coloured file; the house palette texture is baked into vertex colours)
- [x] Three kinds of zombie (one instanced draw call each): runners (the night herd), walkers (slow, dogged, claw if you stop), crawlers (crawl at you and blow up next to the truck: a little damage, a shove, and every zombie within 7 m dies — chain reactions included). Day: only runners (notice within 25 m, sprint after you, give up once you're ~45 m away); night: mostly runners, some walkers, ≤4 crawlers
- [x] Rifle: pick up a rifle (blue beam) for 60 rounds; hold **F** to shoot from the front side window facing the target (no gun model on the truck). Automatic aim (nearest zombie ahead, crawlers first) or manual (where the camera looks) in Settings → Controls. Reticle on the target
- [x] Grenades (red beam, max 5): **G** throws one at the biggest group, or right beside you when surrounded; kills everything within 7 m, never hurts the truck
- [x] Explosions: fireball, smoke, shock ring, light flash, sound, camera shake, gore
- [x] Sounds: each kind of zombie has its own voice (`audio/zombies/walker.mp3`, `crawler.mp3`; runners keep `zombie-groan.mp3`), a flesh impact whenever a zombie is hit, and a crunch when the truck crashes into something solid (`audio/fx/`); gunshots from `audio/fx/gunshot.mp3` (four recorded shots, one picked per round)
- [x] Houses: 4 types, a few groups beside the roads (~20 per 64 km²), seeded; solid colliders near the truck; trees kept out; zombies walk around them. Four draw calls
- [x] Zombies take 2–3 bullets (crawlers 2); wounded ones reel and bleed
- [x] Rare drops: ~1 kill in 10 drops a pile of 10 coins, 1 in 20 a rifle or grenade, 1 in 25 fuel
- [x] Coins stay where the zombie fell (2 minutes): drive over them to collect (small coins)
- [x] No emojis: HUD, toasts, menu and flip button use the game's own SVG icons (`src/ui/Icons.ts`)
- [x] Camera keeps the height/zoom/tilt you set (saved), follows the truck without dropping back at speed, no speed zoom
- [x] "How to survive" guide (the three kinds of zombie, the goal, pickups, keys): opens by itself before the first game, and from the main menu any time
- [x] Banners: "Gather while it's light" when a run starts, "Night is falling" at dusk, "Dawn" in the morning
- [x] Credits screen (CC-BY assets credited; some authors still to fill in, see `src/config/Credits.ts`)

### Milestone 8 — Progression & Upgrades (1 week)
- [x] Coins persist between runs (`gameplay/career/Progression.ts`, through `SaveService`): banked at game over, and also on restart / quit mid-run (each run banks once)
- [x] Garage screen (`ui/Garage.ts`), from the main menu and the game-over screen: fuel tank, armour, ram bumper, engine, tyres; 5 levels each (60 / 130 / 230 / 370 / 560 coins)
- [x] Upgrades are data: `config/UpgradeConfig.ts` entries scale config paths (`vehicle.*` = VehicleConfig, `zombies.*` = GameplayConfig.zombies) by a fixed step of the original value per level, so new upgrades need no code. Armour works through `VehicleConfig.durability.damageTaken`; a fuel can holds the same litres whatever the tank size
- [ ] Vehicle select: the current truck + locked vehicles bought with coins (data-driven from `VehicleConfig[]`) — waits for a second vehicle model
- [x] Run stats and personal best (distance, time, nights, kills, coins, runs): shown in the garage; "New best!" on the game-over screen
- [x] Difficulty curve (`gameplay/run/Difficulty.ts`, `GameplayConfig.difficulty`): each night survived makes zombies 5% faster (max +25%) and adds 2 daytime zombies (max +6); on top of the night horde growing by the minute and fuel getting scarcer with distance

- [x] Saved games (`gameplay/run/SaveGame.ts`, one slot): **Save game** in the pause menu stores the run (stats, carried items, weapons, time of day, truck position, pickups taken); the main menu then offers **Continue**. The save is deleted when the run ends (wrecked, out of fuel) or on Restart run / New run (both ask for a second tap). Unsaved runs are lost on quit. A saved run's coins are banked when it ends, not on quit
- [x] Refuelling takes 5.5 s and the truck is held still (engine off, brakes on); fuel cans always go into the inventory (max 3) and are poured with 1 / the on-screen Refuel button, or automatically when nearly empty
- [x] Phones: Refuel and Repair buttons above the pedals, with counts
- [x] Balance: zombie claws 0.6 → 0.9 %/s, crawler blast 6 → 8 %; pickups ~33 % fuel, ~33 % repair, ~34 % weapons (was 35 / 35 / 30); zombie drops: fuel 1 in 33 (was 1 in 25), weapon 1 in 17 (was 1 in 20)

**Done when:** you want "one more run" to afford the next upgrade.

### Milestone 9 — Polish & Release (1 week)
- [x] Onboarding: one-time tips (`config/Tips.ts`, shown by `Game.tip`): light beams, low fuel, refuelling takes time, first kill, coins → garage, zombies hanging on, first night, saving. Once per player, keyboard or touch wording; Settings → Controls can turn them off or show them all again. (Plus the "How to survive" guide before the first game.)
- [ ] Gamepad support — skipped for now (the browser Gamepad API would work; add it if players ask)
- [x] Weather: rain showers (`environment/Weather.ts`, `Rain.ts`, `GameplayConfig.weather`): first shower after 2½–5 min, then dry spells of 4–8 min and showers of 1½–3 min. Rain streaks (one draw call), overcast sky, thicker fog, darker light, rain sound, and wet ground cuts tyre grip by up to 20% (dries over a minute). Settings → Graphics → Rain showers; `?rain` in the address forces it (testing)
- [x] Performance pass (headless measurement at night, rain, horde): draw calls 125 / 165 / 228 (Low / Medium / High, budget 300); triangles 0.73M / 1.28M / 2.2M. Fixed: only nearby trees cast shadows (High was drawing every tree out to 640 m into the shadow map: 3.37M → 2.2M tris); the F3 readout showed 0 draw calls (now the last frame's). Still to do: profile on the real laptop (frame time), with auto-quality as the safety net
- [x] Phones: "turn your phone sideways" is in index.html, so an upright phone sees only that from the first paint (no menu flash)
- [x] Vercel deploy (already live)
- [x] Error logging, version number on the menu (`core/ErrorLog.ts`: uncaught errors + unhandled rejections to a 25-entry ring buffer, mirrored to `localStorage`, optionally POSTed to `VITE_ERROR_ENDPOINT`; version read from `package.json` by Vite and shown at the bottom of the main menu)

**Done when:** you can send the link to a friend and they play a full run without asking anything.

### Milestone 9.5 — Lakes & Water (1 week)
Water bodies as part of the terrain, not an effect pasted on top: lakes are seeded, they carve real basins into the one height function, and every system (mesh, collider, vegetation, pickups, car) already samples that function, so they stay consistent for free.

**Design**
- **Where they go:** the existing dry river-valley trench (`TerrainGenerator.valley`, −55 m where `|valleyN| ≈ 0`) already makes long low corridors. Lakes sit in the widest, flattest parts of those valleys — never on trails, mountains or steep slopes — so the map gains water without losing drivable routes.
- **Shape:** a seeded `LakeSpot { id, x, z, radius, level, depth, rim }`; radius 70–210 m, depth 4–14 m. The bed is carved as a smooth bowl, with a small raised shoreline lip at the rim so the water is always contained. Because the shoreline is where the noisy terrain crosses the flat water plane, the edge is irregular and natural rather than a perfect circle.
- **One source of truth:** the carve lives inside `TerrainGenerator.sample()`. Chunk meshes, Rapier heightfields, camera, birds, vegetation, grass, houses, pickups and zombies then see the same lake bed automatically. No second collider system.
- **No water collider:** the carved heightfield is what the wheels touch. A flat collider at `level` would let the truck drive on the surface. Deep water is handled by drag, not a wall.

**Implementation order**
1. **`world/LakePlacement.ts`** — pure, seeded, no Three.js. `LakeConfig` + `lakesInCell()` + `lakesNear()` using the same `hash01` family as houses and pickups. Candidates are rejected unless the centre is in a valley (`valley > 0.55`), off trails, below `maxMountain`, and the rim ring is fairly even (so the bowl holds water). Level sits `0.35 × depth` below the lower of the centre and rim heights.
2. **`TerrainGenerator`** — split the current `sample()` body into `baseSample()` (pre-lake, used by placement so it never recurses) and `sample() = baseSample + carveLakes()`. Add a per-cell lake cache plus `lakesNear()`, `waterLevel(x,z)` and `isUnderwater(x,z)`. `carveLakes()` subtracts `depth × (1 − t²)` inside the bowl, fades it out by `t = 0.82…1`, and adds the rim. Deterministic: no `Math.random`/`Date` in this path, so the terrain worker and the main thread agree.
3. **`world/Surface.ts` + `vehicle/Dust.ts`** — add `'water'` to `SurfaceType` (keeping `dominantSurface()` returning only ground types). `gen.surface()` returns `'water'` when `waterLevel > height`. `SurfaceProperties.water = { friction: 0.35, rolling: 0.55 }` makes the lake bed slow and slippery; dust gets a pale-blue splash colour. Run `npm run typecheck` early — the exhaustive `Record<SurfaceType, …>` will find every place that must be updated.
4. **`world/Water.ts` + `world/WaterMaterial.ts`** — one shared `CircleGeometry(1, 48)` rotated flat, scaled per lake, placed at `level + 0.03`, transparent + `depthWrite: false`, with the day/night/fog-aware `MeshStandardMaterial` and a cheap two-wave normal ripple. One mesh per visible lake (not per chunk), streamed around the truck like `Houses` (refresh every ~60 m), one draw call each. On a floating-origin shift, move the group exactly like `Grass`/`Vegetation`.
5. **Wire in `core/Game.ts`** — construct `Water` beside `Grass`, update it with the car's WORLD position, shift it in the origin-shift block, and expose a range based on the current view distance on quality changes. **Save compatibility:** on load, if the saved truck position is now underwater (height function changed), nudge it to the nearest dry point instead of dropping the player into a lake.
6. **Keep things out of the water** — after their existing `look()`/`sample()` call, reject `gen.isUnderwater(x,z)` in `VegetationPlacement` (trees/rocks/logs), `Grass.buildTile`, `HousePlacement.buildable` and `PickupPlacement`. `findSpawn()` also rejects underwater points. Zombie spawns may wade, but should not spawn in deep water; they follow the carved bed like any other terrain.
7. **Drivability polish** — Phase 1 is just the water surface and the existing wheel friction/rolling, which already gives a heavy, slippery lake bed. Phase 2 (optional): pass a `waterAt(x,z)` query to `VehiclePhysics`, and for a partly submerged chassis apply buoyancy + extra quadratic drag, so a deep lake eventually stops the truck and can be escaped by reversing. Add a splash/wade sound in `AudioManager` when the wheels enter water.
8. **Tests & balance** — `LakePlacement.test.ts` (same seed → same lakes, lakes stay in valleys/off trails, level below the rim and above the bed); `World.test.ts` (centre is underwater, rim is dry, heightfield still matches `heightAt`, the 20 km drive still has bounded chunks/colliders); `Handling.test.ts` (water is slower than dirt, following the existing mud test); `Gameplay.test.ts` (no pickups or houses underwater). Visual check at noon and night, in rain, and at the lake edge in the truck.

**Done when:** driving through the world you find lakes in the valleys, can drive into the shallows (slowed, splashing) and can see the water from a distance; the truck cannot drive on top of the water; trees, grass and pickups stop at the shoreline; and a 20 km drive still keeps chunks/colliders bounded and frame time within budget.

**Risks / gotchas**
- Placement must call `baseSample()`, never `sample()`, or it re-enters the carve.
- The water disc edge must be hidden by the raised rim; tune `rim` and `levelDrop` together.
- `SurfaceType` additions are compile-checked; don't forget `Dust` and any test fixtures that build a `Record<SurfaceType, …>`.
- Carving changes `findSpawn()` and the real-terrain route in `Vehicle.test.ts`; keep lakes off trails and reject underwater spawns so those assertions stay stable.
- Lake meshes must never be per-chunk — one disc per lake keeps them cheap and makes the floating-origin shift trivial.

### Milestone 10 — Multiplayer (last; 2–4 weeks)
Co-op first (shared world, shared zombies), PvP later if wanted.
- [ ] Server: Vercel is static only, so the game server runs elsewhere (e.g. a Node + WebSocket server such as Colyseus on Fly.io/Render)
- [ ] Rooms with a shared seed: every client rebuilds the same terrain, trees, and pickup spots locally
- [ ] Each client simulates its own car (client authority for cars) and sends `VehicleState` at 15–20 Hz; other cars are interpolated
- [ ] Server is authoritative for **zombies, pickups and coins**: it runs the zombie AI on a height-only world, sends compact zombie snapshots, and decides who collected or killed what
- [ ] Lobby: create/join room by code, player names, max 4 players
- [ ] Simple anti-cheat sanity checks on the server (speed limits, pickup distance)

**Done when:** 2–4 friends can drive the same world, fight the same horde and share fuel.


### Milestone 11 — Survival Horror Update: graphics, on foot, scary world (single-player first)

**Where the game was:** a low-poly driving game. You drive during the day, collect fuel, first aid and ammo, and run over zombies. The car's health was your health. It also has multiplayer.

**Where it's going:** better graphics, a scarier world, and a survival game you also play on foot. It must stay light enough to play on a phone.

**New rules (single-player)**
- You and the car have **separate health bars**. Your health is shown on the HUD, and first aid heals **you**, not the car.
- **A damaged car can't be repaired.** When it breaks down, get out and find another car in the world.
- Out of the car you're in **first person**, with a pistol and a rifle, stamina and sprinting.
- **Multiplayer keeps the old rules for now:** you can't leave the car. On foot in multiplayer is a later step (see below).

**Done so far (branch `world-settlements`)**
- [x] New textured trees replacing the low-poly ones
- [x] Plains and a flat town area with suburban houses, streets to every house, and highways
- [x] Darker, stormy weather
- [x] New default car (Old Volga)
- [x] On foot: get out of the car, first-person hands, pistol and M4, stamina, walking and running sounds (single-player only)
- [x] Separate player health; first aid heals the player
- [x] Cars to find in the world (`gameplay/pickups/FoundCars.ts`)
- [x] Gun recoil: the view climbs and drifts with each shot and partly comes back down when you stop, the gun kicks back in your hands, bullets spread more during a burst or while moving, and the crosshair opens up to show it (`OnFootConfig` → `recoil`)
- [x] Many small colonies instead of one big town (`world/ColonyPlacement.ts`): 8–10 houses on a short street off a road, ending in a turning circle, roughly one every 1–1.5 km. The start town is smaller (shops plus one back street each side)
- [x] Cars are found **only in the town and colonies**, and **only models you own** (just the Volga until you unlock more)

**Still to do: rules**
- [ ] Check that nothing repairs the car any more (garage, pickups, tips text) and that the HUD clearly shows both bars
- [ ] Make sure there's always a car to find within reach, so a breakdown far from town isn't a dead end
- [ ] Update the "How to survive" guide and tips for the new rules

**Still to do: phone performance first.** The new assets made forests about 2x slower to draw on the phone setting (measured Dec 11: forest triangles 648k → 974k on average, up to 1.26M). Fix this before adding more:
- [ ] Far trees: very simple stand-ins or flat images (impostors) instead of the 452-triangle model; lighter nearby trees on Low
- [ ] Half-size building, car and tree textures on Low (≈68 MB GPU memory → about a quarter of that)
- [ ] A lighter Volga on Low (24k triangles now)
- [ ] Measure again after the on-foot update (hands, guns, sounds) and drive a forest on a real phone

**Still to do: make it scary (cheap effects only)**

Scary comes mostly from **darkness, fog, sound and what you can't see**. These all cost little:
- [x] Darker nights and a colder, desaturated colour grade (see the post-apocalyptic world section)
- [ ] Thicker fog at night and in storms; the view distance shrinks, which also saves performance
- [ ] Flashlight on foot (one spotlight, no shadow on Low) and car headlights as the main light at night
- [ ] Sound does the heavy lifting: distant zombie groans, wind, creaks, a sting when a zombie spots you
- [ ] Abandoned towns and decals: see "a post-apocalyptic world" below
- [ ] Optional on High only: lightning flashes in storms, vignette

**Still to do: a post-apocalyptic world**

Right now the world looks normal: clean roads with crisp lane lines, tidy houses, green grass, a bright sky. Most of the change should come from **changing what's already there** (colour, wear, decay), which costs almost nothing. New models must be few, small and reused many times (instanced).

*1. Change what's already there (biggest effect, almost free)*
- [x] Colour grade: olive and straw grass, drained and browning leaves, a dark ragged storm-cloud sky, dusty grey-brown haze, a dimmer yellow sun, darker nights; on Medium/High also a desaturated, slightly sickly grading pass and a heavier vignette (`TerrainPalette`, `DayNight`, `Sky`, `PostProcessing`)
- [x] Ruined roads (terrain shader, no new texture): sun-bleached grey asphalt in patches, crumbling edges eaten by the verge, dust, potholes, stretches of cracks with weeds, worn and missing paint (`TerrainMaterial`)
- [x] Aged houses (shader, `render/Weathering.ts`): faded colours, rain streaks and soot blotches on walls, dirty mossy roofs; town, colony and lone houses
- [ ] Broken and boarded windows (texture swap on the existing houses): dark smashed panes and plank-covered ones
- [ ] Overgrowth (instanced, reusing the grass): tall weeds on lawns, driveways and road cracks; ivy as dark patches on walls
- [x] Dead and dying trees: about a quarter of trees (more on plains and high up), the textured trees with most leaf cards cut away and the rest brown; drawn and solid far away too. Cost measured on the laptop GPU: same FPS, +20 draw calls, +2% triangles

*2. A small set of props (instanced, low-poly, one shared texture atlas)*: about 10–15 models, under about 2 MB in total
- [ ] Wrecked cars: burnt, rusted shells of the existing car models (a burnt material, no wheels or interior, no new mesh). Pile-ups on roads, cars in ditches, flipped cars
- [ ] Roadblocks: concrete barriers, sandbags, an abandoned military checkpoint (tent, crates)
- [ ] Debris: rubble piles, tyres, oil drums, pallets, shopping carts
- [ ] Fences: broken chain-link, fallen sections, barbed wire
- [ ] Power lines: tilted poles, drooping and snapped wires (they say "the world stopped" from far away)
- [ ] Signs: rusted, bent, shot-up road signs; hand-painted warnings on plywood ("TURN BACK", "INFECTED", "NO ENTRY")
- [ ] Body bags and covered shapes, used sparingly

*3. Decals (flat textured quads, one atlas, nearly free)*
- [ ] Blood smears and splatters on roads and walls, scorch marks where cars burned, skid marks, spray-painted graffiti and X-codes on doors, oil stains

*Weather cycle (done)*
- [x] Weather comes in spells (`Weather.ts`, `GameplayConfig.weather.spells`): about 1–2.5 game days of **clear** weather (hazy sunshine, no rain day or night), then about 1–1.5 days of **storm** (dark sky, showers day and night, thunder). A run starts clear; the sky covers over or clears in about 2 game hours, with a HUD message when the weather turns. Multiplayer hosts send their cloud cover too. Debug panel: "weather spell".
- [ ] Save the current spell with a saved run (a continued run starts clear now)
- [ ] More kinds later: snow, thick fog, dust storms

*4. Atmosphere (shaders and particles, no models)*
- [ ] Ground fog in low areas and at dusk; thicker distance haze (which also lets us draw less far)
- [ ] Ash or dust particles floating around the camera (one particle system that follows the player)
- [ ] Smoke columns on the horizon: a few billboards rising from distant burning towns
- [ ] Fires at night: an orange glow on the horizon, burning barrels in some colonies (at most 2–3 real point lights, near the player only)
- [ ] Darker nights: almost no working lights; a rare flickering street light or one lit window
- [ ] The flying birds become crows circling over bodies and wrecks (same system, new look)

*5. Story details (cheap, strong effect)*
- [ ] Evacuation jams: cars bumper-to-bumper heading out of town, doors open
- [ ] Barricaded houses: planks on doors, furniture against windows
- [ ] Small survivor camps: a dead campfire, a tent, scattered supplies (good loot spots)
- [ ] Military: a rare crashed helicopter landmark, an abandoned army truck (the Ural model), sandbag walls
- [ ] "MISSING" flyers and quarantine notices on poles and walls

*6. Sound*
- [ ] Distant screams, faint far-away gunshots, a car alarm looping in a town, wind through broken windows, creaking metal (short clips, no rendering cost)

*Phone rules for the environment*
- One draw call per prop type (instancing): a hundred wrecks cost the same as one.
- One texture atlas (about 1024²) for all props; half size on Low.
- Detail fades with distance and quality: decals, weeds and small debris only within about 60–100 m (fewer on Low); wrecks and smoke columns everywhere (cheap and visible).
- Reuse before modelling: burnt versions of existing cars and dead versions of existing trees cost no download.
- Each new prop under about 300–800 triangles; the whole pack under about 2 MB; no new real-time lights except 2–3 fire lights near the player.

*Order:* colour grade and dead vegetation → ruined roads and aged, boarded houses → burnt wrecks and pile-ups → smoke columns, ash and ground fog → signs, barricades and blood decals → the rest.

**Still to do: realistic blood**

*Today (`gameplay/zombies/BloodFX.ts`):* bright red, glossy, slightly glowing (emissive) droplets made of low-poly balls, flat red pools that look the same from the first second to the last, and nothing on the car, the zombies, walls or the screen. It reads as red paint.

*How realistic: grounded, not cartoon and not extreme.* Blood should look like the real thing: the right dark colour, wet when fresh, drying and darkening with time, and leaving stains on what it touches. Not dismemberment or medical-level detail: the horror comes from the aftermath (trails, stains, a bloody windscreen), not from showing more gore.

*Look*
- [ ] Real colours: fresh blood dark red (about #5a0000–#7a0a0a), not bright red; no emissive glow (it glowed in the dark)
- [ ] Pools: wet and shiny at first, then over about 1–2 minutes they darken to brown-red (#3a0f0a), go matte and shrink a little at the edges. One shader with an age value per instance; no new textures
- [ ] Pool shape: irregular edges and satellite drops around each pool (several splotch shapes in one small atlas instead of one)
- [ ] Spatter that matches the hit: a cone of drops in the direction of the shot or impact, long streaks when the car is fast, a small puff for a bullet
- [ ] Droplets: elongated streaks while flying (stretched along their speed) instead of round balls; they leave small marks where they land
- [ ] Mist: darker, brief and thin, not a red cloud

*Where it ends up*
- [ ] On the car: blood builds up on the bumper, bonnet and windscreen as you hit zombies (a stain amount per area, blended in the car's material); rain slowly washes it off. The windscreen in hood view gets splatter you can see, wiped by rain
- [ ] On zombies: wounds where they were shot (a darker patch at the hit point), bloody hands and mouths on some
- [ ] On walls and the road: spatter decals behind a zombie shot near a wall; tyre tracks after driving through a pool (already partly there)
- [ ] On the screen (on foot): a few drops on the screen edges when a zombie is shot close by or hits you, fading in about 2 s (this is also the "hurt" feedback)

*Settings and limits*
- [ ] A "Blood" setting: Full / Reduced (fewer drops, no chunks, darker and smaller) / Off (sparks or dust instead), for players who don't want gore and for app stores
- [ ] Phones: on Low, fewer drops (about a third), no car stains or wall decals; pools and drying stay on (they're cheap)
- [ ] Same draw-call budget as now (3 draw calls); the oldest marks fade first, so long runs don't build up a cost

**Performance rules for this milestone**
- Every new effect has a Low setting that is free or off; phones start on Low.
- Stay inside the budget in section 4. On Low, aim for about 600k triangles and under 150 draw calls.
- No new real-time lights beyond the flashlight and headlights; fake the rest with emissive materials.
- Measure old against new on the phone setting after each step, as on Dec 11.

**First-person ideas (pick from these next)**
- [ ] New zombie models (waiting for the files; they need a skeleton and walk/attack animations)
- [ ] Aim down sights (right mouse): zoom in a little, tighter spread, slower walk
- [ ] Melee: a knife or a shove for when you're out of ammo or surrounded (`knife.glb` is already in the project root)
- [ ] Hit feedback: a hit marker on the crosshair, blood puffs, headshots doing more damage, zombies flinching
- [ ] Hurt feedback: red screen edges, a blurred, heavy heartbeat at low health, the camera knocked when hit
- [ ] Flashlight on foot (doubles as the scary-atmosphere light)
- [ ] Looting houses in colonies: search a door or a box for ammo, first aid and fuel (a reason to stop in colonies)
- [ ] Inventory limits: carry only so much, so choosing matters
- [ ] Crouch and quiet walking: zombies hear running and gunshots from further away
- [ ] Barricading or a safe room in a colony house for the night
- [ ] Sound: footsteps that change with the ground, distant gunshot echoes, zombies heard before they're seen

**Later: on foot in multiplayer**
- [ ] Send player position, look direction and shooting in the multiplayer protocol (bump `PROTOCOL_VERSION`)
- [ ] Separate player and car health in co-op and PvP; decide how found cars are shared

**Done when:** a single-player run feels tense at night, you can lose your car and survive on foot to find another, and a mid-range phone stays at 30 FPS in a forest.

---

## 4. Performance Budget (target: Ryzen 3 5300U, 720p, Medium)

| Item | Budget |
|---|---|
| Draw calls | < 300 |
| Triangles on screen | < 1.5 M |
| Loaded terrain chunks | ≤ 150 visual, ≤ 9 with colliders |
| Shadow maps | 1 (1024–2048) |
| Main-thread terrain work | < 3 ms per frame |
| Physics step | < 2 ms |
| JS heap | < 400 MB, flat during long drives |

Check with: `renderer.info`, Chrome Performance tab, `stats.js`. Profile on the real laptop at the end of every milestone, not only on a fast machine.

**Quality presets**

| | Low | Medium | High |
|---|---|---|---|
| Resolution scale | 0.75 | 1.0 | 1.0 |
| View distance | 4 chunks | 6 | 9 |
| Shadows | off / 512 | 1024 | 2048 + vegetation |
| Grass | off | 40 m | 80 m |
| Trees | 50% | 100% | 100% + impostors |

---

## 5. Suggested Timeline (one developer, part-time)

| Week | Work |
|---|---|
| 1 | M0 + M1 |
| 2–3 | M2 (spend extra time here if handling isn't fun yet) |
| 4–5 | M3 |
| 6–7 | M4 |
| 8 | M5 — game shell |
| 9 | M6 — fuel & survival |
| 10–11 | M7 — zombies |
| 12 | M8 — progression & upgrades |
| 13 | M9 — polish & release (single-player) |
| 14–17 | M10 — multiplayer |

About 3 months to a released single-player game, then multiplayer.

---

## 6. Future-Proofing (not now, but don't block it)
- **Multiplayer (M10):** rules to follow from now on so M10 isn't a rewrite:
  - Keep `ControlState` and `VehicleState` serialisable (plain data, no Three.js objects).
  - Every pickup and zombie has a stable `id`; pickup ids come from the seeded placement (`fuel:cx:cz`).
  - Gameplay rules (fuel burn, damage, kill threshold, coin drops) are pure functions in `gameplay/`, not inside rendering code, so the server can run them.
  - Use the seeded PRNG for spawns, never `Math.random()`, in gameplay code.
  - Game events (`pickup`, `zombieKilled`, `damaged`, `gameOver`) go through one small event bus, so the network layer can later send or receive them.
- **Multiple vehicles:** all handling comes from `VehicleConfig` objects; the visual model is loaded from glTF by config.
- **Biomes:** `TerrainGenerator` returns `{ height, biome, materialWeights }`, so new biomes are added by extending that output.
- **Backend (saves/leaderboards):** isolate `localStorage` access behind a `SaveService` interface.

---

## 7. Immediate Next Steps
0. **Now: M11 — Survival Horror Update.** Order: phone performance fixes (lighter far trees, smaller textures on Low) → rule checks (no car repair, both health bars) → post-apocalyptic world (colour grade and dead vegetation first) → realistic blood. On foot in multiplayer comes after.
1. M0–M9 are done; single-player is feature-complete. Remaining: M8 vehicle select (waits for a second vehicle model) and the M9 real-laptop profile; gamepad support is deliberately skipped.
2. **M9.5 — lakes & water** (plan above) is the next content block.
3. Then **M10 — multiplayer**, only once lakes are in and stable.
4. Invisible-tree collider bug is fixed: colliders for bare trees, logs and small rocks are now skipped in far-LOD chunks, matching what `Vegetation` actually draws (`physics/HeightfieldCollider.ts`).

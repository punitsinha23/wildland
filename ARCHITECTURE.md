# Wildlands — Architecture

A browser driving / survival game: drive a truck through an endless procedural world, manage fuel and health, and survive zombies.

**Stack:** TypeScript · [Three.js](https://threejs.org) (rendering) · [Rapier](https://rapier.rs) (physics, WASM) · Vite (build) · Vitest (tests). All imports use the `@/` alias for `src/`.

---

## 1. The big picture

```
index.html
  └─ src/main.ts            boot: load assets in parallel, create App
       └─ core/App.ts       screens & menus, saves, coin bank, starts/stops runs
            └─ core/Game.ts the live world: owns every system, runs the frame loop
                 ├─ world/        terrain, chunks, trees, grass, water, houses
                 ├─ vehicle/      truck physics + model
                 ├─ gameplay/     survival, pickups, zombies, weapons, saves
                 ├─ environment/  sky, day/night, weather, rain, birds
                 ├─ camera/  render/  audio/  input/  ui/
                 └─ config/       tuning tables read by everyone
```

Ownership is a strict chain: **main → App → Game → systems**. `config/` sits underneath everything.

---

## 2. Startup

1. [src/main.ts](src/main.ts) `boot()`:
   - installs error logging,
   - starts loading **in parallel**: Rapier WASM, the truck model, audio, vegetation, each zombie type, props (houses / rifle / grenade),
   - creates `App` immediately with a *promise* of those assets, so the main menu shows while loading continues.
   - Every asset load has a `.catch`: if one fails, the game runs without it.
2. `App` builds a `Game` with the saved seed behind the main menu (car parked, camera circling). **Play** just hides the menu.
3. A different seed = a new world. Instead of tearing the world down, App saves the seed and reloads the page (the `wildlands.autoplay` flag skips the menu).

---

## 3. App vs Game

### [core/App.ts](src/core/App.ts) — the shell
State machine for screens:

```
menu ──Play──▶ (loading) ──▶ playing ⇄ paused (Esc)
 ▲                 ▲            │
 └────Quit─────────┴──Restart── gameOver
```

App owns:
- All menu screens (MainMenu, PauseMenu, SettingsMenu, Garage, GameOver, Credits, Guide, LoadingScreen).
- Long-term progress (`gameplay/career/Progression.ts`): coin bank, upgrades, owned/equipped vehicle, personal bests.
- The saved run (`gameplay/run/SaveGame.ts`).
- Global listeners: pause on blur / tab switch / phone turned upright, bank coins on page close, sync between browser tabs (`storage` event).
- Listens to `game.events.on('runOver')` to show Game Over and bank coins.

### [core/Game.ts](src/core/Game.ts) — the running world (~1300 lines)
- **Constructor** creates the renderer, scene and every system, and wires them with callbacks (e.g. `world.chunks.onVegetation → vegetation.setChunk`, `zombies.trees → treeField.near`).
- **`frame()`** runs every animation frame; **`fixedUpdate()`** runs physics steps.
- Also holds survival rules: fuel, crash detection (`detectImpacts`), item use, tips, night/dawn banners, auto quality.

---

## 4. The frame loop (`Game.frame()`)

1. **Input** — debug/pause keys, `handleKeys()`.
2. **Physics** — `Time.tick()` returns N fixed steps (60 Hz, max 5). Each `fixedUpdate(1/60)`:
   `VehicleController` (input → controls) → `applyHordeForces` (zombies push the truck) → `Vehicle.fixedUpdate` → `burnFuel` → `physics.step()` (Rapier) → `vehicle.postPhysics` → `detectImpacts`.
3. **World streaming** — `world.update(carPos)` loads/unloads chunks. If the floating origin shifted, Game calls `.shift(dx, dz)` on *every* positioned system (vehicle, camera, vegetation, trees, grass, water, dust, birds, zombies, blood, houses, explosions, weapons).
4. **Gameplay & visuals** — camera, houses, trees, zombies, weapons, pickups, survival, sky, day/night, weather, birds, audio, HUD.
5. **Render** through `PostProcessing` (bloom). Vehicle rendering interpolates between physics steps using `Time.alpha`.

Game rules use *simulated* time (`steps × fixedDt`) so they stay in step with physics on slow frames.

---

## 5. How systems communicate

1. **Direct calls from Game** — the main pattern. Game owns every system and calls them in order.
2. **Callbacks injected at construction** — e.g. `Vehicle` gets `(x, z) => world.surfaceAt(x, z)`, `Birds` and `BloodFX` get a height function, `ZombieManager` gets height/slope/water queries.
3. **`EventBus`** ([gameplay/run/Events.ts](src/gameplay/run/Events.ts)) for one-off happenings:

   | Event | Emitted by | Handled by |
   |---|---|---|
   | `pickup`, `used` | Game (survival / item use) | Game → HUD, audio |
   | `damage` | Game (crashes, claws, explosions) | HUD flash |
   | `zombieKilled` | Game (zombie report) | audio |
   | `coins` | Game (pickups) | audio |
   | `fuelEmpty` | `fixedUpdate` | Game → HUD / run-end timer |
   | `runOver` | `Game.endRun` | **App** → Game Over screen, bank coins |

4. **Shared config objects** — `VehicleConfig` is mutable: upgrades and vehicle selection write into it; physics reads it.

---

## 6. Folder reference

### `src/core/`
| File | Role |
|---|---|
| [App.ts](src/core/App.ts) | Screen state machine, menus, saves, progression (see §3). |
| [Game.ts](src/core/Game.ts) | Owns all systems, frame loop, survival rules (see §3–4). |
| [Time.ts](src/core/Time.ts) | Fixed-timestep clock (1/60 s, max 5 substeps, interpolation `alpha`). |
| [FloatingOrigin.ts](src/core/FloatingOrigin.ts) | Keeps the car near (0,0,0) to avoid 32-bit float jitter. `world = render + offset`. |
| [SaveService.ts](src/core/SaveService.ts) | localStorage wrapper used by settings, progression and saves. |
| [ErrorLog.ts](src/core/ErrorLog.ts) | Captures uncaught errors; keeps recent ones. |
| [Debug.ts](src/core/Debug.ts) | F3 panel (lil-gui + stats.js) for live vehicle/camera tuning. |

### `src/world/` — procedural terrain
Everything is a deterministic function of `(seed, x, z)`.

| File | Role |
|---|---|
| [World.ts](src/world/World.ts) | Bundles `TerrainGenerator` + `ChunkManager` + `FloatingOrigin`; render-space `heightAt` / `surfaceAt`. |
| [TerrainGenerator.ts](src/world/TerrainGenerator.ts) | **Single source of truth for the land**: seeded simplex noise → height, slope, surface, underwater, spawn point. |
| [ChunkManager.ts](src/world/ChunkManager.ts) | Streams chunks around the car via a **Web Worker**; builds meshes and Rapier heightfield colliders; emits vegetation data. |
| [TerrainWorker.ts](src/world/TerrainWorker.ts) | Worker thread that runs `buildChunk`. |
| [ChunkBuilder.ts](src/world/ChunkBuilder.ts) | Pure: chunk → heights, vertex colours, vegetation placements. |
| [TerrainMaterial.ts](src/world/TerrainMaterial.ts) / [TerrainPalette.ts](src/world/TerrainPalette.ts) | Ground shader and colours. |
| [Surface.ts](src/world/Surface.ts) | Surface types (grass/dirt/rock/mud/water) with friction and rolling resistance. |
| [VegetationPlacement.ts](src/world/VegetationPlacement.ts) | Seeded tree/rock positions per chunk. |
| [Vegetation.ts](src/world/Vegetation.ts) / [VegetationAssets.ts](src/world/VegetationAssets.ts) | Instanced drawing / loading `vegetation.json`. |
| [TreeField.ts](src/world/TreeField.ts) | Nearby-tree obstacle lookup (zombie steering). |
| [Grass.ts](src/world/Grass.ts) / [GrassBlades.ts](src/world/GrassBlades.ts) | Instanced grass around the car. |
| [LakePlacement.ts](src/world/LakePlacement.ts) | Where lakes are (carved into terrain by the generator). |
| [Water.ts](src/world/Water.ts) / [WaterMaterial.ts](src/world/WaterMaterial.ts) | Water surfaces and shader. |
| [HousePlacement.ts](src/world/HousePlacement.ts) / [Houses.ts](src/world/Houses.ts) | Where houses go / drawing them + colliders. |

### `src/vehicle/`
| File | Role |
|---|---|
| [Vehicle.ts](src/vehicle/Vehicle.ts) | Glue: Rapier chassis body + `VehiclePhysics` + Three.js model; render interpolation. Builds a box placeholder if no model (used by tests). |
| [VehiclePhysics.ts](src/vehicle/VehiclePhysics.ts) | Custom raycast vehicle: wheel rays, tyre forces, surface grip, flip detection. |
| [Suspension.ts](src/vehicle/Suspension.ts) | Per-wheel spring/damper. |
| [Drivetrain.ts](src/vehicle/Drivetrain.ts) | Gears, RPM, torque, boost. |
| [VehicleController.ts](src/vehicle/VehicleController.ts) | Smooths raw input into steering/throttle/brake. |
| [VehicleModel.ts](src/vehicle/VehicleModel.ts) | Loads a vehicle model (FBX or GLB/glTF), scales it to its real length, turns it to face +Z and drops baked-in parts. |
| [Dust.ts](src/vehicle/Dust.ts) | Wheel dust particles by surface. |
| [AutoFit.ts](src/vehicle/AutoFit.ts) | Measures a model's wheels, chassis box, hit box and camera seats, then moves the model onto the shared wheel convention. |

### `src/gameplay/`
| Area | Files |
|---|---|
| Survival | [Survival.ts](src/gameplay/run/Survival.ts) (pure fuel/damage/refill math), [RunStats.ts](src/gameplay/run/RunStats.ts) (per-run fuel, health, coins, kills, distance), [Difficulty.ts](src/gameplay/run/Difficulty.ts) (scaling per night) |
| Pickups | [PickupPlacement.ts](src/gameplay/pickups/PickupPlacement.ts) (seeded spots), [PickupField.ts](src/gameplay/pickups/PickupField.ts) (draw + collect) |
| Zombies | [ZombieManager.ts](src/gameplay/zombies/ZombieManager.ts) (spawn, AI, attacks, deaths → `ZombieReport`), [ZombieRenderer.ts](src/gameplay/zombies/ZombieRenderer.ts) (GPU-instanced skinning), [ZombieAsset.ts](src/gameplay/zombies/ZombieAsset.ts) (loads baked animation assets), [HordePhysics.ts](src/gameplay/zombies/HordePhysics.ts) (grab/push forces on the truck), [BloodFX.ts](src/gameplay/zombies/BloodFX.ts) |
| Combat | [Weapons.ts](src/gameplay/weapons/Weapons.ts) (roof gun, grenades), [Explosions.ts](src/gameplay/weapons/Explosions.ts), [Props.ts](src/gameplay/props/Props.ts) (loads houses/rifle/grenade) |
| Persistence | [SaveGame.ts](src/gameplay/run/SaveGame.ts) (the single saved run), [Progression.ts](src/gameplay/career/Progression.ts) (bank, upgrades, vehicles, bests; `applyUpgrades` mutates `VehicleConfig`) |
| Messaging | [Events.ts](src/gameplay/run/Events.ts) (typed `EventBus`) |

### `src/config/` — data and tuning
| File | Role |
|---|---|
| [VehicleConfig.ts](src/config/VehicleConfig.ts) | Live truck tuning. **Mutable**: upgrades write into it, physics reads it. |
| [Vehicles.ts](src/config/Vehicles.ts) | Vehicle roster: each = `STOCK` + `tune`, plus its model. `activateVehicle` copies the chosen one into `VehicleConfig` (and re-applies upgrades). |
| [GameplayConfig.ts](src/config/GameplayConfig.ts) | Zombie types, pickups, difficulty, drops. |
| [WorldConfig.ts](src/config/WorldConfig.ts) | Chunk size, view radius, origin-shift distance. |
| [Settings.ts](src/config/Settings.ts) | Player settings, quality presets, camera modes (persisted). |
| [UpgradeConfig.ts](src/config/UpgradeConfig.ts) | Garage upgrades. |
| [Tips.ts](src/config/Tips.ts), [Credits.ts](src/config/Credits.ts), [Version.ts](src/config/Version.ts) | Tips text, credits, app version. |

### Other folders
| Folder | Contents |
|---|---|
| `physics/` | [PhysicsWorld.ts](src/physics/PhysicsWorld.ts) (Rapier wrapper, raycasts), [HeightfieldCollider.ts](src/physics/HeightfieldCollider.ts) (terrain + tree colliders per chunk) |
| `environment/` | Sky, DayNight (sun, time of day), Weather + Rain, Birds |
| `camera/` | [FollowCamera.ts](src/camera/FollowCamera.ts) — chase / far / hood / cockpit, drag & zoom |
| `render/` | [PostProcessing.ts](src/render/PostProcessing.ts) — bloom + output passes |
| `audio/` | [AudioManager.ts](src/audio/AudioManager.ts) — engine, ambience, music, zombies, UI clicks |
| `input/` | [InputManager.ts](src/input/InputManager.ts) — keyboard + touch, rebinding, `ControlState` |
| `ui/` | Plain DOM, no framework. [dom.ts](src/ui/dom.ts) has `h()` and the `Layer` base class all screens extend. HUD / TouchControls / FlipPrompt belong to **Game**; menu screens belong to **App**. Styles in [ui.css](src/ui/ui.css). |

---

### Keeping the frame rate up

Weak laptops are held back by pixels, by draw commands and by work that lands in one frame. The rules that keep those down:

- **Starting level**: `levelForChip` in [Settings.ts](src/config/Settings.ts) picks the preset from the graphics chip's name: built-in graphics Medium, old chips Low, graphics cards and Apple chips High.
- **Automatic adjusting**: `AutoQuality` (same file, fed by `Game.autoQuality`) lowers quality below about 28 fps and tries more pixels again after a smooth spell.
- **Medium is lighter**: 80% resolution and no `fineDetail` (cheaper edge smoothing, ground detail only close by). High keeps full detail.
- **Nothing heavy in one frame**: the terrain workers also build grass, plants and river tiles ([GroundTiles.ts](src/world/GroundTiles.ts)); roadside props, lamps, tunnel entrances and tree colliders are spread over several frames.
- **Shaders compile behind the loading screen**: use `showInstances` from [Instances.ts](src/render/Instances.ts) for instanced meshes that can be empty. While `warming.on` they stay visible, so their shader is ready before play.
- **Few draw commands**: props are instanced per model and 128 m block, cables are one mesh, and a car casts one merged shadow (`body-shadow`).

## 7. Asset pipeline

Raw models (`.glb` / `.zip` in the repo root) are converted **offline** by Node scripts into compact files under `public/models/`:

| Script | Input → Output |
|---|---|
| [extract-vegetation.mjs](scripts/extract-vegetation.mjs) (+ [vegetation-pieces.mjs](scripts/vegetation-pieces.mjs)) | `low_poly_tree_pack.glb` → `vegetation.json` |
| [build-zombie.mjs](scripts/build-zombie.mjs) | rigged zombie → `zombie` / `walker` / `crawler` `.json` + `.bin` (animations baked into a texture) |
| [build-props.mjs](scripts/build-props.mjs) | houses, rifle, grenade → `props.json` + `props.bin` (colours baked into vertices) |
| [decimate-vehicle.mjs](scripts/decimate-vehicle.mjs) | `range_rover_classic_1991_low_poly.glb` → `public/models/vehicles/rangerover.glb` |

Audio lives in `public/audio/`, textures in `public/textures/`.

---

## 8. Tests & docs

- Tests are `*.test.ts` next to their code (world, lakes, houses, vehicle handling, zombies, horde, progression, gameplay, input). Run with `npm test`. They run headless (e.g. `Vehicle` uses a box placeholder).
- [Plan.md](Plan.md) — milestones M0–M10 (M10 multiplayer is last).
- [GaragePlan.md](GaragePlan.md) — the vehicles & armory expansion currently in progress.

## 9. Work in progress

The garage expansion is in progress (Phase 2 of 4 complete): vehicles boot from the equipped choice, can be bought/equipped from the Vehicles tab and are kept in the saved run. Next is the Armory (`Weapons.ts` data, roof mounts and the Armory tab), then the tank and buggy.

## 10. Commands

```bash
npm run dev        # Vite dev server
npm run build      # typecheck + production build
npm test           # Vitest
npm run typecheck  # tsc only
```

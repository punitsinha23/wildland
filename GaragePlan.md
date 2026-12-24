# Wildlands — Garage Expansion Plan (Vehicles & Armory)

Turn the garage from an upgrades-only screen into the game's long-term goal: **buy new vehicles**, **buy shop-only weapons**, and **equip them for every run**. Coins already bank when you save or when a run ends (see `gameplay/career/Progression.ts`), so everything here is bought from the same bank.

Status: **Phase 3 implementation underway** (as of 2026-12-03; see the checklist in §8). Vehicle/upgrade work is complete; the Armory shop, ownership, run saves, roof mounting, and weapon firing are now connected. Remaining Phase 3 work is visual asset review, per-weapon audio, and gameplay verification.

> **Where the code differs from this plan so far:**
> - `selectVehicle(def, fit)` (§4.1) is split in two in `config/Vehicles.ts`: `vehicleConfig(def, measured)` builds the config and `activateVehicle(cfg)` writes it into the live `VehicleConfig`.
> - `VehicleModelDef` uses `front` (a regex naming a front wheel; the model is turned so it faces +Z) and `autoFit: boolean`. A model with no named `front` part can set `yaw` instead (the Drifter's jeep FBX).
> - Per-vehicle positions (zombie hit box, hood and cockpit cameras, dashboard, rifle window, headlight) live in a new `VehicleConfig.layout` block.
> - `Progress.owned` is a list of vehicle ids (the Drifter is always in it) and buying a vehicle equips it immediately; `SavedRun.vehicleId` lets Continue restore the car the run was saved in.

---

## 1. Goals

1. **Vehicles tab:** buy a vehicle once, own it forever, pick which one to drive. Each one plays clearly differently (speed, grip, toughness, fuel).
2. **Armory tab:** buy weapons that are **never found on the map**, and equip one on the vehicle. It shows on the roof and swivels to its target.
3. **Upgrades stay as they are** (fuel tank, armour, ram bumper, engine, tyres), and apply to whichever vehicle you drive.
4. **Saved games remember the vehicle and weapon,** so Continue resumes in the same setup.
5. **Phones stay smooth:** only the selected vehicle's model is loaded, and heavy models are slimmed down.

### Decisions (defaults, change any of them here)

| Question | Decision | Why |
|---|---|---|
| Upgrades per vehicle or shared? | **Shared** | They're % bonuses on top of each vehicle's own stats; buying a new car never wipes your progress. |
| One weapon slot or two? | The garage weapon and standard rifle have separate ammo reserves; switch between them with Q or the touch button. The garage weapon fires from the side window. | Keeps the standard rifle available after the selected weapon runs out. |
| Tank? | **Planned as the endgame vehicle (Phase 4), but not currently playable or present as an asset.** | Re-add its model when tank handling and turret gameplay are implemented. |
| Buggy? | **Waits** until its wheels are separated (see §2). | Its wheels are merged into the body mesh, so they can't spin or steer. |
| Hazmat zombie? | **Out of scope here;** separate task later. | Not a garage item. |

---

## 2. The new assets (inspected)

| File | Contents | Triangles | Wheels / parts | Verdict |
|---|---|---|---|---|
| `low-poly-ferrari-br20.zip` → `source/Ferrari BR20.fbx` (187 KB) | supercar | small | `BR20` body + `FL_Wheel`, `FR_Wheel`, `BL_Wheel`, `BR_Wheel` | ✅ **Ideal.** Wheels are separate and named. |
| `range_rover_classic_1991_low_poly.glb` (2.8 MB) | classic SUV with interior | **~54,000** | `Body`, `Interior`, `Tire1–5` + `Rims1–5` (two meshes per wheel; #5 is the spare on the back) | ✅ Usable. **Needs decimating** for phones (target ≤ 15k). |
| `past_glory_buggy_-_pubg_mobile.glb` (2.8 MB) | dune buggy | ~13,500 | only `Part1`, `Part2`: **wheels merged into the body** | ⚠️ Blocked until the wheels are split (Blender: select wheel faces → separate). |
| `low-poly-t-62.zip` → `source/model.gltf` + 8 textures | T-62 tank | ~16,600 | 105 small meshes named `cylinder` / `cuboid` / `bone2…`; tracks, not wheels | ⚠️ Works with custom handling: find the turret parts, hide-wheel physics (§5.6). |
| `guns-low-poly.zip` → `source/Guns.fbx` (632 KB) + `GradientCG.png` | weapon pack | small | 14 models: `MG1–5`, `GL1`, `RPG`, `SNIPER1`, `MSR`, `BE1–5` | ✅ Separate models. `BE1–5` unknown: render them before deciding (§6.2). |
| `zombie_hazmat.glb` (9 MB) | rigged zombie, 4 animations | ~15,500 | Mixamo skeleton | Not part of this plan. |

**Where the files will live:** `public/models/vehicles/{rangerover.glb, ferrari.fbx, buggy.glb}` and `public/models/weapons/guns.fbx`. The T-62 is a future Phase 4 vehicle; its unused model asset has been removed until implementation. The root downloads stay out of Git: the zips are already ignored, and `/*.glb` should be added to `.gitignore`.

**Licences:** check each model page (Sketchfab etc.) and add the authors to `src/config/Credits.ts`, like the existing assets.

---

## 3. What the code does today (and what has to change)

| Area | Today | Problem for multiple vehicles |
|---|---|---|
| `config/VehicleConfig.ts` | One mutable object, imported live by 13 files; the debug panel edits it. | Fine as the **active** config, but it needs to be filled from a vehicle definition. |
| `vehicle/VehicleModel.ts` | FBX only; assumes the model faces **+X in centimetres** (`rotation.y = -π/2`, fixed `scale`, fixed `offset`). | GLB and glTF need `GLTFLoader`; orientation, scale and offset must come from the vehicle definition. |
| `vehicle/Vehicle.ts` `useModel()` | Finds wheels by `/wheel/i` and attaches **one** mesh per wheel, the nearest to each physics mount. | The Range Rover's wheels are `Tire*` + `Rims*` (two meshes each) plus a spare; the tank has none. |
| Wheel mounts (`VehicleConfig.wheel`) | Hand-tuned for the jeep: `x 1.197`, `frontZ ±1.2075`, radii `0.425 / 0.468`. | Every new model would need hand-tuning, so **auto-fit** them instead (§5.2). |
| `main.ts` | Loads the jeep model at boot, along with everything else. | Load only the **selected** vehicle; load another when it's bought or selected. |
| `core/Game.ts` | Builds one `Vehicle` in the constructor; `Weapons` is given `vehicle.root`; the cockpit dashboard is added to `vehicle.root`. | Needs `setVehicle()` to swap at the menu: remove the old body and model, build the new one, re-attach the dashboard and weapons. |
| `gameplay/zombies/ZombieManager.ts` | Truck hit box is hard-coded: `CAR_HALF_WIDTH 1.05`, `CAR_FRONT 2.25`, `CAR_BACK −2.9`. | Must come from the active vehicle's size. |
| `camera/FollowCamera.ts` | `hoodOffset (0, 1.5, 0.4)` and `cockpitOffset (0.24, 0.97, −0.45)` are tuned for the jeep; the first-person dashboard lives in `Game.ts`. | Per-vehicle camera seats, derived from the model with optional overrides. |
| `gameplay/career/Progression.ts` | Upgrade "stock" values are snapshotted **once at module load** (`base` map). | After switching vehicles the stock values change, so the snapshot must be re-taken from the active vehicle. |
| `gameplay/weapons/Weapons.ts` + `GameplayConfig.weapons` | One hard-coded rifle (fire rate 6/s, range 35 m) firing from the side windows, plus grenades. | Becomes data-driven: a list of weapon definitions (§6). |
| `gameplay/run/SaveGame.ts` | Saves stats, weapons (`hasGun`, `ammo`, `grenades`), position, time. | Also save `vehicleId` and `weaponId`. |
| `ui/Garage.ts` | Upgrade cards, personal bests, bank. | Becomes three tabs. |

---

## 4. Data model

### 4.1 Vehicles — `src/config/Vehicles.ts` (new)

```ts
export interface VehicleDef {
    id: 'drifter' | 'rangerover' | 'ferrari' | 'buggy' | 'tank';
    name: string;
    price: number;                 // 0 = owned from the start
    blurb: string;                 // one line for the card
    stats: { speed: number; grip: number; armour: number; fuel: number }; // 1–5 for the card's bars
    model: {
        url: string;               // e.g. 'models/vehicles/ferrari.fbx'
        length: number;            // target length in metres; the scale is computed from it
        yaw: number;               // turn so the model faces +Z (verified by screenshot)
        wheels: string;            // RegExp source for wheel parts, e.g. '^(Tire|Rims)[1-4]'
        drop?: string;             // parts to remove (baked smoke, the spare wheel…)
        cockpit?: [number, number, number]; // first-person eye (car space), else derived
    };
    /** Handling differences from the stock Drifter, merged over a copy of it. */
    tune: DeepPartial<VehicleConfigType>;
}
```

- **`STOCK`** is a deep copy of today's `VehicleConfig`, taken before any upgrade or tuning.
- **`selectVehicle(def, fit)`** writes `STOCK` + `def.tune` + the auto-fit result (§5.2) **into the existing `VehicleConfig` object in place**, so all 13 importers keep working unchanged. It then re-snapshots the upgrade stock values and re-applies the upgrade levels.

### 4.2 Weapons — `src/config/WeaponDefs.ts` (new)

```ts
export interface WeaponDef {
    id: 'rifle' | 'lmg' | 'hmg' | 'sniper' | 'launcher' | 'rpg';
    name: string; price: number; blurb: string;
    model: string;                 // node name in Guns.fbx ('MG1', 'SNIPER1', 'GL1', 'RPG'…), or null for the rifle
    shot: 'bullet' | 'grenade' | 'rocket';
    fireRate: number;              // shots per second while held
    range: number;                 // m
    cone: number;                  // auto-aim half-angle (rad)
    damage: number;                // "bullets" worth per hit (zombies need 2–3)
    pierce?: number;               // extra zombies one shot passes through
    blastRadius?: number;          // for grenade / rocket
    ammo: { start: number; perPickup: number; max: number };
}
```

The current rifle becomes the `rifle` entry, with the same numbers as `GameplayConfig.weapons`. Grenades (G) stay as they are, separate from the mounted slot.

### 4.3 Progress and saves

`Progress` (in `gameplay/career/Progression.ts`) gains:

```ts
owned: { vehicles: VehicleId[]; weapons: WeaponId[] };   // starts ['drifter'], ['rifle']
equipped: { vehicle: VehicleId; weapon: WeaponId };      // starts drifter / rifle
```

- `loadProgress` defaults missing fields, so old saves get the starting kit. `buyVehicle` and `buyWeapon` go through the same atomic "reload → check bank → spend → save" path as `purchaseUpgrade`.
- `SavedRun` (in `gameplay/run/SaveGame.ts`) gains `vehicleId` and `weaponId`. Continuing a save uses those. If a saved run's vehicle is somehow no longer owned, fall back to the equipped one.

---

## 5. Vehicles: how it works

### 5.1 Loading (`vehicle/VehicleModel.ts`)
- Choose the loader by extension: `.fbx` → `FBXLoader` (existing path, keeps the Phong → PBR conversion and `compactGroups`); `.glb` / `.gltf` → `GLTFLoader`, which already has PBR materials.
- Apply `yaw`, compute the scale from the bounding box length versus `model.length`, then remove the `drop` parts.
- Cache loaded models by id. **Boot loads only the equipped vehicle.** Others load when selected in the garage, with a spinner on the card.

### 5.2 Auto-fit: physics built from the model
After normalising the model (faces +Z, metres):
1. Collect the wheel parts (`model.wheels` regex) and **group them into four wheels** by quadrant (left/right × front/back). Tire and rim meshes of the same wheel land in the same group; a spare outside the four groups stays part of the body.
2. From each group's bounding box: **wheel centre**, **radius** (half the height), **width** (x extent).
3. Write into the config: `wheel.x` (average |x|), `frontZ` / `rearZ`, `radiusFront` / `radiusRear`, `width`.
4. **Mount height:** static sag = `mass · g / 4 / suspension.stiffness`; `frontY` / `rearY` = wheel centre y + (`restLength` − sag). The wheels then rest exactly where the model draws them.
5. **Shift the whole model vertically** so the wheel centres sit at y ≈ −0.45, the same convention as the jeep. That keeps the centre of mass and camera numbers sensible.
6. **Chassis box** from the body's bounding box without the wheels: `halfWidth`, `halfLength`, `offsetZ`; the bottom is raised to at least **0.25 m above the ground**, so low cars (the Ferrari) don't scrape on every bump. It keeps the rounded edges from the invisible-wall fix.
7. **Headlight, hood camera and first-person eye** come from the body box (front bumper, roof line, left seat), with an optional `cockpit` override per vehicle.
8. **The zombie hit box** (`ZombieManager`) is set from the chassis box.

In `Vehicle.useModel()`: attach **every** mesh of a wheel group to that wheel's spinner, not just the nearest one.

### 5.3 Swapping at the menu (`Game.setVehicle(def)`)
- Remove the old vehicle: its rigid body from the physics world, `root` from the scene, and dispose its geometry and materials.
- Build the new `Vehicle` at the spawn point, re-add the cockpit dashboard, rebuild `Weapons` with the new `root` (or give `Weapons` a `setTruck(root)`), and snap the camera.
- **Only allowed in the menu state.** The parked car behind the main menu then works as a **free 3D preview** while you browse the Vehicles tab.

### 5.4 Roster and tuning targets

| Vehicle | Price | Character | Tuning (vs the Drifter) |
|---|---|---|---|
| **Drifter** (jeep) | free | balanced | — |
| **Range Rover Classic** | 1,200 | heavy, tough, long range | mass +20%, `damageTaken` −20%, tank +30%, torque +10%, grip −5%, softer suspension |
| **Ferrari BR20** | 2,500 | fastest, fragile, hates dirt | mass −35%, torque +40%, top gears longer, `damageTaken` +30%, tank −30%, grip on grass/mud −20%, low clearance |
| **Buggy** (after its wheels are split) | 900 | light, agile, great jumps | mass −45%, grip +10%, air control +50%, `damageTaken` +20%, small tank |
| **T-62 tank** (Phase 4) | 6,000 | crushes everything, slow, thirsty | top speed ~45 km/h, kill speed 0 (any touch kills), `damageTaken` −70%, can't be rolled by the horde, fuel burn ×2.5, built-in cannon (§6.4) |

Every vehicle must pass the existing handling checks in `vehicle/Handling.test.ts`, run per vehicle: climbs a 30° slope, lands a 10 m drop, doesn't flip on small bumps, stops on a hill.

---

## 6. Armory: how it works

### 6.1 Rules
- Shop weapons are **never** placed on the map; blue beams stay as rifle pickups.
- **Blue-beam pickups refill ammo for whatever is equipped** (`ammo.perPickup` of that weapon).
- The equipped weapon is **mounted on the roof**: the model from `Guns.fbx` sits at a roof mount point (top of the chassis box) and **swivels toward its target**. The rifle keeps firing from the side windows as today.
- Controls are unchanged: hold F / Shoot. Auto-aim works for every weapon; manual aim stays a laptop setting.

### 6.2 Weapon list

| Weapon | Model | Price | Shot | Fire rate | Range | Ammo (start / pickup / max) | Role |
|---|---|---|---|---|---|---|---|
| Rifle (free) | — (window) | 0 | bullet | 6/s | 35 m | 60 / 60 / 300 | today's gun |
| **Light MG** | `MG1` | 800 | bullet | 10/s | 40 m | 150 / 120 / 500 | sprays crowds |
| **Heavy MG** | `MG3` | 1,600 | bullet, damage ×2 | 8/s | 50 m | 120 / 100 / 400 | shreds runners |
| **Sniper** | `SNIPER1` (`MSR` as a skin) | 1,200 | bullet, one-shot, pierce 2 | 1.2/s | 90 m | 20 / 15 / 60 | picks off crawlers early |
| **Grenade launcher** | `GL1` | 1,600 | grenade, blast 6 m | 1/s | 45 m | 12 / 8 / 36 | aimed at the biggest group |
| **RPG** | `RPG` | 2,500 | rocket, blast 9 m | 0.4/s | 60 m | 4 / 3 / 12 | clears a horde hanging on |

**`BE1–5` and the other `MG` variants:** render the whole pack to a contact sheet first. If `BE*` are blades, they become a cosmetic **ram bumper** for the existing Ram upgrade. Spare MG models can be tiers or looks.

### 6.3 Code (`gameplay/weapons/Weapons.ts`)
- Constructor takes the active `WeaponDef` (and `setWeapon(def)` for swapping at the menu).
- `update()` uses `def.fireRate`, `def.range`, `def.cone`. `bullet` keeps today's hit-scan path (with `pierce` and `damage`); `grenade` reuses the existing grenade arc; `rocket` is a fast straight projectile that calls the existing `Game.detonate()`.
- Tracers, muzzle flash and the gunshot sound per weapon (the RPG and launcher get a "thump").
- `GameplayConfig.weapons` keeps only shared settings (grenade fuse, aim modes); per-gun numbers move to `WeaponDefs.ts`.

### 6.4 Tank cannon
The tank's built-in weapon is the `rocket` shot type from the turret (blast 10 m, 3 s reload, unlimited ammo). Its turret mesh rotates to the target the same way roof mounts do.

---

## 7. Garage UI (`ui/Garage.ts`)

```
┌ Garage ───────────────────────────────── ◉ 1,240 ┐
│  [Vehicles]   Armory   Upgrades                     │
│ ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌─────────┐ │
│ │ Drifter  │ │ Range R. │ │ Ferrari  │ │  T-62   │ │
│ │ speed ▮▮▮│ │ speed ▮▮ │ │ speed ▮▮▮▮▮ ...       │ │
│ │ [Driving]│ │ ◉ 1,200  │ │ ◉ 2,500  │ │ 🔒 6,000 │ │
│ └──────────┘ └──────────┘ └──────────┘ └─────────┘ │
│ Personal bests …                           [Back]   │
└─────────────────────────────────────────────────────┘
```

- **Tabs:** Vehicles · Armory · Upgrades (today's cards). Same tab style as Settings.
- **Card states:**
  - **Buy** (◉ price; disabled if you can't afford it)
  - **Equip**
  - **Equipped** (highlighted)
  - **Loading** (model downloading)
- **Vehicles:** stat bars (speed, grip, armour, fuel) and the blurb. Selecting one swaps the parked car behind the menu (§5.3).
- **Armory:** stats (fire rate, range, ammo, blast), a 2D icon rendered from the model once and cached as an image, Buy / Equip.
- **Phones:** keep the landscape layout (`max-height: 520px`) at one row of cards that scrolls sideways; the bank stays visible.
- **Main menu:** the Garage button shows the equipped vehicle's name next to the coin chip.
- **Pause menu and HUD:** nothing new; the HUD ammo chip shows the equipped weapon's icon.

---

## 8. Phases

Each phase ends playable and is committed and pushed on its own.

### Phase 1: Multiple vehicles under the hood
- [x] Move the active vehicle assets into `public/models/vehicles/` (`rangerover.glb`, `ferrari.fbx`) and `public/models/weapons/` (`guns.fbx`); add `/*.glb` to `.gitignore`.
- [x] `config/Vehicles.ts` with `STOCK`, `VehicleDef`, Drifter, Range Rover and Ferrari (plus `vehicleDef`, `vehicleConfig`, `activateVehicle`).
- [x] `VehicleConfig.model.wheels` and a `VehicleConfig.layout` block (hit box, camera seats, dashboard, window, headlight) hold the per-vehicle values.
- [x] Generic loader (FBX + GLB/glTF), `front` / `length`, drop parts.
- [x] Auto-fit (§5.2): `vehicle/AutoFit.ts` wired into the loader; `Vehicle.useModel()` attaches every part of each wheel group.
- [x] Make `ZombieManager`, `FollowCamera`, `Weapons` and the headlight read `VehicleConfig.layout` instead of their hard-coded jeep numbers.
- [x] `Game.setVehicle()`.
- [x] Re-snapshot upgrade stock values per vehicle in `Progression.ts`.
- [x] Temporary picker for testing: `?vehicle=ferrari` in the address.
- [x] Decimate the Range Rover (≤ 15k triangles) with `scripts/decimate-vehicle.mjs` → `public/models/vehicles/rangerover.glb`.
- [x] Tests: auto-fit puts the wheels within 5 cm of the model's wheels; the handling checks pass for every vehicle; upgrades apply on top of each vehicle's stock values.
- **Done when:** you can drive the Range Rover and the Ferrari via `?vehicle=`, the wheels sit in their arches, spin and steer, and each feels different.

### Phase 2: Vehicles tab
- [x] `Progress.owned` / `equipped`, with defaults for old saves; `buyVehicle()` / `equipVehicle()` (atomic, like `purchaseUpgrade`). Buying also equips.
- [x] Tabs in `Garage.ts`; vehicle cards with stat bars and Buy / Equip / Equipped / Loading.
- [x] Preview swap behind the menu; boot loads only the equipped vehicle.
- [x] `SavedRun.vehicleId`; Continue uses it (even if the garage has equipped another car since).
- [x] Tests: can't buy without coins, buying twice doesn't charge twice, equip persists, old progress files load.
- **Done when:** you buy the Range Rover in the garage, drive it, save, quit, and Continue in it.

### Phase 3: Armory
- [ ] Contact sheet of `Guns.fbx` → name the `BE*` and `MG*` models; extract them through the props pipeline.
- [x] `config/WeaponDefs.ts`; data-driven `Weapons.ts` (bullet / grenade / rocket, pierce, damage, per-weapon ammo).
- [ ] Roof mount and swivel; per-weapon sounds and tracers. (Mount/swivel and bullet tracers are implemented; weapon-specific sounds remain.)
- [x] Armory tab; persistent weapon ownership/equipment; `SavedRun.weaponId`.
- [x] Rifle pickups refill the equipped weapon.
- [ ] Tests: fire rate and range respected, pierce hits two, rockets detonate, ammo caps.
- **Done when:** you buy the Light MG, see it on the roof, it swivels and sprays a horde, and the blue beams refill it.

### Phase 4: Specials
- [ ] **Tank:** find the turret and hull parts (by position or node), hidden-wheel physics, turret aim, cannon, tuning limits; it must still be beatable (fuel and slowness).
- [ ] **Buggy:** once its wheels are separated, add it with the normal flow (one data entry plus tuning).
- [ ] Credits for every new asset.

---

## 9. Economy

A run earns roughly **100–250 coins**. Maxing every current upgrade costs about **6,750**.

| Goal | Coins | ≈ runs |
|---|---|---|
| First weapon (Light MG) | 800 | 4–6 |
| Range Rover | 1,200 | 6–9 |
| Ferrari | 2,500 | 12–18 |
| RPG | 2,500 | 12–18 |
| T-62 | 6,000 | 30–45 |

These are first guesses. Tune them after playtesting so there's always something affordable within 2–3 runs. All prices sit in the data files, so this is a numbers-only change.

---

## 10. Risks

| Risk | Mitigation |
|---|---|
| Auto-fit gets a model's orientation or wheels wrong | `yaw` per vehicle, checked with a screenshot; a test asserts the wheel positions; per-vehicle overrides allowed. |
| The Ferrari's low clearance makes it hit everything | Chassis box bottom kept ≥ 0.25 m above the ground (§5.2 step 6); softer bump damage. |
| Heavy models hurt phones | Decimation script; only the equipped car is loaded; the auto-quality guard stays the safety net. |
| Swapping vehicles leaks physics bodies or GPU memory | `setVehicle` removes and disposes everything; a test swaps 20 times and checks the body count. |
| Shop weapons make the game too easy | Ammo limits, prices, and only one mounted slot; the night horde still grows. |
| Old saves and progress break | All new fields have defaults; tests load old-format JSON. |

---

## 11. Files

**New:** `config/Vehicles.ts`, `config/WeaponDefs.ts`, `vehicle/AutoFit.ts`, `scripts/decimate-vehicle.mjs`, tests for auto-fit, vehicles and weapons.

**Changed:**
- `config/VehicleConfig.ts` (becomes the active copy)
- `vehicle/VehicleModel.ts`, `vehicle/Vehicle.ts`
- `core/Game.ts`, `core/App.ts`, `main.ts`
- `gameplay/weapons/Weapons.ts`, `gameplay/career/Progression.ts`, `gameplay/run/SaveGame.ts`
- `gameplay/zombies/ZombieManager.ts`, `camera/FollowCamera.ts`
- `ui/Garage.ts`, `ui/MainMenu.ts`, `ui/ui.css`
- `config/GameplayConfig.ts`, `config/Credits.ts`, `.gitignore`, `Plan.md` (link to this plan)

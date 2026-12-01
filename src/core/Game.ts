import * as THREE from 'three';
import { Time } from '@/core/Time';
import { Debug } from '@/core/Debug';
import { Sky } from '@/environment/Sky';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import { keyLabel, type InputManager } from '@/input/InputManager';
import { VehicleController } from '@/vehicle/VehicleController';
import { Vehicle } from '@/vehicle/Vehicle';
import { FollowCamera } from '@/camera/FollowCamera';
import { VehicleConfig } from '@/config/VehicleConfig';
import { WorldConfig } from '@/config/WorldConfig';
import type { AudioManager } from '@/audio/AudioManager';
import { FlipPrompt } from '@/ui/FlipPrompt';
import { HUD } from '@/ui/HUD';
import { DayNight } from '@/environment/DayNight';
import { Vegetation } from '@/world/Vegetation';
import { Grass } from '@/world/Grass';
import { Dust } from '@/vehicle/Dust';
import { PostProcessing } from '@/render/PostProcessing';
import { Birds } from '@/environment/Birds';
import type { VegetationAsset } from '@/world/VegetationAssets';
import { CameraModes, saveSettings, type PlayerSettings } from '@/config/Settings';
import { addDriving, newRunStats, type RunStats } from '@/gameplay/RunStats';
import { GameplayConfig } from '@/config/GameplayConfig';
import { PickupField } from '@/gameplay/PickupField';
import { applyDamage, burnFuel, crashDamage, refill } from '@/gameplay/Survival';
import { EventBus, type GameEvents } from '@/gameplay/Events';
import type { PickupType } from '@/gameplay/PickupPlacement';
import type { ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import { ZombieManager } from '@/gameplay/zombies/ZombieManager';
import { BloodFX } from '@/gameplay/zombies/BloodFX';
import { applyHordeForces, type HordeContact } from '@/gameplay/zombies/HordePhysics';

/**
 * What the simulation is doing:
 * - menu:     the world is alive behind the main menu (wind, birds), the car is parked and
 *             the camera slowly circles it; no physics, the clock doesn't move
 * - loading:  terrain streams in and the scene renders (behind the loading screen); the car is frozen
 * - playing:  everything runs
 * - paused / gameOver: the frame keeps rendering, but physics, the clock and sound are frozen
 */
/** Most velocity change (m/s) normal driving can cause in 0.2 s: hard braking or a sharp turn (~1 g). */
const DRIVING_DV = 2;
/** Velocity change beyond DRIVING_DV (m/s in 0.2 s) that counts as a hit and starts measuring a crash. */
const HIT_TRIGGER = 2.5;
/** How far the tyres keep printing blood after a kill. */
const BLOODY_TIRE_METRES = 30;

export type RunState = 'menu' | 'loading' | 'playing' | 'paused' | 'gameOver';

export interface GameOptions {
    seed: string;
    settings: PlayerSettings;
    input: InputManager;
    audio?: AudioManager;
    vehicleModel?: THREE.Group;
    vegetationAssets?: VegetationAsset[];
    zombieAsset?: ZombieAsset;
}

/** Owns the world, the car and every per-frame system, and runs the main loop. */
export class Game {
    private renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2000);
    private time = new Time();
    private debug = new Debug();

    private physics = new PhysicsWorld(this.time.fixedDt);
    private world: World;
    private sky: Sky;
    private input: InputManager;
    private controller = new VehicleController(VehicleConfig);
    private vehicle: Vehicle;
    private followCam: FollowCamera;
    private audio?: AudioManager;
    private flipPrompt = new FlipPrompt(() => this.resetVehicle());
    private settings: PlayerSettings;
    private dayNight: DayNight;
    private vegetation?: Vegetation;
    private grass?: Grass;
    private dust: Dust;
    private post: PostProcessing;
    private birds: Birds;

    readonly hud = new HUD();
    readonly stats: RunStats = newRunStats();
    private _state: RunState = 'paused'; // App moves it to 'menu' or 'loading' right after construction
    /** Pickups, damage, run over… (HUD, sound and App listen; later the network layer too). */
    readonly events = new EventBus<GameEvents>();
    private pickups: PickupField;
    private zombies?: ZombieManager;
    private blood: BloodFX;
    /** Zombie claw damage builds up here and flashes the screen in bigger steps. */
    private clawDamage = 0;
    /** Metres of bloody tyre tracks left after running something over, and distance since the last mark. */
    private bloodyTires = 0;
    /** Zombies touching the truck (from the last zombie update), pushed on it every physics step. */
    private horde: HordeContact[] = [];
    private hordeWarned = 0;
    private tireMark = 0;
    /** Developer cheats (debug panel). */
    private cheats = { infiniteFuel: false, invincible: false };
    // Run-end and warning timers (seconds).
    private emptyTime = 0;
    private stalledTime = 0;
    private warnTimer = 0;
    private guideTimer = 0;
    private lowWarned = false;
    private guide: { x: number; z: number } | null = null;

    // Spawn point in WORLD coordinates (stable across origin shifts) for restarts.
    private spawnWX: number;
    private spawnWZ: number;
    // Car position last frame in world coordinates, for the distance counter.
    private lastWX = 0;
    private lastWZ = 0;
    // Impact detection (landing thuds now; damage in M6).
    private airTime = 0;
    private fallSpeed = 0;
    /** The crash being measured right now (see detectImpacts). */
    private hit = { open: false, timer: 0, cooldown: 0, crash: 0, landing: 0, refX: 0, refZ: 0 };
    /** Horizontal velocity over the last 0.2 s (x, z pairs), for crash detection. */
    private velHistory = new Float32Array(12 * 2);
    private velIndex = 0;
    private velFilled = 0;
    /** Last measured crash, for the F3 readout (speed lost in m/s, health lost 0..1). */
    private lastHit = { crash: 0, landing: 0, damage: 0 };
    private graphicsKey = '';
    private bearingDir = new THREE.Vector3();
    private loadingFrames = 0;
    /** Showcase camera angle around the parked car (menu). */
    private showcaseAngle = 2.4;
    private showcaseLook = new THREE.Vector3();
    private showcaseRight = new THREE.Vector3();
    readonly seed: string;

    constructor(o: GameOptions) {
        this.settings = o.settings;
        this.seed = o.seed;
        this.input = o.input;
        this.audio = o.audio;
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        document.body.prepend(this.renderer.domElement);

        this.sky = new Sky(this.scene, this.renderer);
        this.dayNight = new DayNight(this.settings.timeOfDay, this.settings.timeScale);

        // The world: start on a gentle trail near the world origin, ground built right away.
        this.world = new World(this.scene, this.physics, { ...WorldConfig, seed: o.seed });
        this.world.chunks.setViewRadius(this.settings.viewRadius);
        if (o.vegetationAssets) {
            const s = this.settings;
            this.vegetation = new Vegetation(this.scene, o.vegetationAssets, this.world.origin, WorldConfig.chunkSize, {
                treeRadius: s.treeRadius, detailRing: 1, treeDensity: s.treeDensity, castShadows: s.vegetationShadows,
            });
            this.world.chunks.onVegetation = (cx, cz, data) => this.vegetation!.setChunk(cx, cz, data);
        }
        this.grass = new Grass(this.scene, this.world.generator, this.world.origin, this.settings.grassRadius);
        this.dust = new Dust(this.scene);
        this.birds = new Birds(this.scene, (x, z) => this.world.heightAt(x, z));
        this.post = new PostProcessing(this.renderer, this.scene, this.camera);
        this.renderer.info.autoReset = false; // several passes per frame: count them all
        const start = this.world.generator.findSpawn(0, 0);
        this.spawnWX = start.x;
        this.spawnWZ = start.z;
        this.world.prepare(start.x, start.z);
        const spawn = new THREE.Vector3(start.x, this.world.heightAt(start.x, start.z) + 1.2, start.z);
        this.vehicle = new Vehicle(this.physics, VehicleConfig, spawn, (x, z) => this.world.surfaceAt(x, z), o.vehicleModel);
        this.scene.add(this.vehicle.root);
        this.markPosition();

        this.pickups = new PickupField(this.scene, this.world.generator, this.world.origin, this.spawnWX, this.spawnWZ);
        void this.pickups.loadModels();
        this.blood = new BloodFX(this.scene, (x, z) => this.world.heightAt(x, z));
        if (o.zombieAsset) {
            const gen = this.world.generator;
            this.zombies = new ZombieManager(this.scene, o.zombieAsset,
                { height: (x, z) => gen.height(x, z), slope: (x, z) => gen.slope(x, z) }, gen.seedHash);
        }
        this.listen();

        this.followCam = new FollowCamera(this.camera, (x, z) => this.world.heightAt(x, z), this.renderer.domElement);
        this.followCam.setMode(this.settings.cameraMode);
        this.debug.addVehicle(VehicleConfig);
        this.debug.addCamera(this.followCam);
        this.buildDebugPanel();
        this.applySettings();

        addEventListener('resize', () => {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
            this.post.setSize(innerWidth, innerHeight, this.settings.resolutionScale);
        });
    }

    get state(): RunState { return this._state; }

    setState(s: RunState): void {
        if (s === this._state) return;
        this._state = s;
        const playing = s === 'playing';
        this.input.clearPresses(); // no stale key presses from the menu
        this.time.discard();     // no physics catch-up for time spent in menus
        this.audio?.setGameSounds(playing);
        this.hud.setVisible(playing || s === 'paused' || s === 'gameOver');
        // Hidden behind a loading screen, terrain can take big bites per frame; behind the menu
        // the world is visible, so medium bites keep the showcase camera smooth.
        this.world.chunks.loadBudgetMs = s === 'loading' ? 40 : s === 'menu' ? 6 : null;
        if (!playing) this.flipPrompt.setVisible(false);
        if (playing) this.followCam.snap(); // from the showcase orbit straight to behind the car
    }

    /** Loading progress (0..1) of the terrain around the car; `done` when it's all built. */
    loadProgress(): { progress: number; done: boolean } {
        const cs = this.world.chunks.stats;
        const busy = cs.queued + cs.inFlight + cs.ready;
        return { progress: cs.chunks ? cs.meshes / cs.chunks : 0, done: busy === 0 && cs.meshes >= cs.chunks };
    }

    /** Push the current settings into the renderer, world, lighting and camera. Cheap when graphics didn't change. */
    applySettings(): void {
        const s = this.settings;
        this.followCam.settings.invertY = s.invertCameraY;
        this.followCam.settings.sensitivityScale = s.mouseSensitivity;
        this.debug.setVisible(s.showDebug);

        // Graphics changes rebuild chunks, shadow maps and render targets: only do it when something changed.
        const key = JSON.stringify([s.resolutionScale, s.viewRadius, s.shadowMapSize, s.grassRadius, s.treeDensity,
            s.vegetationShadows, s.treeRadius, s.dust, s.postEffects, s.glare]);
        if (key === this.graphicsKey) return;
        this.graphicsKey = key;
        this.renderer.setPixelRatio(s.resolutionScale);
        this.renderer.setSize(innerWidth, innerHeight);
        this.post.enabled = s.postEffects;
        this.post.glare = s.glare;
        this.post.setSize(innerWidth, innerHeight, s.resolutionScale);
        this.world.chunks.setViewRadius(s.viewRadius);
        this.sky.setViewDistance(s.viewRadius * WorldConfig.chunkSize);
        this.sky.setShadowMapSize(s.shadowMapSize);
        this.vegetation?.setOptions({ treeRadius: s.treeRadius, treeDensity: s.treeDensity, castShadows: s.vegetationShadows });
        this.grass?.setRadius(s.grassRadius);
        this.dust.enabled = s.dust;
    }

    /** Developer-only options (the player-facing ones live in the Settings menu). */
    private buildDebugPanel(): void {
        const s = this.settings;
        const f = this.debug.gui.addFolder('World & time');
        f.add(s, 'glare', 0, 2, 0.05).name('sun glare').onChange(() => { this.applySettings(); saveSettings(s); });
        f.add(this.dayNight, 'time', 0, 24, 0.1).name('time of day').listen().onFinishChange(() => { s.timeOfDay = this.dayNight.time; saveSettings(s); });
        f.add(this.dayNight, 'timeScale', 0, 60, 1).name('game min / real s').onChange((v: number) => { s.timeScale = v; saveSettings(s); });
        f.add({ gameOver: () => this.endRun('Test: ended from the debug panel') }, 'gameOver').name('test game over');
        f.close();
        const g = this.debug.gui.addFolder('Survival');
        g.add(this.stats, 'fuel', 0, 1, 0.01).listen();
        g.add(this.stats, 'health', 0, 1, 0.01).listen();
        g.add(this.cheats, 'infiniteFuel').name('infinite fuel');
        g.add(this.cheats, 'invincible');
        g.add(VehicleConfig.fuel, 'throttleBurn', 0, 2, 0.01).name('burn L/s (full throttle)');
        g.add(GameplayConfig.pickups, 'fuelAmount', 0.05, 1, 0.05).name('fuel per can');
        g.add(this.stats.inventory, 'fuel', 0, 3, 1).name('carried fuel cans').listen();
        g.add(this.stats.inventory, 'repair', 0, 3, 1).name('carried repair kits').listen();
        g.close();
        const z = this.debug.gui.addFolder('Zombies');
        const zc = GameplayConfig.zombies;
        if (this.zombies) z.add(this.zombies, 'spawning');
        z.add(zc, 'dayCount', 0, 60, 1).name('count by day');
        z.add(zc, 'nightCount', 0, 60, 1).name('count by night (start)');
        z.add(zc, 'nightMax', 0, 60, 1).name('count by night (max)');
        z.add(zc, 'maxGrabbers', 0, 40, 1).name('max hanging on');
        z.add(zc, 'runSpeed', 1, 10, 0.1).name('night run speed (m/s)');
        z.add(zc, 'dayChaseSpeed', 0.5, 6, 0.1).name('day chase speed (m/s)');
        z.add(zc, 'noticeDay', 5, 120, 1).name('notice distance (day)');
        z.add(zc, 'noticeNight', 5, 200, 1).name('notice distance (night)');
        z.add(zc, 'dayPatience', 1, 30, 1).name('day: give up after (s)');
        z.add(zc, 'herdRadius', 0, 120, 1).name('night: herd radius (m)');
        z.add(zc, 'killSpeed', 1, 15, 0.5).name('kill speed (m/s)');
        z.add(zc, 'attackDamagePerSecond', 0, 0.2, 0.005).name('claw damage /s');
        const hc = GameplayConfig.horde;
        z.add(hc, 'grabDrag', 0, 3000, 50).name('grab drag (N each)');
        z.add(hc, 'lift', 0, 4000, 50).name('rocking lift (N each)');
        z.add(hc, 'shove', 0, 3000, 50).name('shove (N each)');
        z.add(hc, 'block', 0, 5000, 100).name('blocking (N each)');
        z.add({ clear: () => this.zombies?.clear() }, 'clear').name('remove all');
        z.close();
    }

    /** Game events → HUD and sound. */
    private listen(): void {
        const litres = (f: number) => Math.round(f * VehicleConfig.fuel.capacity);
        this.events.on('pickup', (e) => {
            this.audio?.pickup(e.type);
            const name = e.type === 'fuel' ? '⛽ Fuel can' : '🔧 Repair kit';
            const key = keyLabel(this.input.bindings[e.type === 'fuel' ? 'useFuel' : 'useRepair'][0]);
            if (e.stored) this.hud.toast(`${name} stored (${this.stats.inventory[e.type]}) — press ${key} to use`, 2.4);
            else if (e.type === 'fuel') this.hud.toast(`⛽ +${litres(e.amount)} L fuel`);
            else this.hud.toast(`🔧 Repaired +${Math.round(e.amount * 100)}%`);
        });
        this.events.on('used', (e) => {
            this.audio?.pickup(e.type);
            if (e.type === 'fuel') this.hud.toast(e.auto ? `⛽ Fuel low — refilled from a spare can (+${litres(e.amount)} L)` : `⛽ Used a fuel can: +${litres(e.amount)} L`, 2.4);
            else this.hud.toast(e.auto ? '🔧 Emergency repair kit used!' : `🔧 Used a repair kit: +${Math.round(e.amount * 100)}%`, 2.4);
        });
        this.events.on('damage', (e) => this.hud.flashDamage(e.amount));
        this.events.on('zombieKilled', () => this.audio?.squish());
        this.events.on('coins', () => this.audio?.coin());
        this.events.on('fuelEmpty', () => {
            this.hud.toast('⛽ Out of fuel!', 3);
            this.audio?.warning();
        });
    }

    start(): void {
        this.renderer.setAnimationLoop(() => this.frame());
    }

    /** Back to the spawn point with fresh stats, then `next` (loading → playing, or the menu). */
    restart(next: 'loading' | 'menu' = 'loading'): void {
        const inv = this.stats.inventory; // keep the same object (the debug panel is bound to it)
        Object.assign(this.stats, newRunStats());
        this.stats.inventory = Object.assign(inv, { fuel: 0, repair: 0 });
        this.pickups.reset();
        this.zombies?.clear();
        this.blood.clear();
        this.bloodyTires = 0;
        this.horde = [];
        this.clawDamage = 0;
        this.emptyTime = this.stalledTime = this.warnTimer = 0;
        this.guide = null;
        this.vehicle.physics.engineOn = true;
        this.dayNight.time = this.settings.timeOfDay;
        this.controller.state.throttle = this.controller.state.brake = this.controller.state.steer = 0;
        const x = this.world.origin.toRenderX(this.spawnWX), z = this.world.origin.toRenderZ(this.spawnWZ);
        this.resetVehicle(x, z, 0);
        this.setState(next);
    }

    /** End the run (out of fuel, wrecked, …). */
    endRun(reason: string): void {
        if (this._state !== 'playing') return;
        this.setState('gameOver');
        this.events.emit('runOver', { reason });
    }

    /** Runs at exactly 60 Hz while playing. */
    private fixedUpdate(dt: number): void {
        const controls = this.controller.update(this.input, dt);
        const v = this.vehicle.physics;
        if (this.cheats.infiniteFuel) this.stats.fuel = 1;
        v.engineOn = this.stats.fuel > 0;
        if (this.horde.length) applyHordeForces(this.vehicle.body, this.horde, this.stats.time, dt);
        this.vehicle.fixedUpdate(controls, dt);
        // Burn with the pedal that's actually driving (S drives in reverse).
        const pedal = v.drivetrain.gear < 0 ? controls.brake : controls.throttle;
        if (burnFuel(this.stats, VehicleConfig.fuel, pedal, v.boosting, dt)) this.events.emit('fuelEmpty', {});
        this.physics.step();
        this.vehicle.postPhysics();
        this.detectImpacts(dt);
    }

    /**
     * Landings and crashes. A crash plays out over several physics steps (the truck squashes
     * into a tree, bounces, stops), so per-step jumps in velocity are small even in a big
     * crash. Instead we compare the horizontal velocity with what it was 0.2 s ago: driving
     * (hard braking, sharp turns) can't change it by more than ~2 m/s in that time, so
     * anything beyond that is a hit. Each crash is one event: when a hit is detected we keep
     * the velocity from just before it, follow the crash for half a second measuring the
     * whole change against that velocity, then charge damage once. Landings use how fast
     * the truck was falling when it touched down.
     */
    private detectImpacts(dt: number): void {
        const v = this.vehicle.body.linvel();
        const grounded = this.vehicle.physics.groundedWheels > 0;
        const d = VehicleConfig.durability;
        let landing = 0;
        if (!grounded) {
            this.airTime += dt;
            this.fallSpeed = Math.max(0, -v.y);
        } else {
            if (this.airTime > 0.25) landing = this.fallSpeed;
            this.airTime = 0;
        }

        // Horizontal velocity history (ring buffer, 0.2 s).
        const hist = this.velHistory;
        const i = this.velIndex;
        const oldX = hist[i * 2], oldZ = hist[i * 2 + 1];
        hist[i * 2] = v.x;
        hist[i * 2 + 1] = v.z;
        this.velIndex = (i + 1) % (hist.length / 2);
        if (this.velFilled < hist.length / 2) { this.velFilled++; return; } // not enough history yet (just spawned/reset)
        const recent = Math.max(0, Math.hypot(v.x - oldX, v.z - oldZ) - DRIVING_DV);

        const hit = this.hit;
        hit.cooldown -= dt;
        if (!hit.open && hit.cooldown <= 0 && (recent > HIT_TRIGGER || landing > d.safeLandingSpeed * 0.5)) {
            hit.open = true;
            hit.timer = 0.5;
            hit.crash = hit.landing = 0;
            hit.refX = oldX; // velocity before the hit
            hit.refZ = oldZ;
            this.audio?.impact(Math.max((landing - 3) / 12, (recent + 4) / 16));
        }
        if (!hit.open) return;

        hit.crash = Math.max(hit.crash, Math.hypot(v.x - hit.refX, v.z - hit.refZ) - DRIVING_DV);
        hit.landing = Math.max(hit.landing, landing);
        hit.timer -= dt;
        if (hit.timer > 0) return;
        hit.open = false;
        hit.cooldown = 0.25; // the 0.2 s history still remembers this crash; don't count it twice
        const damage = this.cheats.invincible ? 0 : crashDamage(hit.crash, hit.landing, d);
        this.lastHit = { crash: hit.crash, landing: hit.landing, damage };
        if (damage > 0) {
            const lost = applyDamage(this.stats, damage);
            if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
        }
    }

    /** The horde: move, fight, and turn what happened into damage, kills and coins. */
    private updateZombies(dt: number): void {
        if (!this.zombies) return;
        const body = this.vehicle.body.linvel();
        const o = this.world.origin;
        this.camera.getWorldDirection(this.bearingDir);
        const r = this.zombies.update(dt, {
            car: this.vehicle.root.position, carYaw: this.vehicle.yaw, carVX: body.x, carVZ: body.z,
            viewYaw: Math.atan2(this.bearingDir.x, this.bearingDir.z),
            night: 1 - this.dayNight.state.daylight, runTime: this.stats.time,
            toWorldX: (x) => o.toWorldX(x), toWorldZ: (z) => o.toWorldZ(z),
        });
        this.horde = dt > 0 ? r.contacts : [];
        // A crowd hanging on: tell the player what's happening (and what to do), now and then.
        this.hordeWarned -= dt;
        const grabbing = r.contacts.filter((c) => c.grab).length;
        if (grabbing >= 6 && this.hordeWarned <= 0) {
            this.hordeWarned = 12;
            this.hud.toast(`🧟 ${grabbing} zombies are hanging on — floor it, boost!`, 2.5);
        }
        for (const h of r.hits) this.blood.hit(h.x, h.y, h.z, h.vx, h.vz);
        for (const l of r.landings) this.blood.pool(l.x, l.z);
        for (const m of r.smears) this.blood.smear(m.x, m.z, m.yaw, 1.4, 0.7);
        if (r.kills.length) this.bloodyTires = BLOODY_TIRE_METRES;
        for (const v of r.voices) this.audio?.zombieVoice(v.kind === 'scream' ? 'scream' : v.kind, v.x, v.y, v.z);
        const zc = GameplayConfig.zombies;
        for (const k of r.kills) {
            this.stats.kills++;
            this.pickups.drop('coin', k.x, k.z, k.y, zc.coinsPerKill);
            if (Math.random() < zc.fuelDropChance) this.pickups.drop('fuel', k.x, k.z, k.y);
            this.events.emit('zombieKilled', { x: k.x, z: k.z, total: this.stats.kills });
        }
        if (r.slowdown > 0) {
            const k = Math.max(0.5, 1 - r.slowdown);
            this.vehicle.body.setLinvel({ x: body.x * k, y: body.y, z: body.z * k }, true);
        }
        if (r.damage > 0 && !this.cheats.invincible) {
            const lost = applyDamage(this.stats, r.damage);
            // Claws tick every frame; flash the screen in visible steps, not 60 tiny ones.
            this.clawDamage += lost;
            if (this.clawDamage >= 0.02 || (r.kills.length && lost > 0)) {
                this.events.emit('damage', { amount: this.clawDamage, health: this.stats.health });
                this.clawDamage = 0;
            }
        }
    }

    /**
     * After a kill the rear tyres print blood for a while: a smear under each rear wheel
     * every ~1.2 m, getting fainter (narrower) as the blood wears off.
     */
    private tireTracks(dt: number): void {
        if (this.bloodyTires <= 0) return;
        const v = this.vehicle.physics;
        this.tireMark += Math.abs(v.speed) * dt;
        if (this.tireMark < 1.2) return;
        this.tireMark = 0;
        const fade = this.bloodyTires / BLOODY_TIRE_METRES;
        this.bloodyTires -= 1.2;
        const yaw = this.vehicle.yaw;
        for (const w of [v.wheels[2], v.wheels[3]]) {
            if (!w.grounded) continue;
            this.blood.smear(w.contactPoint.x, w.contactPoint.z, yaw, 1.2, 0.18 + 0.2 * fade);
        }
    }

    /** Tank or health level (0..1) for a pickup type. */
    private meter(t: PickupType): number {
        return t === 'fuel' ? this.stats.fuel : this.stats.health;
    }

    /** Pour a can into the tank / apply a repair kit. Returns what was actually added. */
    private applyItem(t: PickupType): number {
        const p = GameplayConfig.pickups;
        if (t === 'fuel') {
            const added = refill(this.stats.fuel, p.fuelAmount);
            this.stats.fuel += added;
            this.emptyTime = this.stalledTime = 0;
            return added;
        }
        const added = refill(this.stats.health, p.repairAmount);
        this.stats.health += added;
        return added;
    }

    /** Use one carried item (keys 1 / 2, or automatically). */
    private useItem(t: PickupType, auto = false): void {
        const inv = this.stats.inventory;
        if (inv[t] <= 0) {
            this.hud.toast(t === 'fuel' ? 'No fuel cans carried' : 'No repair kits carried');
            return;
        }
        if (!auto && this.meter(t) >= 0.99) {
            this.hud.toast(t === 'fuel' ? 'Tank is already full' : 'Truck is already fully repaired');
            return;
        }
        inv[t]--;
        this.events.emit('used', { type: t, amount: this.applyItem(t), auto });
    }

    /** Per frame while playing: pickups, warnings and the ways a run ends. */
    private survival(dt: number, carWX: number, carWZ: number): void {
        const cfg = GameplayConfig;
        // Pickups: use them now if they're needed, otherwise keep them for later.
        const inv = this.stats.inventory;
        const full = (t: PickupType) => this.meter(t) >= cfg.pickups.storeAbove;
        const accept = (t: PickupType) => !full(t) || inv[t] < cfg.pickups.maxCarried;
        for (const p of this.pickups.update(dt, this.vehicle.root.position, true, accept)) {
            if (p.type === 'coin') {
                this.stats.coins += p.value;
                this.events.emit('coins', { amount: p.value, total: this.stats.coins });
                continue;
            }
            if (full(p.type)) {
                inv[p.type]++;
                this.events.emit('pickup', { type: p.type, id: p.id, amount: 0, stored: true });
            } else {
                this.events.emit('pickup', { type: p.type, id: p.id, amount: this.applyItem(p.type), stored: false });
            }
        }

        // A carried can goes in by itself once the tank drops below autoRefuelBelow;
        // a carried kit is used only as a last resort, when the truck would be wrecked.
        if (this.stats.fuel < cfg.pickups.autoRefuelBelow && inv.fuel > 0) this.useItem('fuel', true);
        if (this.stats.health <= 0 && inv.repair > 0) this.useItem('repair', true);

        // Low fuel: beep every few seconds, and point the compass at the nearest can.
        const fuel = this.stats.fuel;
        this.warnTimer -= dt;
        if (fuel > 0 && fuel < cfg.run.lowFuel && this.warnTimer <= 0) {
            if (!this.lowWarned) this.hud.toast('⛽ Low fuel — follow the compass', 3);
            this.lowWarned = true;
            this.warnTimer = 8;
            this.audio?.warning();
        }
        if (fuel >= cfg.run.lowFuel) this.lowWarned = false;
        this.guideTimer -= dt;
        if (fuel < cfg.run.guideFuel && this.guideTimer <= 0) {
            this.guideTimer = 0.5;
            const near = this.pickups.nearest('fuel', carWX, carWZ, 1500);
            this.guide = near ? { x: near.x, z: near.z } : null;
        } else if (fuel >= cfg.run.guideFuel) {
            this.guide = null;
        }

        this.updateZombies(dt);

        // How a run ends.
        if (this.stats.health <= 0) { this.endRun('Your truck is wrecked'); return; }
        if (fuel <= 0) {
            this.emptyTime += dt;
            this.stalledTime = Math.abs(this.vehicle.physics.speed) < 0.8 ? this.stalledTime + dt : 0;
            if (this.stalledTime > cfg.run.stalledSeconds || this.emptyTime > cfg.run.maxCoastSeconds) {
                this.endRun('Out of fuel — stranded in the wild');
            }
        }
    }

    /** Runs once per rendered frame. */
    private frame(): void {
        this.debug.begin();
        this.renderer.info.reset();
        const playing = this._state === 'playing';

        if (this.input.consumePressed('debug')) {
            this.settings.showDebug = !this.settings.showDebug;
            this.debug.setVisible(this.settings.showDebug);
            saveSettings(this.settings);
        }
        if (playing) this.handleKeys();

        const steps = this.time.tick();
        if (playing) {
            for (let i = 0; i < steps; i++) this.fixedUpdate(this.time.fixedDt);
        } else {
            this.time.discard();
        }
        // Frozen world while paused; in the menu the scenery lives (wind, birds) but the clock stands still.
        const dt = playing || this._state === 'menu' ? this.time.frameDt : 0;
        // Game rules (zombies, timers, distance) run on simulated time, so they stay in step with
        // physics even when a slow frame hits the 5-substep cap. At normal frame rates it's the same.
        const simDt = playing ? steps * this.time.fixedDt : 0;

        // Stream terrain around the car; far from the origin, shift everything back to it.
        const shift = this.world.update(this.vehicle.position.x, this.vehicle.position.z);
        if (shift) {
            this.vehicle.shift(shift.dx, shift.dz);
            this.followCam.shift(shift.dx, shift.dz);
            this.vegetation?.shift(shift.dx, shift.dz);
            this.grass?.shift(shift.dx, shift.dz);
            this.dust.shift(shift.dx, shift.dz);
            this.birds.shift(shift.dx, shift.dz);
            this.zombies?.shift(shift.dx, shift.dz);
            this.blood.shift(shift.dx, shift.dz);
        }

        const p = this.vehicle.position;
        if (playing) {
            // Fell through the ground somehow → put it back on top.
            if (p.y < this.world.heightAt(p.x, p.z) - 5) this.resetVehicle();
            // On its side or roof → offer the "Flip upright" button (R does the same).
            this.flipPrompt.setVisible(this.vehicle.physics.isStuckFlipped);
            const wx = this.world.origin.toWorldX(p.x), wz = this.world.origin.toWorldZ(p.z);
            addDriving(this.stats, wx - this.lastWX, wz - this.lastWZ, simDt);
            this.lastWX = wx;
            this.lastWZ = wz;
        }

        this.vehicle.render(this.time.alpha);
        if (this._state === 'menu') this.showcaseCamera(this.time.frameDt);
        else this.followCam.update(this.time.frameDt, this.vehicle.root.position, this.vehicle.root.quaternion, this.vehicle.physics.speed);
        const carWX = this.world.origin.toWorldX(p.x), carWZ = this.world.origin.toWorldZ(p.z);
        if (playing) this.survival(simDt, carWX, carWZ);
        else this.pickups.update(dt, this.vehicle.root.position, false);
        if (!playing && this.zombies) this.updateZombies(0); // paused / game over: frozen in place
        if (playing) this.tireTracks(simDt);
        this.blood.update(simDt);
        this.vegetation?.update(dt, carWX, carWZ);
        this.grass?.update(dt, carWX, carWZ);
        this.dust.update(dt, this.vehicle.physics, this.controller.state.throttle,
            this.dayNight.state.daylight, this.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))));
        this.dayNight.update(playing ? dt : 0);
        // Music follows the light: cheerful by day, crossfading to the night (thriller) track at dusk.
        this.audio?.setMusicDaylight(this.dayNight.state.daylight);
        this.sky.apply(this.dayNight, this.time.elapsedReal);
        this.vehicle.setHeadlights(this.dayNight.state.headlights);
        this.sky.follow(this.vehicle.root.position);
        this.sky.centerOn(this.camera.position);
        this.camera.getWorldDirection(this.bearingDir);
        const c = this.camera.position, f = this.bearingDir;
        this.audio?.setListener(c.x, c.y, c.z, f.x, f.y, f.z);

        const v = this.vehicle.physics;
        if (playing) {
            const pedals = this.controller.state;
            let slip = 0;
            for (const w of v.wheels) if (w.grounded) slip = Math.max(slip, w.slip);
            this.audio?.update({
                rpm: v.drivetrain.rpm,
                idleRpm: VehicleConfig.engine.idleRpm,
                redlineRpm: VehicleConfig.engine.redlineRpm,
                throttle: v.drivetrain.gear < 0 ? pedals.brake : pedals.throttle,
                speed: Math.abs(v.speed),
                grounded: v.groundedWheels > 0,
                skid: Math.min(1, Math.max(0, (slip - 1.5) / 6)),
                engineOn: v.engineOn,
            });
        }

        const gear = v.drivetrain.gear < 0 ? 'R' : Math.abs(v.speed) < 0.3 && this.controller.state.throttle < 0.05 ? 'N' : String(v.drivetrain.gear);
        if (this.hud.el.hidden === false) {
            this.camera.getWorldDirection(this.bearingDir);
            this.hud.update({
                speedKmh: Math.abs(v.speed) * 3.6,
                gear,
                boost: v.boostTank,
                fuel: this.stats.fuel,
                health: this.stats.health,
                coins: this.stats.coins,
                kills: this.stats.kills,
                fuelCans: this.stats.inventory.fuel,
                repairKits: this.stats.inventory.repair,
                fuelKey: keyLabel(this.input.bindings.useFuel[0]),
                repairKey: keyLabel(this.input.bindings.useRepair[0]),
                bearing: THREE.MathUtils.radToDeg(Math.atan2(this.bearingDir.x, this.bearingDir.z)),
                target: this.guide && {
                    icon: '⛽',
                    bearing: THREE.MathUtils.radToDeg(Math.atan2(this.guide.x - carWX, this.guide.z - carWZ)),
                    distance: Math.hypot(this.guide.x - carWX, this.guide.z - carWZ),
                },
            }, this.time.frameDt);
        }

        if (this.debug.isVisible) {
            const cs = this.world.chunks.stats;
            this.debug.setReadout(
                `${String(Math.round(Math.abs(v.speed) * 3.6)).padStart(3)} km/h   gear ${gear}   ${String(Math.round(v.drivetrain.rpm)).padStart(4)} rpm   ` +
                `wheels ${v.groundedWheels}/4   ${v.wheels[2].surface}   state ${this._state}\n` +
                `world ${Math.round(carWX)}, ${Math.round(carWZ)}   ` +
                `chunks ${cs.meshes}/${cs.chunks} (${cs.colliders} colliders, ${cs.queued + cs.inFlight} building)   ` +
                `${Math.round(cs.triangles / 1000)}k terrain tris   origin shifts ${this.world.origin.shifts}\n` +
                `fuel ${(this.stats.fuel * VehicleConfig.fuel.capacity).toFixed(1)} L   health ${Math.round(this.stats.health * 100)}%   pickups ${this.pickups.activeCount}   zombies ${this.zombies?.active ?? 0}   ` +
                `last crash ${Math.round(this.lastHit.crash * 3.6)} km/h → −${Math.round(this.lastHit.damage * 100)}%\n` +
                `time ${this.dayNight.clock}   trees+rocks ${this.vegetation?.instances ?? 0}   grass ${this.grass?.count ?? 0}   ` +
                `draw calls ${this.renderer.info.render.calls}   ${Math.round(this.renderer.info.render.triangles / 1000)}k tris drawn   F3 hides this`,
            );
        }

        this.post.setTimeOfDay(this.dayNight.state.daylight, this.dayNight.state.golden);
        this.vegetation?.setDaylight(this.dayNight.state.daylight);
        this.birds.update(dt, this.camera.position, this.dayNight.state.daylight);
        // Behind the loading screen nobody sees the frame: draw only now and then (compiles shaders,
        // uploads buffers) and give the rest of the time to building terrain.
        if (this._state !== 'loading' || this.loadingFrames++ % 15 === 0) this.post.render();
        this.debug.end();
    }

    /**
     * Menu backdrop: a slow orbit around the parked car, framed so the car sits right of
     * centre (the menu panel covers the left side).
     */
    private showcaseCamera(dt: number): void {
        this.showcaseAngle += dt * 0.07;
        const car = this.vehicle.root.position;
        const a = this.showcaseAngle, r = 11;
        const cam = this.camera.position.set(car.x + Math.sin(a) * r, 0, car.z + Math.cos(a) * r);
        cam.y = Math.max(car.y + 2.4, this.world.heightAt(cam.x, cam.z) + 1.5);
        this.showcaseLook.set(car.x, car.y + 0.9, car.z);
        // Shift the aim to the car's screen-left so the car itself appears to the right.
        this.showcaseRight.subVectors(this.showcaseLook, cam).cross(this.camera.up).normalize();
        this.showcaseLook.addScaledVector(this.showcaseRight, -2.6);
        this.camera.lookAt(this.showcaseLook);
        if (this.camera.fov !== 55) { this.camera.fov = 55; this.camera.updateProjectionMatrix(); }
    }

    /** Edge-triggered keys while driving. */
    private handleKeys(): void {
        if (this.input.consumePressed('reset')) this.resetVehicle();
        if (this.input.consumePressed('useFuel')) this.useItem('fuel');
        if (this.input.consumePressed('useRepair')) this.useItem('repair');
        if (this.input.consumePressed('camera')) {
            const next = CameraModes[(CameraModes.indexOf(this.followCam.mode) + 1) % CameraModes.length];
            this.followCam.setMode(next);
            this.settings.cameraMode = next;
            saveSettings(this.settings);
            this.hud.toast(`Camera: ${{ chase: 'Chase', far: 'Far chase', hood: 'Hood' }[next]}`);
        }
        if (this.input.consumePressed('mute') && this.audio) {
            this.settings.muted = this.audio.toggleMute();
            saveSettings(this.settings);
            this.hud.toast(this.settings.muted ? '🔇 Sound off' : '🔊 Sound on');
        }
    }

    /** Upright the car above the ground, keeping its heading (and position unless given). */
    private resetVehicle(x = this.vehicle.position.x, z = this.vehicle.position.z, yaw = this.vehicle.yaw): void {
        this.world.prepare(x, z); // make sure there's ground (and a collider) right here
        const y = this.world.heightAt(x, z) + 1.2;
        this.vehicle.resetAt(x, y, z, yaw);
        this.followCam.snap();
        this.markPosition();
        this.airTime = 0;
        this.hit.open = false;
        this.velFilled = 0; // a teleport isn't a crash
    }

    /** Teleports don't count as distance driven. */
    private markPosition(): void {
        this.lastWX = this.world.origin.toWorldX(this.vehicle.position.x);
        this.lastWZ = this.world.origin.toWorldZ(this.vehicle.position.z);
    }
}

import * as THREE from 'three';
import { Time } from '@/core/Time';
import { Debug } from '@/core/Debug';
import { Sky } from '@/environment/Sky';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import type { InputManager } from '@/input/InputManager';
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

/**
 * What the simulation is doing:
 * - menu:     the world is alive behind the main menu (wind, birds), the car is parked and
 *             the camera slowly circles it; no physics, the clock doesn't move
 * - loading:  terrain streams in and the scene renders (behind the loading screen); the car is frozen
 * - playing:  everything runs
 * - paused / gameOver: the frame keeps rendering, but physics, the clock and sound are frozen
 */
export type RunState = 'menu' | 'loading' | 'playing' | 'paused' | 'gameOver';

export interface GameOptions {
    seed: string;
    settings: PlayerSettings;
    input: InputManager;
    audio?: AudioManager;
    vehicleModel?: THREE.Group;
    vegetationAssets?: VegetationAsset[];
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
    /** Called when a run ends (the reason is shown on the game-over screen). */
    onRunOver?: (reason: string) => void;

    // Spawn point in WORLD coordinates (stable across origin shifts) for restarts.
    private spawnWX: number;
    private spawnWZ: number;
    // Car position last frame in world coordinates, for the distance counter.
    private lastWX = 0;
    private lastWZ = 0;
    // Impact detection (landing thuds now; damage in M6).
    private airTime = 0;
    private fallSpeed = 0;
    private prevVel = new THREE.Vector3();
    private impactCooldown = 0;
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
    }

    start(): void {
        this.renderer.setAnimationLoop(() => this.frame());
    }

    /** Back to the spawn point with fresh stats, then `next` (loading → playing, or the menu). */
    restart(next: 'loading' | 'menu' = 'loading'): void {
        Object.assign(this.stats, newRunStats());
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
        this.onRunOver?.(reason);
    }

    /** Runs at exactly 60 Hz while playing. */
    private fixedUpdate(dt: number): void {
        const controls = this.controller.update(this.input, dt);
        this.vehicle.fixedUpdate(controls, dt);
        this.physics.step();
        this.vehicle.postPhysics();
        this.detectImpacts(dt);
    }

    /**
     * Landings and crashes, as a 0..1 strength. Two signals:
     * - touching down after real air time, scaled by the fall speed just before;
     * - a sudden velocity change in one step (hitting a tree or rock).
     * M6 turns the same number into vehicle damage.
     */
    private detectImpacts(dt: number): void {
        const v = this.vehicle.body.linvel();
        const grounded = this.vehicle.physics.groundedWheels > 0;
        let impact = 0;
        if (!grounded) {
            this.airTime += dt;
            this.fallSpeed = Math.max(0, -v.y);
        } else {
            if (this.airTime > 0.25) impact = Math.max(impact, (this.fallSpeed - 3) / 12);
            this.airTime = 0;
        }
        const dv = Math.hypot(v.x - this.prevVel.x, v.y - this.prevVel.y, v.z - this.prevVel.z);
        if (dv > 2.5) impact = Math.max(impact, (dv - 1.5) / 10);
        this.prevVel.set(v.x, v.y, v.z);

        this.impactCooldown -= dt;
        if (impact > 0.02 && this.impactCooldown <= 0) {
            this.impactCooldown = 0.25;
            this.audio?.impact(impact);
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

        // Stream terrain around the car; far from the origin, shift everything back to it.
        const shift = this.world.update(this.vehicle.position.x, this.vehicle.position.z);
        if (shift) {
            this.vehicle.shift(shift.dx, shift.dz);
            this.followCam.shift(shift.dx, shift.dz);
            this.vegetation?.shift(shift.dx, shift.dz);
            this.grass?.shift(shift.dx, shift.dz);
            this.dust.shift(shift.dx, shift.dz);
            this.birds.shift(shift.dx, shift.dz);
        }

        const p = this.vehicle.position;
        if (playing) {
            // Fell through the ground somehow → put it back on top.
            if (p.y < this.world.heightAt(p.x, p.z) - 5) this.resetVehicle();
            // On its side or roof → offer the "Flip upright" button (R does the same).
            this.flipPrompt.setVisible(this.vehicle.physics.isStuckFlipped);
            const wx = this.world.origin.toWorldX(p.x), wz = this.world.origin.toWorldZ(p.z);
            addDriving(this.stats, wx - this.lastWX, wz - this.lastWZ, dt);
            this.lastWX = wx;
            this.lastWZ = wz;
        }

        this.vehicle.render(this.time.alpha);
        if (this._state === 'menu') this.showcaseCamera(this.time.frameDt);
        else this.followCam.update(this.time.frameDt, this.vehicle.root.position, this.vehicle.root.quaternion, this.vehicle.physics.speed);
        const carWX = this.world.origin.toWorldX(p.x), carWZ = this.world.origin.toWorldZ(p.z);
        this.vegetation?.update(dt, carWX, carWZ);
        this.grass?.update(dt, carWX, carWZ);
        this.dust.update(dt, this.vehicle.physics, this.controller.state.throttle,
            this.dayNight.state.daylight, this.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))));
        this.dayNight.update(playing ? dt : 0);
        // Daytime music: fades out as night falls and back in at dawn.
        this.audio?.setMusicLevel(THREE.MathUtils.smoothstep(this.dayNight.state.daylight, 0.25, 0.65));
        this.sky.apply(this.dayNight, this.time.elapsedReal);
        this.vehicle.setHeadlights(this.dayNight.state.headlights);
        this.sky.follow(this.vehicle.root.position);
        this.sky.centerOn(this.camera.position);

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
                bearing: THREE.MathUtils.radToDeg(Math.atan2(this.bearingDir.x, this.bearingDir.z)),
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
        this.prevVel.set(0, 0, 0);
    }

    /** Teleports don't count as distance driven. */
    private markPosition(): void {
        this.lastWX = this.world.origin.toWorldX(this.vehicle.position.x);
        this.lastWZ = this.world.origin.toWorldZ(this.vehicle.position.z);
    }
}

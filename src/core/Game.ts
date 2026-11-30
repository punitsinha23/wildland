import * as THREE from 'three';
import { Time } from '@/core/Time';
import { Debug } from '@/core/Debug';
import { Sky } from '@/environment/Sky';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import { InputManager } from '@/input/InputManager';
import { VehicleController } from '@/vehicle/VehicleController';
import { Vehicle } from '@/vehicle/Vehicle';
import { FollowCamera } from '@/camera/FollowCamera';
import { VehicleConfig } from '@/config/VehicleConfig';
import { WorldConfig } from '@/config/WorldConfig';
import type { AudioManager } from '@/audio/AudioManager';
import { FlipPrompt } from '@/ui/FlipPrompt';
import { DayNight } from '@/environment/DayNight';
import { Vegetation } from '@/world/Vegetation';
import { Grass } from '@/world/Grass';
import { Dust } from '@/vehicle/Dust';
import { PostProcessing } from '@/render/PostProcessing';
import { Birds } from '@/environment/Birds';
import type { VegetationAsset } from '@/world/VegetationAssets';
import { loadSettings, saveSettings, QualityPresets, type PlayerSettings, type QualityLevel } from '@/config/Settings';

export class Game {
    private renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2000);
    private time = new Time();
    private debug = new Debug();

    private physics = new PhysicsWorld(this.time.fixedDt);
    private world: World;
    private sky: Sky;
    private input = new InputManager();
    private controller = new VehicleController(VehicleConfig);
    private vehicle: Vehicle;
    private followCam: FollowCamera;
    private audio?: AudioManager;
    private flipPrompt = new FlipPrompt(() => this.resetVehicle());
    private settings: PlayerSettings = loadSettings();
    private dayNight: DayNight;
    private vegetation?: Vegetation;
    private grass?: Grass;
    private dust: Dust;
    private post: PostProcessing;
    private birds: Birds;

    constructor(vehicleModel?: THREE.Group, audio?: AudioManager, vegetationAssets?: VegetationAsset[]) {
        this.audio = audio;
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        document.body.appendChild(this.renderer.domElement);

        this.sky = new Sky(this.scene, this.renderer);
        this.dayNight = new DayNight(this.settings.timeOfDay, this.settings.timeScale);

        // The world: start on a gentle trail near the world origin, ground built right away.
        this.world = new World(this.scene, this.physics);
        this.world.chunks.setViewRadius(this.settings.viewRadius);
        if (vegetationAssets) {
            const s = this.settings;
            this.vegetation = new Vegetation(this.scene, vegetationAssets, this.world.origin, WorldConfig.chunkSize, {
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
        this.world.prepare(start.x, start.z);
        const spawn = new THREE.Vector3(start.x, this.world.heightAt(start.x, start.z) + 1.2, start.z);
        this.vehicle = new Vehicle(this.physics, VehicleConfig, spawn, (x, z) => this.world.surfaceAt(x, z), vehicleModel);
        this.scene.add(this.vehicle.root);

        this.followCam = new FollowCamera(this.camera, (x, z) => this.world.heightAt(x, z), this.renderer.domElement);
        this.debug.addVehicle(VehicleConfig);
        this.debug.addCamera(this.followCam);
        this.buildSettingsPanel();
        this.applySettings();

        addEventListener('resize', () => {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
            this.post.setSize(innerWidth, innerHeight, this.settings.resolutionScale);
        });
    }

    /** Push the current settings into the renderer, world and lighting, and save them. */
    private applySettings(): void {
        const s = this.settings;
        this.renderer.setPixelRatio(s.resolutionScale);
        this.renderer.setSize(innerWidth, innerHeight);
        if (this.post) {
            this.post.enabled = s.postEffects;
            this.post.glare = s.glare;
            this.post.setSize(innerWidth, innerHeight, s.resolutionScale);
        }
        this.world.chunks.setViewRadius(s.viewRadius);
        this.sky.setViewDistance(s.viewRadius * WorldConfig.chunkSize);
        this.sky.setShadowMapSize(s.shadowMapSize);
        this.vegetation?.setOptions({ treeRadius: s.treeRadius, treeDensity: s.treeDensity, castShadows: s.vegetationShadows });
        this.grass?.setRadius(s.grassRadius);
        if (this.dust) this.dust.enabled = s.dust;
        saveSettings(s);
    }

    private buildSettingsPanel(): void {
        const s = this.settings;
        const f = this.debug.gui.addFolder('Graphics & time');
        const refresh = () => f.controllersRecursive().forEach((c) => c.updateDisplay());
        f.add(s, 'quality', ['low', 'medium', 'high', 'custom']).name('quality preset').onChange((q: QualityLevel | 'custom') => {
            if (q !== 'custom') Object.assign(s, QualityPresets[q]);
            refresh();
            this.applySettings();
        });
        const custom = () => { s.quality = 'custom'; refresh(); this.applySettings(); };
        f.add(s, 'resolutionScale', 0.5, 1, 0.05).onChange(custom);
        f.add(s, 'viewRadius', 2, 12, 1).name('view radius (chunks)').onChange(custom);
        f.add(s, 'shadowMapSize', [0, 512, 1024, 2048]).name('shadows').onChange(custom);
        f.add(s, 'grassRadius', 0, 120, 10).name('grass radius (m)').onChange(custom);
        f.add(s, 'treeDensity', 0, 1, 0.1).name('tree density').onChange(custom);
        f.add(s, 'treeRadius', 1, 8, 1).name('tree distance (chunks)').onChange(custom);
        f.add(s, 'vegetationShadows').name('tree shadows').onChange(custom);
        f.add(s, 'dust').onChange(custom);
        f.add(s, 'postEffects').name('bloom & colour grading').onChange(custom);
        f.add(s, 'glare', 0, 2, 0.05).name('sun glare').onChange(() => this.applySettings());
        f.add(this.dayNight, 'time', 0, 24, 0.1).name('time of day').listen().onFinishChange(() => { s.timeOfDay = this.dayNight.time; saveSettings(s); });
        f.add(this.dayNight, 'timeScale', 0, 60, 1).name('game min / real s').onChange((v: number) => { s.timeScale = v; saveSettings(s); });
        f.close();
    }

    start() {
        this.renderer.setAnimationLoop(() => this.frame());
    }

    /** Runs at exactly 60 Hz. */
    private fixedUpdate(dt: number) {
        const controls = this.controller.update(this.input, dt);
        this.vehicle.fixedUpdate(controls, dt);
        this.physics.step();
        this.vehicle.postPhysics();
    }

    /** Runs once per rendered frame. */
    private frame() {
        this.debug.begin();
        this.renderer.info.reset();

        if (this.input.consumePressed('reset')) this.resetVehicle();
        this.input.consumePressed('camera'); // camera modes arrive in Milestone 5
        if (this.input.consumePressed('mute')) this.audio?.toggleMute();

        const steps = this.time.tick();
        for (let i = 0; i < steps; i++) {
            this.fixedUpdate(this.time.fixedDt);
        }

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

        // Fell through the ground somehow → put it back on top.
        const p = this.vehicle.position;
        if (p.y < this.world.heightAt(p.x, p.z) - 5) this.resetVehicle();
        // On its side or roof → offer the "Flip upright" button (R does the same).
        this.flipPrompt.setVisible(this.vehicle.physics.isStuckFlipped);

        this.vehicle.render(this.time.alpha);
        this.followCam.update(this.time.frameDt, this.vehicle.root.position, this.vehicle.root.quaternion, this.vehicle.physics.speed);
        const carWX = this.world.origin.toWorldX(this.vehicle.position.x), carWZ = this.world.origin.toWorldZ(this.vehicle.position.z);
        this.vegetation?.update(this.time.frameDt, carWX, carWZ);
        this.grass?.update(this.time.frameDt, carWX, carWZ);
        this.dust.update(this.time.frameDt, this.vehicle.physics, this.controller.state.throttle,
            this.dayNight.state.daylight, this.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))));
        this.dayNight.update(this.time.frameDt);
        this.sky.apply(this.dayNight, this.time.elapsedReal);
        this.vehicle.setHeadlights(this.dayNight.state.headlights);
        this.sky.follow(this.vehicle.root.position);
        this.sky.centerOn(this.camera.position);

        const v = this.vehicle.physics;
        const pedals = this.controller.state;
        this.audio?.update({
            rpm: v.drivetrain.rpm,
            idleRpm: VehicleConfig.engine.idleRpm,
            redlineRpm: VehicleConfig.engine.redlineRpm,
            throttle: v.drivetrain.gear < 0 ? pedals.brake : pedals.throttle,
            speed: Math.abs(v.speed),
            grounded: v.groundedWheels > 0,
        });

        const gear = v.drivetrain.gear < 0 ? 'R' : String(v.drivetrain.gear);
        const cs = this.world.chunks.stats;
        this.debug.setReadout(
            `${String(Math.round(Math.abs(v.speed) * 3.6)).padStart(3)} km/h   gear ${gear}   ${String(Math.round(v.drivetrain.rpm)).padStart(4)} rpm\n` +
            `boost ${'█'.repeat(Math.round(v.boostTank * 10)).padEnd(10, '·')}${v.boosting ? ' 🔥' : ''}   ` +
            `wheels ${v.groundedWheels}/4   ${v.wheels[2].surface}\n` +
            `world ${Math.round(this.world.origin.toWorldX(p.x))}, ${Math.round(this.world.origin.toWorldZ(p.z))}   ` +
            `chunks ${cs.meshes}/${cs.chunks} (${cs.colliders} colliders, ${cs.queued + cs.inFlight} building)   ` +
            `${Math.round(cs.triangles / 1000)}k terrain tris   origin shifts ${this.world.origin.shifts}\n` +
            `time ${this.dayNight.clock}   trees+rocks ${this.vegetation?.instances ?? 0}   grass ${this.grass?.count ?? 0}   draw calls ${this.renderer.info.render.calls}   ${Math.round(this.renderer.info.render.triangles / 1000)}k tris drawn\n` +
            `WASD drive · Shift boost · Space handbrake · R reset · drag mouse to look · M ${this.audio?.isMuted ? 'unmute' : 'mute'}`,
        );

        this.post.setTimeOfDay(this.dayNight.state.daylight, this.dayNight.state.golden);
        this.vegetation?.setDaylight(this.dayNight.state.daylight);
        this.birds.update(this.time.frameDt, this.camera.position, this.dayNight.state.daylight);
        this.post.render();
        this.debug.end();
    }

    /** Upright the car above the ground, keeping its heading (and position unless given). */
    private resetVehicle(x = this.vehicle.position.x, z = this.vehicle.position.z) {
        this.world.prepare(x, z); // make sure there's ground (and a collider) right here
        const y = this.world.heightAt(x, z) + 1.2;
        this.vehicle.resetAt(x, y, z, this.vehicle.yaw);
        this.followCam.snap();
    }
}

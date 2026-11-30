import * as THREE from 'three';
import { Time } from '@/core/Time';
import { Debug } from '@/core/Debug';
import { Sky } from '@/environment/Sky';
import { PhysicsWorld } from '@/physics/PhysicsWorld';
import { TerrainGenerator } from '@/world/TerrainGenerator';
import { TerrainPatch } from '@/world/TerrainPatch';
import { InputManager } from '@/input/InputManager';
import { VehicleController } from '@/vehicle/VehicleController';
import { Vehicle } from '@/vehicle/Vehicle';
import { FollowCamera } from '@/camera/FollowCamera';
import { VehicleConfig } from '@/config/VehicleConfig';
import { WorldConfig } from '@/config/WorldConfig';
import type { AudioManager } from '@/audio/AudioManager';
import { FlipPrompt } from '@/ui/FlipPrompt';

export class Game {
    private renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2000);
    private time = new Time();
    private debug = new Debug();

    private physics = new PhysicsWorld(this.time.fixedDt);
    private terrain = new TerrainGenerator(WorldConfig.seed);
    private sky: Sky;
    private input = new InputManager();
    private controller = new VehicleController(VehicleConfig);
    private vehicle: Vehicle;
    private followCam: FollowCamera;
    private spawnPoint = { x: 0, z: 0 };
    private audio?: AudioManager;
    private flipPrompt = new FlipPrompt(() => this.resetVehicle());

    constructor(vehicleModel?: THREE.Group, audio?: AudioManager) {
        this.audio = audio;
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        document.body.appendChild(this.renderer.domElement);

        this.sky = new Sky(this.scene);

        const patch = new TerrainPatch(this.terrain, this.physics, WorldConfig.patchSize, WorldConfig.patchSegments);
        this.scene.add(patch.mesh);

        const start = this.terrain.flattestNear(0, 0);
        this.spawnPoint = start;
        const spawn = new THREE.Vector3(start.x, this.terrain.height(start.x, start.z) + 1.5, start.z);
        this.vehicle = new Vehicle(this.physics, VehicleConfig, spawn, (x, z) => this.terrain.surface(x, z), vehicleModel);
        this.scene.add(this.vehicle.root);

        this.followCam = new FollowCamera(this.camera, this.terrain, this.renderer.domElement);
        this.debug.addVehicle(VehicleConfig);
        this.debug.addCamera(this.followCam);

        addEventListener('resize', () => {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
        });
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

        if (this.input.consumePressed('reset')) this.resetVehicle();
        this.input.consumePressed('camera'); // camera modes arrive in Milestone 5
        if (this.input.consumePressed('mute')) this.audio?.toggleMute();

        const steps = this.time.tick();
        for (let i = 0; i < steps; i++) {
            this.fixedUpdate(this.time.fixedDt);
        }

        // Fell off the edge of the patch or through the ground → put it back.
        const p = this.vehicle.position;
        if (p.y < this.terrain.height(p.x, p.z) - 5) this.resetVehicle(this.spawnPoint.x, this.spawnPoint.z);
        // On its side or roof → offer the "Flip upright" button (R does the same).
        this.flipPrompt.setVisible(this.vehicle.physics.isStuckFlipped);

        this.vehicle.render(this.time.alpha);
        this.followCam.update(this.time.frameDt, this.vehicle.root.position, this.vehicle.root.quaternion, this.vehicle.physics.speed);
        this.sky.follow(this.vehicle.root.position);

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
        this.debug.setReadout(
            `${String(Math.round(Math.abs(v.speed) * 3.6)).padStart(3)} km/h   gear ${gear}   ${String(Math.round(v.drivetrain.rpm)).padStart(4)} rpm\n` +
            `boost ${'█'.repeat(Math.round(v.boostTank * 10)).padEnd(10, '·')}${v.boosting ? ' 🔥' : ''}   ` +
            `wheels ${v.groundedWheels}/4   ${v.wheels[2].surface}\n` +
            `WASD drive · Shift boost · Space handbrake · R reset · drag mouse to look · M ${this.audio?.isMuted ? 'unmute' : 'mute'}`,
        );

        this.renderer.render(this.scene, this.camera);
        this.debug.end();
    }

    /** Upright the car above the ground, keeping its heading (and position unless given). */
    private resetVehicle(x = this.vehicle.position.x, z = this.vehicle.position.z) {
        const y = this.terrain.height(x, z) + 1.2;
        this.vehicle.resetAt(x, y, z, this.vehicle.yaw);
        this.followCam.snap();
    }
}

import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import type { PhysicsWorld } from '@/physics/PhysicsWorld';
import type { VehicleConfigType } from '@/config/VehicleConfig';
import type { ControlState } from '@/input/InputManager';
import { VehiclePhysics, type SurfaceQuery } from '@/vehicle/VehiclePhysics';
import { generatedWheel, tyreOffsets } from '@/vehicle/GeneratedWheel';

/** Rounding (m) of the chassis collision box's edges and corners. */
const CHASSIS_ROUNDING = 0.25;

/** Glue between the Rapier chassis body, the vehicle physics and the visual model. */
export class Vehicle {
    readonly body: RAPIER.RigidBody;
    readonly physics: VehiclePhysics;
    readonly root = new THREE.Group();

    readonly config: VehicleConfigType;
    private headlight: THREE.SpotLight;
    private lampMaterials: THREE.MeshStandardMaterial[] = [];
    private wheelPivots: THREE.Group[] = [];
    /** Per physics wheel, the groups that roll with it (two for a generated rear tandem). */
    private wheelSpinners: THREE.Group[][] = [];
    // Physics transforms at the previous and current fixed step, for interpolation.
    private prevPos = new THREE.Vector3();
    private currPos = new THREE.Vector3();
    private prevQuat = new THREE.Quaternion();
    private currQuat = new THREE.Quaternion();

    /**
     * @param model visual model from `loadVehicleModel()`; without it a box placeholder is built
     *              (used by the headless tests, or if the model fails to load).
     */
    constructor(world: PhysicsWorld, config: VehicleConfigType, spawn: THREE.Vector3,
        surfaceAt?: SurfaceQuery, model?: THREE.Group) {
        this.config = config;
        const c = config.chassis;

        this.body = world.world.createRigidBody(
            RAPIER.RigidBodyDesc.dynamic()
                .setTranslation(spawn.x, spawn.y, spawn.z)
                .setLinearDamping(0.02)
                .setAngularDamping(config.air.groundAngularDamping)
                .setCanSleep(false),
        );

        // Box inertia, scaled up for stability. Centre of mass set low, in chassis space
        // (Rapier wants it relative to the collider, which is offset).
        const m = config.mass, s = config.inertiaScale;
        const w = c.halfWidth * 2, h = c.halfHeight * 2, l = c.halfLength * 2;
        const inertia = {
            x: (m / 12) * (h * h + l * l) * s,
            y: (m / 12) * (w * w + l * l) * s,
            z: (m / 12) * (w * w + h * h) * s,
        };
        // A box with rounded edges (radius CHASSIS_ROUNDING): it glides over terrain seams, kerbs
        // and the joins between chunks instead of catching an edge and tripping the truck.
        const rr = CHASSIS_ROUNDING;
        world.world.createCollider(
            RAPIER.ColliderDesc.roundCuboid(c.halfWidth - rr, c.halfHeight - rr, c.halfLength - rr, rr)
                .setTranslation(0, c.offsetY, c.offsetZ)
                .setMassProperties(m, { x: 0, y: config.centerOfMassY - c.offsetY, z: -c.offsetZ }, inertia, { x: 0, y: 0, z: 0, w: 1 })
                .setFriction(0.2)       // body hits slide instead of sticking
                .setRestitution(0),
            this.body,
        );

        this.physics = new VehiclePhysics(this.body, world, config, surfaceAt);
        if (model) this.useModel(model);
        else this.buildPlaceholder();

        // Headlights: one spot light (cheaper than two) from the front bumper, aimed ahead and slightly down.
        this.headlight = new THREE.SpotLight(0xfff1d6, 0, 90, THREE.MathUtils.degToRad(32), 0.45, 1.6);
        const shade = this.headlight.shadow;
        shade.mapSize.set(8, 8);
        shade.intensity = 0;
        shade.autoUpdate = false;
        shade.needsUpdate = true;
        const lamp = config.layout.headlight;
        this.headlight.position.set(0, lamp.y, lamp.z);
        this.headlight.target.position.set(0, -1.6, lamp.z + 18);
        this.root.add(this.headlight, this.headlight.target);
        this.root.traverse((o) => {
            const mats = (o as THREE.Mesh).isMesh ? [(o as THREE.Mesh).material].flat() : [];
            for (const m of mats) if (m instanceof THREE.MeshStandardMaterial && m.emissiveIntensity > 0) this.lampMaterials.push(m);
        });
        this.snapTransforms();
    }

    /** Before the physics world steps. */
    fixedUpdate(controls: ControlState, dt: number): void {
        this.physics.step(controls, dt);
    }

    /** After the physics world steps: remember the new transform. */
    postPhysics(): void {
        this.prevPos.copy(this.currPos);
        this.prevQuat.copy(this.currQuat);
        this.readBody(this.currPos, this.currQuat);
    }

    /** Once per rendered frame: interpolate between the last two physics states. */
    render(alpha: number): void {
        this.root.position.lerpVectors(this.prevPos, this.currPos, alpha);
        this.root.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
        this.drawWheels();
    }

    /**
     * Make this a car driven from outside (a friend's, over the network): its body no longer
     * falls or drives, it goes where `moveTo` puts it, and the local car still bumps into it.
     */
    makeKinematic(): void {
        this.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    }

    /**
     * Kinematic cars only: put the car at `pos`/`quat` (render coordinates) this frame, front
     * wheels at `steer`, all wheels rolling at `speed` (m/s). `teleport` jumps there at once
     * (spawns, origin shifts) instead of sweeping the body through everything in between.
     */
    moveTo(pos: THREE.Vector3, quat: THREE.Quaternion, steer: number, speed: number, dt: number, teleport = false): void {
        if (teleport) {
            this.body.setTranslation(pos, true);
            this.body.setRotation(quat, true);
        } else {
            this.body.setNextKinematicTranslation(pos);
            this.body.setNextKinematicRotation(quat);
        }
        this.prevPos.copy(pos);
        this.currPos.copy(pos);
        this.prevQuat.copy(quat);
        this.currQuat.copy(quat);
        this.root.position.copy(pos);
        this.root.quaternion.copy(quat);
        const rest = this.config.suspension.restLength * 0.75;
        for (const w of this.physics.wheels) {
            w.steerAngle = w.isFront ? steer : 0;
            w.spinAngle += (speed / w.radius) * dt;
            w.suspensionLength = rest;
        }
        this.drawWheels();
    }

    /** Wheels follow the physics wheels: suspension travel, steering and rolling. */
    private drawWheels(): void {
        this.physics.wheels.forEach((w, i) => {
            const pivot = this.wheelPivots[i];
            pivot.position.copy(w.mountLocal);
            pivot.position.y -= w.suspensionLength;
            pivot.rotation.y = w.steerAngle;
            for (const s of this.wheelSpinners[i]) s.rotation.x = w.spinAngle;
        });
    }

    /** Put the car upright at (x, y, z) facing `yaw`, with no velocity. */
    resetAt(x: number, y: number, z: number, yaw: number): void {
        const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw);
        this.body.setTranslation({ x, y, z }, true);
        this.body.setRotation(q, true);
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
        this.physics.flippedTime = 0;
        this.snapTransforms();
    }

    /** Nobody at the wheel: hold the car exactly where it stands (solid, even where the ground isn't loaded). */
    setParked(on: boolean): void {
        this.body.setBodyType(on ? RAPIER.RigidBodyType.Fixed : RAPIER.RigidBodyType.Dynamic, true);
        this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    }

    /** 0 = off, 1 = full beam. Also brightens the lamp glass. */
    setHeadlights(level: number, keepLight = false): void {
        this.headlight.intensity = 260 * level;
        this.headlight.visible = keepLight || level > 0.01; // kept: dark, but still counted (see Game's frame)
        for (const m of this.lampMaterials) m.emissiveIntensity = 0.8 + 2.5 * level;
    }

    /**
     * The headlight counts as one that throws shadows, but throws none (`intensity` 0, drawn once, tiny):
     * the torch does, and going from one to the other mustn't change the lights' set-up (a stutter).
     */
    setHeadlightShadow(on: boolean): void { this.headlight.castShadow = on; }

    /** Our headlight on the car we're a passenger in (`root`), so it lights the road too; null: back on this one. */
    lendHeadlight(root: THREE.Object3D | null): void {
        const on = root ?? this.root;
        if (this.headlight.parent !== on) on.add(this.headlight, this.headlight.target);
    }

    /** Floating-origin shift: move the car (body and interpolation state) back by (dx, dz). */
    shift(dx: number, dz: number): void {
        const t = this.body.translation();
        this.body.setTranslation({ x: t.x - dx, y: t.y, z: t.z - dz }, true);
        for (const v of [this.prevPos, this.currPos, this.root.position]) { v.x -= dx; v.z -= dz; }
        this.physics.shift(dx, dz);
    }

    /** Heading around world Y (0 = facing +Z). */
    get yaw(): number {
        const f = new THREE.Vector3(0, 0, 1).applyQuaternion(this.currQuat);
        return Math.atan2(f.x, f.z);
    }

    get position(): THREE.Vector3 { return this.currPos; }
    get quaternion(): THREE.Quaternion { return this.currQuat; }

    private readBody(pos: THREE.Vector3, quat: THREE.Quaternion): void {
        const t = this.body.translation();
        const r = this.body.rotation();
        pos.set(t.x, t.y, t.z);
        quat.set(r.x, r.y, r.z, r.w);
    }

    private snapTransforms(): void {
        this.readBody(this.currPos, this.currQuat);
        this.prevPos.copy(this.currPos);
        this.prevQuat.copy(this.currQuat);
    }

    /**
     * Use a loaded model: body parts stay where they are; every mesh of each wheel (tyre and
     * rim together) is moved into that wheel's pivot (suspension + steering) → spinner (rolling),
     * keeping its exact placement.
     */
    private useModel(model: THREE.Group): void {
        this.fitWheels(model);
        oneShadow(model);
    }

    private fitWheels(model: THREE.Group): void {
        this.root.add(model);
        this.root.updateMatrixWorld(true);

        const wheelPattern = new RegExp(this.config.model.wheels, 'i');
        const wheelMeshes: THREE.Object3D[] = [];
        model.traverse((o) => {
            if ((o as THREE.Mesh).isMesh && namedBy(o, wheelPattern)) wheelMeshes.push(o);
        });

        // Group the parts by their nearest physics wheel mount (tyre + rim of a corner together).
        const groups = this.physics.wheels.map(() => [] as THREE.Object3D[]);
        const center = new THREE.Vector3();
        for (const mesh of wheelMeshes) {
            new THREE.Box3().setFromObject(mesh).getCenter(center);
            this.root.worldToLocal(center);
            let best = 0, bestDist = Infinity;
            this.physics.wheels.forEach((w, i) => {
                const d = Math.hypot(center.x - w.mountLocal.x, center.z - w.mountLocal.z);
                if (d < bestDist) { bestDist = d; best = i; }
            });
            groups[best].push(mesh);
        }

        this.physics.wheels.forEach((w, i) => {
            const pivot = new THREE.Group();
            const spinner = new THREE.Group();
            pivot.add(spinner);
            this.root.add(pivot);

            const parts = groups[i];
            if (parts.length) {
                const box = new THREE.Box3();
                for (const mesh of parts) box.union(new THREE.Box3().setFromObject(mesh));
                box.getCenter(center);
                this.root.worldToLocal(center);
                pivot.position.copy(center);
                pivot.updateMatrixWorld(true);
                for (const mesh of parts) spinner.attach(mesh); // keeps each part exactly where it was
            } else {
                // Some vehicle assets (the Ural truck) have no wheel meshes: draw generated
                // ones. A rear tandem gets two tyres per side around the one physics wheel.
                pivot.position.copy(w.mountLocal);
                pivot.remove(spinner);
                const { width } = this.config.wheel;
                const spinners = tyreOffsets(this.config, w.isFront).map((dz) => {
                    const s = new THREE.Group();
                    s.position.z = dz;
                    s.add(generatedWheel(w.radius, width, this.config.model.rimColor));
                    pivot.add(s);
                    return s;
                });
                this.wheelPivots.push(pivot);
                this.wheelSpinners.push(spinners);
                return;
            }
            this.wheelPivots.push(pivot);
            this.wheelSpinners.push([spinner]);
        });
    }

    /** Box-and-cylinder stand-in car. */
    private buildPlaceholder(): void {
        const c = this.config.chassis;
        const paint = new THREE.MeshStandardMaterial({ color: 0xb5452a, roughness: 0.5, metalness: 0.3 });
        const glass = new THREE.MeshStandardMaterial({ color: 0x2c3a48, roughness: 0.1, metalness: 0.4 });
        const trim = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 });
        const light = new THREE.MeshStandardMaterial({ color: 0xfff4d0, emissive: 0xfff4d0, emissiveIntensity: 0.6 });
        const tail = new THREE.MeshStandardMaterial({ color: 0x8a0d0d, emissive: 0x600000, emissiveIntensity: 0.8 });
        const tireMatBody = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });

        const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set(x, y, z);
            mesh.castShadow = true;
            this.root.add(mesh);
            return mesh;
        };

        // Body sits above the wheels (the physics box is lower, for ground clearance only).
        const bw = c.halfWidth * 1.8, bl = c.halfLength * 2;
        add(new THREE.BoxGeometry(bw, 0.62, bl), paint, 0, 0.2, 0);                       // lower body
        add(new THREE.BoxGeometry(c.halfWidth * 2.02, 0.12, bl * 0.98), trim, 0, -0.08, 0); // side skirts / arches
        add(new THREE.BoxGeometry(bw * 0.94, 0.62, bl * 0.56), glass, 0, 0.82, -0.3);     // cabin glass
        add(new THREE.BoxGeometry(bw * 0.96, 0.08, bl * 0.58), paint, 0, 1.15, -0.3);     // roof
        add(new THREE.BoxGeometry(bw * 0.2, 0.62, bl * 0.56), paint, 0, 0.82, -0.3);      // centre pillar (reads as two windows)
        add(new THREE.BoxGeometry(c.halfWidth * 2.05, 0.22, 0.22), trim, 0, -0.02, c.halfLength + 0.05);  // front bumper
        add(new THREE.BoxGeometry(c.halfWidth * 2.05, 0.22, 0.22), trim, 0, -0.02, -c.halfLength - 0.05); // rear bumper
        add(new THREE.BoxGeometry(0.32, 0.14, 0.05), light, 0.62, 0.35, c.halfLength + 0.01);
        add(new THREE.BoxGeometry(0.32, 0.14, 0.05), light, -0.62, 0.35, c.halfLength + 0.01);
        add(new THREE.BoxGeometry(0.28, 0.14, 0.05), tail, 0.66, 0.35, -c.halfLength - 0.01);
        add(new THREE.BoxGeometry(0.28, 0.14, 0.05), tail, -0.66, 0.35, -c.halfLength - 0.01);
        add(new THREE.BoxGeometry(0.7, 0.7, 0.18), tireMatBody, 0, 0.45, -c.halfLength - 0.1); // spare wheel

        const { width } = this.config.wheel;
        const tireMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
        const hubMat = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.4, metalness: 0.7 });

        for (const w of this.physics.wheels) {
            const tireGeo = new THREE.CylinderGeometry(w.radius, w.radius, width, 24).rotateZ(Math.PI / 2);
            const hubGeo = new THREE.BoxGeometry(width * 1.05, w.radius * 1.1, 0.12);
            const pivot = new THREE.Group();   // moves with suspension, rotates for steering
            const spinner = new THREE.Group(); // rotates with wheel spin
            const tire = new THREE.Mesh(tireGeo, tireMat);
            const hub = new THREE.Mesh(hubGeo, hubMat);
            tire.castShadow = true;
            spinner.add(tire, hub);
            pivot.add(spinner);
            pivot.position.copy(w.mountLocal);
            this.root.add(pivot);
            this.wheelPivots.push(pivot);
            this.wheelSpinners.push([spinner]);
        }
    }
}

/** A part matches when its own name or an ancestor's does (GLB nodes wrap their meshes). */
function namedBy(o: THREE.Object3D, pattern: RegExp): boolean {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (pattern.test(p.name)) return true;
    return false;
}

/** Shadow shapes by the model's first mesh (copies of a model share its geometry). */
const shadowShapes = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
/** Casts a shadow, paints nothing. */
const shadowOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

/** A car's body is up to twenty meshes, each drawn again for both sun shadows: cast them all as one shape. */
function oneShadow(model: THREE.Group): void {
    model.updateWorldMatrix(true, true);
    const parts: THREE.Mesh[] = [], toModel = model.matrixWorld.clone().invert();
    model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.castShadow && !(o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(m); });
    if (parts.length < 2) return;
    let shape = shadowShapes.get(parts[0].geometry);
    if (!shape) {
        const pos: number[] = [], v = new THREE.Vector3(), m = new THREE.Matrix4();
        for (const p of parts) {
            const at = p.geometry.getAttribute('position'), index = p.geometry.index;
            m.multiplyMatrices(toModel, p.matrixWorld);
            for (let i = 0, n = index ? index.count : at.count; i < n; i++) {
                v.fromBufferAttribute(at, index ? index.getX(i) : i).applyMatrix4(m);
                pos.push(v.x, v.y, v.z);
            }
        }
        shape = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        shadowShapes.set(parts[0].geometry, shape);
    }
    for (const p of parts) p.castShadow = false;
    const shadow = new THREE.Mesh(shape, shadowOnly);
    shadow.name = 'body-shadow';
    shadow.castShadow = true;
    model.add(shadow);
}

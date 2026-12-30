import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneRig } from 'three/addons/utils/SkeletonUtils.js';
import { BareHands, FOUND_GUN_IDS, FOUND_GUNS_MODEL, FootGuns, OnFootConfig, type FootGun, type FootGunId, type FoundGunId } from '@/config/OnFootConfig';

type Clip = 'draw' | 'fire' | 'reload';
import { MeleeArms } from '@/onfoot/MeleeArms';
import { MeleeSwing, REST_TIP } from '@/onfoot/MeleeMoves';
import { makeFlashlight, type Flashlight } from '@/onfoot/Flashlight';
import { TorchConfig } from '@/onfoot/TorchBeam';

interface Rig { gun: FootGun; root: THREE.Group; mixer: THREE.AnimationMixer; actions: Record<Clip, THREE.AnimationAction>; current: THREE.AnimationAction | null; /** Melee: moved by code, not by the clips. */ arms?: MeleeArms }

/** A wrist on a gun: where it is, which way the fingers go and which side the thumb's on (metres, the gun's own space). */
export interface Grip { at: THREE.Vector3; along: THREE.Vector3; thumb: THREE.Vector3; curl: number; /** A melee weapon: the spot on its handle that's in the fist. The hand turns about it (see grasp). */ hold?: THREE.Vector3 }
/** A gun without its hands, to be carried by the body you see in third person (metres; it points along +Z). */
export interface HeldGun {
    object: THREE.Group;
    right: Grip; left: Grip;
    /** The back end, the muzzle, and where the magazine goes in. */
    butt: THREE.Vector3; muzzle: THREE.Vector3; magazine: THREE.Vector3;
    /** What a shot does to it. */
    back: number; tilt: number;
}

interface Arms { root: THREE.Group; left: THREE.Object3D; right: THREE.Object3D }

/**
 * The player's hands and gun in first person. They hang off the camera in the ordinary scene, so
 * daylight, shadow, fog and post effects all apply, but their shader uses its own projection
 * (narrower, and with a much closer near plane) and squeezes their depth to the very front, so
 * they never get cut off or poke into walls.
 *
 * The guns come with the artists' clips; the empty hands have no bones and are swung by code (see
 * `swingArms`), their fingers closing into fists as you run.
 */
export class Hands {
    private rigs = new Map<FootGunId, Rig>();
    /** The same guns for the body in third person; filled by `load`. */
    readonly held = new Map<FootGunId, HeldGun>();
    /** The found guns' own meshes (for the ones lying in the world); filled by `load`. */
    readonly found = new Map<FoundGunId, THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>>();
    /** Third person: the hands aren't drawn, but keep up with what they're doing. */
    unseen = false;
    private holder = new THREE.Group();
    /** Torchlight that falls back on the hands (0..1): see `upFront`. */
    private glow = { value: 0 };
    private projection = { value: new THREE.Matrix4() };
    private lens = new THREE.PerspectiveCamera(OnFootConfig.handsFov, 1, 0.01, 10);
    private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    private flashTime = 0;
    /** Recoil in the hands: 1 just after a shot, settling to 0; and a little sideways jump. */
    private kick = 0;
    private kickSide = 0;
    private shown: FootGunId | 'bare' | null = null;
    private arms: Arms | null = null;
    /** Empty hands: coming up into view (0 … 1), how hard we're running, and how closed the fists are. */
    private raise = 0;
    private effort = 0;
    private camera: THREE.PerspectiveCamera;
    private lastYaw = 0;
    private lag = 0;
    /** The flashlight in the left hand (see placeTorch), whether it's on, and each gun's left hand to put it in. */
    private torch: Flashlight | null = null;
    private torchOn = false;
    /** Off (0: on the belt, out of sight) … in the hand (1). */
    private torchUp = 0;
    private leftHands = new Map<FootGunId, THREE.Object3D | null>();

    constructor(camera: THREE.PerspectiveCamera) {
        this.camera = camera;
        camera.add(this.holder);
        this.holder.visible = false;
        const mat = new THREE.MeshBasicMaterial({
            map: flashTexture(), color: new THREE.Color(2, 1.15, 0.45), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false,
        });
        this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.26), this.upFront(mat));
        this.flash.frustumCulled = false;
        this.flash.visible = false;
        this.flash.renderOrder = 10;
        this.holder.add(this.flash);
    }

    /** Download the models (once; the guns work without them, just unseen). */
    async load(): Promise<void> {
        const loader = new GLTFLoader();
        const get = (url: string) => loader.loadAsync(import.meta.env.BASE_URL + url);
        const [m4, pistol, guns] = await Promise.all([get(FootGuns.m4.model), get(FootGuns.pistol.model), get(FOUND_GUNS_MODEL), this.loadArms(loader)]);
        // The found guns borrow the hands and moves of these two: copied before anything is done to them.
        const rigs = { m4, pistol };
        const borrowed = FOUND_GUN_IDS.map((id) => {
            const own = guns.scene.getObjectByName(id) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | undefined;
            if (!own?.isMesh) throw new Error(`${FOUND_GUNS_MODEL}: no "${id}"`);
            own.material.color.multiplyScalar(1.7); // the pack's paint is as dark as the other guns'
            this.found.set(id, own);
            return { gun: FootGuns[id], scene: cloneRig(rigs[FootGuns[id].rig].scene) as THREE.Group, own };
        });
        makeFlashlight().then((f) => {
            f.object.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.frustumCulled = false; m.castShadow = false; this.upFront(m.material as THREE.Material); } });
            f.object.visible = false;
            this.holder.add(f.object);
            this.torch = f;
        }).catch((err) => console.warn('Flashlight model failed to load, carrying on without it:', err));
        this.addGun(FootGuns.m4, m4.scene, m4.animations);
        this.addGun(FootGuns.pistol, pistol.scene, pistol.animations);
        for (const { gun, scene, own } of borrowed) this.addGun(gun, scene, rigs[gun.rig].animations, own);
    }

    /** Set up a gun in its hands. `own`: a found gun's mesh, which takes the place of the one the hands came with. */
    private addGun(gun: FootGun, scene: THREE.Group, animations: THREE.AnimationClip[], own?: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>): void {
        const root = new THREE.Group();
        // The camera looks down −Z and the models face +Z: turn them round, with their eye at the camera.
        root.rotation.y = Math.PI;
        root.scale.setScalar(gun.scale);
        root.position.set(gun.eye[0], -gun.eye[1], gun.eye[2]).multiplyScalar(gun.scale);
        root.add(scene);
        const plain = new Map<THREE.Material, THREE.Material>(); // as they are without our own shader
        const lifted = new Set<THREE.Material>();
        scene.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            if (own && !(mesh as THREE.SkinnedMesh).isSkinnedMesh) { mesh.material = UNSEEN; return; } // still there: the new gun hangs on it
            if (!plain.has(mesh.material as THREE.Material)) plain.set(mesh.material as THREE.Material, (mesh.material as THREE.Material).clone());
            const m = this.upFront(mesh.material as THREE.MeshStandardMaterial);
            // The guns' textures are almost black: lift them so their shape reads in the shade.
            if (/^M4_D|^talon/.test(m.name) && !lifted.has(m)) { m.color.multiplyScalar(m.name === 'talon' ? 1.2 : 2.2); lifted.add(m); }
            mesh.material = m;
        });
        root.visible = false;
        const mixer = new THREE.AnimationMixer(scene);
        const actions = Object.fromEntries((['draw', 'fire', 'reload'] as const).map((name) => {
            const clip = THREE.AnimationClip.findByName(animations, name);
            if (!clip) throw new Error(`${gun.model}: no "${name}" clip`);
            const a = mixer.clipAction(clip);
            a.setLoop(THREE.LoopOnce, 1);
            a.clampWhenFinished = true; // every clip ends in the ready pose
            return [name, a];
        })) as Record<Clip, THREE.AnimationAction>;
        actions.draw.timeScale = gun.drawSpeed;
        actions.reload.timeScale = actions.reload.getClip().duration / gun.reloadSeconds;
        // The scope rides on the gun: put it on in the ready pose (every clip ends there).
        const ready = actions.draw;
        ready.play();
        mixer.setTime(ready.getClip().duration / gun.drawSpeed);
        root.updateMatrixWorld(true);
        const mount = scene.getObjectByName(gun.scope.on);
        if (mount && own && gun.at) {
            const mine = new THREE.Mesh(own.geometry, gun.swing ? this.bloodied(own.material.clone(), gun.id) : this.upFront(own.material.clone()));
            plain.set(mine.material, own.material);
            mine.name = gun.id;
            mine.frustumCulled = false;
            mine.position.set(...gun.at);
            mine.rotation.set(...(gun.turn ?? [0, 0, 0]));
            mine.scale.setScalar((gun.size ?? 1) / gun.scale);
            root.add(mine);
            mine.updateMatrixWorld(true);
            mount.attach(mine);
        }
        if (mount && gun.scope.size > 0) { const s = this.scope(gun); root.add(s); s.updateMatrixWorld(true); mount.attach(s); }
        this.held.set(gun.id, heldGun(gun, root, plain));
        // A melee weapon has no clips of its own: it stays in this pose, and its arms are moved by code.
        const arms = gun.swing && mount ? new MeleeArms(root, mount, new THREE.Vector3(...gun.grip!), new THREE.Vector3(...gun.eye), gun.scale, gun.swing) : undefined;
        if (!arms) ready.stop();
        this.rigs.set(gun.id, { gun, root, mixer, actions, current: null, arms });
        if (this.shown === gun.id) this.equip(gun.id); // asked for while it was loading
    }

    /** A small 2× scope: a tube with a wider front, two turrets and a foot on the rail. */
    private scope(gun: FootGun): THREE.Group {
        const k = gun.scope.size / gun.scale, g = new THREE.Group();
        const metal = this.upFront(new THREE.MeshStandardMaterial({ color: 0x3c3e42, roughness: 0.5, metalness: 0.35 }));
        const glass = this.upFront(new THREE.MeshStandardMaterial({ color: 0x14283a, emissive: 0x0a1c2c, roughness: 0.08, metalness: 0.9 }));
        const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number) => {
            const m = new THREE.Mesh(geo, mat);
            m.position.set(x * k, y * k, z * k);
            m.scale.setScalar(k);
            m.frustumCulled = false;
            g.add(m);
        };
        // Along +Z, the way the gun points; sizes in metres. Every kind stands on the rail 3 cm below its middle.
        const tube = (front: number, back: number, long: number) => new THREE.CylinderGeometry(front, back, long, 24).rotateX(Math.PI / 2);
        const kind = gun.optic.kind, red = this.upFront(new THREE.MeshBasicMaterial({ color: 0xff3a22 }));
        if (kind === 'dot') {
            // A small round window on a block.
            add(new THREE.TorusGeometry(0.0115, 0.0032, 10, 28), metal, 0, 0, 0);
            add(new THREE.CircleGeometry(0.0112, 24), glass, 0, 0, -0.001);
            for (const x of [-0.0105, 0.0105]) add(new THREE.BoxGeometry(0.004, 0.013, 0.012), metal, x, -0.018, 0);
            add(new THREE.BoxGeometry(0.026, 0.008, 0.03), metal, 0, -0.026, 0);
            add(new THREE.SphereGeometry(0.0018, 8, 6), red, 0, 0, -0.004);
        } else if (kind === 'holo') {
            // A square window with a hood, on a long body.
            add(new THREE.BoxGeometry(0.03, 0.012, 0.055), metal, 0, -0.022, 0);
            add(new THREE.BoxGeometry(0.032, 0.004, 0.034), metal, 0, 0.014, 0.006);
            for (const x of [-0.014, 0.014]) add(new THREE.BoxGeometry(0.004, 0.028, 0.034), metal, x, 0, 0.006);
            add(new THREE.PlaneGeometry(0.024, 0.024), glass, 0, -0.001, 0.008);
            add(new THREE.BoxGeometry(0.02, 0.005, 0.03), metal, 0, -0.03, 0);
        } else {
            // A scope: longer and with a wider front the stronger it is.
            const L = kind === 'x4' ? 1.7 : kind === 'x3' ? 1.35 : 1, F = kind === 'x4' ? 1.3 : kind === 'x3' ? 1.15 : 1;
            add(tube(0.0125, 0.0125, 0.1 * L), metal, 0, 0, 0);
            add(tube(0.0185 * F, 0.0125, 0.02), metal, 0, 0, 0.05 * L + 0.008);
            add(tube(0.0185 * F, 0.0185 * F, 0.03), metal, 0, 0, 0.05 * L + 0.032);
            add(tube(0.0125, 0.016, 0.014), metal, 0, 0, -0.05 * L - 0.006);
            add(tube(0.016, 0.016, 0.022), metal, 0, 0, -0.05 * L - 0.023);
            add(new THREE.CircleGeometry(0.0145, 24).rotateY(Math.PI), glass, 0, 0, -0.05 * L - 0.0345);
            add(new THREE.CircleGeometry(0.017 * F, 24), glass, 0, 0, 0.05 * L + 0.0475);
            add(new THREE.CylinderGeometry(0.0065, 0.0065, 0.012, 16), metal, 0, 0.017, 0.005);
            add(new THREE.CylinderGeometry(0.0065, 0.0065, 0.012, 16).rotateZ(Math.PI / 2), metal, -0.017, 0, 0.005);
            for (const z of [-0.028, 0.034]) add(new THREE.BoxGeometry(0.012, 0.022, 0.012), metal, 0, -0.018, z);
            add(new THREE.BoxGeometry(0.019, 0.006, 0.09), metal, 0, -0.027, 0.003);
        }
        g.position.set(...gun.scope.at);
        return g;
    }

    private async loadArms(loader: GLTFLoader): Promise<void> {
        const gltf = await loader.loadAsync(import.meta.env.BASE_URL + BareHands.model);
        const part = (name: string) => {
            const o = gltf.scene.getObjectByName(name);
            if (!o) throw new Error(`${BareHands.model}: no "${name}" arm`);
            o.scale.setScalar(BareHands.scale);
            return o;
        };
        const root = new THREE.Group();
        this.arms = { root, left: part('left'), right: part('right') };
        root.add(this.arms.left, this.arms.right);
        root.traverse((o) => {
            const mesh = o as THREE.Mesh;
            if (!mesh.isMesh) return;
            mesh.frustumCulled = false;
            mesh.material = this.upFront(mesh.material as THREE.MeshStandardMaterial);
        });
        root.visible = this.shown === 'bare';
        this.holder.add(root);
    }

    /** Build the shaders now, so the first time out of the car doesn't stutter. */
    warmUp(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
        const arms = this.arms?.root, armsSeen = arms?.visible ?? false;
        if (arms) arms.visible = true;
        const was = this.holder.visible, seen = [...this.rigs.values()].map((r) => r.root.visible);
        this.holder.visible = this.flash.visible = true;
        for (const r of this.rigs.values()) { r.root.visible = true; this.holder.add(r.root); }
        renderer.compile(this.holder, this.camera, scene);
        if (arms) arms.visible = armsSeen;
        this.holder.visible = was;
        this.flash.visible = false;
        [...this.rigs.values()].forEach((r, i) => { r.root.visible = seen[i]; if (!seen[i]) r.root.removeFromParent(); });
    }

    /** The melee swing, and a melee weapon coming up into view (0 … 1). */
    private blow = new MeleeSwing();
    private drawn = 0;

    /** The swing hit something: it sticks for a moment. */
    hit(): void { this.blow.hit(); }

    /** How bright the torch is (0 = off). */
    setTorch(level: number): void { this.glow.value = 0.3 * level * (0.15 + 0.85 * this.torchUp); }

    /** The flashlight on, in the hand; or off, back on the belt. */
    setFlashlight(on: boolean): void { this.torchOn = on; }

    /**
     * The flashlight in the left hand: with a rifle or pistol, under the hand on the foregrip and along
     * the barrel; with empty hands or a blade, held low on the left, pointing ahead.
     */
    private placeTorch(through: boolean): void {
        const t = this.torch;
        if (!t) return;
        const id = this.shown === 'bare' ? null : this.gun?.id ?? null;
        const gun = id ? FootGuns[id] : null;
        t.object.visible = !through && this.shown !== null && this.torchUp > 0.02;
        t.setOn(this.torchUp >= TorchConfig.on);
        if (!t.object.visible) return;
        let hand: THREE.Object3D | null = null;
        if (id && gun && !gun.melee && gun.rig === 'm4') { // (the pistol is held in one hand: its left hangs out of sight)
            if (!this.leftHands.has(id)) {
                let found: THREE.Object3D | null = null;
                this.rigs.get(id)?.root.traverse((o) => { if (!found && /^(LeftHand_|L_wrist)/.test(o.name)) found = o; });
                this.leftHands.set(id, found);
            }
            hand = this.leftHands.get(id) ?? null;
        }
        if (hand) {
            hand.updateWorldMatrix(true, false);
            _torchAt.setFromMatrixPosition(hand.matrixWorld);
            this.holder.worldToLocal(_torchAt);
            t.object.position.copy(_torchAt).add(_torchOff.set(-0.03, -0.04, -0.075));
            t.object.rotation.set(0.02, Math.PI + 0.03, 0); // along the barrel (the view looks down −Z)
        } else {
            // In the left fist at the bottom corner of the view (bobbing with it when the hands are empty).
            const a = this.arms, bob = a && this.shown === 'bare' ? a.left.position.y + 0.262 : 0;
            if (this.shown === 'bare') t.object.position.set(-0.215, -0.265 + bob * 0.8 - (1 - this.raise) * 0.2, -0.4);
            else t.object.position.set(-0.23, -0.31, -0.5); // (low in the off hand, under a one-handed gun or a blade)
            t.object.rotation.set(0.1, Math.PI + 0.1, 0.2);
        }
        const away = 1 - THREE.MathUtils.smootherstep(this.torchUp, 0, 1); // up from the belt
        t.object.position.y -= 0.32 * away;
        t.object.rotation.x -= 0.9 * away;
    }

    /** Only the gun in use is in the scene: every joint of the others would be worked out each frame, seen or not. */
    private showRig(id: FootGunId | null): void {
        for (const [k, r] of this.rigs) {
            r.root.visible = k === id;
            if (k === id) this.holder.add(r.root); else r.root.removeFromParent();
        }
    }

    /** Take a gun out. */
    equip(id: FootGunId): void {
        this.shown = id;
        this.holder.visible = true;
        if (this.arms) this.arms.root.visible = false;
        this.showRig(id);
        this.blow.stop();
        this.drawn = 0;
        if (!FootGuns[id].melee) this.play('draw', 0);
    }

    /** Guns away: just the hands. */
    bare(): void {
        this.shown = 'bare';
        this.holder.visible = true;
        this.flash.visible = false;
        this.flashTime = 0;
        this.showRig(null);
        if (this.arms) this.arms.root.visible = true;
        this.raise = this.effort = 0;
    }

    hide(): void {
        this.shown = null;
        this.holder.visible = this.flash.visible = false;
    }

    reload(): void { this.play('reload', 0.12); }

    fire(): void {
        const g = this.gun;
        if (g?.swing) { this.blow.start(g.swing, g.fireRate); return; }
        this.play('fire', 0.03);
        if (!g) return;
        this.cameraSpace(g, this.flash.position);
        this.flash.rotation.z = Math.random() * Math.PI;
        this.flash.scale.setScalar(0.8 + Math.random() * 0.5);
        this.flashTime = 0.045;
        this.kick = Math.min(1.6, this.kick + 1);
        this.kickSide = (Math.random() * 2 - 1) * 0.6;
    }

    /** Where the muzzle appears to be, in the world (the start of a tracer). */
    muzzle(out: THREE.Vector3): THREE.Vector3 {
        const g = this.gun ?? FootGuns.m4;
        this.cameraSpace(g, out);
        // The hands' view is narrower than the world's: match where it's seen on the screen.
        const k = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / Math.tan(THREE.MathUtils.degToRad(OnFootConfig.handsFov / 2));
        out.x *= k; out.y *= k;
        return this.camera.localToWorld(out);
    }

    /** Per frame. `stride` is the step cycle (radians), `pace` 0 standing … 1 walking, more when running; `sprint` 0 … 1; `aim`: how far the scope is up to the eye, 0 … 1. */
    update(dt: number, stride: number, pace: number, yaw: number, time: number, sprint = 0, aim = 0): void {
        this.torchUp = THREE.MathUtils.clamp(this.torchUp + (this.torchOn ? dt : -dt) / TorchConfig.drawSeconds, 0, 1);
        if (!this.shown) return;
        this.holder.visible = !this.unseen;
        this.lens.aspect = this.camera.aspect;
        this.lens.updateProjectionMatrix();
        this.projection.value.copy(this.lens.projectionMatrix);
        this.flash.visible = this.flashTime > 0; // before the clock moves on: at least one frame, however slow
        this.flashTime -= dt;
        const inUse = this.shown !== 'bare' ? this.rigs.get(this.shown) : undefined;
        if (inUse?.arms) inUse.arms.update(dt, this.blow.update(dt), this.torchOn || this.torchUp > 0.02); else inUse?.mixer.update(dt);
        // Breathing, a sway with each step, and trailing a little behind a turn.
        const turn = Math.atan2(Math.sin(yaw - this.lastYaw), Math.cos(yaw - this.lastYaw));
        this.lastYaw = yaw;
        this.lag += (THREE.MathUtils.clamp(-turn * 1.2, -0.06, 0.06) - this.lag) * Math.min(1, dt * 10);
        if (this.shown === 'bare') {
            this.holder.position.set(0, Math.sin(time * 1.6) * 0.003, 0);
            this.holder.rotation.set(0, this.lag, 0);
            this.swingArms(dt, stride, pace, sprint);
            this.placeTorch(false);
            return;
        }
        // Through the scope you see only what's in it (the HUD draws the glass).
        const g = this.gun ?? FootGuns.m4, rig = this.rigs.get(g.id);
        // (Iron sights: you look along the gun itself.)
        const through = aim >= 0.7 && g.optic.kind !== 'iron';
        if (rig) rig.root.visible = !through;
        if (through) this.flash.visible = false;
        const p = Math.min(1.7, pace) * (1 - 0.8 * aim);
        // Recoil: the gun slams back and its muzzle jumps up, then settles (fast, so bursts stay readable).
        this.kick *= Math.exp(-16 * dt);
        const r = g.recoil, k = this.kick;
        this.holder.position.set(
            Math.sin(stride) * 0.011 * p + this.kickSide * 0.006 * k,
            -Math.abs(Math.cos(stride)) * 0.012 * p + Math.sin(time * 1.6) * 0.0025 + 0.008 * k,
            Math.max(0, p - 1) * 0.05 + r.back * k,
        );
        // Raising it: the scope comes to the middle of the view.
        this.holder.position.x += (g.scope.at[0] - g.eye[0]) * g.scale * aim;
        this.holder.position.y -= (g.scope.at[1] - g.eye[1]) * g.scale * aim;
        this.holder.position.z += 0.05 * aim;
        this.holder.rotation.set(-Math.max(0, p - 1) * 0.12 + r.tilt * k, this.lag + this.kickSide * 0.02 * k, this.kickSide * 0.03 * k);
        for (const s of this.stains.values()) s.value = Math.max(0, s.value - dt / 90);
        if (g.melee) {
            this.drawn = Math.min(1, this.drawn + dt / 0.32);
            const down = (1 - this.drawn) ** 2;
            this.holder.position.y -= 0.34 * down;
            this.holder.rotation.x -= 0.7 * down;
        }
        this.placeTorch(through);
    }

    /**
     * Empty hands. Standing, they hang low at the edges of the view; walking, they sway; running,
     * the elbows bend and the fists pump, one forward as the other goes back, harder as the sprint builds.
     */
    private swingArms(dt: number, stride: number, pace: number, sprint: number): void {
        const a = this.arms;
        if (!a) return;
        const ease = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
        this.raise = ease(this.raise, 1, 7);
        // 0 up to walking pace, 0.6 at a run, 1 at full sprint; in the air the arms hold still.
        this.effort = ease(this.effort, THREE.MathUtils.clamp((pace - 1) / 0.78, 0, 1) * 0.6 + sprint * 0.4, 6);
        const run = this.effort, walk = Math.min(1, pace);
        for (const [arm, side] of [[a.left, -1], [a.right, 1]] as const) {
            const s = Math.sin(stride) * side;             // −1 back … 1 forward
            const swing = s * (0.05 * walk + 0.95 * run);
            const ahead = Math.max(0, swing);
            arm.position.set(
                side * (0.235 - 0.03 * run - 0.035 * ahead),   // the forward fist comes in towards the middle
                -0.262 - 0.018 * run + 0.05 * swing - (1 - this.raise) * 0.25,
                -0.07 - 0.13 * swing,
            );
            arm.rotation.set(
                0.24 + 0.14 * run + 0.42 * swing,              // the forearm tips up as it comes forward
                side * (0.2 + 0.1 * ahead),
                -side * (0.25 + 0.95 * run),                   // thumbs up when running
                'YXZ',
            );
            const mesh = arm as THREE.Mesh;
            if (mesh.morphTargetInfluences) mesh.morphTargetInfluences[0] = THREE.MathUtils.smoothstep(run, 0.05, 0.6);
        }
    }

    private get gun(): FootGun | null { return this.shown && this.shown !== 'bare' ? FootGuns[this.shown] : null; }

    /** The muzzle in the camera's frame. */
    private cameraSpace(g: FootGun, out: THREE.Vector3): THREE.Vector3 {
        return out.set(-(g.muzzle[0] - g.eye[0]), g.muzzle[1] - g.eye[1], -(g.muzzle[2] - g.eye[2])).multiplyScalar(g.scale);
    }

    private play(clip: Clip, fade: number): void {
        const r = this.shown && this.shown !== 'bare' && this.rigs.get(this.shown);
        if (!r) return;
        const next = r.actions[clip], last = r.current;
        if (last && last !== next) {
            if (fade > 0) last.fadeOut(fade); else last.stop();
        }
        next.reset();
        next.setEffectiveWeight(1);
        if (fade > 0 && last && last !== next) next.fadeIn(fade);
        next.play();
        r.current = next;
    }

    /** How bloody each melee weapon is (0 … 1). */
    private stains = new Map<FootGunId, { value: number }>();

    /** The weapon in hand cut into something: blood stays on it, and dries off slowly. */
    stain(by: number): void { const s = this.gun && this.stains.get(this.gun.id); if (s) s.value = Math.min(1, s.value + by); }
    /** All of them clean again. */
    clean(): void { for (const s of this.stains.values()) s.value = 0; }

    /** A melee weapon's material: as `upFront`, with blood on the end that hits. */
    private bloodied(material: THREE.MeshStandardMaterial, id: FootGunId): THREE.MeshStandardMaterial {
        const stain = { value: 0 };
        this.stains.set(id, stain);
        this.upFront(material);
        const front = material.onBeforeCompile;
        material.onBeforeCompile = (shader, renderer) => {
            front.call(material, shader, renderer);
            shader.uniforms.uStain = stain;
            shader.vertexShader = `varying vec3 vOn;\n${shader.vertexShader}`.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvOn = position;');
            shader.fragmentShader = shader.fragmentShader
                .replace('#include <common>', /* glsl */ `#include <common>
                    uniform float uStain;
                    varying vec3 vOn;
                    float sHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
                    float sNoise(vec3 p) {
                        vec3 i = floor(p), f = fract(p);
                        f = f * f * (3.0 - 2.0 * f);
                        return mix(mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
                                   mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
                    }`)
                .replace('#include <map_fragment>', /* glsl */ `#include <map_fragment>
                    float sWet = 0.0;
                    if (uStain > 0.01) {
                        // Thick towards the end, a few drops near the hand.
                        float n = sNoise(vOn * 38.0) * 0.6 + sNoise(vOn * 110.0) * 0.4;
                        sWet = smoothstep(0.0, 0.1, n - 1.0 + uStain * 0.75 * (0.35 + 0.65 * smoothstep(0.08, 0.3, length(vOn))));
                        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.008, 0.006) * (0.6 + 0.7 * n), sWet * 0.92);
                    }`)
                .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor = mix(roughnessFactor, 0.32, sWet);')
                .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor *= 1.0 - sWet;');
        };
        material.customProgramCacheKey = () => 'hands-bloodied';
        return material;
    }

    private upFront<T extends THREE.Material>(material: T): T {
        material.onBeforeCompile = (shader) => {
            shader.uniforms.uHandsProjection = this.projection;
            shader.uniforms.uGlow = this.glow;
            shader.vertexShader = `uniform mat4 uHandsProjection;\n${shader.vertexShader}`.replace('#include <project_vertex>', `#include <project_vertex>
                gl_Position = uHandsProjection * mvPosition;
                gl_Position.z = ( gl_Position.z / gl_Position.w * 0.04 - 0.95 ) * gl_Position.w;`);
            // The torch is held right beside the gun and would burn it white: leave spotlights out, and add a faint even glow instead.
            shader.fragmentShader = `uniform float uGlow;\n${shader.fragmentShader}`
                .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('#if ( NUM_SPOT_LIGHTS > 0 )', '#if ( NUM_SPOT_LIGHTS > 99 )'))
                .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += diffuseColor.rgb * uGlow;');
        };
        material.customProgramCacheKey = () => 'hands';
        return material;
    }
}

/** The gun that came with the hands, when they hold another. */
const UNSEEN = new THREE.MeshBasicMaterial({ visible: false });

/** The gun as it's held when ready, without the arms, and where the hands are on it. `root` is the first-person model in that pose. */
function heldGun(gun: FootGun, root: THREE.Group, plain: Map<THREE.Material, THREE.Material>): HeldGun {
    const size = gun.scale * gun.inHand.size;
    const object = new THREE.Group(), box = new THREE.Box3(), toGun = new THREE.Matrix4().makeScale(size, size, size).multiply(root.matrixWorld.clone().invert());
    const mag = new THREE.Box3();
    root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || (m as THREE.SkinnedMesh).isSkinnedMesh || m.material === UNSEEN) return;
        const was = m.material as THREE.MeshStandardMaterial;
        let mat = plain.get(was) as THREE.MeshStandardMaterial | undefined;
        if (!mat) plain.set(was, mat = was.clone());
        mat.color.copy(was.color);
        const copy = new THREE.Mesh(m.geometry, mat);
        copy.matrixAutoUpdate = false;
        copy.matrix.multiplyMatrices(toGun, m.matrixWorld);
        copy.name = m.name;
        copy.castShadow = true;
        object.add(copy);
        m.geometry.computeBoundingBox();
        const b = m.geometry.boundingBox!.clone().applyMatrix4(copy.matrix);
        box.union(b);
        if (/^mag/i.test(m.name)) mag.union(b);
    });
    const at = (name: string) => {
        const o = root.getObjectByName(name);
        if (!o) throw new Error(`${gun.model}: no "${name}" joint`);
        return o.getWorldPosition(new THREE.Vector3()).applyMatrix4(toGun);
    };
    const grip = ([wrist, middle, index, pinky]: readonly string[]): Grip => {
        const w = at(wrist);
        return { at: w, along: at(middle).sub(w).normalize(), thumb: at(index).sub(at(pinky)).normalize(), curl: 1.15 };
    };
    const muzzle = new THREE.Vector3(...gun.muzzle).multiplyScalar(size), right = grip(gun.grips.right), left = grip(gun.grips.left);
    if (gun.inHand.cupped) {
        left.at.copy(right.at).add(new THREE.Vector3(0.085, -0.045, 0.005));
        left.along.set(-0.5, 0.12, 0.85).normalize();
        left.thumb.set(0.1, 0.95, 0.2).normalize();
    }
    if (gun.swing) {
        // The other hand on the handle: this one mirrored, further down.
        const mid = gun.grip![0] * size, off = (gun.swing.left ?? 0.1) * gun.inHand.size;
        left.at.copy(right.at).setX(2 * mid - right.at.x).addScaledVector(REST_TIP as THREE.Vector3, -off);
        left.along.copy(right.along).setX(-right.along.x);
        left.thumb.copy(right.thumb).setX(-right.thumb.x);
        right.hold = new THREE.Vector3(...gun.grip!).multiplyScalar(size);
        left.hold = right.hold.clone().addScaledVector(REST_TIP as THREE.Vector3, -off);
    }
    return {
        object, right, left, muzzle,
        butt: gun.melee ? right.at.clone() : new THREE.Vector3(muzzle.x, muzzle.y, box.min.z),
        magazine: mag.isEmpty() ? right.at.clone() : mag.getCenter(new THREE.Vector3()).setY(mag.min.y - 0.03),
        back: gun.recoil.back, tilt: gun.recoil.tilt,
    };
}

/** A soft star, drawn once. */
export function flashTexture(): THREE.Texture {
    const n = 64, c = document.createElement('canvas');
    c.width = c.height = n;
    const g = c.getContext('2d')!;
    g.translate(n / 2, n / 2);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, n / 2);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.25, 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow;
    for (let i = 0; i < 5; i++) {
        g.rotate((Math.PI * 2) / 5);
        g.beginPath();
        g.moveTo(-7, 0); g.lineTo(0, -n / 2); g.lineTo(7, 0);
        g.fill();
    }
    g.beginPath();
    g.arc(0, 0, n / 5, 0, Math.PI * 2);
    g.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

const _torchAt = new THREE.Vector3(), _torchOff = new THREE.Vector3();

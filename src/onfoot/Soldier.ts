import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneRigged } from 'three/addons/utils/SkeletonUtils.js';
import { FootGuns, type FootGunId } from '@/config/OnFootConfig';
import { SoldierConfig as C } from '@/config/SoldierConfig';
import { gait, footAt, type Foot } from '@/onfoot/Gait';
import { SoldierFalls, type FallName } from '@/onfoot/SoldierFalls';
import { emotePose, type EmoteHand, type EmoteId, type EmotePose } from '@/onfoot/Emotes';
import type { Grip, HeldGun } from '@/onfoot/Hands';
import { grasp } from '@/onfoot/Grasp';
import { MeleeSwing, REST_TIP } from '@/onfoot/MeleeMoves';
import { makeFlashlight, type Flashlight } from '@/onfoot/Flashlight';
import { TorchConfig } from '@/onfoot/TorchBeam';
import type { DriverSeat } from '@/config/Vehicles';
import type { Stance } from '@/onfoot/Walker';

type Side = 'L' | 'R';
type Bone = 'hips' | 'spine' | 'chest' | 'neck' | 'head' | `${'clav' | 'arm' | 'fore' | 'hand' | 'fingers' | 'tips' | 'thumb' | 'thigh' | 'shin' | 'foot' | 'toe'}${Side}`;

/** What the soldier should be doing this frame (RENDER space). */
export interface SoldierState {
    /** Feet. */
    x: number; y: number; z: number;
    /** Where the player looks (yaw 0 = +Z; positive pitch is up). */
    yaw: number; pitch: number;
    /** Velocity over the ground (m/s). */
    vx: number; vz: number;
    grounded: boolean;
    /** Gun in the hands, or none. */
    gun: FootGunId | null;
    /** Looking down the gun, or just fired. */
    aiming: boolean;
    /** The flashlight is on, in his left hand; off, it hangs on his belt. (Left out: not shown.) */
    torch?: boolean;
    /** How far a reload has got (0…1); null when not reloading. */
    reload: number | null;
    dead: boolean;
    /** Crouching or lying down (left out: standing). */
    stance?: Stance;
    /** Doing an emote (hands empty). */
    emote?: EmoteId | null;
}

/** A passenger: where they look (world yaw and pitch) and what they do with their gun. */
export type PassengerState = Pick<SoldierState, 'yaw' | 'pitch' | 'gun' | 'aiming' | 'reload'>;

/**
 * The player as others would see them: the body in third person. Only his
 * falls are recorded (see SoldierFalls); otherwise each frame the whole pose is worked out from what the player is doing. The feet step where the body is
 * really going (so they don't slide) and stand on the ground as it is there; the hips turn into the
 * run while the chest faces the aim; and the hands hold the gun by the grips its first-person hands use.
 *
 * All joints rest unturned (see scripts/build-soldier.py), so a joint's turn here is simply how far
 * it is from that T-pose. The pose is in the soldier's own space: feet at 0, facing +Z, +X its left.
 */
export class Soldier {
    /** The model, downloaded once; everybody on screen is a copy of it (they share its geometry and pictures). */
    private static model: Promise<THREE.Group> | null = null;
    readonly root = new THREE.Group();
    /** Falls over as one piece. */
    private body = new THREE.Group();
    private bones = new Map<Bone, THREE.Bone>();
    private rest = new Map<Bone, THREE.Vector3>();
    private Q = new Map<Bone, THREE.Quaternion>();
    private P = new Map<Bone, THREE.Vector3>();
    private order: { name: Bone; parent: Bone | null }[] = [];
    private guns = new Map<FootGunId, HeldGun>();
    /** The flashlight in his left hand (on foot), once loaded. */
    private torch: Flashlight | null = null;
    private torchAt = new THREE.Vector3();
    private torchTurn = new THREE.Quaternion();
    private flash: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
    private flashTime = 0;
    private cloth: THREE.MeshStandardMaterial | null = null;
    /** His backpack: off while he sits in a car. */
    private pack: THREE.Object3D | null = null;
    private groundY: (x: number, y: number, z: number) => number;

    private phase = 0;
    private speed = 0;
    private heading = 0;
    private hipYaw = 0;
    private lastYaw = 0;
    /** Which way the body faces (world yaw): the way it's going, or the way you aim. */
    private facing = 0;
    private lookYaw = 0;
    private turning = 0;
    private air = 0;
    private crouch = 0;
    private crouchSpeed = 0;
    /** How far into a crouch, and how far down on the ground (0 … 1 each); and the crawl's cycle. */
    private squat = 0;
    private prone = 0;
    private crawl = 0;
    /** Sliding, feet first: 0 … 1. */
    private slide = 0;
    /** Light on him from the front, besides the world's (0: none). */
    fill = 0;
    /** The emote he's doing, for how long, and how much of it shows (0 … 1). */
    private emote: EmoteId | null = null;
    private emoteTime = 0;
    private emoteOn = 0;
    private wasGrounded = true;
    private aim = 0;
    private run = 0;
    private armed = 0;
    private kick = 0;
    private throwing = 0;
    /** The melee swing, if any. */
    private blow = new MeleeSwing();
    private flinch = 0;
    private flinchSide = 0;
    private deadFor = 0;
    /** The way he goes down (null: he was lying down already), from how far into it, and how he was going. */
    private fall: FallName | null = null;
    private fallFrom = 0;
    private fallMirrored = false;
    private fallDrift = new THREE.Vector2();
    private falls: SoldierFalls | null = null;
    /** The gun he let go of: which, where it was, and how it was turned. */
    private dropped: FootGunId | null = null;
    private dropAt = new THREE.Vector3();
    private dropTurn = new THREE.Quaternion();
    /** The flashlight on his belt (0), in his hand (1), or on its way. */
    private lit = 0;
    private lean = new THREE.Vector2();
    private time = 0;
    private wheelTurn = 0;
    private lift = { L: 0, R: 0 };
    private gunAt = new THREE.Vector3();
    private gunTurn = new THREE.Quaternion();
    private held: FootGunId | null = null;
    /** In a car: which way the gun is turned from the way the car faces. */
    private gunYaw = 0;
    private seated = false;

    /** `groundY`: the ground under a RENDER-space point, for someone at height y. */
    constructor(scene: THREE.Scene, flash: THREE.Texture, groundY: (x: number, y: number, z: number) => number) {
        this.groundY = groundY;
        this.root.name = 'soldier';
        this.root.visible = false;
        this.root.add(this.body);
        this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.42), new THREE.MeshBasicMaterial({
            map: flash, color: new THREE.Color(2, 1.15, 0.45), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, side: THREE.DoubleSide,
        }));
        this.flash.visible = false;
        this.body.add(this.flash);
        scene.add(this.root);
    }

    /** Dead, and went down backwards. */
    get fellBack(): boolean { return this.fall === 'back'; }

    get ready(): boolean { return this.bones.size > 0; }

    async load(): Promise<void> {
        Soldier.model ??= new GLTFLoader().loadAsync(import.meta.env.BASE_URL + C.model).then((g) => g.scene);
        Soldier.model.catch(() => { Soldier.model = null; }); // try again next time
        const scene = cloneRigged(await Soldier.model) as THREE.Group;
        const meshes = scene.getObjectsByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh[], mesh = meshes[0];
        this.cloth = (mesh.material as THREE.MeshStandardMaterial).clone();
        for (const m of meshes) {
            m.frustumCulled = false; // its box is that of the T-pose
            m.castShadow = m.receiveShadow = true;
            m.material = this.cloth;
        }
        this.pack = meshes.find((m) => m.name === 'pack') ?? null;
        this.cloth.emissive.set(0xffffff);
        this.cloth.emissiveMap = this.cloth.map;
        this.cloth.emissiveIntensity = 0;
        this.cloth.color.multiplyScalar(C.brightness); // the camouflage is dark, and you mostly see its shady side
        for (const b of mesh.skeleton.bones) {
            const name = b.name as Bone, parent = (b.parent as THREE.Bone).isBone ? b.parent!.name as Bone : null;
            this.order.push({ name, parent });
            this.rest.set(name, b.position.clone());
            this.Q.set(name, new THREE.Quaternion());
            this.P.set(name, new THREE.Vector3());
        }
        // Parents first.
        const depth = (n: Bone | null): number => (n ? 1 + depth(this.order.find((o) => o.name === n)!.parent) : 0);
        this.order.sort((a, b) => depth(a.name) - depth(b.name));
        this.body.add(scene);
        for (const b of mesh.skeleton.bones) this.bones.set(b.name as Bone, b);
        SoldierFalls.load().then((f) => { this.falls = f; }).catch((err) => console.warn('The soldier\'s falls failed to load, carrying on without them:', err));
        makeFlashlight().then((f) => { this.torch = f; f.object.visible = false; this.body.add(f.object); })
            .catch((err) => console.warn('Flashlight model failed to load, carrying on without it:', err));
    }

    /**
     * Where the flashlight's lens is and which way it shines (RENDER space), for the light itself; null
     * when he isn't holding it (in a car, or it hasn't loaded).
     */
    torchLens(at: THREE.Vector3, dir: THREE.Vector3): boolean {
        const t = this.torch;
        if (!t || !t.object.visible || !this.root.visible || this.lit < 0.5) return false;
        t.object.updateWorldMatrix(true, false);
        at.copy(t.lens).applyMatrix4(t.object.matrixWorld);
        dir.copy(FRONT).transformDirection(t.object.matrixWorld);
        return true;
    }

    /** The guns to carry: the first-person models, as they're held there. */
    setGuns(guns: Iterable<[FootGunId, HeldGun]>): void {
        for (const [id, held] of guns) {
            const g = { ...held, object: held.object.clone(true) }; // everyone carries their own
            this.guns.set(id, g);
        }
    }

    /** Gone for good (a friend left). */
    remove(): void { this.root.removeFromParent(); }

    /** A shot: the gun jumps, and there's a flash at its muzzle. */
    /** Only the gun in hand is on the body. */
    private showGun(): void {
        for (const [id, { object }] of this.guns) {
            if (id === (this.held ?? this.dropped)) { if (!object.parent) this.body.add(object); }
            else if (object.parent) object.removeFromParent();
        }
    }

    fire(): void {
        const g = this.held && FootGuns[this.held];
        if (g && g.swing) { this.blow.start(g.swing, g.fireRate); return; }
        this.kick = Math.min(1.5, this.kick + 1);
        this.flashTime = 0.045;
        this.flash.rotation.z = Math.random() * Math.PI;
        this.flash.scale.setScalar(0.8 + Math.random() * 0.5);
    }

    /** The swing hit something: it sticks for a moment. */
    hit(): void { this.blow.hit(); }

    throw(): void { this.throwing = 1; }

    /** Bitten: the body jerks away from `side` (−1 left … 1 right). */
    hurt(side: number, strength: number): void {
        this.flinch = Math.max(this.flinch, strength);
        this.flinchSide = side;
    }

    /** On its feet again (a new run, or just out of the car). */
    reset(yaw: number): void {
        this.deadFor = this.flinch = this.kick = this.throwing = this.speed = this.crouch = this.crouchSpeed = this.air = this.squat = this.prone = this.slide = this.emoteOn = 0;
        this.emote = null;
        this.hipYaw = this.turning = this.lookYaw = 0;
        this.lastYaw = this.facing = yaw;
        this.lift.L = this.lift.R = this.lit = 0;
        this.fall = this.dropped = null;
        this.lean.set(0, 0);
    }

    /** Where the muzzle is (RENDER space) once the body has turned to face `yaw`. Null without a gun. */
    muzzle(out: THREE.Vector3, yaw: number): THREE.Vector3 | null {
        const g = this.held && this.guns.get(this.held);
        if (!g) return null;
        out.copy(g.muzzle).applyQuaternion(this.gunTurn).add(this.gunAt);
        return (this.seated ? out.applyQuaternion(this.root.quaternion) : out.applyAxisAngle(UP, yaw)).add(this.root.position);
    }

    update(dt: number, s: SoldierState): void {
        if (!this.ready || !this.root.visible) { this.lastYaw = this.facing = s.yaw; return; }
        dt = Math.min(dt, 0.1);
        this.time += dt;
        this.cloth!.emissiveIntensity = this.fill;
        this.gunYaw = 0;
        this.seated = false;
        if (this.pack) this.pack.visible = true;
        const ease = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));

        // --- Which way it faces ------------------------------------------------------
        // Where you aim, with the gun up; otherwise the way it's going. Standing, it stays as it
        // was, so you can look at it from any side.
        if (s.dead && this.deadFor === 0) this.goDown();
        const going = Math.hypot(s.vx, s.vz), facedAim = s.aiming || this.throwing > 0 || (s.stance === 'prone' && going < 0.3);
        if (!s.dead) {
            if (facedAim) this.facing = turnTo(this.facing, s.yaw, 1 - Math.exp(-C.turnToAim * dt));
            else if (going > 0.5) this.facing = turnTo(this.facing, Math.atan2(s.vx, s.vz), 1 - Math.exp(-C.turnToGo * dt));
        }
        const yaw = this.facing, sin = Math.sin(yaw), cos = Math.cos(yaw);
        // The head turns to what you're looking at, as far as a neck goes; not to a camera in front of it.
        const off = wrap(s.yaw - yaw), front = s.dead ? 0 : THREE.MathUtils.smoothstep(Math.cos(off), -0.3, 0.5);
        this.lookYaw = ease(this.lookYaw, THREE.MathUtils.clamp(off, -1.1, 1.1) * front, 9);

        // --- What it's doing ---------------------------------------------------------
        const ahead = s.vx * sin + s.vz * cos, left = s.vx * cos - s.vz * sin, fast = Math.hypot(ahead, left);
        this.speed = ease(this.speed, s.dead ? 0 : fast, 14);
        this.heading = wrap(this.heading - wrap(yaw - this.lastYaw)); // the same way over the ground, though the body turned
        if (fast > 0.4) this.heading = fast > 0.4 && this.speed < 0.6 ? Math.atan2(left, ahead) : turnTo(this.heading, Math.atan2(left, ahead), 1 - Math.exp(-14 * dt));
        // Walking backwards the hips stay facing ahead; sideways they turn into it, but not all the way.
        const back = Math.abs(this.heading) > C.backwardsFrom, into = back ? wrap(this.heading - Math.PI) : this.heading;
        this.slide = ease(this.slide, s.stance === 'slide' && !s.dead ? 1 : 0, s.stance === 'slide' ? 15 : 9);
        const slide = this.slide, under = THREE.MathUtils.smoothstep(this.speed, 0.15, 0.9), moving = under * (1 - slide); // sliding: no steps
        // Standing, the feet stay put while the chest turns, then step round after it.
        this.hipYaw = wrap(this.hipYaw - wrap(yaw - this.lastYaw) * (1 - under));
        this.lastYaw = yaw;
        if (under > 0.3) { this.hipYaw = turnTo(this.hipYaw, THREE.MathUtils.clamp(into, -C.hipTurn, C.hipTurn), 1 - Math.exp(-10 * dt)); this.turning = 0; }
        else {
            if (Math.abs(this.hipYaw) > 0.7) this.turning = 1;
            else if (Math.abs(this.hipYaw) < 0.05) this.turning = 0;
            if (this.turning) this.hipYaw = THREE.MathUtils.clamp(ease(this.hipYaw, 0, 7), -1.1, 1.1);
        }
        const armed = s.gun !== null && this.guns.has(s.gun) && !s.dead;
        const running = THREE.MathUtils.smoothstep(this.speed, 4.4, 5.8);
        this.lit = THREE.MathUtils.clamp(this.lit + (s.torch && !s.dead ? dt : -dt) / TorchConfig.drawSeconds, 0, 1);
        this.squat = ease(this.squat, s.stance === 'crouch' && !s.dead ? 1 : 0, 7);
        this.prone = ease(this.prone, s.stance === 'prone' ? 1 : 0, 4.5);
        const prone = this.prone, crawling = prone * moving;
        this.crawl = (this.crawl + this.speed / 1.1 * crawling * dt) % 1;
        // Lying down with a gun, it's always up at the shoulder.
        this.aim = ease(this.aim, s.aiming || s.reload !== null || (s.stance === 'prone' && armed) ? 1 : 0, s.aiming ? 22 : 7);
        this.run = ease(this.run, Math.max(running, slide) * (1 - this.aim), 8);
        this.armed = ease(this.armed, armed ? 1 : 0, 10);
        this.air = ease(this.air, s.grounded || s.dead ? 0 : 1, s.grounded ? 16 : 9);
        if (s.grounded && !this.wasGrounded && this.air > 0.5) this.crouchSpeed += 1.8; // landed (not just a bump in the path)
        this.wasGrounded = s.grounded;
        this.crouchSpeed += (-this.crouch * 130 - this.crouchSpeed * 17) * dt;
        this.crouch = THREE.MathUtils.clamp(this.crouch + this.crouchSpeed * dt, -0.03, 0.22);
        this.kick *= Math.exp(-15 * dt);
        this.flinch *= Math.exp(-6 * dt);
        this.throwing = Math.max(0, this.throwing - dt / C.throwSeconds);
        const blow = this.blow.update(dt);
        this.lean.x = ease(this.lean.x, THREE.MathUtils.clamp(ahead * (ahead > 0 ? C.lean : C.lean * 0.5), -0.12, 0.42), 7);
        this.lean.y = ease(this.lean.y, THREE.MathUtils.clamp(left * C.lean * 0.6, -0.12, 0.12), 7);

        const g = gait(this.speed, back || Math.abs(this.heading) > 1 ? C.shortSteps : 1);
        this.phase = (this.phase + (this.speed / g.cycle) * moving * dt + this.turning * (1 - moving) * 1.7 * dt) % 1;

        // Into an emote, and out of it again (out of one before the next begins).
        const wanted = s.dead ? null : s.emote ?? null, same = wanted !== null && wanted === this.emote;
        this.emoteOn = ease(this.emoteOn, same ? 1 : 0, 8);
        if (!same && this.emoteOn < 0.04) { this.emote = wanted; this.emoteTime = this.emoteOn = 0; }
        this.emoteTime += dt;
        const emote = this.emote ? emotePose(this.emote, this.emoteTime) : null, acting = this.emoteOn;

        // --- Hips and back -----------------------------------------------------------
        const { P } = this, tau = Math.PI * 2, swing = Math.cos((this.phase + 0.2 * g.run) * tau); // 1: left leg out in front (running, that's before it lands)
        const breath = Math.sin(this.time * 1.7) * 0.012 * (1 - moving);
        // Standing, he shifts his weight from one leg to the other now and then (less with the gun up).
        const shift = THREE.MathUtils.clamp(Math.sin(this.time * 0.42) * 2.2, -1, 1) * (1 - moving) * (1 - 0.8 * this.aim) * (1 - this.air) * (1 - 0.7 * this.squat) * (1 - prone) * (1 - slide);
        const rifle = s.gun && FootGuns[s.gun].rig === 'm4' ? this.armed : 0;
        const chestYaw = -C.rifleStance * rifle * (1 - this.run) + this.hipYaw * 0.12 + swing * moving * (0.07 + 0.17 * g.run) * (1 - 0.65 * this.aim) - shift * 0.05 + blow.twist * (1 - prone);
        const hips = P.get('hips')!.copy(this.rest.get('hips')!);
        hips.y += (-0.022 - g.drop * moving - this.crouch + g.bob * moving * Math.cos(2 * tau * (this.phase - g.stance / 2))) * (1 - prone) + breath * 0.2 - C.squat * this.squat * (1 - prone);
        hips.x += 0.032 * shift; hips.y -= 0.008 * Math.abs(shift);
        hips.x += 0.012 * moving * (1 - running) * Math.sin(this.phase * tau);
        hips.z -= 0.25 * this.lean.x * 0.3;
        hips.y = THREE.MathUtils.lerp(hips.y, C.slideHips, slide);
        const lean = THREE.MathUtils.lerp((this.lean.x + this.crouch * 1.4 + 0.1 * this.air - this.flinch * 0.1 + C.squatLean * this.squat + blow.bend) * (1 - prone), -C.slideLean * (1 - 0.5 * this.aim), slide), side = (-this.lean.y + this.flinch * this.flinchSide * 0.22) * (1 - prone);
        // Lying down, the body is tipped forward a quarter turn (see Down below), so the head and the gun
        // turn back up by as much to look ahead; the chest comes up off the ground on the elbows.
        const look = -s.pitch * front - prone * Math.PI / 2, bow = look * (0.3 + 0.7 * this.aim) * (1 - prone), see = this.lookYaw;
        const wriggle = Math.sin(this.crawl * tau) * crawling;
        this.turn('hips', lean * 0.35 + 0.02 * moving * (1 - prone), this.hipYaw * (1 - prone) - swing * moving * (0.09 + 0.07 * g.run) * (1 - prone), side * 0.4 + 0.045 * shift + 0.045 * moving * (1 - 0.4 * g.run) * Math.sin(this.phase * tau) * (1 - prone) + wriggle * 0.08);
        this.turn('spine', lean * 0.7 + bow * 0.16 + breath - 0.12 * prone, THREE.MathUtils.lerp(this.hipYaw * (1 - prone), chestYaw, 0.45) + see * 0.06, side * 0.8 - 0.02 * shift - wriggle * 0.05);
        this.turn('chest', lean + bow * 0.34 + breath + 0.05 * rifle * this.aim - 0.3 * prone, chestYaw + see * 0.15, side - 0.035 * shift - wriggle * 0.08);
        this.turn('neck', lean * (0.6 - 0.5 * slide) + look * 0.5 + 0.1 * prone, chestYaw * 0.5 + see * 0.55, side * 0.6);
        // Cheek to the stock while aiming.
        this.turn('head', lean * 0.2 * (1 - slide) + look * 0.8 + this.flinch * 0.15 - 0.2 * prone, chestYaw * 0.12 + see, side * 0.3 - 0.1 * rifle * this.aim);
        if (emote) {
            for (const b of ['hips', 'spine', 'chest', 'neck', 'head'] as const) this.Q.get(b)!.slerp(_q.setFromEuler(_e.set(...emote.turns[b], 'YXZ')), acting);
            hips.lerp(_v.set(...emote.hips), emote.down * acting);
        }
        this.place(['spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'armL', 'armR', 'thighL', 'thighR']);

        // --- Legs ----------------------------------------------------------------------
        const stand = 1 - moving;
        let sink = 0;
        const feet = {} as Record<Side, Foot & { at: THREE.Vector3; face: number; draw?: number }>;
        const stepping = moving * (1 - prone);
        for (const k of ['L', 'R'] as const) {
            const sign = k === 'L' ? 1 : -1, f = footAt(g, (this.phase + (k === 'L' ? 0 : 0.5)) % 1);
            const wide = THREE.MathUtils.lerp(0.125, g.width, moving) + 0.07 * this.squat + 0.06 * prone, hx = Math.cos(this.hipYaw), hz = -Math.sin(this.hipYaw);
            const at = new THREE.Vector3(sign * wide * hx, 0, sign * wide * hz);
            at.x += Math.sin(this.heading) * f.along * stepping;
            at.z += Math.cos(this.heading) * f.along * stepping - 0.03;
            // Standing with a rifle: one foot a little ahead (more so crouching). Shuffling round: small lifts.
            at.z += sign * (0.09 * stand * (0.4 + 0.6 * rifle) + 0.1 * this.squat) * (1 - prone);
            const shuffle = this.turning * stand * Math.max(0, Math.sin((this.phase + (k === 'L' ? 0 : 0.5)) * tau)) * 0.07 * (1 - prone);
            at.y = f.up * stepping + shuffle;
            f.pitch *= stepping;
            // Lying down: toes dug in behind; crawling, one knee and then the other drawn up beside the body.
            const draw = Math.max(0, Math.sin((this.crawl + (k === 'L' ? 0 : 0.5)) * tau)) * crawling;
            at.y += 0.42 * draw;
            at.x += sign * 0.22 * draw;
            f.pitch += (1.25 - f.pitch) * prone;
            if (back) f.pitch *= -0.5;
            // In the air: one knee up, the other leg trailing.
            at.lerp(_v.set(sign * 0.1, k === 'L' ? 0.3 : 0.12, k === 'L' ? 0.16 : -0.22), this.air);
            f.pitch = THREE.MathUtils.lerp(f.pitch, k === 'L' ? 0.35 : 0.8, this.air);
            // Sliding: the left leg out in front, heel along the ground; the right one bent, its knee up.
            if (slide > 0.001) {
                const lead = k === 'L', reach = lead ? 0.8 : 0.36, dir = this.hipYaw;
                at.lerp(_v.set(Math.sin(dir) * reach + sign * 0.17 * hx, lead ? 0.05 : 0.01, Math.cos(dir) * reach + sign * 0.17 * hz), slide);
                f.pitch = THREE.MathUtils.lerp(f.pitch, lead ? -0.95 : -0.1, slide);
            }
            // The ground under this foot: up a step or down a slope (nothing sensible there: level).
            const wx = s.x + at.x * cos + at.z * sin, wz = s.z - at.x * sin + at.z * cos;
            const step = s.grounded && prone < 0.5 ? this.groundY(wx, s.y + 0.5, wz) - s.y : 0;
            this.lift[k] = ease(this.lift[k], Math.abs(step) < C.maxStep ? step : 0, 18);
            sink = Math.min(sink, this.lift[k]);
            at.y += this.lift[k];
            feet[k] = { ...f, at, face: (this.hipYaw * 0.9 + sign * 0.12 * stand) * (1 - prone) + sign * 0.15 * prone, draw } as typeof feet[Side];
        }
        hips.y += sink;
        for (const b of ['spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'armL', 'armR', 'thighL', 'thighR'] as Bone[]) P.get(b)!.y += sink;
        for (const k of ['L', 'R'] as const) {
            const f = feet[k], face = _v.set(Math.sin(f.face), 0, Math.cos(f.face));
            // The foot rolls over its ball (heel up) or its heel (toes up).
            const pivot = f.pitch > 0 ? 0.14 : -0.05, up = C.ankle;
            const c = Math.cos(f.pitch), sn = Math.sin(f.pitch);
            const ankle = f.at.clone().addScaledVector(face, pivot - pivot * c + up * sn).add(_w.set(0, pivot * sn + up * c, 0));
            const legs = emote ? emote.legs * acting : 0, act = emote?.feet[k];
            if (act) ankle.lerp(_w.set(act.ankle[0], act.ankle[1] + this.lift[k], act.ankle[2]), legs);
            const pitch = act ? THREE.MathUtils.lerp(f.pitch, act.pitch, legs) : f.pitch;
            this.turn(`foot${k}`, pitch, f.face, 0);
            this.turn(`toe${k}`, legs > 0 ? pitch : pitch > 0 ? pitch * 0.35 * (f.down ? 0 : 1) : pitch, f.face, 0);
            const knee = _pole.set(Math.sin(f.face) + (k === 'L' ? 0.08 : -0.08) + (k === 'L' ? 1.6 : -1.6) * (f.draw ?? 0) + (k === 'L' ? 0.12 : -0.12) * this.squat, 0, Math.cos(f.face));
            if (act) knee.lerp(_w.set(...act.pole), legs);
            this.limb(`thigh${k}`, `shin${k}`, `foot${k}`, ankle, knee, FRONT);
            this.place([`toe${k}`]);
        }

        // --- Arms ----------------------------------------------------------------------
        const gun = s.gun && !s.dead ? this.guns.get(s.gun) ?? null : null;
        this.held = gun ? s.gun : null;
        this.showGun();
        if (gun) this.holdGun(gun, s, swing, moving * (1 - prone), look);
        const torch = this.torch && s.torch !== undefined ? this.torch : null, inHand = this.lit >= 0.5 && !s.dead;
        for (const k of ['L', 'R'] as const) {
            let free = this.freeHand(k, moving, running, swing, s.dead);
            if (prone > 0.01) free = blend(free, this.proneHand(k), prone);
            if (slide > 0.01) free = blend(free, this.slideHand(k), slide);
            let hand = free;
            // A long melee weapon too, unless the other hand has the flashlight.
            const twoHanded = gun && (!FootGuns[s.gun!].melee || (this.bothHands(s.gun!) && this.throwing <= 0 && prone < 0.5));
            if (gun) {
                hand = k === 'L' && !twoHanded ? free : this.gripped(gun, k); // one-handed
                if (k === 'L' && torch && inHand && twoHanded && !FootGuns[s.gun!].melee) hand = this.underGrip(hand);
                if (this.armed < 0.98) hand = blend(free, hand, this.armed);
                if (k === 'L' && s.reload !== null) hand = this.reloading(hand, s.reload);
            }
            // No gun in both hands: the flashlight held out ahead, where he looks.
            if (k === 'L' && torch && inHand && !twoHanded) hand = blend(free, this.torchHand(look, this.lookYaw, moving * (1 - prone), swing), (1 - 0.85 * running) * (1 - 0.7 * crawling));
            if (k === 'L' && this.throwing > 0) hand = this.throwingHand(hand);
            // Down to the belt for it, or to put it back.
            if (k === 'L' && torch && this.lit > 0 && this.lit < 1 && !s.dead) hand = { ...hand, at: hand.at.clone().lerp(this.beltAt(_v).clone(), Math.sin(this.lit * Math.PI) ** 0.7), curl: 0.8 };
            if (k === 'L' && torch && inHand && !twoHanded) hand.curl = Math.max(hand.curl, 0.95);
            if (emote) hand = this.emoteHand(k, emote, hand, acting);
            this.arm(k, hand);
            if (k === 'L' && torch && inHand) this.holdTorch(torch, hand, !!twoHanded && this.armed > 0.5 && s.reload === null && this.throwing <= 0);
        }
        if (this.torch) {
            this.torch.object.visible = !!torch;
            this.torch.setOn(!!torch && this.lit >= TorchConfig.on && !s.dead);
        }

        // --- Down ------------------------------------------------------------------------
        this.deadFor = s.dead ? this.deadFor + dt : 0;
        if (prone > 0.002) {
            // Lying down: the whole body tipped forward about the hips, which come down near the ground where they were.
            const tip = prone * Math.PI / 2, h = this.rest.get('hips')!.y;
            this.body.rotation.set(tip, 0, 0);
            this.body.position.set(0, THREE.MathUtils.lerp(h, C.proneHips, prone) - h * Math.cos(tip), -h * Math.sin(tip));
        } else {
            this.body.rotation.set(0, 0, 0);
            this.body.position.set(0, 0, 0);
        }
        if (s.dead) this.fallDown(s, yaw);
        if (torch && !inHand) this.wearTorch(torch);

        this.root.position.set(s.x, s.y, s.z);
        this.root.rotation.set(0, yaw, 0);
        this.apply();
        this.showFlash(dt, gun);
    }

    /** The moment he dies: which way he'll go down, and the gun leaves his hands. */
    private goDown(): void {
        this.dropped = this.held;
        this.dropTurn.copy(this.gunTurn);
        // Where its grip is: it turns about that as it falls, not about its far end.
        const grip = this.held && this.guns.get(this.held)?.right.at;
        if (grip) this.dropAt.copy(grip).applyQuaternion(this.gunTurn).add(this.gunAt);
        this.fallMirrored = Math.random() < 0.5;
        // Lying down or nearly: he just goes limp there.
        this.fall = null;
        if (!this.falls || this.prone > 0.4) return;
        const ahead = this.speed * Math.cos(this.heading);
        // Carried on the way he was going; standing, a blow throws him either way.
        this.fall = ahead > 1.5 ? (Math.random() < 0.7 ? 'forward' : 'crumple') : ahead < -1 ? 'back' : (['back', 'back', 'crumple', 'forward'] as const)[Math.floor(Math.random() * 4)];
        const carried = Math.min(0.55, this.speed * 0.07);
        this.fallDrift.set(Math.sin(this.heading), Math.cos(this.heading)).multiplyScalar(carried);
        // From a crouch, he's part of the way down already.
        this.fallFrom = this.falls.reaches(this.fall, this.P.get('hips')!.y);
    }

    /** Dead: the recorded fall takes over from the pose he was in, and he comes to rest along the ground as it lies there. */
    private fallDown(s: SoldierState, yaw: number): void {
        const { P, Q } = this, S = THREE.MathUtils.smoothstep;
        if (!this.fall || !this.falls) {
            // Lying down: the head sinks, face to the ground and to one side.
            const k = S(this.deadFor, 0, 0.5), side = this.fallMirrored ? 1 : -1;
            for (const [b, share] of [['chest', 0.4], ['neck', 0.8], ['head', 1]] as const) Q.get(b)!.slerp(_q.setFromEuler(_e.set(0, side * 0.9 * (b === 'head' ? 1 : 0.3), 0, 'YXZ')), k * share);
        } else {
            const t = this.falls.pose(this.fall, this.fallFrom + this.deadFor, this.fallMirrored);
            const k = S(this.deadFor, 0, 0.24), slid = 1 - Math.exp(-this.deadFor * 3.5);
            for (const [b, turn] of t.turns) Q.get(b as Bone)?.slerp(turn, k);
            for (const side of ['L', 'R'] as const) {
                const hand = Q.get(`hand${side}`)!, bend = side === 'L' ? -1 : 1;
                for (const [b, curl] of [['fingers', 0.35], ['tips', 0.75], ['thumb', 0.25]] as const) Q.get(`${b}${side}`)!.copy(hand).multiply(_q.setFromAxisAngle(SIDE, bend * curl));
            }
            P.get('hips')!.lerp(t.hips, k);
            // Lie along the slope: the ground ahead of him and behind, to his left and right.
            const flat = S(t.done, 0.35, 1), sin = Math.sin(yaw), cos = Math.cos(yaw), hips = P.get('hips')!;
            const x = this.fallDrift.x * slid, z = this.fallDrift.y * slid;
            const under = (dx: number, dz: number) => {
                const lx = x + hips.x + dx, lz = z + hips.z + dz, y = this.groundY(s.x + lx * cos + lz * sin, s.y + 0.6, s.z - lx * sin + lz * cos) - s.y;
                return Math.abs(y) < 1 ? y : 0;
            };
            const a = 0.6, front = under(0, a), rear = under(0, -a), left = under(a, 0), right = under(-a, 0);
            _y.set((right - left) / (2 * a), 1, (rear - front) / (2 * a)).normalize();
            this.body.quaternion.setFromUnitVectors(UP, _y).slerp(IDENTITY, 1 - flat);
            const foot = _v.set(hips.x, 0, hips.z), level = (front + rear + left + right) / 4;
            this.body.position.copy(foot).sub(_w.copy(foot).applyQuaternion(this.body.quaternion)).add(_w.set(x, level * flat, z));
        }
        // The gun falls beside him and lies flat.
        const gun = this.dropped && this.guns.get(this.dropped);
        if (!gun) return;
        if (this.prone > 0.4) return; // under his hands already
        const down = Math.min(1, this.deadFor / Math.max(0.15, Math.sqrt(2 * Math.max(0.05, this.dropAt.y) / 9.81)));
        const out = 1 - (1 - down) ** 2;
        const fwd = _v.copy(FRONT).applyQuaternion(this.dropTurn), along = Math.atan2(fwd.x, fwd.z) + 0.5 * out;
        _q2.setFromEuler(_e.set(0, along, Math.PI / 2, 'YXZ'));
        gun.object.quaternion.copy(this.dropTurn).slerp(_q2, S(down, 0, 1));
        gun.object.position.set(this.dropAt.x - 0.4 * out, THREE.MathUtils.lerp(this.dropAt.y, 0.04, down * down), this.dropAt.z + 0.05 * out).sub(_w.copy(gun.right.at).applyQuaternion(gun.object.quaternion));
    }

    private showFlash(dt: number, gun: HeldGun | null): void {
        this.flash.visible = this.flashTime > 0 && gun !== null;
        this.flashTime -= dt;
        if (!gun) return;
        this.flash.position.copy(gun.muzzle).applyQuaternion(this.gunTurn).add(this.gunAt);
        this.flash.quaternion.copy(this.gunTurn).multiply(_q.setFromAxisAngle(FRONT, this.time * 40));
    }

    // --- At the wheel ------------------------------------------------------------------------

    /**
     * Sitting in `car` (its root) with both hands on the wheel. `steer`: 1 is full left; `speed` in m/s;
     * `light`: 1 by day … 0 in the dark.
     * The pose is in the car's own space. `passenger`: in the other front seat, hands on his knees, or
     * holding a gun: to shoot he turns that way and leans out of the window.
     */
    drive(dt: number, car: THREE.Object3D, seat: DriverSeat, steer: number, speed: number, light = 1, passenger: PassengerState | null = null): void {
        if (passenger) { seat = { ...seat, x: -seat.x }; steer = 0; }
        if (!this.ready || !this.root.visible) return;
        this.cloth!.emissiveIntensity = C.cabLight * light; // a cab is so dark you'd never see him
        dt = Math.min(dt, 0.1);
        this.time += dt;
        const ease = (from: number, to: number, rate: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
        this.wheelTurn = ease(this.wheelTurn, steer, 9);
        const turn = this.wheelTurn, { P } = this, breath = Math.sin(this.time * 1.7) * 0.01;
        const side = 0.1 * turn * Math.min(1, Math.abs(speed) / 12), recline = seat.recline ?? 0.16;
        P.get('hips')!.set(seat.x, seat.y, seat.z);
        const gun = passenger?.gun ? this.guns.get(passenger.gun) ?? null : null;
        this.held = gun ? passenger!.gun : null;
        this.seated = true;
        if (this.pack) this.pack.visible = false;
        this.kick *= Math.exp(-15 * dt);
        this.blow.update(dt);
        this.throwing = Math.max(0, this.throwing - dt / C.throwSeconds);
        this.run = 0;
        this.aim = passenger ? ease(this.aim, gun && (passenger.aiming || passenger.reload !== null) ? 1 : 0, passenger.aiming ? 16 : 6) : 0;
        let pitch = 0;
        if (passenger) {
            // Where he's looking, as the car sees it.
            const c = Math.cos(passenger.pitch), out = Math.sign(seat.x), a = this.aim;
            _v.set(Math.sin(passenger.yaw) * c, Math.sin(passenger.pitch), Math.cos(passenger.yaw) * c).applyQuaternion(_q.copy(car.quaternion).invert());
            const yaw = Math.atan2(_v.x, _v.z);
            pitch = -Math.asin(THREE.MathUtils.clamp(_v.y, -1, 1));
            this.gunYaw = turnTo(this.gunYaw, yaw, 1 - Math.exp(-18 * dt));
            const chest = THREE.MathUtils.clamp(this.gunYaw, -2.5, 2.5) * a - (passenger.gun && FootGuns[passenger.gun].rig === 'm4' ? C.rifleStance : 0) * a, back = -recline * (1 - a);
            const head = THREE.MathUtils.lerp(THREE.MathUtils.clamp(yaw, -1.1, 1.1), this.gunYaw, a), bow = pitch * a;
            P.get('hips')!.add(_v.set(out * C.leanOut.hips * a, C.leanOut.up * a, 0));
            this.turn('hips', back, chest * 0.2, 0);
            this.turn('spine', back * 0.9 + breath + bow * 0.16, chest * 0.6, 0);
            this.turn('chest', back * 0.5 + breath + bow * 0.4, chest, 0);
            this.turn('neck', 0.05 + pitch * 0.5, THREE.MathUtils.lerp(head * 0.5, (chest + head) / 2, a), 0);
            this.turn('head', 0.06 + pitch * 0.8, head, 0);
            _q.setFromAxisAngle(FRONT, -out * C.leanOut.tilt * a);
            for (const [b, share] of [['spine', 0.7], ['chest', 1], ['neck', 0.7], ['head', 0.3]] as const) this.Q.get(b)!.premultiply(_q2.copy(IDENTITY).slerp(_q, share));
        } else {
            this.turn('hips', -recline, 0, side * 0.3);
            this.turn('spine', -recline * 0.9 + breath, 0, side * 0.7);
            this.turn('chest', -recline * 0.5 + breath, turn * 0.06, side);
            this.turn('neck', 0.05, turn * 0.15, side * 0.5);
            this.turn('head', 0.06, turn * 0.35, side * 0.2);
        }
        this.place(['spine', 'chest', 'neck', 'head', 'clavL', 'clavR', 'armL', 'armR', 'thighL', 'thighR']);
        if (gun) this.holdGun(gun, passenger!, 0, 0, pitch);
        for (const k of ['L', 'R'] as const) {
            const sign = k === 'L' ? 1 : -1;
            this.turn(`foot${k}`, -0.55, sign * 0.12, 0);
            this.turn(`toe${k}`, -0.55, sign * 0.12, 0);
            this.limb(`thigh${k}`, `shin${k}`, `foot${k}`, P.get('hips')!.clone().add(_v.set(sign * 0.12, seat.feet ?? -0.24, 0.66)), _pole.set(sign * 0.25, 1, 0.2), FRONT);
            this.place([`toe${k}`]);
            if (passenger) {
                const ahead = new THREE.Vector3(-sign * 0.15, -0.25, 0.95).normalize();
                let hand: Hand = gun ? this.gripped(gun, k) : {
                    at: new THREE.Vector3(seat.x + sign * 0.15, seat.y + 0.13, seat.z + 0.3), curl: 0.5, pole: new THREE.Vector3(sign * 0.6, -0.6, -0.6),
                    turn: basis(ahead, _v.set(-sign, 0, 0), new THREE.Quaternion()).multiply(basis(_v.set(sign, 0, 0), FRONT, _q).invert()),
                };
                if (gun && k === 'L' && passenger.reload !== null) hand = this.reloading(hand, passenger.reload);
                if (k === 'L' && this.throwing > 0) hand = this.throwingHand(hand);
                this.arm(k, hand);
                continue;
            }
            // Hands at ten to two, going round with the wheel (its top leans away from you).
            const a = (k === 'L' ? 0.3 : Math.PI - 0.3) - turn * 0.9, c = Math.cos(a), s = Math.sin(a), r = C.wheelRadius;
            const rim = new THREE.Vector3(seat.x + c * r, seat.wheel.y + s * r * 0.9, seat.wheel.z + s * r * 0.43);
            const along = new THREE.Vector3(-sign * 0.3, 0.3, 0.9).normalize();
            const thumb = new THREE.Vector3(-s * sign, c * 0.9 * sign, c * 0.43 * sign);
            this.arm(k, {
                at: rim.addScaledVector(along, -0.09), curl: 1.25, pole: new THREE.Vector3(sign * 0.55, -1, -0.2),
                turn: basis(along, thumb, new THREE.Quaternion()).multiply(basis(_v.set(sign, 0, 0), FRONT, _q).invert()),
            });
        }
        this.showGun();
        this.showFlash(dt, gun);
        this.body.position.set(0, 0, 0);
        this.body.rotation.set(0, 0, 0);
        this.root.position.copy(car.position);
        this.root.quaternion.copy(car.quaternion);
        this.apply();
    }

    // --- The gun ---------------------------------------------------------------------------

    /** Where the gun is: at the shoulder when aiming, low across the body otherwise, up across the chest on the run. */
    private holdGun(gun: HeldGun, s: Pick<SoldierState, 'gun' | 'reload'>, swing: number, moving: number, look: number): void {
        const pose = C.hold[FootGuns[s.gun!].melee ? (this.bothHands(s.gun!) ? 'twoHands' : 'melee') : FootGuns[s.gun!].rig], shoulder = this.P.get('armR')!, steady = 1 - 0.75 * this.aim;
        const sway = swing * moving * steady;
        const at = (p: { turn: readonly number[]; at: readonly number[] }, pitch: number, yaw = 0) => {
            const turn = new THREE.Quaternion().setFromEuler(_e.set(p.turn[0] + pitch, p.turn[1] + yaw, p.turn[2], 'YXZ'));
            // `at`: where the back of the gun goes, from the right shoulder.
            return { turn, at: new THREE.Vector3(p.at[0], p.at[1], p.at[2]).applyEuler(_e.set(pitch, yaw, 0, 'YXZ')).add(shoulder) };
        };
        const aim = at(pose.aim, look, this.gunYaw), low = at(pose.low, look * 0.35), run = at(pose.run, this.lean.x * 0.6);
        low.turn.slerp(run.turn, this.run); low.at.lerp(run.at, this.run);
        low.at.y += 0.17 * this.slide; low.at.z += 0.06 * this.slide; // clear of his knees
        low.turn.slerp(aim.turn, this.aim); low.at.lerp(aim.at, this.aim);
        low.at.x += sway * 0.02; low.at.y += Math.abs(sway) * 0.018 - 0.009 * moving;
        this.gunTurn.copy(low.turn).multiply(_q.setFromEuler(_e.set(-gun.tilt * this.kick, sway * 0.07, sway * 0.04 + (s.reload !== null ? Math.sin(Math.min(1, s.reload * 1.15) * Math.PI) * 0.35 : 0), 'YXZ')));
        const blow = this.blow.pose;
        if (blow.on > 0 && FootGuns[s.gun!].melee) {
            // Swung where he looks: the hand's way round, from the shoulder.
            const ahead = _q2.setFromEuler(_e.set(look, this.gunYaw, 0, 'YXZ'));
            low.at.lerp(_w.copy(blow.hand).applyQuaternion(ahead).add(shoulder), blow.on);
            this.gunTurn.slerp(ahead.multiply(blow.turn), blow.on);
        }
        this.gunAt.copy(low.at).addScaledVector(_v.copy(FRONT).applyQuaternion(this.gunTurn), -gun.back * this.kick).sub(_w.copy(gun.butt).applyQuaternion(this.gunTurn));
        gun.object.position.copy(this.gunAt);
        gun.object.quaternion.copy(this.gunTurn);
    }

    /** Held in both hands, with nothing else in the left one. */
    private bothHands(id: FootGunId): boolean { return FootGuns[id].swing?.left !== undefined && this.lit <= 0; }

    /**
     * Lying down, no gun in this hand: forearms on the ground ahead of the face, hands flat (in the
     * body's own frame, before it's tipped: its +Y is ahead then, +Z the ground). Crawling, they reach
     * forward one after the other.
     */
    private proneHand(k: Side): Hand {
        const sign = k === 'L' ? 1 : -1, reach = Math.max(0, Math.sin((this.crawl + (k === 'L' ? 0.5 : 0)) * Math.PI * 2)) * THREE.MathUtils.smoothstep(this.speed, 0.15, 0.9);
        const at = this.P.get(`arm${k}`)!.clone().add(_v.set(-sign * 0.1, 0.32 + 0.16 * reach, 0.24));
        const turn = basis(_v.set(-sign * 0.35, 1, 0.2), _w.set(0, 0, -1), new THREE.Quaternion()).multiply(basis(_x.set(sign, 0, 0), FRONT, _q).invert());
        return { at, turn, curl: 0.3, pole: new THREE.Vector3(sign * 0.5, -0.4, 1) };
    }

    /** Where an emote has this hand, `on` (0 … 1) of the way there from where it would be. */
    private emoteHand(k: Side, pose: EmotePose, hand: Hand, on: number): Hand {
        const sign = k === 'L' ? 1 : -1, { P } = this, mirrored = (v: readonly number[]) => new THREE.Vector3(v[0] * sign, v[1], v[2]);
        const place = (h: EmoteHand): Hand => {
            const at = h.from === 'shoulder' ? P.get(`arm${k}`)!.clone() : h.from === 'head' ? P.get('head')!.clone() : h.from === 'spine' ? P.get('chest')!.clone()
                : P.get(`shin${k}`)!.clone();
            const turn = basis(mirrored(h.fingers), mirrored(h.thumb), new THREE.Quaternion()).multiply(basis(new THREE.Vector3(sign, 0, 0), FRONT, _q).invert());
            return { at: at.add(mirrored(h.at)), turn, curl: h.curl, pole: mirrored(h.pole) };
        };
        let to = hand;
        for (const [h, share] of pose.hands[k]) if (share > 0) to = blend(to, place(h), share);
        return on < 1 ? blend(hand, to, on) : to;
    }

    /** Sliding, no gun in this hand: the right one trails on the ground behind him, the left is out for balance. */
    private slideHand(k: Side): Hand {
        const sign = k === 'L' ? 1 : -1, arm = this.P.get(`arm${k}`)!;
        const at = k === 'R' ? new THREE.Vector3(arm.x - 0.2, 0.09, arm.z - 0.14) : arm.clone().add(_v.set(0.24, -0.12, 0.32));
        const along = k === 'R' ? _v.set(-0.45, -0.25, -0.8) : _v.set(0.35, 0.1, 0.9);
        const turn = basis(along, k === 'R' ? _w.set(1, 0, -0.5) : _w.set(-0.4, 0.9, 0), new THREE.Quaternion()).multiply(basis(_x.set(sign, 0, 0), FRONT, _q).invert());
        return { at, turn, curl: 0.25, pole: new THREE.Vector3(sign * 0.5, 0.1, -1) };
    }

    private gripped(gun: HeldGun, k: Side): Hand {
        const grip: Grip = k === 'L' ? gun.left : gun.right, sign = k === 'L' ? 1 : -1;
        // Lying down the elbows go to the ground (the body's +Z then).
        const pole = new THREE.Vector3(sign * (k === 'R' ? 0.75 : 0.35), -1, -0.15).applyAxisAngle(UP, this.gunYaw * this.aim).lerp(_v.set(sign * 0.55, -0.45, 1), this.prone);
        const at = grip.at.clone().applyQuaternion(this.gunTurn).add(this.gunAt), held = this.gunTurn.clone();
        if (grip.hold) {
            // A handle turns in the fist, so the hand stays in line with the arm; where the wrist is moves the elbow a little, so twice.
            const hold = grip.hold.clone().applyQuaternion(this.gunTurn).add(this.gunAt), fore = new THREE.Vector3();
            for (let i = 0; i < 3; i++) {
                this.limb(`arm${k}`, `fore${k}`, `hand${k}`, at, pole, BACK);
                fore.copy(hold).sub(this.P.get(`fore${k}`)!).normalize();
                grasp(grip.along, REST_TIP as THREE.Vector3, this.gunTurn, fore, held);
                at.copy(grip.at).sub(grip.hold).applyQuaternion(held).add(hold);
            }
        }
        const turn = basis(_v.copy(grip.along).applyQuaternion(held), _w.copy(grip.thumb).applyQuaternion(held), new THREE.Quaternion()).multiply(basis(_v.set(sign, 0, 0), FRONT, _q).invert());
        return { at, turn, curl: grip.curl, pole };
    }

    /**
     * The gun and the flashlight in one hand: the left hand stays under the foregrip, a little lower
     * and closed round the flashlight, which lies along the barrel underneath (one beam, where it points).
     */
    private underGrip(hand: Hand): Hand {
        const down = _v.set(0, -1, 0).applyQuaternion(this.gunTurn);
        return { ...hand, at: hand.at.clone().addScaledVector(down, 0.035), curl: 0.95 };
    }

    /** Only the flashlight: held out in front of the chest, pointing where he looks, a little sway as he walks. */
    private torchHand(look: number, see: number, moving: number, swing: number): Hand {
        const aim = new THREE.Quaternion().setFromEuler(_e.set(look + swing * moving * 0.04, see + 0.06, 0, 'YXZ'));
        const fwd = _v.copy(FRONT).applyQuaternion(aim);
        const at = this.P.get('armL')!.clone().add(_pole.set(-0.06, -0.27, 0).applyQuaternion(aim)).addScaledVector(fwd, 0.36);
        // Fist round the flashlight: fingers wrapped in toward his right and under, index ahead along the beam
        // (a hand's frame, like a grip's: x along the fingers, z from the little finger to the index).
        const fingers = _w.set(-0.8, -0.6, 0).applyQuaternion(aim);
        const turn = basis(fingers, fwd, new THREE.Quaternion()).multiply(basis(_v.set(1, 0, 0), FRONT, _q).invert());
        return { at, turn, curl: 0.95, pole: new THREE.Vector3(0.3, -1, -0.5) };
    }

    /** Where the flashlight hangs: at the front of his left hip. */
    private beltAt(out: THREE.Vector3): THREE.Vector3 {
        return out.set(...C.beltTorch).applyQuaternion(this.Q.get('hips')!).add(this.P.get('hips')!);
    }

    /** On the belt, lens down along his thigh; it swings out a little as the leg comes up. */
    private wearTorch(t: Flashlight): void {
        this.beltAt(t.object.position);
        t.object.quaternion.copy(this.Q.get('hips')!).slerp(this.Q.get('thighL')!, 0.45).multiply(_q.setFromEuler(_e.set(Math.PI / 2 - 0.12, 0.55, 0, 'YXZ')));
    }

    /** The flashlight into the left hand: along the gun when it's under the foregrip, else along the hand's aim. */
    private holdTorch(t: Flashlight, hand: Hand, alongGun: boolean): void {
        if (alongGun) this.torchTurn.copy(this.gunTurn);
        else {
            // Along the hand's index side (its z), kept upright.
            const fwd = _v.copy(FRONT).applyQuaternion(hand.turn), side = _w.crossVectors(UP, fwd).normalize();
            this.torchTurn.setFromRotationMatrix(_m.makeBasis(side, _x.crossVectors(fwd, side), fwd));
        }
        if (alongGun) this.torchAt.copy(hand.at).add(_v.set(0, -0.025, 0.045).applyQuaternion(this.torchTurn));
        // In the fist: out along the fingers from the wrist.
        else this.torchAt.copy(hand.at).add(_v.set(1, 0, 0).applyQuaternion(hand.turn).multiplyScalar(0.035)).addScaledVector(_w.set(0, -1, 0), 0.01);
        t.object.position.copy(this.torchAt);
        t.object.quaternion.copy(this.torchTurn);
    }

    /** Reloading: the left hand goes down to the belt for a magazine, up to the gun with it, and back to where it was. */
    private reloading(hand: Hand, t: number): Hand {
        const belt = this.P.get('hips')!.clone().add(_v.set(0.17, 0.03, 0.14)), gun = this.held && this.guns.get(this.held);
        if (!gun) return hand;
        const well = gun.magazine.clone().applyQuaternion(this.gunTurn).add(this.gunAt);
        const S = THREE.MathUtils.smoothstep, at = hand.at.clone();
        at.lerp(well, S(t, 0.05, 0.18)).lerp(belt, S(t, 0.25, 0.42)).lerp(well, S(t, 0.5, 0.68)).lerp(hand.at, S(t, 0.82, 0.96));
        return { ...hand, at, curl: 0.8 };
    }

    // --- Empty hands -------------------------------------------------------------------------

    /** An arm swinging at the side, the other way from the leg; elbows bent and fists closed on the run. */
    private freeHand(k: Side, moving: number, running: number, swing: number, dead: boolean): Hand {
        const sign = k === 'L' ? 1 : -1, hard = THREE.MathUtils.clamp((this.speed - 1.6) / 5.5, 0, 1);
        const s = -swing * sign * moving, reach = 0.1 + 0.14 * moving + 0.5 * hard;
        const fwd = s * reach + 0.04 - 0.12 * hard, bend = 0.22 + 0.3 * moving + 1.15 * hard + s * 0.25 * hard + 0.4 * this.air;
        const out = 0.15 + 0.06 * hard + 0.35 * this.air + (dead ? 0.8 : 0), arm = this.P.get(`arm${k}`)!, chest = this.Q.get('chest')!;
        const upper = new THREE.Vector3(sign * Math.sin(out), -Math.cos(out) * Math.cos(fwd), Math.sin(fwd));
        const lower = new THREE.Vector3(sign * Math.sin(out) * (0.5 - 1.3 * hard * Math.max(0, 0.4 + s)), -Math.cos(fwd + bend), Math.sin(fwd + bend)).normalize();
        const twist = _q.copy(chest).slerp(IDENTITY, 0.35);
        upper.applyQuaternion(twist); lower.applyQuaternion(twist);
        const at = arm.clone().addScaledVector(upper, C.upperArm).addScaledVector(lower, C.foreArm);
        // Thumbs ahead, palms in.
        const thumb = new THREE.Vector3(-sign * 0.25, 0.9 * Math.sin(fwd + bend), Math.cos(fwd + bend) + 0.2).applyQuaternion(twist);
        const turn = basis(lower, thumb, new THREE.Quaternion()).multiply(basis(_v.set(sign, 0, 0), FRONT, new THREE.Quaternion()).invert());
        return { at, turn, curl: 0.35 + 0.75 * Math.max(running, hard), pole: new THREE.Vector3(sign * 0.25, -0.1, -1).applyQuaternion(twist) };
    }

    /** The left arm draws back over the shoulder and throws. */
    private throwingHand(hand: Hand): Hand {
        const t = 1 - this.throwing, arm = this.P.get('armL')!, S = THREE.MathUtils.smoothstep;
        const back = arm.clone().add(_v.set(0.16, 0.3, -0.2)), out = arm.clone().add(_v.set(-0.02, 0.18, 0.5));
        const at = hand.at.clone().lerp(back, S(t, 0, 0.3)).lerp(out, S(t, 0.35, 0.55)).lerp(hand.at, S(t, 0.65, 1));
        return { ...hand, at, curl: t < 0.5 ? 0.8 : 0.2 };
    }

    // --- Joints ----------------------------------------------------------------------------------

    private turn(b: Bone, x: number, y: number, z: number): void { this.Q.get(b)!.setFromEuler(_e.set(x, y, z, 'YXZ')); }

    /** Arm, hand and fingers into place. */
    private arm(k: Side, hand: Hand): void {
        this.limb(`arm${k}`, `fore${k}`, `hand${k}`, hand.at, hand.pole, BACK);
        this.twist(k, hand.turn);
        const sgn = k === 'L' ? -1 : 1;
        for (const [b, bend] of [['fingers', hand.curl], ['tips', hand.curl * 1.9], ['thumb', hand.curl * 0.5]] as const) this.Q.get(`${b}${k}`)!.copy(hand.turn).multiply(_q.setFromAxisAngle(SIDE, sgn * bend));
    }

    /** The pose, onto the model's bones. */
    private apply(): void {
        for (const { name, parent } of this.order) {
            const b = this.bones.get(name)!;
            b.quaternion.copy(this.Q.get(name)!);
            if (parent) b.quaternion.premultiply(_q.copy(this.Q.get(parent)!).invert());
            else b.position.copy(this.P.get(name)!);
        }
    }

    /** Put joints where their parents (already turned and placed) leave them. */
    private place(names: Bone[]): void {
        for (const n of names) {
            const parent = this.order.find((o) => o.name === n)!.parent!;
            if (n.startsWith('clav')) this.Q.get(n)!.copy(this.Q.get('chest')!);
            this.P.get(n)!.copy(this.rest.get(n)!).applyQuaternion(this.Q.get(parent)!).add(this.P.get(parent)!);
        }
    }

    /** Two bones reaching for `target`, the middle joint towards `pole`. `bends`: the way that joint points at rest. */
    private limb(upper: Bone, lower: Bone, end: Bone, target: THREE.Vector3, pole: THREE.Vector3, bends: THREE.Vector3): void {
        const from = this.P.get(upper)!, r1 = this.rest.get(lower)!, r2 = this.rest.get(end)!, a = r1.length(), b = r2.length();
        const to = target.clone().sub(from), d = THREE.MathUtils.clamp(to.length(), Math.abs(a - b) + 0.02, (a + b) * 0.998);
        to.normalize();
        const out = pole.clone().addScaledVector(to, -pole.dot(to)).normalize();
        const k = (a * a + d * d - b * b) / (2 * a * d), bend = Math.sqrt(Math.max(0, 1 - k * k));
        const middle = from.clone().addScaledVector(to, a * k).addScaledVector(out, a * bend), tip = from.clone().addScaledVector(to, d);
        const set = (bone: Bone, rest: THREE.Vector3, dir: THREE.Vector3) => this.Q.get(bone)!.copy(basis(dir, out, _q).multiply(basis(rest, bends, _q2).invert()));
        set(upper, r1, middle.clone().sub(from));
        set(lower, r2, tip.clone().sub(middle));
        this.P.get(lower)!.copy(middle);
        this.P.get(end)!.copy(tip);
    }

    /** The hand's turn; the forearm goes half way round with it, as real ones do. */
    private twist(k: Side, turn: THREE.Quaternion): void {
        const fore = this.Q.get(`fore${k}`)!, rest = _v.copy(this.rest.get(`hand${k}`)!).normalize(), along = rest.clone().applyQuaternion(fore);
        const a = FRONT.clone().applyQuaternion(fore), b = FRONT.clone().applyQuaternion(turn);
        for (const v of [a, b]) v.addScaledVector(along, -v.dot(along)).normalize();
        const angle = Math.atan2(along.dot(_w.crossVectors(a, b)), a.dot(b));
        if (Number.isFinite(angle)) fore.premultiply(_q.setFromAxisAngle(along, THREE.MathUtils.clamp(angle, -2.2, 2.2) * 0.55));
        this.Q.get(`hand${k}`)!.copy(turn);
    }
}

/** Where a hand goes, how it's turned, how closed it is, and which way its elbow points. */
interface Hand { at: THREE.Vector3; turn: THREE.Quaternion; curl: number; pole: THREE.Vector3 }

function blend(a: Hand, b: Hand, t: number): Hand {
    return { at: a.at.clone().lerp(b.at, t), turn: a.turn.clone().slerp(b.turn, t), curl: a.curl + (b.curl - a.curl) * t, pole: a.pole.clone().lerp(b.pole, t) };
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const turnTo = (from: number, to: number, k: number) => wrap(from + wrap(to - from) * k);

/** The turn that takes +X to `along` and +Y as near to `side` as it can be. */
function basis(along: THREE.Vector3, side: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
    _x.copy(along).normalize();
    _y.copy(side).addScaledVector(_x, -side.dot(_x)).normalize();
    return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z.crossVectors(_x, _y)));
}

const UP = new THREE.Vector3(0, 1, 0);
const FRONT = new THREE.Vector3(0, 0, 1);
const BACK = new THREE.Vector3(0, 0, -1);
const SIDE = new THREE.Vector3(0, 0, 1); // fingers bend about this
const IDENTITY = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _x = new THREE.Vector3();
const _y = new THREE.Vector3();
const _z = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _e = new THREE.Euler();

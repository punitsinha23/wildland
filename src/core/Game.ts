import * as THREE from 'three';
import alea from 'alea';
import { Time } from '@/core/Time';
import { Debug } from '@/core/Debug';
import { WeaponTest } from '@/ui/WeaponTest';
import { Sky } from '@/environment/Sky';
import { PhysicsWorld, type RayHit } from '@/physics/PhysicsWorld';
import { World } from '@/world/World';
import { TunnelEntrances } from '@/world/TunnelEntrances';
import { MountainTunnels } from '@/world/MountainTunnels';
import { isTouchDevice, keyLabel, type ControlState, type InputManager } from '@/input/InputManager';
import { VehicleController } from '@/vehicle/VehicleController';
import { CrashMeter } from '@/vehicle/CrashMeter';
import { Vehicle } from '@/vehicle/Vehicle';
import { FollowCamera } from '@/camera/FollowCamera';
import { VehicleConfig } from '@/config/VehicleConfig';
import { activateVehicle, vehicleConfig, vehicleDef, type VehicleDef } from '@/config/Vehicles';
import { VEHICLE_IDS, type VehicleId } from '@/config/VehicleIds';
import { loadVehicleModel, type LoadedVehicleModel } from '@/vehicle/VehicleModel';
import { WorldConfig } from '@/config/WorldConfig';
import type { AudioManager } from '@/audio/AudioManager';
import { FlipPrompt } from '@/ui/FlipPrompt';
import { HUD, type HudPrompt, type HudState } from '@/ui/HUD';
import { LINE_COOLDOWN, SurvivorLines, type SurvivorMoment } from '@/config/SurvivorLines';
import { TouchControls } from '@/ui/TouchControls';
import { DayNight, DAWN, NIGHTFALL } from '@/environment/DayNight';
import { TESTING } from '@/config/Testing';
import { Vegetation } from '@/world/Vegetation';
import { Grass } from '@/world/Grass';
import { GroundPlants } from '@/world/GroundPlants';
import { ownCarSpot } from '@/world/CarPlacement';
import { StreetDetails } from '@/world/StreetDetails';
import { TownFires } from '@/world/TownFires';
import { Water } from '@/world/Water';
import { Dust } from '@/vehicle/Dust';
import { PostProcessing } from '@/render/PostProcessing';
import { Birds } from '@/environment/Birds';
import type { VegetationAsset } from '@/world/VegetationAssets';
import { WorldProps } from '@/world/WorldProps';
import { CameraModeNames, CameraModes, AutoQuality, saveSettings, type CameraMode, type PlayerSettings } from '@/config/Settings';
import { runXp } from '@/gameplay/career/Career';
import { addDriving, newRunStats, type RunStats } from '@/gameplay/run/RunStats';
import { GameplayConfig } from '@/config/GameplayConfig';
import { PickupField } from '@/gameplay/pickups/PickupField';
import { applyDamage, burnFuel, crashDamage, crashInjury, refill } from '@/gameplay/run/Survival';
import { RespawnConfig, respawnSpot } from '@/gameplay/revive/Respawn';
import { Battle, BattleConfig } from '@/gameplay/battle/Battle';
import { outside, Zone, ZoneConfig, type ZoneState } from '@/gameplay/battle/Zone';
import { ZoneWall } from '@/gameplay/battle/ZoneWall';
import { blastDamage, killCredit, PvpConfig, ramDamage, ramming, type LastHit } from '@/gameplay/battle/Pvp';
import { RemotePlayer, seatOf, type Ride } from '@/net/RemotePlayer';
import { baseValue } from '@/gameplay/career/Progression';
import { difficulty, toDifficultyLevel, type DifficultyLevel } from '@/gameplay/run/Difficulty';
import { Weather } from '@/environment/Weather';
import { Wind, WIND_WAY } from '@/environment/Wind';
import { WindLeaves } from '@/environment/WindLeaves';
import { BreathMist } from '@/onfoot/BreathMist';
import { COLLAPSE, EMOTES, emoteStride, type EmoteId } from '@/onfoot/Emotes';
import { EmoteMenu } from '@/ui/EmoteMenu';
import { Rain } from '@/environment/Rain';
import { Tips, type TipId } from '@/config/Tips';
import type { RunSnapshot } from '@/gameplay/run/SaveGame';
import { EventBus, type GameEvents } from '@/gameplay/run/Events';
import { ammoOfPickup, ammoOrGun, isAmmoPickup, type PickupType } from '@/gameplay/pickups/PickupPlacement';
import { AMMO_TYPES, Ammo, ammoCss, type AmmoType } from '@/config/Ammo';
import type { ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import { ZombieManager, emptyReport, type ZombieContext, type ZombieReport, type ZombieTarget, type ZombieType } from '@/gameplay/zombies/ZombieManager';
import { RivalManager, rivalLoot, type Rival } from '@/gameplay/rivals/RivalManager';
import { RivalCars } from '@/gameplay/rivals/RivalCars';
import { boxDistance, carBox, FoundCars, isDead, type ParkedCar } from '@/gameplay/pickups/FoundCars';
import { FoundCarConfig } from '@/config/FoundCarConfig';
import { RivalConfig } from '@/config/RivalConfig';
import { Explosions } from '@/gameplay/weapons/Explosions';
import { Weapons } from '@/gameplay/weapons/Weapons';
import { weaponDef, type WeaponId } from '@/config/WeaponDefs';
import { propMaterial, type Props } from '@/gameplay/props/Props';
import { Houses, type Obstacle } from '@/world/Houses';
import { loadBuildings } from '@/world/BuildingAssets';
import { ColonyBuildings, TownBuildings } from '@/world/TownBuildings';
import { Lamps } from '@/world/Lamps';
import { clearSpots, townTowerSpots, Watchtowers } from '@/world/Watchtowers';
import { TreeField } from '@/world/TreeField';
import { BloodFX } from '@/gameplay/zombies/BloodFX';
import { Baits, boneGeometry, boneMaterial } from '@/gameplay/zombies/Baits';
import { warming } from '@/render/Instances';
import { SeveredParts, type LoosePart } from '@/gameplay/zombies/SeveredParts';
import { applyHordeForces, type HordeContact } from '@/gameplay/zombies/HordePhysics';
import { NetPlay } from '@/net/NetPlay';
import { FOOT_COUNT, type FootState, type GameMode, type GameMsg, readTrade, type CarTrade } from '@/net/Protocol';
import type { NetSession } from '@/net/NetSession';
import type { MeleeWeapon } from '@/config/MeleeConfig';
import { swingSeconds } from '@/onfoot/MeleeMoves';
import { FOOT_GUN_IDS, FOUND_GUN_IDS, isLooseGun, isMelee, type ZombieHit, FootGuns, isFoundGun, OnFootConfig, type FootGun, type FootGunId, type FoundGunId, type LooseGunId } from '@/config/OnFootConfig';
import { Firearms, type Reserve } from '@/onfoot/Firearms';
import { Bag, type Carrying } from '@/gameplay/bag/Bag';
import { BagScreen } from '@/ui/BagScreen';
import { Hands, flashTexture } from '@/onfoot/Hands';
import { LookControls } from '@/onfoot/LookControls';
import { Stamina } from '@/onfoot/Stamina';
import { Breath } from '@/onfoot/Breath';
import { NearDeath } from '@/onfoot/NearDeath';
import { FreeLook } from '@/onfoot/FreeLook';
import { TorchBeam, TorchConfig, torchLight } from '@/onfoot/TorchBeam';
import { Walker, type Stance } from '@/onfoot/Walker';
import { HeadMotion } from '@/onfoot/HeadMotion';
import { ShoulderCam } from '@/onfoot/ShoulderCam';
import { Soldier } from '@/onfoot/Soldier';
import { SoldierConfig } from '@/config/SoldierConfig';
import type { MatchInfo } from '@/net/Protocol';

/**
 * What the simulation is doing:
 * - menu:     the world is alive behind the main menu (wind, birds), the car is parked and
 *             the camera slowly circles it; no physics, the clock doesn't move
 * - loading:  terrain streams in and the scene renders (behind the loading screen); the car is frozen
 * - playing:  everything runs
 * - paused / gameOver: the frame keeps rendering, but physics, the clock and sound are frozen
 */
/** How far the tyres keep printing blood after a kill. */
const BLOODY_TIRE_METRES = 30;
const _screen = new THREE.Vector3();
const _from = new THREE.Vector3();
const _to = new THREE.Vector3();
const _breath = new THREE.Vector3(), _breathWay = new THREE.Vector3(), _gust = new THREE.Vector3();
const _filmAt = new THREE.Vector3(), _filmAim = new THREE.Vector3(), _filmWay = new THREE.Vector3();
const _torchDir = new THREE.Vector3(), _torchAim = new THREE.Vector3();
const _impact = new THREE.Vector3();
const UP_NORMAL = { x: 0, y: 1, z: 0 };
const DOWN = { x: 0, y: -1, z: 0 };
/** Multiplayer: start spots by seat, metres to the side of the spawn point (cars side by side). */
const SEAT_OFFSETS = [0, 6, -6, 12];
/** The battle zone's colour on the HUD. */
const ZONE_BLUE = '#5ab4ff';

/**
 * `wrecked`: co-op, dead for a few seconds before coming back (the match goes on).
 * `spectating`: out of a battle, watching the others until it's won.
 */
export type RunState = 'menu' | 'loading' | 'playing' | 'paused' | 'wrecked' | 'spectating' | 'gameOver';

export interface GameOptions {
    seed: string;
    settings: PlayerSettings;
    input: InputManager;
    audio?: AudioManager;
    vehicleModel?: THREE.Group;
    vegetationAssets?: VegetationAsset[];
    environmentModels?: Record<string, THREE.Group>;
    zombieAssets?: Partial<Record<ZombieType, ZombieAsset>>;
    props?: Props;
    /** Which vehicle `vehicleModel` is (for saves). */
    vehicleId?: VehicleId;
    weaponId?: WeaponId;
}

/** Items that go in the inventory (keys 1 / 2). */
type Carried = 'fuel' | 'repair';

/** Owns the world, the car and every per-frame system, and runs the main loop. */
export class Game {
    private renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    private scene = new THREE.Scene();
    private camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.1, 2000);
    private time = new Time();
    private debug = new Debug();
    /** Test mode: on from the start on the developer's computer; in the published game only with F3. */
    private testMode = false;
    private weaponTest = new WeaponTest({ pick: (id) => this.tryWeapon(id), toggle: () => this.toggleWeaponTest() });
    /** Twelve boxes: the guns, grenades, cans and kits carried (Tab). */
    private bag = new Bag();
    private bagScreen = new BagScreen({ use: (i) => this.useBagBox(i), drop: (i) => this.dropBagBox(i), swap: (a, b) => this.bag.swap(a, b), melee: (id) => this.takeInHand(id), dropMelee: (id) => this.dropMelee(id), close: () => this.closeBag() });
    /** Things just dropped from the bag: not picked up again until you've walked away from them. */
    /** The weapon at your feet there's no room for (as many carried as you can), and the one to leave for it. */
    private offer: { take: LooseGunId; leave: LooseGunId } | null = null;
    /** Swapped for: it goes straight in your hands. */
    private swapped: LooseGunId | null = null;
    private leftBehind: { id: string; x: number; z: number }[] = [];
    private bagFullWarned = 0;

    private physics = new PhysicsWorld(this.time.fixedDt);
    private world: World;
    private tunnels: TunnelEntrances;
    /** Tunnels bored through the mountains (separate from the road-cut portals above). */
    private mountainTunnels: MountainTunnels;
    private sky: Sky;
    private input: InputManager;
    private controller = new VehicleController(VehicleConfig);
    private vehicle: Vehicle;
    private followCam: FollowCamera;
    private audio?: AudioManager;
    private flipPrompt = new FlipPrompt(() => this.resetVehicle());
    /**
     * A fuel can being poured in: takes GameplayConfig.pickups.refuelSeconds, fuel goes in bit
     * by bit, and the truck is held still meanwhile (engine off, brakes on). null = not refuelling.
     */
    private refuel: { left: number; rate: number; added: number; auto: boolean } | null = null;
    /** The emote you're doing: for how long, and whether you've let go of the keys you were walking with (then any key ends it). */
    private emote: { id: EmoteId; time: number; free: boolean; looked: boolean } | null = null;
    /** How far the camera has gone over to showing an emote, and down after him (0 … 1 each). */
    private emoteView = new THREE.Vector2();
    /** The exhausted emote is filmed: from which side of him (−1, 1), and how far you've moved the mouse since (px): enough, and the view is yours. */
    private film = { side: 1, nudged: 0 };
    private emoteMenu = new EmoteMenu((id) => this.startEmote(id));
    /** Rain showers: the schedule and light tint (Weather) and the streaks (Rain). */
    private weather = new Weather();
    private rain = new Rain(isTouchDevice() ? 4000 : 8000); // many faint drops look like rain; a few bright ones look like sticks
    /** The storm's wind, the leaves it carries, how cold you feel (0..1) and your breath in the cold. */
    private wind = new Wind();
    private leaves = new WindLeaves(isTouchDevice() ? 140 : 380);
    private chill = 0;
    private mist = new BreathMist();
    /** Draw calls and triangles of the last rendered frame, for the F3 readout. */
    private lastDraw = { calls: 0, triangles: 0 };
    /** Lakes and sound: water-sound level (0..1), and whether the truck is in the water. */
    private nearWater = 0;
    private inWater = false;
    private splashTimer = 0;
    /** Frame-rate sampling for auto graphics (autoQuality). */
    private tuner = new AutoQuality();
    private perf = { last: performance.now(), frames: 0, time: 0, grace: 3 };
    /** On-screen buttons, on phones and tablets only. */
    private touch: TouchControls | null = null;
    /** Looking through the 2× scope (on foot), and how far it's up to the eye, 0 … 1. */
    private scoping = false;
    private scope = 0;
    /** Mouse-wheel notches of scope zoom (0 = the optic's own), the value shown as it eases there, and for which gun. */
    private scopeStep = 0;
    private scopeStepShown = 0;
    private scopeGun = '';
    /** When the wheel last switched gun (real seconds), so one flick of a trackpad switches once. */
    private wheelSwitchAt = -1;
    /** Seconds its button has been held. */
    private scopeHeld = 0;
    private settings: PlayerSettings;
    private dayNight: DayNight;
    private vegetation?: Vegetation;
    private worldProps?: WorldProps;
    /** Tree trunks near the truck, so zombies walk around them instead of through them. */
    private treeField?: TreeField;
    private grass?: Grass;
    private plants?: GroundPlants;
    private streets?: StreetDetails;
    private fires?: TownFires;
    /** Standing in the heat of a fire, on foot. */
    private burning = false;
    private water?: Water;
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
    private rivals: RivalManager;
    /** Car models by id, for rivals and for the empty cars standing about. */
    private cars: RivalCars;
    /** Empty cars to find and drive off (single-player). */
    private found: FoundCars;
    /** Single-player: our car took all it can. It won't start again: get out and find another. */
    private broken = false;
    /** The car being driven is a copy that shares its model with parked ones: don't free it. */
    private sharedModel = false;
    /** Co-op: whose passenger we are (player id); `walker` is then the person in the seat. */
    private riding: number | null = null;
    private rideWrecked = false;
    /** Which way that car faced last frame: our view turns with it. Null: just got in. */
    private rideYaw: number | null = null;
    /** Cars traded with friends so far, and until when (real s) we're waiting for one's answer. */
    private trades = 0;
    private askedUntil = 0;
    /** Harm in our car since our passenger last heard of it, and seconds until they do. */
    private cabinHarm = 0;
    private cabinTimer = 0;
    private smokeTimer = 0;
    /** Told the player (once) that they're out of fuel but not out of the game. */
    private strandedTold = false;
    private blood: BloodFX;
    /** Arms, legs and heads that have come off. */
    private severed: SeveredParts;
    private explosions: Explosions;
    private houses?: Houses;
    /** The town's buildings (along its streets, where you spawn); loaded in the background. */
    private town?: TownBuildings;
    /** Street lamps on the power poles, and lamps on some of the houses. */
    private lamps: Lamps;
    /** Two at each end of the town and of every colony: climb up, shut the door. */
    private towers?: Watchtowers;
    private colonies?: ColonyBuildings;
    /** The cars the player owns (set by the app): the only models found standing about in the world. */
    ownedVehicles: () => readonly VehicleId[] = () => [VEHICLE_IDS[0]];
    /** True while an opaque screen (the main menu's painting) hides the world: it is then drawn only now and then. */
    worldCovered: () => boolean = () => false;
    /** Houses and town buildings together, for the zombies to keep out of (refilled every frame). */
    private obstacles: Obstacle[] = [];
    private weapons: Weapons;
    /** What the zombies need to know this frame (rebuilt every frame, reused for shots and blasts). */
    private zctx!: ZombieContext;
    private aimTarget = new THREE.Vector3();
    private aimHandle = -1;
    private reticle: { x: number; y: number } | null = null;
    /** Zombie claw damage builds up here and flashes the screen in bigger steps. */
    private clawDamage = 0;
    /** Metres of bloody tyre tracks left after running something over, and distance since the last mark. */
    private bloodyTires = 0;
    /** Zombies touching the truck (from the last zombie update), pushed on it every physics step. */
    private horde: HordeContact[] = [];
    private hordeWarned = 0;
    /** The next time play starts is a new run (show the opening banner). */
    private freshRun = true;
    /** Daylight last frame, to notice dusk and dawn. */
    private lastDaylight = 1;
    /** Kills when the current night began; -1 while it's day. For the night goal and the dawn summary. */
    private killsAtDusk = -1;
    /** When (run seconds) the survivor last spoke about each moment. */
    private spoke: Partial<Record<SurvivorMoment, number>> = {};
    private wasHurt = false;
    /** Zombies around you for the map (see ZombieManager.blips); reused. */
    private blips: number[] = [];
    private tireMark = 0;
    /** Developer cheats (debug panel). */
    private cheats = { infiniteFuel: false, invincible: false };
    // Run-end and warning timers (seconds).
    private emptyTime = 0;
    private stalledTime = 0;
    private warnTimer = 0;
    private guideTimer = 0;
    private lowWarned = false;
    private guide: { x: number; z: number; icon: 'fuel' | 'car' } | null = null;

    // Spawn point in WORLD coordinates (stable across origin shifts) for restarts.
    private spawnWX: number;
    private spawnWZ: number;
    // Car position last frame in world coordinates, for the distance counter.
    private lastWX = 0;
    private lastWZ = 0;
    // Impact detection: landings and crashes.
    private crashes = new CrashMeter();
    /** The damage already taken for the crash being measured (0..1). */
    private charged = 0;
    /** Last measured crash, for the F3 readout (speed lost in m/s, health lost 0..1). */
    private lastHit = { crash: 0, landing: 0, damage: 0 };
    private graphicsKey = '';
    private bearingDir = new THREE.Vector3();
    private loadingFrames = 0;
    private warmedUp = false;
    /** Showcase camera angle around the parked car (menu). */
    private showcaseAngle = 2.4;
    private showcaseLook = new THREE.Vector3();
    private showcaseRight = new THREE.Vector3();
    /** Seeded PRNG for zombie coin/item drops so drops match the world seed. */
    private dropRng: () => number;
    readonly seed: string;
    /** The vehicle currently built (save files and the garage both need it). */
    private _vehicleId: VehicleId;
    /** Multiplayer (null = single-player): friends' cars, clock and weather from the host. */
    private net: NetPlay | null = null;
    /** Multiplayer seat: where on the start line this player spawns. */
    private spawnSeat = 0;
    /** Multiplayer host: friends' cars for the zombies this frame, and their player ids (same order). */
    private netTargets: ZombieTarget[] = [];
    private netTargetIds: number[] = [];
    /** Multiplayer, while dead: seconds until we're back, and the last whole second shown. */
    /** Seconds left of the just-respawned shield (nothing hurts us, zombies don't see us). */
    private shieldTime = 0;
    /** PvP: the last player who hurt us (for the kill credit), and per-player ram cooldowns. */
    private lastAttack: LastHit | null = null;
    /** Battle mode: who's still in (every player keeps the same book), and whether it's been called. */
    private battle: Battle | null = null;
    private battleOver = false;
    /** Out of a battle: the player we're watching. */
    private watching = -1;
    /** Battle: the shrinking circle, when its clock started (performance.now ms), and how it stands now. */
    private zone: Zone | null = null;
    private zoneStart: number | null = null;
    private zoneState: ZoneState | null = null;
    private zoneWall: ZoneWall | null = null;
    /** Phase and shrinking/waiting last frame, for the announcements. */
    private zoneStep = '';
    /** Zone damage not yet shown (flash, sound), and when it last hurt us (real s), to blame it for the end. */
    private zoneBite = 0;
    private zoneHurtAt = -Infinity;
    /** The hand gun / melee weapon picked in the armory: every new run and match starts with it. */
    startGun: FoundGunId | null = null;
    /** Shots fired and grenades thrown this match: sent with our car, so in a battle a shot gives us away. */
    private shotsFired = 0;
    /** Multiplayer: we were running the world last frame (to notice becoming host mid-match). */
    private wasHost = false;
    /** Where this match starts (WORLD), when not the world's own spawn: a saved co-op world carried on. */
    private matchSpawn: { x: number; z: number } | null = null;
    private ramCooldown = new Map<number, number>();
    /** Out of the car (null = driving). The car stays parked where it was left. */
    private walker: Walker | null = null;
    private footstepClock = 0;
    /** Asked to slide this many seconds ago or less (in the air, or just after the last one: as soon as you can). */
    private slideAsked = 0;
    private slideDust = 0;
    private hands: Hands;
    private firearms = new Firearms();
    /** Rounds carried for a gun on foot: of the kind of ammo it fires. */
    private readonly reserve: Reserve = (id) => this.weapons.ammoOf(FootGuns[id].ammo);
    private lookControls: LookControls;
    /** The player's own health, as opposed to the truck's (stats.health), and seconds since it was last hurt. */
    private footHealth = 1;
    /** The night (nights survived then) we last warned of the boss / of dogs, so each warning comes once a night. */
    private bossWarned = -1;
    private dogsWarned = -1;
    /** Killed on foot: seconds since, while the body falls; then the run ends. */
    private falling = 0;
    private stamina = new Stamina();
    private breath = new Breath();
    /** Swimming: the gun was in our hands when we went in. */
    private swim = { on: false, armed: false, warned: false, stroke: 0 };
    /** Slow motion when you're nearly dead. */
    private nearDeath = new NearDeath();
    /** Harm to you not yet shown (it comes in tiny amounts every frame), when the last bite was, how many have hold of you, and seconds to the next heartbeat. */
    private bite = 0;
    private bittenAt = 0;
    private clawing = 0;
    /** On foot: how lame a dog's bite (or the Brute's blow) has left you, 1 just now … 0 (see OnFootConfig.bitten). */
    private hobble = 0;
    /** Zombies clawing at you, or at the car you're in, right now; and seconds to the next tug they give the view. */
    private attackers = 0;
    private tugTimer = 0;
    private heartTimer = 0;
    private unhurtTime = 0;
    /** The player's body in third person, and the camera behind it. */
    private soldier!: Soldier;
    /** The guns everybody's soldier carries have been downloaded. */
    private gunsReady: Promise<unknown> = Promise.resolve();
    /** On foot: shots and throws so far, for friends' screens; and the gun held up to aim. */
    /** Seconds until the melee swing under way lands (0: none). */
    private swingLands = 0;
    private poleLamps: WorldProps['lamps'] | null = null;
    /** Bones thrown for the dogs. */
    private baits: Baits;
    /** Our shots, numbered, and how many zombies the last few killed (several with one: a double or triple kill). */
    private shotNo = 0;
    private shotKills = new Map<number, number>();
    private footShots = 0;
    private footThrows = 0;
    private footAiming = false;
    /** When the view was last turned by mouse or finger (real seconds). */
    private lookedAt = -Infinity;
    private freeLook = new FreeLook();
    /** Multiplayer guest: how many zombies the host last said are clawing at us. */
    private netAttackers = 0;
    private shoulder = new ShoulderCam();
    private head = new HeadMotion();
    /** Seconds since the last shot on foot: the gun stays up for a moment. */
    private sinceFootShot = Infinity;
    /** Carried in the hand at night. On only while the car's headlights are off, so there's never more than one spotlight. */
    /** The flashlight's beam: from the lens in the soldier's hand (or by the camera in first person) to what you aim at. */
    private torch = torchLight();
    private torchBeam = new TorchBeam();
    /** Which way the hand really points it (it follows your eyes), and how far it is out: 0 on the belt … 1 in the hand. */
    private torchWay = new THREE.Vector3();
    private torchLevel = 0;
    /** The flashlight is switched on (L); it only lights anything once it's dark. */
    private torchOn = true;
    /** It's dark enough to have it out. */
    private torchDark = false;
    /** Multiplayer guest: zombies touching our truck, as the host last said (RENDER space), and when. */
    private netGrabs: HordeContact[] = [];
    private netGrabsAt = 0;
    private lastSnapshotAt = 0;
    /**
     * Guest: blood we've already shown for kills we made here before the host knew (WORLD x, z,
     * and when, performance.now ms). The host's gore for the same kills comes a moment later: skipped.
     */
    private predicted: { x: number; z: number; t: number }[] = [];

    constructor(o: GameOptions) {
        this.settings = o.settings;
        this.seed = o.seed;
        this._vehicleId = o.vehicleId ?? VEHICLE_IDS[0];
        this.dropRng = alea(`${o.seed}:drops`);
        this.input = o.input;
        if (isTouchDevice()) this.touch = new TouchControls(this.input, (dx, dy) => this.lookBy(dx, dy));
        this.hud.onUse = (item) => { if (this.state === 'playing') { if (item === 'swap') this.swapWeapon(); else this.useItem(item); } };
        this.hud.onSpectate = (step) => this.cycleSpectate(step);
        // Testing mode: the HUD's sun / moon button jumps to noon or to 22:00.
        this.hud.onDayNight = () => { this.dayNight.time = this.dayNight.state.daylight < 0.45 ? 12 : 22; };
        this.audio = o.audio;
        this.renderer.setPixelRatio(1);
        this.renderer.setSize(innerWidth, innerHeight);
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        document.body.prepend(this.renderer.domElement);

        this.sky = new Sky(this.scene, this.renderer);
        this.dayNight = new DayNight(this.settings.timeOfDay, this.settings.timeScale);

        // The world: start on a gentle trail near the world origin, ground built right away.
        this.world = new World(this.scene, this.physics, { ...WorldConfig, seed: o.seed });
        this.hud.minimap.setTerrain(this.world.generator);
        this.lamps = new Lamps(this.scene, this.world.generator, this.world.origin, this.settings.postEffects ? 4 : 0);
        if (o.environmentModels) this.worldProps = new WorldProps(this.scene, this.physics, this.world.generator, this.world.origin, o.environmentModels);
        this.tunnels = new TunnelEntrances(this.scene, this.world.generator, this.world.origin);
        this.mountainTunnels = new MountainTunnels(this.scene, this.physics, this.world.generator, this.world.origin,
            this.world.chunks.terrainMaterial);
        this.world.chunks.setViewRadius(this.settings.viewRadius);
        if (o.vegetationAssets) {
            const s = this.settings;
            this.vegetation = new Vegetation(this.scene, this.renderer, o.vegetationAssets, this.world.origin, WorldConfig.chunkSize, {
                treeRadius: s.treeRadius, detailRing: WorldConfig.vegetationDetailRing, fullTrees: WorldConfig.fullTreeDistance, treeDensity: s.treeDensity, castShadows: s.vegetationShadows,
            });
            this.world.chunks.logShapes = this.vegetation.logShapes();
            this.world.chunks.onVegetation = (cx, cz, data) => this.vegetation!.setChunk(cx, cz, data);
        }
        this.treeField = new TreeField(this.world.generator, WorldConfig.chunkSize, this.vegetation ? (cx, cz) => this.world.chunks.vegetationAt(cx, cz) : undefined);
        this.grass = new Grass(this.scene, this.world.chunks, this.world.origin, this.settings.grassRadius);
        this.plants = new GroundPlants(this.scene, this.world.chunks, this.world.origin, this.settings.grassRadius);
        this.water = new Water(this.scene, this.world.generator, this.world.chunks, this.world.origin,
            this.settings.viewRadius * WorldConfig.chunkSize, this.physics);
        this.dust = new Dust(this.scene);
        this.birds = new Birds(this.scene, (x, z) => this.world.heightAt(x, z));
        this.post = new PostProcessing(this.renderer, this.scene, this.camera);
        this.renderer.info.autoReset = false; // several passes per frame: count them all
        const start = this.world.generator.startPoint(); // the middle of the town, on its main street
        this.spawnWX = start.x;
        this.spawnWZ = start.z;
        this.world.prepare(start.x, start.z);
        const spawn = new THREE.Vector3(start.x, this.world.heightAt(start.x, start.z) + 1.2, start.z);
        this.vehicle = new Vehicle(this.physics, VehicleConfig, spawn, (x, z) => this.world.surfaceAt(x, z, this.vehicle.position.y), o.vehicleModel);
        this.vehicle.resetAt(spawn.x, spawn.y, spawn.z, this.world.generator.town.yaw); // facing down the avenue
        this.scene.add(this.vehicle.root);
        this.scene.add(this.rain.mesh, this.leaves.mesh, this.mist.points);
        // ?rain in the address: rain from the start (testing).
        if (new URLSearchParams(location.search).has('rain')) this.weather.force = 'rain';
        this.markPosition();

        this.pickups = new PickupField(this.scene, this.world.generator, this.world.origin, this.spawnWX, this.spawnWZ);
        void this.pickups.loadModels();
        this.cars = new RivalCars(this.scene, this.physics, (x, z) => this.world.surfaceAt(x, z, this.vehicle.position.y));
        this.found = new FoundCars(this.world.generator, this.world.origin, this.cars);
        this.rivals = this.createRivals();
        this.blood = new BloodFX(this.scene, (x, z) => this.groundNearCar(x, z));
        this.severed = new SeveredParts(this.scene, o.zombieAssets ?? {}, (x, z) => this.groundNearCar(x, z));
        this.baits = new Baits(this.scene);
        this.severed.onDrip = (x, y, z, vx, vy, vz) => this.blood.drip(x, y, z, vx, vy, vz);
        this.severed.onLand = (x, y, z, hard) => { this.blood.land(x, z, hard); if (hard) this.audio?.hitZombie(x, y, z, 0.3); };
        if (o.zombieAssets && Object.keys(o.zombieAssets).length) {
            const gen = this.world.generator;
            this.zombies = new ZombieManager(this.scene, o.zombieAssets,
                // Near a car in a tunnel, zombies walk its floor, not the mountain above it.
                // (`y`, the zombie's own height, keeps it on a floor that runs well below the car.)
                { height: (x, z, y = Infinity) => gen.groundAt(x, Math.min(y + 1, this.me.y + 3), z),
                    tunnelAt: (x, z) => gen.tunnelAt(x, z), tunnelsNear: (x, z, r) => gen.tunnelsInRange(x, z, r, 1), slope: (x, z) => gen.slope(x, z), water: (x, z) => gen.isUnderwater(x, z), nearestRoad: (x, z, r) => gen.nearestRoad(x, z, r) }, gen.seedHash);
            this.zombies.baits = this.baits.list;
            // Zombies live in render space, the tree field in world space.
            const origin = this.world.origin;
            this.zombies.trees = (x, z, radius, out: Obstacle[]) => {
                const first = out.length;
                this.treeField?.near(origin.toWorldX(x), origin.toWorldZ(z), radius, out);
                for (let i = first; i < out.length; i++) out[i] = { ...out[i], x: origin.toRenderX(out[i].x), z: origin.toRenderZ(out[i].z) };
            };
        }
        this.explosions = new Explosions(this.scene);
        this.weapons = new Weapons(this.scene, this.vehicle.root, o.props?.grenade, weaponDef(o.weaponId));
        // Grenade pickups use the real model (bigger than life so it's easy to spot); ammo is a can (PickupField).
        if (o.props) {
            for (const id of ['m4', ...FOUND_GUN_IDS] as const) this.pickups.setModel(id, [{ geometry: o.props.rifle.geometry.clone().scale(1.4, 1.4, 1.4), material: propMaterial }]); // until their own are loaded
            this.pickups.setModel('bone', [{ geometry: boneGeometry(2.4), material: boneMaterial }]);
            this.pickups.setModel('grenade', [{ geometry: o.props.grenade.geometry.clone().scale(4, 4, 4), material: propMaterial }]);
        }
        // The town's and the country's buildings (the terrain already has its pad and streets).
        loadBuildings(this.settings.groundDetail)
            .then((pack) => {
                this.houses = new Houses(this.scene, this.physics, this.world.generator, this.world.origin, pack);
                this.houses.setRange(this.settings.viewRadius * WorldConfig.chunkSize);
                this.streets = new StreetDetails(this.scene, this.physics, this.world.generator, this.world.origin);
                this.fires = new TownFires(this.scene, this.physics, this.world.generator, this.world.origin);
                this.town = new TownBuildings(this.scene, this.physics, this.world.generator, this.world.origin, pack);
                this.lamps.set('town', this.town.lamps);
                this.towers = new Watchtowers(this.scene, this.physics, this.world.generator, this.world.origin);
                this.towers.place('town', this.world.generator.town, clearSpots(townTowerSpots(), this.town.plots));
                this.colonies = new ColonyBuildings(this.scene, this.physics, this.world.generator, this.world.origin, pack, this.towers, this.lamps);
            })
            .catch((err) => console.warn('Town: buildings failed to load:', err));
        this.scene.add(this.camera); // the hands and torch hang off it
        this.hands = new Hands(this.camera);
        const hands = this.gunsReady = this.hands.load()
            .then(() => this.hands.warmUp(this.renderer, this.scene))
            .catch((err) => console.warn('Hands: models failed to load:', err));
        this.soldier = this.newSoldier();
        Promise.all([this.soldier.load(), hands])
            .then(() => {
                this.soldier.setGuns(this.hands.held);
                for (const [id, m] of this.hands.found) this.pickups.setModel(id, [{ geometry: m.geometry.clone().translate(0, 0.1, -0.2).scale(1.5, 1.5, 1.5), material: m.material }]);
                this.renderer.compile(this.soldier.root, this.camera, this.scene);
            })
            .catch((err) => console.warn('Soldier: model failed to load:', err)); // first person only, then
        this.torch.visible = false;
        this.scene.add(this.torch, this.torch.target, this.torchBeam.root); // placed every frame (see aimTorch)
        this.renderer.compile(this.torchBeam.root, this.camera, this.scene);
        this.lookControls = new LookControls(this.renderer.domElement, !isTouchDevice(), {
            look: (dx, dy) => this.lookBy(dx, dy),
            lost: () => { if (this._state === 'playing') this.hud.onPause?.(); },
        });
        this.listen();
        // Dev only: the running game from the browser console (window.app.game).
        if (import.meta.env.DEV) (window as unknown as { __game: unknown }).__game = this;

        this.followCam = new FollowCamera(this.camera, (x, y, z) => this.world.groundAt(x, y, z), this.renderer.domElement);
        this.followCam.confine = (cam, target) => this.mountainTunnels.confineCamera(cam, target);
        if (this.settings.cameraViews) this.followCam.importViews(this.settings.cameraViews);
        // The in-car (cockpit) view was the Drifter's only; no car has an inside now.
        if (this.settings.cameraMode === 'cockpit') {
            this.settings.cameraMode = 'chase';
            saveSettings(this.settings);
        }
        this.followCam.setMode(this.settings.cameraMode);
        // Remember where the player put the camera (drag / wheel) across runs.
        let saveTimer = 0;
        this.followCam.onViewChanged = () => {
            clearTimeout(saveTimer);
            saveTimer = window.setTimeout(() => { this.settings.cameraViews = this.followCam.exportViews(); saveSettings(this.settings); }, 400);
        };
        this.debug.addVehicle(VehicleConfig);
        this.debug.addCamera(this.followCam);
        this.buildDebugPanel();
        this.applySettings();

        addEventListener('resize', () => {
            this.camera.aspect = innerWidth / innerHeight;
            this.camera.updateProjectionMatrix();
            this.renderer.setSize(innerWidth, innerHeight);
            this.post.setSize(innerWidth, innerHeight, this.pixelRatio());
        });
    }

    get state(): RunState { return this._state; }

    /** Which vehicle is in the world right now. */
    get vehicleId(): VehicleId { return this._vehicleId; }

    /** In a multiplayer match. */
    get multiplayer(): boolean { return this.net !== null; }

    /** The match's mode (null when playing alone). */
    get matchMode(): GameMode | null { return this.net?.match.mode ?? null; }

    /**
     * Join a multiplayer match in this world (its seed must be this world's): friends' cars
     * appear, the host's clock and weather take over, and rivals are off. Call before `restart`
     * so the car starts at its seat on the start line.
     */
    startNet(session: NetSession, match: MatchInfo): void {
        this.stopNet();
        this.spawnSeat = session.me?.seat ?? 0;
        this.matchSpawn = match.spawn ?? null;
        this.battle = match.mode === 'battle' ? new Battle(session.players.map((p) => p.id)) : null;
        this.battleOver = false;
        this.watching = -1;
        this.zone = match.mode === 'battle'
            ? new Zone(match.seed, this.matchSpawn ?? { x: this.spawnWX, z: this.spawnWZ }, (x, z) => this.world.generator.isUnderwater(x, z))
            : null;
        this.zoneStart = null;
        this.zoneState = null;
        this.zoneStep = '';
        this.wasHost = session.isHost;
        this.rivals.clear();
        this.found.enabled = false; // everyone has their own car and no other: wrecked, you're on foot for good
        this.net = new NetPlay(session, match, {
            scene: this.scene, physics: this.physics, origin: this.world.origin, camera: this.camera,
            surfaceAt: (x, z) => this.world.surfaceAt(x, z, this.vehicle.position.y),
            vehicle: () => this.vehicle, health: () => this.lifeLeft, car: () => ({ v: this._vehicleId, n: this.trades, f: this.stats.fuel, sh: this.shotsFired }),
            ride: () => ({ root: this.vehicle.root, body: this.vehicle.body, seat: vehicleDef(this._vehicleId).driver, speed: this.walker ? 0 : this.vehicle.physics.speed }),
            foot: () => this.footState(),
            bodies: {
                create: async () => {
                    const s = this.newSoldier();
                    await Promise.all([s.load(), this.gunsReady]);
                    s.setGuns(this.hands.held);
                    return s;
                },
                onShot: (gun, muzzle, yaw, pitch, car) => this.friendShot(gun, muzzle, yaw, pitch, car),
            },
            dayNight: this.dayNight, weather: this.weather, zombies: () => this.zombies,
            zoneClock: {
                get: () => this.zone && this.zoneStart !== null ? (performance.now() - this.zoneStart) / 1000 : null,
                set: (t) => {
                    if (!this.zone) return;
                    const start = performance.now() - t * 1000;
                    // Follow the host's clock, but don't jitter over the odd late message.
                    if (this.zoneStart === null || Math.abs(start - this.zoneStart) > 1000) this.zoneStart = start;
                },
            },
        });
        this.pickups.setAbundance(this.itemAbundance); // a match has more to find
        this.net.onMessage = (from, m) => this.netMessage(from, m);
        // Leaving a battle counts as being out.
        this.net.onPlayerLeft = (id) => this.battle?.knockOut(id);
        // Someone new (or back after a reload): tell them which pickups are already gone.
        this.net.onPlayerJoined = (id) => {
            if (!this.net?.isHost) return;
            const ids = this.pickups.collectedIds;
            if (ids.length) this.net.session.send({ k: 'taken', ids }, id);
        };
    }

    private newSoldier(): Soldier {
        return new Soldier(this.scene, flashTexture(), (x, y, z) => {
            const hit = this.physics.castRay(_from.set(x, y, z), DOWN, 1, this.walker?.body);
            return hit ? hit.point.y : y - 0.5;
        });
    }

    /** What friends see of our health: 0 is out. In co-op a dead car isn't: we're still alive in it. */
    private get lifeLeft(): number {
        if (this.footHealth <= 0) return 0;
        return this.battle ? this.stats.health : Math.max(0.001, this.stats.health);
    }

    /** Ourselves on foot, for friends' screens (WORLD); null at the wheel. */
    private footState(): FootState | null {
        const w = this.walker;
        if (!w) return null;
        const o = this.world.origin, guns = this.firearms, v = w.going(new THREE.Vector3());
        return {
            x: o.toWorldX(w.position.x), y: this.drawnFeet(w), z: o.toWorldZ(w.position.z), yaw: w.yaw, pitch: w.pitch, vx: v.x, vz: v.z,
            grounded: w.grounded || w.swimming !== null, aiming: this.footAiming, dead: this.down, safe: this.shielded || this.riding !== null, // a passenger: they go for the car
            ...(this.riding !== null ? { ride: this.riding } : {}),
            ...(this.emote ? { emote: this.emote.id } : {}),
            gun: guns.holstered || this.emote ? 0 : FOOT_GUN_IDS.indexOf(guns.gun.id) + 1, reload: guns.reloadProgress ?? -1, shots: this.footShots, throws: this.footThrows,
            ...(this.swimming ? { stance: 'prone' as const } : w.stance !== 'stand' ? { stance: w.stance } : {}),
            ...(this.towerOpen ? { doorOpen: true } : {}),
        };
    }

    /** A friend fired on foot: the sound and the tracer (what it hit is worked out on their side). */
    private friendShot(gun: FootGunId, muzzle: THREE.Vector3, yaw: number, pitch: number, car?: Vehicle['body']): void {
        const swing = FootGuns[gun].swing;
        if (swing) { this.audio?.swing(muzzle, swing.left ? 0.65 : 1); return; }
        this.audio?.footShot(FootGuns[gun].sound, muzzle);
        const dir = new THREE.Vector3(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch));
        const hit = this.physics.castRay(muzzle, dir, FootGuns[gun].range, car);
        this.weapons.addTracer(muzzle, _to.copy(muzzle).addScaledVector(dir, hit?.distance ?? FootGuns[gun].range));
        if (hit) this.bulletImpact(hit);
    }

    /** A bullet stopped by something solid: sparks off metal and stone, a puff of whatever the ground is. */
    private bulletImpact(hit: RayHit): void {
        const at = _impact.set(hit.point.x, hit.point.y, hit.point.z), n = hit.normal;
        // Anything that moves is a car: metal.
        if (hit.collider.parent()?.isDynamic()) { this.weapons.fx.impact(at, n, 1); return; }
        // Ground underfoot, or a wall (stone and concrete).
        const surface = n.y < 0.6 ? 'rock' : this.world.surfaceAt(at.x, at.z, at.y);
        if (surface !== 'water' && surface !== 'mud') this.weapons.fx.impact(at, n, surface === 'rock' || surface === 'asphalt' ? 0.5 : 0);
        this.dust.puff(at, n, surface);
    }

    /** Multiplayer: this player runs the shared horde (or plays alone). */
    private get runsHorde(): boolean { return !this.net || this.net.isHost; }

    /** Multiplayer guest: zombies come from the host. */
    private get mirrorsHorde(): boolean { return !!this.net && !this.net.isHost; }

    /** Horde and pickup messages from the other players (see net/Protocol.ts). */
    private netMessage(from: number, m: GameMsg): void {
        const o = this.world.origin;
        const rx = (x: number) => o.toRenderX(x), rz = (z: number) => o.toRenderZ(z);
        const playing = this._state === 'playing';
        switch (m.k) {
            case 'zs': {
                if (!this.mirrorsHorde || !this.zombies || !Array.isArray(m.s)) return;
                const now = performance.now();
                const interval = this.lastSnapshotAt ? (now - this.lastSnapshotAt) / 1000 : 0.1;
                this.lastSnapshotAt = now;
                this.zombies.applySnapshot(m.s, rx, rz, interval);
                return;
            }
            case 'zfx': {
                if (this.runsHorde) return;
                const f = m;
                for (let i = 0; i + 5 <= f.hits.length; i += 5) {
                    if (this.seenHere(f.hits[i], f.hits[i + 2])) continue;
                    const x = rx(f.hits[i]), y = f.hits[i + 1], z = rz(f.hits[i + 2]);
                    this.blood.hit(x, y, z, f.hits[i + 3], f.hits[i + 4]);
                    this.audio?.hitZombie(x, y + 1, z, Math.min(1, Math.hypot(f.hits[i + 3], f.hits[i + 4]) / 15 + 0.3));
                }
                for (let i = 0; i + 5 <= f.wounds.length; i += 5) {
                    const x = rx(f.wounds[i]), y = f.wounds[i + 1], z = rz(f.wounds[i + 2]);
                    this.blood.wound(x, y, z, f.wounds[i + 3], f.wounds[i + 4]);
                    this.audio?.hitZombie(x, y, z, 0.4);
                }
                for (let i = 0; i + 2 <= f.lands.length; i += 2) if (!this.seenHere(f.lands[i], f.lands[i + 1], 6, true)) this.blood.pool(rx(f.lands[i]), rz(f.lands[i + 1]));
                for (let i = 0; i + 3 <= f.booms.length; i += 3) this.detonate(rx(f.booms[i]), f.booms[i + 1], rz(f.booms[i + 2]), 'crawler');
                // Someone else's grenade: the fireball (its zombies are already in hits).
                const nades = Array.isArray(f.nades) ? f.nades : [];
                for (let i = 0; i + 4 <= nades.length; i += 4) {
                    if (nades[i + 3] === this.net?.session.myId) continue; // ours: already seen
                    const x = rx(nades[i]), y = nades[i + 1], z = rz(nades[i + 2]);
                    this.explosions.spawn(x, y, z, 1);
                    this.audio?.explosion(x, y, z, 1);
                    this.followCam.shake(Math.max(0, 0.9 * (1 - Math.hypot(x - this.me.x, z - this.me.z) / 40)));
                }
                return;
            }
            case 'zhurt': {
                if (this.runsHorde) return;
                this.netGrabs = [];
                for (let i = 0; i + 4 <= m.grabs.length; i += 4) {
                    this.netGrabs.push({ x: rx(m.grabs[i]), z: rz(m.grabs[i + 1]), grab: m.grabs[i + 2] === 1, phase: m.grabs[i + 3] });
                }
                this.netGrabsAt = performance.now();
                this.netAttackers = Number.isFinite(m.att) ? Math.max(0, m.att) : 0;
                if (!playing) return; // paused / dead: nothing more to take
                if (this.walker || this.broken) {
                    // On foot, or in a car with nothing left to lose, it's us they're clawing at, for as long as these updates are apart.
                    this.hurtPlayer(this.netAttackers * OnFootConfig.clawPerSecond * (this.walker ? (this.sliding ? OnFootConfig.slide.harm : 1) : OnFootConfig.deadCarShelter) * 0.1);
                    if (this.walker && Number.isFinite(m.foot) && m.foot! > 0) { this.bittenHard(1); this.hurtPlayer(Math.min(1, m.foot!)); } // bitten, or the boss
                    return;
                }
                const body = this.vehicle.body.linvel();
                if (m.slow > 0) {
                    this.followCam.shake(Math.min(0.55, 0.18 + Math.hypot(body.x, body.z) * 0.01));
                    const k = Math.max(0.5, 1 - m.slow);
                    this.vehicle.body.setLinvel({ x: body.x * k, y: body.y, z: body.z * k }, true);
                }
                if (this.netGrabs.some((c) => c.grab)) this.tip('grabbed');
                this.hurtLocal(m.dmg, m.slow > 0);
                return;
            }
            case 'kill': {
                // We killed it (the host worked it out): count it.
                this.stats.kills++;
                if (m.head) this.stats.headshots++;
                if (m.s) this.shotKilled(m.s, m.melee === true);
                this.tip('firstKill');
                this.events.emit('zombieKilled', { x: m.x, z: m.z, total: this.stats.kills });
                if (m.type === 'boss') this.bossKilled();
                return;
            }
            case 'drop':
                this.pickups.drop(m.type as Parameters<PickupField['drop']>[0], m.x, m.z, m.y, m.v, m.a, m.id);
                return;
            case 'bait':
                if ([m.x, m.z, m.fx, m.fy, m.fz].every(Number.isFinite)) this.baits.throw(_from.set(rx(m.fx), m.fy, rz(m.fz)), rx(m.x), rz(m.z));
                return;
            case 'taken':
                if (Array.isArray(m.ids)) for (const id of m.ids) if (typeof id === 'string') this.pickups.take(id);
                return;
            case 'zshoot': {
                // A guest's bullets: apply them here, where the horde lives. The kill is theirs.
                if (!this.net?.isHost || !this.zombies || !this.zctx) return;
                const r = emptyReport();
                const fx = rx(m.x), fz = rz(m.z);
                const n = Math.min(20, Math.max(0.1, Number(m.n) || 1)), part = Math.min(4, Math.max(0, (m.p ?? 0) | 0));
                for (let i = 0; i + 2 <= m.ids.length && i < 40; i += 2) {
                    if (!this.zombies.sameZombie(m.ids[i], m.ids[i + 1])) continue;
                    const gun = m.g ? FOOT_GUN_IDS[m.g - 1] : undefined, hit = gun ? FootGuns[gun].hit : undefined;
                    this.zombies.shoot(m.ids[i], fx, fz, this.zctx, r, m.head === true, hit, undefined, n, part);
                }
                this.handleZombieReport(r, from, Number.isSafeInteger(m.s) ? m.s : undefined, !!m.g && !!FootGuns[FOOT_GUN_IDS[m.g - 1]]?.melee);
                return;
            }
            case 'hit': {
                // A player hurt us (PvP). Their call; we only refuse it outside PvP or while shielded.
                if (!this.net?.battle || !playing || this.shielded || this.cheats.invincible) return;
                const dmg = Number.isFinite(m.dmg) ? Math.min(1, Math.max(0, m.dmg)) : 0;
                if (dmg <= 0) return;
                if (this.walker) this.hurtPlayer(dmg);
                else {
                    const lost = applyDamage(this.stats, dmg);
                    if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
                }
                const weapon = typeof m.w === 'string' ? m.w.slice(0, 24) : '?';
                // Whoever hit us shows on our map for a moment, however far away they are.
                this.net.reveal(from, true);
                this.lastAttack = { by: from, weapon, at: this.time.elapsedReal };
                if (Number.isFinite(m.x) && Number.isFinite(m.z)) {
                    // Hit arrow: where the attacker is, relative to where we're facing.
                    const p = this.me;
                    const a = Math.atan2(rx(m.x) - p.x, rz(m.z) - p.z) - (this.walker?.yaw ?? this.vehicle.yaw);
                    this.hud.hitFrom(-a);
                }
                if (weapon === 'Ram') this.followCam.shake(0.8);
                return;
            }
            case 'ask':
                void this.lendCar(from, m.x, m.z, readTrade(m.car));
                return;
            case 'give': {
                const car = readTrade(m.car);
                if (!this.askedUntil) return;
                this.askedUntil = 0;
                if (!car) { this.hud.toast('You can\'t drive that one right now', 1.8, 'car'); return; }
                if (!this.walker) return;
                this.stopRiding();
                this.tradeCar(car);
                if (!this.down && this._state !== 'wrecked') this.takeWheel();
                return;
            }
            case 'cabin':
                if (this.riding === from && Number.isFinite(m.dmg)) this.hurtPlayer(Math.min(1, Math.max(0, m.dmg)), true, !!this.ridden?.carWorks);
                return;
            case 'down': {
                // Someone went down: the kill feed, and the coins if it was our kill.
                this.feedDown(from, typeof m.by === 'number' ? m.by : -1, typeof m.w === 'string' ? m.w.slice(0, 24) : '');
                this.battle?.knockOut(from);
                if (m.by === this.net?.session.myId && this.net.battle) {
                    this.stats.rivals++;
                    this.stats.coins += PvpConfig.killCoins;
                    this.events.emit('coins', { amount: PvpConfig.killCoins, total: this.stats.coins });
                    this.hud.toast(`You wrecked ${this.net.who(from).name} +${PvpConfig.killCoins}`, 2.5, 'skull');
                }
                return;
            }
            case 'over': {
                // The host called the battle: results for everyone.
                if (from !== this.net?.session.room?.hostId || !Array.isArray(m.order)) return;
                this.finishBattle(m.order.filter((id): id is number => typeof id === 'number'));
                return;
            }
            case 'zrun': {
                // A guest's car ran these down (already flying on their screen): the same here. The kills are theirs.
                if (!this.net?.isHost || !this.zombies || !this.zctx || !Array.isArray(m.z)) return;
                const r = emptyReport();
                for (let i = 0; i + 5 <= m.z.length && i < 100; i += 5) {
                    const [slot, gen, vx, vy, vz] = m.z.slice(i, i + 5);
                    if ([slot, gen, vx, vy, vz].every(Number.isFinite)) this.zombies.runOver(slot, gen, vx, vy, vz, this.zctx, r);
                }
                this.handleZombieReport(r, from);
                return;
            }
            case 'zblast': {
                // A guest's grenade / rocket: show it here and blast the horde. The kills are theirs.
                if (!this.net?.isHost) return;
                const radius = Math.min(30, Math.max(1, m.r));
                this.detonate(rx(m.x), this.groundNearCar(rx(m.x), rz(m.z)), rz(m.z), 'grenade', radius, from);
                return;
            }
        }
    }

    /** Health off our truck (claws, rams; already scaled per hit), with the screen flash in visible steps. */
    private hurtLocal(amount: number, kill: boolean): void {
        if (amount <= 0 || this.cheats.invincible || this.shielded || this._state !== 'playing') return;
        const lost = applyDamage(this.stats, amount * VehicleConfig.durability.damageTaken);
        this.clawDamage += lost;
        if (this.clawDamage >= 0.02 || (kill && lost > 0)) {
            this.events.emit('damage', { amount: this.clawDamage, health: this.stats.health });
            this.clawDamage = 0;
        }
    }

    /** Drop a pickup in the world; in multiplayer everyone gets the same one (same id). */
    private dropItem(type: Parameters<PickupField['drop']>[0], x: number, z: number, y: number, value: number, angle: number, life?: number): string | null {
        const id = this.pickups.drop(type, x, z, y, value, angle, undefined, life);
        if (id && this.net) this.net.session.send({ k: 'drop', id, type, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(z * 10) / 10, v: value, a: Math.round(angle * 100) / 100 });
        return id;
    }

    /** Back to single-player (left the match). */
    stopNet(): void {
        if (this.riding !== null) this.leaveRide(true);
        this.net?.dispose();
        this.net = null;
        this.found.enabled = true;
        this.spawnSeat = 0;
        this.battle = null;
        this.zone = null;
        this.zoneStart = null;
        this.zoneState = null;
        this.zoneWall?.update(null, 0, 0);
        this.matchSpawn = null;
        this.pickups.setAbundance(this.itemAbundance); // back to single-player amounts
    }

    setState(s: RunState): void {
        if (s === this._state) return;
        this._state = s;
        const playing = s === 'playing';
        this.lookControls.setEnabled(playing && this.walker !== null);
        this.input.clearPresses(); // no stale key presses from the menu
        this.time.discard();     // no physics catch-up for time spent in menus
        this.audio?.setGameSounds(playing);
        this.hud.setVisible(playing || s === 'paused' || s === 'wrecked' || s === 'spectating' || s === 'gameOver');
        this.hud.setSpectating(s === 'spectating' ? this.watchingLabel() : null);
        this.touch?.setVisible(playing);
        if (playing) this.perf.grace = 3; // let the world settle before judging the frame rate
        // Hidden behind a loading screen, terrain can take big bites per frame; behind the menu
        // the world is visible, so medium bites keep the showcase camera smooth.
        this.world.chunks.loadBudgetMs = s === 'loading' ? 40 : s === 'menu' ? 6 : null;
        if (!playing) this.flipPrompt.setVisible(false);
        if (playing) this.followCam.snap(); // from the showcase orbit straight to behind the car
        if (playing && this.freshRun) {
            this.freshRun = false;
            const night = this.dayNight.state.daylight < 0.45;
            this.killsAtDusk = night ? this.stats.kills : -1;
            if (night) this.nightBanner();
            else if (this.walker) this.hud.banner('Get to your car', 'It\'s parked in town: follow the compass. The night is coming.', 5.5);
            else this.hud.banner('Gather while it\'s light', 'Find fuel and weapons. The night is coming.', 5.5);
        }
    }

    /** Loading progress (0..1) of the terrain around the car; `done` when it's all built. */
    loadProgress(): { progress: number; done: boolean } {
        const cs = this.world.chunks.stats;
        const busy = cs.queued + cs.inFlight + cs.ready + cs.tiles;
        return { progress: cs.chunks ? cs.meshes / cs.chunks : 0, done: busy === 0 && cs.meshes >= cs.chunks };
    }

    /**
     * Render pixels per CSS pixel. Phones pack 2–3 screen pixels into each CSS pixel, so drawing
     * at 1× there looks blocky: use the screen's own density (capped at 2×, which is already
     * sharp, to spare the GPU), times the player's resolution scale. Laptops and desktops stay
     * at 1× (their screens are 1–1.5×, and the GPU budget is set for that).
     */
    private pixelRatio(): number {
        const density = isTouchDevice() ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        return density * this.settings.resolutionScale;
    }

    /** Push the current settings into the renderer, world, lighting and camera. Cheap when graphics didn't change. */
    applySettings(): void {
        const s = this.settings;
        this.touch?.setLayout(s.touchLayout, s.touchSize);
        this.followCam.settings.invertY = s.invertCameraY;
        this.followCam.settings.sensitivityScale = s.mouseSensitivity;
        this.debug.setVisible(TESTING && s.showDebug);
        this.weather.enabled = s.weather;

        // Graphics changes rebuild chunks, shadow maps and render targets: only do it when something changed.
        this.zombies?.setDetail(s.zombieDetail);
        this.blood.level = s.gore === 'low' ? 0.3 : 1;
        if (this.zombies) this.zombies.gore = s.gore !== 'low';
        if (s.gore === 'low') { this.severed.clear(); this.hands.clean(); }
        const key = JSON.stringify([s.resolutionScale, s.viewRadius, s.shadowMapSize, s.grassRadius, s.treeDensity,
            s.vegetationShadows, s.treeRadius, s.dust, s.postEffects, s.glare, s.ambientOcclusion, s.antialiasing, s.groundDetail, s.lightEffects, s.fineDetail]);
        if (key === this.graphicsKey) return;
        this.graphicsKey = key;
        this.renderer.setPixelRatio(this.pixelRatio());
        this.renderer.setSize(innerWidth, innerHeight);
        this.post.setEnabled(s.postEffects, s.ambientOcclusion, s.antialiasing, s.lightEffects, s.fineDetail);
        this.world.chunks.terrainMaterial.setDetail(s.groundDetail, isTouchDevice() ? 512 : 1024, s.fineDetail ? Infinity : 70);
        this.post.glare = s.glare;
        this.post.setSize(innerWidth, innerHeight, this.pixelRatio());
        this.world.chunks.setViewRadius(s.viewRadius);
        this.sky.setViewDistance(s.viewRadius * WorldConfig.chunkSize);
        this.houses?.setRange(s.viewRadius * WorldConfig.chunkSize);
        this.sky.setShadowMapSize(s.shadowMapSize);
        // Both spotlights, or neither: a different number of shadows rebuilds every shader too (see the frame's lights).
        this.torch.castShadow = s.shadowMapSize > 0;
        this.vehicle.setHeadlightShadow(this.torch.castShadow);
        this.vegetation?.setOptions({ treeRadius: s.treeRadius, treeDensity: s.treeDensity, castShadows: s.vegetationShadows });
        // Only trees that are drawn are solid.
        this.world.chunks.setTreeDensity(s.treeDensity);
        this.grass?.setRadius(s.grassRadius);
        this.plants?.setRadius(s.grassRadius);
        this.water?.setRange(s.viewRadius * WorldConfig.chunkSize);
        this.dust.enabled = s.dust;
    }

    /** Developer-only options (the player-facing ones live in the Settings menu). */
    private buildDebugPanel(): void {
        const s = this.settings;
        const f = this.debug.gui.addFolder('World & time');
        f.add(s, 'glare', 0, 2, 0.05).name('sun glare').onChange(() => { this.applySettings(); saveSettings(s); });
        f.add(this.dayNight, 'time', 0, 24, 0.1).name('time of day').listen().onFinishChange(() => { s.timeOfDay = this.dayNight.time; saveSettings(s); });
        f.add(this.dayNight, 'timeScale', 0, 60, 0.5).name('clock speed (1 = normal)').onChange((v: number) => { s.timeScale = v; saveSettings(s); });
        f.add({ gameOver: () => this.endRun('Test: ended from the debug panel') }, 'gameOver').name('test game over');
        f.add(this.weather, 'force', ['auto', 'rain', 'clear']).name('weather');
        f.add(this.weather, 'spell', ['clear', 'storm']).name('weather spell').listen().onChange((v: 'clear' | 'storm') => this.weather.setSpell(v));
        f.add(this.weather, 'spellHours', 0, 72, 0.5).name('spell: hours left').listen();
        f.add(this.weather, 'rain', 0, 1).name('rain now').listen().disable();
        f.close();
        const g = this.debug.gui.addFolder('Survival');
        g.add(this.stats, 'fuel', 0, 1, 0.01).listen();
        g.add(this.stats, 'health', 0, 1, 0.01).listen();
        g.add(this.cheats, 'infiniteFuel').name('infinite fuel');
        g.add(this.cheats, 'invincible');
        g.add({ kill: () => { this.stats.health = 0; } }, 'kill').name('wreck the car');
        g.add(VehicleConfig.fuel, 'throttleBurn', 0, 2, 0.01).name('burn L/s (full throttle)');
        g.add(GameplayConfig.pickups, 'fuelAmount', 0.05, 1, 0.05).name('fuel per can');
        g.add(this.stats.inventory, 'fuel', 0, 3, 1).name('carried fuel cans').listen();
        g.add(this.stats.inventory, 'repair', 0, 3, 1).name('carried repair kits').listen();
        g.close();
        const z = this.debug.gui.addFolder('Zombies');
        const zc = GameplayConfig.zombies;
        if (this.zombies) z.add(this.zombies, 'spawning');
        if (this.zombies) z.add({ boss: () => { const t = this.dayNight.time; if (t > DAWN - 1 && t < NIGHTFALL + 1.5) this.dayNight.time = 22; this.zombies?.summonBoss(); } }, 'boss').name('spawn the Brute (makes it night)');
        z.add(zc, 'dayCount', 0, 60, 1).name('count by day');
        z.add(zc, 'nightCount', 0, 60, 1).name('count by night (start)');
        z.add(zc, 'nightMax', 0, 60, 1).name('count by night (max)');
        z.add(zc, 'maxGrabbers', 0, 40, 1).name('max hanging on');
        const zt = GameplayConfig.zombieTypes;
        z.add(zt.woman, 'chaseSpeedNight', 0.3, 5, 0.1).name('woman: night speed (m/s)');
        z.add(zt.woman, 'noticeNight', 5, 200, 1).name('woman: night notice (m)');
        z.add(zt.man, 'chaseSpeedNight', 0.3, 5, 0.1).name('man: night speed (m/s)');
        z.add(zc.runners, 'night', 0, 1, 0.05).name('share that run at night');
        z.add(zt.crawler, 'chaseSpeedNight', 0.3, 5, 0.1).name('crawler: speed (m/s)');
        z.add(zc.mixNight, 'crawler', 0, 1, 0.01).name('night share: crawlers');
        z.add(zc, 'maxCrawlers', 0, 10, 1).name('max crawlers');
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
        const w = this.debug.gui.addFolder('Weapons');
        w.add({ gun: () => this.weapons.addGun() }, 'gun').name('give rifle + ammo');
        w.add({ grenades: () => this.weapons.addGrenades(5) }, 'grenades').name('give 5 grenades');
        w.add(this.weapons, 'ammo', 0, 300, 1).listen();
        w.add(GameplayConfig.weapons, 'fireRate', 1, 20, 1).name('shots per second');
        w.add(GameplayConfig.explosions, 'radius', 2, 20, 0.5).name('blast radius (m)');
        w.add(GameplayConfig.explosions, 'crawlerDamage', 0, 0.3, 0.01).name('crawler blast damage');
        w.close();
    }

    /** Game events → HUD and sound. */
    private listen(): void {
        const litres = (f: number) => Math.round(f * VehicleConfig.fuel.capacity);
        this.events.on('pickup', (e) => {
            const touch = !!this.touch;
            if (isLooseGun(e.type)) {
                const g = FootGuns[e.type], kind = g.ammo, colour = kind ? ammoCss(kind) : undefined;
                this.audio?.pickup('repair');
                if (e.stored) { // had it already: its ammo
                    if (g.melee) this.hud.toast(`A better ${g.name.toLowerCase()}: you took it`, 2, 'ammo');
                    if (kind) this.hud.toast(`${g.name}: ${e.amount > 0 ? `+${e.amount} ${Ammo[kind].name.toLowerCase()}` : `${Ammo[kind].name.toLowerCase()} full`}`, 2, 'ammo', colour);
                    return;
                }
                if (g.melee && (!this.walker || this.firearms.gun.id !== g.id || this.firearms.holstered)) {
                    this.hud.banner(`${g.name} found`, `${touch ? 'Tap the melee button' : `Press ${keyLabel(this.input.bindings.melee[0])}`} to take it out. No ammo needed.`, 4, 'ammo');
                    return;
                }
                const uses = kind ? `Uses ${Ammo[kind].name.toLowerCase()} (${Ammo[kind].colourName} glow).` : g.melee ? 'No ammo needed.' : '';
                this.hud.banner(`${g.name} found`, `${this.walker ? 'It\'s in your hands.' : 'Get out of the car to use it.'} ${uses}`, 4, 'ammo', colour);
                return;
            }
            if (isAmmoPickup(e.type)) {
                const kind = ammoOfPickup(e.type);
                this.audio?.pickup('repair');
                this.hud.toast(`${Ammo[kind].name} +${e.amount} — ${this.ammoUsers(kind)}`, 2.8, 'ammo', ammoCss(kind));
                return;
            }
            if (e.type === 'grenade') {
                this.audio?.pickup('repair');
                const key = keyLabel(this.input.bindings.grenade[0]);
                this.hud.toast(`Grenade (${this.weapons.grenades}) — ${touch ? 'tap the Grenade button' : `press ${key} to throw`}`, 2.6, 'grenade');
                return;
            }
            if (e.type === 'bone') {
                this.audio?.pickup('repair');
                this.hud.toast(`Bone (${this.weapons.bones}) — ${touch ? 'tap the bone' : `press ${keyLabel(this.input.bindings.bone[0])}`} to throw it: dogs go for it`, 2.4, 'bone');
                return;
            }
            this.audio?.pickup(e.type);
            const name = e.type === 'fuel' ? 'Fuel can' : 'First-aid kit';
            const sym = e.type === 'fuel' ? 'fuel' : 'heart';
            const key = keyLabel(this.input.bindings[e.type === 'fuel' ? 'useFuel' : 'useRepair'][0]);
            if (e.stored) this.hud.toast(`${name} stored (${this.stats.inventory[e.type as Carried]}) — ${touch ? `tap ${e.type === 'fuel' ? 'Refuel' : 'First aid'} (left side)` : `press ${key} to use`}`, 2.4, sym);
            else if (e.type === 'fuel') this.hud.toast(`+${litres(e.amount)} L fuel`, 1.6, 'fuel');
            else this.hud.toast(`First aid: +${Math.round(e.amount * 100)}% health for you`, 1.6, 'heart');
        });
        this.events.on('used', (e) => {
            this.audio?.pickup(e.type === 'fuel' ? 'fuel' : 'repair');
            if (e.type === 'fuel') this.hud.toast(e.auto ? `Fuel low — refilled from a spare can (+${litres(e.amount)} L)` : `Used a fuel can: +${litres(e.amount)} L`, 2.4, 'fuel');
            else this.hud.toast(`First-aid kit: +${Math.round(e.amount * 100)}% health for you`, 2.4, 'heart');
        });
        this.events.on('damage', (e) => {
            this.hud.flashDamage(e.amount);
            if (e.player) this.feelWound(e.amount, e.crash);
            else this.followCam.jolt(0, Math.min(0.5, 0.12 + e.amount * 3)); // the car took it: you're thrown about a little
        });
        this.events.on('zombieKilled', () => this.audio?.squish());
        this.events.on('coins', () => this.audio?.coin());
        this.events.on('fuelEmpty', () => {
            this.hud.toast(this.net || this.stats.inventory.fuel > 0 ? 'Out of fuel!' : 'Out of fuel! Find a can on foot, or another car', 3.5, 'fuel');
            this.audio?.warning();
        });
    }

    start(): void {
        this.renderer.setAnimationLoop(() => this.frame());
    }

    /** The difficulty level of the run being played. Set it before a new run starts. */
    get difficulty(): DifficultyLevel { return this._difficulty; }
    set difficulty(level: DifficultyLevel) {
        this._difficulty = level;
        this.pickups.setAbundance(this.itemAbundance);
    }

    /** How plentiful items are: the difficulty's share, more in a match (pickups are shared there). */
    private get itemAbundance(): number {
        return GameplayConfig.difficultyLevels[this._difficulty].items * (this.net ? GameplayConfig.multiplayer.items : 1);
    }
    private _difficulty: DifficultyLevel = 'medium';

    /** Zombies or rivals are after the player right now: no saving until they get away. */
    get hunted(): boolean {
        const p = this.me;
        const o = this.world.origin;
        return (this.zombies?.hunting(p.x, p.z, GameplayConfig.run.saveSafeDistance) ?? false)
            || this.rivals.hunting(o.toWorldX(p.x), o.toWorldZ(p.z), RivalConfig.senses.spotDay);
    }

    /** Out of health: a save now would bring us back for free. */
    get dying(): boolean { return this.footHealth <= 0 || (!this.walker && this.stats.health <= 0); }

    /** The run as it is now, for a saved game (see gameplay/run/SaveGame.ts). */
    snapshot(): RunSnapshot {
        const stats = structuredClone(this.stats);
        // Mid-refuel: count the can as poured (the rest of it would be lost otherwise).
        if (this.refuel) stats.fuel = Math.min(1, stats.fuel + this.refuel.rate * this.refuel.left);
        const p = this.vehicle.position;
        return {
            stats,
            weapons: {
                hasGun: this.weapons.hasGun,
                ammo: this.weapons.ammo,
                grenades: this.weapons.grenades,
                bones: this.weapons.bones,
                rifleAmmo: this.weapons.rifleAmmoCount,
                stock: this.weapons.ammoStock,
                equippedAmmo: this.weapons.equippedAmmoCount,
                found: this.firearms.foundGuns,
                worn: this.firearms.worn,
                ...(this.firearms.guns.includes('m4') ? {} : { noM4: true }),
                bag: this.bag.save(),
            },
            timeOfDay: this.dayNight.time,
            car: { x: this.world.origin.toWorldX(p.x), z: this.world.origin.toWorldZ(p.z), yaw: this.vehicle.yaw },
            ...(this.walker ? { foot: {
                x: this.world.origin.toWorldX(this.walker.position.x), z: this.world.origin.toWorldZ(this.walker.position.z),
                yaw: this.walker.yaw, health: this.footHealth,
            } } : {}),
            cars: this.found.save(),
            collected: this.pickups.collectedIds,
            killsAtDusk: this.killsAtDusk,
            vehicleId: this._vehicleId,
            difficulty: this.difficulty,
            weaponId: this.weapons.weaponId,
            activeWeaponId: this.weapons.activeWeaponId,
        };
    }

    /**
     * Back to the spawn point with fresh stats, then `next` (loading → playing, or the menu).
     * With `saved`, carry on a saved run instead: its stats, weapons, time of day and place.
     */
    restart(next: 'loading' | 'menu' = 'loading', saved?: RunSnapshot): void {
        this.audio?.stopCar();
        this.settings.footView = 'first'; // every run starts looking through your own eyes (the camera key changes it)
        const inv = this.stats.inventory; // keep the same object (the debug panel is bound to it)
        Object.assign(this.stats, newRunStats());
        this.bossWarned = this.dogsWarned = -1;
        this.stopWalking();
        this.footHealth = 1;
        this.falling = 0;
        this.calmDown();
        this.stamina.reset();
        this.breath.reset();
        this.strandedTold = false;
        this.found.reset(saved?.cars);
        this.freshRun = true;
        this.killsAtDusk = -1;
        this.stats.inventory = Object.assign(inv, { fuel: 0, repair: 0 });
        // Multiplayer: the horde and the pickups are shared, so a respawn doesn't reset them for everyone.
        if (!this.net) {
            this.pickups.reset();
            this.zombies?.clear();
        }
        this.rivals.clear();
        this.blood.clear();
        this.severed.clear();
        this.baits.clear();
        this.hands.clean();
        this.explosions.clear();
        this.weapons.reset();
        this.bloodyTires = 0;
        this.horde = [];
        this.clawDamage = 0;
        this.shieldTime = 0;
        this.lastAttack = null;
        this.ramCooldown.clear();
        this.emptyTime = this.stalledTime = this.warnTimer = 0;
        this.refuel = null;
        // (Respawning in a match: the weather everyone is in goes on.)
        if (!this.net || this._state !== 'wrecked') this.weather.reset(!saved || saved.stats.nights === 0);
        this.wind.reset();
        this.chill = 0;
        this.hud.clearTips();
        this.guide = null;
        this.vehicle.physics.engineOn = true;
        this.dayNight.time = this.settings.timeOfDay;
        this.controller.state.throttle = this.controller.state.brake = this.controller.state.steer = 0;
        this.dropRng = alea(saved ? `${this.seed}:drops:${saved.stats.kills}` : `${this.seed}:drops`);
        const base = this.matchSpawn ?? { x: this.spawnWX, z: this.spawnWZ };
        let wx = base.x + (SEAT_OFFSETS[this.spawnSeat] ?? 0), wz = base.z, yaw = 0;
        if (this.matchSpawn && this.world.generator.isUnderwater(wx, wz)) ({ x: wx, z: wz } = this.world.generator.dryNear(wx, wz));
        if (this.zone && this.net && !saved) {
            // Battle: everyone starts somewhere else round the circle, facing the middle, on a trail or flat ground near their spot.
            const s = this.zone.spawn(this.net.match.seed, this.spawnSeat);
            ({ x: wx, z: wz } = this.world.generator.findSpawn(s.x, s.z, 60, 6));
            yaw = s.yaw;
        }
        if (saved) {
            Object.assign(this.stats, structuredClone(saved.stats), { inventory: Object.assign(inv, saved.stats.inventory) });
            this.weapons.restore({ ...saved.weapons, activeWeaponId: saved.activeWeaponId });
            // A save from before the four kinds of ammo: a box for each gun already found, so none is left empty.
            if (!saved.weapons.stock) for (const t of new Set((saved.weapons.found ?? []).map((g) => FootGuns[g].ammo))) if (t && t !== 'rifle') this.weapons.addAmmo(t);
            this.dayNight.time = saved.timeOfDay;
            this.pickups.restoreCollected(saved.collected);
            this.killsAtDusk = saved.killsAtDusk;
            this._vehicleId = saved.vehicleId;
            this.difficulty = toDifficultyLevel(saved.difficulty);
            this.freshRun = false; // no "Gather while it's light" banner on a continued run
            ({ x: wx, z: wz, yaw } = saved.car);
            // Terrain can change between versions: never resume a run inside a lake.
            if (this.world.generator.isUnderwater(wx, wz)) {
                const dry = this.world.generator.dryNear(wx, wz);
                wx = dry.x; wz = dry.z;
            }
        }
        this.firearms.reset(this.reserve, saved?.weapons.found, saved?.weapons.worn, saved?.weapons.noM4);
        if (!saved?.weapons.worn) this.firearms.armMelee(); // (a save from before they could break)
        this.bag.restore(saved?.weapons.bag);
        this.bag.sync(this.carrying);
        this.leftBehind = [];
        this.offer = this.swapped = null;
        this.resetVehicle(this.world.origin.toRenderX(wx), this.world.origin.toRenderZ(wz), yaw);
        this.broken = !this.battle && this.stats.health <= 0; // saved with a dead car
        if (saved?.foot && !this.battle) {
            // Saved on foot: the car stands where it was left, and so do you.
            this.settle(wx, wz, yaw);
            const x = this.world.origin.toRenderX(saved.foot.x), z = this.world.origin.toRenderZ(saved.foot.z);
            this.world.prepare(x, z);
            this.footHealth = saved.foot.health;
            this.stepOut(x, this.world.heightAt(x, z), z, saved.foot.yaw);
        }
        if (!saved && next === 'loading') this.startOnFoot(wx, wz);
        this.setState(next);
    }

    /** What a new run starts with (here and not in `restart`, which the first run after loading the page doesn't go through). */
    private armUp(): void {
        this.firearms.reset(this.reserve);
        this.firearms.armMelee();
        if (!this.startGun) return;
        // Bought in the armory: in your hands from the start, with a box of its ammo.
        this.firearms.take(this.startGun);
        const kind = FootGuns[this.startGun].ammo;
        if (kind) this.weapons.addAmmo(kind);
    }

    /**
     * A new run starts on foot, in first person, in the middle of the main street (or at WORLD x, z); the car is
     * parked somewhere in town and the compass points to it. In a battle everyone starts in their car.
     */
    startOnFoot(wx = this.spawnWX, wz = this.spawnWZ): void {
        this.armUp();
        if (this.battle) return;
        const o = this.world.origin, gen = this.world.generator;
        this.settings.footView = 'first';
        if (this.matchSpawn) {
            // A saved co-op world carried on can start anywhere: you stand next to your car then.
            this.settle(wx, wz, 0);
            this.world.prepare(o.toRenderX(wx), o.toRenderZ(wz));
            const at = this.besideCar(this.parkedCar(), this.vehicle.position.y);
            if (at) this.stepOut(at.x, at.feet, at.z, 0);
            return;
        }
        const car = ownCarSpot(gen, this.spawnSeat);
        this.resetVehicle(o.toRenderX(car.x), o.toRenderZ(car.z), car.yaw);
        this.settle(car.x, car.z, car.yaw);
        const x = o.toRenderX(wx), z = o.toRenderZ(wz);
        this.world.prepare(x, z);
        this.stepOut(x, this.world.heightAt(x, z), z, gen.town.yaw);
    }

    /**
     * Swap the parked car (GaragePlan.md §5.3). Allowed in the menu (a free 3D preview) and on
     * the game-over screen (the next run starts in it); never mid-run. Returns false if the game
     * is in a state where swapping isn't safe.
     * Pass an already-loaded model to avoid a second download (the boot path does).
     */
    async setVehicle(def: VehicleDef, loaded?: LoadedVehicleModel): Promise<boolean> {
        if (this._state !== 'menu' && this._state !== 'gameOver') return false;
        const data = loaded ?? await loadVehicleModel(def);
        activateVehicle(vehicleConfig(def, data.measured));
        this.swapVehicle(data.model);
        this.sharedModel = false;
        this.nowDriving(def.id);
        return true;
    }

    private nowDriving(id: VehicleId): void {
        this._vehicleId = id;
        if (this.followCam.mode !== 'cockpit') return; // no car has an inside
        this.followCam.setMode('chase');
        this.settings.cameraMode = 'chase';
        saveSettings(this.settings);
    }

    setWeapon(id: WeaponId): void {
        if (this._state !== 'menu' && this._state !== 'gameOver') return;
        this.weapons.setWeapon(weaponDef(id));
        this.weapons.reset();
    }

    private swapVehicle(model: THREE.Group | undefined, walkOn = false): void {
        if (!walkOn) this.stopWalking();
        const old = this.vehicle;
        old.lendHeadlight(null);
        const p = old.position.clone();
        const yaw = old.yaw;

        // These live in the old root but are reused: take them out before disposing it.
        this.weapons.detachTruck();
        old.root.removeFromParent();
        this.physics.world.removeRigidBody(old.body);
        if (!this.sharedModel) disposeObject(old.root);

        const spawn = new THREE.Vector3(p.x, this.world.groundAt(p.x, p.y + 1, p.z) + 1.2, p.z);
        this.vehicle = new Vehicle(this.physics, VehicleConfig, spawn, (x, z) => this.world.surfaceAt(x, z, this.vehicle.position.y), model);
        this.scene.add(this.vehicle.root);
        this.weapons.setTruck(this.vehicle.root);
        this.followCam.syncVehicleLayout();
        this.followCam.snap();
        this.resetVehicle(p.x, p.z, yaw);
    }

    /** Out of the car, walking. */
    get onFoot(): boolean { return this.walker !== null; }

    /** Just respawned: nothing can hurt us for a moment. */
    private get shielded(): boolean { return this.shieldTime > 0; }

    /** Kill feed: player `who` went down, wrecked by player `by` (-1: nobody) with `how`. */
    private feedDown(who: number, by: number, how: string): void {
        if (!this.net) return;
        const victim = this.net.who(who);
        if (by >= 0) {
            const killer = this.net.who(by);
            this.hud.feed([{ text: killer.name, color: killer.color }, { text: ' wrecked ' }, { text: victim.name, color: victim.color }, { text: ` · ${how}` }]);
        } else {
            this.hud.feed([{ text: victim.name, color: victim.color }, { text: how === 'Out of fuel' ? ' ran out of fuel' : how === 'Zone' ? ' was caught outside the zone' : how === 'Killed' ? ' was killed' : ' was wrecked' }]);
        }
    }

    /** PvP: we hurt player `id` with `weapon`; they take it (see the 'hit' message). */
    private hitPlayer(id: number, dmg: number, weapon: string): void {
        if (!this.net?.battle || dmg <= 0) return;
        const p = this.me, o = this.world.origin;
        // Out of the car there's nothing between them and it.
        if (this.net.friend(id)?.onFoot && weapon !== 'Run over') dmg *= weapon === 'Grenade' || weapon === 'Rocket' ? PvpConfig.footBlast : PvpConfig.footBullets;
        this.net.session.send({ k: 'hit', dmg: Math.round(dmg * 10000) / 10000, w: weapon, x: Math.round(o.toWorldX(p.x)), z: Math.round(o.toWorldZ(p.z)) }, id);
    }

    /**
     * PvP: the nearest other player's car within `range` and `cone` (radians either side of
     * (dx, dz)) with nothing solid in between, or null.
     */
    private nearestFoe(dx: number, dz: number, cone: number, range: number): RemotePlayer | null {
        if (!this.net?.battle) return null;
        const car = this.vehicle.root.position;
        const from = _from.copy(car).setY(car.y + 0.6);
        const len = Math.hypot(dx, dz) || 1;
        let best: RemotePlayer | null = null, bestD = range;
        for (const r of this.net.targetable()) {
            const p = r.place;
            const ox = p.x - car.x, oz = p.z - car.z, d = Math.hypot(ox, oz);
            if (d > bestD || d < 0.1) continue;
            const cos = (ox * dx + oz * dz) / (d * len);
            if (Math.acos(Math.max(-1, Math.min(1, cos))) > cone) continue;
            if (!this.clearLine(from, _to.copy(p).setY(p.y + (r.onFoot ? 0.3 : 0.8)), this.vehicle, r.car!)) continue;
            best = r; bestD = d;
        }
        return best;
    }

    /**
     * PvP ramming, every physics step: when our car touches another player's, whichever
     * of us is doing more of the closing reports the hit (both screens run this same rule).
     * Our own crash damage comes from the ordinary crash check, as with any solid object.
     * `(vx, vz)`: our velocity before this step (the impact has already slowed us after it).
     */
    private checkRams(dt: number, vx: number, vz: number): void {
        if (!this.net?.battle) return;
        for (const [id, t] of this.ramCooldown) {
            if (t - dt <= 0) this.ramCooldown.delete(id);
            else this.ramCooldown.set(id, t - dt);
        }
        const me = this.vehicle.body.translation();
        const myCollider = this.vehicle.body.collider(0);
        // Where the car is after this step: the drawn one only moves once a frame.
        const box = this.parkedCar(), drawn = this.vehicle.root.position;
        box.x += me.x - drawn.x;
        box.z += me.z - drawn.z;
        for (const r of this.net.targetable()) {
            if (this.ramCooldown.has(r.id)) continue;
            if (r.onFoot) {
                const speed = Math.hypot(vx, vz), dmg = Math.min(1, (speed - PvpConfig.runOverSafeSpeed) * PvpConfig.runOverPerSpeed);
                if (dmg <= 0 || Math.abs(r.place.y - me.y) > 2 || boxDistance(box, r.place.x, r.place.z) > OnFootConfig.radius + 0.15) continue;
                this.ramCooldown.set(r.id, PvpConfig.ramCooldown);
                this.hitPlayer(r.id, dmg, 'Run over');
                this.followCam.shake(0.4);
                continue;
            }
            const p = r.car!.root.position;
            const dx = p.x - me.x, dz = p.z - me.z, d = Math.hypot(dx, dz);
            if (d > 8 || d < 0.01) continue;
            let touching = false;
            const theirs = r.car!.body.collider(0);
            if (myCollider && theirs) this.physics.world.contactPair(myCollider, theirs, (m) => { if (m.numContacts() > 0) touching = true; });
            if (!touching) continue;
            const ram = ramming(vx, vz, r.state.vx, r.state.vz, dx / d, dz / d);
            const dmg = ramDamage(ram.closing);
            this.ramCooldown.set(r.id, PvpConfig.ramCooldown);
            if (ram.iRammed && dmg > 0) {
                this.hitPlayer(r.id, dmg, 'Ram');
                this.followCam.shake(0.7);
            }
        }
    }

    /**
     * Killed (in a battle also: wrecked or stranded). Alone and in co-op you can pay to come back
     * (App answers `died`): alone the game stands still until you choose, in a match the world goes on
     * for the others (host included: it keeps the clock and the horde). Nothing in the world is reset.
     */
    private wreck(reason: string): void {
        if (this._state !== 'playing') return;
        if (!this.net) {
            this.setState('wrecked');
            this.events.emit('died', { reason });
            return;
        }
        // Tell everyone (kill feed); in PvP the last player to hurt us recently gets the kill.
        const killed = this.footHealth <= 0;
        const credit = this.net.battle && (killed || this.stats.health <= 0) ? killCredit(this.lastAttack, this.time.elapsedReal) : null;
        const byZone = this.battle !== null && this.time.elapsedReal - this.zoneHurtAt < 2;
        const how = credit ? credit.weapon : byZone ? 'Zone' : killed ? 'Killed' : this.stats.health <= 0 ? 'Wrecked' : 'Out of fuel';
        if (byZone && !credit) reason = 'Caught outside the zone';
        this.net.session.send({ k: 'down', by: credit?.by ?? -1, w: how });
        this.feedDown(this.net.session.myId, credit?.by ?? -1, how);
        if (credit) reason = `${killed ? 'Killed' : 'Wrecked'} by ${this.net.who(credit.by).name}`;
        this.lastAttack = null;
        if (!this.walker) {
            this.audio?.crash(1);
            this.followCam.shake(0.8);
        }
        if (this.battle) {
            this.lowerScope();
            this.followCam.enabled = true; // to look round the player we're watching
            // One life: out, watching the others until someone wins.
            this.battle.knockOut(this.net.session.myId);
            this.watching = -1;
            this.setState('spectating');
            const left = this.battle.remaining.length;
            this.hud.banner(`${reason} — you're out`, left > 1 ? `${left} still fighting. Watching…` : 'Watching…', 4, 'skull');
            return;
        }
        this.setState('wrecked');
        this.events.emit('died', { reason });
    }

    /** Battle: the host calls it once one player is left (any player can be host, so all keep the book). */
    private checkBattle(): void {
        const b = this.battle, net = this.net;
        if (!b || !net || this.battleOver || !net.isHost || !b.over) return;
        const order = b.standings();
        net.session.send({ k: 'over', order });
        net.session.end(); // the room goes back to the lobby
        this.finishBattle(order);
    }

    /** Battle: the shrinking circle: its clock, the wall, the announcements, and the harm outside it. */
    private updateZone(): void {
        const zone = this.zone;
        if (!zone || this.battleOver) {
            this.zoneWall?.update(null, 0, 0);
            this.zoneState = null;
            return;
        }
        if (this.zoneStart === null) {
            if (this._state !== 'playing') return; // starts once we're in; the host's clock takes over from there
            this.zoneStart = performance.now();
        }
        const now = performance.now(), st = zone.at((now - this.zoneStart) / 1000), o = this.world.origin;
        this.zoneState = st;
        this.zoneWall ??= new ZoneWall(this.scene);
        this.zoneWall.update({ x: o.toRenderX(st.now.x), z: o.toRenderZ(st.now.z), r: st.now.r }, this.camera.position.y, now / 1000);

        const step = `${st.phase}:${st.shrinking}`;
        if (step !== this.zoneStep) {
            const first = this.zoneStep === '';
            this.zoneStep = step;
            if (first) this.hud.toast('Stay inside the blue circle — it shrinks', 3.5, 'zone', ZONE_BLUE);
            else if (st.shrinking) { this.hud.toast('The zone is closing in!', 3, 'zone', ZONE_BLUE); this.audio?.warning(); }
            else if (st.phase < ZoneConfig.phases.length) this.hud.toast('Zone closed — the next circle is on the map', 3, 'zone', ZONE_BLUE);
            else this.hud.toast('The zone is gone — last one standing wins', 3.5, 'zone', ZONE_BLUE);
        }

        // Outside it you lose health (paused too: in a match the world goes on).
        if ((this._state !== 'playing' && this._state !== 'paused') || this.cheats.invincible) return;
        const p = this.me;
        if (outside(st.now, o.toWorldX(p.x), o.toWorldZ(p.z)) <= 0) return;
        const dmg = st.damage * Math.min(0.1, this.time.realDt);
        this.zoneHurtAt = this.time.elapsedReal;
        this.unhurtTime = 0; // no healing back on foot while the zone eats at you
        if (this.walker) this.footHealth = Math.max(0, this.footHealth - dmg);
        else this.stats.health = Math.max(0, this.stats.health - dmg);
        this.zoneBite += dmg;
        if (this.zoneBite >= 0.03) {
            this.events.emit('damage', this.walker ? { amount: this.zoneBite, health: this.footHealth, player: true } : { amount: this.zoneBite, health: this.stats.health });
            this.zoneBite = 0;
        }
    }

    /** The zone line on the HUD, and the circles for the map (null outside a battle). */
    private zoneHud(wx: number, wz: number): { text: string; outside: boolean; now: ZoneState['now']; next: ZoneState['next'] } | null {
        const st = this.zoneState;
        if (!st) return null;
        const out = outside(st.now, wx, wz), secs = Math.ceil(st.secondsLeft);
        const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
        const text = out > 0 && this._state !== 'spectating' ? `Outside the zone · ${Math.ceil(out)} m`
            : st.secondsLeft <= 0 ? 'Zone gone'
            : st.shrinking ? `Zone closing · ${clock}` : `Zone shrinks in ${clock}`;
        return { text, outside: out > 0 && this._state !== 'spectating', now: st.now, next: st.next };
    }

    /** The battle is over (`order`: winner first): pay the winner, freeze, show the results. */
    private finishBattle(order: number[]): void {
        if (this.battleOver || !this.net) return;
        this.battleOver = true;
        const me = this.net.session.myId;
        const won = order[0] === me;
        if (won) {
            this.stats.coins += BattleConfig.winCoins;
            this.events.emit('coins', { amount: BattleConfig.winCoins, total: this.stats.coins });
        }
        const standings = order.map((id) => ({ id, ...this.net!.who(id), me: id === me }));
        this.setState('gameOver');
        this.events.emit('battleOver', { standings, won, prize: won ? BattleConfig.winCoins : 0 });
    }

    /** Out of a battle: whose car the camera follows (the one we watched, while they're still in). */
    private spectateTarget(): RemotePlayer | null {
        if (!this.net || !this.battle) return null;
        const alive = this.battle.remaining.filter((id) => id !== this.net!.session.myId && this.net!.friend(id));
        if (!alive.length) return null;
        if (!alive.includes(this.watching)) this.watching = alive[0];
        return this.net.friend(this.watching);
    }

    /** Watch the next (or previous) player still in the battle. */
    cycleSpectate(step: 1 | -1): void {
        if (this._state !== 'spectating' || !this.net || !this.battle) return;
        const alive = this.battle.remaining.filter((id) => id !== this.net!.session.myId && this.net!.friend(id));
        if (!alive.length) return;
        const i = alive.indexOf(this.watching);
        this.watching = alive[(i + step + alive.length) % alive.length];
        this.hud.setSpectating(this.watchingLabel());
    }

    private watchingLabel(): { name: string; color: string } | null {
        if (!this.net) return null;
        const r = this.spectateTarget();
        return r ? this.net.who(r.id) : null;
    }

    /**
     * Multiplayer: we've just been made host (the old one left). The world runs here now: take
     * over the zombies we were drawing; the clock, weather and pickups were already in step.
     */
    private becameHost(): void {
        this.zombies?.adoptMirrored(1 - this.dayNight.state.daylight);
        this.netGrabs = [];
        this.hud.toast('The host left — the world runs on your device now', 3.5, 'car');
    }

    /** Paid for: back on our feet. */
    revive(): void {
        if (this._state === 'wrecked') this.respawn();
    }

    /** Co-op: we left this world dead and haven't paid since, so we're still dead when we come back to it. */
    layDown(): void {
        if (this._state !== 'playing' || !this.net || this.battle) return;
        if (!this.walker) {
            const p = this.vehicle.position, x = p.x + 3;
            this.stepOut(x, this.world.heightAt(x, p.z), p.z, this.vehicle.yaw);
        }
        this.footHealth = 0;
        this.falling = SoldierConfig.fallSeconds;
        this.setState('wrecked');
        this.events.emit('died', { reason: 'You died here before' });
    }

    /**
     * Back after dying: on foot, a bit away from the horde, which doesn't see us for a moment.
     * Our car stays where it is, as it is. Coins, kills, weapons and the clock carry on.
     */
    private respawn(): void {
        const o = this.world.origin, gen = this.world.generator, p = this.me;
        const here = { x: o.toWorldX(p.x), z: o.toWorldZ(p.z) };
        const zombies: { x: number; z: number }[] = [];
        this.zombies?.blips(p.x, p.z, 300, this.blips);
        for (let i = 0; i < this.blips.length; i += 3) zombies.push({ x: here.x + this.blips[i], z: here.z + this.blips[i + 1] });
        const trunks: Obstacle[] = [];
        const free = (x: number, z: number) => {
            if (gen.isUnderwater(x, z) || gen.slope(x, z) > 25) return false;
            trunks.length = 0;
            this.treeField?.near(x, z, 1.5, trunks);
            const rx = o.toRenderX(x), rz = o.toRenderZ(z);
            return !trunks.length && this.obstacles.every((b) => boxDistance(b, rx, rz) > 1.5);
        };
        const spot = respawnSpot(here, this.net?.friendPlaces() ?? [], zombies, free, Math.random() * Math.PI * 2)
            ?? { ...gen.dryNear(here.x, here.z), yaw: this.walker?.yaw ?? this.vehicle.yaw };
        const x = o.toRenderX(spot.x), z = o.toRenderZ(spot.z);
        this.stopWalking();
        this.footHealth = 1;
        this.settings.footView = 'first';
        this.falling = 0;
        this.calmDown();
        this.stamina.reset();
        this.breath.reset();
        this.horde = [];
        this.netGrabs = [];
        this.netAttackers = 0;
        this.refuel = null;
        this.clawDamage = this.unhurtTime = 0;
        this.emptyTime = this.stalledTime = 0;
        this.world.prepare(x, z);
        this.stepOut(x, this.world.heightAt(x, z), z, spot.yaw);
        this.shieldTime = RespawnConfig.shield;
        this.setState('playing');
        this.hud.banner('Back on your feet', `The zombies won't notice you for ${RespawnConfig.shield} seconds`, 4, 'shield');
    }

    /** End the run (out of fuel, wrecked, …). */
    endRun(reason: string): void {
        if (this._state !== 'playing' && this._state !== 'wrecked') return;
        this.setState('gameOver');
        this.events.emit('runOver', { reason });
    }

    /** Runs at exactly 60 Hz while playing. */
    private fixedUpdate(dt: number): void {
        if (this.walker) { this.walkStep(this.walker, dt); return; }
        const controls = this.controller.update(this.input, dt);
        const v = this.vehicle.physics;
        if (this.cheats.infiniteFuel) this.stats.fuel = 1;
        const dead = this.broken || this._state === 'wrecked'; // the car, or whoever was driving it
        v.engineOn = this.stats.fuel > 0 && !dead;
        if (dead) {
            // Dead: it rolls to a stop and stays there.
            controls.throttle = v.speed < -0.5 ? 1 : 0;
            controls.brake = Math.max(controls.brake, v.speed > 0.5 ? 0.25 : 0);
            controls.handbrake = controls.handbrake || Math.abs(v.speed) < 2;
            controls.boost = false;
        }
        if (this.refuel) this.pourFuel(controls, dt);
        if (this.horde.length) applyHordeForces(this.vehicle.body, this.horde, this.stats.time, dt);
        this.vehicle.fixedUpdate(controls, dt);
        this.rivals.fixedUpdate(dt);
        // Burn with the pedal that's actually driving (S drives in reverse).
        const pedal = v.drivetrain.gear < 0 ? controls.brake : controls.throttle;
        if (!this.refuel && !this.broken && burnFuel(this.stats, VehicleConfig.fuel, pedal, v.boosting, dt)) this.events.emit('fuelEmpty', {});
        // The speed going in: after the step a crash has already taken it off (for crash and ram damage).
        const pre = this.vehicle.body.linvel(), preVX = pre.x, preVZ = pre.z;
        this.physics.step();
        this.vehicle.postPhysics();
        this.checkRams(dt, preVX, preVZ);
        this.rivals.postPhysics();
        this.detectImpacts(dt, preVX, preVZ);
    }

    /** Landings and crashes (see CrashMeter). `(vx, vz)`: our velocity going into the physics step. */
    private detectImpacts(dt: number, vx: number, vz: number): void {
        const v = this.vehicle.body.linvel(), d = VehicleConfig.durability;
        const news = this.crashes.step(v.x - vx, v.z - vz, v.y, this.vehicle.physics.groundedWheels > 0, dt, d);
        if (!news) return;
        if (news.began) {
            this.charged = 0;
            this.audio?.impact(Math.max((news.began.landing - 3) / 12, (news.began.recent + 4) / 16));
        }
        // Solid crashes (not landings) get the crunch sound, louder the harder they were.
        if (news.crunch !== undefined && news.crunch > d.safeCrashSpeed) this.audio?.crash(Math.min(1, (news.crunch - d.safeCrashSpeed) / 15));
        if (!news.charge) return;
        const { crash, landing } = news.charge;
        const total = this.cheats.invincible || this.shielded || this._state !== 'playing' ? 0 : crashDamage(crash, landing, d);
        const damage = Math.max(0, total - this.charged);
        this.charged = Math.max(this.charged, total);
        this.lastHit = { crash, landing, damage: this.charged };
        if (damage > 0) {
            const lost = applyDamage(this.stats, damage * VehicleConfig.durability.damageTaken);
            if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
            // (Whether the car came through it, after this very hit.)
            if (lost > 0) this.hurtPlayer(lost * OnFootConfig.vehicleInjuryFactor, true, this.stats.health > 0);
        }
    }

    /** The horde: move, fight, and turn what happened into damage, kills and coins. */
    private updateZombies(dt: number): void {
        if (!this.zombies) return;
        if (this.mirrorsHorde) { this.mirrorZombies(dt); return; }
        const walker = this.walker;
        const body = walker ? { x: 0, y: 0, z: 0 } : this.vehicle.body.linvel();
        const o = this.world.origin;
        this.camera.getWorldDirection(this.bearingDir);
        this.zctx = {
            car: this.me, carYaw: walker?.yaw ?? this.vehicle.yaw, carVX: body.x, carVZ: body.z, onFoot: walker !== null, safe: this.shielded || this.riding !== null, doorOpen: this.towerOpen,
            viewYaw: Math.atan2(this.bearingDir.x, this.bearingDir.z),
            night: 1 - this.dayNight.state.daylight, runTime: this.stats.time, nights: this.stats.nights,
            ...difficulty(this.stats.nights),
            crowd: GameplayConfig.difficultyLevels[this.difficulty].zombies,
            town: this.world.generator.sample(o.toWorldX(this.me.x), o.toWorldZ(this.me.z)).town,
            toWorldX: (x) => o.toWorldX(x), toWorldZ: (z) => o.toWorldZ(z),
        };
        if (this.net) {
            // Host: friends' trucks are targets too; what happens to them is sent to them.
            this.net.targets(this.netTargetIds, this.netTargets);
            this.zctx.others = this.netTargets;
        }
        const r = this.zombies.update(dt, this.zctx);
        if (this.net) r.others.forEach((h, i) => this.net!.queueHurt(this.netTargetIds[i], h));
        // Our own truck while paused or wrecked (multiplayer keeps the horde going): no shoving it about.
        if (this._state !== 'playing') r.slowdown = 0;
        this.attackers = r.attackers;
        if (walker) {
            // A person, not a truck: claws hurt far more.
            const hurt = r.attackers * OnFootConfig.clawPerSecond * (this.sliding ? OnFootConfig.slide.harm : 1) * dt;
            this.clawing = r.attackers;
            r.damage = r.slowdown = 0;
            r.contacts.length = 0;
            this.hurtPlayer(hurt);
        } else if (this.broken) {
            // The car has nothing left to lose: they're reaching in through the windows.
            this.hurtPlayer(r.attackers * OnFootConfig.clawPerSecond * OnFootConfig.deadCarShelter * dt);
            this.clawing = r.attackers * 0.6;
            r.damage = 0;
        } else this.clawing = r.attackers * 0.25; // at the doors, not at you
        this.bossAndDogs(r);
        this.horde = dt > 0 ? r.contacts : [];
        // A crowd hanging on: tell the player what's happening (and what to do), now and then.
        this.hordeWarned -= dt;
        const grabbing = r.contacts.filter((c) => c.grab).length;
        if (grabbing >= 1) this.tip('grabbed');
        if (grabbing >= 6 && this.hordeWarned <= 0 && !this.broken) {
            this.hordeWarned = 12;
            this.hud.toast(`${grabbing} zombies are hanging on — floor it, boost${this.weapons.grenades ? ', or throw a grenade' : ''}!`, 2.5, 'warning');
        }
        if (r.slowdown > 0) {
            // Ran something down: jolt the camera, harder the faster you hit (several at once stack up).
            const speed = Math.hypot(body.x, body.z);
            const hits = Math.max(1, r.hits.length);
            this.followCam.shake(Math.min(0.55, (0.18 + speed * 0.01) * (1 + 0.3 * (hits - 1))));
            const k = Math.max(0.5, 1 - r.slowdown);
            this.vehicle.body.setLinvel({ x: body.x * k, y: body.y, z: body.z * k }, true);
        }
        this.handleZombieReport(r);
        this.updateBossBar();
    }

    /** What the dogs and the boss did to us this frame: bites, a charge or a slam landing, the ground shaking. */
    private bossAndDogs(r: ZombieReport): void {
        const walker = this.walker;
        if (r.bites > 0 && walker) { this.bittenHard(1); this.hurtPlayer(r.bites); this.followCam.shake(0.12); }
        for (const q of r.quakes) {
            const d = Math.hypot(q.x - this.me.x, q.z - this.me.z);
            this.followCam.shake(Math.max(0, 0.8 * (1 - d / 30)));
            this.audio?.hitZombie(q.x, q.y, q.z, 1);
            for (let i = 0; i < 6; i++) {
                const a = (i / 6) * Math.PI * 2;
                _impact.set(q.x + Math.sin(a) * 1.5, q.y + 0.1, q.z + Math.cos(a) * 1.5);
                this.dust.puff(_impact, UP_NORMAL, 'dirt');
            }
        }
        for (const b of r.blows) {
            this.followCam.shake(0.6);
            if (this.riding !== null || this._state !== 'playing') continue;
            if (walker) { this.bittenHard(OnFootConfig.bitten.blow); this.hurtPlayer(b.damage); walker.shove(b.nx * b.shove, 3.5, b.nz * b.shove); continue; }
            if (this.broken) { this.hurtPlayer(b.damage * OnFootConfig.deadCarShelter); continue; }
            if (!this.cheats.invincible && !this.shielded) {
                const lost = applyDamage(this.stats, b.carDamage * VehicleConfig.durability.damageTaken);
                if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
                if (!this.net) this.hurtPlayer(lost * OnFootConfig.vehicleInjuryFactor, true);
            }
            // Knocked aside and rocked, like a crawler going off next to it.
            const imp = b.shove * 1000, car = this.me;
            this.vehicle.body.applyImpulseAtPoint({ x: b.nx * imp, y: imp * 0.4, z: b.nz * imp }, { x: car.x - b.nx * 0.8, y: car.y + 0.3, z: car.z - b.nz * 0.8 }, true);
        }
    }

    /**
     * The Brute's weight: each footfall thuds and jolts the view (harder the nearer, and when it runs),
     * and its roar shakes the ground under you for as long as it lasts.
     */
    private feelTheBrute(r: { stomps: { x: number; y: number; z: number; power: number }[]; voices: { kind: string; type?: string; x: number; z: number }[] }): void {
        for (const s of r.stomps) {
            this.audio?.stomp(s.x, s.y, s.z, s.power);
            const d = Math.hypot(s.x - this.me.x, s.z - this.me.z), near = Math.max(0, 1 - d / 45);
            this.followCam.thump(s.power * near * near * (this.walker ? 1 : 0.6));
        }
        for (const v of r.voices) {
            if (v.type !== 'boss' || v.kind !== 'roar') continue;
            const near = Math.max(0, 1 - Math.hypot(v.x - this.me.x, v.z - this.me.z) / 70);
            this.followCam.rumble(near, 2.6);
        }
    }

    /**
     * The Brute near: the first time each night, the tip on how to fight it. No banner, no health bar, nothing
     * on the screen: it gives itself away by its footsteps and its roar.
     */
    private updateBossBar(): void {
        const s = this.zombies?.bossStatus(this.me.x, this.me.z, 150) ?? null;
        if (s && this.bossWarned !== this.stats.nights && this._state === 'playing') {
            this.bossWarned = this.stats.nights;
            this.tip('boss');
        }
        this.hud.bossBar(null);
    }

    /** We killed the boss (ours, or the host says so). */
    private bossKilled(): void {
        this.stats.bosses++;
    }

    /** What the boss leaves (WORLD position): coins and ammo, and a gun or else supplies, for whoever picks them up. */
    private bossLoot(x: number, y: number, z: number): void {
        const b = GameplayConfig.zombies.boss;
        this.dropItem('coin', x, z, y, b.coins, 0);
        const rest: PickupType[] = Array(b.ammo).fill('gun'); // ('gun' is a box of rifle rounds)
        if (this.dropRng() < b.gunChance) rest.push(ammoOrGun(0, this.dropRng(), true));
        else rest.push('repair', 'fuel', ...Array<PickupType>(b.grenades).fill('grenade'));
        rest.forEach((type, i) => this.dropItem(type, x, z, y, 1, ((i + 1) / (rest.length + 1)) * Math.PI * 2)); // all round the coins
    }

    /**
     * Turn what zombies did (to the truck, or to bullets and blasts) into gore, sound,
     * coins, drops and damage. The same for every cause of death.
     */
    /**
     * Guest: what our own kills (run down, or shot dead) did here before the host knew: the gore and
     * the sounds. The kills themselves are counted when the host's 'kill' comes, as always.
     */
    private showPredicted(r: ZombieReport): void {
        const o = this.world.origin, now = performance.now();
        const note = (x: number, z: number) => this.predicted.push({ x: o.toWorldX(x), z: o.toWorldZ(z), t: now });
        for (const h of r.hits) {
            this.blood.hit(h.x, h.y, h.z, h.vx, h.vz);
            this.audio?.hitZombie(h.x, h.y + 1, h.z, Math.min(1, Math.hypot(h.vx, h.vz) / 15 + 0.3));
            note(h.x, h.z);
        }
        for (const h of r.headshots) { this.blood.head(h.x, h.y, h.z, h.dx, h.dz); this.audio?.hitZombie(h.x, h.y, h.z, 1); note(h.x, h.z); }
        this.comeOff(r.parts);
        for (const s of r.spurts) this.blood.spurt(s.x, s.y, s.z, s.force, this.time.frameDt);
        for (const l of r.landings) this.blood.pool(l.x, l.z);
        for (const m of r.smears) this.blood.smear(m.x, m.z, m.yaw, 1.4, 0.7);
        for (const k of r.kills) this.predicted.push({ x: k.x, z: k.z, t: now }); // where its body will land, near enough
    }

    /** Parts of zombies on their way off: they fly, and it's messy where they were. */
    private comeOff(parts: readonly LoosePart[]): void {
        for (const p of parts) {
            const at = this.severed.where(p, _from), d = Math.hypot(p.vx, p.vz) || 1;
            if (this.settings.gore !== 'low') this.severed.add(p);
            this.blood.stump(at.x, at.y, at.z, p.vx / d, p.vz / d);
            this.audio?.meleeHit('chop', at.x, at.y, at.z, false);
        }
    }

    /** Guest: our bullets in these zombies; any surely killed die here now (the host still gets the shot). */
    private predictShots(handles: number[], fromX: number, fromZ: number, n: number, head: (handle: number) => boolean, hit?: ZombieHit, part = 0): Set<number> {
        const o = this.world.origin, ctx = { toWorldX: (x: number) => o.toWorldX(x), toWorldZ: (z: number) => o.toWorldZ(z) };
        const r = emptyReport(), dead = new Set<number>();
        for (const h of handles) if (this.zombies!.predictShot(h, fromX, fromZ, n, head(h), ctx, r, hit, part)) dead.add(h);
        this.showPredicted(r);
        for (const v of r.voices) this.audio?.zombieVoice(v.kind, v.x, v.y, v.z, v.type);
        return dead;
    }

    /**
     * Guest: the host's gore at (x, z) WORLD is for a kill we've already shown here (within `near` m,
     * in the last 1.5 s)? Then it's skipped. `keep`: a match stays, for the body's landing pool too.
     */
    private seenHere(x: number, z: number, near = 2.5, keep = false): boolean {
        const now = performance.now();
        this.predicted = this.predicted.filter((p) => now - p.t < 1500);
        const i = this.predicted.findIndex((p) => Math.hypot(p.x - x, p.z - z) < near);
        if (i < 0) return false;
        if (!keep) this.predicted.splice(i, 1);
        return true;
    }

    /** Our shot number `shot` killed one (again for each). */
    private shotKilled(shot: number, melee: boolean): void {
        if (melee) this.stats.slashes++;
        const n = (this.shotKills.get(shot) ?? 0) + 1;
        this.shotKills.set(shot, n);
        if (this.shotKills.size > 12) this.shotKills.delete(this.shotKills.keys().next().value!);
        if (n === 2) this.stats.doubles++;
        if (n === 3) this.stats.triples++;
        if (n === 2 || n === 3) this.hud.multiKill(n);
    }

    /** `by`: a friend's doing. `shot`: one shot's work (see shotKilled), with a melee weapon or not. */
    private handleZombieReport(r: ZombieReport, by?: number, shot?: number, melee = false): void {
        this.net?.queueFx(r);
        for (const h of r.hits) this.blood.hit(h.x, h.y, h.z, h.vx, h.vz);
        for (const w of r.wounds) {
            this.blood.wound(w.x, w.y, w.z, w.dx, w.dz);
            this.audio?.hitZombie(w.x, w.y, w.z, 0.4);
        }
        for (const h of r.headshots) {
            this.blood.head(h.x, h.y, h.z, h.dx, h.dz);
            this.audio?.hitZombie(h.x, h.y, h.z, 1);
            if (by === undefined && h.shot) this.hud.headshot(); // a friend's: theirs to see
        }
        this.comeOff(r.parts);
        if (r.knockouts && by === undefined) this.tip('knockout');
        for (const s of r.spurts) this.blood.spurt(s.x, s.y, s.z, s.force, this.time.frameDt);
        for (const l of r.landings) this.blood.pool(l.x, l.z);
        for (const m of r.smears) this.blood.smear(m.x, m.z, m.yaw, 1.4, 0.7);
        if (r.kills.length && r.hits.length && !this.walker) this.bloodyTires = BLOODY_TIRE_METRES;
        for (const v of r.voices) this.audio?.zombieVoice(v.kind, v.x, v.y, v.z, v.type);
        this.feelTheBrute(r);
        // The flesh-impact sound for each zombie hit (the audio side caps how many stack up).
        for (const h of r.hits) this.audio?.hitZombie(h.x, h.y + 1, h.z, Math.min(1, Math.hypot(h.vx, h.vz) / 15 + 0.3));
        const zc = GameplayConfig.zombies;
        for (const a of r.arrivals) {
            if (a.type !== 'dog' || this.dogsWarned === this.stats.nights) continue;
            this.dogsWarned = this.stats.nights;
            this.hud.toast('Dogs are hunting — one bullet drops each', 3, 'warning');
            this.tip('dogs');
        }
        for (const k of r.kills) {
            if (k.byBoss) continue; // thrown by the boss's slam: nobody's kill, no coins
            // Whose kill: a friend's truck ran it down, a friend's shot / grenade (`by`), or ours.
            const killer = k.car !== undefined ? this.netTargetIds[k.car] : by;
            if (killer !== undefined && this.net) {
                this.net.session.send({ k: 'kill', type: k.type, x: Math.round(k.x), y: Math.round(k.y), z: Math.round(k.z), ...(k.head ? { head: true } : {}), ...(shot && k.car === undefined ? { s: shot, ...(melee ? { melee } : {}) } : {}) }, killer);
            } else {
                this.stats.kills++;
                if (k.head) this.stats.headshots++;
                if (shot && k.car === undefined) this.shotKilled(shot, melee);
                if (!this.walker) this.tip('firstKill');
                this.events.emit('zombieKilled', { x: k.x, z: k.z, total: this.stats.kills });
                if (k.type === 'boss') this.bossKilled();
            }
            if (k.type === 'boss') { this.bossLoot(k.x, k.y, k.z); continue; }
            if (melee && k.car === undefined && k.type !== 'crawler') this.dropItem('bone', k.x, k.z, k.y, 1, this.dropRng() * Math.PI * 2);
            if (k.type === 'dog') { this.dropItem('coin', k.x, k.z, k.y, zc.dogs.coins, this.dropRng() * Math.PI * 2); continue; }
            // Loot falls for everyone, whoever made the kill (the host decides it).
            // Only coins, and rarely (see GameplayConfig.zombies): most zombies leave nothing.
            if (this.dropRng() < (k.head ? zc.headshotCoinChance : zc.coinDropChance)) this.dropItem('coin', k.x, k.z, k.y, zc.coinsPerDrop, this.dropRng() * Math.PI * 2);
        }
        for (const e of r.explosions) this.detonate(e.x, e.y, e.z, 'crawler');
        // Claws tick every frame; the screen flashes in visible steps, not 60 tiny ones.
        this.hurtLocal(r.damage, r.kills.length > 0);
        // In a match the car takes it all until it's wrecked; then it's the driver's turn.
        if (!this.net && !this.walker && !this.broken && !this.shielded && r.damage > 0) this.hurtPlayer(r.damage * OnFootConfig.vehicleInjuryFactor, true); // they're at the car, not at you
    }

    /**
     * Multiplayer guest: the zombies are the host's. Glide them to the latest snapshot, groan,
     * and let the ones the host says are touching us push on the truck.
     */
    private mirrorZombies(dt: number): void {
        const o = this.world.origin, ctx = { toWorldX: (x: number) => o.toWorldX(x), toWorldZ: (z: number) => o.toWorldZ(z) };
        const r = this.zombies!.mirror(dt, this.me, ctx);
        // Our own car running them down: they fly now, here; the host hears of it after.
        if (!this.walker && this.riding === null && dt > 0 && this._state === 'playing' && this.net) {
            const v = this.vehicle.body.linvel(), p = this.vehicle.root.position;
            const hurt = { damage: 0, slowdown: 0, attackers: 0, contacts: [] };
            const claims = this.zombies!.predictRunOver({ x: p.x, y: p.y, z: p.z, yaw: this.vehicle.yaw, vx: v.x, vz: v.z }, ctx, r, hurt);
            if (claims.length) {
                this.net.session.send({ k: 'zrun', z: claims }, this.net.session.room?.hostId);
                if (hurt.slowdown > 0) {
                    this.followCam.shake(Math.min(0.55, 0.18 + Math.hypot(v.x, v.z) * 0.01));
                    const k = Math.max(0.5, 1 - hurt.slowdown);
                    this.vehicle.body.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true);
                }
                this.hurtLocal(hurt.damage, true);
                this.bloodyTires = BLOODY_TIRE_METRES;
            }
        }
        this.showPredicted(r);
        for (const v of r.voices) this.audio?.zombieVoice(v.kind, v.x, v.y, v.z, v.type);
        this.feelTheBrute(r);
        const fresh = performance.now() - this.netGrabsAt < 300;
        this.horde = dt > 0 && fresh && !this.walker && this._state === 'playing' ? this.netGrabs : [];
        this.attackers = !fresh ? 0 : this.walker || this.broken ? this.netAttackers : this.netGrabs.filter((c) => c.grab).length;
        this.clawing = this.attackers * (this.walker ? 1 : this.broken ? 0.6 : 0.25);
        this.updateBossBar();
    }

    /**
     * A blast at (x, y, z) RENDER space: fire, smoke, sound, shake, gore, and every zombie
     * within the blast radius dies (crawlers caught in it go off too). A crawler going off
     * also hurts and shoves the truck if it's close; a grenade never does.
     */
    private detonate(x: number, y: number, z: number, kind: 'crawler' | 'grenade' | 'rocket' | 'car', radius = GameplayConfig.explosions.radius, by?: number): void {
        const ex = GameplayConfig.explosions;
        this.explosions.spawn(x, y, z, 1);
        this.audio?.explosion(x, y, z, 1);
        if (kind !== 'car') {
            this.blood.hit(x, y - 0.5, z, 0, 0);
            this.blood.pool(x, z, 3);
            this.rivals.blast(x, z, radius, RivalConfig.damageTaken[kind], kind !== 'crawler');
        }
        const car = this.me;
        const d = Math.hypot(car.x - x, car.z - z);
        this.followCam.shake(Math.max(0, 0.9 * (1 - d / 40)));
        // PvP: our own grenade / rocket hurts the players it catches (the thrower decides, like bullets).
        const ours = by === undefined || by === this.net?.session.myId;
        if (this.net?.battle && ours && (kind === 'grenade' || kind === 'rocket')) {
            for (const r of this.net.targetable()) {
                const p = r.place;
                const dmg = blastDamage(Math.hypot(p.x - x, p.z - z), radius);
                if (dmg > 0) this.hitPlayer(r.id, dmg, kind === 'rocket' ? 'Rocket' : 'Grenade');
            }
        }
        if (this.mirrorsHorde) {
            // Guest: the horde is the host's. Our own grenade / rocket: ask the host to blast it.
            // (A crawler going off was the host's doing already.)
            if (kind === 'grenade' || kind === 'rocket') {
                const o = this.world.origin;
                this.net!.session.send({ k: 'zblast', x: Math.round(o.toWorldX(x) * 10) / 10, z: Math.round(o.toWorldZ(z) * 10) / 10, r: radius }, this.net!.session.room?.hostId);
            }
        } else if (this.zombies && this.zctx) {
            const r = emptyReport();
            this.zombies.blast(x, z, radius, this.zctx, r);
            this.handleZombieReport(r, by);
            if (this.net && (kind === 'grenade' || kind === 'rocket')) this.net.queueBlast(x, y, z, by ?? this.net.session.myId);
        }
        if (this.riding !== null) { /* the driver's car takes it, and passes on what comes through */ }
        else if (kind === 'crawler' && d < radius && this.walker) {
            const k = 1 - d / radius, nx = d > 0.1 ? (car.x - x) / d : 0, nz = d > 0.1 ? (car.z - z) / d : 0;
            this.hurtPlayer(OnFootConfig.crawlerDamage * k);
            this.walker.shove(nx * 8 * k, 4 * k, nz * 8 * k);
        } else if (kind === 'crawler' && d < radius) {
            const k = 1 - d / radius;
            if (this.broken) this.hurtPlayer(OnFootConfig.crawlerDamage * OnFootConfig.deadCarShelter * k);
            else if (!this.cheats.invincible && !this.shielded) {
                const lost = applyDamage(this.stats, ex.crawlerDamage * k * VehicleConfig.durability.damageTaken);
                if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
                if (!this.net) this.hurtPlayer(lost * OnFootConfig.vehicleInjuryFactor, true);
            }
            // Shove: away from the blast and a little up, at a point offset towards the blast (it rocks the truck).
            const nx = d > 0.1 ? (car.x - x) / d : 0, nz = d > 0.1 ? (car.z - z) / d : 0;
            const imp = ex.crawlerShove * k;
            this.vehicle.body.applyImpulseAtPoint({ x: nx * imp, y: imp * 0.6, z: nz * imp }, { x: car.x - nx * 0.8, y: car.y + 0.3, z: car.z - nz * 0.8 }, true);
        }
    }

    private createRivals(): RivalManager {
        const gen = this.world.generator, origin = this.world.origin;
        const cars = this.cars;
        void cars.load();
        return new RivalManager({
            ground: gen, origin, cars, pickups: this.pickups,
            solidAt: (x, z) => this.world.chunks.hasColliderAt(x, z),
            clearShot: (from, to, rival) => this.clearLine(from, to, rival, this.walker ?? this.vehicle),
            obstaclesNear: (x, z, radius) => {
                const out: Obstacle[] = [];
                this.treeField?.near(x, z, radius, out); // rebuilt from world coordinates
                for (const h of this.houses?.obstacles ?? []) {
                    const wx = origin.toWorldX(h.x), wz = origin.toWorldZ(h.z);
                    if (Math.hypot(wx - x, wz - z) < radius + 10) out.push({ ...h, x: wx, z: wz });
                }
                this.worldProps?.near(x, z, radius, out); // wrecks and roadblocks are solid
                for (const { spot, car, config } of this.found.shown.values()) {
                    if (Math.hypot(spot.x - x, spot.z - z) < radius + 5) out.push({ ...carBox(car, config), x: spot.x, z: spot.z });
                }
                return out;
            },
        });
    }

    /** Rival survivors: drive them, then turn what they did into damage, sounds, loot and coins. */
    private updateRivals(dt: number): void {
        const v = this.walker ? { x: 0, z: 0 } : this.vehicle.body.linvel();
        const r = this.rivals.update(dt, {
            player: this.me, playerVX: v.x, playerVZ: v.z,
            runTime: this.stats.time, night: this.dayNight.state.daylight < 0.45,
            level: GameplayConfig.difficultyLevels[this.difficulty].rivals, alpha: this.time.alpha,
        });
        if (r.spotted > 0) {
            this.hud.toast('A survivor has spotted you!', 2.5, 'warning');
            this.audio?.warning();
        }
        for (const s of r.shots) {
            this.weapons.addTracer(s.from, s.to);
            this.audio?.gunshotAt(s.from.x, s.from.y, s.from.z);
            if (s.hit) {
                const p = _screen.copy(s.from).applyMatrix4(this.camera.matrixWorldInverse);
                this.hud.hitFrom(Math.atan2(p.x, -p.z));
            }
        }
        if (this.walker || this.broken) this.hurtPlayer(r.damage * OnFootConfig.bulletFactor * (this.walker ? 1 : OnFootConfig.deadCarShelter));
        else if (r.damage > 0 && !this.cheats.invincible) {
            const lost = applyDamage(this.stats, r.damage * VehicleConfig.durability.damageTaken);
            if (lost > 0) this.events.emit('damage', { amount: lost, health: this.stats.health });
            this.hurtPlayer(lost * OnFootConfig.vehicleInjuryFactor, true);
        }
        for (const k of r.kills) this.rivalDied(k.rival, k.byPlayer);
        this.rivalsVsZombies(dt);
        this.audio?.rivalEngines(this.rivals.rivals.filter((o) => o.near && o.state !== 'wreck' && o.fuel > 0).map((o) => {
            const p = o.car.root.position, { idleRpm, redlineRpm } = o.config.engine;
            const revs = THREE.MathUtils.clamp((o.car.physics.drivetrain.rpm - idleRpm) / (redlineRpm - idleRpm), 0, 1);
            return { id: o.id, x: p.x, y: p.y, z: p.z, revs, sound: o.config.sound };
        }));
    }

    private rivalDied(rival: Rival, byPlayer: boolean): void {
        const p = rival.car.root.position;
        this.detonate(p.x, p.y, p.z, 'car');
        const loot = rivalLoot(rival);
        // Scattered around the wreck, clear of its body.
        loot.forEach((type, i) => {
            const a = (i / loot.length) * Math.PI * 2 + rival.heading + Math.PI / 2;
            this.pickups.drop(type, rival.x + Math.sin(a) * 4.5, rival.z + Math.cos(a) * 4.5, p.y, 1, a);
        });
        if (!byPlayer) return;
        this.stats.rivals++;
        this.stats.coins += rival.type.coins;
        this.events.emit('coins', { amount: rival.type.coins, total: this.stats.coins });
        this.hud.toast(`Survivor killed  +${rival.type.coins} coins${loot.length ? ' — grab the loot' : ''}`, 3, 'skull');
    }

    /** Rivals run zombies over, and get clawed when they're slow. None of it counts as the player's kills. */
    private rivalsVsZombies(dt: number): void {
        if (!this.zombies || !this.zctx || dt <= 0) return;
        for (const o of this.rivals.rivals) {
            if (!o.near || o.state === 'wreck') continue;
            const p = o.car.root.position, v = o.car.body.linvel();
            const report = emptyReport();
            const clawing = this.zombies.carContact(p.x, p.y, p.z, v.x, v.z, this.zctx, report);
            report.kills = [];
            this.handleZombieReport(report);
            this.rivals.hurt(o, clawing * GameplayConfig.zombies.attackDamagePerSecond * o.maxHealth * dt, false);
        }
    }

    /** Nothing solid between two cars (RENDER space points on each). */
    private clearLine(from: THREE.Vector3, to: THREE.Vector3, shooter: Vehicle, target: { body: Vehicle['body'] }): boolean {
        const dir = to.clone().sub(from);
        const dist = dir.length();
        if (dist < 0.5) return true;
        const hit = this.physics.castRay(from, dir.divideScalar(dist), dist, shooter.body);
        return !hit || hit.collider.parent()?.handle === target.body.handle;
    }

    private canHitRival(r: Rival): boolean {
        const from = this.vehicle.root.position.clone();
        from.y += 0.6;
        return r.near && this.clearLine(from, this.rivals.targetPoint(r, new THREE.Vector3()), this.vehicle, r.car);
    }

    /** Aim (auto or manual), fire while F is held, throw grenades with G, fly grenades. */
    private updateWeapons(dt: number): void {
        if (this.riding !== null) this.input.consumePressed('aim'); // no scope from a car
        if (this.walker) { this.updateFootGuns(this.walker, dt); return; }
        const w = GameplayConfig.weapons;
        this.weapons.prepare();
        if (this.input.consumePressed('switchWeapon') || this.wheelSwitch()) {
            if (this.weapons.switchWeapon()) this.hud.toast(`${this.weapons.weapon.name} selected`, 1.2, 'ammo');
            else if (this.weapons.hasEquippedWeapon) this.hud.toast('That weapon has no ammo', 1.2, 'ammo');
        }
        const car = this.vehicle.root.position;
        // On a touch screen both thumbs are driving: the gun always aims itself.
        const manual = this.settings.aimMode === 'manual' && !this.touch;
        this.aimHandle = -1;
        let rival: Rival | null = null;
        let foe: RemotePlayer | null = null;
        let aim: THREE.Vector3 | null = null;
        let missed: RayHit | null = null;
        // No rounds left: nothing to aim at (no reticle either).
        if (this.weapons.hasGun && this.weapons.ammo > 0) {
            let dx: number, dz: number;
            if (manual) {
                this.camera.getWorldDirection(this.bearingDir);
                dx = this.bearingDir.x; dz = this.bearingDir.z;
            } else {
                dx = Math.sin(this.vehicle.yaw); dz = Math.cos(this.vehicle.yaw);
            }
            const range = this.weapons.weapon.range;
            this.aimHandle = this.zombies?.findTarget(car.x, car.z, dx, dz, manual ? w.manualCone : w.autoCone, range) ?? -1;
            aim = this.aimHandle >= 0 ? this.zombies!.targetPoint(this.aimHandle, this.aimTarget) : null;
            // Rivals chase from behind, so automatic aim covers them all round. The nearer target wins.
            rival = this.rivals.findTarget(car.x, car.z, dx, dz, manual ? w.manualCone : Math.PI,
                aim ? Math.min(range, aim.distanceTo(car)) : range, (r) => this.canHitRival(r));
            if (rival) {
                this.aimHandle = -1;
                aim = this.rivals.targetPoint(rival, this.aimTarget);
            }
            // PvP: other players too, all round like rivals (they come at you from behind). Nearest wins.
            foe = this.nearestFoe(dx, dz, manual ? w.manualCone : Math.PI, aim ? Math.min(range, aim.distanceTo(car)) : range);
            if (foe) {
                this.aimHandle = -1;
                rival = null;
                const fp = foe.place;
                aim = this.aimTarget.set(fp.x, fp.y + (foe.onFoot ? 0.3 : 0.8), fp.z);
            }
            // Manual with nothing in the crosshair: shoot where the camera looks anyway (the tracer stops at the gun's range).
            if (!aim && manual) {
                const from = this.weapons.muzzlePosition(this.aimTarget);
                missed = this.physics.castRay(from, this.bearingDir, this.weapons.weapon.range, this.vehicle.body);
                aim = from.addScaledVector(this.bearingDir, missed?.distance ?? this.weapons.weapon.range);
            }
        }
        const pressed = this.input.consumePressed('fire');
        if (pressed && !this.weapons.hasGun) this.hud.toast('No gun yet — look for rifle rounds (blue glow)', 2, 'ammo');
        else if (pressed && this.weapons.ammo <= 0) this.outOf(this.weapons.weapon.model ? null : 'rifle', this.weapons.weapon.name);
        // Automatic aim only pulls the trigger when it has a target (no wasted rounds).
        const trigger = this.input.isDown('fire') && (manual || this.aimHandle >= 0 || rival !== null || foe !== null);
        const gun = this.weapons.weapon;
        const fired = this.weapons.update(dt, aim, trigger);
        if (fired) {
            this.shotsFired++;
            if (missed && gun.shot === 'bullet') this.bulletImpact(missed);
            this.audio?.gunshot(gun.shot === 'bullet' && gun.fireRate >= 4 ? 'rifle' : 'heavy');
            // Grenades and rockets do their damage when they land (see detonate).
            if (rival && gun.shot === 'bullet') this.rivals.hurt(rival, Math.max(1, gun.damage), true);
            if (foe && gun.shot === 'bullet') this.hitPlayer(foe.id, PvpConfig.bulletDamage * Math.max(1, gun.damage), gun.name);
            if (this.aimHandle >= 0 && this.zombies && this.mirrorsHorde) {
                // Guest: tell the host which zombies the bullets hit; it sends the result back.
                const from = this.weapons.muzzlePosition(new THREE.Vector3());
                const target = this.zombies.targetPoint(this.aimHandle, new THREE.Vector3());
                const def = this.weapons.weapon;
                const dx = target ? target.x - from.x : Math.sin(this.vehicle.yaw);
                const dz = target ? target.z - from.z : Math.cos(this.vehicle.yaw);
                const ids: number[] = [], handles = this.zombies.findTargets(from.x, from.z, dx, dz, def.range, 1 + (def.pierce ?? 0));
                for (const handle of handles) ids.push(handle, this.zombies.genOf(handle));
                const o = this.world.origin;
                if (ids.length) this.net!.session.send({ k: 'zshoot', ids, n: def.damage * GameplayConfig.weapons.carDamage, s: ++this.shotNo, x: Math.round(o.toWorldX(car.x) * 10) / 10, z: Math.round(o.toWorldZ(car.z) * 10) / 10 }, this.net!.session.room?.hostId);
                this.predictShots(handles, car.x, car.z, def.damage * GameplayConfig.weapons.carDamage, () => false);
            } else if (this.aimHandle >= 0 && this.zombies && this.zctx) {
                const r = emptyReport();
                const from = this.weapons.muzzlePosition(new THREE.Vector3());
                const target = this.zombies.targetPoint(this.aimHandle, new THREE.Vector3());
                const dx = target ? target.x - from.x : Math.sin(this.vehicle.yaw);
                const dz = target ? target.z - from.z : Math.cos(this.vehicle.yaw);
                const def = this.weapons.weapon;
                const hits = this.zombies.findTargets(from.x, from.z, dx, dz, def.range, 1 + (def.pierce ?? 0));
                for (const handle of hits) this.zombies.shoot(handle, car.x, car.z, this.zctx, r, false, undefined, undefined, def.damage * GameplayConfig.weapons.carDamage);
                this.handleZombieReport(r, undefined, ++this.shotNo);
            }
        }
        // Reticle over the target (screen pixels).
        this.reticle = null;
        if (this.aimHandle >= 0 || rival || foe) {
            const p = _screen.copy(this.aimTarget).project(this.camera);
            if (p.z < 1) this.reticle = { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
        }

        if (this.input.consumePressed('grenade')) {
            if (this.weapons.grenades <= 0) this.hud.toast('No grenades — look for a red glow', 2, 'grenade');
            else { this.weapons.throw(this.grenadeTarget()); this.shotsFired++; }
        }
        for (const p of this.weapons.updateGrenades(dt, (x, z) => this.groundNearCar(x, z))) this.detonate(p.x, p.y, p.z, p.kind, p.radius);
    }

    /** Where a grenade goes: right beside you when surrounded, else the biggest group nearby, else ahead. */
    private grenadeTarget(): THREE.Vector3 {
        const w = GameplayConfig.weapons;
        const car = this.vehicle.root.position;
        const out = new THREE.Vector3();
        const near = this.zombies?.densestGroup(car.x, car.z, 6);
        if (near && near.count >= w.surroundedCount) return out.set(car.x + Math.sin(this.vehicle.yaw) * 1.5, car.y, car.z + Math.cos(this.vehicle.yaw) * 1.5);
        const group = this.zombies?.densestGroup(car.x, car.z, w.throwRange);
        if (group) return out.set(group.x, car.y, group.z);
        const rival = this.rivals.findTarget(car.x, car.z, 0, 1, Math.PI, w.throwRange, () => true);
        if (rival) return this.rivals.targetPoint(rival, out);
        const foe = this.nearestFoe(0, 1, Math.PI, w.throwRange);
        if (foe) return out.copy(foe.place);
        return out.set(car.x + Math.sin(this.vehicle.yaw) * 10, car.y, car.z + Math.cos(this.vehicle.yaw) * 10);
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

    /** Nightfall: which night it is, and the goal. */
    private nightBanner(): void {
        this.tip('night');
        this.hud.banner(`Night ${this.stats.nights + 1}`, 'Goal: kill as many as you can — and survive until dawn.', 6, 'moon');
    }

    /** The objective card: the night's goal, or getting ready for it. */
    private currentGoal(): { title: string; text: string } | null {
        if (this.killsAtDusk < 0) return this.net ? null : { title: 'Prepare for night', text: 'Find fuel, ammo and first aid.' };
        const tonight = this.stats.kills - this.killsAtDusk;
        return { title: `Survive night ${this.stats.nights + 1}`, text: `Hold out until dawn. ${tonight} ${tonight === 1 ? 'kill' : 'kills'} tonight.` };
    }

    /** The survivor says something about this moment, unless they just did. */
    private speak(moment: SurvivorMoment): void {
        const now = this.time.elapsedReal, last = this.spoke[moment];
        if (last !== undefined && now - last < LINE_COOLDOWN) return;
        this.spoke[moment] = now;
        const lines = SurvivorLines[moment];
        this.hud.say(lines[Math.floor(Math.random() * lines.length)]);
    }

    /** Low fuel / health (below usePromptBelow): use a carried can / kit now, or go find one. */
    private lowPrompts(): HudPrompt[] {
        const use = (after: string): HudPrompt[] => [this.touch ? { icon: 'car', before: `Tap the car button ${after}` }
            : { icon: 'car', before: 'Press', key: keyLabel(this.input.bindings.enterExit[0]), after }];
        if (this.riding !== null) return Math.abs(this.ridden?.ride?.speed ?? 0) < 1 ? use('to get out') : [];
        if (this.walker) {
            const door = this.doorNear();
            if (door) return [this.touch ? { icon: 'door', before: `Tap the door button to ${door.open ? 'close' : 'open'} the door` }
                : { icon: 'door', before: 'Press', key: keyLabel(this.input.bindings.enterExit[0]), after: `to ${door.open ? 'close' : 'open'} the door` }];
            const at = this.reachableCar();
            if (!at) return [];
            if (at instanceof RemotePlayer) {
                if (!at.carWorks) return [{ icon: 'car', before: 'This car is wrecked' }];
                if (at.onFoot) return use(`to drive ${at.name}'s car`);
                return this.net?.passengerOf(at.id) ? [{ icon: 'car', before: `${at.name}'s car is full` }] : use(`to ride with ${at.name}`);
            }
            if (at === 'own' ? this.broken : isDead(at.spot)) return [{ icon: 'car', before: 'This car is dead — find another one' }];
            const pct = (v: number) => `${Math.round(v * 100)}%`;
            const car = at === 'own' ? null : `${vehicleDef(at.spot.vehicle).name} · condition ${pct(at.spot.health)} · fuel ${pct(at.spot.fuel)}`;
            // Touch: the car button is right beside it, so just say which car.
            return [this.touch ? { icon: 'car', before: car ?? 'Tap the car button to get in' }
                : { icon: 'car', before: 'Press', key: keyLabel(this.input.bindings.enterExit[0]), after: car ? `to take the ${car}` : 'to get in' }];
        }
        if (this.broken) {
            return [this.touch ? { icon: 'warning', before: 'This car is dead — tap the car button to get out' }
                : { icon: 'warning', before: 'This car is dead — press', key: keyLabel(this.input.bindings.enterExit[0]), after: 'to get out' }];
        }
        const below = GameplayConfig.pickups.usePromptBelow;
        const inv = this.stats.inventory;
        const out: HudPrompt[] = [];
        // Touch: no keys, so the prompt itself is the button.
        const touch = !!this.touch;
        if (this.stats.fuel < below) {
            out.push(inv.fuel === 0 && this.stats.fuel <= 0 && !this.net ? { icon: 'fuel', before: 'Out of fuel — get out and find a can, or another car' }
                : inv.fuel === 0 ? { icon: 'fuel', before: 'Fuel low — find a fuel can' }
                : touch ? { icon: 'fuel', before: 'Fuel low — tap to refuel', use: 'fuel' }
                    : { icon: 'fuel', before: 'Fuel low — press', key: keyLabel(this.input.bindings.useFuel[0]), after: 'to refuel your tank' });
        }
        if (this.footHealth < below) {
            out.push(inv.repair === 0 ? { icon: 'heart', before: 'You are hurt — find a first-aid kit' }
                : touch ? { icon: 'heart', before: 'You are hurt — tap to heal', use: 'repair' }
                    : { icon: 'heart', before: 'You are hurt — press', key: keyLabel(this.input.bindings.useRepair[0]), after: 'to use a first-aid kit' });
        }
        return out;
    }

    /** As many weapons as you can carry, and another one at your feet. */
    private swapPrompt(): HudPrompt[] {
        const o = this.offer;
        if (!o) return [];
        const melee = isMelee(o.take), full = `${melee ? OnFootConfig.carry.melee : OnFootConfig.carry.guns} ${melee ? 'melee weapons' : 'guns'} is the most —`;
        const what = `to swap your ${FootGuns[o.leave].name} for the ${FootGuns[o.take].name}`;
        return [this.touch ? { icon: 'ammo', before: `${full} tap ${what}`, use: 'swap' } : { icon: 'ammo', before: `${full} press`, key: keyLabel(this.input.bindings.swap[0]), after: what }];
    }

    /** Tank or health level (0..1) for a pickup type. */
    private meter(t: Carried): number {
        return t === 'fuel' ? this.stats.fuel : this.footHealth;
    }

    /**
     * Water sounds: the truck splashes once as it goes in (driving in, or dropping / rolling
     * in), then you hear flowing water for as long as it's in the lake, and nothing once it's out.
     */
    private lakeSounds(dt: number): void {
        const gen = this.world.generator;
        const p = this.vehicle.position;
        const wx = this.world.origin.toWorldX(p.x), wz = this.world.origin.toWorldZ(p.z);
        // The flowing-water sound plays only while the truck is in the water (it fades in and out).
        this.nearWater = this.inWater ? 0.8 : 0;
        this.splashTimer -= dt;
        if (dt <= 0) return;
        // In or out, with a margin either way, so bobbing at the shoreline doesn't count as
        // entering again and again.
        const level = gen.waterLevel(wx, wz);
        const enter = level > -Infinity && p.y - 0.7 < level;
        const left = level === -Infinity || p.y - 1.3 > level;
        if (enter && !this.inWater) {
            this.inWater = true;
            // One splash as it goes in: harder the faster it drives in, or the harder it drops in
            // (a jump or a roll into the lake). Not again for a moment, whatever happens.
            if (this.splashTimer <= 0) {
                const v = this.vehicle.body.linvel();
                const speed = Math.hypot(v.x, v.z);
                this.audio?.splash(Math.min(1, 0.2 + Math.max(speed / 14, -v.y / 7)));
                this.splashTimer = 2;
            }
        } else if (left && this.inWater) {
            this.inWater = false;
        }
    }

    /** Show a one-time tip (config/Tips.ts) if the player hasn't seen it. */
    private tip(id: TipId): void {
        const s = this.settings;
        if (!s.tips || s.seenTips.includes(id) || this._state !== 'playing') return;
        s.seenTips.push(id);
        saveSettings(s);
        const t = Tips[id];
        this.hud.tip(t.title, t.text({ touch: !!this.touch, key: (a) => keyLabel(this.input.bindings[a][0]) }));
    }

    /** Tips that depend on how the run is going (checked every frame; each shows once ever). */
    private checkTips(): void {
        const st = this.stats;
        if (st.time > 6) this.tip('beams');
        if (st.fuel < 0.45) this.tip('lowFuel');
        if (st.time > 200) this.tip('save');
        if (st.time > 12 && !this.net && !this.walker && Math.abs(this.vehicle.physics.speed) < 1) this.tip('getOut');
    }

    /** Pour a can into the tank / use first aid on the player. Returns what was actually added. */
    private applyItem(t: Carried): number {
        const p = GameplayConfig.pickups;
        if (t === 'fuel') {
            const added = refill(this.stats.fuel, this.canAmount());
            this.stats.fuel += added;
            this.emptyTime = this.stalledTime = 0;
            return added;
        }
        const added = refill(this.footHealth, p.repairAmount);
        this.footHealth += added;
        return added;
    }

    /** Use one carried item (keys 1 / 2, or automatically). */
    private useItem(t: Carried, auto = false): void {
        if (this.down) return;
        if (t === 'fuel' && this.walker) { this.hud.toast('That\'s for the car — get in first', 1.8, 'car'); return; }
        if (t === 'fuel' && this.broken) { this.hud.toast('This car is beyond saving — find another one', 1.8, 'car'); return; }
        const inv = this.stats.inventory;
        if (inv[t] <= 0) {
            this.hud.toast(t === 'fuel' ? 'No fuel cans carried' : 'No first-aid kits carried');
            return;
        }
        if (!auto && this.meter(t) >= 0.99) {
            this.hud.toast(t === 'fuel' ? 'Tank is already full' : 'You are already at full health');
            return;
        }
        if (t === 'fuel') {
            if (this.refuel) { if (!auto) this.hud.toast('Already refuelling'); return; }
            inv.fuel--;
            const secs = GameplayConfig.pickups.refuelSeconds;
            this.refuel = { left: secs, rate: this.canAmount() / secs, added: 0, auto };
            this.hud.toast(auto ? 'Out of fuel — pouring in a spare can' : 'Refuelling — the truck can\'t move', 2.2, 'fuel');
            return;
        }
        inv[t]--;
        this.events.emit('used', { type: t, amount: this.applyItem(t), auto });
    }

    /** What one can puts in the tank (fraction). Same litres whatever the tank size, so a bigger tank takes more cans. */
    private canAmount(): number {
        return GameplayConfig.pickups.fuelAmount * baseValue('vehicle.fuel.capacity') / VehicleConfig.fuel.capacity;
    }

    /** One physics step of refuelling: fuel goes in, the truck is held still. */
    private pourFuel(controls: ControlState, dt: number): void {
        const r = this.refuel!;
        const v = this.vehicle.physics;
        // Engine off, and brake whichever way it's rolling (with the engine off neither pedal drives).
        v.engineOn = false;
        controls.throttle = v.speed < -0.5 ? 1 : 0;
        controls.brake = v.speed > 0.5 ? 1 : 0;
        controls.boost = false;
        controls.handbrake = false;
        const add = refill(this.stats.fuel, r.rate * dt);
        this.stats.fuel += add;
        r.added += add;
        r.left -= dt;
        if (r.left > 0) return;
        this.refuel = null;
        this.emptyTime = this.stalledTime = 0;
        this.events.emit('used', { type: 'fuel', amount: r.added, auto: r.auto });
    }

    /** Per frame while playing: pickups, warnings and the ways a run ends. */
    private survival(dt: number, carWX: number, carWZ: number): void {
        const cfg = GameplayConfig;
        this.shieldTime = Math.max(0, this.shieldTime - dt);
        // Pickups: use them now if they're needed, otherwise keep them for later.
        const inv = this.stats.inventory;
        // Fuel belongs to the vehicle; first-aid kits belong to the person.
        const full = (t: Carried) => (t === 'fuel' && (this.walker !== null || this.broken)) || this.meter(t) >= cfg.pickups.storeAbove;
        // Whatever isn't used on the spot needs a box in the bag (grenades all share one).
        const carrying = this.carrying, room = (item: 'gun' | 'fuel' | 'repair' | 'grenade'): boolean => {
            if (!Bag.fits(carrying, item)) { this.bagFull(); return false; }
            if (item === 'gun') return true; // counted in the found guns as soon as it's taken
            if (item === 'grenade') carrying.grenades++; else carrying[item]++;
            return true;
        };
        // Three guns and three melee weapons at most: with those, it's offered for one of yours.
        const arms = this.firearms, most = OnFootConfig.carry;
        let blades = arms.melee.length;
        this.offer = null;
        const weapon = (t: LooseGunId, value: number): boolean => {
            const g = FootGuns[t];
            if (arms.has(t)) return g.melee ? value > arms.condition(t) + 0.02 : !!g.ammo && this.weapons.canTake(g.ammo);
            if (g.melee ? blades >= most.melee : carrying.guns.length >= most.guns) {
                const leave = this.toLeave(!!g.melee);
                if (leave) this.offer = { take: t, leave };
                return false;
            }
            if (g.melee) { blades++; return true; }
            return room('gun') && !!(carrying.guns = [...carrying.guns, t]);
        };
        const accept = (t: PickupType, id: string, value: number) => this.leftBehind.some((l) => l.id === id) ? false
            : isLooseGun(t) ? weapon(t, value)
            : isAmmoPickup(t) ? this.weapons.canTake(ammoOfPickup(t))
            : t === 'grenade' ? this.weapons.canTakeGrenade && room('grenade')
                : t === 'bone' ? this.weapons.canTakeBone
                : t === 'fuel' ? room('fuel') // cans are poured by hand (it takes time)
                    : !full(t) || room(t);
        // A passenger leaves them to the driver: both would get the same one.
        const got = this.pickups.update(dt, this.me, this.riding === null, accept);
        // Multiplayer: what we picked up is gone for everyone else too.
        if (got.length && this.net) this.net.session.send({ k: 'taken', ids: got.map((p) => p.id) });
        for (const p of got) {
            if (p.type === 'coin') {
                const amount = Number.isFinite(p.value) ? Math.max(0, Math.floor(p.value)) : 0;
                if (amount > 0) {
                    this.stats.coins += amount;
                    this.events.emit('coins', { amount, total: this.stats.coins });
                    this.tip('coins');
                }
                continue;
            }
            if (isLooseGun(p.type)) {
                // (A melee weapon goes in its own slot: it only takes the place of another one in your hands.)
                const f = this.firearms, slot = isMelee(p.type) && this.swapped !== p.type && (f.holstered || !f.gun.melee);
                const fresh = slot && isMelee(p.type) ? f.keep(p.type, p.value) : f.take(p.type, p.value), g = FootGuns[p.type];
                this.swapped = null;
                if (!fresh && isMelee(p.type)) f.renew(p.type, p.value);
                // A new gun comes with enough of its ammo for a full magazine; one you have gives a box of it.
                const boxes = g.ammo && fresh ? Math.max(1, Math.ceil(g.magazine / Ammo[g.ammo].perPickup)) : 1;
                const amount = g.ammo && !(fresh && p.value < 1) ? this.weapons.addAmmo(g.ammo, boxes) : 0; // (one that was left has none with it)
                if (fresh && !slot && this.walker) { this.lowerScope(); this.hands.equip(p.type); }
                this.events.emit('pickup', { type: p.type, id: p.id, amount, stored: !fresh });
                continue;
            }
            if (isAmmoPickup(p.type)) { const kind = ammoOfPickup(p.type); this.events.emit('pickup', { type: p.type, id: p.id, amount: this.weapons.addAmmo(kind), stored: false }); continue; }
            if (p.type === 'grenade') { this.events.emit('pickup', { type: 'grenade', id: p.id, amount: this.weapons.addGrenades(1), stored: false }); continue; }
            if (p.type === 'bone') { this.weapons.bones++; this.events.emit('pickup', { type: 'bone', id: p.id, amount: 1, stored: false }); continue; }
            if (p.type === 'fuel' || full(p.type)) {
                inv[p.type]++;
                if (p.type === 'fuel') this.tip('storedCan');
                this.events.emit('pickup', { type: p.type, id: p.id, amount: 0, stored: true });
            } else {
                this.events.emit('pickup', { type: p.type, id: p.id, amount: this.applyItem(p.type), stored: false });
            }
        }

        this.checkTips();
        // A carried can goes in by itself once the tank drops below autoRefuelBelow;
        // a carried kit is used only as a last resort, when the truck would be wrecked.
        if (!this.walker && !this.broken && this.stats.fuel < cfg.pickups.autoRefuelBelow && inv.fuel > 0) this.useItem('fuel', true);
        // Vehicle condition cannot be restored; first-aid is always a deliberate action.
        // Away from the zombies the player mends (in the car too).
        this.unhurtTime += dt;
        const hunted = !!this.zombies?.nearestThreat(this.me.x, this.me.z, OnFootConfig.healSafeDistance);
        if (!this.walker || this.riding !== null) this.stamina.update(dt, false, 0, true);
        if (!hunted && !this.down && this.unhurtTime > OnFootConfig.healDelay) this.footHealth = Math.min(1, this.footHealth + OnFootConfig.healPerSecond * dt);

        // Low fuel: beep every few seconds, and point the compass at the nearest can.
        const fuel = this.stats.fuel;
        this.warnTimer -= dt;
        if (!this.walker && !this.broken && fuel > 0 && fuel < cfg.run.lowFuel && this.warnTimer <= 0) {
            if (!this.lowWarned) this.hud.toast('Low fuel — follow the compass', 3, 'fuel');
            this.lowWarned = true;
            this.warnTimer = 8;
            this.audio?.warning();
        }
        if (fuel >= cfg.run.lowFuel) this.lowWarned = false;
        this.guideTimer -= dt;
        if (this.walker || this.broken || (fuel <= 0 && !this.battle)) {
            this.guide = this.guideOnFoot(carWX, carWZ);
        } else if (fuel < cfg.run.guideFuel && this.guideTimer <= 0) {
            this.guideTimer = 0.5;
            const near = this.pickups.nearest('fuel', carWX, carWZ, 1500);
            this.guide = near ? { x: near.x, z: near.z, icon: 'fuel' } : null;
        } else if (fuel >= cfg.run.guideFuel) {
            this.guide = null;
        }

        this.updateZombies(dt);
        this.updateWeapons(dt);
        const heat = this.walker && this.riding === null && !this.down ? this.fires?.heatAt(this.walker.position) ?? 0 : 0;
        if (heat > 0 && !this.burning) this.hud.toast('Fire! Get away from it', 1.8, 'warning');
        if (!this.down) this.burning = heat > 0;
        this.hurtPlayer(heat * OnFootConfig.firePerSecond * dt);

        this.updateBreath(dt);

        // How a run ends.
        if (this.footHealth <= 0) {
            if (this.riding !== null) this.leaveRide(true);
            if (this.falling === 0 && (this.walker || this.broken)) this.audio?.agony(); // no cry in a crash
            // On foot you see yourself go down first.
            this.falling += dt;
            if (this.walker && this.soldier.ready && this.falling < SoldierConfig.fallSeconds + 0.6) return;
            this.wreck(this.burning ? 'You burned to death' : this.breath.drowning ? 'You drowned' : 'You did not survive');
            return;
        }
        if (this.walker) {
            // Out of the car the truck can't strand you: only the zombies end it.
            return;
        }
        if (this.broken) {
            return;
        }
        if (this.stats.health <= 0) {
            if (this.battle) this.wreck('Your truck is wrecked');
            else this.breakDown();
            return;
        }
        // Except in a battle, an empty tank isn't the end: you can walk to a can.
        if (!this.battle) {
            if (fuel > 0) this.strandedTold = false;
            else if (!this.refuel && !this.strandedTold && Math.abs(this.vehicle.physics.speed) < 0.8) { this.strandedTold = true; this.tip('stranded'); }
            return;
        }
        if (fuel <= 0 && !this.refuel) {
            this.emptyTime += dt;
            this.stalledTime = Math.abs(this.vehicle.physics.speed) < 0.8 ? this.stalledTime + dt : 0;
            if (this.stalledTime > cfg.run.stalledSeconds || this.emptyTime > cfg.run.maxCoastSeconds) {
                this.wreck('Out of fuel — stranded in the wild');
            }
        }
    }

    /** Is anything with a shadow near us moving faster than a walk: our car, a friend's, a rival? */
    private fastAbout(ride: Ride | null): boolean {
        const fast = (speed: number) => Math.abs(speed) > 4;
        if (ride ? fast(ride.speed) : this.walker ? this.walker.speed > 4 : fast(this.vehicle.physics.speed)) return true;
        return (this.net?.friends().some((r) => !r.onFoot && fast(r.state.speed)) ?? false) || this.rivals.rivals.length > 0;
    }

    /**
     * Auto graphics: if the game keeps running below ~45 FPS while playing, step quality down
     * (see AutoQuality) so it stays smooth on this device; with speed to spare, a little up again. Only measured while playing, and not
     * for a few seconds after starting or after a change, while the terrain is still building.
     */
    private autoQuality(): void {
        const p = this.perf, s = this.settings;
        const now = performance.now();
        const dt = (now - p.last) / 1000;
        p.last = now;
        // Menus, pauses, hidden tabs and one-off hitches don't count.
        if (!s.qualityAuto || this._state !== 'playing' || document.hidden || dt > 0.5) { p.frames = 0; p.time = 0; return; }
        if (p.grace > 0) { p.grace -= dt; return; }
        p.frames++;
        p.time += dt;
        if (p.time < 2.5) return;
        const fps = p.frames / p.time;
        p.frames = 0;
        p.time = 0;
        const change = this.tuner.judge(fps, s);
        if (!change) return;
        s.qualityAutoTuned = true;
        p.grace = change === 'pixels' ? 1 : 5; // (another level builds the land again)
        this.applySettings();
        saveSettings(s);
        if (change === 'lowered') this.hud.toast('Graphics lowered to keep the game smooth', 2.4);
    }

    /** Test mode, alone and on foot: any weapon, and ammo that never runs out. */
    private get testingWeapons(): boolean { return (this.testMode || this.debug.isVisible) && !this.net && this.walker !== null && !this.down; }

    private updateWeaponTest(playing: boolean): void {
        const i = this.input, open = i.consumePressed('testWeapons');
        const step = Number(i.consumePressed('testNext')) - Number(i.consumePressed('testPrevious'));
        const on = playing && this.testingWeapons, was = this.weaponTest.open;
        this.weaponTest.show(on ? this.firearms.gun.id : null);
        if (!on) {
            if (was && playing && this.walker) this.lookControls.setEnabled(true); // test mode switched off with the list open
            return;
        }
        if (open) this.toggleWeaponTest();
        if (step) this.tryWeapon(FOOT_GUN_IDS[(FOOT_GUN_IDS.indexOf(this.firearms.gun.id) + step + FOOT_GUN_IDS.length) % FOOT_GUN_IDS.length]);
    }

    /** The list of weapons: the mouse is let go to click in it. */
    private toggleWeaponTest(): void {
        if (this.bagScreen.open) this.closeBag();
        this.weaponTest.open = !this.weaponTest.open;
        this.lookControls.setEnabled(!this.weaponTest.open);
    }

    /** What's carried, for the bag. */
    private get carrying(): Carrying {
        const inv = this.stats.inventory;
        return { guns: this.firearms.guns, fuel: inv.fuel, repair: inv.repair, grenades: this.weapons.grenades };
    }

    /** Walked onto something with the bag full (said now and then, not every frame). */
    private bagFull(): void {
        const now = performance.now();
        if (now - this.bagFullWarned < 6000) return;
        this.bagFullWarned = now;
        this.hud.toast(`Bag full — ${this.touch ? 'tap the bag' : `press ${keyLabel(this.input.bindings.bag[0])}`} and drop something to make room`, 2.6, 'warning');
    }

    private updateBag(playing: boolean): void {
        if (this.input.consumePressed('cursor') && playing && this.lookControls.toggleCursor()) {
            this.hud.toast(`Mouse pointer on — click the game or press ${keyLabel(this.input.bindings.cursor[0])} to aim again`, 2.6);
        }
        const pressed = this.input.consumePressed('bag');
        if (this.input.consumePressed('swap') && playing) this.swapWeapon();
        this.bag.sync(this.carrying);
        if (this.leftBehind.length) {
            const o = this.world.origin, x = o.toWorldX(this.me.x), z = o.toWorldZ(this.me.z), far = GameplayConfig.pickups.pickupRadius + 1.5;
            this.leftBehind = this.leftBehind.filter((l) => Math.hypot(l.x - x, l.z - z) < far && !this.pickups.isTaken(l.id));
        }
        if (!playing || this.down) { if (this.bagScreen.open) this.closeBag(); return; }
        if (pressed) { if (this.bagScreen.open) this.closeBag(); else this.openBag(); }
        if (!this.bagScreen.open) return;
        this.bagScreen.show({
            slots: this.bag.slots, held: this.walker && !this.firearms.holstered ? this.firearms.gun.id : null,
            melee: this.firearms.melee.map((id) => ({ id, condition: this.firearms.condition(id) })), guns: this.firearms.guns.length, meleeKey: keyLabel(this.input.bindings.melee[0]),
            grenades: this.weapons.grenades, ammo: this.weapons.ammoStock, closeKey: keyLabel(this.input.bindings.bag[0]),
        });
    }

    /** The mouse is let go to click in the bag; the game goes on behind it. */
    private openBag(): void {
        if (this.weaponTest.open) this.toggleWeaponTest();
        this.scoping = false;
        this.bagScreen.open = true;
        this.lookControls.setEnabled(false);
    }

    private closeBag(): void {
        this.bagScreen.open = false;
        this.lookControls.setEnabled(this._state === 'playing' && this.walker !== null && !this.down);
    }

    /** Clicked a box: a gun goes in your hands, a can or kit is used. */
    private useBagBox(i: number): void {
        const item = this.bag.slots[i];
        if (!item || this.down || this._state !== 'playing') return;
        if (item.startsWith('gun:')) {
            this.takeInHand(item.slice(4) as FootGunId);
            return;
        }
        if (item === 'grenade') { this.hud.toast(`Press ${keyLabel(this.input.bindings.grenade[0])} to throw one`, 1.8, 'grenade'); return; }
        const t = item as Carried, inv = this.stats.inventory, before = inv[t];
        this.useItem(t);
        if (inv[t] < before) { this.bag.clear(i); this.bag.sync(this.carrying); }
    }

    /** Picked in the bag: this weapon in your hands. */
    private takeInHand(id: FootGunId): void {
        if (this.down || this._state !== 'playing') return;
        if (!this.walker) { this.hud.toast('Get out of the car to use it', 1.8, 'car'); return; }
        if (this.swimming) { this.hud.toast('No shooting while you swim', 1.4, 'breath'); return; }
        if (!this.firearms.hold(id, this.reserve)) { this.outOf(FootGuns[id].ammo, FootGuns[id].name); return; }
        this.lowerScope();
        this.hands.equip(id);
        this.closeBag();
    }

    /** The melee key: the axe, knife or bat out, the next one, then the gun again. */
    private switchMelee(): void {
        if (this.swimming) { this.hud.toast('No fighting while you swim', 1.4, 'breath'); return; }
        if (!this.firearms.switchMelee(this.reserve)) { this.hud.toast('No melee weapon — look around houses and colonies', 2, 'ammo'); return; }
        this.lowerScope();
        this.hands.equip(this.firearms.gun.id);
    }

    /** Where something dropped goes (WORLD): on the ground in front of you, or beside the car. */
    private dropPlace(): { x: number; z: number; yaw: number } {
        const o = this.world.origin, yaw = this.walker ? this.walker.yaw : this.vehicle.yaw, ahead = this.walker ? 1.3 : 3.5;
        return { x: o.toWorldX(this.me.x + Math.sin(yaw) * ahead), z: o.toWorldZ(this.me.z + Math.cos(yaw) * ahead), yaw };
    }

    /** Which of yours goes for one you've no room for: the one in your hands, else the most worn blade or the last gun. */
    private toLeave(melee: boolean): LooseGunId | null {
        const f = this.firearms, held = f.gun;
        if (!f.holstered && !!held.melee === melee && isLooseGun(held.id) && (melee ? f.melee : f.guns).includes(held.id as FoundGunId)) return held.id;
        const all = (melee ? [...f.melee].sort((a, b) => f.condition(b) - f.condition(a)) : this.bag.guns).filter(isLooseGun);
        return all[all.length - 1] ?? null;
    }

    /** The swap key: leave one of yours for the one at your feet (it's picked up next, now that there's room). */
    private swapWeapon(): void {
        const o = this.offer;
        if (!o || this.down || this._state !== 'playing') return;
        this.offer = null;
        this.swapped = o.take;
        if (isMelee(o.leave)) this.dropMelee(o.leave); else this.dropBagBox(this.bag.slots.indexOf(`gun:${o.leave}`));
    }

    /** A melee weapon hit something: it wears, and in the end it breaks (the next one is in your hands then, else a gun). */
    private wearWeapon(id: FootGunId): void {
        if (this.testingWeapons) return;
        const f = this.firearms, before = f.condition(id), left = f.wearDown(id), name = FootGuns[id].name, warn = OnFootConfig.wear.warn;
        if (left === null || !isMelee(id)) return;
        if (left > 0) {
            if (before > warn && left <= warn) this.hud.toast(`Your ${name.toLowerCase()} is about to break`, 2.4, 'warning');
            return;
        }
        const held = f.gun.id === id;
        f.drop(id, this.reserve, this.bag.guns);
        const next = f.readyMelee;
        if (held && next) f.hold(next, this.reserve);
        if (held && this.walker && !f.holstered) { this.lowerScope(); this.hands.equip(f.gun.id); }
        this.audio?.weaponBreak();
        this.hud.toast(`Your ${name.toLowerCase()} broke!${f.melee.length ? '' : ' Find another one'}`, 3, 'warning');
    }

    /** Leave a melee weapon on the ground. */
    private dropMelee(id: FootGunId): void {
        const guns = this.firearms, wasHeld = guns.gun.id === id, condition = guns.condition(id);
        if (this.down || this._state !== 'playing' || !isFoundGun(id) || !guns.drop(id, this.reserve, this.bag.guns)) return;
        if (wasHeld && this.walker && !guns.holstered) { this.lowerScope(); this.hands.equip(guns.gun.id); }
        const { x, z, yaw } = this.dropPlace(), dropped = this.dropItem(id, x, z, this.me.y, condition, yaw, 15 * 60);
        if (dropped) this.leftBehind.push({ id: dropped, x, z });
        this.audio?.pickup('repair');
        this.hud.toast(`${FootGuns[id].name} dropped`, 1.4, 'ammo');
    }

    /** Leave a box's thing on the ground in front of you (it stays there a good while). */
    private dropBagBox(i: number): void {
        const item = this.bag.slots[i];
        if (!item || this.down || this._state !== 'playing') return;
        const gun = item.startsWith('gun:') ? item.slice(4) as FootGunId : null;
        if (gun && !isLooseGun(gun)) return; // the pistol stays with you
        const { x, z, yaw } = this.dropPlace();
        let count = 1, type: Parameters<PickupField['drop']>[0];
        if (gun && isLooseGun(gun)) {
            const reserve = this.reserve, wasHeld = this.firearms.gun.id === gun;
            if (!this.firearms.drop(gun, reserve, this.bag.guns.filter((g) => g !== gun))) return;
            if (wasHeld && this.walker) { this.lowerScope(); this.hands.equip(this.firearms.gun.id); }
            type = gun;
        } else if (item === 'grenade') {
            count = this.weapons.grenades;
            this.weapons.addGrenades(-count);
            type = 'grenade';
        } else {
            const t = item as Carried;
            if (this.stats.inventory[t] <= 0) return;
            this.stats.inventory[t]--;
            type = t;
        }
        this.bag.clear(i);
        this.bag.sync(this.carrying);
        for (let n = 0; n < count; n++) {
            const id = this.dropItem(type, x, z, this.me.y, gun ? 0.5 : 1, yaw + (n - (count - 1) / 2) * 0.5, 15 * 60);
            if (id) this.leftBehind.push({ id, x, z });
        }
        this.audio?.pickup('repair');
        const name = gun ? FootGuns[gun].name : item === 'grenade' ? `${count} grenade${count > 1 ? 's' : ''}` : item === 'fuel' ? 'Fuel can' : 'First-aid kit';
        this.hud.toast(`${name} dropped`, 1.4, gun ? 'ammo' : item === 'grenade' ? 'grenade' : item === 'fuel' ? 'fuel' : 'heart');
    }

    private tryWeapon(id: FootGunId): void {
        if (!this.testingWeapons) return;
        for (const t of AMMO_TYPES) while (this.weapons.canTake(t) && this.weapons.addAmmo(t) > 0);
        this.firearms.tryOut(id);
        this.lowerScope();
        this.hands.equip(id);
        if (this.weaponTest.open) this.toggleWeaponTest();
    }

    /** Runs once per rendered frame. */
    private frame(): void {
        this.debug.begin();
        this.autoQuality();
        this.renderer.info.reset();
        const playing = this._state === 'playing';

        if (this.input.consumePressed('debug') && TESTING) {
            this.settings.showDebug = !this.settings.showDebug;
            this.debug.setVisible(this.settings.showDebug);
            this.testMode = this.settings.showDebug;
            saveSettings(this.settings);
        }
        if (!playing || this.down) this.emoteMenu.close();
        this.emoteMenu.update(this.time.realDt);
        this.audio?.setSong(this.emote?.id === 'exhausted', this._state === 'paused');
        document.body.classList.toggle('filming', this.filming); // black bars, and nothing else on the screen
        if (playing && !this.down) this.handleKeys();
        this.updateWeaponTest(playing);
        this.updateBag(playing);

        // Nearly dead: time slows down (not with friends about: their world is this one too).
        if (playing) this.feelHealth(this.time.realDt);
        this.time.scale = playing && !this.net ? this.nearDeath.scale : 1;
        const steps = this.time.tick();
        if (playing || (this._state === 'wrecked' && this.net)) { // dead in co-op: the car still rolls to a stop (or comes down again)
            for (let i = 0; i < steps; i++) this.fixedUpdate(this.time.fixedDt);
        } else {
            this.time.discard();
        }
        // Frozen world while paused; in the menu the scenery lives (wind, birds) but the clock stands still.
        const dt = playing || this._state === 'menu' ? this.time.frameDt : 0;
        // Game rules (zombies, timers, distance) run on simulated time, so they stay in step with
        // physics even when a slow frame hits the 5-substep cap. At normal frame rates it's the same.
        // In slow motion whole steps come only every few frames: there the frame's own time keeps things gliding.
        const simDt = !playing ? 0 : this.time.scale < 1 ? this.time.frameDt : steps * this.time.fixedDt;

        // Stream terrain around the car (out of a battle: around the car we're watching);
        // far from the origin, shift everything back to it.
        const focus = this._state === 'spectating' ? (this.spectateTarget()?.place ?? this.vehicle.position) : this.walker?.position ?? this.vehicle.position;
        const shift = this.world.update(focus.x, focus.z);
        if (shift) {
            this.vehicle.shift(shift.dx, shift.dz);
            this.walker?.shift(shift.dx, shift.dz);
            this.followCam.shift(shift.dx, shift.dz);
            this.vegetation?.shift(shift.dx, shift.dz);
            this.worldProps?.shift(shift.dx, shift.dz);
            this.grass?.shift(shift.dx, shift.dz);
            this.plants?.shift(shift.dx, shift.dz);
            this.streets?.shift();
            this.fires?.shift();
            this.water?.shift(shift.dx, shift.dz);
            this.dust.shift(shift.dx, shift.dz);
            this.mist.shift(shift.dx, shift.dz);
            this.birds.shift(shift.dx, shift.dz);
            this.zombies?.shift(shift.dx, shift.dz);
            this.blood.shift(shift.dx, shift.dz);
            this.severed.shift(shift.dx, shift.dz);
            this.baits.shift(shift.dx, shift.dz);
            this.houses?.shift();
            this.town?.shift();
            this.colonies?.shift();
            this.towers?.shift();
            this.lamps.shift();
            this.explosions.shift(shift.dx, shift.dz);
            this.weapons.shift(shift.dx, shift.dz);
            this.rivals.shift(shift.dx, shift.dz);
            this.found.shift(shift.dx, shift.dz);
            this.tunnels.shift(shift.dx, shift.dz);
            this.mountainTunnels.shift(shift.dx, shift.dz);
        }

        const p = focus;
        this.worldProps?.update(focus.x, focus.z);
        this.tunnels.update(this.world.origin.toWorldX(p.x), this.world.origin.toWorldZ(p.z));
        this.mountainTunnels.update(this.world.origin.toWorldX(p.x), this.world.origin.toWorldZ(p.z), this.camera.position, this.time.elapsedReal);
        // Tunnels are dark whatever the hour: light, sound and colour follow this, the clock doesn't.
        const gloom = this.mountainTunnels.darkness(p.x, p.y, p.z);
        if (playing) {
            // Fell through the ground somehow → put it back on top.
            if (!this.walker && p.y < this.world.groundAt(p.x, p.y, p.z) - 5) this.resetVehicle();
            // On its side or roof → offer the "Flip upright" button (R does the same).
            this.flipPrompt.setVisible(!this.walker && this.vehicle.physics.isStuckFlipped);
            const wx = this.world.origin.toWorldX(p.x), wz = this.world.origin.toWorldZ(p.z);
            if (this.walker) addDriving(this.stats, 0, 0, simDt); // the time counts, the steps don't
            else addDriving(this.stats, wx - this.lastWX, wz - this.lastWZ, simDt);
            this.lastWX = wx;
            this.lastWZ = wz;
        }

        this.vehicle.render(this.time.alpha);
        this.net?.update(this.time.frameDt, playing || this._state === 'wrecked', this._state !== 'menu' && this._state !== 'loading' && !this.hud.el.hidden);
        if (this.net) this.shareCar(this.time.frameDt);
        if (this.net) {
            const host = this.net.isHost;
            if (host && !this.wasHost) this.becameHost();
            else if (!host && this.wasHost) this.zombies?.clear(); // someone else runs it now: draw theirs
            this.wasHost = host;
            this.checkBattle();
            this.updateZone();
        }
        let watched: RemotePlayer | null = null;
        if (this._state === 'spectating') {
            if (this.input.consumePressed('left')) this.cycleSpectate(-1);
            if (this.input.consumePressed('right')) this.cycleSpectate(1);
            const before = this.watching;
            watched = this.spectateTarget();
            if (this.watching !== before) this.hud.setSpectating(this.watchingLabel());
        }
        const ride = this.ridden?.ride ?? null;
        if (this._state === 'menu') this.showcaseCamera(this.time.frameDt);
        else if (watched?.car) this.followCam.update(this.time.frameDt, watched.place, watched.turn, watched.onFoot ? 0 : watched.state.speed);
        else if (ride) {
            this.showPassenger(this.walker!, ride, dt);
            this.followCam.applyShake(dt);
        } else if (this.walker) {
            this.scope += Math.max(-1, Math.min(1, (this.scoping ? 1 : 0) - this.scope)) * Math.min(1, this.time.realDt / OnFootConfig.scope.seconds * 2);
            if (Math.abs(this.scope - (this.scoping ? 1 : 0)) < 0.01) this.scope = this.scoping ? 1 : 0;
            this.hud.setScope(this.scope, this.firearms.gun.optic.kind);
            if (playing && !this.down) this.walker.steer(this.runSteer(), dt);
            this.scopeStepShown += (this.scopeStep - this.scopeStepShown) * Math.min(1, this.time.realDt * OnFootConfig.wheel.ease);
            this.walker.render(this.time.alpha, dt, this.camera, 1 + (this.scopeZoom() - 1) * this.scope);
            // Shooting or raising the scope, you look where the gun points.
            if (this.down) this.freeLook.reset();
            else this.freeLook.update(this.time.realDt, this.emote !== null || playing && this.input.isDown('freeLook') && !this.scoping && !this.input.isDown('fire'));
            this.freeLook.apply(this.camera);
            this.audio?.setBreathing(Math.max(this.stamina.breathing, this.emote?.id === 'exhausted' ? Math.min(1, this.emote.time / 2) * (1 - 0.6 * THREE.MathUtils.smoothstep(this.emote.time, COLLAPSE.knees, COLLAPSE.sky[0])) : 0));
            this.showSoldier(this.walker, dt);
            this.moveHead(this.walker, playing);
            this.followCam.applyShake(dt);
            this.hands.update(dt, this.walker.stride, this.walker.grounded && !this.sliding ? this.walker.speed / OnFootConfig.walkSpeed : 0, this.walker.yaw, this.time.elapsedReal, this.sliding ? 0 : this.walker.sprint, this.scope);
        } else this.followCam.update(this.time.frameDt, this.vehicle.root.position, this.vehicle.root.quaternion, this.vehicle.physics.speed);
        if (!this.walker || ride) this.freeLook.reset();
        if (!this.walker) this.showDriver(dt);
        const carWX = this.world.origin.toWorldX(p.x), carWZ = this.world.origin.toWorldZ(p.z);
        this.treeField?.update(carWX, carWZ, this.world.chunks.density);
        this.houses?.update(carWX, carWZ);
        this.colonies?.update(carWX, carWZ);
        this.towers?.update(dt);
        this.found.setOwned(this.ownedVehicles());
        this.found.update(carWX, carWZ);
        if (this.zombies) {
            this.obstacles.length = 0;
            for (const o of this.houses?.obstacles ?? []) this.obstacles.push(o);
            for (const o of this.town?.obstacles ?? []) this.obstacles.push(o);
            for (const o of this.colonies?.obstacles ?? []) this.obstacles.push(o);
            for (const o of this.town?.fences ?? []) this.obstacles.push(o);
            for (const o of this.colonies?.fences ?? []) this.obstacles.push(o);
            for (const o of this.towers?.obstacles ?? []) this.obstacles.push(o);
            for (const o of this.worldProps?.obstacles ?? []) this.obstacles.push(o);
            for (const o of this.fires?.obstacles ?? []) this.obstacles.push(o);
            if (this.walker) this.obstacles.push(this.parkedCar()); // they walk round it
            this.found.obstacles(this.obstacles);
            this.zombies.obstacles = this.obstacles;
            this.zombies.towers = this.towers?.climbs ?? [];
        }
        if (playing && !this.net) this.updateRivals(simDt); // multiplayer: your friends are the rivals
        if (playing) this.survival(simDt, carWX, carWZ);
        else this.pickups.update(dt, this.me, false);
        // Paused / game over: frozen in place. In multiplayer the match goes on for the others:
        // the host keeps running the horde, a guest keeps drawing it.
        if (!playing && this.zombies) this.updateZombies(this.net && this._state !== 'menu' && this._state !== 'loading' ? this.time.frameDt : 0);
        if (playing && !this.walker) this.tireTracks(simDt);
        this.severed.update(simDt);
        this.baits.update(simDt, (x, z) => this.groundNearCar(x, z), (b) => !!this.zombies?.chewing(b));
        this.blood.update(simDt, this.camera);
        this.explosions.update(simDt);
        this.vegetation?.update(carWX, carWZ, this.camera);
        this.grass?.update(carWX, carWZ);
        this.water?.update(dt, carWX, carWZ);
        this.carSmoke(simDt);
        this.dust.update(dt, this.vehicle.physics, this.controller.state.throttle,
            this.dayNight.state.daylight * (1 - gloom), this.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))));
        // In a match the world doesn't stop while we're paused or wrecked: the host's clock is everyone's.
        const worldDt = playing ? dt : this.net && (this._state === 'paused' || this._state === 'wrecked') ? this.time.frameDt : 0;
        this.dayNight.update(worldDt);
        // Dusk and dawn: tell the player the rules are changing.
        const light = this.dayNight.state.daylight;
        if (playing && this.lastDaylight >= 0.45 && light < 0.45) {
            this.killsAtDusk = this.stats.kills;
            this.nightBanner();
            this.speak('night');
        }
        if (playing && this.lastDaylight <= 0.55 && light > 0.55 && this.killsAtDusk >= 0) {
            this.stats.nights++;
            const tonight = this.stats.kills - this.killsAtDusk;
            this.killsAtDusk = -1;
            const dawn = `Dawn — ${tonight} ${tonight === 1 ? 'kill' : 'kills'} tonight. Stock up before dark.`;
            this.hud.banner(`Night ${this.stats.nights} survived`, dawn, 5, 'moon');
            this.speak('dawn');
        }
        this.lastDaylight = light;
        // Weather: showers come and go while playing; rain tints the light, closes the fog in,
        // drums on the roof and makes the ground slippery.
        // Spells of clear days and stormy days take turns (game hours: the day and the night each run at their own pace, see DayNight).
        const news = this.weather.update(worldDt, worldDt * this.dayNight.hoursPerSecond);
        if (playing && news === 'storm') this.hud.toast('The wind is getting up — a storm is coming', 3.2, 'rain');
        else if (playing && news === 'clear') this.hud.toast('The storm is passing — clear skies ahead', 3.2, 'sun');
        else if (news === 'rain') this.hud.toast('Rain — the ground is getting slippery', 2.6, 'rain');
        this.blow(dt, playing, gloom);
        const strike = this.weather.lightning(playing ? dt : 0);
        if (strike !== null) this.audio?.thunder(strike);
        this.weather.tint(this.dayNight.state);
        this.mountainTunnels.setOutside(this.dayNight.state.fogColor, light);
        this.dayNight.darken(gloom);
        this.sky.setRain(this.weather.rain, this.weather.cloud);
        this.sky.setGloom(gloom);
        this.audio?.setRain(this.weather.rain);
        this.lakeSounds(playing ? dt : 0);
        this.audio?.setAmbience(light * (1 - gloom), this.wind.power * (1 - gloom), this.nearWater, this._state === 'menu');
        this.vehicle.physics.gripScale = this.weather.grip;
        this.rain.update(this.time.elapsedReal, this.time.realDt, this.camera.position, this.weather.rain * (1 - gloom), light, this.wind.power);
        this.leaves.update(dt, this.camera.position, this.wind.power, this.wind.steady * (1 - gloom), light);
        this.breathe(dt, playing, light);
        // Music follows the light: cheerful by day, crossfading to the night (thriller) track at dusk
        // and in tunnels.
        this.audio?.setMusicDaylight(light * (1 - gloom), this._state === 'menu');
        this.sky.apply(this.dayNight, this.time.elapsedReal);
        // Draw the blast and the blood once before they're needed (unseen: behind the menu, or else in
        // the first frame), so their shaders are ready.
        const hidden = this._state === 'loading' || this.worldCovered();
        warming.on = hidden || !this.warmedUp;
        if (warming.on) { this.explosions.warmUp(); this.blood.warmUp(); this.severed.warmUp(); }
        // There is always exactly one spotlight, by day just a dark one: the car's, or on foot the torch.
        // A different number of lights rebuilds every shader, which froze the game at dusk and in tunnels.
        const onFoot = this.walker !== null && !ride; // (a passenger's headlight is on the car they're in)
        const lights = this.settings.lightsEnabled ? this.dayNight.state.headlights : 0;
        this.vehicle.setHeadlights(onFoot ? 0 : lights, !onFoot);
        this.vehicle.setHeadlightShadow(this.torch.castShadow);
        this.torch.visible = onFoot;
        // On the belt by day (and switched off); in the hand once it's dark, lit when it's up.
        this.torchDark = lights > (this.torchDark ? 0.08 : 0.2);
        const out = onFoot && this.torchOut;
        this.torchLevel = THREE.MathUtils.clamp(this.torchLevel + (out ? dt : -dt) / TorchConfig.drawSeconds, 0, 1);
        this.hands.setFlashlight(out);
        const lit = onFoot ? THREE.MathUtils.smoothstep(this.torchLevel, TorchConfig.on, TorchConfig.on + 0.12) * Math.min(1, 0.35 + lights) : 0;
        this.torch.intensity = TorchConfig.intensity * lit;
        this.torch.shadow.autoUpdate = lit > 0; // dark: no shadows to draw
        if (onFoot) this.aimTorch(dt);
        this.torchBeam.update(lit, this.torch.position, this.torchWay, this.camera, this.walker?.feet ?? 0, this.weather.rain, this.time.elapsedReal, this.soldier.root.visible);
        this.hands.setTorch(lights);
        this.sky.follow(this.me, this.fastAbout(ride));
        this.sky.centerOn(this.camera.position);
        this.sky.drawClouds(this.dayNight, this.time.realDt, this.world.origin.toWorldX(this.camera.position.x), this.world.origin.toWorldZ(this.camera.position.z), this.wind.steady);
        // (A frame after the poles themselves: both at once was a hitch.)
        if (this.worldProps) {
            if (this.poleLamps === this.worldProps.lamps) this.lamps.set('poles', this.poleLamps);
            this.poleLamps = this.worldProps.lamps;
        }
        this.lamps.update(dt, this.time.elapsedReal, this.me, 1 - THREE.MathUtils.smoothstep(light, 0.3, 0.6), this.scene.fog as THREE.FogExp2);
        this.camera.getWorldDirection(this.bearingDir);
        const c = this.camera.position, f = this.bearingDir;
        this.audio?.setListener(c.x, c.y, c.z, f.x, f.y, f.z);

        const v = this.vehicle.physics;
        if (playing) {
            const pedals = this.controller.state;
            let slip = 0;
            for (const w of v.wheels) if (w.grounded) slip = Math.max(slip, w.slip);
            this.audio?.update({
                // A passenger only knows how fast it goes: near enough for the sound.
                rpm: ride ? THREE.MathUtils.lerp(VehicleConfig.engine.idleRpm, VehicleConfig.engine.redlineRpm, Math.min(0.75, Math.abs(ride.speed) / 35)) : v.drivetrain.rpm,
                idleRpm: VehicleConfig.engine.idleRpm,
                redlineRpm: VehicleConfig.engine.redlineRpm,
                throttle: ride ? Math.min(0.6, Math.abs(ride.speed) / 10) : v.drivetrain.gear < 0 ? pedals.brake : pedals.throttle,
                speed: ride ? Math.abs(ride.speed) : this.walker ? 0 : Math.abs(v.speed),
                grounded: ride !== null || v.groundedWheels > 0,
                skid: this.walker ? 0 : Math.min(1, Math.max(0, (slip - 1.5) / 6)),
                engineOn: ride ? !!this.ridden?.carWorks : v.engineOn && !this.walker,
                cranks: !ride,
                engine: ride ? this.ridden!.car!.config.sound : VehicleConfig.sound,
            });
        }

        const speed = ride ? ride.speed : v.speed;
        const gear = ride ? (speed < -0.3 ? 'R' : speed < 0.3 ? 'N' : 'D') : v.drivetrain.gear < 0 ? 'R' : Math.abs(v.speed) < 0.3 && this.controller.state.throttle < 0.05 ? 'N' : String(v.drivetrain.gear);
        const guns = this.walker ? this.firearms : null, afoot = guns !== null && !ride;
        if (guns) this.touch?.setWeapons(1, this.weapons.rifleAmmoCount, guns.holstered ? null : 1, this.weapons.grenades);
        else this.touch?.setWeapons(
            this.weapons.hasGun ? this.weapons.ammo : 0,
            this.weapons.rifleAmmoCount,
            this.weapons.hasEquippedWeapon ? this.weapons.equippedAmmoCount : null,
            this.weapons.grenades,
        );
        const door = this.touch ? this.doorNear() : null;
        this.touch?.setDoor(door && (door.open ? 'open' : 'shut'));
        this.touch?.setOnFoot(guns !== null, afoot ? door !== null || this.reachableCar() !== null : Math.abs(speed) < OnFootConfig.maxExitSpeed, ride !== null);
        this.hud.el.classList.toggle('on-foot', afoot);
        this.touch?.setScope(afoot && !guns.holstered && !guns.gun.melee, this.scoping);
        this.touch?.setItems(this.stats.inventory.fuel, this.stats.inventory.repair, !!this.refuel, guns ? this.weapons.bones : 0);
        if (this.hud.el.hidden === false) {
            if (TESTING) this.hud.setDayNightButton(this.dayNight.state.daylight < 0.45);
            this.camera.getWorldDirection(this.bearingDir);
            this.zombies?.blips(p.x, p.z, 700, this.blips);
            const hurt = this.footHealth < 0.3;
            if (playing && hurt && !this.wasHurt) this.speak('hurt');
            this.wasHurt = hurt;
            const zoneLine = this.zoneHud(carWX, carWZ);
            this.hud.update({
                speedKmh: Math.abs(speed) * 3.6,
                gear,
                boost: v.boostTank,
                fuel: ride ? this.ridden!.fuel : this.stats.fuel,
                health: ride ? (this.ridden!.carWorks ? this.ridden!.state.health : 0) : this.stats.health,
                playerHealth: this.footHealth,
                stamina: afoot ? this.stamina.level : null,
                winded: this.stamina.winded,
                breath: this.breath.level < 1 || this.swimming ? this.breath.level : null,
                coins: this.stats.coins,
                xp: runXp(this.stats, this.difficulty) + this.stats.badgeXp,
                kills: this.stats.kills,
                distance: this.stats.distance,
                nights: this.stats.nights,
                clock: { time: this.dayNight.clock, ...this.dayNight.turn },
                goal: this.currentGoal(),
                ...(guns ? this.footGuns(guns) : this.carGuns()),
                holstered: !!guns?.holstered,
                melee: guns && !this.touch && (guns.holstered || !guns.gun.melee) && guns.readyMelee ? { name: FootGuns[guns.readyMelee].name, key: keyLabel(this.input.bindings.melee[0]) } : null,
                holsterKey: keyLabel(this.input.bindings.holster[0]),
                switchKey: keyLabel(this.input.bindings.switchWeapon[0]),
                grenades: this.weapons.grenades,
                fireKey: keyLabel(this.input.bindings.fire[0]),
                grenadeKey: keyLabel(this.input.bindings.grenade[0]),
                bones: guns ? this.weapons.bones : 0,
                boneKey: keyLabel(this.input.bindings.bone[0]),
                reticle: playing ? this.reticle : null,
                manualAim: guns ? !guns.holstered && this.scope < 0.6 && !this.freeLook.away : this.settings.aimMode === 'manual' && !this.touch,
                spread: guns && this.walker ? this.spreadPixels(guns.spread(this.footMotion(this.walker), this.scope)) : null,
                prompts: this.refuel ? [] : [...this.swapPrompt(), ...this.lowPrompts()],
                refuel: this.refuel ? 1 - this.refuel.left / GameplayConfig.pickups.refuelSeconds : null,
                fuelCans: this.stats.inventory.fuel,
                repairKits: this.stats.inventory.repair,
                fuelKey: keyLabel(this.input.bindings.useFuel[0]),
                repairKey: keyLabel(this.input.bindings.useRepair[0]),
                touch: !!this.touch,
                bearing: compassBearing(this.bearingDir.x, this.bearingDir.z),
                zone: zoneLine,
                map: {
                    x: carWX, z: carWZ, renderX: p.x, renderZ: p.z, zombies: this.blips, zone: zoneLine,
                    buildings: [this.houses?.obstacles ?? [], this.town?.obstacles ?? [], this.colonies?.obstacles ?? []],
                },
                // Outside the zone: the way back in comes first.
                target: zoneLine?.outside ? {
                    icon: 'zone' as const,
                    bearing: compassBearing(zoneLine.now.x - carWX, zoneLine.now.z - carWZ),
                    distance: Math.max(0, Math.hypot(zoneLine.now.x - carWX, zoneLine.now.z - carWZ) - zoneLine.now.r),
                } : this.guide ? {
                    icon: this.guide.icon,
                    bearing: compassBearing(this.guide.x - carWX, this.guide.z - carWZ),
                    distance: Math.hypot(this.guide.x - carWX, this.guide.z - carWZ),
                } : (() => {
                    const threat = this.zombies?.nearestThreat(this.me.x, this.me.z, 180);
                    return threat ? { icon: 'skull' as const, bearing: compassBearing(this.world.origin.toWorldX(threat.x) - carWX, this.world.origin.toWorldZ(threat.z) - carWZ), distance: threat.distance } : null;
                })(),
                rivals: this.net ? this.net.markers(carWX, carWZ, compassBearing) : this.rivals.rivals.filter((o) => o.state !== 'wreck').map((o) => ({
                    id: o.id, hostile: o.engaged,
                    bearing: compassBearing(o.x - carWX, o.z - carWZ), distance: Math.hypot(o.x - carWX, o.z - carWZ),
                })).filter((o) => o.distance < RivalConfig.senses.compassRange),
            }, this.time.realDt);
        }

        if (this.debug.isVisible) {
            const cs = this.world.chunks.stats;
            this.debug.setReadout(
                `${String(Math.round(Math.abs(v.speed) * 3.6)).padStart(3)} km/h   gear ${gear}   ${String(Math.round(v.drivetrain.rpm)).padStart(4)} rpm   ` +
                `wheels ${v.groundedWheels}/4   ${v.wheels[2].surface}   state ${this._state}\n` +
                `world ${Math.round(carWX)}, ${Math.round(carWZ)}   ` +
                `chunks ${cs.meshes}/${cs.chunks} (${cs.colliders} colliders, ${cs.queued + cs.inFlight} building)   ` +
                `${Math.round(cs.triangles / 1000)}k terrain tris   origin shifts ${this.world.origin.shifts}\n` +
                `houses ${this.houses?.count ?? 0}   fuel ${(this.stats.fuel * VehicleConfig.fuel.capacity).toFixed(1)} L   health ${Math.round(this.stats.health * 100)}%   pickups ${this.pickups.activeCount}   zombies ${this.zombies ? Object.entries(this.zombies.census).map(([k, v]) => `${k} ${v}`).join(' / ') : 0}   ` +
                `last crash ${Math.round(this.lastHit.crash * 3.6)} km/h → −${Math.round(this.lastHit.damage * 100)}%\n` +
                `time ${this.dayNight.clock}   trees+rocks ${this.vegetation?.instances ?? 0}   grass ${this.grass?.count ?? 0}   ` +
                `draw calls ${this.lastDraw.calls}   ${Math.round(this.lastDraw.triangles / 1000)}k tris drawn   F3 hides this`,
            );
        }

        // Speed blur: nothing below 45 km/h, all of it from 130; boosting adds to it. (Less motion asked for in the system: none.)
        const driving = playing && !this.walker && !this.followCam.reducedMotion, pace = Math.abs(this.vehicle.physics.speed);
        const blur = driving ? Math.min(1, THREE.MathUtils.smoothstep(pace, 12.5, 36) * (this.vehicle.physics.boosting ? 1.25 : 1)) : 0;
        // On foot, through your own eyes: a sprint streaks the edges a little, and a turn of the head smears the sides.
        const head = playing ? this.headAmount : 0, sprint = this.walker ? this.walker.sprint * OnFootConfig.head.sprintBlur * Math.min(1, head) : 0;
        this.post.speedBlur += (blur + sprint - this.post.speedBlur) * (driving || sprint > 0 ? 1 - Math.exp(-5 * this.time.realDt) : 1);
        const tall = 2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), smear = OnFootConfig.head.blur * head / tall;
        this.post.turnBlur.set(this.head.swing.x * smear / this.camera.aspect, -this.head.swing.y * smear).clampLength(0, 0.07);
        this.post.fading = this._state === 'menu' ? 0 : this.nearDeath.level;
        this.post.chill = this._state === 'menu' ? 0 : this.chill;
        this.post.film += ((this.filming ? 1 : 0) - this.post.film) * (1 - Math.exp(-2.5 * this.time.realDt));
        this.post.setTimeOfDay(light, this.dayNight.state.golden, gloom);
        const day = this.dayNight.state;
        this.post.setSun(this.dayNight.sunDirection, day.sunColor, Math.min(1, day.sunIntensity / 3) * (1 - gloom), day.fogColor);
        this.world.chunks.terrainMaterial.setWet(this.weather.wetness);
        this.streets?.setWet(this.weather.wetness);
        this.fires?.update(this.time.elapsedReal, light * (1 - 0.5 * gloom), this.scene.fog as THREE.FogExp2);
        this.plants?.update(carWX, carWZ);
        this.vegetation?.setDaylight(light * (1 - gloom));
        this.birds.update(dt, this.camera.position, this.dayNight.state.daylight);
        // Behind the loading screen nobody sees the frame: draw only now and then (compiles shaders,
        // uploads buffers) and give the rest of the time to building terrain.
        // Same behind the main menu's painting: the GPU goes to the backdrop instead.
        // The very first frame needs hundreds of shaders and all the textures: got ready in the background, or the
        // page would stand still for seconds. (Behind the loading screen that doesn't matter: the quickest way, then.)
        if (hidden && this._state === 'menu' && !this.warmedUp && !this.post.prepare()) { /* not yet */ }
        else if (!hidden || this.loadingFrames++ % 15 === 0) { this.post.render(); this.warmedUp = true; }
        // The readout is written before rendering, so it shows the frame before (counters reset each frame).
        this.lastDraw.calls = this.renderer.info.render.calls;
        this.lastDraw.triangles = this.renderer.info.render.triangles;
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
        this.emoteKeys();
        if (this.input.consumePressed('enterExit')) {
            if (this.riding !== null) this.leaveRide();
            else if (this.walker) this.getIn();
            else this.getOut();
        }
        if (this.walker) {
            if (this.input.consumePressed('holster')) this.toggleHolster();
            if (this.input.consumePressed('melee') && !this.down && !this.emote) this.switchMelee();
            if (this.input.consumePressed('torch')) this.toggleTorch();
            this.stanceKeys(this.walker);
            if (this.input.consumePressed('reset') && this.firearms.reload(this.reserve)) this.hands.reload();
            if (this.input.consumePressed('camera') && this.riding === null) this.switchFootView();
        }
        this.input.consumePressed('holster'); // on foot only
        this.input.consumePressed('melee');
        this.input.consumePressed('torch');
        for (const a of ['crouch', 'prone', 'stance'] as const) this.input.consumePressed(a);
        if (this.input.consumePressed('reset') && !this.walker) this.resetVehicle();
        if (this.input.consumePressed('useFuel')) this.useItem('fuel');
        if (this.input.consumePressed('useRepair')) this.useItem('repair');
        if (this.input.consumePressed('camera')) {
            const modes = CameraModes.filter((mode) => mode !== 'cockpit') as CameraMode[];
            const next = modes[(modes.indexOf(this.followCam.mode) + 1) % modes.length];
            this.followCam.setMode(next);
            this.settings.cameraMode = next;
            saveSettings(this.settings);
            this.hud.toast(`Camera: ${CameraModeNames[next]}`);
        }
        if (this.input.consumePressed('map')) {
            const size = this.hud.minimap.cycle();
            this.hud.toast(size === 'off' ? 'Map off' : `Map: ${size}`, 1.2);
        }
        if (this.input.consumePressed('mute') && this.audio) {
            this.settings.muted = this.audio.toggleMute();
            saveSettings(this.settings);
            this.hud.toast(this.settings.muted ? 'Sound off' : 'Sound on', 1.6, this.settings.muted ? 'soundOff' : 'soundOn');
        }
    }

    // --- on foot ---------------------------------------------------------------------------

    /** Where the player is: on their feet, or the car (RENDER space). */
    private get me(): THREE.Vector3 { return this.walker?.position ?? this.vehicle.root.position; }

    /** The parked car as something to walk round (RENDER space). */
    private parkedCar(): Obstacle { return carBox(this.vehicle, VehicleConfig); }

    /** The car we're standing next to: our own, one of those standing about, or (co-op) a friend's. */
    private reachableCar(): 'own' | ParkedCar | RemotePlayer | null {
        if (!this.walker || this.riding !== null) return null;
        const p = this.walker.position;
        let best: 'own' | ParkedCar | RemotePlayer | null = null, bestD = OnFootConfig.enterDistance;
        const look = (which: 'own' | ParkedCar | RemotePlayer, box: Obstacle, y: number) => {
            const d = boxDistance(box, p.x, p.z);
            if (d < bestD && Math.abs(p.y - y) < 3) { best = which; bestD = d; }
        };
        look('own', this.parkedCar(), this.vehicle.root.position.y);
        for (const c of this.found.shown.values()) look(c, carBox(c.car, c.config), c.car.root.position.y);
        if (this.net && !this.battle) for (const r of this.net.friends()) look(r, carBox(r.car!, r.car!.config), r.car!.root.position.y);
        return best;
    }

    /** Where the compass points when the car is no use (WORLD position of the player): home to the car if it still goes, else the nearest that does. */
    private guideOnFoot(wx: number, wz: number): { x: number; z: number; icon: 'fuel' | 'car' } | null {
        const o = this.world.origin, own = this.vehicle.position;
        const runs = !this.broken && (this.stats.fuel > 0 || this.stats.inventory.fuel > 0);
        if (runs) return this.walker ? { x: o.toWorldX(own.x), z: o.toWorldZ(own.z), icon: 'car' } : null;
        const car = this.found.nearest(wx, wz);
        // Only out of fuel: a can would do as well.
        const can = this.broken ? null : this.pickups.nearest('fuel', wx, wz, 1500);
        const far = (s: { x: number; z: number } | null) => s ? Math.hypot(s.x - wx, s.z - wz) : Infinity;
        if (can && far(can) < far(car)) return { x: can.x, z: can.z, icon: 'fuel' };
        return car && { x: car.x, z: car.z, icon: 'car' };
    }

    /** The car has taken all it can. It's finished, you aren't (in a battle you are: see `wreck`). */
    private breakDown(): void {
        this.broken = true;
        this.refuel = null;
        this.unhurtTime = 0;
        this.audio?.crash(0.8);
        this.followCam.shake(0.6);
        const p = this.vehicle.root.position;
        for (let i = 0; i < 14; i++) this.dust.smoke(_from.set(p.x, p.y + 0.8, p.z), 1);
        if (this.net) { this.hud.banner('Your car is wrecked', 'Now they\'re after you. Get out and run!', 5, 'warning'); return; }
        this.hud.banner('Your car is dead', 'It won\'t start again. Get out and find another one.', 5, 'warning');
        this.tip('deadCar');
    }

    /** Smoke from under the bonnet: a wisp when our car is nearly done, thick and black from a dead one. */
    private carSmoke(dt: number): void {
        this.smokeTimer -= dt;
        if (dt <= 0 || this.smokeTimer > 0) return;
        this.smokeTimer = 0.13;
        const puff = (car: Vehicle, front: number, health: number) => {
            const level = 1 - health / FoundCarConfig.smokeBelow;
            if (level <= 0 || Math.random() > 0.25 + 0.75 * level) return;
            this.dust.smoke(_from.set(0, 0.45, front * 0.7).applyQuaternion(car.root.quaternion).add(car.root.position), level);
        };
        puff(this.vehicle, VehicleConfig.layout.hitBox.front, this.stats.health);
        for (const p of this.found.shown.values()) if (isDead(p.spot)) puff(p.car, p.config.layout.hitBox.front, 0);
    }

    /** C, or the camera button, on foot: over the shoulder, or through the eyes. */
    private switchFootView(): void {
        const third = this.settings.footView !== 'third';
        this.settings.footView = third ? 'third' : 'first';
        saveSettings(this.settings);
        this.hud.toast(third ? 'Third person' : 'First person', 1.2);
    }

    /** Third person: the camera goes back over the shoulder, and the body does what you're doing. Near the eyes you see your hands instead. */
    private showSoldier(w: Walker, dt: number): void {
        const guns = this.firearms, dead = this.down;
        this.sinceFootShot += dt;
        const aiming = !this.emote && !guns.holstered && (this.sinceFootShot < SoldierConfig.aimAfterShot || this.scoping || this.input.isDown('fire'));
        this.footAiming = aiming;
        // However you were playing, you see yourself fall.
        const third = this.soldier.ready && (this.settings.footView === 'third' || dead || this.emote !== null); // an emote is there to be seen
        // In an emote the camera stands off a little further, right on him, and comes down with him.
        const e = this.emote, ease = 1 - Math.exp(-3.5 * this.time.realDt), low = e && (e.id === 'sit' || (e.id === 'exhausted' && e.time > COLLAPSE.walk)) ? 1 : 0;
        this.emoteView.x += ((e ? 1 : 0) - this.emoteView.x) * ease;
        this.emoteView.y += (low - this.emoteView.y) * ease;
        const { x: act, y: down } = this.emoteView, cam = SoldierConfig.camera, back = 0.5 * act;
        this.shoulder.update(this.time.realDt, this.camera, third, this.scope, aiming, this.castOnFoot, act < 0.01 ? cam : { right: cam.right * (1 - act), up: cam.up - 0.4 * act - 0.42 * down, back: cam.back + back, aimBack: cam.aimBack + back });
        const seen = this.soldier.ready && this.shoulder.seesBody;
        this.soldier.root.visible = seen;
        this.hands.unseen = seen || dead || this.emote !== null || Math.abs(this.freeLook.yaw) > 0.4 || Math.abs(this.freeLook.pitch) > 0.4; // the gun stays pointing ahead
        if (dead) w.pitch += ((this.soldier.fellBack ? -1.25 : -0.5) - w.pitch) * (1 - Math.exp(-3 * dt)); // look down at yourself (further, when he falls towards the camera)
        if (this.filming && seen) this.filmCamera(w, this.emote!.time);
        this.soldier.fill = this.post.film * (0.14 + 0.21 * this.dayNight.state.daylight); // (so he isn't just a shadow against the sky)
        w.going(_to);
        this.soldier.update(dt, {
            x: w.position.x, y: this.drawnFeet(w), z: w.position.z, yaw: w.yaw, pitch: this.emote ? 0 : w.pitch, vx: _to.x, vz: _to.z, grounded: w.grounded || w.swimming !== null, emote: this.emote?.id ?? null,
            gun: guns.holstered || this.emote ? null : guns.gun.id, aiming, reload: guns.reloadProgress, dead, torch: this.torchOut, stance: w.swimming !== null ? 'prone' : w.stance,
        });
    }

    /** The exhausted emote, shown like a scene in a film (until you look round for yourself). */
    private get filming(): boolean { return this.emote?.id === 'exhausted' && !this.emote.looked && this.walker !== null && !this.down; }

    /** Where the film camera goes, `out` from him: `angle` round from straight ahead of him, `high` above his feet. */
    private filmSpot(w: Walker, angle: number, far: number, high: number, out: THREE.Vector3): THREE.Vector3 {
        return out.set(w.position.x + Math.sin(w.yaw + angle) * far, this.drawnFeet(w) + high, w.position.z + Math.cos(w.yaw + angle) * far);
    }

    /**
     * One long take: he staggers towards the camera; it sinks with him as he drops, closes in slowly on his hands,
     * then goes down low and all the way round him as he looks up, and stays behind him: him, and the sky he looks at.
     */
    private filmCamera(w: Walker, t: number): void {
        const S = THREE.MathUtils.smoothstep, cam = this.camera;
        const drop = S(t, COLLAPSE.walk, COLLAPSE.knees + 0.5), close = S(t, COLLAPSE.knees + 0.3, COLLAPSE.sky[0]), sky = S(t, COLLAPSE.sky[0] - 0.4, COLLAPSE.sky[1] + 0.8);
        const round = THREE.MathUtils.smootherstep(t, COLLAPSE.sky[0] - 0.6, COLLAPSE.sky[1] + 5.5);
        const angle = THREE.MathUtils.lerp(0.35 + 0.2 * close, Math.PI, round), far = 3.7 - 1.45 * close + 0.95 * sky + 0.6 * round;
        const high = 1.25 - 0.35 * drop + 0.1 * close - 0.6 * sky, aim = 1.02 - 0.4 * drop + 0.15 * close + 0.13 * sky + 0.12 * round;
        const from = _filmAim.set(w.position.x, this.drawnFeet(w) + aim, w.position.z), at = this.filmSpot(w, this.film.side * angle, far, high, _filmAt);
        // A hand holds it: never quite still.
        at.x += 0.012 * Math.sin(t * 0.9); at.y += 0.01 * Math.sin(t * 1.3 + 1);
        at.y = Math.max(at.y, this.world.heightAt(at.x, at.z) + 0.3);
        const way = _filmWay.subVectors(at, from), long = way.length(), hit = this.castOnFoot(from, way.divideScalar(long), long + 0.25);
        cam.position.copy(from).addScaledVector(way, hit === null ? long : Math.max(0.7, hit - 0.25));
        cam.lookAt(from);
        cam.fov = 40;
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld();
    }

    /** First person: how much the head moves now (none over the shoulder, little through the sights). */
    private get headAmount(): number {
        if (!this.walker || this.ridden || this.down || this.followCam.reducedMotion) return 0;
        const eyes = 1 - Math.min(1, this.shoulder.distance / 0.5);
        return this.settings.headMotion * eyes * (1 - (1 - OnFootConfig.head.aimed) * this.scope);
    }

    /** First person: the camera leans, steps and breathes with the body (see HeadMotion). */
    private moveHead(w: Walker, playing: boolean): void {
        const amount = this.headAmount;
        if (playing) {
            w.going(_to);
            this.head.update(this.time.realDt, {
                yaw: w.yaw, pitch: w.pitch, stride: w.stride, pace: w.grounded && !this.sliding ? w.speed / OnFootConfig.walkSpeed : 0, tilt: this.sliding ? OnFootConfig.slide.tilt : 0,
                aside: _to.z * Math.sin(w.yaw) - _to.x * Math.cos(w.yaw), grounded: w.grounded, breath: this.stamina.breathing, amount,
                wind: this.sheltered ? 0 : this.wind.power, windAside: WIND_WAY.y * Math.sin(w.yaw) - WIND_WAY.x * Math.cos(w.yaw), cold: this.chill,
            });
        }
        if (amount > 0) this.head.apply(this.camera);
    }

    /**
     * The beam: from the flashlight's lens (in the soldier's hand in third person; low and to the left of
     * the view in first person) towards what the crosshair is on, so it lights what you're aiming at.
     */
    private aimTorch(dt: number): void {
        const cam = this.camera, fwd = cam.getWorldDirection(_torchDir);
        // Looking round him, his flashlight still points where he faces.
        const from = this.freeLook.away && this.walker && this.shoulder.seesBody ? (facing(this.walker, fwd), this.shoulder.eye) : cam.position;
        if (!(this.soldier.root.visible && this.soldier.torchLens(this.torch.position, _torchAim))) {
            // (Third person, before it's up in his hand: in front of his chest. At the camera it would light his back.)
            if (this.soldier.root.visible) this.torch.position.copy(this.soldier.root.position).addScaledVector(fwd, 0.5).setY(this.soldier.root.position.y + 1.25);
            else this.torch.position.set(-0.26, -0.24, -0.35).applyMatrix4(cam.matrixWorld);
        }
        // From the lens to what's looked at, a little behind the eyes, and never quite still.
        _torchAim.copy(from).addScaledVector(fwd, 30).sub(this.torch.position).normalize();
        const w = this.walker!, t = this.time.elapsedReal, sway = TorchConfig.sway * (1 + 1.6 * Math.min(1.8, w.speed / OnFootConfig.walkSpeed));
        _torchAim.x += Math.sin(w.stride) * sway * Math.min(1, w.speed) + Math.sin(t * 1.1) * sway * 0.5;
        _torchAim.y += Math.abs(Math.cos(w.stride)) * sway * Math.min(1, w.speed) + Math.sin(t * 1.7 + 1) * sway * 0.4;
        _torchAim.y -= TorchConfig.dip;
        const turned = this.torchWay.dot(_torchAim) < 0.3 ? 1 : 1 - Math.exp(-TorchConfig.follow * dt);
        this.torchWay.lerp(_torchAim, turned).normalize();
        this.torch.target.position.copy(this.torch.position).addScaledVector(this.torchWay, 30);
        this.torch.target.updateMatrixWorld();
    }

    /**
     * X crouch, V lie down (again: stand up); the touch button goes stand → crouch → lie down → stand.
     * Jumping gets you up, and so does breaking into a run from a crouch. Running, X (or the button) is a slide.
     */
    private stanceKeys(w: Walker): void {
        if (this.down || this.riding !== null || w.swimming !== null) return;
        const i = this.input, now = w.stance;
        let next: Stance | null = null;
        const rush = now === 'stand' && this.wantsRun && w.speed > 1, stick = i.consumePressed('stance');
        if (i.consumePressed('crouch') || (stick && (rush || now === 'slide'))) {
            if (rush) this.slideAsked = 0.4;
            else next = now === 'crouch' ? 'stand' : 'crouch';
        } else if (stick) next = now === 'stand' ? 'crouch' : now === 'crouch' ? 'prone' : 'stand';
        if (i.consumePressed('prone')) next = now === 'prone' ? 'stand' : 'prone';
        const jump = i.consumePressed('handbrake'), run = i.consumePressed('boost');
        if (!next && now !== 'stand' && (jump || (run && now === 'crouch'))) next = 'stand';
        if (next && next !== now && !w.setStance(next)) this.hud.toast(next === 'stand' ? 'No room to stand up here' : 'No room to crouch here', 1.4, 'warning');
        if (this.slideAsked > 0) {
            this.slideAsked -= this.time.realDt;
            if (this.wantsRun && w.slide()) this.startSlide(w);
        }
    }

    private startSlide(w: Walker): void {
        this.slideAsked = this.slideDust = 0;
        this.stamina.spend(OnFootConfig.slide.wind);
        const ground = this.world.surfaceAt(w.position.x, w.position.z, w.position.y);
        this.audio?.slide(ground === 'grass' || ground === 'mud', OnFootConfig.slide.seconds);
        this.followCam.shake(0.06);
    }

    /** Sliding just now: nobody can hold on to you. */
    private get sliding(): boolean { return this.walker?.stance === 'slide' && this.riding === null; }

    /** The flashlight is in his hand and on: switched on, and dark enough to need it. */
    private get torchOut(): boolean { return this.torchOn && this.torchDark && !this.down && !this.emote; }

    /** L on foot: the flashlight on or off, with a click. */
    private toggleTorch(): void {
        this.torchOn = !this.torchOn;
        this.audio?.click();
        this.hud.toast(!this.torchOn ? 'Flashlight off' : this.torchDark ? 'Flashlight on' : 'Flashlight on: he takes it out when it gets dark', 1.2, 'warning');
    }

    /** In the car: the soldier at the wheel (from his own eyes you don't see him). */
    private showDriver(dt: number): void {
        const s = this.soldier;
        s.root.visible = s.ready && this.vehicle.root.visible && this.vehicle.root.parent !== null && this.followCam.mode !== 'cockpit';
        s.drive(dt, this.vehicle.root, vehicleDef(this._vehicleId).driver, this.controller.state.steer, this.vehicle.physics.speed, 0.12 + 0.88 * this.dayNight.state.daylight);
    }

    /** A friend's passenger: the camera over the car, looking where we aim, and the soldier at the window. */
    private showPassenger(w: Walker, ride: Ride, dt: number): void {
        const guns = this.firearms, box = this.ridden!.car!.config.layout.hitBox, half = (box.front - box.back) / 2, c = SoldierConfig.camera.ride;
        this.sinceFootShot += dt;
        this.footAiming = !guns.holstered && (this.sinceFootShot < SoldierConfig.aimAfterShot || this.input.isDown('fire'));
        w.render(1, dt, this.camera);
        this.shoulder.update(this.time.realDt, this.camera, true, 0, this.footAiming, this.castOnFoot, { right: c.right, up: c.up, back: c.back * half, aimBack: c.aimBack * half });
        this.hands.hide();
        this.soldier.root.visible = this.soldier.ready;
        this.soldier.drive(dt, ride.root, ride.seat, 0, ride.speed, 0.12 + 0.88 * this.dayNight.state.daylight,
            { yaw: w.yaw, pitch: w.pitch, gun: guns.holstered ? null : guns.gun.id, aiming: this.footAiming, reload: guns.reloadProgress });
    }

    /** What our own shots and view go through: ourselves, or the car we're a passenger in. */
    private get ownBody(): Vehicle['body'] | undefined { return this.ridden?.car?.body ?? this.walker?.body; }

    private castOnFoot = (from: THREE.Vector3, dir: THREE.Vector3, reach: number): number | null => this.physics.castRay(from, dir, reach, this.ownBody)?.distance ?? null;

    /** Where bullets and grenades start (the eyes), and the way to what the crosshair is on. */
    private footAim(eye: THREE.Vector3, dir: THREE.Vector3): void {
        eye.copy(this.shoulder.distance > 0.01 ? this.shoulder.eye : this.camera.position);
        if (this.freeLook.away && this.walker) { facing(this.walker, dir); return; }
        this.shoulder.aimFrom(this.camera, OnFootConfig.aimReach, (from, d, reach) => {
            const wall = this.castOnFoot(from, d, reach) ?? reach;
            const near = this.zombies?.rayTarget(from, d, wall)?.distance ?? wall;
            return this.footFoe(from, d, near)?.distance ?? near;
        }, dir);
    }

    /** Killed on foot: nothing more to do but fall. */
    private get down(): boolean { return this.walker !== null && this.footHealth <= 0; }

    /** How much closer the scope brings things now: the optic's own zoom, changed by the wheel. */
    private scopeZoom(): number {
        const z = this.firearms.gun.optic.zoom;
        return Math.max(1.25, z * (1 + OnFootConfig.wheel.step * this.scopeStepShown));
    }

    /** One notch of the wheel to switch gun (all the notches read are used up: one switch per flick). */
    private wheelSwitch(): boolean {
        if (!this.input.consumeWheel()) return false;
        const now = this.time.elapsedReal;
        if (now - this.wheelSwitchAt < OnFootConfig.wheel.switchEvery) return false;
        this.wheelSwitchAt = now;
        return true;
    }

    /** Away from the scope, at once. */
    private lowerScope(): void {
        this.scoping = false;
        this.scope = 0;
        this.hud.setScope(0);
    }

    /** Guns away (run faster), or out again. */
    private toggleHolster(): void {
        const guns = this.firearms;
        if (this.swimming) { this.hud.toast('No shooting while you swim', 1.4, 'breath'); return; }
        if (guns.holstered) {
            guns.draw(this.reserve);
            this.hands.equip(guns.gun.id);
        } else {
            guns.holster();
            this.hands.bare();
            this.tip('sprint');
        }
    }

    /** Take a car that's standing about; ours stays here, as it is. */
    private takeCar(p: ParkedCar): void {
        const { spot, car } = p, o = this.world.origin, old = this.vehicle;
        const at = { x: spot.x, z: spot.z, yaw: car.yaw, y: car.position.y };
        const left = {
            vehicle: this._vehicleId, x: o.toWorldX(old.position.x), y: old.position.y, z: o.toWorldZ(old.position.z), yaw: old.yaw,
            health: this.broken ? 0 : this.stats.health, fuel: this.stats.fuel,
        };
        this.found.drive(spot.id);
        activateVehicle(structuredClone(p.config));
        this.swapVehicle(this.cars.model(spot.vehicle));
        this.sharedModel = true;
        this.nowDriving(spot.vehicle);
        this.found.leave(left);
        this.stats.health = spot.health;
        this.stats.fuel = spot.fuel;
        this.broken = this.strandedTold = this.lowWarned = false;
        this.emptyTime = this.stalledTime = 0;
        this.guide = null;
        this.resetVehicle(o.toRenderX(at.x), o.toRenderZ(at.z), at.yaw);
        this.settle(at.x, at.z, at.yaw, at.y);
        this.followCam.snap();
        this.audio?.pickup('repair');
        this.hud.toast(`${vehicleDef(spot.vehicle).name}: it starts!`, 2.4, 'car');
    }

    /** Stand our car still on its wheels at a WORLD spot (a reset drops it from a little above). */
    private settle(x: number, z: number, yaw: number, y = this.vehicle.position.y): void {
        const { position, rotation } = this.found.pose({ x, z, yaw, y }, this._vehicleId, this.vehicle);
        this.vehicle.moveTo(position, rotation, 0, 0, 0, true);
        this.markPosition();
    }

    /** Park and step out on whichever side there's room, the driver's first. */
    private getOut(): void {
        const v = this.vehicle.body.linvel();
        if (Math.hypot(v.x, v.y, v.z) > OnFootConfig.maxExitSpeed) { this.hud.toast('Stop the car to get out', 1.6, 'car'); return; }
        if (this.refuel) { this.hud.toast('Wait until the can is empty', 1.6, 'fuel'); return; }
        const at = this.besideCar(this.parkedCar(), this.vehicle.position.y);
        if (at) this.stepOut(at.x, at.feet, at.z, this.vehicle.yaw);
        else this.hud.toast('No room to get out here', 1.8, 'car');
    }

    /** Where there's room to stand beside a car (RENDER space; `y`: its height), or null. */
    private besideCar(c: Obstacle, y: number, firstSide = 1): { x: number; feet: number; z: number } | null {
        const side = c.hx + OnFootConfig.radius + 0.35, end = c.hz + OnFootConfig.radius + 0.35;
        const spots = [[side, 0], [-side, 0], [side, -c.hz * 0.7], [-side, -c.hz * 0.7], [0, -end], [0, end]] as const;
        for (const [across, lz] of spots) {
            const lx = across * firstSide;
            const x = c.x + lx * c.cos + lz * c.sin, z = c.z - lx * c.sin + lz * c.cos;
            let feet = this.world.groundAt(x, y + 1, z);
            const level = this.world.generator.waterLevel(this.world.origin.toWorldX(x), this.world.origin.toWorldZ(z));
            // In deep water: up to the surface.
            const deep = level - feet > OnFootConfig.water.swimDepth;
            if (deep) feet = level + OnFootConfig.water.eyes - OnFootConfig.eyeHeight;
            if ((!deep && Math.abs(feet - y) > 2.5) || !Walker.fits(this.physics, x, feet, z)) continue;
            return { x, feet, z };
        }
        return null;
    }

    /** Leave the car standing where it is and put the player on their feet at (x, z) (RENDER space). */
    private stepOut(x: number, feet: number, z: number, yaw: number): void {
        void this.cars.ensure(this._vehicleId); // if we take another car, this one has to stay standing here
        this.vehicle.setParked(true);
        this.controller.state.throttle = this.controller.state.brake = this.controller.state.steer = 0;
        this.horde = [];
        this.reticle = null;
        this.walker = new Walker(this.physics, {
            ground: (gx, gy, gz) => this.world.groundAt(gx, gy, gz),
            water: (gx, gz) => this.world.generator.waterLevel(this.world.origin.toWorldX(gx), this.world.origin.toWorldZ(gz)),
        }, x, feet + 0.05, z, yaw);
        if (this._state === 'playing') this.speak('outside');
        this.followCam.enabled = false;
        this.shoulder.snap(this.settings.footView === 'third');
        this.head.reset();
        this.soldier.reset(yaw);
        this.sinceFootShot = Infinity;
        if (this.firearms.holstered) this.hands.bare();
        else this.hands.equip(this.firearms.gun.id);
        this.lookControls.setEnabled(this._state === 'playing');
    }

    /** A watchtower door within reach on foot. */
    private doorNear() {
        const w = this.walker;
        return w && this.riding === null ? this.towers?.doorNear(w.position.x, w.feet, w.position.z) ?? null : null;
    }

    /** On foot, up in a watchtower's cabin with its door open: the zombies can get in. */
    private get towerOpen(): boolean {
        const w = this.walker;
        return !!w && this.riding === null && !!this.towers?.openAround(w.position.x, w.feet, w.position.z);
    }

    /** Behind the wheel: of our own car, or of one we've found. */
    private getIn(): void {
        if (this.askedUntil) return; // a friend may be about to give us theirs for ours
        // At a watchtower's door: open it or shut it.
        const door = this.doorNear();
        if (door) {
            door.toggle();
            this.audio?.door(door.x, door.y, door.z, door.open); // (it was open: it's shutting)
            return;
        }
        const at = this.reachableCar();
        if (!at) { this.hud.toast('Stand next to a car to get in', 1.6, 'car'); return; }
        if (at instanceof RemotePlayer) { this.getInFriends(at); return; }
        if (at === 'own' ? this.broken : isDead(at.spot)) {
            this.audio?.warning();
            this.hud.toast(this.net ? 'It\'s wrecked' : 'It won\'t start — find another car', 1.8, 'car');
            return;
        }
        if (at !== 'own') { this.takeCar(at); return; }
        this.takeWheel();
    }

    /** Behind the wheel of our own car. */
    private takeWheel(): void {
        const p = this.vehicle.position;
        this.stopWalking();
        this.world.prepare(p.x, p.z); // ground under the wheels again before it's let go
        this.followCam.snap();
        this.markPosition();
        this.crashes.reset();
    }

    // --- sharing cars (co-op) ----------------------------------------------------------------

    /** The friend whose passenger we are, while their car is there. */
    private get ridden(): RemotePlayer | null { return this.riding === null ? null : this.net?.friend(this.riding) ?? null; }

    /** A friend's car: the other seat if they're driving, the wheel if they've left it. */
    private getInFriends(r: RemotePlayer): void {
        if (!r.carWorks) { this.audio?.warning(); this.hud.toast('It\'s wrecked', 1.8, 'car'); return; }
        if (r.onFoot) { this.askForCar(r); return; }
        if (this.net!.passengerOf(r.id)) { this.hud.toast('No free seat', 1.8, 'car'); return; }
        if (Math.abs(r.state.speed) > OnFootConfig.maxExitSpeed) { this.hud.toast('It has to stop first', 1.8, 'car'); return; }
        if (this.time.elapsedReal < this.askedUntil) return;
        this.lowerScope();
        this.audio?.setBreathing(0);
        this.hands.hide();
        this.reticle = null;
        this.riding = r.id;
        this.rideWrecked = false;
        this.rideYaw = null;
        this.shoulder.snap(true);
        this.hud.toast(`Riding with ${r.name}`, 2, 'car');
        this.net!.sendNow();
    }

    /** No longer in their seat (the walker is put on their feet, or behind a wheel, by the caller). */
    private stopRiding(): void {
        if (this.riding === null) return;
        this.riding = null;
        this.vehicle.lendHeadlight(null);
    }

    /** Get out of a friend's car. `thrown`: whether it's a good moment or not. */
    private leaveRide(thrown = false): void {
        const car = this.ridden?.car, w = this.walker!;
        if (!thrown && Math.abs(this.ridden?.ride?.speed ?? 0) > OnFootConfig.maxExitSpeed) { this.hud.toast('The car has to stop first', 1.6, 'car'); return; }
        const at = car && this.besideCar(carBox(car, car.config), car.root.position.y, -1); // the passenger's side first
        if (!at && !thrown) { this.hud.toast('No room to get out here', 1.8, 'car'); return; }
        const { x, z } = at ?? w.position, feet = at?.feet ?? this.world.groundAt(x, w.position.y + 1, z), yaw = w.yaw;
        this.stopWalking();
        this.stepOut(x, feet, z, yaw);
        this.net?.sendNow();
    }

    /** Every frame in a match: our place in a friend's car, and what our own passenger has to know. */
    private shareCar(dt: number): void {
        this.cabinTimer -= dt;
        if (this.cabinHarm > 0 && this.cabinTimer <= 0) {
            const id = this.net!.passengerOf(this.net!.session.myId)?.id;
            if (id !== undefined) this.net!.session.send({ k: 'cabin', dmg: Math.round(this.cabinHarm * 1000) / 1000 }, id);
            this.cabinHarm = 0;
            this.cabinTimer = 0.15;
        }
        if (this.askedUntil && this.time.elapsedReal >= this.askedUntil) {
            this.askedUntil = 0;
            if (this.riding !== null && this.ridden?.onFoot) this.leaveRide(true); // nobody to drive it
        }
        if (this.riding === null || !this.walker) return;
        const r = this.ridden, ride = r?.ride;
        if (!r || !ride) { this.leaveRide(true); return; } // they've left the match
        const other = this.net!.passengerOf(r.id);
        if (other && other.id < this.net!.session.myId) { this.hud.toast('No free seat', 1.8, 'car'); this.leaveRide(true); return; } // both got in at once
        this.walker.sit(seatOf(ride, _to));
        // The view turns with the car; on getting in, it looks ahead.
        _to.set(0, 0, 1).applyQuaternion(ride.root.quaternion);
        const yaw = Math.atan2(_to.x, _to.z);
        if (this.rideYaw === null) this.walker.look(yaw - this.walker.yaw, -0.08 - this.walker.pitch);
        else this.walker.look(yaw - this.rideYaw, 0);
        this.rideYaw = yaw;
        this.vehicle.lendHeadlight(ride.root);
        if (!r.carWorks && !this.rideWrecked) {
            this.rideWrecked = true;
            this.hud.banner('The car is wrecked', 'Now they\'re after you. Get out and run!', 5, 'warning');
        }
        if (!r.alive) this.leaveRide(true); // the driver is dead
        else if (r.onFoot && !this.askedUntil) {
            // The driver got out: the wheel is ours, if the car still goes.
            if (r.carWorks && this._state === 'playing') this.askForCar(r);
            else if (!r.carWorks) this.leaveRide(true);
        }
    }

    /** Our car as it stands, to hand over. */
    private carToTrade(): CarTrade {
        const o = this.world.origin, p = this.vehicle.position, q = this.vehicle.quaternion;
        return { v: this._vehicleId, p: [o.toWorldX(p.x), p.y, o.toWorldZ(p.z)], q: [q.x, q.y, q.z, q.w], h: this.broken ? 0 : this.stats.health, f: this.stats.fuel };
    }

    /** Ask a friend for the wheel of the car they've left standing. Their answer is the `give` message. */
    private askForCar(r: RemotePlayer): void {
        const net = this.net!;
        if (this.time.elapsedReal < this.askedUntil) return;
        if (!net.online(r.id)) {
            this.hud.toast(`${r.name} is reconnecting — try again in a moment`, 2, 'car');
            if (this.riding !== null) this.leaveRide(true);
            return;
        }
        this.askedUntil = this.time.elapsedReal + 5;
        // Its model first, so the trade itself takes no time.
        void this.cars.ensure(vehicleDef(r.vehicle).id).then(() => {
            if (this.net !== net || !this.askedUntil) return;
            this.askedUntil = this.time.elapsedReal + 8; // well over the lender's 3 s: a late yes would leave the same car twice
            net.session.send({ k: 'ask', x: r.state.x, z: r.state.z, car: this.carToTrade() }, r.id);
        });
    }

    /** A friend wants to drive our car: theirs for ours, unless we're in it, it's dead, or it's already another one. */
    private async lendCar(to: number, x: number, z: number, theirs: CarTrade | null): Promise<void> {
        const net = this.net;
        if (!net || !theirs) return;
        const asked = performance.now();
        await this.cars.ensure(vehicleDef(theirs.v).id);
        if (this.net !== net) return;
        const mine = this.carToTrade();
        const ok = !this.battle && this.walker !== null && !this.broken && !this.askedUntil && performance.now() - asked < 3000
            && Math.hypot(mine.p[0] - x, mine.p[2] - z) < 10;
        net.session.send({ k: 'give', car: ok ? mine : null }, to);
        if (!ok) return;
        this.tradeCar(theirs);
        this.hud.toast(`${net.who(to).name} is driving your car`, 2.4, 'car');
    }

    /** From now on our car is this one, standing where it stands (we stay on our feet, or in our seat). */
    private tradeCar(c: CarTrade): void {
        const def = vehicleDef(c.v), o = this.world.origin;
        this.refuel = null;
        activateVehicle(structuredClone(this.cars.config(def.id)!));
        this.swapVehicle(this.cars.model(def.id), true);
        this.sharedModel = true;
        this.nowDriving(def.id);
        this.stats.health = c.h;
        this.stats.fuel = c.f;
        this.broken = c.h <= 0;
        this.strandedTold = this.lowWarned = false;
        this.emptyTime = this.stalledTime = 0;
        this.guide = null;
        this.vehicle.setParked(true);
        this.vehicle.moveTo(new THREE.Vector3(o.toRenderX(c.p[0]), c.p[1], o.toRenderZ(c.p[2])), new THREE.Quaternion(...c.q).normalize(), 0, 0, 0, true);
        this.markPosition();
        this.trades++;
        this.net?.sendNow();
    }

    /** Take the walker out of the world and give the car back its weight (getting in, or a new run). */
    private stopWalking(): void {
        this.emote = null;
        this.emoteMenu.close();
        if (!this.walker) return;
        this.stopRiding();
        this.lowerScope();
        this.audio?.setBreathing(0);
        this.walker.dispose();
        this.walker = null;
        this.vehicle.setParked(false);
        this.lookControls.setEnabled(false);
        this.hands.hide();
        this.soldier.root.visible = false;
        this.followCam.enabled = true;
    }

    /** Turn your head on foot by a mouse or finger movement (px). */
    private lookBy(dx: number, dy: number): void {
        if (this.down) return;
        const k = 0.0022 * this.settings.mouseSensitivity * (this.touch ? 2 : 1);
        if (this.walker && this.freeLook.held) {
            // (A nudge of the mouse doesn't spoil the scene.)
            if (this.filming && (this.film.nudged += Math.abs(dx) + Math.abs(dy)) < (this.touch ? 40 : 250)) return;
            this.freeLook.look(-dx * k, -dy * k * (this.settings.invertCameraY ? -1 : 1), this.emote !== null || this.settings.footView === 'third', this.walker.pitch);
            if (this.emote) this.emote.looked = true;
            return;
        }
        if (dx) this.lookedAt = this.time.elapsedReal;
        // Finer aim through the scope, finer still the closer it's zoomed.
        const near = (1 + (OnFootConfig.scope.slow - 1) * this.scope) * (1 + (this.scopeZoom() / this.firearms.gun.optic.zoom - 1) * this.scope);
        this.walker?.look(-dx * k / near, -dy * k / near * (this.settings.invertCameraY ? -1 : 1));
    }

    /** J: the emotes to pick from, by number; and the one going on: over when it's done, or when you do anything else. */
    private emoteKeys(): void {
        const i = this.input, w = this.walker, dt = this.time.realDt, menu = this.emoteMenu;
        const able = w !== null && this.riding === null && !this.swimming;
        if (i.consumePressed('emote') && able) { menu.toggle(); this.audio?.readySong(); }
        if (!able) { menu.close(); this.emote = null; return; }
        if (menu.open) EMOTES.forEach((e, n) => {
            const picked = [i.consumeCode(`Digit${n + 1}`), i.consumeCode(`Numpad${n + 1}`)].includes(true);
            if (picked && menu.open) { menu.close(); this.startEmote(e.id); }
        });
        const e = this.emote;
        if (!e) return;
        const before = e.time, { seconds } = EMOTES.find((m) => m.id === e.id)!;
        e.time += dt;
        const going = (['forward', 'back', 'left', 'right'] as const).some((a) => i.isDown(a)) || Math.hypot(i.stick.x, i.stick.y) > 0.25;
        if (!going || e.time > 1) e.free = true; // (still holding the key he was walking with: give him a moment)
        const other = (['fire', 'aim', 'handbrake', 'crouch', 'prone', 'stance', 'grenade', 'bone', 'boost', 'reset'] as const).some((a) => i.isDown(a));
        if ((going && e.free) || other || !w.grounded && e.time > 0.5 || (seconds !== null && e.time >= seconds)) { this.emote = null; return; }
        // The view swings round to see his face, unless you look for yourself.
        if (!e.looked) {
            const k = 1 - Math.exp(-2.2 * dt);
            this.freeLook.yaw += (2.5 - this.freeLook.yaw) * k;
            this.freeLook.pitch += (-0.12 - w.pitch - this.freeLook.pitch) * k;
        }
        // His knees hit the ground.
        if (e.id === 'exhausted' && before < COLLAPSE.knees && e.time >= COLLAPSE.knees) {
            this.audio?.landing();
            if (!this.followCam.reducedMotion) this.followCam.shake(0.05);
            const x = w.position.x + Math.sin(w.yaw) * 0.35, z = w.position.z + Math.cos(w.yaw) * 0.35;
            this.dust.puff(_impact.set(x, w.feet + 0.05, z), UP_NORMAL, this.world.surfaceAt(x, z, w.position.y));
        }
    }

    private startEmote(id: EmoteId): void {
        const w = this.walker;
        if (!w || this.down || this.riding !== null || this.swimming || !w.grounded || this._state !== 'playing') return;
        if (w.stance !== 'stand' && !w.setStance('stand')) { this.hud.toast('No room to stand up here', 1.4, 'warning'); return; }
        this.lowerScope();
        this.emote = { id, time: 0, free: false, looked: false };
        // Filmed from the side with more room; if there's enough on both, from where the sun lights him.
        const room = (side: number) => {
            _filmAim.set(w.position.x, this.drawnFeet(w) + 0.9, w.position.z);
            let least = Infinity;
            for (const angle of [0.6, 1.2, 1.8, 2.4]) {
                const way = this.filmSpot(w, side * angle, 3.5, 0.9, _filmWay).sub(_filmAim).normalize();
                least = Math.min(least, (this.castOnFoot(_filmAim, way, 4) ?? 4) + (angle < 1 ? 0.5 * way.dot(this.dayNight.sunDirection) : 0.5));
            }
            return least;
        };
        this.film.side = room(1) >= room(-1) ? 1 : -1;
        this.film.nudged = 0;
    }

    /** Run held, with the wind for it. */
    private get wantsRun(): boolean { return !this.scoping && ['stand', 'slide'].includes(this.walker?.stance ?? 'stand') && (this.input.isDown('boost') || this.input.stick.run) && this.stamina.canRun; }

    /** How much the run itself turns the view (−1 left … 1 right): not while aiming, backing off, or looking around yourself. */
    private runSteer(): number {
        const i = this.input, on = (a: Parameters<InputManager['isDown']>[0]) => (i.isDown(a) ? 1 : 0);
        if (this.settings.footView !== 'third' || this.footAiming || this.sliding || !this.wantsRun) return 0;
        if (on('forward') - on('back') + i.stick.y < -0.2 || this.time.elapsedReal - this.lookedAt < OnFootConfig.turnRest) return 0;
        return on('right') - on('left') + i.stick.x;
    }

    /** One physics step on foot: the car stands still, everything else goes on. */
    private walkStep(w: Walker, dt: number): void {
        if (this.riding !== null) { this.physics.step(); this.vehicle.postPhysics(); return; }
        if (this.down) { w.fixedUpdate({ forward: 0, right: 0, run: false, jump: false, limp: true }, dt); return; }
        const i = this.input, acting = this.emote, on = (a: Parameters<InputManager['isDown']>[0]) => (!acting && i.isDown(a) ? 1 : 0);
        const wasGrounded = w.grounded, swam = this.swimming;
        const { stick } = i;
        // In an emote he goes where that takes him.
        const stride = acting ? emoteStride(acting.id, acting.time) : 0;
        w.fixedUpdate({ forward: acting ? (stride > 0 ? 1 : 0) : on('forward') - on('back') + stick.y, right: acting ? 0 : on('right') - on('left') + stick.x, run: !acting && this.wantsRun, jump: on('handbrake') > 0, free: this.firearms.holstered, turns: this.settings.footView === 'third', quick: (acting ? stride : 1) * this.nearDeath.quick * (this.scoping ? OnFootConfig.scope.walk : 1) * this.heldBack() * this.headwind(w) }, dt);
        // In the air counts too, so hopping along doesn't rest you.
        const fast = w.speed > OnFootConfig.walkSpeed * 1.35 * this.nearDeath.quick;
        this.stamina.update(dt, fast, w.sprint, w.speed < 0.5);
        // The same steps walking and running, only closer together the faster you go (longer strides, too).
        if (this.sliding) {
            this.footstepClock = 0;
            this.slideDust -= dt;
            if (w.grounded && this.slideDust <= 0) {
                this.slideDust = 0.07;
                _impact.set(w.position.x, w.feet + 0.05, w.position.z);
                this.dust.puff(_impact, UP_NORMAL, this.world.surfaceAt(w.position.x, w.position.z, w.position.y));
            }
        } else if (w.grounded && w.speed > 0.7) {
            this.footstepClock -= dt;
            if (this.footstepClock <= 0) {
                const p = w.position, ground = this.world.surfaceAt(p.x, p.z, p.y);
                this.audio?.footstep(ground === 'grass' || ground === 'mud');
                this.footstepClock = Math.min(0.55, 0.48 * (OnFootConfig.walkSpeed / (w.speed / this.nearDeath.quick)) ** 0.65);
            }
        } else this.footstepClock = 0;
        this.rivals.fixedUpdate(dt);
        this.physics.step();
        this.vehicle.postPhysics();
        w.postPhysics();
        if (!wasGrounded && w.grounded && !swam) this.audio?.landing();
        this.rivals.postPhysics();
    }

    /** Out of the wind: in a tunnel. */
    private sheltered = false;

    /** The wind and the cold: gusts, their sound, the jolt they give the car, and how chilled you are. */
    private blow(dt: number, playing: boolean, gloom: number): void {
        this.wind.update(dt, this.weather.wind);
        const { power, steady, struck } = this.wind, walking = this.walker !== null && this.riding === null;
        this.sheltered = gloom > 0.5;
        this.audio?.setWind(this._state === 'menu' || this._state === 'loading' ? 0 : power, Math.max(0.9 * gloom, walking ? 0 : 0.5));
        if (struck && playing && !this.sheltered && !this.followCam.reducedMotion && !walking) this.followCam.shake(0.05 * steady);
        // The cold creeps in over a while: the wind, being soaked, the night. The car keeps most of it out.
        const cold = this.weather.wind * (0.7 + 0.2 * this.weather.rain + 0.1 * (1 - this.dayNight.state.daylight));
        const felt = cold * (walking ? 1 : 0.35) * (1 - 0.6 * gloom);
        this.chill += (felt - this.chill) * (1 - Math.exp(-dt / 7));
    }

    /** On foot in the cold: your breath smokes. */
    private breathe(dt: number, playing: boolean, light: number): void {
        const w = this.walker;
        let cold = 0;
        if (w) {
            facing(w, _breathWay);
            if (this.soldier.root.visible) _breath.set(w.position.x, this.drawnFeet(w) + 1.6 * (w.stance === 'stand' ? 1 : 0.65), w.position.z).addScaledVector(_breathWay, 0.22);
            else { _breath.copy(this.camera.position).addScaledVector(_breathWay, 0.42); _breath.y -= 0.17; }
            if (playing && this.riding === null && !this.down && !this.emote && w.swimming === null && w.stance !== 'prone') cold = THREE.MathUtils.smoothstep(this.chill, 0.25, 0.7);
        }
        const scale = this.renderer.domElement.height / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)));
        this.mist.update(dt, cold, this.stamina.breathing, _breath, _breathWay, this.sheltered ? 0 : this.wind.power, light, scale);
    }

    /** Walking into a gust is harder going, and with it behind you a little easier. */
    private headwind(w: Walker): number {
        if (this.sheltered || w.swimming !== null) return 1;
        const v = w.going(_gust), speed = Math.hypot(v.x, v.z);
        return speed < 0.3 ? 1 : 1 + GameplayConfig.weather.wind.drag * this.wind.power * (v.x * WIND_WAY.x + v.z * WIND_WAY.y) / speed;
    }

    /** On foot and out of our depth. */
    private get swimming(): boolean { return this.riding === null && this.walker?.swimming != null; }

    /** Where the body's feet are drawn: a swimmer lies along the surface. */
    private drawnFeet(w: Walker): number { return w.swimming !== null && !this.down ? w.swimming - 0.2 : w.feet; }

    /** Deep water: into it and out again (the gun goes away meanwhile), the breath it costs, and drowning. */
    private updateBreath(dt: number): void {
        const w = this.walker, s = this.swim, guns = this.firearms, on = this.swimming;
        if (this.down) return;
        if (on !== s.on) {
            if (on) {
                s.armed = !guns.holstered;
                if (s.armed) { guns.holster(); this.hands.bare(); }
                this.scoping = false;
                this.audio?.splash(0.35);
                this.tip('swim');
            } else if (s.armed) {
                s.armed = false;
                if (w && this.riding === null) { guns.draw(this.reserve); this.hands.equip(guns.gun.id); }
            }
            s.on = on;
            s.stroke = 1;
        }
        if (on && w!.speed > 0.8 && (s.stroke -= dt * w!.speed / OnFootConfig.water.speed) <= 0) {
            s.stroke = 1.25;
            this.audio?.splash(0.08);
        }
        // At the wheel (or beside it) of a car that's gone under.
        const car = w ? this.riding !== null ? this.ridden?.car?.root.position : undefined : this.vehicle.root.position, o = this.world.origin;
        const under = !!car && this.world.generator.waterLevel(o.toWorldX(car.x), o.toWorldZ(car.z)) > car.y + 1.1;
        const harm = this.breath.update(dt, on || under, on && this.input.isDown('boost'));
        if (this.breath.level > OnFootConfig.water.warn) s.warned = false;
        else if ((on || under) && !s.warned) {
            s.warned = true;
            this.hud.toast(on ? 'Running out of breath: get to the shore!' : 'The car is under water: get out!', 2.6, 'breath');
        }
        this.hurtPlayer(harm);
    }

    /** Every frame while playing (real seconds): the near-death moment, your heart, and how hard they're pulling at you. */
    private feelHealth(dt: number): void {
        const health = this.footHealth, near = this.nearDeath;
        near.update(dt, health);
        this.audio?.setNearDeath(near.level, near.scale);
        this.followCam.setHeld(this.clawing / 3);
        // Zombies on you: the screen's edges stay red, and the view is tugged about, more the more there are.
        const many = this.cheats.invincible || this.shielded || health <= 0 ? 0 : this.attackers;
        this.hud.setMauled(many ? Math.min(1, 0.4 + 0.12 * (many - 1)) : 0);
        this.tugTimer -= dt;
        if (many && this.tugTimer <= 0) {
            this.tugTimer = 0.4 + Math.random() * 0.3;
            this.followCam.shake(Math.min(0.16, 0.05 + 0.02 * many));
            if (!this.walker) this.followCam.jolt(Math.random() * 2 - 1, Math.min(0.4, 0.14 + 0.05 * many)); // on foot every bite does this
            else {
                // One of them has hold of you and pulls you back towards it.
                const from = this.zombies?.nearestThreat(this.me.x, this.me.z, 2.5);
                if (from && from.distance > 0.1 && !this.sliding) {
                    const tug = OnFootConfig.held.tug * (0.7 + 0.3 * Math.random()) / from.distance;
                    this.walker.shove((from.x - this.me.x) * tug, 0, (from.z - this.me.z) * tug);
                }
            }
        }
        this.hobble = Math.max(0, this.hobble - dt / OnFootConfig.bitten.seconds);
        // Your heart: faster and louder the less is left.
        this.heartTimer -= dt;
        const fear = Math.max(near.level * 0.8, 1 - health / OnFootConfig.heartbeatBelow);
        if (fear > 0 && health > 0 && this.heartTimer <= 0) {
            this.heartTimer = 1.05 - 0.45 * fear;
            this.audio?.heartbeat(0.35 + 0.65 * fear);
            this.hud.beat(0.25 + 0.6 * fear);
        }
    }

    /** You've been hurt (`amount` 0…1): the head knocked aside, the sound of it; and perhaps the moment time slows down. */
    private feelWound(amount: number, crash = false): void {
        if (!this.net && this.nearDeath.hurt(this.footHealth)) {
            this.stamina.secondWind(OnFootConfig.nearDeath.wind);
            if (!crash) this.audio?.agony();
            this.audio?.ringing(OnFootConfig.nearDeath.seconds + 1);
        }
        if (crash) return; // thrown about with the car; nobody bit you
        // Several at once would be one long blur: a bite at a time.
        const now = this.time.elapsedReal;
        if (now - this.bittenAt < 0.32) return;
        this.bittenAt = now;
        const strength = Math.min(1, 0.4 + amount * 4);
        // Which side it came from: the nearest one after you.
        const from = this.zombies?.nearestThreat(this.me.x, this.me.z, 6);
        this.camera.getWorldDirection(this.bearingDir);
        const side = from ? Math.max(-1, Math.min(1, (this.bearingDir.x * (from.z - this.me.z) - this.bearingDir.z * (from.x - this.me.x)) / Math.max(0.3, from.distance))) : Math.random() * 2 - 1;
        this.followCam.jolt(side, strength);
        this.soldier.hurt(side, strength);
        this.followCam.shake(0.05 + 0.1 * strength);
        this.audio?.bitten(strength);
    }

    /** A new run: no slow motion, a steady view. */
    private calmDown(): void {
        this.lowerScope();
        this.nearDeath.reset();
        this.audio?.setNearDeath(0, 1);
        this.bite = this.clawing = this.attackers = this.tugTimer = this.heartTimer = this.hobble = this.slideAsked = 0;
        this.hud.setMauled(0);
        this.followCam.steady();
    }

    /** A dog's bite (`how` 1) or the Brute's blow: a grunt, and for a moment you limp (see OnFootConfig.bitten). */
    private bittenHard(how: number): void {
        if (this.down || this.shielded || this.cheats.invincible || this._state !== 'playing') return;
        this.hobble = Math.max(this.hobble, how);
        this.audio?.hurtGrunt();
    }

    /** On foot: the share of your speed you keep, with zombies hanging on to you and a bite in your leg. */
    private heldBack(): number {
        const h = OnFootConfig.held, holding = this.shielded || this.cheats.invincible ? 0 : this.attackers;
        return Math.max(h.least, 1 / (1 + h.perZombie * holding)) * (1 - OnFootConfig.bitten.slow * this.hobble);
    }

    /** Hurt the player on foot (0..1), flashing the screen in visible steps. `crash`: by what happened to the car. `survivable`: a crash the car came through, which can't kill you. */
    private hurtPlayer(amount: number, crash = false, survivable = false): void {
        if (amount <= 0 || this.down || this.shielded || this.cheats.invincible || this._state !== 'playing') return;
        this.emote = null; // no time for that
        if (!this.walker && this.net) this.cabinHarm += amount; // our passenger feels it too
        amount = crashInjury(amount * this.nearDeath.harm * OnFootConfig.damageTaken, this.footHealth, survivable, OnFootConfig.crashLeaves);
        if (amount <= 0) return;
        this.footHealth = Math.max(0, this.footHealth - amount);
        this.unhurtTime = 0;
        this.bite += amount;
        if (this.bite < 0.04 && this.footHealth > 0) return;
        this.events.emit('damage', { amount: this.bite, health: this.footHealth, player: true, crash });
        this.bite = 0;
    }

    /** Which of your guns a kind of ammo is for ("for M4, AK-47"), or that none is yet. */
    private ammoUsers(kind: AmmoType): string {
        const mine = FOOT_GUN_IDS.filter((id) => FootGuns[id].ammo === kind && this.firearms.has(id)).map((id) => FootGuns[id].name);
        if (kind === 'rifle') mine.unshift('car rifle');
        return mine.length ? `for ${mine.slice(0, 3).join(', ')}${mine.length > 3 ? '…' : ''}` : 'no gun for these yet';
    }

    /** Nothing to fire: say which ammo, and the colour of the glow to look for. */
    private outOf(kind: AmmoType | null, gun: string): void {
        if (!kind) { this.hud.toast(`No rounds left for the ${gun}`, 2, 'ammo'); return; }
        this.hud.toast(`Out of ${Ammo[kind].name.toLowerCase()} for the ${gun} — look for a ${Ammo[kind].colourName} glow`, 2.6, 'ammo', ammoCss(kind));
    }

    /** The HUD's gun panel on foot: rounds in the magazine and in reserve (the pistol never runs out). */
    private footGuns(guns: Firearms): Pick<HudState, 'ammo' | 'gun' | 'otherGun'> {
        const all = this.reserve, id = guns.gun.id;
        if (guns.holstered) return { ammo: 1, gun: null, otherGun: null };
        const loaded = guns.loaded(id, all), next = guns.next(all, this.bag.guns);
        return {
            ammo: 1, gun: { art: id, name: guns.gun.name, loaded, reserve: guns.gun.melee ? null : guns.shots(id, all) - loaded, ammo: guns.gun.ammo, ...(guns.gun.melee ? { condition: guns.condition(id) } : {}) },
            otherGun: next ? { name: FootGuns[next].name, rounds: guns.shots(next, all) } : null,
        };
    }

    /** The same at the wheel: the mounted gun or the rifle, whichever fires. They have no magazines. */
    private carGuns(): Pick<HudState, 'ammo' | 'gun' | 'otherGun'> {
        const w = this.weapons;
        if (!w.hasGun && !w.hasEquippedWeapon) return { ammo: null, gun: null, otherGun: null };
        const rifle = { art: 'rifle' as const, name: 'Rifle', loaded: w.rifleAmmoCount, reserve: null, ammo: 'rifle' as const };
        const mounted = w.hasEquippedWeapon ? { art: w.equippedWeapon.id, name: w.equippedWeapon.name, loaded: w.equippedAmmoCount, reserve: null } : null;
        const ammo = w.hasGun ? w.ammo : null;
        if (!mounted) return { ammo, gun: rifle, otherGun: null };
        const [gun, other] = w.activeWeaponId === w.weaponId ? [mounted, rifle] : [rifle, mounted];
        return { ammo, gun, otherGun: { name: other.name, rounds: other.loaded } };
    }

    /** On foot: shoot straight where you look, reload, switch guns, throw grenades. */
    private updateFootGuns(w: Walker, dt: number): void {
        this.weapons.idle(dt);
        if (this.down) { this.scoping = false; return; }
        const fire = this.input.consumePressed('fire');
        const guns = this.firearms;
        // Empty hands: reaching for the trigger (or the other gun) takes a gun out first.
        if (guns.holstered && (fire || this.input.consumePressed('switchWeapon'))) this.toggleHolster();
        const swap = () => { if (!guns.switchGun(this.reserve, this.bag.guns)) return false; this.hands.equip(guns.gun.id); return true; };
        if (this.input.consumePressed('switchWeapon') && !swap()) this.hud.toast('No rounds for your other guns', 1.4, 'ammo');
        // The scope: a tap raises it and the next one lowers it, so the hand is free to aim (most touchpads
        // don't move the pointer while a key or button is held). Held for longer, it comes down on letting go.
        const tapped = this.input.consumePressed('aim');
        if (tapped) { this.scoping = !this.scoping; this.scopeHeld = 0; }
        if (this.input.isDown('aim')) this.scopeHeld += this.time.realDt;
        else {
            if (this.scopeHeld > OnFootConfig.scope.hold) this.scoping = false;
            this.scopeHeld = 0;
        }
        // The wheel: closer or further through the scope; otherwise the next gun.
        if (guns.gun.id !== this.scopeGun) { this.scopeGun = guns.gun.id; this.scopeStep = this.scopeStepShown = 0; }
        if (this.scoping) {
            const max = OnFootConfig.wheel.steps;
            this.scopeStep = Math.max(-max, Math.min(max, this.scopeStep - this.input.consumeWheel())); // away from you = closer
        } else if (this.wheelSwitch()) {
            if (guns.holstered) this.toggleHolster();
            else if (!swap()) this.hud.toast('No rounds for your other guns', 1.4, 'ammo');
        }
        if (guns.holstered || guns.reloading || guns.gun.melee) this.scoping = false;
        // A swing lands a moment after it starts.
        if (this.swingLands > 0 && (this.swingLands -= dt) <= 0 && guns.gun.melee && !guns.holstered) this.bullet(w, guns.gun);
        const event = guns.update(dt, fire || this.input.isDown('fire'), this.reserve);
        if (event === 'reload') this.hands.reload();
        else if (event === 'empty') {
            const was = guns.gun;
            if (swap()) this.hud.toast(`Out of ${was.ammo ? Ammo[was.ammo].name.toLowerCase() : 'rounds'} — ${guns.gun.name} out`, 2, 'ammo', was.ammo ? ammoCss(was.ammo) : undefined);
        }
        else if (event === 'fire') {
            if (guns.gun.swing) this.audio?.swing(undefined, guns.gun.swing.left ? 0.65 : 1); else { this.audio?.footShot(guns.gun.sound); this.shotsFired++; }
            this.shootFrom(w);
        }

        if (this.input.consumePressed('bone')) this.throwBone(w);
        if (this.input.consumePressed('grenade')) {
            if (this.weapons.grenades <= 0) this.hud.toast('No grenades — look for a red glow', 2, 'grenade');
            else {
                // Where you look, as far as an arm can throw; never through a wall.
                const eye = new THREE.Vector3(), dir = new THREE.Vector3(), reach = GameplayConfig.weapons.throwRange;
                this.footAim(eye, dir);
                this.soldier.throw();
                this.footThrows = (this.footThrows + 1) % FOOT_COUNT;
                const hit = this.physics.castRay(eye, dir, reach, this.ownBody);
                const to = new THREE.Vector3().copy(eye).addScaledVector(dir, Math.max(1, (hit?.distance ?? reach) - 0.4));
                this.weapons.throw(to, _from.copy(eye).addScaledVector(dir, 0.4));
                this.shotsFired++;
            }
        }
        for (const p of this.weapons.updateGrenades(dt, (x, z) => this.groundNearCar(x, z))) this.detonate(p.x, p.y, p.z, p.kind, p.radius);
    }

    /** Bait for the dogs: a bone thrown where you look (everyone sees it; the host's dogs go for it). */
    private throwBone(w: Walker): void {
        if (this.weapons.bones <= 0) { this.hud.toast('No bones — zombies killed with a blade leave them', 2, 'bone'); return; }
        const eye = new THREE.Vector3(), dir = new THREE.Vector3(), reach = GameplayConfig.bones.throwRange, o = this.world.origin;
        this.footAim(eye, dir);
        this.weapons.bones--;
        this.soldier.throw();
        this.footThrows = (this.footThrows + 1) % FOOT_COUNT;
        this.audio?.swing(undefined, 1);
        const hit = this.physics.castRay(eye, dir, reach, this.ownBody), far = Math.max(1, (hit?.distance ?? reach) - 0.4);
        const x = eye.x + dir.x * far, z = eye.z + dir.z * far, from = new THREE.Vector3(w.position.x, eye.y, w.position.z).addScaledVector(dir, 0.4);
        this.baits.throw(from, x, z);
        const r = (v: number) => Math.round(v * 10) / 10;
        this.net?.session.send({ k: 'bait', x: r(o.toWorldX(x)), z: r(o.toWorldZ(z)), fx: r(o.toWorldX(from.x)), fy: r(from.y), fz: r(o.toWorldZ(from.z)) });
    }

    /** Battle: the player out of their car that a ray hits first, if any. */
    private footFoe(from: THREE.Vector3, dir: THREE.Vector3, reach: number): { id: number; distance: number; head: boolean } | null {
        if (!this.net?.battle) return null;
        let best: { id: number; distance: number; head: boolean } | null = null;
        const flat = dir.x * dir.x + dir.z * dir.z, radius = OnFootConfig.radius;
        for (const r of this.net.targetable()) {
            if (!r.onFoot || flat < 1e-4) continue;
            const dx = r.place.x - from.x, dz = r.place.z - from.z, t = (dx * dir.x + dz * dir.z) / flat;
            const off = Math.abs(dx * dir.z - dz * dir.x) / Math.sqrt(flat), y = from.y + dir.y * t - (r.place.y - OnFootConfig.height / 2);
            const head = y > 1.52;
            if (t <= 0 || t > (best?.distance ?? reach) || y < 0 || y > 1.85 || off > (head ? 0.16 : radius)) continue;
            best = { id: r.id, distance: t, head };
        }
        return best;
    }

    /** A swing went into something (`hard`: a wall or a tree): it sticks for a moment, the view jolts, and you hear what it was. */
    private struck(w: MeleeWeapon, at: THREE.Vector3, hard = false): void {
        const { shake } = w;
        this.hands.hit();
        this.soldier.hit();
        if (!this.followCam.reducedMotion) this.followCam.shake(hard ? shake * 0.7 : shake);
        this.audio?.meleeHit(w.sound, at.x, at.y, at.z, hard);
    }

    /** Fire the gun in hand: one bullet, or the shotgun's pellets. */
    private shootFrom(w: Walker): void {
        const gun = this.firearms.gun;
        this.shotNo++;
        if (!this.testingWeapons && gun.ammo) this.weapons.spend(gun.ammo, gun.rounds);
        if (gun.swing) this.swingLands = swingSeconds(gun.swing, gun.fireRate) * gun.swing.lands;
        else for (let n = 0; n < (gun.pellets ?? 1); n++) this.bullet(w, gun);
        this.hands.fire();
        this.soldier.fire();
        this.footShots = (this.footShots + 1) % FOOT_COUNT;
        this.sinceFootShot = 0;
        w.kick(gun.recoil, Math.random(), Math.random(), 1 - (1 - OnFootConfig.scope.recoil) * this.scope);
    }

    /** One bullet from the eyes, along the crosshair: it stops at the first wall, car or zombie. */
    private bullet(w: Walker, gun: FootGun): void {
        const eye = new THREE.Vector3(), dir = new THREE.Vector3(), damage = gun.damage * this.firearms.power(gun.id);
        this.footAim(eye, dir);
        // Not every bullet goes dead centre: a cone that grows with a burst, walking, running or jumping.
        spreadDir(dir, this.firearms.spread(this.footMotion(w), this.scope));
        const wall = this.physics.castRay(eye, dir, gun.range, this.ownBody);
        let reach = wall?.distance ?? gun.range;
        let target = this.zombies?.rayTarget(eye, dir, reach) ?? null;
        const assist = gun.melee ? OnFootConfig.melee.reachAside : this.touch ? OnFootConfig.touchAimAssist : 0;
        if (!target && assist && this.zombies) {
            // Thumbs aim roughly, and a swing is wide: take the zombie nearest the crosshair, if nothing solid is in the way.
            const near = this.zombies.findTarget(eye.x, eye.z, dir.x, dir.z, assist, gun.range);
            const chest = near >= 0 ? this.zombies.targetPoint(near, _to) : null;
            if (chest) {
                // Its head, if that's the nearer to where you're aiming.
                const up = this.zombies.headPoint(near, new THREE.Vector3())!, off = (p: THREE.Vector3) => p.clone().sub(eye).angleTo(dir);
                const head = off(up) < off(chest), to = (head ? up : chest.clone()).sub(eye), distance = to.length();
                to.divideScalar(distance);
                if (distance < gun.range && to.angleTo(dir) < assist * 2 && !this.physics.castRay(eye, to, distance, this.ownBody)) {
                    target = { handle: near, distance, head, part: 0 };
                    dir.copy(to);
                }
            }
        }
        // A blade's stroke is wide: as often as not it catches an arm or a leg on its way through.
        if (target && this.zombies && gun.swing && gun.hit?.sever && !target.part && !target.head && Math.random() < 0.55) target.part = this.zombies.limbNear(target.handle, eye, dir, 0.32);
        const foe = this.footFoe(eye, dir, target?.distance ?? reach);
        if (foe) {
            reach = foe.distance;
            this.hitPlayer(foe.id, PvpConfig.bulletDamage * damage * (foe.head ? PvpConfig.footHead : 1) * ((gun.pellets ?? 1) > 1 ? PvpConfig.pelletShare : 1), gun.name);
            const at = new THREE.Vector3().copy(eye).addScaledVector(dir, reach);
            this.blood.wound(at.x, at.y, at.z, dir.x, dir.z);
            this.audio?.hitZombie(at.x, at.y, at.z, 0.5);
            if (gun.swing) { this.struck(gun.swing, at); this.wearWeapon(gun.id); }
        } else if (target && this.zombies && (this.mirrorsHorde || this.zctx)) {
            // Strong rounds go on through into the ones behind (see ZombieHit.pierce).
            const hits = [target], zs = this.zombies, from = new THREE.Vector3();
            for (let more = gun.hit?.pierce ?? 0; more > 0; more--) {
                // From just past the last one (still inside it: on until the ray comes out of its body).
                let gone = hits[hits.length - 1].distance + 0.3, next = null;
                for (let tries = 0; tries < 6 && gone < reach; tries++, gone += 0.35) {
                    next = zs.rayTarget(from.copy(eye).addScaledVector(dir, gone), dir, reach - gone);
                    if (!next || !hits.some((h) => h.handle === next!.handle)) break;
                    next = null;
                }
                if (!next) break;
                hits.push({ ...next, distance: next.distance + gone });
            }
            reach = this.mirrorsHorde || hits.length < 2 ? target.distance : Math.min(reach, hits[hits.length - 1].distance + 1);
            if (gun.swing) {
                const at = new THREE.Vector3().copy(eye).addScaledVector(dir, target.distance);
                this.audio?.hitZombie(at.x, at.y, at.z, 1);
                this.struck(gun.swing, at);
                if (this.settings.gore !== 'low') this.hands.stain(gun.hit?.blunt ? 0.12 : 0.3);
                this.wearWeapon(gun.id);
            }
            if (this.mirrorsHorde) {
                // Guest: the horde is the host's; tell it which ones were hit, and with what.
                const o = this.world.origin, at = target.head && !gun.melee ? zs.headPoint(target.handle, new THREE.Vector3()) : null;
                for (const h of hits) {
                    this.net!.session.send({ k: 'zshoot', ids: [h.handle, zs.genOf(h.handle)], n: damage, x: Math.round(o.toWorldX(eye.x) * 10) / 10, z: Math.round(o.toWorldZ(eye.z) * 10) / 10, head: h.head, ...(h.part ? { p: h.part } : {}), g: FOOT_GUN_IDS.indexOf(gun.id) + 1, s: this.shotNo }, this.net!.session.room?.hostId);
                }
                // Sure kills fall now, here (a headshot shows its own blood then).
                const dead = this.predictShots(hits.map((h) => h.handle), eye.x, eye.z, damage, (handle) => hits.some((h) => h.handle === handle && h.head), gun.hit, target.part);
                if (at && dead.has(target.handle)) this.hud.headshot();
                else if (at) {
                    this.blood.head(at.x, at.y, at.z, dir.x, dir.z);
                    this.audio?.hitZombie(at.x, at.y, at.z, 1);
                    this.hud.headshot();
                }
            } else {
                const r = emptyReport();
                for (const h of hits) zs.shoot(h.handle, eye.x, eye.z, this.zctx!, r, h.head, gun.hit, eye.clone().addScaledVector(dir, h.distance), damage, h.part);
                this.handleZombieReport(r, undefined, this.shotNo, !!gun.melee);
            }
        } else if (wall) {
            if (gun.swing) this.struck(gun.swing, new THREE.Vector3(wall.point.x, wall.point.y, wall.point.z), true); else this.bulletImpact(wall);
            const hit = wall.collider.parent()?.handle;
            const rival = this.rivals.rivals.find((o) => o.state !== 'wreck' && o.car.body.handle === hit);
            if (rival) this.rivals.hurt(rival, damage, true);
            const car = this.net?.battle ? this.net.targetable().find((r) => !r.onFoot && r.car!.body.handle === hit) : null;
            if (car) this.hitPlayer(car.id, PvpConfig.bulletDamage * damage, gun.name);
        }
        if (gun.melee) return;
        this.weapons.addTracer((this.soldier.root.visible && this.soldier.muzzle(_to, w.yaw)) || this.hands.muzzle(_to), eye.addScaledVector(dir, reach));
    }

    /** A spread angle as pixels from the screen's centre. */
    private spreadPixels(angle: number): number {
        return Math.tan(angle) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * (this.renderer.domElement.clientHeight / 2);
    }

    /** For the guns' spread: 0 standing, 1 walking, more running; in the air counts as 2. */
    private footMotion(w: Walker): number {
        if (this.riding !== null) return Math.min(2, Math.abs(this.ridden?.ride?.speed ?? 0) / 10); // a moving car shakes
        return w.grounded ? w.speed / OnFootConfig.walkSpeed : 2;
    }

    /** Upright the car above the ground, keeping its heading (and position unless given). */
    private resetVehicle(x = this.vehicle.position.x, z = this.vehicle.position.z, yaw = this.vehicle.yaw): void {
        this.world.prepare(x, z); // make sure there's ground (and a collider) right here
        // In a tunnel, stay on its floor rather than popping out on top of the mountain.
        const y = this.world.groundAt(x, this.vehicle.position.y + 1, z) + 1.2;
        this.vehicle.resetAt(x, y, z, yaw);
        this.followCam.snap();
        this.markPosition();
        this.crashes.reset();
    }

    /** Ground under a render-space point, seen from the car's height (tunnel floor while the car is in one). */
    private groundNearCar(x: number, z: number): number {
        return this.world.groundAt(x, this.me.y + 3, z);
    }

    /** Teleports don't count as distance driven. */
    private markPosition(): void {
        this.lastWX = this.world.origin.toWorldX(this.vehicle.position.x);
        this.lastWZ = this.world.origin.toWorldZ(this.vehicle.position.z);
    }
}

/** Turn a unit direction by a random angle within `cone` radians (evenly over the disc). */
function spreadDir(dir: THREE.Vector3, cone: number): void {
    if (cone <= 0) return;
    const side = _spreadA.set(dir.z, 0, -dir.x);
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    side.normalize();
    const up = _spreadB.crossVectors(side, dir).normalize();
    const r = Math.tan(cone) * Math.sqrt(Math.random()), a = Math.random() * Math.PI * 2;
    dir.addScaledVector(side, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
}
const _spreadA = new THREE.Vector3(), _spreadB = new THREE.Vector3();

/** Compass bearing of a direction in degrees: 0 = north (−Z), 90 = east (+X, where the sun rises). */
function compassBearing(dx: number, dz: number): number {
    return THREE.MathUtils.radToDeg(Math.atan2(dx, -dz));
}

/** Free the geometry and materials under an object that is no longer used. */
function disposeObject(root: THREE.Object3D): void {
    root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry?.dispose();
        for (const m of [mesh.material].flat()) m?.dispose();
    });
}


/** The way someone on foot faces, up and down too. */
function facing(w: Walker, out: THREE.Vector3): THREE.Vector3 {
    const c = Math.cos(w.pitch);
    return out.set(Math.sin(w.yaw) * c, Math.sin(w.pitch), Math.cos(w.yaw) * c);
}

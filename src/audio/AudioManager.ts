/**
 * Engine + road sound with the Web Audio API.
 *
 * engine.mp3: 0–2.2 s is a starter crank (played when the engine comes on), 2.5–10 s is a steady engine note
 * that we loop and pitch-shift with RPM. road.mp3 is a cabin rumble that fades in with speed.
 *
 * Skids, wind and landing thuds are made from filtered noise, so they need no extra files.
 *
 * Mixing: engine + road → engineBus, skid + wind + thuds → fxBus, both → gameGate → master;
 * night music (and the menu theme) → musicGain → master; days have no music, only the wind and surroundings. Pausing closes the gate (engine and effects go quiet) but the
 * music keeps playing, so menus aren't silent.
 * Browsers only allow audio after a user gesture; the menu's Play click unlocks it,
 * then `begin()` starts the loops, silent; the engine is cranked once somebody's at the wheel.
 */
import type { MeleeSound } from '@/config/MeleeConfig';
import type { GunSound, ShotCut } from '@/config/OnFootConfig';

export interface AudioState {
    rpm: number;
    idleRpm: number;
    redlineRpm: number;
    throttle: number;     // 0..1 pedal in the current direction
    speed: number;        // m/s, absolute
    grounded: boolean;
    /** 0..1 how hard the tires are sliding. */
    skid: number;
    /** False when out of fuel or out of the car: the engine note winds down to silence. */
    engineOn: boolean;
    /** We're the one starting it, so the starter is heard (not as a passenger: it's already running). */
    cranks: boolean;
    /** This vehicle's engine voice (VehicleConfig.sound). */
    engine: EngineSound;
}

/** How one vehicle's engine sounds: which recording, and how it's pitched and shaped. */
export interface EngineSound {
    url: string;
    loopStart: number;
    /** 0 = to the end of the file. */
    loopEnd: number;
    idlePitch: number;
    pitchRange: number;
    volume: number;
    tone: number;
}

const ENGINE_URL = 'audio/engine.mp3';
/** Background music: a thriller track by night (fading in with the dark); days are silent but for the wind. */
const MUSIC = { night: 'audio/music/night.mp3', night2: 'audio/music/night2.mp3', menu: 'audio/leberch-epic-war-248014.mp3' };
/** Plays once through the exhausted emote, from its start: fades away over its last `fade` s. */
const KNEEL_SONG = { url: encodeURI('audio/alone at the edge of the universe.mp3'), level: 2.4, fade: 6 };
/** The title theme's loudness in the menus (before the music volume setting). */
const MENU_MUSIC_LEVEL = 0.8;
/** It starts here (s): where it kicks in, past the long quiet part. Its deep end (most of it was that) is cut below `cut` (Hz), and what's left made up for. */
const THEME = { from: 19.5, cut: 160, makeUp: 2.6 };
/** The night tracks take turns: when one ends the other carries on, so a long night isn't one loop. */
type NightTrack = 'night' | 'night2';
/** Nature: wind always (stronger at night and in rain), water by lakes. Long loops, streamed. */
const AMBIENCE = { wind: 'audio/ambience/wind.mp3', water: 'audio/ambience/water.mp3' };
/** The truck hitting water. */
const SPLASH_URL = 'audio/fx/splash.mp3';
const ZOMBIE_URL = 'audio/zombie-death.mp3';
const GROAN_URL = 'audio/zombie-groan.mp3';
/** The groan recording holds three separate groans (seconds): one is picked at random each time. */
const GROAN_PARTS: [number, number][] = [[0.3, 2.65], [2.85, 5.3], [5.55, 7.8]];
/** Per kind of zombie: its voice recording and the separate vocalisations in it (seconds). */
type VoiceKind = 'woman' | 'man' | 'crawler' | 'dog' | 'boss';
type VoiceSound = 'groan' | 'snarl' | 'attack' | 'scream' | 'roar' | 'howl';
const CRAWLER_PARTS: [number, number][] = [[0.1, 1.05], [1.5, 2.7], [3.0, 3.9], [4.3, 6.3], [6.9, 7.95]];
const VOICES: Record<VoiceKind, { url: string; parts: [number, number][] | 'window'; pitch: [number, number] }> = {
    // Higher than recorded: her voice.
    woman: { url: GROAN_URL, parts: GROAN_PARTS, pitch: [1.12, 1.32] },
    // One long groan: each time play a random 1.8 s stretch of it.
    man: { url: 'audio/zombies/walker.mp3', parts: 'window', pitch: [0.85, 1.0] },
    // Five separate gurgles with silence between them.
    crawler: { url: 'audio/zombies/crawler.mp3', parts: CRAWLER_PARTS, pitch: [0.95, 1.1] },
    // The same gurgles, much higher and quicker: a snarling dog.
    dog: { url: 'audio/zombies/crawler.mp3', parts: CRAWLER_PARTS, pitch: [1.55, 1.85] },
    // The walker's groan an octave down: something big.
    boss: { url: 'audio/zombies/walker.mp3', parts: 'window', pitch: [0.5, 0.58] },
};
const WALKER_WINDOW = 1.8;
const WALKER_LENGTH = 3.4; // the audible part of walker.mp3
const FLESH_URL = 'audio/fx/flesh-impact.mp3';
const CRASH_URL = 'audio/fx/hit-tree.mp3';
/** Rain (a long recording, streamed like the music) and thunder claps. */
const RAIN_URL = 'audio/fx/rain.mp3';
const THUNDER_URL = 'audio/fx/thunder.mp3';
/** Menu button click. */
const CLICK_URL = 'audio/fx/click.mp3';
const GUNSHOT_URL = 'audio/fx/gunshot.mp3';
/**
 * Single sounds cut out of longer recordings: where they start (seconds), how long they last, and
 * the peak level they're brought to (some were recorded far quieter than others).
 */
interface Cut { url: string; at: number[]; length: number; level: number }
const CUTS = {
    pistol: { url: 'audio/mrfriends-pistol-shot-233473.mp3', at: [0.165], length: 1.2, level: 0.9 },
    /** The burst's last shot: the only one with nothing fired over its tail. One is played per bullet. */
    rifle: { url: 'audio/freesound_community-m4-assault-rifle-long-burst-102682.mp3', at: [2.205], length: 0.34, level: 0.75 },
    step: { url: 'audio/freesound_community-walking-96582.mp3', at: [0.29, 2.53, 3.4, 3.96, 4.68], length: 0.26, level: 0.32 },
    leaves: { url: 'audio/musicholder-walking-on-leaves-260279.mp3', at: [0.15, 7.12, 7.88, 14.59, 15.59, 21.37], length: 0.34, level: 0.28 },
    /** Your own voice: short grunts for a bite, long cries when it's nearly over. */
    pain: { url: 'audio/pain.mp3', at: [6.97, 8.38, 29.89, 40.43], length: 0.7, level: 0.8 },
    agony: { url: 'audio/pain.mp3', at: [35.97, 47.39, 3.97], length: 1.5, level: 0.95 },
    landing: { url: 'audio/u_qqkrn9bn55-jumplanding-398256.mp3', at: [0.33], length: 0.3, level: 0.5 },
    /** Your own voice again: a sharp grunt or a gasp when something big hits you (a dog's bite, the Brute). */
    grunt: { url: 'audio/zombies/freesound_community-male-hurt-sound-95206.mp3', at: [0.17], length: 0.45, level: 0.8 },
    gasp: { url: 'audio/zombies/freesound_community-young-man-being-hurt-95628.mp3', at: [0.37], length: 0.65, level: 0.8 },
    /** A dog dying: three separate yelps (with the whimper after) out of a long recording of crying. */
    dogYelp: { url: 'audio/zombies/freesound_community-dog-crying-for-a-hugwav-14912.mp3', at: [2.45, 3.25, 4.9], length: 1.25, level: 0.9 },
    dogHowl: { url: 'audio/zombies/universfield-wolf-howl-140235.mp3', at: [0], length: 5, level: 0.85 },
    /** The Brute: its roar (arriving, calling the horde) and a growl for everything else. */
    bruteRoar: { url: 'audio/zombies/dffdv-monster-warrior-roar-195877.mp3', at: [0], length: 4.9, level: 1 },
    bruteGrowl: { url: 'audio/zombies/dragon-studio-monster-growl-390285.mp3', at: [0.05], length: 1.45, level: 0.9 },
    // The found guns (public/audio/guns, seconds into each recording). From bursts, the last shot: nothing fired over its tail.
    ak47: { url: 'audio/guns/beetpro-machin-gun-ak47-sound-effect-6-11004.mp3', at: [0.78], length: 0.26, level: 0.8 },
    scar: { url: 'audio/guns/beetpro-machin-gun-mgs2-sound-effect-8-11006.mp3', at: [0.475], length: 0.32, level: 0.75 },
    g36: { url: 'audio/guns/foisal72-gun-fire-346766.mp3', at: [1.79], length: 0.19, level: 0.75 },
    semi: { url: 'audio/guns/dev_guy-semi-automatic-riflepistol-shot-389472.mp3', at: [0.072], length: 0.45, level: 0.85 },
    groza: { url: 'audio/guns/dennish18-machine-gun-129929.mp3', at: [0.36], length: 0.7, level: 0.8 },
    mg: { url: 'audio/guns/beetpro-machin-gun-mg34-double-sound-effect-7-11005.mp3', at: [0.628, 1.708], length: 0.3, level: 0.85 },
    uzi: { url: 'audio/guns/microsammy-uzi-gun-firing-8758.mp3', at: [1.2], length: 0.25, level: 0.7 },
    smg: { url: 'audio/guns/sovetsky_rastov72-fn-p90-sound-effect-2-351438.mp3', at: [0.248, 1.263, 2.223], length: 0.5, level: 0.7 },
    handgun: { url: 'audio/guns/u_b6hqzcpu1z-handgun-sound-effect-432110.mp3', at: [0.385], length: 0.7, level: 0.9 },
    shotgun: { url: 'audio/guns/kave_msri-sound-shotgun-sfx-318127.mp3', at: [3.59, 10.45], length: 1.6, level: 0.95 },
    /** The same recording: racking the pump. */
    pump: { url: 'audio/guns/kave_msri-sound-shotgun-sfx-318127.mp3', at: [1.835, 8.7], length: 0.5, level: 0.45 },
    kar98k: { url: 'audio/guns/sovetsky_rastov72-geweher-98-sound-effect-383799.mp3', at: [0.16], length: 0.6, level: 0.95 },
    kar98kBolt: { url: 'audio/guns/sovetsky_rastov72-geweher-98-sound-effect-383799.mp3', at: [0.76], length: 0.65, level: 0.45 },
    sniper: { url: 'audio/guns/dennish18-sniper-rifle-129927.mp3', at: [2.02], length: 1.5, level: 1 },
    /** The same recording: working the bolt, before the shot. */
    bolt: { url: 'audio/guns/dennish18-sniper-rifle-129927.mp3', at: [0.49], length: 0.85, level: 0.45 },
} satisfies Record<string, Cut>;
type CutName = keyof typeof CUTS;
// Every gun's sound is one of the cuts.
const _everyShot: Record<ShotCut, Cut> = CUTS;
void _everyShot;
const BREATH_URL = 'audio/hasin2004-breathing-fast-247449.mp3';
/** The breathing was recorded very quietly: this brings it up under the footsteps. */
const BREATH_GAIN = 4;
/** gunshot.mp3 holds four different shots (seconds, each with its echo): one is picked per round. */
const GUNSHOT_PARTS: [number, number][] = [[0.12, 0.86], [1.36, 1.88], [4.34, 5.1], [5.6, 6.1]];
const ROAD_URL = 'audio/road.mp3';
const STARTER = { start: 0, end: 2.4 };     // seconds in engine.mp3
const ENGINE_LOOP = { start: 3.0, end: 9.8 };
const CROSSFADE = 0.3;                      // seconds blended at the loop seam

interface MusicTrack {
    el: HTMLAudioElement;
    gain: GainNode;
    /** Target loudness 0..1 (before the music volume setting). */
    level: number;
    /** Audio-clock time it went silent (0 = audible), to pause it after a while. */
    silentSince: number;
}

function smoothstep(x: number, a: number, b: number): number {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
}

/** Loudest sample in a stretch of a recording (seconds). */
function peakOf(sample: AudioBuffer, from: number, length: number): number {
    const data = sample.getChannelData(0);
    const end = Math.min(data.length, Math.ceil((from + length) * sample.sampleRate));
    let peak = 0;
    for (let i = Math.floor(from * sample.sampleRate); i < end; i++) peak = Math.max(peak, Math.abs(data[i]));
    return peak;
}

/** A rival car's engine, for `rivalEngines`. */
export interface RivalEngine { id: number; x: number; y: number; z: number; revs: number; sound: EngineSound }

export class AudioManager {
    private ctx: AudioContext;
    private master: GainNode;
    private engineBus: GainNode;
    private fxBus: GainNode;
    private gameGate: GainNode;
    /** Dulls everything in the game while you're close to death. */
    private muffle: BiquadFilterNode;
    /** Slow motion: recordings play this much slower (1 = as recorded). */
    private slowed = 1;
    private lastPain = 0;
    private lastGrunt = 0;
    /** Music volume setting; both tracks go through it. */
    private musicGain: GainNode;
    private tracks: Record<'menu' | NightTrack, MusicTrack>;
    /** The night track playing now (or next, by day), and the current night music level. */
    private nightPick: NightTrack = Math.random() < 0.5 ? 'night' : 'night2';
    private nightLevel = 0;
    /** Nature sounds, at the Effects volume; they play behind the menus too (the world is visible there). */
    private ambienceGain: GainNode;
    private ambience: Record<'wind' | 'water', MusicTrack>;
    private splashSample?: AudioBuffer;
    private skidGain: GainNode;
    private skidFilter: BiquadFilterNode;
    private windGain: GainNode;
    private windFilter: BiquadFilterNode;
    private noise: AudioBuffer;
    /** The storm's wind, made the first time it blows (see setWind). */
    private gale?: { out: GainNode; muffle: BiquadFilterNode; pan: StereoPannerNode; rumble: GainNode; howl: [BiquadFilterNode, GainNode]; whistle: [BiquadFilterNode, GainNode]; hiss: GainNode };
    private engineGain: GainNode;
    private engineFilter: BiquadFilterNode;
    private roadGain: GainNode;
    private engineSource?: AudioBufferSourceNode;
    /** Per-source level, so a vehicle with its own recording can crossfade in. */
    private engineSourceGain?: GainNode;
    /** Decoded engine loops by engineKey(), and the one playing / being fetched. */
    private engineLoops = new Map<string, Promise<AudioBuffer | undefined>>();
    private engineKey = '';
    private pendingEngineKey = '';
    private roadSource?: AudioBufferSourceNode;
    private starter?: AudioBuffer;
    private engineLoop?: AudioBuffer;
    private roadLoop?: AudioBuffer;
    private started = false;
    private wantStart = false;
    /** The engine is on; it's heard from `engineFrom` (audio clock), once the starter has turned it over. */
    private running = false;
    private engineFrom = 0;
    private crank?: AudioBufferSourceNode;
    private noiseStarted = false;
    private rainFilter: BiquadFilterNode;
    private rainGain: GainNode;
    /** The rain recording: streamed and looped; while it can't play, the synthesised hiss stands in. */
    private rainTrack: MusicTrack;
    /** The kneeling song (made when it's first wanted), and whether it's on. */
    private song: { el: HTMLAudioElement; gain: GainNode } | null = null;
    private songOn = false;
    private rainRecorded = true;
    private thunderSample?: AudioBuffer;
    private clickSample?: AudioBuffer;
    /** Menu sounds: straight to the master (the game-sound gate is closed in menus), at the Effects volume. */
    private uiGain: GainNode;
    private lastCoin = 0;
    /** Zombie voices playing right now (capped, so a horde doesn't become a wall of noise). */
    private voicesPlaying = 0;
    /** Recorded zombie grunt: death sound as-is, groans/snarls pitched down/up. Synth fallback without it. */
    private zombieSample?: AudioBuffer;
    /** Recorded voices per kind of zombie. Without one, that kind's groans fall back to the death grunt / synthesis. */
    private voiceSamples: Partial<Record<VoiceKind, AudioBuffer>> = {};
    /** A zombie being hit (flesh impact) and the truck crashing into something solid. */
    private fleshSample?: AudioBuffer;
    private crashSample?: AudioBuffer;
    private gunSample?: AudioBuffer;
    private cuts: Partial<Record<CutName, { sample: AudioBuffer; gains: number[] }>> = {};
    private breathSample?: AudioBuffer;
    private breathSource?: AudioBufferSourceNode;
    private breathGain: GainNode;
    private lastFlesh = 0;
    private grit?: Float32Array<ArrayBuffer>;
    private muted = false;
    private volume = 0.8;

    /** Engines of nearby rivals, by rival id. */
    private rivalVoices = new Map<number, { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: PannerNode }>();

    constructor() {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
        this.gameGate = this.ctx.createGain();
        this.gameGate.gain.value = 0; // opened by setGameSounds(true) when driving starts
        this.muffle = this.ctx.createBiquadFilter();
        this.muffle.type = 'lowpass';
        this.muffle.frequency.value = 20000;
        this.gameGate.connect(this.muffle).connect(this.master);
        this.engineBus = this.ctx.createGain();
        this.engineBus.connect(this.gameGate);
        this.fxBus = this.ctx.createGain();
        this.fxBus.connect(this.gameGate);
        this.breathGain = this.ctx.createGain();
        this.breathGain.gain.value = 0;
        this.breathGain.connect(this.fxBus);
        this.uiGain = this.ctx.createGain();
        this.uiGain.connect(this.master);

        // Music streams from <audio> elements (a 4 MB track decoded up front would cost
        // ~100 MB of RAM and a long wait), routed through Web Audio for volume and crossfades.
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0.5;
        this.musicGain.connect(this.master);
        const track = (url: string, level: number, out: AudioNode, preload: 'auto' | 'metadata', randomStart = false): MusicTrack => {
            const el = new Audio(import.meta.env.BASE_URL + url);
            el.loop = true;
            el.preload = preload;
            el.crossOrigin = 'anonymous';
            // Nature loops start somewhere in the middle, so two sessions (or two loops) never line up.
            if (randomStart) el.addEventListener('loadedmetadata', () => { if (Number.isFinite(el.duration)) el.currentTime = Math.random() * el.duration; }, { once: true }); // (no length known yet: from the top)
            const gain = this.ctx.createGain();
            gain.gain.value = 0;
            this.ctx.createMediaElementSource(el).connect(gain).connect(out);
            return { el, gain, level, silentSince: 0 };
        };
        // Levels start unknown (-1) so the first setMusicDaylight() fades the right track in.
        this.tracks = {
            night: track(MUSIC.night, -1, this.musicGain, 'metadata'),
            night2: track(MUSIC.night2, -1, this.musicGain, 'metadata'),
            menu: track(MUSIC.menu, -1, this.withoutBass(this.musicGain), 'auto'),
        };
        this.tracks.menu.el.addEventListener('loadedmetadata', () => { this.tracks.menu.el.currentTime = THEME.from; }, { once: true });
        // The title theme plays from the first click until a run starts (the game calls setMusicDaylight then).
        this.setTrack(this.tracks.menu, MENU_MUSIC_LEVEL);
        // Night tracks play to the end and hand over to the other one (no looping).
        for (const k of ['night', 'night2'] as const) {
            this.tracks[k].el.loop = false;
            this.tracks[k].el.addEventListener('ended', () => this.nextNightTrack(k));
        }
        this.ambienceGain = this.ctx.createGain();
        this.ambienceGain.connect(this.master);
        this.ambience = {
            wind: track(AMBIENCE.wind, 0, this.ambienceGain, 'auto', true),
            water: track(AMBIENCE.water, 0, this.ambienceGain, 'metadata', true), // only fetched near a lake
        };

        // Engine: source → low-pass (opens with throttle) → gain → master.
        this.engineFilter = this.ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = 1200;
        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineFilter.connect(this.engineGain).connect(this.engineBus);

        this.roadGain = this.ctx.createGain();
        this.roadGain.gain.value = 0;
        this.roadGain.connect(this.engineBus);

        // Two seconds of white noise, looped, feeds the skid and wind sounds (and thuds).
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

        // Tire skid: noise through a narrow band-pass (a hiss with a bit of squeal).
        this.skidFilter = this.ctx.createBiquadFilter();
        this.skidFilter.type = 'bandpass';
        this.skidFilter.frequency.value = 1400;
        this.skidFilter.Q.value = 2.5;
        this.skidGain = this.ctx.createGain();
        this.skidGain.gain.value = 0;
        this.skidFilter.connect(this.skidGain).connect(this.fxBus);

        // Wind: low-passed noise that gets louder and brighter with speed.
        this.windFilter = this.ctx.createBiquadFilter();
        this.windFilter.type = 'lowpass';
        this.windFilter.frequency.value = 300;
        this.windGain = this.ctx.createGain();
        this.windGain.gain.value = 0;
        this.windFilter.connect(this.windGain).connect(this.fxBus);

        // Rain: bright hiss (drops) plus a soft low rumble, both from the same noise.
        this.rainFilter = this.ctx.createBiquadFilter();
        this.rainFilter.type = 'bandpass';
        this.rainFilter.frequency.value = 2600;
        this.rainFilter.Q.value = 0.6;
        this.rainGain = this.ctx.createGain();
        this.rainGain.gain.value = 0;
        this.rainFilter.connect(this.rainGain).connect(this.fxBus);
        {
            const el = new Audio(import.meta.env.BASE_URL + RAIN_URL);
            el.loop = true;
            el.preload = 'none'; // 3.5 MB: only fetched when the first shower starts
            el.crossOrigin = 'anonymous';
            el.addEventListener('error', () => { this.rainRecorded = false; });
            const gain = this.ctx.createGain();
            gain.gain.value = 0;
            this.ctx.createMediaElementSource(el).connect(gain).connect(this.fxBus); // fxBus: silent in menus and pause
            this.rainTrack = { el, gain, level: 0, silentSince: 0 };
        }

        // Only resume the context (and the music) here; the engine starts when the game calls begin().
        const unlock = () => {
            void this.ctx.resume();
            this.startMusic();
            // Keep listening until both the context and the music are really running.
            if (this.ctx.state === 'running' && Object.values(this.tracks).some((tr) => !tr.el.paused)) {
                removeEventListener('keydown', unlock, true);
                removeEventListener('pointerdown', unlock, true);
            }
        };
        // Capture phase: menus stop pointerdown from bubbling (so clicks don't drag the camera),
        // but a click on a menu button is exactly the gesture that may start sound.
        addEventListener('keydown', unlock, true);
        addEventListener('pointerdown', unlock, true);
    }

    /** Rain, 0..1 (0 = silent): the recording, or a synthesised hiss if it can't play. */
    setRain(intensity: number): void {
        const t = this.ctx.currentTime;
        const recorded = this.rainRecorded;
        this.rainGain.gain.setTargetAtTime(recorded ? 0 : 0.22 * intensity, t, 0.5);
        if (recorded) this.setTrack(this.rainTrack, 0.9 * intensity);
    }

    /**
     * Per frame: a storm's wind on top of the recorded one, following the gusts: a deep buffeting in the
     * ears, a howl and a thin whistle that rise and fall with the wind, and the trees roaring.
     * `power` 0…1 (gusts and all; 0 = off), `inside` 0…1: muffled (in the car, in a tunnel).
     */
    setWind(power: number, inside: number): void {
        if (this.ctx.state !== 'running') return;
        if (!this.gale) {
            if (power < 0.02) return;
            this.gale = this.makeGale();
        }
        const g = this.gale, t = this.ctx.currentTime, p = power, s = t * 0.9;
        const wander = Math.sin(s * 0.71) + 0.6 * Math.sin(s * 1.63 + 1), high = Math.sin(s * 1.13 + 2) + 0.6 * Math.sin(s * 2.3);
        g.out.gain.setTargetAtTime(1.5 * Math.min(1, p * 12) * (1 - 0.45 * inside), t, 0.3);
        g.muffle.frequency.setTargetAtTime(9000 * (1 - inside) ** 2 + 500, t, 0.3);
        g.pan.pan.setTargetAtTime(0.35 * Math.sin(s * 0.31), t, 0.5);
        g.rumble.gain.setTargetAtTime(2.6 * p * p * (0.8 + 0.3 * Math.sin(t * 7.1) * Math.sin(t * 2.7)), t, 0.08);
        g.howl[0].frequency.setTargetAtTime(230 + 330 * p + 40 * wander, t, 0.25);
        g.howl[1].gain.setTargetAtTime(3 * p ** 1.6, t, 0.2);
        g.whistle[0].frequency.setTargetAtTime(620 + 620 * p + 90 * high, t, 0.2);
        g.whistle[1].gain.setTargetAtTime(2.2 * p ** 3 * Math.max(0, 0.6 + 0.4 * high), t, 0.25);
        g.hiss.gain.setTargetAtTime(0.13 * p ** 1.4, t, 0.25);
    }

    private makeGale(): NonNullable<AudioManager['gale']> {
        const ctx = this.ctx, n = ctx.sampleRate * 7; // long enough that the ear doesn't catch it repeating
        const buffer = ctx.createBuffer(1, n, ctx.sampleRate), d = buffer.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const out = ctx.createGain(), pan = ctx.createStereoPanner(), muffle = ctx.createBiquadFilter();
        out.gain.value = 0;
        muffle.type = 'lowpass';
        muffle.Q.value = 0.3;
        out.connect(muffle).connect(pan).connect(this.ambienceGain);
        const layer = (type: BiquadFilterType, frequency: number, q: number, rate: number): [BiquadFilterNode, GainNode] => {
            const src = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
            src.buffer = buffer;
            src.loop = true;
            src.playbackRate.value = rate; // each layer its own length, so they never line up again
            filter.type = type;
            filter.frequency.value = frequency;
            filter.Q.value = q;
            gain.gain.value = 0;
            src.connect(filter).connect(gain).connect(out);
            src.start(ctx.currentTime, Math.random() * 7);
            return [filter, gain];
        };
        return { out, muffle, pan, rumble: layer('lowpass', 150, 0.7, 0.83)[1], howl: layer('bandpass', 300, 7, 1), whistle: layer('bandpass', 800, 16, 0.91), hiss: layer('bandpass', 2600, 0.5, 1.07)[1] };
    }

    /**
     * A thunder clap `delay` seconds from now (lightning far away = a longer wait and a
     * quieter, deeper rumble). Each clap is pitched a little differently.
     */
    thunder(delay: number): void {
        if (this.ctx.state !== 'running' || !this.thunderSample) return;
        const t = this.ctx.currentTime + delay;
        const near = Math.max(0, 1 - delay / 3);
        const src = this.ctx.createBufferSource();
        src.buffer = this.thunderSample;
        src.playbackRate.value = 0.8 + 0.2 * near + Math.random() * 0.1;
        const g = this.ctx.createGain();
        g.gain.value = 0.35 + 0.6 * near;
        const lp = this.ctx.createBiquadFilter(); // far thunder loses its crack
        lp.type = 'lowpass';
        lp.frequency.value = 600 + 5000 * near;
        src.connect(lp).connect(g).connect(this.fxBus);
        src.start(t);
    }

    /** Fetch and decode the sounds. Safe to call before the user has interacted. */
    async load(): Promise<void> {
        const base = import.meta.env.BASE_URL;
        const [engine, road] = await Promise.all([
            this.decode(base + ENGINE_URL),
            this.decode(base + ROAD_URL),
        ]);
        this.starter = this.slice(engine, STARTER.start, STARTER.end);
        this.engineLoop = this.makeLoop(engine, ENGINE_LOOP.start, ENGINE_LOOP.end);
        this.engineKey = engineKey({ url: ENGINE_URL, loopStart: ENGINE_LOOP.start, loopEnd: ENGINE_LOOP.end });
        this.engineLoops.set(this.engineKey, Promise.resolve(this.engineLoop));
        this.roadLoop = this.makeLoop(road, 1, road.duration - 1);
        // Optional: the game works (with synthesised voices) if this one is missing.
        // (Some recordings hold more than one cut: each is fetched once.)
        const loading = new Map<string, Promise<AudioBuffer | undefined>>();
        const optional = (url: string) => loading.get(url) ?? loading.set(url, this.decode(base + url).catch((err) => {
            console.warn(`${url} failed to load, carrying on without it:`, err);
            return undefined;
        })).get(url)!;
        const kinds = Object.keys(VOICES) as VoiceKind[];
        const cutNames = Object.keys(CUTS) as CutName[];
        const [death, flesh, crash, gun, thunder, click, splash, ...optionalSamples] = await Promise.all([ZOMBIE_URL, FLESH_URL, CRASH_URL, GUNSHOT_URL, THUNDER_URL, CLICK_URL, SPLASH_URL, ...kinds.map((k) => VOICES[k].url), BREATH_URL, ...cutNames.map((k) => CUTS[k].url)].map(optional));
        const voices = optionalSamples.slice(0, kinds.length);
        const [breath, ...cuts] = optionalSamples.slice(kinds.length);
        this.breathSample = breath;
        cutNames.forEach((k, i) => {
            const sample = cuts[i], c = CUTS[k];
            if (sample) this.cuts[k] = { sample, gains: c.at.map((t) => c.level / Math.max(0.01, peakOf(sample, t, c.length))) };
        });
        this.splashSample = splash;
        this.clickSample = click;
        this.thunderSample = thunder;
        this.gunSample = gun;
        this.zombieSample = death;
        this.fleshSample = flesh;
        this.crashSample = crash;
        kinds.forEach((k, i) => { if (voices[i]) this.voiceSamples[k] = voices[i]; });
        if (this.wantStart) this.start();
    }

    /** Start the sound loops (silent until update() brings them in). Call from a user gesture or after one has happened. */
    begin(): void {
        this.wantStart = true;
        this.start();
    }

    /** Per frame: map vehicle state to pitch, volume and tone. */
    update(s: AudioState): void {
        const t = this.ctx.currentTime;
        // Effects don't need the engine samples.
        const skid = s.grounded ? Math.min(1, s.skid) : 0;
        this.skidGain.gain.setTargetAtTime(0.5 * skid * skid, t, 0.05);
        this.skidFilter.frequency.setTargetAtTime(1100 + 700 * skid, t, 0.1);
        const wind = Math.min(1, s.speed / 45);
        this.windGain.gain.setTargetAtTime(0.03 + 0.4 * wind * wind, t, 0.3);
        this.windFilter.frequency.setTargetAtTime(250 + 1400 * wind, t, 0.3);

        if (!this.engineSource) return;
        const e = s.engine;
        const key = engineKey(e);
        if (key !== this.engineKey && key !== this.pendingEngineKey) this.swapEngine(e, key);
        if (s.engineOn && !this.running) {
            this.running = true;
            this.engineFrom = s.cranks ? this.playStarter(t) : t;
        }
        if (!s.engineOn) {
            this.running = false;
            this.crank?.stop();
            this.crank = undefined;
            // Out of fuel, or nobody at the wheel: the note sags and fades over about a second.
            this.engineSource.playbackRate.setTargetAtTime(e.idlePitch * 0.6, t, 0.5);
            this.engineGain.gain.setTargetAtTime(0, t, 0.35);
            this.roadGain.gain.setTargetAtTime(Math.min(1, s.speed / 30) * 0.7 * (s.grounded ? 1 : 0.15), t, 0.15);
            return;
        }
        const rev = Math.min(1, Math.max(0, (s.rpm - s.idleRpm) / (s.redlineRpm - s.idleRpm)));

        // Pitch: idlePitch at idle up to idlePitch + pitchRange at redline (stock: 0.8× → 2.3×;
        // the stock loop was recorded near idle). Each vehicle shapes it (VehicleConfig.sound).
        this.engineSource.playbackRate.setTargetAtTime(e.idlePitch + rev * e.pitchRange, t, 0.04);
        // Louder and brighter under load.
        this.engineGain.gain.setTargetAtTime(t < this.engineFrom ? 0 : (0.35 + 0.25 * rev + 0.3 * s.throttle) * e.volume, t, 0.06);
        this.engineFilter.frequency.setTargetAtTime((900 + 2500 * s.throttle + 2500 * rev) * e.tone, t, 0.08);

        // Road rumble grows with speed; mostly gone when airborne.
        const speedFactor = Math.min(1, s.speed / 30);
        this.roadGain.gain.setTargetAtTime(speedFactor * 0.7 * (s.grounded ? 1 : 0.15), t, 0.15);
        this.roadSource?.playbackRate.setTargetAtTime(0.85 + speedFactor * 0.35, t, 0.2);
    }

    /** The starter motor turning the engine over. Returns when the engine catches (audio clock). */
    private playStarter(t: number): number {
        if (!this.starter) return t;
        const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
        src.buffer = this.starter;
        gain.gain.value = 0.9;
        src.connect(gain).connect(this.engineBus);
        src.start(t);
        this.crank = src;
        return t + this.starter.duration - 0.25;
    }

    /** A new run: nothing of the last one's driving is still heard as the sound comes back. */
    stopCar(): void {
        this.running = false;
        this.crank?.stop();
        this.crank = undefined;
        const t = this.ctx.currentTime;
        for (const g of [this.engineGain, this.roadGain, this.skidGain, this.windGain]) {
            g.gain.cancelScheduledValues(t);
            g.gain.setValueAtTime(0, t);
        }
    }

    /** A landing or crash: 0..1 strength. A low thump plus a short burst of filtered noise. */
    impact(strength: number): void {
        if (this.ctx.state !== 'running' || strength <= 0.02) return;
        const t = this.ctx.currentTime;
        const k = Math.min(1, strength);

        const thump = this.ctx.createOscillator();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(110, t);
        thump.frequency.exponentialRampToValueAtTime(38, t + 0.25);
        const tg = this.ctx.createGain();
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(0.9 * k, t + 0.01);
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        thump.connect(tg).connect(this.fxBus);
        thump.start(t);
        thump.stop(t + 0.4);

        const crunch = this.ctx.createBufferSource();
        crunch.buffer = this.noise;
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 400 + 900 * k;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.5 * k, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.18 + 0.12 * k);
        crunch.connect(f).connect(ng).connect(this.fxBus);
        crunch.start(t, Math.random());
        crunch.stop(t + 0.35);
    }

    /** Pickup jingle: a quick rising pair of notes (fuel) or a softer triad (repair). */
    pickup(kind: 'fuel' | 'repair'): void {
        if (this.ctx.state !== 'running') return;
        const notes = kind === 'fuel' ? [660, 990] : [523, 659, 784];
        notes.forEach((f, i) => this.blip(f, this.ctx.currentTime + i * 0.08, 0.18, 0.22, 'triangle'));
    }

    /**
     * A zombie going under the truck: a heavy body thump, a wet squelch that wobbles as it
     * squeezes, and a handful of sharp bone cracks scattered over the first ~150 ms.
     */
    squish(): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime, r = Math.random;
        this.impact(0.55);

        // Squelch: band-passed noise sweeping down, its pitch wobbling (the "squeeze").
        const wet = ctx.createBufferSource();
        wet.buffer = this.noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3;
        bp.frequency.setValueAtTime(1100 + r() * 300, t);
        bp.frequency.exponentialRampToValueAtTime(160, t + 0.45);
        const wobble = ctx.createOscillator();
        wobble.frequency.value = 14 + r() * 8;
        const wobbleAmt = ctx.createGain();
        wobbleAmt.gain.value = 250;
        wobble.connect(wobbleAmt).connect(bp.frequency);
        const wg = ctx.createGain();
        wg.gain.setValueAtTime(0.0001, t);
        wg.gain.exponentialRampToValueAtTime(1.1, t + 0.03);
        wg.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        wet.connect(bp).connect(wg).connect(this.fxBus);
        wet.start(t, r());
        wet.stop(t + 0.55);
        wobble.start(t);
        wobble.stop(t + 0.55);

        // Bone cracks: very short, bright clicks.
        const cracks = 3 + Math.floor(r() * 4);
        for (let i = 0; i < cracks; i++) {
            const at = t + 0.01 + r() * 0.15;
            const c = ctx.createBufferSource();
            c.buffer = this.noise;
            const hp = ctx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 1800 + r() * 2500;
            const cg = ctx.createGain();
            cg.gain.setValueAtTime(0.9 * (0.5 + r() * 0.5), at);
            cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.012 + r() * 0.02);
            c.connect(hp).connect(cg).connect(this.fxBus);
            c.start(at, r() * 1.5);
            c.stop(at + 0.04);
        }
    }

    /**
     * Your own gunshot, once per round: the pistol's, the M4's (also the car's automatic guns), or for
     * the single-shot heavy guns one of the four shots in gunshot.mp3. Slightly re-pitched each time, so
     * automatic fire doesn't sound like a loop. Falls back to a synthesised crack if nothing loaded.
     */
    gunshot(gun: 'pistol' | 'rifle' | 'heavy' = 'heavy'): void {
        if (this.ctx.state !== 'running') return;
        if (gun !== 'heavy' && this.playCut(gun, 0.95, 1.05)) return;
        if (this.gunSample) {
            const t = this.ctx.currentTime;
            const [from, to] = GUNSHOT_PARTS[Math.floor(Math.random() * GUNSHOT_PARTS.length)];
            const src = this.ctx.createBufferSource();
            src.buffer = this.gunSample;
            src.playbackRate.value = 0.94 + Math.random() * 0.12;
            const len = (to - from) / src.playbackRate.value;
            const g = this.ctx.createGain();
            g.gain.setValueAtTime(0.9, t);
            g.gain.setValueAtTime(0.9, t + len - 0.08);
            g.gain.linearRampToValueAtTime(0, t + len); // fade the echo out: no click at the cut
            src.connect(g).connect(this.fxBus);
            src.start(t, from, to - from);
            return;
        }
        const ctx = this.ctx, t = ctx.currentTime;
        const n = ctx.createBufferSource();
        n.buffer = this.noise;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 900;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.55, t);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
        n.connect(hp).connect(g).connect(this.fxBus);
        n.start(t, Math.random() * 1.5);
        n.stop(t + 0.12);
        this.blip(140, t, 0.08, 0.35, 'sine');
    }

    /** A friend's shot on foot, from where they are. */
    /** A blade or a bat through the air: ours, or a friend's at a place. */
    swing(at?: { x: number; y: number; z: number }, pitch = 1): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime, src = this.ctx.createBufferSource(), band = this.ctx.createBiquadFilter(), g = this.ctx.createGain();
        const out = at ? this.panner(at.x, at.y, at.z, 5) : this.fxBus;
        src.buffer = this.noise;
        band.type = 'bandpass';
        band.Q.value = 1.4;
        band.frequency.setValueAtTime(350 * pitch, t);
        band.frequency.exponentialRampToValueAtTime((1500 + Math.random() * 500) * pitch, t + 0.11);
        band.frequency.exponentialRampToValueAtTime(400 * pitch, t + 0.26);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.5, t + 0.1);
        g.gain.linearRampToValueAtTime(0, t + 0.26);
        src.connect(band).connect(g).connect(out);
        src.start(t, Math.random(), 0.3);
        if (at) src.onended = () => out.disconnect();
    }

    /**
     * What a melee weapon sounds like going in, on top of hitZombie: a blade slices, an axe thuds and
     * splits, a bat is a dull knock, a pan rings. `hard`: into a wall or a tree, a knock and no more.
     */
    meleeHit(kind: MeleeSound, x: number, y: number, z: number, hard = false): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime, out = this.panner(x, y, z, 6), vary = 0.92 + Math.random() * 0.16;
        const burst = (type: BiquadFilterType, from: number, to: number, length: number, volume: number, q = 0.8, after = 0) => {
            const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), at = t + after;
            n.buffer = this.noise;
            f.type = type;
            f.Q.value = q;
            f.frequency.setValueAtTime(from * vary, at);
            f.frequency.exponentialRampToValueAtTime(to * vary, at + length);
            g.gain.setValueAtTime(volume, at);
            g.gain.exponentialRampToValueAtTime(0.0001, at + length);
            n.connect(f).connect(g).connect(out);
            n.start(at, Math.random() * 1.5, length + 0.02);
        };
        const knock = (from: number, to: number, length: number, volume: number) => {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.setValueAtTime(from * vary, t);
            o.frequency.exponentialRampToValueAtTime(to * vary, t + length);
            g.gain.setValueAtTime(volume, t);
            g.gain.exponentialRampToValueAtTime(0.0001, t + length);
            o.connect(g).connect(out);
            o.start(t);
            o.stop(t + length + 0.02);
        };
        if (hard) { knock(260, 110, 0.09, 0.5); burst('bandpass', 1400, 700, 0.06, 0.5); }
        else if (kind === 'blade') { burst('bandpass', 5200, 1500, 0.16, 0.75, 1.6); burst('lowpass', 900, 250, 0.12, 0.5, 0.7, 0.03); }
        else if (kind === 'chop') { knock(130, 42, 0.2, 1.1); burst('lowpass', 2600, 300, 0.12, 0.9); burst('bandpass', 1900, 600, 0.16, 0.45, 2, 0.05); }
        else { knock(170, 55, 0.14, 1); burst('lowpass', 1200, 260, 0.08, 0.7); }
        // Steel rings on, at pitches that don't belong together.
        if (kind === 'pan') for (const [f, v] of [[610, 0.32], [1130, 0.2], [1790, 0.13], [2690, 0.08]] as const) this.blip(f * vary, t, hard ? 0.5 : 0.7, v, 'sine', out);
        setTimeout(() => out.disconnect(), 1200);
    }

    /** A melee weapon breaking in your hands: a crack, and the pieces. */
    weaponBreak(): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime;
        for (const [after, pitch, volume, length] of [[0, 2600, 0.9, 0.07], [0.05, 1500, 0.7, 0.12], [0.22, 3400, 0.25, 0.05], [0.31, 2900, 0.18, 0.05]] as const) {
            const n = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), at = t + after;
            n.buffer = this.noise;
            f.type = 'bandpass';
            f.frequency.value = pitch;
            g.gain.setValueAtTime(volume, at);
            g.gain.exponentialRampToValueAtTime(0.0001, at + length);
            n.connect(f).connect(g).connect(this.fxBus);
            n.start(at, Math.random() * 1.5, length + 0.02);
        }
    }

    /** A shot on foot: ours, or a friend's at `at` (RENDER space). */
    footShot(s: GunSound, at?: { x: number; y: number; z: number }): void {
        if (this.ctx.state !== 'running') return;
        const k = s.pitch ?? 1, out = () => (at ? this.panner(at.x, at.y, at.z, s.far ? 24 : 14) : this.fxBus);
        if (!this.playCut(s.cut, 0.96 * k, 1.04 * k, out())) { this.gunshot(s.far ? 'heavy' : 'rifle'); return; }
        if (s.then) this.playCut(s.then.cut, 0.97, 1.03, out(), s.then.after);
    }

    footShotAt(gun: 'pistol' | 'rifle' | 'heavy', x: number, y: number, z: number): void {
        const big = gun === 'heavy'; // the shotgun and the sniper: a deeper rifle shot, heard from further off
        if (this.ctx.state === 'running') this.playCut(big ? 'rifle' : gun, big ? 0.6 : 0.95, big ? 0.68 : 1.05, this.panner(x, y, z, big ? 24 : 14));
    }

    /** Play one of a recording's cuts at random, re-pitched within lo…hi. False if it didn't load. */
    private playCut(name: CutName, lo: number, hi: number, out: AudioNode = this.fxBus, delay = 0): boolean {
        const c = this.cuts[name], def = CUTS[name];
        if (!c) return false;
        const i = Math.floor(Math.random() * def.at.length), t = this.ctx.currentTime + delay;
        const src = this.ctx.createBufferSource();
        src.buffer = c.sample;
        src.playbackRate.value = (lo + Math.random() * (hi - lo)) * (out === this.fxBus ? this.slowed : 1);
        const len = def.length / src.playbackRate.value;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(c.gains[i], t);
        g.gain.setValueAtTime(c.gains[i], t + len * 0.6);
        g.gain.linearRampToValueAtTime(0, t + len); // no click at the cut
        src.connect(g).connect(out);
        src.start(t, def.at[i], def.length);
        return true;
    }

    /** One step, walking or running, on soft ground (grass and leaves) or hard. */
    footstep(soft: boolean): void {
        if (this.ctx.state === 'running') this.playCut(soft ? 'leaves' : 'step', 0.92, 1.08);
    }

    /** Bring fast breathing in as the player runs; fade it away when they slow down. */
    setBreathing(amount: number): void {
        const sample = this.breathSample;
        if (!sample || this.ctx.state !== 'running') return;
        const level = Math.max(0, Math.min(1, amount));
        const t = this.ctx.currentTime;
        if (level > 0.04 && !this.breathSource) {
            const src = this.ctx.createBufferSource();
            src.buffer = sample;
            src.loop = true;
            src.connect(this.breathGain);
            src.start(t);
            this.breathSource = src;
            src.onended = () => { if (this.breathSource === src) this.breathSource = undefined; };
        }
        this.breathGain.gain.setTargetAtTime(level * BREATH_GAIN, t, 0.22);
        if (level <= 0.04 && this.breathSource) {
            const src = this.breathSource;
            this.breathSource = undefined;
            src.stop(t + 0.8);
        }
    }

    /** Teeth or nails in you: a wet thud, flesh tearing and (not every time) a grunt. `strength` 0…1. */
    bitten(strength: number): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime;
        if (this.fleshSample) {
            const src = ctx.createBufferSource(), g = ctx.createGain();
            src.buffer = this.fleshSample;
            src.playbackRate.value = 0.7 + Math.random() * 0.2; // deeper than theirs: it's in your own head
            g.gain.value = 0.5 + 0.5 * strength;
            src.connect(g).connect(this.uiGain);
            src.start(t);
        }
        const tear = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), tg = ctx.createGain();
        tear.buffer = this.noise;
        bp.type = 'bandpass';
        bp.Q.value = 2.2;
        bp.frequency.setValueAtTime(2300 + Math.random() * 700, t);
        bp.frequency.exponentialRampToValueAtTime(420, t + 0.22);
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(0.35 + 0.3 * strength, t + 0.02);
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
        tear.connect(bp).connect(tg).connect(this.uiGain);
        tear.start(t, Math.random());
        tear.stop(t + 0.3);
        if (t - this.lastPain > 1 + Math.random() * 0.8) { this.lastPain = t; this.playCut('pain', 0.94, 1.06, this.uiGain); }
    }

    /** Something big got you (a dog's bite, the Brute): a sharp grunt or a gasp, in place of the usual cry. */
    hurtGrunt(): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime;
        if (t - this.lastGrunt < 0.5) return;
        this.lastGrunt = t;
        if (this.playCut(Math.random() < 0.5 ? 'grunt' : 'gasp', 0.93, 1.07, this.uiGain)) this.lastPain = t;
    }

    /** You're dying, or very nearly: a long cry. */
    agony(): void {
        if (this.ctx.state !== 'running') return;
        this.lastPain = this.ctx.currentTime + 1;
        this.playCut('agony', 0.94, 1.03, this.uiGain);
    }

    /** One heartbeat: two soft low thumps. `strength` 0…1. */
    heartbeat(strength: number): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx;
        for (const [after, level] of [[0, 1], [0.19, 0.7]]) {
            const t = ctx.currentTime + after, o = ctx.createOscillator(), g = ctx.createGain();
            o.frequency.setValueAtTime(78, t);
            o.frequency.exponentialRampToValueAtTime(38, t + 0.13);
            g.gain.setValueAtTime(0.0001, t);
            g.gain.exponentialRampToValueAtTime(0.9 * strength * level, t + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
            o.connect(g).connect(this.uiGain);
            o.start(t);
            o.stop(t + 0.22);
        }
    }

    /** Your ears ring: a thin high whistle that dies away over `seconds`. */
    ringing(seconds: number): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime, g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.05, t + 0.08);
        g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
        g.connect(this.uiGain);
        for (const f of [3900, 3917]) { // a hair apart, so it wavers
            const o = ctx.createOscillator();
            o.frequency.value = f;
            o.connect(g);
            o.start(t);
            o.stop(t + seconds);
        }
    }

    /** Close to death, 0…1: the world sounds far away, and (`scale` < 1: slow motion) slow and deep. */
    setNearDeath(level: number, scale: number): void {
        const slowed = 1 - (1 - scale) * 0.65;
        if (Math.abs(slowed - this.slowed) < 0.005 && !(level === 0 && this.slowed !== 1)) return;
        this.slowed = level === 0 ? 1 : slowed;
        this.muffle.frequency.setTargetAtTime(20000 * (650 / 20000) ** level, this.ctx.currentTime, 0.06);
    }

    /** Feet hitting the ground after a jump or a drop. */
    landing(): void {
        if (this.ctx.state === 'running') this.playCut('landing', 0.94, 1.06);
    }

    /** Sliding along the ground for `seconds`: a thump, then cloth and boots scraping (lower and softer over grass). */
    slide(soft: boolean, seconds: number): void {
        if (this.ctx.state !== 'running') return;
        this.playCut(soft ? 'leaves' : 'landing', 0.8, 0.9);
        const ctx = this.ctx, t = ctx.currentTime, src = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain();
        src.buffer = this.noise;
        src.loop = true;
        bp.type = 'bandpass';
        bp.Q.value = 0.8;
        bp.frequency.setValueAtTime(soft ? 900 : 1700, t);
        bp.frequency.exponentialRampToValueAtTime(soft ? 350 : 600, t + seconds);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(soft ? 0.16 : 0.22, t + 0.06);
        g.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
        src.connect(bp).connect(g).connect(this.fxBus);
        src.start(t);
        src.stop(t + seconds + 0.05);
    }

    /** Somebody else's gunshot, at a position (same coordinates as setListener). */
    gunshotAt(x: number, y: number, z: number): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime;
        const sample = this.gunSample;
        const [from, to] = sample ? GUNSHOT_PARTS[Math.floor(Math.random() * GUNSHOT_PARTS.length)] : [0, 0.12];
        const src = this.ctx.createBufferSource();
        src.buffer = sample ?? this.noise;
        src.playbackRate.value = 0.8 + Math.random() * 0.1; // a little deeper than yours
        const len = (to - from) / src.playbackRate.value;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(1.3, t);
        g.gain.setValueAtTime(1.3, t + len - 0.08);
        g.gain.linearRampToValueAtTime(0, t + len);
        const pan = this.panner(x, y, z, 22);
        src.connect(g).connect(pan);
        src.start(t, from, to - from);
        src.onended = () => pan.disconnect();
    }

    /**
     * Engines of the rival cars nearby, every frame (same coordinates as setListener): the recorded
     * engine, shaped by each vehicle's sound settings. `revs` 0..1. Cars left out of the list stop.
     */
    rivalEngines(list: RivalEngine[]): void {
        for (const [id, v] of this.rivalVoices) {
            if (list.some((e) => e.id === id)) continue;
            v.src.stop();
            v.pan.disconnect();
            this.rivalVoices.delete(id);
        }
        if (this.ctx.state !== 'running' || !this.engineLoop) return;
        const t = this.ctx.currentTime;
        for (const e of list) {
            let v = this.rivalVoices.get(e.id);
            if (!v) {
                const src = this.ctx.createBufferSource();
                src.buffer = this.engineLoop;
                src.loop = true;
                const filter = this.ctx.createBiquadFilter();
                filter.type = 'lowpass';
                const gain = this.ctx.createGain();
                gain.gain.value = 0;
                const pan = this.panner(e.x, e.y, e.z, 14);
                src.connect(filter).connect(gain).connect(pan);
                src.start(t, Math.random() * this.engineLoop.duration); // not in step with each other
                v = { src, filter, gain, pan };
                this.rivalVoices.set(e.id, v);
            }
            v.src.playbackRate.setTargetAtTime(e.sound.idlePitch + e.revs * e.sound.pitchRange, t, 0.08);
            v.filter.frequency.setTargetAtTime((1400 + 3000 * e.revs) * e.sound.tone, t, 0.08);
            v.gain.gain.setTargetAtTime((0.6 + 0.5 * e.revs) * e.sound.volume, t, 0.1);
            if (v.pan.positionX) { v.pan.positionX.value = e.x; v.pan.positionY.value = e.y; v.pan.positionZ.value = e.z; }
            else v.pan.setPosition(e.x, e.y, e.z);
        }
    }

    /**
     * Explosion at a position (same coordinates as setListener): a deep boom (falling sine),
     * a roar of low-passed noise sweeping down, and crackle on top. `size` ~1.
     */
    explosion(x: number, y: number, z: number, size = 1): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime;
        const pan = this.panner(x, y, z, 12);
        const boom = ctx.createOscillator();
        boom.type = 'sine';
        boom.frequency.setValueAtTime(90, t);
        boom.frequency.exponentialRampToValueAtTime(28, t + 0.8);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, t);
        bg.gain.exponentialRampToValueAtTime(1.6 * size, t + 0.015);
        bg.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
        boom.connect(bg).connect(pan);
        boom.start(t);
        boom.stop(t + 1.2);
        const roar = ctx.createBufferSource();
        roar.buffer = this.noise;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(3500, t);
        lp.frequency.exponentialRampToValueAtTime(180, t + 1.4);
        const rg = ctx.createGain();
        rg.gain.setValueAtTime(1.3 * size, t);
        rg.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
        roar.connect(lp).connect(rg).connect(pan);
        roar.start(t, Math.random());
        roar.stop(t + 1.7);
        // Crackle: a few bright pops in the first half second (debris).
        for (let i = 0; i < 6; i++) {
            const at = t + 0.05 + Math.random() * 0.5;
            const c = ctx.createBufferSource();
            c.buffer = this.noise;
            const hp = ctx.createBiquadFilter();
            hp.type = 'highpass';
            hp.frequency.value = 2500;
            const cg = ctx.createGain();
            cg.gain.setValueAtTime(0.4 * size, at);
            cg.gain.exponentialRampToValueAtTime(0.0001, at + 0.03);
            c.connect(hp).connect(cg).connect(pan);
            c.start(at, Math.random() * 1.5);
            c.stop(at + 0.05);
        }
        roar.onended = () => pan.disconnect();
    }

    /** A watchtower door: a wooden creak, and a thump as it shuts. */
    door(x: number, y: number, z: number, closing: boolean): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime;
        const pan = this.panner(x, y, z, 4);
        // The creak: noise through a narrow band sliding up (opening) or down (shutting).
        const creak = ctx.createBufferSource();
        creak.buffer = this.noise;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 18;
        bp.frequency.setValueAtTime(closing ? 1250 : 520, t);
        bp.frequency.exponentialRampToValueAtTime(closing ? 560 : 1150, t + 0.45);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.0001, t);
        cg.gain.exponentialRampToValueAtTime(0.9, t + 0.06);
        cg.gain.setValueAtTime(0.9, t + 0.3);
        cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
        creak.connect(bp).connect(cg).connect(pan);
        creak.start(t, Math.random() * 1.5);
        creak.stop(t + 0.52);
        let last: AudioScheduledSourceNode = creak;
        if (closing) {
            // And the thump of it meeting the frame.
            const thud = ctx.createOscillator();
            thud.type = 'sine';
            thud.frequency.setValueAtTime(130, t + 0.55);
            thud.frequency.exponentialRampToValueAtTime(55, t + 0.7);
            const tg = ctx.createGain();
            tg.gain.setValueAtTime(0.0001, t);
            tg.gain.setValueAtTime(0.0001, t + 0.55);
            tg.gain.exponentialRampToValueAtTime(1, t + 0.56);
            tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.8);
            thud.connect(tg).connect(pan);
            thud.start(t);
            thud.stop(t + 0.82);
            last = thud;
        }
        last.onended = () => pan.disconnect();
    }

    /**
     * The Brute's foot coming down (`power` 0…1, a plod … a charge): a deep thud you feel more than hear,
     * and the crunch of the ground under it. Heard a long way off.
     */
    stomp(x: number, y: number, z: number, power: number): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime, p = Math.min(1, Math.max(0.2, power));
        const pan = this.panner(x, y, z, 14);
        const thud = ctx.createOscillator();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(62 + 14 * p + Math.random() * 6, t);
        thud.frequency.exponentialRampToValueAtTime(30, t + 0.32);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(1.4 * p, t + 0.012);
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
        thud.connect(tg).connect(pan);
        thud.start(t);
        thud.stop(t + 0.5);
        const grit = ctx.createBufferSource();
        grit.buffer = this.noise;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(900 + 700 * p, t);
        lp.frequency.exponentialRampToValueAtTime(120, t + 0.25);
        const gg = ctx.createGain();
        gg.gain.setValueAtTime(0.55 * p, t);
        gg.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        grit.connect(lp).connect(gg).connect(pan);
        grit.start(t, Math.random() * 1.5);
        grit.stop(t + 0.32);
        thud.onended = () => pan.disconnect();
    }

    /**
     * A zombie being hit — run over, shot or caught in a blast — at a position (same
     * coordinates as setListener). `strength` 0..1 sets the volume. A few at once at most,
     * so a blast that kills ten doesn't stack ten copies.
     */
    hitZombie(x: number, y: number, z: number, strength = 1): void {
        if (this.ctx.state !== 'running' || !this.fleshSample) return;
        const t = this.ctx.currentTime;
        if (t - this.lastFlesh < 0.05) return;
        this.lastFlesh = t;
        const src = this.ctx.createBufferSource();
        src.buffer = this.fleshSample;
        src.playbackRate.value = 0.9 + Math.random() * 0.25;
        const g = this.ctx.createGain();
        g.gain.value = 0.5 + 0.7 * Math.min(1, strength);
        const pan = this.panner(x, y, z, 6);
        src.connect(g).connect(pan);
        src.start(t);
        src.onended = () => pan.disconnect();
    }

    /** The truck crashing into something solid (tree, rock, house). `strength` 0..1. */
    crash(strength: number): void {
        if (this.ctx.state !== 'running' || !this.crashSample || strength <= 0.05) return;
        const src = this.ctx.createBufferSource();
        src.buffer = this.crashSample;
        src.playbackRate.value = 1.05 - 0.2 * Math.min(1, strength) + Math.random() * 0.1; // harder hits sound deeper
        const g = this.ctx.createGain();
        g.gain.value = 0.35 + 0.9 * Math.min(1, strength);
        src.connect(g).connect(this.fxBus);
        src.start();
    }

    /** Coin collected: a short bright ding (rate-limited so a shower of coins doesn't clip). */
    coin(): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime;
        if (t - this.lastCoin < 0.06) return;
        this.lastCoin = t;
        this.blip(1320 + Math.random() * 200, t, 0.12, 0.12, 'sine');
        this.blip(1980, t + 0.05, 0.1, 0.08, 'sine');
    }

    /** A badge pinned on: a heavy stamp, ringing metal, the click of the clasp and a short rising chord (`big`: longer and fuller). Heard in the menus too. */
    badge(big = false): void {
        if (this.ctx.state !== 'running') return;
        const ctx = this.ctx, t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
        o.frequency.setValueAtTime(130, t);
        o.frequency.exponentialRampToValueAtTime(42, t + 0.16);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.6, t + 0.008);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
        o.connect(g).connect(this.uiGain);
        o.start(t);
        o.stop(t + 0.32);
        // Partials that don't line up sound like struck steel.
        [[740, 0.1], [1117, 0.08], [2043, 0.06], [2890, 0.04]].forEach(([f, v], i) => this.blip(f, t, 0.5 - i * 0.09, v, 'triangle', this.uiGain));
        this.blip(3100, t + 0.11, 0.03, 0.07, 'square', this.uiGain);
        this.blip(2300, t + 0.14, 0.04, 0.07, 'square', this.uiGain);
        const chord = big ? [392, 523, 659, 784, 1047] : [392, 523, 784];
        chord.forEach((f, i) => this.blip(f, t + 0.2 + i * 0.07, big ? 1.5 : 0.9, 0.13, 'triangle', this.uiGain));
    }

    /** The ears are at the camera: call each frame so zombie voices come from the right side. */
    setListener(x: number, y: number, z: number, fx: number, fy: number, fz: number): void {
        const l = this.ctx.listener;
        if (l.positionX) {
            const t = this.ctx.currentTime;
            l.positionX.setTargetAtTime(x, t, 0.02); l.positionY.setTargetAtTime(y, t, 0.02); l.positionZ.setTargetAtTime(z, t, 0.02);
            l.forwardX.setTargetAtTime(fx, t, 0.02); l.forwardY.setTargetAtTime(fy, t, 0.02); l.forwardZ.setTargetAtTime(fz, t, 0.02);
            l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
        } else {
            l.setPosition(x, y, z);
            l.setOrientation(fx, fy, fz, 0, 1, 0);
        }
    }

    /**
     * A zombie voice at a position (same coordinates as setListener), synthesised:
     * a buzzy throat tone (two detuned oscillators + breath noise) through two vowel
     * formants, a little distortion for grit, and a pitch/volume contour per kind.
     *   groan  — low, slow "uhhh" (wandering)
     *   snarl  — harsher, growling, shorter (chasing / clawing)
     *   scream — high, rising then choking off (run over)
     */
    zombieVoice(sound: VoiceSound, x: number, y: number, z: number, type: VoiceKind = 'woman'): void {
        if (this.ctx.state !== 'running') return;
        if (this.ownVoice(sound, x, y, z, type)) return;
        if (sound === 'howl') { this.howl(x, y, z); return; }
        const roar = sound === 'roar'; // the boss: always heard, louder and from further off
        const kind = sound === 'attack' || roar ? 'snarl' : sound;
        if (!roar && kind !== 'scream' && this.voicesPlaying >= 4) return; // groans are long: keep a horde audible, not a wall
        if (kind !== 'scream' && (this.voiceSamples[type] || this.voiceSamples.woman)) { this.recordedGroan(kind, x, y, z, type, roar); return; }
        if (this.zombieSample) { this.sampledVoice(kind, x, y, z); return; }
        const ctx = this.ctx, t = ctx.currentTime + 0.01, r = Math.random;
        const v = {
            groan:  { f0: 70 + r() * 25,   bend: 0.82, len: 1.2 + r() * 0.9, f1: 420, f2: 880,  noise: 0.25, vol: 0.55, growl: 0 },
            snarl:  { f0: 105 + r() * 40,  bend: 0.9,  len: 0.6 + r() * 0.4, f1: 650, f2: 1250, noise: 0.5,  vol: 0.7,  growl: 22 },
            scream: { f0: 230 + r() * 80,  bend: 0.6,  len: 0.55 + r() * 0.2, f1: 850, f2: 2100, noise: 0.35, vol: 0.9,  growl: 9 },
        }[kind];

        // Position in the world: louder close by, fades with distance, panned left/right.
        const pan = ctx.createPanner();
        pan.panningModel = 'equalpower';
        pan.distanceModel = 'inverse';
        pan.refDistance = 5;
        pan.rolloffFactor = 1.3;
        pan.maxDistance = 90;
        if (pan.positionX) { pan.positionX.value = x; pan.positionY.value = y; pan.positionZ.value = z; }
        else pan.setPosition(x, y, z);
        pan.connect(this.fxBus);

        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(v.vol, t + (kind === 'groan' ? 0.18 : 0.04));
        env.gain.setValueAtTime(v.vol, t + v.len * 0.55);
        env.gain.exponentialRampToValueAtTime(0.0001, t + v.len);
        env.connect(pan);

        // Grit, then two vowel formants in parallel.
        const shaper = ctx.createWaveShaper();
        shaper.curve = this.gritCurve();
        [v.f1, v.f2].forEach((f, i) => {
            const bp = ctx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(f, t);
            bp.frequency.linearRampToValueAtTime(f * (kind === 'scream' ? 0.7 : 0.85), t + v.len);
            bp.Q.value = i === 0 ? 4 : 6;
            const g = ctx.createGain();
            g.gain.value = i === 0 ? 1.4 : 0.8;
            shaper.connect(bp).connect(g).connect(env);
        });

        // Throat: two detuned sawtooths with a pitch contour and a slow wobble.
        const throat = ctx.createGain();
        throat.gain.value = 0.5;
        throat.connect(shaper);
        const stop = t + v.len + 0.05;
        for (const detune of [-8, 7]) {
            const o = ctx.createOscillator();
            o.type = 'sawtooth';
            o.detune.value = detune;
            o.frequency.setValueAtTime(v.f0, t);
            if (kind === 'scream') o.frequency.linearRampToValueAtTime(v.f0 * 1.25, t + v.len * 0.3);
            o.frequency.exponentialRampToValueAtTime(v.f0 * v.bend, t + v.len);
            const wob = ctx.createOscillator();
            wob.frequency.value = 4 + r() * 3;
            const wobAmt = ctx.createGain();
            wobAmt.gain.value = v.f0 * 0.04;
            wob.connect(wobAmt).connect(o.frequency);
            o.connect(throat);
            o.start(t); o.stop(stop);
            wob.start(t); wob.stop(stop);
        }
        // Growl: fast tremolo on the throat (the rattle in a snarl).
        if (v.growl) {
            const lfo = ctx.createOscillator();
            lfo.type = 'square';
            lfo.frequency.value = v.growl + r() * 6;
            const depth = ctx.createGain();
            depth.gain.value = 0.35;
            lfo.connect(depth).connect(throat.gain);
            lfo.start(t); lfo.stop(stop);
        }
        // Breath / rasp.
        const breath = ctx.createBufferSource();
        breath.buffer = this.noise;
        const bg = ctx.createGain();
        bg.gain.value = v.noise;
        breath.connect(bg).connect(shaper);
        breath.start(t, r() * 1.5);
        breath.stop(stop);

        this.voicesPlaying++;
        breath.onended = () => { this.voicesPlaying--; pan.disconnect(); };
    }

    /**
     * Voice from the recorded grunt. Slowing a recording down makes it deeper and longer, so
     * one clip gives three sounds: groan (half speed, dark), snarl (near normal, gritty) and the
     * death scream (as recorded, loud). Each gets a little random pitch so a horde isn't uniform.
     */
    private sampledVoice(kind: 'groan' | 'snarl' | 'scream', x: number, y: number, z: number): void {
        const ctx = this.ctx, t = ctx.currentTime + 0.01, r = Math.random;
        const v = {
            groan:  { rate: 0.48 + r() * 0.14, vol: 0.75, cutoff: 1400, ref: 5 },
            snarl:  { rate: 0.78 + r() * 0.18, vol: 0.9,  cutoff: 3500, ref: 6 },
            scream: { rate: 0.95 + r() * 0.15, vol: 1.4,  cutoff: 12000, ref: 9 },
        }[kind];
        const src = ctx.createBufferSource();
        src.buffer = this.zombieSample!;
        src.playbackRate.value = v.rate;
        // Groans sag in pitch as they trail off.
        if (kind === 'groan') src.playbackRate.linearRampToValueAtTime(v.rate * 0.85, t + this.zombieSample!.duration / v.rate);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = v.cutoff;
        const g = ctx.createGain();
        g.gain.value = v.vol;
        const pan = this.panner(x, y, z, v.ref);
        src.connect(lp).connect(g).connect(pan);
        if (kind === 'snarl') { // a little grit
            const sh = ctx.createWaveShaper();
            sh.curve = this.gritCurve();
            const sg = ctx.createGain();
            sg.gain.value = 0.25;
            lp.connect(sh).connect(sg).connect(pan);
        }
        src.start(t);
        this.voicesPlaying++;
        src.onended = () => { this.voicesPlaying--; pan.disconnect(); };
    }

    /**
     * Groan or snarl from the groan recording: one of its three groans at random, with a
     * little random pitch so a horde doesn't sound like copies. Snarls are played faster,
     * brighter and with some grit. Short fades at both ends avoid clicks at the cut points.
     */
    /** The dogs and the Brute have recordings of their own (without them they fall back on the others' voices). */
    private ownVoice(sound: VoiceSound, x: number, y: number, z: number, type: VoiceKind): boolean {
        if (sound === 'howl') return this.playCut('dogHowl', 0.9, 1.08, this.panner(x, y, z, 30)); // heard from far off
        if (type === 'dog' && sound === 'scream') return this.playCut('dogYelp', 0.95, 1.12, this.panner(x, y, z, 8));
        if (type !== 'boss') return false;
        if (sound === 'roar') return this.playCut('bruteRoar', 0.92, 1.02, this.panner(x, y, z, 22));
        if (sound === 'scream') return this.playCut('bruteRoar', 0.72, 0.8, this.panner(x, y, z, 18)); // its last, deep bellow
        if (this.voicesPlaying >= 4 && sound === 'groan') return true;
        return this.playCut('bruteGrowl', sound === 'groan' ? 0.78 : 0.95, sound === 'groan' ? 0.9 : 1.08, this.panner(x, y, z, sound === 'groan' ? 8 : 11));
    }

    /** A dog's howl, made up: only if the recording didn't load: a rising, wavering wail you hear from far off. */
    private howl(x: number, y: number, z: number): void {
        const ctx = this.ctx, t = ctx.currentTime + 0.02, len = 2.6 + Math.random() * 0.8, f = (330 + Math.random() * 60) * this.slowed;
        const pan = this.panner(x, y, z, 30);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(0.35, t + 0.35);
        env.gain.setValueAtTime(0.35, t + len * 0.7);
        env.gain.exponentialRampToValueAtTime(0.0001, t + len);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 900;
        bp.Q.value = 1.2;
        const vib = ctx.createOscillator(), depth = ctx.createGain();
        vib.frequency.value = 5.5;
        depth.gain.value = 9;
        vib.connect(depth);
        for (const detune of [0, 8]) {
            const o = ctx.createOscillator();
            o.type = 'sawtooth';
            o.frequency.setValueAtTime(f, t);
            o.frequency.exponentialRampToValueAtTime(f * 1.75, t + 0.5);
            o.frequency.setValueAtTime(f * 1.75, t + len * 0.55);
            o.frequency.exponentialRampToValueAtTime(f * 1.3, t + len);
            o.detune.value = detune;
            depth.connect(o.frequency);
            o.connect(bp);
            o.start(t);
            o.stop(t + len + 0.05);
        }
        bp.connect(env).connect(pan);
        vib.start(t);
        vib.stop(t + len + 0.05);
        setTimeout(() => pan.disconnect(), (len + 0.5) * 1000);
    }

    private recordedGroan(kind: 'groan' | 'snarl', x: number, y: number, z: number, type: VoiceKind, roar = false): void {
        const ctx = this.ctx, t = ctx.currentTime + 0.01, r = Math.random;
        // This kind's own recording (or the runner's if it failed to load), and which bit of it.
        const own = this.voiceSamples[type] ? type : 'woman';
        const voice = VOICES[own];
        let from: number, to: number;
        if (voice.parts === 'window') { from = r() * (WALKER_LENGTH - WALKER_WINDOW); to = from + WALKER_WINDOW; }
        else [from, to] = voice.parts[Math.floor(r() * voice.parts.length)];
        const [lo, hi] = voice.pitch;
        const rate = (lo + r() * (hi - lo)) * (roar ? 0.9 : kind === 'snarl' ? 1.2 : 1) * this.slowed; // snarls: faster, higher
        const length = (to - from) / rate;
        const src = ctx.createBufferSource();
        src.buffer = this.voiceSamples[own]!;
        src.playbackRate.value = rate;
        const vol = roar ? 1.8 : kind === 'groan' ? 0.8 : 1;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, t);
        env.gain.exponentialRampToValueAtTime(vol, t + 0.05);
        env.gain.setValueAtTime(vol, t + length - 0.12);
        env.gain.exponentialRampToValueAtTime(0.0001, t + length);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = roar ? 2200 : kind === 'groan' ? 2500 : 6000;
        const pan = this.panner(x, y, z, roar ? 16 : kind === 'groan' ? 5 : 6);
        src.connect(lp).connect(env).connect(pan);
        if (kind === 'snarl') {
            const sh = ctx.createWaveShaper();
            sh.curve = this.gritCurve();
            const sg = ctx.createGain();
            sg.gain.value = roar ? 0.45 : 0.2;
            lp.connect(sh).connect(sg).connect(env);
        }
        src.start(t, from, to - from);
        this.voicesPlaying++;
        src.onended = () => { this.voicesPlaying--; pan.disconnect(); };
    }

    /** A positioned sound source (same coordinates as setListener), into the effects bus. */
    private panner(x: number, y: number, z: number, refDistance: number): PannerNode {
        const pan = this.ctx.createPanner();
        pan.panningModel = 'equalpower';
        pan.distanceModel = 'inverse';
        pan.refDistance = refDistance;
        pan.rolloffFactor = 1.3;
        pan.maxDistance = 90;
        if (pan.positionX) { pan.positionX.value = x; pan.positionY.value = y; pan.positionZ.value = z; }
        else pan.setPosition(x, y, z);
        pan.connect(this.fxBus);
        return pan;
    }

    /** Soft-clipping curve shared by all voices. */
    private gritCurve(): Float32Array<ArrayBuffer> {
        if (!this.grit) {
            const n = 1024;
            this.grit = new Float32Array(n);
            for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; this.grit[i] = Math.tanh(x * 3.5); }
        }
        return this.grit;
    }

    /** Low-fuel warning: two short low beeps. */
    warning(): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime;
        this.blip(440, t, 0.12, 0.16, 'square');
        this.blip(440, t + 0.2, 0.12, 0.16, 'square');
    }

    private blip(freq: number, at: number, length: number, volume: number, type: OscillatorType, out: AudioNode = this.fxBus): void {
        const o = this.ctx.createOscillator();
        o.type = type;
        o.frequency.value = freq;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(volume, at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, at + length);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + length + 0.05);
    }

    /** Volumes 0..1. */
    setVolumes(master: number, engine: number, effects: number, music: number): void {
        const t = this.ctx.currentTime;
        this.musicGain.gain.setTargetAtTime(music, t, 0.1);
        this.volume = master;
        this.master.gain.setTargetAtTime(this.muted ? 0 : master, t, 0.05);
        this.engineBus.gain.setTargetAtTime(engine, t, 0.05);
        this.fxBus.gain.setTargetAtTime(effects, t, 0.05);
        this.uiGain.gain.setTargetAtTime(effects, t, 0.05);
        this.ambienceGain.gain.setTargetAtTime(effects, t, 0.1);
    }

    /** A menu button was pressed. */
    click(): void {
        if (!this.clickSample) return;
        void this.ctx.resume(); // the very first click may be what unlocks sound
        const src = this.ctx.createBufferSource();
        src.buffer = this.clickSample;
        const g = this.ctx.createGain();
        g.gain.value = 0.6;
        src.connect(g).connect(this.uiGain);
        src.start();
    }

    setMuted(muted: boolean): void {
        this.muted = muted;
        this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }

    toggleMute(): boolean {
        this.setMuted(!this.muted);
        return this.muted;
    }

    /** Engine, road and effects on (driving) or off (menus, pause). Music is not affected. */
    setGameSounds(on: boolean): void {
        this.gameGate.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.08);
    }

    /** Have the kneeling song ready: it's wanted in a moment. */
    readySong(): void {
        if (this.song) return;
        const el = new Audio(import.meta.env.BASE_URL + KNEEL_SONG.url), gain = this.ctx.createGain();
        el.preload = 'auto';
        el.crossOrigin = 'anonymous';
        gain.gain.value = 0;
        this.ctx.createMediaElementSource(el).connect(gain).connect(this.musicGain);
        this.song = { el, gain };
    }

    /** Per frame: the kneeling song from the top when `on` begins, fading away as it ends, or when `on` does. `held`: the game is paused, and so is the song. */
    setSong(on: boolean, held: boolean): void {
        if (on && !this.song) this.readySong();
        if (!this.song) return;
        const { el, gain } = this.song, t = this.ctx.currentTime;
        if (held) { if (!el.paused) el.pause(); return; }
        if (on && !this.songOn) el.currentTime = 0;
        const begins = on && !this.songOn;
        this.songOn = on;
        if (on) {
            if (el.paused && !el.ended) el.play().catch(() => { /* no sound allowed: the scene goes on without */ });
            const left = Number.isFinite(el.duration) ? el.duration - el.currentTime : Infinity;
            gain.gain.setTargetAtTime(KNEEL_SONG.level * smoothstep(left, 0, KNEEL_SONG.fade), t, begins ? 0.3 : 0.15);
        } else if (!el.paused) {
            gain.gain.setTargetAtTime(0, t, 0.6);
            if (gain.gain.value < 0.01) el.pause();
        }
    }

    private opening = false;
    /** The opening is on (it's silent) or over, the theme waits for the menu. */
    setOpening(on: boolean): void {
        this.opening = on;
        this.setTrack(this.tracks.menu, on ? 0 : MENU_MUSIC_LEVEL);
        if (on) this.tracks.menu.el.pause();
    }

    /** What's put through this goes on to `out` without its bass. */
    private withoutBass(out: AudioNode): AudioNode {
        const first = this.ctx.createBiquadFilter(), second = this.ctx.createBiquadFilter(), gain = this.ctx.createGain();
        for (const f of [first, second]) { f.type = 'highpass'; f.frequency.value = THEME.cut; }
        gain.gain.value = THEME.makeUp;
        first.connect(second).connect(gain).connect(out);
        return first;
    }

    /**
     * Per frame with the daylight (0 = night, 1 = day): the night music fades in through dusk and
     * out at dawn; by day there is no music. A track silent for a while is paused.
     * In the main menu (`menu`) the title theme plays instead, and crossfades out when a run starts.
     */
    setMusicDaylight(daylight: number, menu = false): void {
        this.setTrack(this.tracks.menu, menu && !this.opening ? MENU_MUSIC_LEVEL : 0);
        if (!menu && this.tracks.menu.level === 0 && this.tracks.menu.el.paused) this.tracks.menu.el.currentTime = THEME.from; // from the start next time
        const night = menu || (this.songOn && !this.song?.el.ended) ? 0 : 1 - smoothstep(daylight, 0.15, 0.5); // (one song at a time)
        this.nightLevel = night;
        this.setTrack(this.tracks[this.nightPick], night);
        this.setTrack(this.tracks[this.nightPick === 'night' ? 'night2' : 'night'], 0);
    }

    /** A night track finished: start the other one from the top at the same level (no gap, no fade). */
    private nextNightTrack(ended: NightTrack): void {
        if (ended !== this.nightPick) return;
        this.nightPick = ended === 'night' ? 'night2' : 'night';
        const next = this.tracks[this.nightPick];
        const now = this.ctx.currentTime;
        next.el.currentTime = 0;
        next.level = this.nightLevel;
        next.silentSince = 0;
        next.gain.gain.cancelScheduledValues(now);
        next.gain.gain.setValueAtTime(this.nightLevel, now);
        if (this.nightLevel > 0.01) this.playTrack(next);
    }

    private setTrack(tr: MusicTrack, level: number): void {
        const now = this.ctx.currentTime;
        if (level < 0.01) level = 0; // fade all the way out, not to a faint leftover
        if (Math.abs(level - tr.level) >= 0.01) {
            tr.level = level;
            // Slow time constant: a gentle fade even if the level jumps (e.g. time of day changed in debug).
            tr.gain.gain.setTargetAtTime(level, now, 1.5);
        }
        if (level > 0.01) {
            tr.silentSince = 0;
            this.playTrack(tr);
        } else if (!tr.el.paused) {
            if (!tr.silentSince) tr.silentSince = now;
            else if (now - tr.silentSince > 8) tr.el.pause(); // faded out long ago: stop decoding it
        }
    }

    private startMusic(): void {
        for (const tr of [...Object.values(this.tracks), ...Object.values(this.ambience)]) if (tr.level > 0.01) this.playTrack(tr);
    }

    /**
     * Per frame: blend the nature sounds with the time of day and the weather, so they feel like
     * one place. No birds: the wind is always there, softly, and picks up at night and in a storm.
     */
    setAmbience(daylight: number, wind: number, water = 0, menu = false): void {
        // The main menu has only its theme: no nature sounds there.
        if (menu) { for (const tr of Object.values(this.ambience)) this.setTrack(tr, 0); return; }
        const song = this.songOn && !this.song?.el.ended ? 0.4 : 1; // (the wind steps back for it)
        this.setTrack(this.ambience.wind, (0.22 + 0.12 * (1 - daylight) + 0.6 * wind) * song);
        // Lapping water by a lake: `water` is 0 (none near) … 1 (on the shore of a big one).
        this.setTrack(this.ambience.water, 0.7 * water);
    }

    /** The truck hits water: 0..1 strength (a gentle wade … a full-speed plunge). */
    splash(strength: number): void {
        if (this.ctx.state !== 'running' || !this.splashSample || strength <= 0.05) return;
        const src = this.ctx.createBufferSource();
        src.buffer = this.splashSample;
        src.playbackRate.value = 1.15 - 0.3 * Math.min(1, strength) + Math.random() * 0.12; // bigger splash, deeper
        const g = this.ctx.createGain();
        g.gain.value = 0.25 + 0.75 * Math.min(1, strength);
        src.connect(g).connect(this.fxBus);
        src.start();
    }

    private playTrack(tr: MusicTrack): void {
        if (!tr.el.paused) return;
        tr.el.play().catch(() => { /* no user gesture yet: the unlock listener retries */ });
    }

    /** Resume the context, start the noise loops and the engine and road loops, all silent until update(). */
    private start(): void {
        void this.ctx.resume();
        if (!this.noiseStarted) {
            this.noiseStarted = true;
            // Noise loops for skid and wind (silent until update() raises their gain).
            for (const filter of [this.skidFilter, this.windFilter, this.rainFilter]) {
                const n = this.ctx.createBufferSource();
                n.buffer = this.noise;
                n.loop = true;
                n.connect(filter);
                n.start(this.ctx.currentTime, Math.random() * 2);
            }
        }
        // The engine samples may still be decoding; load() calls start() again when they're in.
        if (this.started || !this.engineLoop || !this.roadLoop || !this.starter) return;
        this.started = true;
        const t = this.ctx.currentTime + 0.05;

        this.engineSourceGain = this.ctx.createGain();
        this.engineSourceGain.connect(this.engineFilter);
        this.engineSource = this.ctx.createBufferSource();
        this.engineSource.buffer = this.engineLoop;
        this.engineSource.loop = true;
        this.engineSource.connect(this.engineSourceGain);
        this.engineSource.start(t);

        this.roadSource = this.ctx.createBufferSource();
        this.roadSource.buffer = this.roadLoop;
        this.roadSource.loop = true;
        this.roadSource.connect(this.roadGain);
        this.roadSource.start(t);
    }

    /**
     * Switch the running engine loop to another vehicle's recording (fetched once, then cached),
     * crossfading so there's no click. If the file can't load, the current sound carries on.
     */
    private swapEngine(e: EngineSound, key: string): void {
        this.pendingEngineKey = key;
        let loop = this.engineLoops.get(key);
        if (!loop) {
            loop = this.decode(import.meta.env.BASE_URL + e.url)
                .then((buf) => this.makeLoop(buf, e.loopStart, e.loopEnd > 0 ? Math.min(e.loopEnd, buf.duration) : buf.duration))
                .catch((err) => {
                    console.warn(`${e.url} failed to load, keeping the current engine sound:`, err);
                    return undefined;
                });
            this.engineLoops.set(key, loop);
        }
        void loop.then((buf) => {
            if (this.pendingEngineKey !== key) return; // another vehicle was chosen meanwhile
            this.pendingEngineKey = '';
            this.engineKey = key; // even on failure, so it isn't retried every frame
            const old = this.engineSource, oldGain = this.engineSourceGain;
            if (!buf || !old || !oldGain || old.buffer === buf) return;
            const t = this.ctx.currentTime, fade = 0.15;
            const gain = this.ctx.createGain();
            gain.gain.setValueAtTime(0, t);
            gain.gain.linearRampToValueAtTime(1, t + fade);
            gain.connect(this.engineFilter);
            const src = this.ctx.createBufferSource();
            src.buffer = buf;
            src.loop = true;
            src.playbackRate.value = old.playbackRate.value;
            src.connect(gain);
            src.start(t);
            oldGain.gain.setValueAtTime(oldGain.gain.value, t);
            oldGain.gain.linearRampToValueAtTime(0, t + fade);
            old.stop(t + fade + 0.05);
            old.onended = () => { old.disconnect(); oldGain.disconnect(); };
            this.engineSource = src;
            this.engineSourceGain = gain;
        });
    }

    private async decode(url: string): Promise<AudioBuffer> {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return this.ctx.decodeAudioData(await res.arrayBuffer());
    }

    private slice(src: AudioBuffer, start: number, end: number): AudioBuffer {
        const sr = src.sampleRate;
        const from = Math.floor(start * sr);
        const len = Math.floor((end - start) * sr);
        const out = this.ctx.createBuffer(src.numberOfChannels, len, sr);
        for (let ch = 0; ch < src.numberOfChannels; ch++) {
            out.getChannelData(ch).set(src.getChannelData(ch).subarray(from, from + len));
        }
        return out;
    }

    /**
     * Cut [start, end] and blend its tail into its head with an equal-power crossfade,
     * so it loops with no click or gap.
     */
    private makeLoop(src: AudioBuffer, start: number, end: number): AudioBuffer {
        const sr = src.sampleRate;
        const fade = Math.floor(CROSSFADE * sr);
        const from = Math.floor(start * sr);
        const len = Math.floor((end - start) * sr) - fade;
        const out = this.ctx.createBuffer(src.numberOfChannels, len, sr);
        for (let ch = 0; ch < src.numberOfChannels; ch++) {
            const s = src.getChannelData(ch);
            const d = out.getChannelData(ch);
            d.set(s.subarray(from, from + len));
            for (let i = 0; i < fade; i++) {
                const x = i / fade;
                d[i] = s[from + i] * Math.sin(x * Math.PI / 2) + s[from + len + i] * Math.cos(x * Math.PI / 2);
            }
        }
        return out;
    }
}

/** Identifies an engine loop: the same file cut at the same points is decoded only once. */
function engineKey(e: Pick<EngineSound, 'url' | 'loopStart' | 'loopEnd'>): string {
    return `${e.url}|${e.loopStart}|${e.loopEnd}`;
}

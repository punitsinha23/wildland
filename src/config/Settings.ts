import { isTouchDevice } from '@/input/InputManager';
import { saves } from '@/core/SaveService';
import { toDifficultyLevel, type DifficultyLevel } from '@/gameplay/run/Difficulty';
import { WorldConfig } from '@/config/WorldConfig';

/** Graphics quality presets (Plan §4) plus player settings, saved to localStorage. */
export type QualityLevel = 'low' | 'medium' | 'high';

export interface QualitySettings {
    /** Render resolution as a fraction of the window size. */
    resolutionScale: number;
    /** Terrain chunks drawn around the car. */
    viewRadius: number;
    /** Sun shadow map size in pixels (0 = no shadows). */
    shadowMapSize: number;
    /** Grass drawn within this many metres of the car (0 = none). */
    grassRadius: number;
    /** Fraction of trees kept (deterministic subset, so the forest doesn't change shape). */
    treeDensity: number;
    /** Trees and rocks cast shadows. */
    vegetationShadows: boolean;
    /** Trees are drawn out to this many chunks from the car. */
    treeRadius: number;
    /** Dust particles from the wheels. */
    dust: boolean;
    /** Bloom + colour grading. */
    postEffects: boolean;
    /** Soft shading where things meet: under cars, along walls (needs postEffects). */
    ambientOcclusion: boolean;
    /** Reflections in puddles, sunlit haze and sun rays (needs postEffects). */
    lightEffects: boolean;
    /** Smooth edges, SMAA (needs postEffects). */
    antialiasing: boolean;
    /** Scanned ground textures with bumps, instead of plain painted ground. */
    groundDetail: boolean;
    /** Bumps, wetness and fresh blood on the zombies that have them, instead of plain colour. */
    zombieDetail: boolean;
    /** The best smooth edges (SMAA, not FXAA), and scanned ground all the way to the horizon instead of near you only. */
    fineDetail: boolean;
}

export const QualityPresets: Record<QualityLevel, QualitySettings> = {
    low:    { resolutionScale: 0.75, viewRadius: 4, shadowMapSize: 512,  grassRadius: 0,  treeDensity: 0.5, vegetationShadows: false, treeRadius: 3, dust: true, postEffects: false, ambientOcclusion: false, lightEffects: false, antialiasing: false, groundDetail: false, zombieDetail: false, fineDetail: false },
    medium: { resolutionScale: 0.8,  viewRadius: 6, shadowMapSize: 1024, grassRadius: 35, treeDensity: 1.0, vegetationShadows: false, treeRadius: 4, dust: true, postEffects: true, ambientOcclusion: false, lightEffects: false, antialiasing: true, groundDetail: true, zombieDetail: true, fineDetail: false },
    high:   { resolutionScale: 1.0,  viewRadius: 9, shadowMapSize: 2048, grassRadius: 80, treeDensity: 1.0, vegetationShadows: true,  treeRadius: 5, dust: true, postEffects: true, ambientOcclusion: true, lightEffects: true, antialiasing: true, groundDetail: true, zombieDetail: true, fineDetail: true },
};

export type CameraMode = 'chase' | 'far' | 'hood' | 'cockpit';
export const CameraModes: CameraMode[] = ['chase', 'far', 'hood', 'cockpit'];
export const CameraModeNames: Record<CameraMode, string> = { chase: 'Chase', far: 'Far chase', hood: 'Hood', cockpit: 'First person' };

/**
 * Touch: on-screen buttons the player has moved, by button (see TouchControls.layoutKey):
 * how far from their usual place, in vmin (1/100 of the screen's short side), so a layout
 * still fits after the phone turns or on another screen.
 */
export type TouchLayout = Partial<Record<string, [x: number, y: number]>>;

export interface PlayerSettings extends QualitySettings {
    quality: QualityLevel | 'custom';
    /** Pick graphics for this device: low on phones and small screens, high on laptops/desktops. */
    qualityAuto: boolean;
    /** Auto mode already stepped quality down on this device because it ran slowly: keep that, don't re-detect. */
    qualityAutoTuned: boolean;
    /** Hour of day the game starts at (0–24). */
    timeOfDay: number;
    /** How fast the clock runs (1 = a 4-minute day and an 8-minute night, see DayNight; 0 = frozen). */
    timeScale: number;
    /** Brightness of the whole screen, menus included (1 = normal). */
    brightness: number;
    /** Sun glare / glow amount (1 = default). */
    glare: number;
    /** Vehicle headlights and the on-foot flashlight. */
    lightsEnabled: boolean;
    /** Rain showers (off = always dry). */
    weather: boolean;
    /** One-time tips for new players, and the ones already shown. */
    tips: boolean;
    seenTips: string[];
    /** World seed: same seed → same world. */
    seed: string;
    /** Name shown to friends in multiplayer ('' = "Player N"). */
    playerName: string;
    /** Difficulty of the next new run (a saved run keeps its own). */
    difficulty: DifficultyLevel;
    cameraMode: CameraMode;
    /** On foot: over the soldier's shoulder, or through their eyes. */
    footView: 'third' | 'first';
    /** The player's camera framing per mode (height, zoom, tilt), kept until they change it. */
    cameraViews?: Partial<Record<'chase' | 'far', { distance: number; height: number; pitch: number }>>;
    /** First person on foot: how much the head sways and the sides blur (1 = default, 0 = a steady camera). */
    headMotion: number;
    /** Blood: all of it, or little, with nothing left lying about. */
    gore: 'full' | 'low';
    invertCameraY: boolean;
    /** Gun aiming: 'auto' picks the nearest zombie ahead; 'manual' shoots where the camera looks. */
    aimMode: 'auto' | 'manual';
    /** Mouse-drag look speed multiplier (1 = default). */
    mouseSensitivity: number;
    /** Touch: where the player has put the on-screen buttons. */
    touchLayout: TouchLayout;
    /** Touch: size of the on-screen buttons (1 = default). */
    touchSize: number;
    /** Volumes 0..1. "engine" = engine + road rumble; "effects" = skids, landings, wind. */
    masterVolume: number;
    engineVolume: number;
    effectsVolume: number;
    /** Daytime background music. */
    musicVolume: number;
    muted: boolean;
    /** Player key overrides by action (KeyboardEvent.code values); missing actions use the defaults. */
    keyBindings: Partial<Record<string, string[]>>;
    /** FPS meter, tuning panel and debug readout (toggle with F3). */
    showDebug: boolean;
    /** The "How to survive" guide has been shown (it opens by itself before the first game). */
    seenGuide: boolean;
    /** "How to play" (the controls) has been shown: it opens by itself the first time the game is opened. */
    seenTutorial: boolean;
}

const KEY = 'settings.v1';

export function defaultSettings(level: QualityLevel = 'medium'): PlayerSettings {
    return {
        quality: level, ...QualityPresets[level], qualityAuto: true, qualityAutoTuned: false, timeOfDay: 7, timeScale: 1, brightness: 1, glare: 1, lightsEnabled: true, weather: true, tips: true, seenTips: [], playerName: '',
        seed: WorldConfig.seed, difficulty: 'medium', cameraMode: 'chase', footView: 'first', headMotion: 1, gore: 'full', invertCameraY: false, aimMode: 'auto', mouseSensitivity: 1, touchLayout: {}, touchSize: 1,
        masterVolume: 0.8, engineVolume: 1, effectsVolume: 1, musicVolume: 0.5, muted: false,
        keyBindings: {}, showDebug: false, seenGuide: false, seenTutorial: false,
    };
}

/**
 * The graphics preset this device should start on: low on phones, tablets, small screens and software
 * renderers; otherwise by its graphics chip. The game's frame-rate guard fine-tunes it while playing
 * (see Game.autoQuality).
 */
export function detectQuality(): QualityLevel {
    if (isTouchDevice()) return 'low';
    if (typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 600) return 'low';
    return levelForChip(chipName());
}

/** The name of the graphics chip ('' if the browser won't say, null if there's no WebGL at all). */
function chipName(): string | null {
    try {
        const gl = document.createElement('canvas').getContext('webgl', { powerPreference: 'high-performance' });
        if (!gl) return null;
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return name;
    } catch {
        return '';
    }
}

/**
 * High for graphics cards and Apple's chips, medium for the chips built into most laptops, low for
 * the old ones among those, phone chips and drawing without a chip. One we don't know: medium.
 */
export function levelForChip(name: string | null): QualityLevel {
    if (name === null || /swiftshader|llvmpipe|softpipe|software|basic render/i.test(name)) return 'low';
    if (/mali|adreno|powervr|videocore/i.test(name)) return 'low';
    if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b|radeon(\(tm\))? (rx|pro)\b|\barc\b.*\b[ab]\d{3}|apple/i.test(name)) return /geforce (mx|[2-9]\d{2}m?\b)|vega \d{1,2}\b(?! ?gpu)/i.test(name) ? 'medium' : 'high';
    if (/hd graphics|gma|radeon(\(tm\))? r[2-7]\b/i.test(name) && !/uhd/i.test(name)) return 'low'; // Intel up to about 2016, AMD's before Vega
    return 'medium';
}

/** Switch to a preset (the quality slider and auto mode both use this). */
export function applyPreset(s: PlayerSettings, level: QualityLevel): void {
    s.quality = level;
    Object.assign(s, QualityPresets[level]);
}

/** Auto mode's first step: fewer pixels, which costs the least to look at. */
const REDUCED_RESOLUTION = 0.85;

/**
 * One step down for auto mode when the game runs slowly: first only the render resolution, then
 * high → medium → low (never back up to more pixels), then lower resolution still, down to half.
 * Returns false when there's nothing left to lower.
 */
export function lowerQuality(s: PlayerSettings): boolean {
    const before = s.resolutionScale;
    if (s.quality !== 'low' && before > REDUCED_RESOLUTION) s.resolutionScale = REDUCED_RESOLUTION;
    else if (s.quality !== 'low') {
        applyPreset(s, s.quality === 'high' ? 'medium' : 'low');
        s.resolutionScale = Math.min(before, s.resolutionScale);
    } else if (before > 0.5) s.resolutionScale = Math.max(0.5, Math.round((before - 0.1) * 100) / 100);
    else return false;
    return true;
}

/**
 * Decides when auto mode changes the graphics. Below `target` frames a second it goes down a step at a
 * time, two at once when it's really slow. Between `fine` and `target` it also checks that this helps:
 * some browsers hold the game at 30 (battery saver), and there lower graphics would be for nothing. Then
 * it puts them back. Running smoothly for a while with fewer pixels than the level has, it tries a few
 * more; if that's too much it goes back and leaves it at that for some minutes.
 */
export class AutoQuality {
    static readonly target = 45;
    static readonly fine = 28;
    /** Smooth: only then more pixels are tried, and they stay only if it stays (nearly) this fast. */
    static readonly smooth = 56;
    private steps: { fps: number; was: QualitySettings & { quality: PlayerSettings['quality'] } }[] = [];
    private done = false;
    /** Times in a row it was smooth; times to go before trying more pixels again; pixels before the try that's on. */
    private good = 0;
    private wait = 0;
    private before = 0;

    /** The game has been running at `fps`. Returns what it did to the settings, if anything ('pixels': only a little to the resolution). */
    judge(fps: number, s: PlayerSettings): 'lowered' | 'restored' | 'pixels' | null {
        if (this.wait > 0) this.wait--;
        if (this.before) {
            const was = this.before;
            this.before = 0;
            if (fps < AutoQuality.smooth - 3) { s.resolutionScale = was; this.good = 0; this.wait = 80; return 'pixels'; }
        }
        if (fps >= AutoQuality.target) {
            this.steps = [];
            this.good = fps >= AutoQuality.smooth ? this.good + 1 : 0;
            const full = s.quality === 'custom' ? s.resolutionScale : QualityPresets[s.quality].resolutionScale;
            if (this.good < 4 || this.wait || s.resolutionScale >= full) return null;
            this.good = 0;
            this.before = s.resolutionScale;
            s.resolutionScale = Math.min(full, Math.round((s.resolutionScale + 0.1) * 100) / 100);
            return 'pixels';
        }
        this.good = 0;
        if (fps >= AutoQuality.fine) {
            if (this.done) return null;
            if (this.steps.length === 2 && fps < this.steps[0].fps * 1.08) {
                Object.assign(s, this.steps[0].was);
                this.done = true;
                return 'restored';
            }
        }
        const was = { quality: s.quality } as (typeof this.steps)[number]['was'];
        for (const k of Object.keys(QualityPresets.high) as (keyof QualitySettings)[]) (was as unknown as Record<string, unknown>)[k] = s[k];
        if (!lowerQuality(s)) return null;
        if (fps < AutoQuality.fine) lowerQuality(s);
        this.steps = [...this.steps, { fps, was }].slice(-2);
        return s.quality === was.quality ? 'pixels' : 'lowered';
    }
}

/** Load saved settings on top of the defaults (so new fields get their default value). */
export function loadSettings(): PlayerSettings {
    const saved = saves.load<Partial<PlayerSettings>>(KEY), s = { ...defaultSettings(), ...(saved ?? {}) };
    // Picked by hand: the level as it is now (they get better tuned). Hand-made mixes keep what they had.
    if (!s.qualityAuto && s.quality !== 'custom') applyPreset(s, s.quality);
    else if (s.quality === 'custom' && saved?.fineDetail === undefined) s.fineDetail = true;
    s.difficulty = toDifficultyLevel(s.difficulty);
    // Runs used to start at 15:00, the old default: with 4-minute days that leaves one minute of light.
    if (s.timeOfDay === 15) s.timeOfDay = 7;
    // Auto: start from this device's preset, unless it was already tuned down here for speed.
    if (s.qualityAuto && !s.qualityAutoTuned) applyPreset(s, detectQuality());
    return s;
}

/** Dim or brighten the whole page. Works at every graphics level, and costs nothing at the default. */
export function applyBrightness(s: PlayerSettings): void {
    document.documentElement.style.filter = s.brightness === 1 ? '' : `brightness(${s.brightness})`;
}

export function saveSettings(s: PlayerSettings): void {
    saves.save(KEY, s);
}

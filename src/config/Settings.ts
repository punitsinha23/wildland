import { isTouchDevice } from '@/input/InputManager';
import { saves } from '@/core/SaveService';
import { toDifficultyLevel, type DifficultyLevel } from '@/gameplay/Difficulty';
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
}

export const QualityPresets: Record<QualityLevel, QualitySettings> = {
    low:    { resolutionScale: 0.75, viewRadius: 4, shadowMapSize: 512,  grassRadius: 0,  treeDensity: 0.5, vegetationShadows: false, treeRadius: 3, dust: true, postEffects: false },
    medium: { resolutionScale: 1.0,  viewRadius: 6, shadowMapSize: 1024, grassRadius: 35, treeDensity: 1.0, vegetationShadows: false, treeRadius: 4, dust: true, postEffects: true },
    high:   { resolutionScale: 1.0,  viewRadius: 9, shadowMapSize: 2048, grassRadius: 80, treeDensity: 1.0, vegetationShadows: true,  treeRadius: 5, dust: true, postEffects: true },
};

export type CameraMode = 'chase' | 'far' | 'hood' | 'cockpit';
export const CameraModes: CameraMode[] = ['chase', 'far', 'hood', 'cockpit'];
export const CameraModeNames: Record<CameraMode, string> = { chase: 'Chase', far: 'Far chase', hood: 'Hood', cockpit: 'First person' };

export interface PlayerSettings extends QualitySettings {
    quality: QualityLevel | 'custom';
    /** Pick graphics for this device: low on phones and small screens, high on laptops/desktops. */
    qualityAuto: boolean;
    /** Auto mode already stepped quality down on this device because it ran slowly: keep that, don't re-detect. */
    qualityAutoTuned: boolean;
    /** Hour of day the game starts at (0–24). */
    timeOfDay: number;
    /** Game minutes that pass per real second (1 → a full day in 24 minutes; 0 = frozen). */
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
    invertCameraY: boolean;
    /** Gun aiming: 'auto' picks the nearest zombie ahead; 'manual' shoots where the camera looks. */
    aimMode: 'auto' | 'manual';
    /** Mouse-drag look speed multiplier (1 = default). */
    mouseSensitivity: number;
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
}

const KEY = 'settings.v1';

export function defaultSettings(level: QualityLevel = 'medium'): PlayerSettings {
    return {
        quality: level, ...QualityPresets[level], qualityAuto: true, qualityAutoTuned: false, timeOfDay: 15, timeScale: 1, brightness: 1, glare: 1, lightsEnabled: true, weather: true, tips: true, seenTips: [], playerName: '',
        seed: WorldConfig.seed, difficulty: 'medium', cameraMode: 'chase', footView: 'third', invertCameraY: false, aimMode: 'auto', mouseSensitivity: 1,
        masterVolume: 0.8, engineVolume: 1, effectsVolume: 1, musicVolume: 0.5, muted: false,
        keyBindings: {}, showDebug: false, seenGuide: false,
    };
}

/**
 * The graphics preset this device should start on: low on phones, tablets, small screens and
 * software renderers; high on laptops and desktops. If high turns out too slow, the game's
 * frame-rate guard steps it down while playing (see Game.autoQuality).
 */
export function detectQuality(): QualityLevel {
    if (isTouchDevice()) return 'low';
    if (typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 600) return 'low';
    if (softwareRenderer()) return 'low';
    return 'high';
}

/** A CPU-only WebGL renderer (no usable GPU): even the low preset will struggle. */
function softwareRenderer(): boolean {
    try {
        const gl = document.createElement('canvas').getContext('webgl');
        if (!gl) return true;
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        const name = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /swiftshader|llvmpipe|softpipe|software/i.test(name);
    } catch {
        return false;
    }
}

/** Switch to a preset (the quality slider and auto mode both use this). */
export function applyPreset(s: PlayerSettings, level: QualityLevel): void {
    s.quality = level;
    Object.assign(s, QualityPresets[level]);
}

/**
 * One step down for auto mode when the game runs slowly: high → medium → low, then lower
 * render resolution down to half. Returns false when there's nothing left to lower.
 */
export function lowerQuality(s: PlayerSettings): boolean {
    if (s.quality === 'high') applyPreset(s, 'medium');
    else if (s.quality === 'medium' || s.quality === 'custom') applyPreset(s, 'low');
    else if (s.resolutionScale > 0.5) s.resolutionScale = Math.max(0.5, Math.round((s.resolutionScale - 0.1) * 100) / 100);
    else return false;
    return true;
}

/** Load saved settings on top of the defaults (so new fields get their default value). */
export function loadSettings(): PlayerSettings {
    const s = { ...defaultSettings(), ...(saves.load<Partial<PlayerSettings>>(KEY) ?? {}) };
    s.difficulty = toDifficultyLevel(s.difficulty);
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

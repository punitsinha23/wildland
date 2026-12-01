import { isTouchDevice } from '@/input/InputManager';
import { saves } from '@/core/SaveService';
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

export type CameraMode = 'chase' | 'far' | 'hood';
export const CameraModes: CameraMode[] = ['chase', 'far', 'hood'];

export interface PlayerSettings extends QualitySettings {
    quality: QualityLevel | 'custom';
    /** Hour of day the game starts at (0–24). */
    timeOfDay: number;
    /** Game minutes that pass per real second (1 → a full day in 24 minutes; 0 = frozen). */
    timeScale: number;
    /** Sun glare / glow amount (1 = default). */
    glare: number;
    /** World seed: same seed → same world. */
    seed: string;
    cameraMode: CameraMode;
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
        quality: level, ...QualityPresets[level], timeOfDay: 15, timeScale: 1, glare: 1,
        seed: WorldConfig.seed, cameraMode: 'chase', invertCameraY: false, aimMode: 'auto', mouseSensitivity: 1,
        masterVolume: 0.8, engineVolume: 1, effectsVolume: 1, musicVolume: 0.5, muted: false,
        keyBindings: {}, showDebug: false, seenGuide: false,
    };
}

/** Load saved settings on top of the defaults (so new fields get their default value). */
export function loadSettings(): PlayerSettings {
    // Phones start on the low preset (they can raise it in Settings).
    return { ...defaultSettings(isTouchDevice() ? 'low' : 'medium'), ...(saves.load<Partial<PlayerSettings>>(KEY) ?? {}) };
}

export function saveSettings(s: PlayerSettings): void {
    saves.save(KEY, s);
}

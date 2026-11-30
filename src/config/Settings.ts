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

export interface PlayerSettings extends QualitySettings {
    quality: QualityLevel | 'custom';
    /** Hour of day the game starts at (0–24). */
    timeOfDay: number;
    /** Game minutes that pass per real second (1 → a full day in 24 minutes; 0 = frozen). */
    timeScale: number;
    /** Sun glare / glow amount (1 = default). */
    glare: number;
}

const KEY = 'wildlands.settings.v1';

export function defaultSettings(level: QualityLevel = 'medium'): PlayerSettings {
    return { quality: level, ...QualityPresets[level], timeOfDay: 15, timeScale: 1, glare: 1 };
}

/** Load saved settings (storage can be missing or blocked, so everything is guarded). */
export function loadSettings(): PlayerSettings {
    try {
        const raw = localStorage.getItem(KEY);
        if (raw) return { ...defaultSettings(), ...(JSON.parse(raw) as Partial<PlayerSettings>) };
    } catch { /* private mode / blocked storage: use defaults */ }
    return defaultSettings();
}

export function saveSettings(s: PlayerSettings): void {
    try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ }
}

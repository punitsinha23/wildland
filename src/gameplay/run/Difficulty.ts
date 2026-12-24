import { GameplayConfig } from '@/config/GameplayConfig';

/** The difficulty level of a run, picked on the main menu (see GameplayConfig.difficultyLevels). */
export type DifficultyLevel = keyof typeof GameplayConfig.difficultyLevels;
export const DIFFICULTY_LEVELS = Object.keys(GameplayConfig.difficultyLevels) as DifficultyLevel[];

/** A level from stored data; anything unknown (or from before levels existed) is medium. */
export function toDifficultyLevel(v: unknown): DifficultyLevel {
    return DIFFICULTY_LEVELS.find((d) => d === v) ?? 'medium';
}

/**
 * How hard the run is right now (M8): zombies get faster, and more come out by day, with
 * every night survived. Pure, so it's testable and a server could use the same curve.
 */
export function difficulty(nights: number, cfg = GameplayConfig.difficulty): { pace: number; dayExtra: number } {
    return {
        pace: Math.min(cfg.maxPace, 1 + cfg.pacePerNight * nights),
        dayExtra: Math.min(cfg.maxDayExtra, Math.round(cfg.dayZombiesPerNight * nights)),
    };
}

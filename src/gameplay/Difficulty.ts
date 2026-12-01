import { GameplayConfig } from '@/config/GameplayConfig';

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

import { saves } from '@/core/SaveService';
import type { RunStats } from '@/gameplay/RunStats';

/**
 * A saved run: everything needed to carry on where the player left off (coins, kills,
 * nights, fuel, health, carried items, weapons, the time of day, where the truck is and
 * which pickups are already taken). One slot. It is written only when the player presses
 * Save, kept until the run ends (wrecked, out of fuel, or "Restart run"), and loading it
 * puts everything back. Zombies and things lying on the ground aren't saved: the night
 * brings new ones.
 */
export interface RunSnapshot {
    stats: RunStats;
    weapons: { hasGun: boolean; ammo: number; grenades: number };
    /** Hour of day (0–24). */
    timeOfDay: number;
    /** Truck position in WORLD coordinates and heading. */
    car: { x: number; z: number; yaw: number };
    /** Pickup ids already taken (so cans don't come back). */
    collected: string[];
    /** Kills when tonight began (-1 by day), for the dawn summary. */
    killsAtDusk: number;
}

export interface SavedRun extends RunSnapshot {
    version: 1;
    /** The world it belongs to. */
    seed: string;
    /** When it was saved (ms since epoch). */
    savedAt: number;
}

const KEY = 'run.v1';

export function loadSavedRun(): SavedRun | null {
    const s = saves.load<SavedRun>(KEY);
    return s && s.version === 1 && s.stats && s.car ? s : null;
}

export function writeSavedRun(seed: string, snap: RunSnapshot): SavedRun {
    const s: SavedRun = { ...snap, version: 1, seed, savedAt: Date.now() };
    saves.save(KEY, s);
    return s;
}

export function clearSavedRun(): void {
    saves.save(KEY, null);
}

/** "Night 3 · 143 zombies · 210 coins" for the Continue button. */
export function describeRun(s: RunSnapshot): string {
    const st = s.stats;
    const night = st.nights === 0 ? 'Day 1' : `${st.nights} ${st.nights === 1 ? 'night' : 'nights'} survived`;
    return `${night} · ${st.kills} zombies · ${st.coins} coins`;
}

/**
 * Numbers for one run, shown on the HUD and the game-over screen.
 * Plain data + pure updates, so a server could keep the same stats later (multiplayer).
 */
export interface RunStats {
    /** Metres driven (horizontal). */
    distance: number;
    /** Seconds of play (pause doesn't count). */
    time: number;
    coins: number;
    kills: number;
    /** Placeholders until M6: 0..1. */
    fuel: number;
    health: number;
}

export function newRunStats(): RunStats {
    return { distance: 0, time: 0, coins: 0, kills: 0, fuel: 1, health: 1 };
}

/** Add one frame of driving. Teleports (resets, origin shifts) are passed as 0 movement by the caller. */
export function addDriving(s: RunStats, dx: number, dz: number, dt: number): void {
    const d = Math.hypot(dx, dz);
    // Ignore jumps bigger than any car can drive in one frame (a reset that slipped through).
    if (d < 5) s.distance += d;
    s.time += dt;
}

/** "12.4 km" / "850 m". */
export function formatDistance(m: number): string {
    return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/** "4:07" / "1:02:33". */
export function formatTime(seconds: number): string {
    const t = Math.floor(seconds);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    const ss = String(s).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

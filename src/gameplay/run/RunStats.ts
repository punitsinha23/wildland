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
    /** Rival survivors killed. */
    rivals: number;
    /** Zombies killed by a shot to the head, by running them over, and the most with one blast. */
    headshots: number;
    roadkills: number;
    bestBlast: number;
    /** Zombies killed with a melee weapon, and single shots that killed two or more, and three or more. */
    slashes: number;
    doubles: number;
    triples: number;
    /** Farthest from the spawn point, in a straight line (metres). */
    farthest: number;
    /** Cars found in the world and driven off. */
    foundCars: number;
    /** Multiplayer battles won (0 or 1). */
    battles: number;
    /** Bosses killed. */
    bosses: number;
    /** XP from badges earned in this run. */
    badgeXp: number;
    /** Nights survived (counted at dawn). */
    nights: number;
    /** 0..1: fraction of the tank / of full health. */
    fuel: number;
    health: number;
    /** Pickups carried for later (used with keys 1 / 2, or automatically as a last resort). */
    inventory: { fuel: number; repair: number };
}

export function newRunStats(): RunStats {
    return { distance: 0, time: 0, coins: 0, kills: 0, rivals: 0, headshots: 0, roadkills: 0, bestBlast: 0, slashes: 0, doubles: 0, triples: 0, farthest: 0, foundCars: 0, battles: 0, bosses: 0, badgeXp: 0, nights: 0, fuel: 1, health: 1, inventory: { fuel: 0, repair: 0 } };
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

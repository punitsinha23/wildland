import type { RunStats } from '@/gameplay/RunStats';

/**
 * Multiplayer: a wreck isn't the end of the match. The player waits a few seconds, then comes
 * back next to a friend (or where they went down) with a patched-up truck. Coins, kills,
 * weapons and the run clock are kept, and the shared world (time of day, weather, the horde,
 * pickups) is not touched at all: it never stopped for the others.
 */
export const RespawnConfig = {
    /** Seconds between the wreck and coming back. */
    delay: 5,
    /** Health and fuel to come back with (at least: a fuller tank is kept). */
    health: 0.5,
    fuel: 0.5,
    /** Seconds after coming back during which nothing can hurt the truck. */
    shield: 3,
    /** Next to a friend: this far behind them (m), and to one side. */
    behind: 10,
    aside: 4,
};

/** A place in the WORLD (x, z) and a heading (yaw, 0 = facing +Z). */
export interface SpawnPoint { x: number; z: number; yaw: number }

/** Somewhere a friend is: WORLD position, heading, health (0 = wrecked too). */
export interface FriendPlace extends SpawnPoint { health: number }

/**
 * Where to come back: just behind the nearest friend who's still driving, facing the same way,
 * so the team is together again. Nobody about (or everyone's wrecked): where we went down.
 * The caller still checks the spot for water.
 */
export function respawnPoint(wreck: SpawnPoint, friends: readonly FriendPlace[], cfg = RespawnConfig): SpawnPoint {
    let best: FriendPlace | null = null, bestD = Infinity;
    for (const f of friends) {
        if (f.health <= 0) continue;
        const d = Math.hypot(f.x - wreck.x, f.z - wreck.z);
        if (d < bestD) { best = f; bestD = d; }
    }
    if (!best) return { ...wreck };
    const fx = Math.sin(best.yaw), fz = Math.cos(best.yaw); // their forward
    return {
        x: best.x - fx * cfg.behind - fz * cfg.aside,
        z: best.z - fz * cfg.behind + fx * cfg.aside,
        yaw: best.yaw,
    };
}

/** Patch the truck up for the next life. Everything earned (coins, kills, distance) stays. */
export function reviveStats(s: RunStats, cfg = RespawnConfig): void {
    s.health = Math.max(s.health, cfg.health);
    s.fuel = Math.max(s.fuel, cfg.fuel);
}

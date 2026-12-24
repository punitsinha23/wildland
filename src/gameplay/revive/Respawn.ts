/**
 * Coming back after dying, alone or in co-op, once it's paid for (gameplay/revive/Revive.ts): on foot, a bit
 * away from the horde, which doesn't notice you for a moment. Kills, weapons and the run clock are
 * kept, and the world (time of day, weather, the horde, pickups) is not touched at all: in co-op it
 * never stopped for the others.
 */
export const RespawnConfig = {
    /** Seconds after coming back during which zombies leave you alone and nothing can hurt you. */
    shield: 12,
    /** How far from where you died (m): the nearest of these with room and no zombies about. */
    distances: [70, 100, 130, 160],
    /** No zombie closer to the spot than this (m), if there is such a spot. */
    clear: 55,
};

/** A place in the WORLD (x, z) and a heading (yaw, 0 = facing +Z). */
export interface SpawnPoint { x: number; z: number; yaw: number }

/** Somewhere a friend is: WORLD position, heading, health (0 = wrecked too). */
export interface FriendPlace extends SpawnPoint { health: number }

/**
 * Where to come back: a spot around where we died that's clear of zombies, on the side of the nearest
 * friend still alive if there is one. No clear one: the one furthest from any zombie. `free` says
 * whether a person can stand there (not in a lake, a house, on a cliff); all in WORLD coordinates.
 */
export function respawnSpot(died: { x: number; z: number }, friends: readonly FriendPlace[], zombies: readonly { x: number; z: number }[],
    free: (x: number, z: number) => boolean, turn = 0, cfg = RespawnConfig): SpawnPoint | null {
    const from = (p: { x: number; z: number }, x: number, z: number) => Math.hypot(p.x - x, p.z - z);
    const friend = friends.filter((f) => f.health > 0).sort((a, b) => from(a, died.x, died.z) - from(b, died.x, died.z))[0];
    let best: SpawnPoint | null = null, bestClear = -1, bestCost = Infinity;
    for (const r of cfg.distances) {
        for (let i = 0; i < 16; i++) {
            const yaw = turn + (i / 16) * Math.PI * 2; // looking away from where we died
            const x = died.x + Math.sin(yaw) * r, z = died.z + Math.cos(yaw) * r;
            if (!free(x, z)) continue;
            const clear = Math.min(cfg.clear, ...zombies.map((o) => from(o, x, z)));
            const cost = friend ? from(friend, x, z) : r;
            if (clear > bestClear || (clear === bestClear && cost < bestCost)) { best = { x, z, yaw }; bestClear = clear; bestCost = cost; }
        }
    }
    return best;
}

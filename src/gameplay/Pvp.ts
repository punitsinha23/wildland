import type { SpawnPoint } from '@/gameplay/Respawn';

/**
 * PvP rules (MP3): players can shoot, blast and ram each other. As planned, the attacker
 * decides a hit (no cheat protection: you play with friends) and sends it to the victim, who
 * takes the damage. Whoever last hurt a player gets the kill when that player goes down soon after.
 * Friendly fire is only on in the PvP mode.
 */
export const PvpConfig = {
    /** Health (0..1) per rifle bullet (a weapon's `damage` multiplies it): ~40 rifle rounds to wreck a full truck. */
    bulletDamage: 0.025,
    /** Health at the centre of a grenade / rocket blast, falling to 0 at its edge. */
    blastDamage: 0.45,
    /** Ramming: closing speeds below this (m/s, ~22 km/h) are a bump; above it, health per extra m/s, capped. */
    ramSafeSpeed: 6,
    ramDamagePerSpeed: 0.025,
    ramMaxDamage: 0.4,
    /** Someone out of their car takes this many times the damage: from bullets, and from blasts. */
    footBullets: 4,
    footBlast: 2,
    /** …and a bullet in the head this many times more again. */
    footHead: 2.5,
    /** Running them over: below this speed (m/s) it's a nudge; above it, health per extra m/s. */
    runOverSafeSpeed: 4,
    runOverPerSpeed: 0.08,
    /** Seconds before the same two cars can ram-hurt each other again (one crash, not one per frame). */
    ramCooldown: 1,
    /** Going down within this many seconds of a player's hit counts as their kill. */
    creditSeconds: 10,
    /** Coins for wrecking a player. */
    killCoins: 50,
    /** A wrecked player comes back this far (m) from where they went down, away from the fight. */
    respawnDistance: 300,
};

/** Damage from a blast `dist` m from its centre. */
export function blastDamage(dist: number, radius: number, cfg = PvpConfig): number {
    if (radius <= 0 || dist >= radius) return 0;
    return cfg.blastDamage * (1 - dist / radius);
}

/** Damage to the car that was rammed, for a closing speed in m/s. */
export function ramDamage(closing: number, cfg = PvpConfig): number {
    return Math.min(cfg.ramMaxDamage, Math.max(0, closing - cfg.ramSafeSpeed) * cfg.ramDamagePerSpeed);
}

/**
 * Two cars touching. `(nx, nz)`: unit vector from me to them. Closing speed is how fast the gap
 * shrinks; the rammer is whichever car is doing more of the closing. Both players run this
 * on what they see, so (barring a near tie) exactly one of them reports the hit.
 */
export function ramming(myVX: number, myVZ: number, theirVX: number, theirVZ: number, nx: number, nz: number): { closing: number; iRammed: boolean } {
    const mine = myVX * nx + myVZ * nz;            // my speed towards them
    const theirs = -(theirVX * nx + theirVZ * nz); // their speed towards me
    return { closing: mine + theirs, iRammed: mine > theirs };
}

/** The last player to hurt us, and when (seconds, any clock). */
export interface LastHit { by: number; weapon: string; at: number }

/** Who gets the kill for going down at `now`: the last attacker if it was recent, else nobody. */
export function killCredit(last: LastHit | null, now: number, cfg = PvpConfig): LastHit | null {
    return last && now - last.at <= cfg.creditSeconds ? last : null;
}

/** PvP: come back `respawnDistance` away in a random direction (`rand` 0..1), facing away from the wreck. */
export function pvpRespawnPoint(wreck: SpawnPoint, rand: number, cfg = PvpConfig): SpawnPoint {
    const a = rand * Math.PI * 2;
    return { x: wreck.x + Math.sin(a) * cfg.respawnDistance, z: wreck.z + Math.cos(a) * cfg.respawnDistance, yaw: a };
}

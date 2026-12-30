/**
 * Every message between the browser and the relay server (server/relay.ts), in one place.
 * The relay imports this file too, so it must stay free of imports and browser/Three.js code.
 *
 * All positions are WORLD coordinates (`origin.toWorldX/Z`): each client has its own floating
 * origin, so render coordinates mean nothing to anyone else.
 */

/** Bumped when messages change shape: an old page and a new relay refuse each other. */
export const PROTOCOL_VERSION = 6;
export const MAX_PLAYERS = 4;
/** Room codes: 4 letters, no look-alikes (I/O/0/1). */
export const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LENGTH = 4;
export const NAME_MAX = 16;
/** Largest message the relay accepts (bytes); zombie snapshots later stay well under it. */
export const MAX_MESSAGE_BYTES = 32 * 1024;
/** How long a dropped player (page reload, flaky phone network) keeps their seat. */
export const REJOIN_GRACE_SECONDS = 45;
/** Player colours by seat (CSS hex). */
export const PLAYER_COLORS = ['#ffb43c', '#4fc3ff', '#7be36a', '#ff6fb1'] as const;

/**
 * co-op: survive together; a wrecked car stays wrecked, a player who dies pays coins to come back on foot; it never ends (save it, come back).
 * battle: everyone against everyone (zombies too), one life each; the last one driving wins.
 */
export type GameMode = 'coop' | 'battle';
export const GAME_MODES: readonly GameMode[] = ['coop', 'battle'];
export const MODE_INFO: Record<GameMode, { name: string; hint: string }> = {
    coop: { name: 'Co-op', hint: 'Survive the zombies together. If your car is wrecked, fight on on foot. If you die, pay coins to come back on foot, away from the horde. Save the world and carry on later.' },
    battle: { name: 'Battle', hint: 'For 2 or more players. Everyone starts apart, and the others only show up when they\'re close. Stay inside the blue circle: it shrinks. Shoot, blast and ram each other — the zombies are still about. One life each: the last one standing wins.' },
};
/** Seconds a dropped host has to come back before another player takes over the world. */
export const HOST_HANDOVER_SECONDS = 8;

export interface PlayerInfo {
    id: number;
    name: string;
    /** Seat 0..3: colour and spawn spot. */
    seat: number;
    /** Equipped vehicle id (see config/VehicleIds.ts). */
    vehicle: string;
    ready: boolean;
    /** False while they reconnect (seat kept for REJOIN_GRACE_SECONDS). */
    connected: boolean;
}

export interface MatchInfo {
    seed: string;
    difficulty: string;
    mode: GameMode;
    /** Where everyone starts (WORLD x, z), when not the world's own spawn: a saved co-op world carried on. */
    spawn?: { x: number; z: number };
}

export interface RoomInfo {
    code: string;
    hostId: number;
    mode: GameMode;
    players: PlayerInfo[];
    /** Set once the host pressed Start; late joiners go straight in. */
    match: MatchInfo | null;
}

/** Browser → relay. */
export type ClientMsg =
    /** `code`: open the room under this code if it's free (a saved co-op world, so friends keep the code they know). */
    | { t: 'create'; v: number; name: string; vehicle: string; code?: string }
    | { t: 'join'; v: number; code: string; name: string; vehicle: string }
    | { t: 'rejoin'; v: number; code: string; token: string }
    | { t: 'ready'; ready: boolean }
    | { t: 'mode'; mode: GameMode }
    | { t: 'start'; seed: string; difficulty: string; spawn?: { x: number; z: number } }
    /** Host: the match is over (a battle was won); the room goes back to the lobby. */
    | { t: 'end' }
    | { t: 'leave' }
    /** Passed on to everyone else in the room, or only to `to`. */
    | { t: 'game'; to?: number; m: GameMsg };

/** Relay → browser. */
export type ServerMsg =
    | { t: 'joined'; id: number; token: string; room: RoomInfo }
    | { t: 'room'; room: RoomInfo }
    | { t: 'start'; match: MatchInfo }
    /** The match is over: back to the lobby (still in the room). */
    | { t: 'end' }
    | { t: 'error'; reason: string }
    /** The room is gone (host left, or it timed out). */
    | { t: 'closed'; reason: string }
    | { t: 'game'; from: number; m: GameMsg };

/** Player ↔ player, through the relay. */
export type GameMsg =
    /** Own car, ~20×/s. `ts` is the sender's clock (ms); `s` is a packed CarState. */
    /** `v`: which vehicle it is, `n`: how often we've traded cars (a change: it's another car now), `f`: fuel 0..1. */
    /** `sh` (battle): shots fired and grenades thrown so far; when it goes up, the shooter shows on the others' maps for a while. */
    /** `p`: 1 when this player's own game runs down the zombies their car hits (and sends 'zrun'): the host leaves those to them. */
    | { k: 'car'; ts: number; s: number[]; v?: string; n?: number; f?: number; sh?: number; p?: number }
    /** Host → guests, 1×/s: time of day (hours), clock speed (DayNight.timeScale), rain 0..1, cloud cover 0..1 (optional: older hosts don't send it). */
    /** `zt`: battle only, seconds since the zone started (the host's clock; guests follow it). */
    | { k: 'env'; hour: number; timeScale: number; rain: number; cloud?: number; zt?: number }
    // --- the shared horde (MP2): the host runs it, guests draw it ---
    /** Host → one guest, ~10×/s: the zombies near them (ZombieManager.snapshot). */
    | { k: 'zs'; s: number[] }
    /**
     * Host → everyone: gore and blasts since the last send, WORLD coordinates, flat:
     * hits (x,y,z,vx,vz), wounds (x,y,z,dx,dz), lands (x,z), booms (x,y,z).
     */
    | { k: 'zfx'; hits: number[]; wounds: number[]; lands: number[]; booms: number[];
        /** Grenades / rockets going off (x,y,z WORLD, thrower id): just the fireball, the thrower has seen it. */
        nades?: number[] }
    /**
     * Host → one guest: what the zombies did to their truck since the last send. `grabs`:
     * the zombies touching it now (x,z WORLD, grab 0/1, phase).
     */
    | { k: 'zhurt'; dmg: number; slow: number; att: number; grabs: number[]; /** Health lost on foot (dog bites, the boss's blows). */ foot?: number }
    /** Host → the killer: a zombie they killed. */
    | { k: 'kill'; type: string; x: number; y: number; z: number; /** Shot in the head. */ head?: boolean; /** Killed by their shot number `s`. */ s?: number; /** With a melee weapon. */ melee?: boolean }
    /** Guest → host: bullets hit these zombies (slot, gen pairs), `n` each; fired from (x, z) WORLD. */
    | { k: 'zshoot'; ids: number[]; n: number; x: number; z: number; /** In the head. */ head?: boolean; /** In an arm or a leg (1 … 4, see Limbs). */ p?: number; /** The gun, by its place in FOOT_GUN_IDS (+1): how the hit throws them. */ g?: number; /** Which of the shooter's shots it was (told back in 'kill'). */ s?: number }
    /**
     * Guest → host: their car ran down these zombies (slot, gen, vx, vy, vz each: how they were
     * thrown). They're already flying on the guest's screen; the host kills them the same way.
     */
    | { k: 'zrun'; z: number[] }
    /** Guest → host: their grenade / rocket went off at (x, z) WORLD with this radius. */
    | { k: 'zblast'; x: number; z: number; r: number }
    // --- pickups ---
    /** Host → everyone: something dropped (by a zombie), with its id for everyone. */
    | { k: 'drop'; id: string; type: string; x: number; y: number; z: number; v: number; a: number }
    /** Anyone → everyone: a bone thrown for the dogs, from (fx, fy, fz) to (x, z) WORLD. */
    | { k: 'bait'; x: number; z: number; fx: number; fy: number; fz: number }
    /** Anyone → everyone: these pickups were taken (gone for all). */
    | { k: 'taken'; ids: string[] }
    // --- sharing cars (co-op) ---
    /**
     * Let me drive your car, the one at (x, z) WORLD. Everyone simulates exactly one car, the one they
     * drove last, so we trade: `car` is mine, which becomes yours where it stands.
     */
    | { k: 'ask'; x: number; z: number; car: CarTrade }
    /** The answer: here it is, or null (you're driving it yourself, it's wrecked…). */
    | { k: 'give'; car: CarTrade | null }
    /** Driver → passenger: what just hurt me in here hurts you too (share of health). */
    | { k: 'cabin'; dmg: number }
    // --- fighting each other (MP3, PvP mode only) ---
    /**
     * Attacker → victim: you lost `dmg` health (0..1) to my `w` (weapon name, or 'Ram').
     * (x, z): where the attacker is (WORLD), for the hit arrow. The attacker decides; no checks.
     */
    | { k: 'hit'; dmg: number; w: string; x: number; z: number }
    /** Anyone → everyone: I went down. `by`: the player who gets the kill (-1: nobody), `w`: how. */
    | { k: 'down'; by: number; w: string }
    /** Host → everyone: the battle is over. `order`: everyone, winner first then by how long they lasted. */
    | { k: 'over'; order: number[] };

/** A car as it goes over the wire. */
export interface CarState {
    x: number; y: number; z: number;
    qx: number; qy: number; qz: number; qw: number;
    vx: number; vy: number; vz: number;
    /** Front wheel angle (rad) and forward speed (m/s), for the wheels. */
    steer: number;
    speed: number;
    /** 0..1 */
    health: number;
    /** Out of the car: where the player is and what they're doing. Null (or left out) at the wheel. */
    foot?: FootState | null;
}

/** A standing car that changes hands (WORLD position, turn, condition and fuel 0..1). */
export interface CarTrade { v: string; p: [number, number, number]; q: [number, number, number, number]; h: number; f: number }

/** A car trade from the network, or null if it's garbled. */
export function readTrade(m: unknown): CarTrade | null {
    const c = m as CarTrade | null;
    const nums = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every((x) => Number.isFinite(x));
    if (!c || typeof c.v !== 'string' || !nums(c.p, 3) || !nums(c.q, 4) || !nums([c.h, c.f], 2)) return null;
    const share = (x: number) => Math.min(1, Math.max(0, x));
    return { v: c.v, p: c.p, q: c.q, h: share(c.h), f: share(c.f) };
}

/** A player on foot as they go over the wire (WORLD coordinates). */
export interface FootState {
    /** Feet. */
    x: number; y: number; z: number;
    /** Where they look. */
    yaw: number; pitch: number;
    vx: number; vz: number;
    grounded: boolean; aiming: boolean; dead: boolean;
    /** Just came back: the zombies leave them alone for now. */
    safe?: boolean;
    /** Up in a watchtower's cabin with its door open: the zombies can get in (left out: it's shut). */
    doorOpen?: boolean;
    /** 0 none, 1 M4, 2 pistol. */
    gun: number;
    /** 0..1, or -1 when not reloading. */
    reload: number;
    /** Shots fired and grenades thrown so far (they wrap round at FOOT_COUNT): a change means one just now. */
    shots: number; throws: number;
    /** Not on foot but the passenger in this player's car. */
    ride?: number;
    /** Crouching or lying down (left out: standing). */
    stance?: 'crouch' | 'prone' | 'slide';
    /** Doing an emote. */
    emote?: EmoteId;
}
export const FOOT_COUNT = 1000;

export type EmoteId = 'exhausted' | 'sit' | 'wave' | 'salute' | 'cheer' | 'dance';
/** Sent by its place here: add new ones at the end (three bits: 7 fit). What they look like: src/onfoot/Emotes.ts. */
export const EMOTE_IDS: readonly EmoteId[] = ['exhausted', 'sit', 'wave', 'salute', 'cheer', 'dance'];

const round = (v: number, places: number) => { const k = 10 ** places; return Math.round(v * k) / k; };

/** CarState → a short number array (about half the JSON of an object). */
export function packCar(c: CarState): number[] {
    const f = c.foot;
    return [
        round(c.x, 2), round(c.y, 2), round(c.z, 2),
        round(c.qx, 4), round(c.qy, 4), round(c.qz, 4), round(c.qw, 4),
        round(c.vx, 2), round(c.vy, 2), round(c.vz, 2),
        round(c.steer, 3), round(c.speed, 2), round(c.health, 3),
        // On foot: more numbers after the car's (an older page just ignores them).
        ...(f ? [
            round(f.x, 2), round(f.y, 2), round(f.z, 2), round(f.yaw, 3), round(f.pitch, 3), round(f.vx, 2), round(f.vz, 2),
            (f.grounded ? 1 : 0) + (f.aiming ? 2 : 0) + (f.dead ? 4 : 0) + (f.safe ? 8 : 0) + (f.stance === 'crouch' ? 16 : f.stance === 'prone' ? 32 : f.stance === 'slide' ? 48 : 0) + (f.doorOpen ? 64 : 0) + 128 * ((f.emote ? EMOTE_IDS.indexOf(f.emote) : -1) + 1), f.gun, round(f.reload, 2), f.shots, f.throws, f.ride ?? 0,
        ] : []),
    ];
}

/** The reverse of packCar; null if the array isn't a car (old or garbled message). */
export function unpackCar(s: unknown): CarState | null {
    if (!Array.isArray(s) || s.length < 13 || !s.every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
    const [x, y, z, qx, qy, qz, qw, vx, vy, vz, steer, speed, health, ...f] = s as number[];
    const foot = f.length < 12 ? null : {
        x: f[0], y: f[1], z: f[2], yaw: f[3], pitch: f[4], vx: f[5], vz: f[6],
        grounded: (f[7] & 1) > 0, aiming: (f[7] & 2) > 0, dead: (f[7] & 4) > 0, ...((f[7] & 8) > 0 ? { safe: true } : {}), ...((f[7] & 64) > 0 ? { doorOpen: true } : {}), gun: f[8], reload: f[9], shots: f[10], throws: f[11], ...(f[12] > 0 ? { ride: f[12] } : {}),
        ...(EMOTE_IDS[((f[7] >> 7) & 7) - 1] ? { emote: EMOTE_IDS[((f[7] >> 7) & 7) - 1] } : {}),
        // Both: sliding (a page from before there was any sees a crouch).
        ...((f[7] & 48) === 48 ? { stance: 'slide' as const } : (f[7] & 16) > 0 ? { stance: 'crouch' as const } : (f[7] & 32) > 0 ? { stance: 'prone' as const } : {}),
    };
    return { x, y, z, qx, qy, qz, qw, vx, vy, vz, steer, speed, health, foot };
}

/** Trimmed, single-spaced, printable, at most NAME_MAX characters; '' if nothing is left. */
export function cleanName(name: unknown): string {
    if (typeof name !== 'string') return '';
    return name.replace(/\s+/g, ' ').replace(/[\p{C}<>]/gu, '').trim().slice(0, NAME_MAX);
}

/** Upper-cased code if it looks like a room code, else null. */
export function cleanCode(code: unknown): string | null {
    if (typeof code !== 'string') return null;
    const c = code.trim().toUpperCase();
    if (c.length !== CODE_LENGTH) return null;
    for (const ch of c) if (!CODE_LETTERS.includes(ch)) return null;
    return c;
}

export function isGameMode(m: unknown): m is GameMode {
    return typeof m === 'string' && (GAME_MODES as readonly string[]).includes(m);
}

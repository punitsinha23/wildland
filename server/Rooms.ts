/**
 * The relay's rooms, with no sockets in sight (relay.ts plugs real WebSockets in; the tests use
 * fakes). A room is a 4-letter code, up to MAX_PLAYERS seats and a host. The relay keeps the
 * lobby (names, ready, mode, Start) and passes game messages on; it runs no game logic.
 */
import {
    cleanCode, cleanName, CODE_LENGTH, CODE_LETTERS, isGameMode, MAX_MESSAGE_BYTES, MAX_PLAYERS, PROTOCOL_VERSION,
    REJOIN_GRACE_SECONDS, type ClientMsg, type GameMode, type MatchInfo, type RoomInfo, type ServerMsg,
} from '../src/net/Protocol.ts';

/** One connection (a WebSocket in relay.ts). */
export interface Conn {
    send(data: string): void;
    close(): void;
}

interface Seat {
    id: number;
    token: string;
    name: string;
    seat: number;
    vehicle: string;
    ready: boolean;
    conn: Conn | null;
    dropTimer: ReturnType<typeof setTimeout> | null;
}

interface Room {
    code: string;
    hostId: number;
    mode: GameMode;
    players: Seat[];
    match: MatchInfo | null;
}

export interface RoomsOptions {
    /** Seconds a dropped player keeps their seat. */
    graceSeconds?: number;
    /** Random 0..1 (tests pass a seeded one). */
    random?: () => number;
    /** Rejoin tokens (default: crypto.randomUUID). */
    token?: () => string;
    log?: (line: string) => void;
}

export class Rooms {
    private rooms = new Map<string, Room>();
    private where = new Map<Conn, { room: Room; player: Seat }>();
    private nextId = 1;
    private graceMs: number;
    private random: () => number;
    private makeToken: () => string;
    private log: (line: string) => void;

    constructor(o: RoomsOptions = {}) {
        this.graceMs = (o.graceSeconds ?? REJOIN_GRACE_SECONDS) * 1000;
        this.random = o.random ?? Math.random;
        this.makeToken = o.token ?? (() => crypto.randomUUID());
        this.log = o.log ?? (() => {});
    }

    get roomCount(): number { return this.rooms.size; }

    /** A text frame arrived on `conn`. Bad input gets an error reply, never an exception. */
    message(conn: Conn, raw: string): void {
        if (raw.length > MAX_MESSAGE_BYTES) return this.error(conn, 'Message too big.');
        let msg: ClientMsg;
        try { msg = JSON.parse(raw) as ClientMsg; } catch { return this.error(conn, 'Bad message.'); }
        if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return this.error(conn, 'Bad message.');

        switch (msg.t) {
            case 'create': return this.create(conn, msg);
            case 'join': return this.join(conn, msg);
            case 'rejoin': return this.rejoin(conn, msg);
        }
        const at = this.where.get(conn);
        if (!at) return this.error(conn, 'Not in a room.');
        const { room, player } = at;
        switch (msg.t) {
            case 'ready':
                player.ready = !!msg.ready;
                return this.broadcastRoom(room);
            case 'mode':
                if (player.id !== room.hostId || !isGameMode(msg.mode)) return;
                room.mode = msg.mode;
                return this.broadcastRoom(room);
            case 'start': {
                if (player.id !== room.hostId) return;
                const seed = typeof msg.seed === 'string' ? msg.seed.slice(0, 32) : '';
                const difficulty = typeof msg.difficulty === 'string' ? msg.difficulty.slice(0, 16) : 'medium';
                if (!seed) return this.error(conn, 'No world seed.');
                room.match = { seed, difficulty, mode: room.mode };
                this.log(`room ${room.code}: started (${room.mode}, ${room.players.length} players)`);
                this.broadcast(room, { t: 'start', match: room.match });
                return this.broadcastRoom(room);
            }
            case 'leave':
                return this.remove(room, player, 'left');
            case 'game': {
                if (!msg.m || typeof msg.m !== 'object' || typeof (msg.m as { k?: unknown }).k !== 'string') return;
                const out = JSON.stringify({ t: 'game', from: player.id, m: msg.m } satisfies ServerMsg);
                for (const p of room.players) {
                    if (p === player || !p.conn) continue;
                    if (msg.to !== undefined && p.id !== msg.to) continue;
                    p.conn.send(out);
                }
                return;
            }
            default:
                return this.error(conn, 'Unknown message.');
        }
    }

    /** The connection went away (closed tab, reload, lost network): keep the seat for a while. */
    closed(conn: Conn): void {
        const at = this.where.get(conn);
        if (!at) return;
        this.where.delete(conn);
        const { room, player } = at;
        if (player.conn !== conn) return; // already replaced by a rejoin
        player.conn = null;
        player.dropTimer = setTimeout(() => this.remove(room, player, 'timed out'), this.graceMs);
        this.broadcastRoom(room);
    }

    private create(conn: Conn, msg: Extract<ClientMsg, { t: 'create' }>): void {
        if (msg.v !== PROTOCOL_VERSION) return this.error(conn, 'Your game is out of date: reload the page.');
        this.detach(conn);
        let code: string;
        do code = this.makeCode(); while (this.rooms.has(code));
        const room: Room = { code, hostId: 0, mode: 'coop', players: [], match: null };
        this.rooms.set(code, room);
        const player = this.seat(room, conn, msg.name, msg.vehicle);
        room.hostId = player.id;
        this.log(`room ${code}: created`);
        this.welcome(room, player);
    }

    private join(conn: Conn, msg: Extract<ClientMsg, { t: 'join' }>): void {
        if (msg.v !== PROTOCOL_VERSION) return this.error(conn, 'Your game is out of date: reload the page.');
        const code = cleanCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        if (!room) return this.error(conn, 'No room with that code.');
        if (room.players.length >= MAX_PLAYERS) return this.error(conn, `That room is full (${MAX_PLAYERS} players).`);
        this.detach(conn);
        const player = this.seat(room, conn, msg.name, msg.vehicle);
        this.welcome(room, player);
        // Joined a match already running: straight in.
        if (room.match) this.send(conn, { t: 'start', match: room.match });
    }

    private rejoin(conn: Conn, msg: Extract<ClientMsg, { t: 'rejoin' }>): void {
        if (msg.v !== PROTOCOL_VERSION) return this.error(conn, 'Your game is out of date: reload the page.');
        const code = cleanCode(msg.code);
        const room = code ? this.rooms.get(code) : undefined;
        const player = room?.players.find((p) => p.token === msg.token);
        if (!room || !player) return this.send(conn, { t: 'closed', reason: 'The room has closed.' });
        this.detach(conn);
        if (player.conn && player.conn !== conn) {
            this.where.delete(player.conn);
            player.conn.close();
        }
        if (player.dropTimer) clearTimeout(player.dropTimer);
        player.dropTimer = null;
        player.conn = conn;
        this.where.set(conn, { room, player });
        this.welcome(room, player);
    }

    /** A new seat in `room` (lowest free colour / spawn spot). */
    private seat(room: Room, conn: Conn, name: string, vehicle: string): Seat {
        let seat = 0;
        while (room.players.some((p) => p.seat === seat)) seat++;
        const player: Seat = {
            id: this.nextId++,
            token: this.makeToken(),
            name: cleanName(name) || `Player ${seat + 1}`,
            seat,
            vehicle: typeof vehicle === 'string' ? vehicle.slice(0, 24) : '',
            ready: false,
            conn,
            dropTimer: null,
        };
        room.players.push(player);
        this.where.set(conn, { room, player });
        return player;
    }

    private welcome(room: Room, player: Seat): void {
        if (player.conn) this.send(player.conn, { t: 'joined', id: player.id, token: player.token, room: this.info(room) });
        this.broadcastRoom(room, player);
    }

    /** Take `player` out; if they were the host, the room closes for everyone (v1: no host migration). */
    private remove(room: Room, player: Seat, why: string): void {
        if (player.dropTimer) clearTimeout(player.dropTimer);
        if (player.conn) this.where.delete(player.conn);
        room.players = room.players.filter((p) => p !== player);
        if (player.id === room.hostId || room.players.length === 0) {
            this.log(`room ${room.code}: closed (host ${why})`);
            for (const p of room.players) {
                if (p.dropTimer) clearTimeout(p.dropTimer);
                if (p.conn) {
                    this.send(p.conn, { t: 'closed', reason: 'The host left: the match is over.' });
                    this.where.delete(p.conn);
                }
            }
            this.rooms.delete(room.code);
            return;
        }
        this.broadcastRoom(room);
    }

    /** `conn` is starting over (create / join): leave whatever room it was in. */
    private detach(conn: Conn): void {
        const at = this.where.get(conn);
        if (at) this.remove(at.room, at.player, 'left');
    }

    private info(room: Room): RoomInfo {
        return {
            code: room.code, hostId: room.hostId, mode: room.mode, match: room.match,
            players: room.players.map((p) => ({ id: p.id, name: p.name, seat: p.seat, vehicle: p.vehicle, ready: p.ready, connected: !!p.conn })),
        };
    }

    private broadcastRoom(room: Room, except?: Seat): void {
        const msg: ServerMsg = { t: 'room', room: this.info(room) };
        for (const p of room.players) if (p !== except && p.conn) this.send(p.conn, msg);
    }

    private broadcast(room: Room, msg: ServerMsg): void {
        for (const p of room.players) if (p.conn) this.send(p.conn, msg);
    }

    private send(conn: Conn, msg: ServerMsg): void {
        conn.send(JSON.stringify(msg));
    }

    private error(conn: Conn, reason: string): void {
        this.send(conn, { t: 'error', reason });
    }

    private makeCode(): string {
        let code = '';
        for (let i = 0; i < CODE_LENGTH; i++) code += CODE_LETTERS[Math.floor(this.random() * CODE_LETTERS.length)];
        return code;
    }
}

/**
 * The relay's rooms, with no sockets in sight (relay.ts plugs real WebSockets in; the tests use
 * fakes). A room is a 4-letter code, up to MAX_PLAYERS seats and a host. The relay keeps the
 * lobby (names, ready, mode, Start) and passes game messages on; it runs no game logic.
 */
import {
    cleanCode, cleanName, CODE_LENGTH, CODE_LETTERS, HOST_HANDOVER_SECONDS, isGameMode, MAX_MESSAGE_BYTES, MAX_PLAYERS,
    PROTOCOL_VERSION, REJOIN_GRACE_SECONDS, type ClientMsg, type GameMode, type MatchInfo, type RoomInfo, type ServerMsg,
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
    /** Running while the host is disconnected: when it fires, another player takes over. */
    handover: ReturnType<typeof setTimeout> | null;
}

export interface RoomsOptions {
    /** Seconds a dropped player keeps their seat. */
    graceSeconds?: number;
    /** Seconds a dropped host has before someone else becomes host. */
    handoverSeconds?: number;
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
    private handoverMs: number;
    private random: () => number;
    private makeToken: () => string;
    private log: (line: string) => void;

    constructor(o: RoomsOptions = {}) {
        this.graceMs = (o.graceSeconds ?? REJOIN_GRACE_SECONDS) * 1000;
        this.handoverMs = (o.handoverSeconds ?? HOST_HANDOVER_SECONDS) * 1000;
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
                if (room.mode === 'battle' && room.players.length < 2) return this.error(conn, 'A battle needs at least 2 players.');
                room.match = { seed, difficulty, mode: room.mode };
                const sp = msg.spawn;
                if (room.mode === 'coop' && sp && Number.isFinite(sp.x) && Number.isFinite(sp.z)) room.match.spawn = { x: sp.x, z: sp.z };
                this.log(`room ${room.code}: started (${room.mode}, ${room.players.length} players)`);
                this.broadcast(room, { t: 'start', match: room.match });
                return this.broadcastRoom(room);
            }
            case 'end':
                // The battle was won: back to the lobby, everyone un-ready, ready for another.
                if (player.id !== room.hostId || !room.match) return;
                room.match = null;
                for (const p of room.players) p.ready = false;
                this.log(`room ${room.code}: match over`);
                this.broadcast(room, { t: 'end' });
                return this.broadcastRoom(room);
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
        // The host runs the world for everyone: if they don't come back soon, someone else takes it on.
        if (player.id === room.hostId && !room.handover) {
            room.handover = setTimeout(() => {
                room.handover = null;
                const host = room.players.find((p) => p.id === room.hostId);
                if (host && !host.conn) this.newHost(room);
            }, this.handoverMs);
        }
        this.broadcastRoom(room);
    }

    private create(conn: Conn, msg: Extract<ClientMsg, { t: 'create' }>): void {
        if (msg.v !== PROTOCOL_VERSION) return this.error(conn, 'Your game is out of date: reload the page.');
        this.detach(conn);
        const wanted = cleanCode(msg.code);
        let code = wanted && !this.rooms.has(wanted) ? wanted : '';
        while (!code || this.rooms.has(code)) code = this.makeCode();
        const room: Room = { code, hostId: 0, mode: 'coop', players: [], match: null, handover: null };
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
        if (room.match?.mode === 'battle') return this.error(conn, 'A battle is on in that room: join when it\'s over.');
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

    /**
     * Take `player` out. If they were the host, another player becomes host and the world
     * carries on for them; the room closes only when the last player has gone.
     */
    private remove(room: Room, player: Seat, why: string): void {
        if (player.dropTimer) clearTimeout(player.dropTimer);
        if (player.conn) this.where.delete(player.conn);
        room.players = room.players.filter((p) => p !== player);
        if (room.players.length === 0) {
            if (room.handover) clearTimeout(room.handover);
            this.log(`room ${room.code}: closed (last player ${why})`);
            this.rooms.delete(room.code);
            return;
        }
        if (player.id === room.hostId) {
            this.log(`room ${room.code}: host ${why}`);
            this.newHost(room);
            return;
        }
        this.broadcastRoom(room);
    }

    /** Someone else becomes host: the first player still connected (by seat), else the first at all. */
    private newHost(room: Room): void {
        if (room.handover) { clearTimeout(room.handover); room.handover = null; }
        const bySeat = [...room.players].sort((a, b) => a.seat - b.seat);
        const next = bySeat.find((p) => p.conn && p.id !== room.hostId) ?? bySeat.find((p) => p.id !== room.hostId);
        if (!next) return;
        room.hostId = next.id;
        this.log(`room ${room.code}: ${next.name} is the host now`);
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

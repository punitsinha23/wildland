import { NetClient, type NetStatus } from '@/net/NetClient';
import {
    PROTOCOL_VERSION, type GameMode, type GameMsg, type MatchInfo, type PlayerInfo, type RoomInfo, type ServerMsg,
} from '@/net/Protocol';

/** sessionStorage: the room this tab is in, so it survives the reload that Start does. */
const STORE_KEY = 'wildlands.mp';

interface Stored { url: string; code: string; token: string; id: number; match: MatchInfo | null }

/** Where the relay is: `?relay=` in the address, then VITE_RELAY_URL, then this machine on port 8787. */
export function relayUrl(): string {
    const fromQuery = new URLSearchParams(location.search).get('relay');
    if (fromQuery) return fromQuery;
    const fromEnv = import.meta.env.VITE_RELAY_URL as string | undefined;
    if (fromEnv) return fromEnv;
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.hostname || 'localhost'}:8787`;
}

/** `?room=ABCD` in the address (an invite link), or null. */
export function inviteCode(): string | null {
    return new URLSearchParams(location.search).get('room');
}

/** The invite link for `code`: this page with ?room=CODE (and ?relay= if one was given). */
export function inviteLink(code: string): string {
    const u = new URL(location.href);
    u.search = '';
    u.hash = '';
    u.searchParams.set('room', code);
    const relay = new URLSearchParams(location.search).get('relay');
    if (relay) u.searchParams.set('relay', relay);
    return u.toString();
}

/**
 * This player's place in a room: connection, lobby state, and the match once it starts.
 * The lobby screen and the game both talk to the relay through this.
 */
export class NetSession {
    room: RoomInfo | null = null;
    myId = 0;
    match: MatchInfo | null = null;
    onRoom?: (room: RoomInfo) => void;
    /** The server accepted a room creation request (including reopening a saved world). */
    onCreated?: (room: RoomInfo) => void;
    onStart?: (match: MatchInfo) => void;
    /** The match is over (a battle was won): back to the lobby, still in the room. */
    onEnd?: () => void;
    onClosed?: (reason: string) => void;
    onError?: (reason: string) => void;
    onStatus?: (s: NetStatus) => void;
    /** Game messages from other players. */
    readonly gameHandlers = new Set<(from: number, m: GameMsg) => void>();

    private client: NetClient;
    private code = '';
    private token = '';
    /** What to send once connected, when there's no room to rejoin yet (create / join). */
    private pending: (() => void) | null = null;
    private creatingRoom = false;

    constructor(url = relayUrl()) {
        this.client = new NetClient(url);
        this.client.onOpen = () => this.opened();
        this.client.onMessage = (m) => this.received(m);
        this.client.onStatus = (s) => {
            this.onStatus?.(s);
            if (s === 'closed' && this.code) this.closed('Lost connection to the server.');
        };
    }

    /** The session this tab was in before a reload (Start reloads into the match world), or null. */
    static restore(): NetSession | null {
        let s: Stored | null = null;
        try { s = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? 'null') as Stored | null; } catch { /* blocked */ }
        if (!s?.code || !s.token) return null;
        const session = new NetSession(s.url);
        session.code = s.code;
        session.token = s.token;
        session.myId = s.id;
        session.match = s.match;
        session.client.connect();
        return session;
    }

    get status(): NetStatus { return this.client.status; }
    get isHost(): boolean { return !!this.room && this.room.hostId === this.myId; }
    get me(): PlayerInfo | undefined { return this.room?.players.find((p) => p.id === this.myId); }
    get players(): PlayerInfo[] { return this.room?.players ?? []; }

    /** Open a room; `code` asks for that code (used if it's free). */
    create(name: string, vehicle: string, code?: string): void {
        this.creatingRoom = true;
        this.connectThen(() => this.client.send(code ? { t: 'create', v: PROTOCOL_VERSION, name, vehicle, code } : { t: 'create', v: PROTOCOL_VERSION, name, vehicle }));
    }

    join(code: string, name: string, vehicle: string): void {
        this.creatingRoom = false;
        this.connectThen(() => this.client.send({ t: 'join', v: PROTOCOL_VERSION, code, name, vehicle }));
    }

    setReady(ready: boolean): void { this.client.send({ t: 'ready', ready }); }
    setMode(mode: GameMode): void { this.client.send({ t: 'mode', mode }); }
    start(seed: string, difficulty: string, spawn?: { x: number; z: number }): void {
        this.client.send(spawn ? { t: 'start', seed, difficulty, spawn } : { t: 'start', seed, difficulty });
    }
    /** Host: the match is over; everyone back to the lobby. */
    end(): void { this.client.send({ t: 'end' }); }

    /** To everyone else in the room, or only to player `to`. Dropped while reconnecting. */
    send(m: GameMsg, to?: number): void {
        this.client.send(to === undefined ? { t: 'game', m } : { t: 'game', to, m });
    }

    /** Leave the room for good and forget it. */
    leave(): void {
        this.client.send({ t: 'leave' });
        this.forget();
        this.client.close();
    }

    private connectThen(action: () => void): void {
        this.code = this.token = '';
        if (this.client.status === 'open') { action(); return; }
        this.pending = action;
        if (this.client.status === 'closed') this.client.connect();
    }

    private opened(): void {
        if (this.code && this.token) {
            this.client.send({ t: 'rejoin', v: PROTOCOL_VERSION, code: this.code, token: this.token });
        } else if (this.pending) {
            const p = this.pending;
            this.pending = null;
            p();
        }
    }

    private received(m: ServerMsg): void {
        switch (m.t) {
            case 'joined':
                this.myId = m.id;
                this.token = m.token;
                this.code = m.room.code;
                this.room = m.room;
                this.persist();
                this.onRoom?.(m.room);
                if (this.creatingRoom) this.onCreated?.(m.room);
                this.creatingRoom = false;
                return;
            case 'room':
                this.room = m.room;
                this.onRoom?.(m.room);
                return;
            case 'start':
                this.match = m.match;
                this.persist();
                this.onStart?.(m.match);
                return;
            case 'end':
                this.match = null;
                this.persist();
                this.onEnd?.();
                return;
            case 'error':
                this.onError?.(m.reason);
                return;
            case 'closed':
                this.closed(m.reason);
                return;
            case 'game':
                for (const h of this.gameHandlers) h(m.from, m.m);
                return;
        }
    }

    private closed(reason: string): void {
        if (!this.code && !this.room) return;
        this.forget();
        this.client.close();
        this.onClosed?.(reason);
    }

    private forget(): void {
        this.room = null;
        this.match = null;
        this.code = this.token = '';
        try { sessionStorage.removeItem(STORE_KEY); } catch { /* blocked */ }
    }

    private persist(): void {
        const s: Stored = { url: this.client.url, code: this.code, token: this.token, id: this.myId, match: this.match };
        try { sessionStorage.setItem(STORE_KEY, JSON.stringify(s)); } catch { /* blocked: a reload loses the room */ }
    }
}

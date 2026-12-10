import type { ClientMsg, ServerMsg } from '@/net/Protocol';

export type NetStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** Wait before each reconnect attempt (ms); after the last one we give up. Covers REJOIN_GRACE_SECONDS. */
const RETRY_MS = [500, 1000, 2000, 4000, 6000, 8000, 10000, 12000];

/**
 * One WebSocket to the relay, typed both ways. If the connection drops (phone changes network,
 * free server tier waking up) it tries again a few times; `onOpen` fires on every (re)connect so
 * the session can rejoin its room.
 */
export class NetClient {
    readonly url: string;
    onMessage?: (m: ServerMsg) => void;
    onOpen?: () => void;
    onStatus?: (s: NetStatus) => void;
    private ws: WebSocket | null = null;
    private tries = 0;
    private timer = 0;
    private stopped = false;
    private _status: NetStatus = 'closed';

    constructor(url: string) {
        this.url = url;
    }

    get status(): NetStatus { return this._status; }

    connect(): void {
        this.stopped = false;
        clearTimeout(this.timer);
        this.setStatus(this.tries > 0 ? 'reconnecting' : 'connecting');
        let ws: WebSocket;
        try {
            ws = new WebSocket(this.url);
        } catch {
            this.retry();
            return;
        }
        this.ws = ws;
        ws.onopen = () => {
            this.tries = 0;
            this.setStatus('open');
            this.onOpen?.();
        };
        ws.onmessage = (e) => {
            if (typeof e.data !== 'string') return;
            let m: ServerMsg;
            try { m = JSON.parse(e.data) as ServerMsg; } catch { return; }
            this.onMessage?.(m);
        };
        ws.onclose = () => {
            if (this.ws !== ws) return;
            this.ws = null;
            if (!this.stopped) this.retry();
        };
    }

    /** False if it couldn't be sent (not connected right now). */
    send(m: ClientMsg): boolean {
        if (this.ws?.readyState !== WebSocket.OPEN) return false;
        this.ws.send(JSON.stringify(m));
        return true;
    }

    /** Hang up for good (no reconnect). */
    close(): void {
        this.stopped = true;
        clearTimeout(this.timer);
        const ws = this.ws;
        this.ws = null;
        ws?.close();
        this.setStatus('closed');
    }

    private retry(): void {
        if (this.tries >= RETRY_MS.length) {
            this.setStatus('closed');
            return;
        }
        this.setStatus('reconnecting');
        this.timer = window.setTimeout(() => this.connect(), RETRY_MS[this.tries++]);
    }

    private setStatus(s: NetStatus): void {
        if (s === this._status) return;
        this._status = s;
        this.onStatus?.(s);
    }
}

/**
 * Wildlands multiplayer relay: rooms + message forwarding over WebSockets (see MultiplayerPlan.md).
 * The game itself stays a static site; only this small process needs a host that keeps
 * connections open (Render, Fly.io, Railway…, or your own machine for LAN play).
 *
 *   npm run relay            # PORT=8787 by default
 *
 * GET / answers "ok" (health checks); everything else is a WebSocket upgrade.
 */
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { MAX_MESSAGE_BYTES } from '../src/net/Protocol.ts';
import { Rooms, type Conn } from './Rooms.ts';

const PORT = Number(process.env.PORT ?? 8787);
/** Pages allowed to connect (comma separated); empty = any (fine for friends-only play). */
const ORIGINS = (process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const HEARTBEAT_MS = 20_000;

const log = (line: string) => console.log(`${new Date().toISOString()} ${line}`);
const rooms = new Rooms({ log });

const http = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain', 'access-control-allow-origin': '*' });
    res.end(`ok ${rooms.roomCount} rooms\n`);
});

const wss = new WebSocketServer({
    server: http,
    maxPayload: MAX_MESSAGE_BYTES,
    verifyClient: ({ origin }: { origin: string }) => ORIGINS.length === 0 || ORIGINS.includes(origin),
});

const alive = new WeakSet<WebSocket>();

wss.on('connection', (ws) => {
    alive.add(ws);
    const conn: Conn = {
        send: (data) => { if (ws.readyState === ws.OPEN) ws.send(data); },
        close: () => ws.close(4000, 'replaced'),
    };
    ws.on('pong', () => alive.add(ws));
    ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        rooms.message(conn, data.toString());
    });
    ws.on('close', () => rooms.closed(conn));
    ws.on('error', () => ws.terminate());
});

// Phones that lose signal never send a close: ping everyone, drop whoever didn't answer last time.
setInterval(() => {
    for (const ws of wss.clients) {
        if (!alive.has(ws)) { ws.terminate(); continue; }
        alive.delete(ws);
        ws.ping();
    }
}, HEARTBEAT_MS);

http.listen(PORT, () => log(`relay listening on :${PORT}${ORIGINS.length ? ` (origins: ${ORIGINS.join(', ')})` : ''}`));

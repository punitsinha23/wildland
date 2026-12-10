import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Rooms, type Conn } from './Rooms';
import { MAX_PLAYERS, PROTOCOL_VERSION, type ClientMsg, type ServerMsg } from '../src/net/Protocol';

class FakeConn implements Conn {
    inbox: ServerMsg[] = [];
    closedByServer = false;
    send(data: string): void { this.inbox.push(JSON.parse(data) as ServerMsg); }
    close(): void { this.closedByServer = true; }
    last<T extends ServerMsg['t']>(t: T): Extract<ServerMsg, { t: T }> | undefined {
        return [...this.inbox].reverse().find((m) => m.t === t) as Extract<ServerMsg, { t: T }> | undefined;
    }
}

let tokens = 0;
const newRooms = () => new Rooms({ graceSeconds: 10, handoverSeconds: 4, token: () => `tok${++tokens}` });
const say = (rooms: Rooms, c: Conn, m: ClientMsg) => rooms.message(c, JSON.stringify(m));
const v = PROTOCOL_VERSION;

function hostAndGuest() {
    const rooms = newRooms();
    const host = new FakeConn(), guest = new FakeConn();
    say(rooms, host, { t: 'create', v, name: 'Ann', vehicle: 'drifter' });
    const code = host.last('joined')!.room.code;
    say(rooms, guest, { t: 'join', v, code: code.toLowerCase(), name: '  Bob  ', vehicle: 'drifter' });
    return { rooms, host, guest, code };
}

describe('relay rooms', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('creates a room and lets a friend join by code (any case)', () => {
        const { host, guest, code } = hostAndGuest();
        expect(code).toMatch(/^[A-Z]{4}$/);
        const joined = guest.last('joined')!;
        expect(joined.room.players.map((p) => [p.name, p.seat])).toEqual([['Ann', 0], ['Bob', 1]]);
        expect(joined.room.hostId).toBe(host.last('joined')!.id);
        // The host hears about the newcomer.
        expect(host.last('room')!.room.players).toHaveLength(2);
    });

    it('refuses unknown codes, full rooms and old clients', () => {
        const rooms = newRooms();
        const a = new FakeConn();
        say(rooms, a, { t: 'join', v, code: 'ZZZZ', name: 'x', vehicle: '' });
        expect(a.last('error')!.reason).toMatch(/no room/i);
        say(rooms, a, { t: 'create', v: v + 1, name: 'x', vehicle: '' });
        expect(a.last('error')!.reason).toMatch(/out of date/i);

        say(rooms, a, { t: 'create', v, name: 'x', vehicle: '' });
        const code = a.last('joined')!.room.code;
        for (let i = 1; i < MAX_PLAYERS; i++) say(rooms, new FakeConn(), { t: 'join', v, code, name: `p${i}`, vehicle: '' });
        const late = new FakeConn();
        say(rooms, late, { t: 'join', v, code, name: 'late', vehicle: '' });
        expect(late.last('error')!.reason).toMatch(/full/i);
    });

    it('ignores garbage without throwing', () => {
        const rooms = newRooms();
        const a = new FakeConn();
        expect(() => rooms.message(a, 'not json')).not.toThrow();
        expect(() => rooms.message(a, '{"t":"game","m":{"k":"car"}}')).not.toThrow();
        expect(a.last('error')).toBeDefined();
    });

    it('only the host changes the mode and starts; late joiners get a co-op match', () => {
        const { rooms, host, guest, code } = hostAndGuest();
        say(rooms, guest, { t: 'mode', mode: 'battle' });
        say(rooms, guest, { t: 'start', seed: 'nope', difficulty: 'easy' });
        expect(host.last('start')).toBeUndefined();
        expect(host.last('room')!.room.mode).toBe('coop');
        say(rooms, host, { t: 'start', seed: 'pine-1234', difficulty: 'hard', spawn: { x: 1200, z: -40 } });
        const match = { seed: 'pine-1234', difficulty: 'hard', mode: 'coop', spawn: { x: 1200, z: -40 } };
        expect(guest.last('start')!.match).toEqual(match);
        const late = new FakeConn();
        say(rooms, late, { t: 'join', v, code, name: 'Cy', vehicle: '' });
        expect(late.last('start')!.match).toEqual(match);
    });

    it('a battle needs two players, takes no late joiners, and ends back in the lobby', () => {
        const rooms = newRooms();
        const host = new FakeConn();
        say(rooms, host, { t: 'create', v, name: 'Ann', vehicle: '' });
        const code = host.last('joined')!.room.code;
        say(rooms, host, { t: 'mode', mode: 'battle' });
        say(rooms, host, { t: 'start', seed: 's', difficulty: 'medium' });
        expect(host.last('error')!.reason).toMatch(/2 players/);
        const guest = new FakeConn();
        say(rooms, guest, { t: 'join', v, code, name: 'Bob', vehicle: '' });
        say(rooms, guest, { t: 'ready', ready: true });
        say(rooms, host, { t: 'start', seed: 's', difficulty: 'medium', spawn: { x: 1, z: 2 } });
        expect(guest.last('start')!.match).toEqual({ seed: 's', difficulty: 'medium', mode: 'battle' }); // no spawn in battle
        const late = new FakeConn();
        say(rooms, late, { t: 'join', v, code, name: 'Cy', vehicle: '' });
        expect(late.last('error')!.reason).toMatch(/battle is on/);
        say(rooms, guest, { t: 'end' }); // not the host: ignored
        expect(guest.last('end')).toBeUndefined();
        say(rooms, host, { t: 'end' });
        expect(guest.last('end')).toBeDefined();
        const room = guest.last('room')!.room;
        expect(room.match).toBeNull();
        expect(room.players.every((p) => !p.ready)).toBe(true);
    });

    it('forwards game messages to the others, or to one player', () => {
        const { rooms, host, guest, code } = hostAndGuest();
        const third = new FakeConn();
        say(rooms, third, { t: 'join', v, code, name: 'Cy', vehicle: '' });
        const hostId = host.last('joined')!.id, thirdId = third.last('joined')!.id;
        say(rooms, guest, { t: 'game', m: { k: 'car', ts: 1, s: [1, 2, 3] } });
        expect(host.last('game')).toEqual({ t: 'game', from: guest.last('joined')!.id, m: { k: 'car', ts: 1, s: [1, 2, 3] } });
        expect(third.last('game')).toBeDefined();
        expect(guest.last('game')).toBeUndefined(); // not echoed back
        say(rooms, host, { t: 'game', to: thirdId, m: { k: 'env', hour: 12, timeScale: 1, rain: 0 } });
        expect(third.last('game')!.m.k).toBe('env');
        expect(guest.last('game')).toBeUndefined();
        expect(hostId).not.toBe(thirdId);
    });

    it('keeps a dropped seat for the grace period, and a rejoin takes it back', () => {
        const { rooms, host, guest, code } = hostAndGuest();
        const { token, id } = guest.last('joined')!;
        rooms.closed(guest);
        expect(host.last('room')!.room.players.find((p) => p.id === id)!.connected).toBe(false);
        vi.advanceTimersByTime(5000);
        const again = new FakeConn();
        say(rooms, again, { t: 'rejoin', v, code, token });
        expect(again.last('joined')!.id).toBe(id);
        vi.advanceTimersByTime(20000); // the old timer must not remove them now
        expect(host.last('room')!.room.players.find((p) => p.id === id)!.connected).toBe(true);
    });

    it('a dropped guest who never comes back is removed', () => {
        const { rooms, host, guest } = hostAndGuest();
        rooms.closed(guest);
        vi.advanceTimersByTime(11000);
        expect(host.last('room')!.room.players).toHaveLength(1);
    });

    it('when the host leaves, a friend becomes host and the room carries on', () => {
        const { rooms, host, guest, code } = hostAndGuest();
        say(rooms, host, { t: 'start', seed: 'w', difficulty: 'medium' });
        say(rooms, host, { t: 'leave' });
        expect(guest.last('closed')).toBeUndefined();
        const room = guest.last('room')!.room;
        expect(room.hostId).toBe(guest.last('joined')!.id);
        expect(room.players).toHaveLength(1);
        expect(room.match).not.toBeNull();
        // The old host can come back in with the code (as a guest).
        const back = new FakeConn();
        say(rooms, back, { t: 'join', v, code, name: 'Ann', vehicle: '' });
        expect(back.last('start')).toBeDefined();
        expect(back.last('joined')!.room.hostId).toBe(guest.last('joined')!.id);
        // The room only closes when the last player has gone.
        say(rooms, guest, { t: 'leave' });
        say(rooms, back, { t: 'leave' });
        expect(rooms.roomCount).toBe(0);
    });

    it('a saved world opens again under the code it was played under, if that code is free', () => {
        const rooms = newRooms();
        const a = new FakeConn();
        say(rooms, a, { t: 'create', v, name: 'Ann', vehicle: '', code: 'wxyz' });
        expect(a.last('joined')!.room.code).toBe('WXYZ');
        const b = new FakeConn();
        say(rooms, b, { t: 'create', v, name: 'Bob', vehicle: '', code: 'WXYZ' }); // taken: a new code
        expect(b.last('joined')!.room.code).toMatch(/^[A-Z]{4}$/);
        expect(b.last('joined')!.room.code).not.toBe('WXYZ');
    });

    it('a host who drops and does not come back soon hands over to a friend', () => {
        const { rooms, host, guest } = hostAndGuest();
        const guestId = guest.last('joined')!.id;
        rooms.closed(host);
        vi.advanceTimersByTime(3000);
        expect(guest.last('room')!.room.hostId).not.toBe(guestId);
        vi.advanceTimersByTime(2000);
        expect(guest.last('room')!.room.hostId).toBe(guestId);
        expect(guest.last('closed')).toBeUndefined();
    });

    it('the host reloading (Start reloads every page) does not close the room', () => {
        const { rooms, host, guest, code } = hostAndGuest();
        const { token } = host.last('joined')!;
        rooms.closed(host);
        vi.advanceTimersByTime(3000);
        const back = new FakeConn();
        say(rooms, back, { t: 'rejoin', v, code, token });
        expect(back.last('joined')).toBeDefined();
        expect(guest.last('closed')).toBeUndefined();
    });
});

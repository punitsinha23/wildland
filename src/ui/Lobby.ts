import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { vehicleDef } from '@/config/Vehicles';
import { inviteLink, type NetSession } from '@/net/NetSession';
import type { NetStatus } from '@/net/NetClient';
import {
    CODE_LENGTH, GAME_MODES, MAX_PLAYERS, MODE_INFO, NAME_MAX, PLAYER_COLORS, type RoomInfo,
} from '@/net/Protocol';

export interface LobbyDeps {
    /** The relay session (made on first use). */
    session: () => NetSession;
    name: () => string;
    setName: (name: string) => void;
    /** Equipped vehicle id, sent to the others so they see your car. */
    vehicle: () => string;
    /** Host only: the world seed and difficulty to start with (from the main menu). */
    seed: () => string;
    difficulty: () => string;
}

/**
 * Multiplayer lobby (MultiplayerPlan.md MP0): pick a name, create a room or join one by code,
 * see who's in, get ready; the host picks the mode and starts. Starting is handled by App
 * (it reloads everyone into the same world).
 */
export class Lobby extends Layer {
    private deps: LobbyDeps;
    private onBack: () => void = () => {};
    private nameInput: HTMLInputElement;
    private codeInput: HTMLInputElement;
    private status = h('div', { class: 'hint lobby-status', role: 'status' });
    private joinView: HTMLElement;
    private roomView = h('div', { class: 'stack lobby-room' });
    private busy = false;

    constructor(deps: LobbyDeps) {
        super('lobby dim');
        this.deps = deps;
        this.nameInput = h('input', { type: 'text', maxlength: NAME_MAX, spellcheck: false, placeholder: 'Your name', 'aria-label': 'Your name' });
        this.nameInput.addEventListener('change', () => deps.setName(this.nameInput.value.trim()));
        this.codeInput = h('input', {
            type: 'text', maxlength: CODE_LENGTH, spellcheck: false, autocapitalize: 'characters', autocomplete: 'off',
            placeholder: 'CODE', 'aria-label': 'Room code', class: 'code-input',
        });
        this.codeInput.addEventListener('input', () => { this.codeInput.value = this.codeInput.value.toUpperCase().replace(/[^A-Z]/g, ''); });
        this.codeInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.join(); });

        this.joinView = h('div', { class: 'stack' },
            h('div', { class: 'label' }, 'Your name'),
            this.nameInput,
            h('button', { class: 'btn primary wide', onclick: () => this.create() }, icon('play'), 'Create a room'),
            h('div', { class: 'label' }, 'Or join a friend'),
            h('div', { class: 'seed-row' }, this.codeInput, h('button', { class: 'btn', onclick: () => this.join() }, 'Join')),
            h('div', { class: 'hint' }, `Up to ${MAX_PLAYERS} players. Everyone needs the same game version.`),
        );
        this.el.append(h('div', { class: 'menu-wrap' },
            h('div', { class: 'panel lobby-panel' },
                h('h2', {}, 'Play with friends'),
                this.joinView,
                this.roomView,
                this.status,
                h('button', { class: 'btn wide small lobby-back', onclick: () => this.back() }, 'Back'),
            ),
        ));
    }

    /** Show the lobby; `code` (from an invite link) is filled in, ready to join. */
    open(onBack: () => void, code?: string | null): void {
        this.onBack = onBack;
        const s = this.deps.session();
        this.nameInput.value = this.deps.name();
        if (code) this.codeInput.value = code.toUpperCase().slice(0, CODE_LENGTH);
        this.setStatus('');
        if (s.room) this.renderRoom(s.room);
        else this.showJoin();
        this.show();
        (code ? this.codeInput : this.nameInput).focus();
    }

    /** The room changed (someone joined, got ready, the mode changed…). */
    roomChanged(room: RoomInfo): void {
        this.busy = false;
        if (this.visible) this.renderRoom(room);
    }

    /** The relay refused something (wrong code, room full…). */
    error(reason: string): void {
        this.busy = false;
        this.setStatus(reason, true);
    }

    statusChanged(st: NetStatus): void {
        if (st === 'connecting') this.setStatus('Connecting… (a sleeping server can take a few seconds)');
        else if (st === 'reconnecting') this.setStatus('Connection lost, trying again…', true);
        else if (st === 'closed' && this.busy) { this.busy = false; this.setStatus('Could not reach the multiplayer server.', true); }
        else if (st === 'open') this.setStatus('');
    }

    /** The room closed (host left, connection lost): back to the join form with the reason. */
    roomClosed(reason: string): void {
        this.busy = false;
        this.showJoin();
        this.setStatus(reason, true);
    }

    private create(): void {
        if (this.busy) return;
        this.busy = true;
        this.deps.setName(this.nameInput.value.trim());
        this.setStatus('Creating a room…');
        this.deps.session().create(this.nameInput.value, this.deps.vehicle());
    }

    private join(): void {
        if (this.busy) return;
        const code = this.codeInput.value.trim().toUpperCase();
        if (code.length !== CODE_LENGTH) { this.setStatus(`Room codes have ${CODE_LENGTH} letters.`, true); return; }
        this.busy = true;
        this.deps.setName(this.nameInput.value.trim());
        this.setStatus('Joining…');
        this.deps.session().join(code, this.nameInput.value, this.deps.vehicle());
    }

    private back(): void {
        const s = this.deps.session();
        if (s.room) s.leave();
        this.busy = false;
        this.hide();
        this.onBack();
    }

    private showJoin(): void {
        this.joinView.hidden = false;
        this.roomView.hidden = true;
    }

    private renderRoom(room: RoomInfo): void {
        const s = this.deps.session();
        const host = s.isHost, me = s.me;
        this.joinView.hidden = true;
        this.roomView.hidden = false;
        const link = inviteLink(room.code);
        const others = room.players.filter((p) => p.id !== room.hostId);
        const waiting = others.filter((p) => !p.ready || !p.connected).length;

        const share = h('button', { class: 'btn small', onclick: async () => {
            try {
                if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Wildlands', text: `Join my Wildlands room ${room.code}`, url: link });
                else { await navigator.clipboard.writeText(link); share.textContent = 'Copied!'; }
            } catch { /* cancelled or blocked: the link is on screen */ }
        } }, 'Copy invite link');

        const modes = h('div', { class: 'mode-row', role: 'group', 'aria-label': 'Game mode' },
            ...GAME_MODES.map((m) => h('button', {
                class: 'btn small', 'aria-pressed': String(room.mode === m), disabled: !host,
                onclick: () => s.setMode(m),
            }, MODE_INFO[m].name)));

        const players = h('ul', { class: 'lobby-players' }, ...room.players.map((p) => {
            const vehicleName = vehicleDef(p.vehicle).name;
            const state = !p.connected ? 'reconnecting…' : p.id === room.hostId ? 'host' : p.ready ? 'ready' : 'not ready';
            return h('li', { class: p.ready || p.id === room.hostId ? 'ready' : '' },
                h('span', { class: 'dot', style: `background:${PLAYER_COLORS[p.seat % PLAYER_COLORS.length]}` }),
                h('span', { class: 'pname' }, p.name, p.id === s.myId ? ' (you)' : ''),
                h('span', { class: 'hint' }, vehicleName),
                h('span', { class: 'pstate' }, state));
        }));

        const action = host
            ? h('button', {
                class: 'btn primary wide', disabled: waiting > 0,
                onclick: () => s.start(this.deps.seed(), this.deps.difficulty()),
            }, icon('play'), waiting > 0 ? `Waiting for ${waiting} ${waiting === 1 ? 'player' : 'players'}` : 'Start')
            : h('button', { class: `btn primary wide`, onclick: () => s.setReady(!me?.ready) },
                me?.ready ? 'Ready ✓ (tap to cancel)' : 'I\'m ready');

        // Two columns on a short landscape phone (who's in | mode + start), one column otherwise.
        this.roomView.replaceChildren(
            h('div', { class: 'stack lobby-col' },
                h('div', { class: 'label' }, 'Room code'),
                h('div', { class: 'room-code-row' }, h('span', { class: 'room-code' }, room.code), share),
                h('div', { class: 'label' }, `Players ${room.players.length}/${MAX_PLAYERS}`),
                players),
            h('div', { class: 'stack lobby-col' },
                h('div', { class: 'label' }, 'Mode'),
                modes,
                h('div', { class: 'hint' }, MODE_INFO[room.mode].hint, host ? '' : ' The host picks the mode.'),
                host ? h('div', { class: 'hint lobby-world' }, 'World: your seed and difficulty from the main menu.') : '',
                action),
        );
    }

    private setStatus(text: string, error = false): void {
        this.status.textContent = text;
        this.status.hidden = !text;
        this.status.classList.toggle('error', error);
    }
}

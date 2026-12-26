import { confirmButton, h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { formatDistance, formatTime, type RunStats } from '@/gameplay/run/RunStats';

export interface PauseActions {
    resume: () => void;
    /** Save the run as it is now (one slot). */
    save: () => void;
    settings: () => void;
    /** "How to play": what every key does. */
    tutorial: () => void;
    restart: () => void;
    quit: () => void;
    /** A saved game exists for this run (restarting would throw it away). */
    hasSave: () => boolean;
    /** The player has coins collected since the last save (quitting or restarting loses them). */
    hasUnsaved: () => boolean;
}

/** Esc menu. The game behind it is frozen (physics, clock and sound). */
export class PauseMenu extends Layer {
    /** "Medium · Day 1". */
    private where = h('p', { class: 'pause-where' });
    private stats = h('div', { class: 'stats' });
    /** It came up or went away (badges wait while it's up). */
    onToggle: (up: boolean) => void = () => {};
    private status = h('p', { class: 'save-status' });
    private saveBtn: HTMLButtonElement;
    private saveTimer = 0;
    private quitLabel = h('span', {}, 'Quit to menu');
    private saveLabel = h('span', {}, 'Save game');
    /** Hidden in a match: a restart would reset the shared world (and the clock) for everyone. */
    private restartBtn: HTMLElement;

    constructor(a: PauseActions) {
        super('pause dim');
        this.saveBtn = h('button', { class: 'btn wide', onclick: a.save }, icon('save'), this.saveLabel);
        this.restartBtn = confirmButton('btn wide', [icon('flip'), 'Restart run'], 'Tap again: lose this run', () => a.hasSave() || a.hasUnsaved(), a.restart);
        this.el.append(h('div', { class: 'panel pause-panel' },
            h('header', { class: 'pause-head' }, h('h2', {}, 'Paused'), this.where),
            h('div', { class: 'stack' },
                h('button', { class: 'btn primary wide', onclick: a.resume }, icon('play'), 'Resume'),
                this.saveBtn,
                h('button', { class: 'btn wide', onclick: a.settings }, icon('gear'), 'Settings'),
                h('button', { class: 'btn wide', onclick: a.tutorial }, icon('keyboard'), 'How to play'),
                this.restartBtn,
                confirmButton('btn wide pause-quit', [icon('door'), this.quitLabel], 'Tap again: lose unsaved coins', a.hasUnsaved, a.quit),
            ),
            h('section', { class: 'pause-run', 'aria-label': 'This run' }, h('h3', {}, 'This run'), this.stats),
            this.status,
        ));
    }

    /**
     * `saveBlocked`: zombies are chasing, so no saving this time. `multiplayer`: no saving at all
     * (coins are banked when you leave), and the world doesn't stop for the others.
     */
    open(run: RunStats, where: string, saveStatus: string, saveBlocked: boolean, multiplayer = false, coop = false): void {
        const stat = (symbol: IconName, value: string, label: string) => h('div', { class: 'stat' }, icon(symbol), h('b', {}, value), h('span', {}, label));
        this.where.textContent = where;
        this.stats.replaceChildren(
            stat('sun', formatTime(run.time), 'Survived'),
            stat('moon', String(run.nights), run.nights === 1 ? 'Night' : 'Nights'),
            stat('skull', String(run.kills), 'Zombies'),
            stat('scope', String(run.headshots), 'Headshots'),
            stat('road', formatDistance(run.distance), 'Driven'),
            stat('coin', String(run.coins), 'Coins'));
        // A co-op world can be saved to carry on later; a battle can't.
        this.saveBtn.hidden = multiplayer && !coop;
        this.saveLabel.textContent = multiplayer ? 'Save this world' : 'Save game';
        this.restartBtn.hidden = multiplayer;
        this.quitLabel.textContent = multiplayer ? 'Leave the match' : 'Quit to menu';
        this.saveBtn.disabled = saveBlocked;
        this.setSaveStatus(saveStatus, saveBlocked);
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }

    override show(): void { super.show(); this.onToggle(true); }
    override hide(): void { super.hide(); this.onToggle(false); }

    /** "Saved just now" / "Not saved — quitting loses this run". */
    setSaveStatus(text: string, isError = false): void {
        this.status.textContent = text;
        this.status.classList.toggle('error', isError);
    }

    /** Brief "Saved" tick on the button (plus coins banked now, if any). */
    flashSaved(bankedNow = 0): void {
        clearTimeout(this.saveTimer);
        const label = bankedNow > 0 ? `Saved · +${bankedNow} coins` : 'Saved';
        this.saveBtn.replaceChildren(icon('save'), label);
        this.saveBtn.classList.remove('save-failed');
        this.saveBtn.classList.add('saved');
        this.saveTimer = window.setTimeout(() => {
            this.saveBtn.replaceChildren(icon('save'), this.saveLabel); // keep the live label ('Save this world' in co-op)
            this.saveBtn.classList.remove('saved');
        }, bankedNow > 0 ? 1800 : 1500);
    }

    /** Brief error state when browser storage rejects the save. */
    flashSaveFailed(): void {
        clearTimeout(this.saveTimer);
        this.saveBtn.replaceChildren(icon('save'), 'Save failed');
        this.saveBtn.classList.remove('saved');
        this.saveBtn.classList.add('save-failed');
        this.setSaveStatus('Could not save — browser storage is blocked or full.', true);
        this.saveTimer = window.setTimeout(() => {
            this.saveBtn.replaceChildren(icon('save'), this.saveLabel);
            this.saveBtn.classList.remove('save-failed');
        }, 2000);
    }
}

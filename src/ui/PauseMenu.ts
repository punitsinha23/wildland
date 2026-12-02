import { confirmButton, h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { controlsCard } from '@/ui/ControlsCard';
import type { Bindings } from '@/input/InputManager';

export interface PauseActions {
    resume: () => void;
    /** Save the run as it is now (one slot). */
    save: () => void;
    settings: () => void;
    restart: () => void;
    quit: () => void;
    /** A saved game exists for this run (restarting would throw it away). */
    hasSave: () => boolean;
    /** A saved game exists and the player earned coins since the last save (quitting discards them). */
    hasUnsaved: () => boolean;
}

/** Esc menu. The game behind it is frozen (physics, clock and sound). */
export class PauseMenu extends Layer {
    private side = h('div', { class: 'pause-side' });
    private status = h('p', { class: 'save-status' });
    private saveBtn: HTMLButtonElement;
    private saveTimer = 0;

    constructor(a: PauseActions) {
        super('pause dim');
        this.saveBtn = h('button', { class: 'btn wide', onclick: a.save }, icon('save'), 'Save game');
        this.el.append(h('div', { class: 'menu-wrap' },
            h('div', { class: 'panel' },
                h('h2', {}, 'Paused'),
                h('div', { class: 'stack' },
                    h('button', { class: 'btn primary wide', onclick: a.resume }, 'Resume'),
                    this.saveBtn,
                    h('button', { class: 'btn wide', onclick: a.settings }, 'Settings'),
                    confirmButton('btn wide', ['Restart run'], 'Tap again: lose the saved game', a.hasSave, a.restart),
                    confirmButton('btn wide', ['Quit to menu'], 'Tap again: discard unsaved progress', a.hasUnsaved, a.quit),
                ),
                this.status,
            ),
            this.side,
        ));
    }

    open(bindings: Bindings, saveStatus: string): void {
        this.side.replaceChildren(controlsCard(bindings));
        this.setSaveStatus(saveStatus);
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }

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
            this.saveBtn.replaceChildren(icon('save'), 'Save game');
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
            this.saveBtn.replaceChildren(icon('save'), 'Save game');
            this.saveBtn.classList.remove('save-failed');
        }, 2000);
    }
}

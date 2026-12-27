import { EMOTES, type EmoteId } from '@/onfoot/Emotes';
import { h } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { isTouchDevice } from '@/input/InputManager';

/** The row of emotes to pick from, over the game: by number on a keyboard, by touch on a phone. It goes away by itself. */
export class EmoteMenu {
    private el: HTMLElement;
    private left = 0;

    constructor(pick: (id: EmoteId) => void) {
        const touch = isTouchDevice();
        this.el = h('div', { class: 'emotes', role: 'menu', 'aria-label': 'Emotes' }, ...EMOTES.map((e, i) =>
            h('button', {
                class: 'emote', type: 'button', role: 'menuitem', tabindex: '-1',
                onpointerdown: (ev) => { ev.preventDefault(); ev.stopPropagation(); this.close(); pick(e.id); },
            }, touch ? null : h('kbd', {}, String(i + 1)), icon(e.icon), h('span', {}, e.name))));
        this.el.hidden = true;
        document.body.append(this.el);
    }

    get open(): boolean { return !this.el.hidden; }

    toggle(): void {
        this.el.hidden = !this.el.hidden;
        this.left = 7;
    }

    close(): void { this.el.hidden = true; }

    /** Per frame. */
    update(dt: number): void { if (this.open && (this.left -= dt) <= 0) this.close(); }
}

import { h, Layer } from '@/ui/dom';
import { controlsCard } from '@/ui/ControlsCard';
import type { Bindings } from '@/input/InputManager';

export interface PauseActions {
    resume: () => void;
    settings: () => void;
    restart: () => void;
    quit: () => void;
}

/** Esc menu. The game behind it is frozen (physics, clock and sound). */
export class PauseMenu extends Layer {
    private side = h('div', { class: 'pause-side' });

    constructor(a: PauseActions) {
        super('pause dim');
        this.el.append(h('div', { class: 'menu-wrap' },
            h('div', { class: 'panel' },
                h('h2', {}, 'Paused'),
                h('div', { class: 'stack' },
                    h('button', { class: 'btn primary wide', onclick: a.resume }, 'Resume'),
                    h('button', { class: 'btn wide', onclick: a.settings }, 'Settings'),
                    h('button', { class: 'btn wide', onclick: a.restart }, 'Restart run'),
                    h('button', { class: 'btn wide', onclick: a.quit }, 'Quit to menu'),
                ),
            ),
            this.side,
        ));
    }

    open(bindings: Bindings): void {
        this.side.replaceChildren(controlsCard(bindings));
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }
}

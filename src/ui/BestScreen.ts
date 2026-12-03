import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { formatDistance, formatTime } from '@/gameplay/RunStats';
import type { Progress } from '@/gameplay/Progression';

/** Personal records saved between runs. */
export class BestScreen extends Layer {
    private onClose: () => void = () => {};
    private stats = h('div', { class: 'stats best-stats' });

    constructor() {
        super('best-screen dim');
        this.el.append(h('div', { class: 'panel best-panel' },
            h('h2', {}, icon('trophy'), 'Your Best'),
            this.stats,
            h('div', { class: 'settings-footer' }, h('span'), h('button', { class: 'btn', onclick: () => this.close() }, 'Back')),
        ));
    }

    open(progress: Progress, onClose: () => void): void {
        this.onClose = onClose;
        const b = progress.best;
        const stat = (value: string, label: string) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
        this.stats.replaceChildren(
            stat(formatDistance(b.distance), 'Distance'),
            stat(formatTime(b.time), 'Survived'),
            stat(String(b.nights), b.nights === 1 ? 'Night' : 'Nights'),
            stat(String(b.kills), 'Zombies'),
            stat(String(b.coins), 'Coins in one run'),
            stat(String(progress.runs), 'Runs'),
        );
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn')?.focus();
    }

    close(): void {
        this.hide();
        this.onClose();
    }
}

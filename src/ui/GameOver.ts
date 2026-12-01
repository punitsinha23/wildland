import { h, Layer } from '@/ui/dom';
import { formatDistance, formatTime, type RunStats } from '@/gameplay/RunStats';

/** End-of-run screen: why it ended, the run's numbers, and what to do next. */
export class GameOverScreen extends Layer {
    private reason = h('p', { class: 'reason' });
    private stats = h('div', { class: 'stats' });

    constructor(onRestart: () => void, onMenu: () => void) {
        super('game-over dim');
        this.el.append(h('div', { class: 'panel' },
            h('h2', {}, 'Run over'),
            this.reason,
            this.stats,
            h('div', { class: 'stack' },
                h('button', { class: 'btn primary wide', onclick: onRestart }, 'Try again'),
                h('button', { class: 'btn wide', onclick: onMenu }, 'Main menu'),
            ),
        ));
    }

    open(reason: string, s: RunStats): void {
        this.reason.textContent = reason;
        const stat = (value: string, label: string) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
        this.stats.replaceChildren(
            stat(formatDistance(s.distance), 'Distance'),
            stat(formatTime(s.time), 'Survived'),
            stat(String(s.nights), s.nights === 1 ? 'Night' : 'Nights'),
            stat(String(s.kills), 'Zombies'),
            stat(String(s.coins), 'Coins'),
        );
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }
}

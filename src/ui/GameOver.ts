import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { formatDistance, formatTime, type RunStats } from '@/gameplay/RunStats';
import type { BestKey } from '@/gameplay/Progression';

/** What the run was worth: coins banked, the bank total and any personal bests broken. */
export interface RunResult { bank: number; added: number; records: BestKey[]; savedOk?: boolean }

/** End-of-run screen: why it ended, the run's numbers, and what to do next. */
export class GameOverScreen extends Layer {
    private reason = h('p', { class: 'reason' });
    private stats = h('div', { class: 'stats' });
    private earned = h('p', { class: 'earned' });

    constructor(onRestart: () => void, onGarage: () => void, onMenu: () => void) {
        super('game-over dim');
        this.el.append(h('div', { class: 'panel' },
            h('h2', {}, 'Run over'),
            this.reason,
            this.stats,
            this.earned,
            h('div', { class: 'stack' },
                h('button', { class: 'btn primary wide', onclick: onRestart }, 'Try again'),
                h('button', { class: 'btn wide', onclick: onGarage }, icon('garage'), 'Garage'),
                h('button', { class: 'btn wide', onclick: onMenu }, 'Main menu'),
            ),
        ));
    }

    open(reason: string, s: RunStats, result: RunResult): void {
        this.reason.textContent = reason;
        const best = new Set(result.records);
        const stat = (key: BestKey | null, value: string, label: string) => h('div', { class: `stat${key && best.has(key) ? ' record' : ''}` },
            h('b', {}, value), h('span', {}, label), ...(key && best.has(key) ? [h('em', {}, 'New best!')] : []));
        this.stats.replaceChildren(
            stat('distance', formatDistance(s.distance), 'Distance'),
            stat('time', formatTime(s.time), 'Survived'),
            stat('nights', String(s.nights), s.nights === 1 ? 'Night' : 'Nights'),
            stat('kills', String(s.kills), 'Zombies'),
            stat('coins', String(s.coins), 'Coins'),
        );
        const earlier = Math.max(0, s.coins - result.added);
        const summary = result.savedOk === false
            ? `Could not save to browser storage · ${result.bank} in the bank`
            : earlier > 0 && result.added > 0
                ? `+${result.added} banked (+${earlier} saved earlier) · ${result.bank} in the bank`
                : earlier > 0 && result.added === 0
                    ? `All ${s.coins} coins already in bank · ${result.bank} in the bank`
                    : `+${result.added} banked · ${result.bank} in the bank`;
        this.earned.replaceChildren(icon('coin'), summary);
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }
}

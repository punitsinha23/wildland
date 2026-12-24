import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { formatDistance, formatTime, type RunStats } from '@/gameplay/run/RunStats';
import type { BestKey } from '@/gameplay/career/Progression';

/** What the run was worth: coins kept (saved) and lost (not), the bank total and any personal bests broken. */
export interface RunResult { bank: number; kept: number; lost: number; records: BestKey[]; savedOk?: boolean; /** Why there was no coming back. */ note?: string }

/** End-of-run screen: why it ended, the run's numbers, and what to do next. */
export class GameOverScreen extends Layer {
    private reason = h('p', { class: 'reason' });
    private note = h('p', { class: 'hint' });
    private stats = h('div', { class: 'stats' });
    private earned = h('p', { class: 'earned' });

    constructor(onRestart: () => void, onGarage: () => void, onMenu: () => void) {
        super('game-over dim');
        this.el.append(h('div', { class: 'panel' },
            h('h2', {}, 'Run over'),
            this.reason,
            this.note,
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
        this.note.textContent = result.note ?? '';
        this.note.hidden = !result.note;
        const best = new Set(result.records);
        const stat = (key: BestKey | null, value: string, label: string) => h('div', { class: `stat${key && best.has(key) ? ' record' : ''}` },
            h('b', {}, value), h('span', {}, label), ...(key && best.has(key) ? [h('em', {}, 'New best!')] : []));
        this.stats.replaceChildren(
            stat('distance', formatDistance(s.distance), 'Distance'),
            stat('time', formatTime(s.time), 'Survived'),
            stat('nights', String(s.nights), s.nights === 1 ? 'Night' : 'Nights'),
            stat('kills', String(s.kills), 'Zombies'),
            stat(null, String(s.rivals), s.rivals === 1 ? 'Rival' : 'Rivals'),
            stat('coins', String(s.coins), 'Coins'),
        );
        const n = (c: number) => `${c} ${c === 1 ? 'coin' : 'coins'}`;
        const parts = result.savedOk === false ? ['Could not save to browser storage']
            : [result.kept > 0 && `${n(result.kept)} saved`, result.lost > 0 && `${n(result.lost)} lost (not saved)`];
        const summary = [...parts, `${result.bank} in the bank`].filter(Boolean).join(' · ');
        this.earned.replaceChildren(icon('coin'), summary);
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }
}

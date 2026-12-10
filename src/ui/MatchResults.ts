import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';

export interface Standing { id: number; name: string; color: string; me: boolean }

/** End of a battle: who won, everyone's place, the prize, and where to go next. */
export class MatchResults extends Layer {
    private title = h('h2', {});
    private sub = h('p', { class: 'reason' });
    private list = h('ol', { class: 'standings' });
    private earned = h('p', { class: 'earned' });

    constructor(onLobby: () => void, onLeave: () => void) {
        super('match-results dim');
        this.el.append(h('div', { class: 'menu-wrap' },
            h('div', { class: 'panel results-panel' },
                this.title,
                this.sub,
                this.list,
                this.earned,
                h('div', { class: 'stack' },
                    h('button', { class: 'btn primary wide', onclick: onLobby }, icon('play'), 'Back to the lobby'),
                    h('button', { class: 'btn wide', onclick: onLeave }, 'Leave the room'),
                ),
            ),
        ));
    }

    open(standings: Standing[], won: boolean, prize: number, bank: number): void {
        const winner = standings[0];
        this.title.textContent = won ? 'You win!' : `${winner?.name ?? 'Nobody'} wins`;
        this.sub.textContent = won ? 'Last one driving. The wilds are yours.' : 'Better luck next battle.';
        const place = (i: number) => ['1st', '2nd', '3rd', '4th'][i] ?? `${i + 1}th`;
        this.list.replaceChildren(...standings.map((s, i) => {
            const name = h('b', {}, s.name, s.me ? ' (you)' : '');
            name.style.color = s.color;
            return h('li', { class: i === 0 ? 'winner' : '' }, h('span', { class: 'place' }, place(i)), name);
        }));
        this.earned.replaceChildren(icon('coin'), `${prize > 0 ? `+${prize} for the win · ` : ''}${bank} in the bank`);
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }
}

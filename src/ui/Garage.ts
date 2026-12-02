import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { Upgrades, type UpgradeId } from '@/config/UpgradeConfig';
import { nextCost, upgradeLevel, type Progress } from '@/gameplay/Progression';
import { formatDistance, formatTime } from '@/gameplay/RunStats';

/**
 * Garage (M8): spend banked coins on upgrades between runs, and see your personal bests.
 * Opens from the main menu and the game-over screen. Buying goes through `onBuy`, which
 * owns the rules (Progression.buyUpgrade) and saving; this screen only shows the state.
 */
export class Garage extends Layer {
    private bank = h('span', { class: 'bank-amount' });
    private cards = h('div', { class: 'garage-cards' });
    private records = h('div', { class: 'garage-records' });
    private footerHint = h('span', { class: 'hint' }, 'Coins from every run go to the bank. Upgrades last for good.');
    private progress: Progress | null = null;
    private onBuy: (id: UpgradeId) => void;
    private onClose: () => void = () => {};

    constructor(onBuy: (id: UpgradeId) => void) {
        super('garage dim');
        this.onBuy = onBuy;
        this.el.append(h('div', { class: 'panel garage-panel' },
            h('div', { class: 'garage-head' },
                h('h2', {}, 'Garage'),
                h('div', { class: 'bank', title: 'Coins in the bank' }, icon('coin'), this.bank)),
            h('div', { class: 'panel-scroll' },
                this.cards,
                h('h3', { class: 'garage-sub' }, icon('trophy'), 'Personal bests'),
                this.records),
            h('div', { class: 'settings-footer' },
                this.footerHint,
                h('button', { class: 'btn', onclick: () => this.close() }, 'Back')),
        ));
    }

    open(progress: Progress, onClose: () => void): void {
        this.progress = progress;
        this.onClose = onClose;
        this.setError(null);
        this.render();
        this.show();
        this.el.querySelector<HTMLButtonElement>('.upgrade-buy:not([disabled])')?.focus({ preventScroll: true });
    }

    close(): void {
        this.hide();
        this.onClose();
    }

    /** Show a storage error in the footer, or restore the normal hint when null. */
    setError(msg: string | null): void {
        this.footerHint.textContent = msg ?? 'Coins from every run go to the bank. Upgrades last for good.';
        this.footerHint.classList.toggle('garage-error', msg !== null);
    }

    /** Redraw from the current progress (or a freshly loaded one). */
    render(progress?: Progress): void {
        if (progress) this.progress = progress;
        const p = this.progress;
        if (!p) return;
        this.bank.textContent = String(p.bank);
        this.cards.replaceChildren(...Upgrades.map((u) => {
            const level = upgradeLevel(p, u.id);
            const cost = nextCost(p, u);
            const pips = h('div', { class: 'pips', 'aria-label': `Level ${level} of ${u.costs.length}` },
                ...u.costs.map((_, i) => h('span', { class: i < level ? 'pip on' : 'pip' })));
            const buy = cost === null
                ? h('button', { class: 'btn small upgrade-buy maxed', disabled: true }, 'Maxed')
                : h('button', {
                    class: 'btn small upgrade-buy', disabled: p.bank < cost,
                    'aria-label': `Upgrade ${u.name} for ${cost} coins`,
                    onclick: () => this.onBuy(u.id),
                }, h('span', { class: 'buy-word' }, 'Upgrade'), h('span', { class: 'cost' }, icon('coin'), String(cost)));
            return h('div', { class: `upgrade-card${cost === null ? ' maxed' : ''}` },
                h('div', { class: 'upgrade-top' }, h('div', { class: 'upgrade-icon' }, icon(u.icon)),
                    h('div', {}, h('div', { class: 'upgrade-name' }, u.name), pips)),
                h('p', { class: 'upgrade-blurb' }, u.blurb),
                h('p', { class: 'upgrade-effect' }, `Each level: ${u.perLevel}`),
                buy);
        }));
        const b = p.best;
        const rec = (value: string, label: string) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
        this.records.replaceChildren(
            rec(formatDistance(b.distance), 'Distance'),
            rec(formatTime(b.time), 'Survived'),
            rec(String(b.nights), 'Nights'),
            rec(String(b.kills), 'Zombies'),
            rec(String(b.coins), 'Most coins'),
            rec(String(p.runs), 'Runs'),
        );
    }
}

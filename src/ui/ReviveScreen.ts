import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import type { ReviveOffer } from '@/gameplay/revive/Revive';

/** You were probably still shooting or steering: the buttons take no presses for this long (ms). */
const GRACE = 800;

const coins = (n: number) => `${n.toLocaleString('en')} ${n === 1 ? 'coin' : 'coins'}`;

/** You died: pay to come back, or end the run (alone) / leave the match (co-op). */
export class ReviveScreen extends Layer {
    private reason = h('p', { class: 'reason' });
    private have = h('p', { class: 'earned' });
    private note = h('p', { class: 'hint', role: 'status' });
    private pay = h('button', { class: 'btn primary wide', onclick: () => this.press(() => this.onPay()) });
    private end = h('button', { class: 'btn wide', onclick: () => this.press(() => this.onEnd()) });
    private panel: HTMLDivElement;
    private openedAt = 0;
    private coop = false;

    private onPay: () => void;
    private onEnd: () => void;

    constructor(onPay: () => void, onEnd: () => void) {
        super('revive game-over');
        this.onPay = onPay;
        this.onEnd = onEnd;
        this.panel = h('div', { class: 'panel', tabindex: '-1' },
            h('h2', {}, 'You died'), this.reason, this.have, h('div', { class: 'stack' }, this.pay, this.end), this.note);
        this.el.append(this.panel);
    }

    private press(action: () => void): void {
        if (performance.now() - this.openedAt >= GRACE) action();
    }

    open(reason: string, offer: ReviveOffer, coop: boolean): void {
        this.coop = coop;
        this.reason.textContent = reason;
        this.end.textContent = coop ? 'Leave match' : 'End run';
        this.update(offer);
        this.openedAt = performance.now();
        this.show();
        this.panel.focus(); // not a button: a key still held down must not spend coins
    }

    /** The coins can still change (co-op goes on while you lie there). */
    update(offer: ReviveOffer): void {
        const text = `Come back: ${coins(offer.price)}`;
        if (this.pay.textContent !== text) this.pay.replaceChildren(icon('coin'), text);
        this.pay.disabled = offer.missing > 0;
        this.have.replaceChildren(icon('coin'), `You have ${coins(offer.coins)}`);
        this.note.textContent = offer.missing > 0
            ? `You need ${coins(offer.missing)} more to come back.${this.coop ? ' The match goes on without you.' : ''}`
            : `You keep your kills, nights and weapons. Next time it costs ${coins(offer.next)}.`;
    }

    failed(): void { this.note.textContent = 'Could not save the payment: browser storage is blocked or full.'; }
}

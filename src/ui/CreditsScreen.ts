import { h, Layer } from '@/ui/dom';
import { Credits } from '@/config/Credits';

/** Who made the models, music and sounds (CC-BY assets require this). */
export class CreditsScreen extends Layer {
    private onClose: () => void = () => {};

    constructor() {
        super('credits dim');
        const rows = Credits.map((c) => h('tr', {},
            h('td', { class: 'what' }, c.what),
            h('td', {},
                c.url ? h('a', { href: c.url, target: '_blank', rel: 'noopener' }, `“${c.title}”`) : `“${c.title}”`,
                ' by ', c.author ?? h('em', { class: 'hint' }, 'author to be credited'),
                h('div', { class: 'hint' }, c.licence))));
        this.el.append(h('div', { class: 'panel' },
            h('h2', {}, 'Credits'),
            h('p', { class: 'hint' }, 'Wildlands is built with three.js and Rapier. Third-party assets:'),
            h('table', { class: 'credits-table' }, ...rows),
            h('div', { class: 'settings-footer' }, h('span'), h('button', { class: 'btn', onclick: () => this.close() }, 'Back')),
        ));
    }

    open(onClose: () => void): void {
        this.onClose = onClose;
        this.show();
    }

    close(): void {
        this.hide();
        this.onClose();
    }
}

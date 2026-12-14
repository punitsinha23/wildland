import { h, Layer } from '@/ui/dom';

/** Shown while models load and the first chunks around the spawn point are built. */
export class LoadingScreen extends Layer {
    private fill = h('div');
    private status = h('div', { class: 'status' }, 'Loading…');

    constructor() {
        super('loading');
        this.el.append(
            h('img', { class: 'logo-img', src: '/images/logo.webp', alt: 'Wildlands', width: 1200, height: 397 }),
            h('div', { class: 'bar' }, this.fill),
            this.status,
        );
    }

    set(progress: number, text: string): void {
        this.fill.style.width = `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%`;
        if (this.status.textContent !== text) this.status.textContent = text;
    }
}

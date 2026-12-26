import type { Badge } from '@/config/Badges';
import { badgeArt } from '@/ui/BadgeArt';
import { h } from '@/ui/dom';

/**
 * The big badge that comes up when you earn one, over whatever is on the screen (the game, the
 * garage, game over). One at a time; each waits until its picture is loaded and `hold` says go.
 */
export class BadgePopup {
    readonly el = h('div', { class: 'award', role: 'status' });
    private queue: { badge: Badge; caption: string; art: HTMLElement | null }[] = [];
    private busy = false;
    private retry = 0;
    private showing: Animation | null = null;
    private hold: () => boolean;
    private onShow: (badge: Badge) => void;

    constructor(hold: () => boolean, onShow: (badge: Badge) => void) {
        this.hold = hold;
        this.onShow = onShow;
        document.body.append(this.el);
    }

    /** Show a badge, with an optional line under it. */
    add(badge: Badge, caption = ''): void {
        const item = { badge, caption, art: null as HTMLElement | null };
        this.queue.push(item);
        const art = badgeArt(badge);
        const ready = (el: HTMLElement) => { item.art = el; this.next(); };
        if (!(art instanceof HTMLImageElement)) { ready(art); return; }
        // A picture that won't load: the plain plate with its name instead.
        art.decode().then(() => ready(art), () => ready(badgeArt({ ...badge, shape: undefined })));
    }

    /** Out of the way of the pause menu, and back where it was afterwards. */
    freeze(on: boolean): void {
        this.el.style.visibility = on ? 'hidden' : '';
        if (on) this.showing?.pause(); else this.showing?.play();
    }

    /** Forget those still to come. */
    clear(): void { this.queue.length = 0; }

    private next(): void {
        const item = this.queue[0];
        if (this.busy || !item?.art) return;
        if (this.hold()) {
            clearTimeout(this.retry);
            this.retry = window.setTimeout(() => this.next(), 200);
            return;
        }
        this.queue.shift();
        this.busy = true;
        this.el.replaceChildren(item.art, item.caption ? h('span', {}, item.caption) : '');
        const show = this.el.animate([
            { opacity: 0, transform: 'translate(-50%, -50%) scale(1.5)' },
            { opacity: 1, transform: 'translate(-50%, -50%) scale(0.97)', offset: 0.07, easing: 'ease-out' },
            { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.11 },
            { opacity: 1, transform: 'translate(-50%, -50%) scale(1)', offset: 0.88 },
            { opacity: 0, transform: 'translate(-50%, -58%) scale(0.97)' },
        ], { duration: 4200 });
        this.showing = show;
        this.onShow(item.badge);
        const done = () => { this.busy = false; this.showing = null; this.next(); };
        show.finished.then(done, done);
    }
}

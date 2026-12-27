import { h, Layer } from '@/ui/dom';
import { isTouchDevice } from '@/input/InputManager';

/** Told in the dark before the title, the first time only. */
const LINES = ['They came after dark.', 'You are what\'s left.'];
/** Seconds each line has (as `in-line` in menu.css), and until the way in shows under the title. */
const LINE_TIME = 2.7, READY_AT = 2.7;

export interface IntroHooks {
    /** They're on their way in: let the menu come up. */
    leave: () => void;
    /** It's gone. */
    done: () => void;
}

/**
 * The opening: black, a line or two, then the menu's painting fades up between film bars, the logo
 * hits, and "Press any key" waits. The menu is already there underneath with its bars hidden, so
 * leaving is one movement. A press never has to wait: in the dark it goes to the title, there it goes in.
 */
export class Intro extends Layer {
    private readonly line = h('p', { class: 'in-line' });
    private step: 'off' | 'lines' | 'title' | 'out' = 'off';
    private timers: number[] = [];
    private hooks: IntroHooks | null = null;
    private waiting: (() => void)[] = [];

    constructor() {
        super('intro');
        this.el.append(
            h('div', { class: 'in-black' }), h('div', { class: 'in-vignette' }),
            h('div', { class: 'in-bar top' }), h('div', { class: 'in-bar bottom' }),
            this.line,
            h('div', { class: 'in-title' },
                h('div', { class: 'in-glow' }),
                h('img', { class: 'in-logo', src: `${import.meta.env.BASE_URL}images/logo.webp`, alt: 'Wildlands', width: 1200, height: 397, draggable: 'false' }),
                h('div', { class: 'in-rule' }),
                h('p', { class: 'in-tag' }, 'The ', h('em', {}, 'end'), ' is just the beginning')),
            h('div', { class: 'in-flash' }),
            h('p', { class: 'in-start' }, isTouchDevice() ? 'Tap to start' : 'Press any key'));
        this.el.addEventListener('click', () => this.press());
        // Before the menu underneath hears it (its Play button must not go off).
        addEventListener('keydown', (e) => {
            if (!this.visible || e.ctrlKey || e.metaKey || e.altKey || /^F\d+$/.test(e.key)) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            if (!e.repeat) this.press();
        }, true);
    }

    /** `story`: with the lines in the dark. */
    play(story: boolean, hooks: IntroHooks): void {
        this.hooks = hooks;
        this.show();
        (document.activeElement as HTMLElement | null)?.blur();
        const begin = () => {
            // A phone held upright sees "turn your phone": wait for it.
            const cover = document.getElementById('rotate-cover');
            if (cover && getComputedStyle(cover).display !== 'none') { this.after(0.3, begin); return; }
            if (story) this.tell(0); else this.title();
        };
        begin();
    }

    /**
     * Resolves when nothing on the screen is moving that heavy work would make stutter: at once in the dark
     * and once the title stands; while it lands, or on the way in, when that's over.
     */
    get still(): Promise<void> {
        const moving = this.step === 'out' || (this.step === 'title' && !this.el.classList.contains('ready'));
        return moving ? new Promise((done) => this.waiting.push(done)) : Promise.resolve();
    }
    private settle(): void { this.waiting.splice(0).forEach((done) => done()); }

    private after(seconds: number, fn: () => void): void { this.timers.push(window.setTimeout(fn, seconds * 1000)); }
    private clear(): void { this.timers.forEach(clearTimeout); this.timers = []; }

    private tell(i: number): void {
        if (i === LINES.length) { this.title(); return; }
        this.step = 'lines';
        this.line.textContent = LINES[i];
        this.line.classList.remove('on');
        void this.line.offsetWidth; // start its animation again
        this.line.classList.add('on');
        this.after(LINE_TIME, () => this.tell(i + 1));
    }

    private title(): void {
        this.clear();
        this.step = 'title';
        this.line.classList.remove('on');
        this.el.classList.add('title');
        this.after(READY_AT, () => { this.el.classList.add('ready'); this.settle(); });
    }

    private press(): void {
        if (this.step === 'lines') this.title();
        else if (this.step === 'title') {
            this.clear();
            this.step = 'out';
            this.el.classList.add('out');
            this.hooks?.leave();
            this.after(0.9, () => { this.hide(); this.step = 'off'; this.settle(); this.hooks?.done(); });
        }
    }
}

import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { controlsCard } from '@/ui/ControlsCard';
import { fullscreenButton } from '@/ui/Screen';
import type { Bindings } from '@/input/InputManager';

/**
 * Title menu, drawn over the live game world (the car parked behind it): Play, seed,
 * Settings, and how to play. Play fades it away and you're driving.
 */
export class MainMenu extends Layer {
    private seed: HTMLInputElement;
    private side = h('div', { class: 'menu-controls' });
    private status = h('div', { class: 'hint menu-status' });
    private fadeTimer = 0;
    private onPlay: (seed: string) => void;

    constructor(initialSeed: string, onPlay: (seed: string) => void, onSettings: () => void, onCredits: () => void, onGuide: () => void) {
        super('main-menu');
        this.onPlay = onPlay;
        this.seed = h('input', { type: 'text', value: initialSeed, maxlength: 32, spellcheck: false, 'aria-label': 'World seed' });
        this.seed.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.play(); });
        const dice = h('button', { class: 'btn small', title: 'Random world', 'aria-label': 'Random world', onclick: () => { this.seed.value = randomSeed(); } }, icon('dice'));

        this.el.append(h('div', { class: 'menu-wrap' },
            // Head (title + Play) and body (seed + other buttons): stacked normally, side by
            // side on a landscape phone so everything fits without scrolling.
            h('div', { class: 'panel menu-panel' },
                h('div', { class: 'menu-head' },
                    h('h1', { class: 'title' }, 'WILD', h('span', {}, 'LANDS')),
                    h('p', { class: 'tagline' }, 'Drive the wilderness. Scavenge fuel. Survive the dead.'),
                    h('button', { class: 'btn primary wide', onclick: () => this.play() }, icon('play'), 'Play')),
                h('div', { class: 'stack menu-body' },
                    h('div', { class: 'label' }, 'World seed'),
                    h('div', { class: 'seed-row' }, this.seed, dice),
                    h('div', { class: 'hint' }, 'Same seed, same world. Share it with friends.'),
                    h('div', { class: 'menu-gap' }),
                    h('button', { class: 'btn wide', onclick: onSettings }, icon('gear'), 'Settings'),
                    h('button', { class: 'btn wide', onclick: onGuide }, icon('skull'), 'How to survive'),
                    h('button', { class: 'btn wide small', onclick: onCredits }, 'Credits'),
                    this.status,
                ),
            ),
        ), this.side, fullscreenButton('menu-fullscreen') ?? '');
    }

    /** Show with an up-to-date controls card. */
    open(bindings: Bindings): void {
        this.side.replaceChildren(controlsCard(bindings));
        clearTimeout(this.fadeTimer);
        this.el.classList.remove('leaving');
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }

    /** Small line under the buttons ("Preparing the world…"); empty hides it. */
    setStatus(text: string): void {
        this.status.textContent = text;
        this.status.hidden = !text;
    }

    /** Fade out (the world behind sharpens), then hide. */
    override hide(): void {
        if (!this.visible) return;
        this.el.classList.add('leaving');
        clearTimeout(this.fadeTimer);
        this.fadeTimer = window.setTimeout(() => { super.hide(); this.el.classList.remove('leaving'); }, 450);
    }

    private play(): void {
        const seed = this.seed.value.trim() || randomSeed();
        this.seed.value = seed;
        this.onPlay(seed);
    }
}

/** Short readable seed like "ridge-4821". */
export function randomSeed(): string {
    const words = ['ridge', 'pine', 'canyon', 'ember', 'hollow', 'dust', 'timber', 'raven', 'mesa', 'fog'];
    return `${words[Math.floor(Math.random() * words.length)]}-${Math.floor(1000 + Math.random() * 9000)}`;
}

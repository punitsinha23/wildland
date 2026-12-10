import { confirmButton, h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { controlsCard } from '@/ui/ControlsCard';
import { fullscreenButton } from '@/ui/Screen';
import { APP_VERSION } from '@/config/Version';
import { GameplayConfig } from '@/config/GameplayConfig';
import { DIFFICULTY_LEVELS, type DifficultyLevel } from '@/gameplay/Difficulty';
import type { Bindings } from '@/input/InputManager';

/**
 * Title menu, drawn over the live game world (the car parked behind it): Play, seed,
 * Settings, and how to play. Play fades it away and you're driving.
 */
export class MainMenu extends Layer {
    private seed: HTMLInputElement;
    private side = h('div', { class: 'menu-controls' });
    private status = h('div', { class: 'hint menu-status' });
    private bankAmount = h('span');
    /** The equipped vehicle's name, next to the Garage button's coins. */
    private equippedName = h('span', { class: 'equipped-name' });
    /** The saved run, described ("2 nights survived · …"), or null. */
    private saved: string | null = null;
    private continueInfo = h('span', { class: 'continue-info' });
    private continueBtn: HTMLButtonElement;
    private playLabel = h('span', {}, 'Play');
    private playBtn: HTMLButtonElement;
    private difficultyRow = h('div', { class: 'difficulty-row', role: 'group', 'aria-label': 'Difficulty' });
    private difficultyHint = h('div', { class: 'hint' });
    private fadeTimer = 0;
    private onPlay: (seed: string) => void;

    constructor(initialSeed: string, onPlay: (seed: string) => void, onContinue: () => void, onGarage: () => void,
        onSettings: () => void, onBest: () => void, onGuide: () => void, onFriends: () => void) {
        super('main-menu');
        this.onPlay = onPlay;
        this.seed = h('input', { type: 'text', value: initialSeed, maxlength: 32, spellcheck: false, 'aria-label': 'World seed' });
        this.seed.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.play(); });
        this.continueBtn = h('button', { class: 'btn primary wide continue-btn', onclick: onContinue },
            icon('play'), h('span', { class: 'continue-text' }, h('span', {}, 'Continue'), this.continueInfo));
        this.continueBtn.hidden = true;
        // With a saved run, a new one would replace it: ask for a second tap first.
        this.playBtn = confirmButton('btn primary wide', [icon('play'), this.playLabel], 'Tap again: start over (the saved run is lost)',
            () => this.saved !== null, () => this.play());
        const dice = h('button', { class: 'btn small', title: 'Random world', 'aria-label': 'Random world', onclick: () => { this.seed.value = randomSeed(); } }, icon('dice'));

        this.el.append(h('div', { class: 'menu-wrap' },
            // Head (title + Play) and body (seed + other buttons): stacked normally, side by
            // side on a landscape phone so everything fits without scrolling.
            h('div', { class: 'panel menu-panel' },
                h('div', { class: 'menu-head' },
                    h('h1', { class: 'title' }, 'WILD', h('span', {}, 'LANDS')),
                    h('p', { class: 'tagline' }, 'Drive the wilderness. Scavenge fuel. Survive the dead.'),
                    this.continueBtn,
                    this.playBtn),
                h('div', { class: 'stack menu-body' },
                    h('div', { class: 'label' }, 'Difficulty'),
                    this.difficultyRow,
                    this.difficultyHint,
                    h('div', { class: 'label' }, 'World seed'),
                    h('div', { class: 'seed-row' }, this.seed, dice),
                    h('div', { class: 'hint' }, 'Same seed, same world. Share it with friends.'),
                    h('div', { class: 'menu-gap' }),
                    h('button', { class: 'btn wide', onclick: onFriends }, icon('car'), 'Play with friends'),
                    h('button', { class: 'btn wide garage-btn', onclick: onGarage }, icon('garage'), 'Garage',
                        this.equippedName,
                        h('span', { class: 'bank-chip', title: 'Coins in the bank' }, icon('coin'), this.bankAmount)),
                    h('button', { class: 'btn wide', onclick: onSettings }, icon('gear'), 'Settings'),
                    h('button', { class: 'btn wide', onclick: onGuide }, icon('skull'), 'How to survive'),
                    h('button', { class: 'btn wide small', onclick: onBest }, icon('trophy'), 'Your Best'),
                    this.status,
                    h('div', { class: 'development-notice' }, 'In development — bugs may occur.'),
                    h('div', { class: 'menu-version' }, `v${APP_VERSION}`),
                ),
            ),
        ), this.side, fullscreenButton('menu-fullscreen') ?? '');
    }

    /** The seed in the box (the host's world for a multiplayer match); a random one if it's empty. */
    get seedValue(): string {
        if (!this.seed.value.trim()) this.seed.value = randomSeed();
        return this.seed.value.trim();
    }

    /** Show with an up-to-date controls card. */
    open(bindings: Bindings): void {
        this.side.replaceChildren(controlsCard(bindings));
        clearTimeout(this.fadeTimer);
        this.el.classList.remove('leaving');
        this.show();
        this.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus();
    }

    /** Show Continue for a saved run (`description`), or hide it (null). Play becomes "New run". */
    setSaved(description: string | null): void {
        this.saved = description;
        this.continueBtn.hidden = description === null;
        this.continueInfo.textContent = description ?? '';
        this.playLabel.textContent = description === null ? 'Play' : 'New run';
        this.playBtn.classList.toggle('primary', description === null);
    }

    /** The difficulty buttons: which one is picked, and what to do when another is. */
    setDifficulty(level: DifficultyLevel, onPick: (level: DifficultyLevel) => void): void {
        const levels = GameplayConfig.difficultyLevels;
        const buttons = DIFFICULTY_LEVELS.map((d) => h('button', { class: `btn small ${d}`, onclick: () => { select(d); onPick(d); } }, levels[d].name));
        const select = (picked: DifficultyLevel) => {
            DIFFICULTY_LEVELS.forEach((d, i) => buttons[i].setAttribute('aria-pressed', String(d === picked)));
            this.difficultyHint.textContent = levels[picked].hint;
        };
        this.difficultyRow.replaceChildren(...buttons);
        select(level);
    }

    /** Coins in the bank, shown on the Garage button. */
    setBank(coins: number): void {
        this.bankAmount.textContent = String(coins);
    }

    /** The car the next run starts in, shown on the Garage button. */
    setEquipped(name: string): void {
        this.equippedName.textContent = name;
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

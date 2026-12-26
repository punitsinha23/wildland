import { confirmButton, h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { fullscreenButton, homeScreenButton } from '@/ui/Screen';
import { APP_VERSION } from '@/config/Version';
import { GameplayConfig } from '@/config/GameplayConfig';
import { DIFFICULTY_LEVELS, type DifficultyLevel } from '@/gameplay/run/Difficulty';
import type { Bindings } from '@/input/InputManager';
import { MenuBackdrop } from '@/ui/MenuBackdrop';
import '@/ui/menu.css';

/** What's new, on the card at the right of the title screen. */
const NEWS = {
    title: 'Survival update',
    lines: ['Leave the car: first person, pistol and M4', 'Colonies to search, cars to find', 'Your car breaks for good. You don\'t.'],
};

/** The line along the bottom when nothing else needs saying. */
const AMBIENT = 'A new horde is approaching…';

/**
 * Title screen: key art behind (public/images/menu-bg.webp) with drifting fog, the logo, a column
 * of menu bars on the left (Continue / New game, Multiplayer, Garage, How to survive, Settings,
 * Your best) and the next run's difficulty and seed under them. Coins top right, what's new on
 * the right, a status line at the bottom. Play fades it away and you're driving.
 */
export class MainMenu extends Layer {
    private seed: HTMLInputElement;
    private ticker = h('span', { class: 'mm-ticker-text' }, AMBIENT);
    private tickerEl = h('div', { class: 'mm-ticker', role: 'status' }, icon('warning'), this.ticker);
    private bankAmount = h('span');
    /** The equipped vehicle's name, on the Garage bar. */
    private equippedName = h('span', { class: 'mm-sub' });
    /** The saved run, described ("2 nights survived · …"), or null. */
    private saved: string | null = null;
    private continueInfo = h('span', { class: 'mm-sub' });
    private continueBtn: HTMLButtonElement;
    private playIcon = h('span', { class: 'mm-play-icon' }, icon('play'));
    private playLabel = h('span', { class: 'mm-label' }, 'New game');
    private playBtn: HTMLButtonElement;
    private difficultyRow = h('div', { class: 'mm-difficulty', role: 'group', 'aria-label': 'Difficulty' });
    private difficultyHint = h('div', { class: 'mm-hint' });
    private fadeTimer = 0;
    private onPlay: (seed: string) => void;
    private readonly backdrop: MenuBackdrop;

    constructor(initialSeed: string, onPlay: (seed: string) => void, onContinue: () => void, onGarage: () => void,
        onSettings: () => void, onBest: () => void, onGuide: () => void, onTutorial: () => void, onFriends: () => void) {
        super('main-menu');
        this.el.classList.add('mm');
        // The painting comes alive in WebGL; the CSS picture stays underneath until it's ready (or if it fails).
        this.backdrop = new MenuBackdrop((ok) => this.el.classList.toggle('gl', ok));
        new MutationObserver(() => { if (this.el.hidden) this.backdrop.stop(); else this.backdrop.start(); })
            .observe(this.el, { attributes: true, attributeFilter: ['hidden'] });
        this.onPlay = onPlay;
        this.seed = h('input', { type: 'text', value: initialSeed, maxlength: 32, spellcheck: false, 'aria-label': 'World seed' });
        this.seed.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.play(); });

        const bar = (name: IconName, label: string | HTMLElement, onclick: () => void, extra?: HTMLElement) =>
            h('button', { class: 'mm-item', onclick }, icon(name), typeof label === 'string' ? h('span', { class: 'mm-label' }, label) : label, extra ?? '');
        this.continueBtn = h('button', { class: 'mm-item primary', onclick: onContinue }, icon('play'),
            h('span', { class: 'mm-text' }, h('span', { class: 'mm-label' }, 'Continue'), this.continueInfo));
        this.continueBtn.hidden = true;
        // With a saved run, a new one would replace it: ask for a second tap first.
        this.playBtn = confirmButton('mm-item primary', [this.playIcon, this.playLabel], 'Tap again: start over (the saved run is lost)',
            () => this.saved !== null, () => this.play());
        const dice = h('button', { class: 'mm-dice', title: 'Random world', 'aria-label': 'Random world', onclick: () => { this.seed.value = randomSeed(); } }, icon('dice'));

        this.el.append(
            h('div', { class: 'mm-art', 'aria-hidden': 'true' }),
            h('div', { class: 'mm-fog', 'aria-hidden': 'true' }),
            this.backdrop.canvas,
            h('div', { class: 'mm-shade', 'aria-hidden': 'true' }),
            h('div', { class: 'mm-left' },
                h('header', { class: 'mm-brand' },
                    h('h1', { class: 'mm-logo' }, h('img', { src: '/images/logo.webp', alt: 'Wildlands', width: 1200, height: 397, draggable: 'false' })),
                    h('p', { class: 'mm-tagline' }, 'Survive', h('i', {}, '•'), 'Fight', h('i', {}, '•'), 'Stay alive')),
                h('nav', { class: 'mm-list' },
                    this.continueBtn,
                    this.playBtn,
                    bar('people', 'Multiplayer', onFriends),
                    bar('garage', h('span', { class: 'mm-text' }, h('span', { class: 'mm-label' }, 'Garage'), this.equippedName), onGarage),
                    bar('keyboard', 'How to play', onTutorial),
                    bar('book', 'How to survive', onGuide),
                    bar('gear', 'Settings', onSettings),
                    bar('trophy', 'Your best', onBest)),
                h('section', { class: 'mm-options', 'aria-label': 'Next run' },
                    h('div', { class: 'mm-options-row' },
                        h('span', { class: 'mm-caption' }, 'Difficulty'), this.difficultyRow),
                    this.difficultyHint,
                    h('div', { class: 'mm-options-row' },
                        h('span', { class: 'mm-caption' }, 'World'), h('div', { class: 'mm-seed' }, this.seed, dice)),
                    h('div', { class: 'mm-hint' }, 'Same seed, same world. Share it with friends.'))),
            h('div', { class: 'mm-top' },
                h('div', { class: 'mm-bank', title: 'Coins in the bank' }, icon('coin'), this.bankAmount),
                fullscreenButton('mm-fullscreen') ?? homeScreenButton('mm-fullscreen') ?? ''),
            h('aside', { class: 'mm-news' },
                h('h2', {}, NEWS.title),
                h('ul', {}, ...NEWS.lines.map((l) => h('li', {}, l))),
                h('button', { class: 'mm-news-btn', onclick: onGuide }, 'How to survive', h('span', { 'aria-hidden': 'true' }, ' →'))),
            this.tickerEl,
            h('div', { class: 'mm-slogan', 'aria-hidden': 'true' }, h('span', {}, 'The ', h('em', {}, 'end'), ' is just the'), h('strong', {}, 'Beginning')),
            h('div', { class: 'mm-foot' }, `In development — bugs may occur · v${APP_VERSION}`),
        );
    }

    /** The seed in the box (the host's world for a multiplayer match); a random one if it's empty. */
    get seedValue(): string {
        if (!this.seed.value.trim()) this.seed.value = randomSeed();
        return this.seed.value.trim();
    }

    /** True while the menu fills the screen (not hidden, not fading out): nothing behind it shows. */
    get coversScreen(): boolean { return this.visible && !this.el.classList.contains('leaving'); }

    /** Show the menu. (The controls are in "How to play".) */
    open(_bindings: Bindings): void {
        clearTimeout(this.fadeTimer);
        this.el.classList.remove('leaving');
        this.show();
        this.focus();
    }

    focus(): void { this.el.querySelector<HTMLButtonElement>('.mm-item.primary:not([hidden])')?.focus(); }

    /** Only the painting, while the opening (Intro) plays over it. */
    wait(): void { this.el.classList.add('waiting'); }

    /** The opening is over: logo, bars and cards slide in. */
    enter(): void {
        this.el.classList.remove('waiting');
        this.el.classList.add('entering');
        window.setTimeout(() => this.el.classList.remove('entering'), 1700);
    }

    /** Show Continue for a saved run (`description`), or hide it (null). The other bar becomes "New game". */
    setSaved(description: string | null): void {
        this.saved = description;
        this.continueBtn.hidden = description === null;
        this.continueInfo.textContent = description ?? '';
        this.playIcon.replaceChildren(icon(description === null ? 'play' : 'plus'));
        this.playLabel.textContent = description === null ? 'Play' : 'New game';
        this.playBtn.classList.toggle('primary', description === null);
    }

    /** The difficulty buttons: which one is picked, and what to do when another is. */
    setDifficulty(level: DifficultyLevel, onPick: (level: DifficultyLevel) => void): void {
        const levels = GameplayConfig.difficultyLevels;
        const buttons = DIFFICULTY_LEVELS.map((d) => h('button', { class: `mm-chip ${d}`, onclick: () => { select(d); onPick(d); } }, levels[d].name));
        const select = (picked: DifficultyLevel) => {
            DIFFICULTY_LEVELS.forEach((d, i) => buttons[i].setAttribute('aria-pressed', String(d === picked)));
            this.difficultyHint.textContent = levels[picked].hint;
        };
        this.difficultyRow.replaceChildren(...buttons);
        select(level);
    }

    /** Coins in the bank, top right. */
    setBank(coins: number): void {
        this.bankAmount.textContent = coins.toLocaleString('en-US');
    }

    /** The car the next run starts in, under "Garage". */
    setEquipped(name: string): void {
        this.equippedName.textContent = name;
    }

    /** The line at the bottom ("Preparing the world…"); empty puts back the ambient line. */
    setStatus(text: string): void {
        this.ticker.textContent = text || AMBIENT;
        this.tickerEl.classList.toggle('busy', !!text);
    }

    /** Fade out (the world behind appears), then hide. */
    override hide(): void {
        if (!this.visible) return;
        this.el.classList.add('leaving');
        clearTimeout(this.fadeTimer);
        this.fadeTimer = window.setTimeout(() => { super.hide(); this.el.classList.remove('leaving'); }, 650);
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

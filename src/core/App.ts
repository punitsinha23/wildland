import { installRotateCover, isPortraitPhone, onPortrait } from '@/ui/Screen';
import type * as THREE from 'three';
import { Game } from '@/core/Game';
import { InputManager, resolveBindings } from '@/input/InputManager';
import type { AudioManager } from '@/audio/AudioManager';
import type { VegetationAsset } from '@/world/VegetationAssets';
import type { ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import type { ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { Props } from '@/gameplay/Props';
import { loadSettings, saveSettings, type PlayerSettings } from '@/config/Settings';
import { MainMenu } from '@/ui/MainMenu';
import { LoadingScreen } from '@/ui/LoadingScreen';
import { PauseMenu } from '@/ui/PauseMenu';
import { SettingsMenu } from '@/ui/SettingsMenu';
import { GameOverScreen } from '@/ui/GameOver';
import { CreditsScreen } from '@/ui/CreditsScreen';
import { GuideScreen } from '@/ui/GuideScreen';
import { keyLabel } from '@/input/InputManager';

export interface Assets {
    vehicleModel?: THREE.Group;
    vegetationAssets?: VegetationAsset[];
    zombieAssets?: Partial<Record<ZombieType, ZombieAsset>>;
    props?: Props;
}

/** Longest we wait for terrain before letting the player in anyway (slow machines). */
const MAX_LOAD_SECONDS = 20;
/** sessionStorage flag: after a reload for a new seed, go straight into the game. */
const AUTOPLAY = 'wildlands.autoplay';

/**
 * The game's screens and how you move between them:
 *
 *   menu ──Play──▶ (loading) ──▶ playing ⇄ paused (Esc)
 *    ▲                 ▲            │
 *    └────Quit─────────┴──Restart── gameOver
 *
 * The main menu is not a separate screen: the world is built right away with the saved
 * seed and lives behind the menu (car parked, camera circling). Play just hides the menu.
 *
 * A different seed means a different world. Rather than tearing one world down (workers,
 * physics, GPU buffers) we save the seed and reload the page, which starts straight into
 * the new world (the AUTOPLAY flag skips the menu).
 */
export class App {
    private settings: PlayerSettings = loadSettings();
    private input = new InputManager();
    private audio?: AudioManager;
    private assets: Promise<Assets>;
    private game?: Game;
    /** Play was clicked before the world existed: start as soon as it does. */
    private pendingPlay = false;

    private mainMenu: MainMenu;
    private loading = new LoadingScreen();
    private pauseMenu: PauseMenu;
    private settingsMenu: SettingsMenu;
    private gameOver: GameOverScreen;
    private credits = new CreditsScreen();
    private guide = new GuideScreen();

    constructor(assets: Promise<Assets>, audio?: AudioManager) {
        this.assets = assets;
        this.audio = audio;
        this.mainMenu = new MainMenu(this.settings.seed, (seed) => void this.play(seed), () => this.openSettings(), () => this.credits.open(() => {}),
            () => this.guide.open(this.input.bindings, false, () => {}));
        this.pauseMenu = new PauseMenu({
            resume: () => this.resume(),
            settings: () => this.openSettings(),
            restart: () => this.restart(),
            quit: () => this.toMenu(),
        });
        this.settingsMenu = new SettingsMenu(this.settings, this.input, () => this.applySettings());
        this.gameOver = new GameOverScreen(() => this.restart(), () => this.toMenu());
        this.applySettings();

        // Registered after InputManager's listener, which swallows keys while a rebind is waiting.
        addEventListener('keydown', (e) => {
            if (e.repeat || !this.input.bindings.pause.includes(e.code)) return;
            const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
            if (typing && e.code !== 'Escape') return;
            this.onPauseKey();
        });
        // Phones play in landscape only: a cover blocks everything while upright, and turning
        // the phone upright mid-run pauses.
        installRotateCover();
        onPortrait(() => this.pause());
        // Alt-tab / switching browser tabs pauses the game.
        document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
        addEventListener('blur', () => this.pause());

        let autoplay = false;
        try { autoplay = sessionStorage.getItem(AUTOPLAY) === '1'; sessionStorage.removeItem(AUTOPLAY); } catch { /* blocked */ }
        if (autoplay) {
            this.pendingPlay = true;
            this.loading.set(0.05, 'Loading truck, trees and sounds…');
            this.loading.show();
        } else {
            this.mainMenu.open(this.input.bindings);
            this.mainMenu.setStatus('Preparing the world…');
        }
        void this.createWorld();
    }

    /** Build the game world (with the saved seed) as soon as the models and physics are loaded. */
    private async createWorld(): Promise<void> {
        try {
            const assets = await this.assets;
            if (this.pendingPlay) this.loading.set(0.25, 'Building the world…');
            await nextPaint(); // let the screen draw before the heavy synchronous world setup
            this.game = new Game({ seed: this.settings.seed, settings: this.settings, input: this.input, audio: this.audio, ...assets });
            this.game.hud.onPause = () => this.pause();
        } catch (err) {
            console.error(err);
            const msg = `Couldn't start the game: ${err instanceof Error ? err.message : String(err)}. Try reloading the page.`;
            this.loading.set(0, msg);
            this.mainMenu.setStatus(msg);
            return;
        }
        this.game.events.on('runOver', ({ reason }) => this.gameOver.open(reason, this.game!.stats));
        this.game.setState('menu');
        this.game.start();
        document.body.classList.add('world-ready'); // fades the menu backdrop from solid to see-through
        this.mainMenu.setStatus('');
        if (this.pendingPlay) {
            this.pendingPlay = false;
            this.enter();
        }
    }

    /** Settings changed (menu, keys): save and push them everywhere. */
    private applySettings(): void {
        const s = this.settings;
        saveSettings(s);
        this.input.bindings = resolveBindings(s.keyBindings);
        this.audio?.setVolumes(s.masterVolume, s.engineVolume, s.effectsVolume, s.musicVolume);
        this.audio?.setMuted(s.muted);
        this.game?.applySettings();
    }

    private play(seed: string): void {
        // First game ever: the guide comes first ("Start" then carries on with Play).
        if (!this.settings.seenGuide) {
            this.guide.open(this.input.bindings, true, () => {
                this.settings.seenGuide = true;
                saveSettings(this.settings);
                this.play(seed);
            });
            return;
        }
        if (seed !== (this.game?.seed ?? this.settings.seed)) {
            // New world: save the seed and start fresh (see the class comment).
            this.settings.seed = seed;
            saveSettings(this.settings);
            try { sessionStorage.setItem(AUTOPLAY, '1'); } catch { /* blocked: the menu shows again instead */ }
            location.reload();
            return;
        }
        if (!this.game) {
            // Still loading models: show progress and jump in when the world is built.
            this.pendingPlay = true;
            this.mainMenu.hide();
            this.loading.set(0.1, 'Loading truck, trees and sounds…');
            this.loading.show();
            return;
        }
        this.enter();
    }

    /** From the menu into the game (only waits if terrain is still building). */
    private enter(): void {
        if (isPortraitPhone()) return; // the rotate cover is up; Play can be pressed again once it's sideways
        this.mainMenu.hide();
        this.waitForWorld();
    }

    /** Show terrain-building progress until the area around the car is ready, then start driving. */
    private waitForWorld(): void {
        const game = this.game!;
        // Already built (the menu sat on top of it for a while)? Straight in, no loading screen.
        const ready = game.loadProgress().done;
        game.setState('loading');
        if (!ready) this.loading.show();
        const t0 = performance.now();
        const tick = () => {
            const { progress, done } = game.loadProgress();
            const waited = (performance.now() - t0) / 1000;
            this.loading.set(0.25 + 0.75 * progress, `Building the world… ${Math.round(progress * 100)}%`);
            if (done || waited > MAX_LOAD_SECONDS) {
                this.loading.hide();
                game.setState('playing');
                this.audio?.begin();
                const b = this.input.bindings;
                game.hud.showHelp(
                    `${keyLabel(b.forward[0])}${keyLabel(b.left[0])}${keyLabel(b.back[0])}${keyLabel(b.right[0])} drive · ` +
                    `${keyLabel(b.boost[0])} boost · ${keyLabel(b.handbrake[0])} handbrake · ${keyLabel(b.camera[0])} camera · Esc pause`);
                return;
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    private onPauseKey(): void {
        if (this.settingsMenu.visible) { this.settingsMenu.close(); return; }
        if (this.credits.visible) { this.credits.close(); return; }
        if (this.guide.visible) { this.guide.hide(); return; } // Esc: back without starting
        const state = this.game?.state;
        if (state === 'playing') this.pause();
        else if (state === 'paused') this.resume();
    }

    private pause(): void {
        if (this.game?.state !== 'playing') return;
        this.game.setState('paused');
        this.pauseMenu.open(this.input.bindings);
    }

    private resume(): void {
        if (this.game?.state !== 'paused') return;
        this.pauseMenu.hide();
        this.game.setState('playing');
    }

    private openSettings(): void {
        // Settings sits on top of the menu that opened it; Back returns there with focus restored.
        const from = document.activeElement as HTMLElement | null;
        this.settingsMenu.open(() => from?.focus());
    }

    private restart(): void {
        if (!this.game) return;
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart();
        this.waitForWorld();
    }

    /** Back to the main menu: the car goes back to the start and waits there behind the menu. */
    private toMenu(): void {
        if (!this.game) return;
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart('menu');
        this.mainMenu.open(this.input.bindings);
    }
}

/** Resolve after the browser has painted at least one frame. */
function nextPaint(): Promise<void> {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

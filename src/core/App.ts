import { installRotateCover, isPortraitPhone, onPortrait } from '@/ui/Screen';
import { Garage } from '@/ui/Garage';
import { clearSavedRun, describeRun, loadSavedRun, writeSavedRun, type SavedRun } from '@/gameplay/SaveGame';
import { applyUpgrades, bankRun, buyUpgrade, loadProgress, saveProgress, type BestKey, type Progress } from '@/gameplay/Progression';
import type { UpgradeId } from '@/config/UpgradeConfig';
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
    /** Play / Continue was clicked before the world existed: start as soon as it does. */
    private pending: 'play' | 'continue' | null = null;

    private mainMenu: MainMenu;
    private loading = new LoadingScreen();
    private pauseMenu: PauseMenu;
    private settingsMenu: SettingsMenu;
    private gameOver: GameOverScreen;
    private credits = new CreditsScreen();
    private guide = new GuideScreen();
    /** Coins, upgrades and personal bests kept between runs (M8). */
    private progress: Progress = loadProgress();
    private garage = new Garage((id) => this.buy(id));
    /** The current run's coins and records are already in `progress` (each run banks once). */
    private runBanked = true;
    /** The one saved game (see gameplay/SaveGame.ts); it always belongs to the current or last run. */
    private saved: SavedRun | null = loadSavedRun();
    /** The run being played has a save (it was saved, or continued from one). */
    private runSaved = false;

    constructor(assets: Promise<Assets>, audio?: AudioManager) {
        this.assets = assets;
        this.audio = audio;
        // Phones play in landscape only (the cover is in index.html); set up first, before any menu.
        installRotateCover();
        // Upgrades bought in earlier sessions change the truck before anything is built.
        applyUpgrades(this.progress.upgrades);
        this.mainMenu = new MainMenu(this.settings.seed, (seed) => void this.play(seed), () => this.continueRun(), () => this.openGarage(),
            () => this.openSettings(), () => this.credits.open(() => {}), () => this.guide.open(this.input.bindings, false, () => {}));
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setSaved(this.saved && describeRun(this.saved));
        this.pauseMenu = new PauseMenu({
            resume: () => this.resume(),
            save: () => this.saveGame(),
            settings: () => this.openSettings(),
            restart: () => this.restart(),
            quit: () => this.toMenu(),
            hasSave: () => this.runSaved && !!this.saved,
        });
        this.settingsMenu = new SettingsMenu(this.settings, this.input, () => this.applySettings());
        this.gameOver = new GameOverScreen(() => this.restart(), () => this.openGarage(), () => this.toMenu());
        this.applySettings();

        // Registered after InputManager's listener, which swallows keys while a rebind is waiting.
        addEventListener('keydown', (e) => {
            if (e.repeat || !this.input.bindings.pause.includes(e.code)) return;
            const typing = e.target instanceof HTMLInputElement && e.target.type === 'text';
            if (typing && e.code !== 'Escape') return;
            this.onPauseKey();
        });
        // Menu buttons click (every menu, the rotate screen and the HUD's pause / full-screen buttons;
        // not the touch driving controls). Disabled buttons don't fire clicks.
        document.addEventListener('click', (e) => {
            if ((e.target as Element | null)?.closest?.('.layer button, #rotate-cover button, .hud .pause-btn')) this.audio?.click();
        }, true);
        // Turning the phone upright mid-run pauses (the rotate cover then blocks everything).
        onPortrait(() => this.pause());
        // Alt-tab / switching browser tabs pauses the game.
        document.addEventListener('visibilitychange', () => { if (document.hidden) this.pause(); });
        addEventListener('blur', () => this.pause());

        // After a reload into another world (see play / continueRun): go straight in.
        let autoplay: string | null = null;
        try { autoplay = sessionStorage.getItem(AUTOPLAY); sessionStorage.removeItem(AUTOPLAY); } catch { /* blocked */ }
        if (autoplay === 'play' || (autoplay === 'continue' && this.saved)) {
            this.pending = autoplay;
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
            if (this.pending) this.loading.set(0.25, 'Building the world…');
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
        this.game.events.on('runOver', ({ reason }) => {
            const records = this.bankRun();
            this.discardSave(); // the run is over: its save goes with it
            this.gameOver.open(reason, this.game!.stats, { bank: this.progress.bank, records });
        });
        this.game.setState('menu');
        this.game.start();
        document.body.classList.add('world-ready'); // fades the menu backdrop from solid to see-through
        this.mainMenu.setStatus('');
        const pending = this.pending;
        this.pending = null;
        if (pending === 'play') this.enter();
        else if (pending === 'continue') this.enterSaved();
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
        // A new run replaces the saved one (the menu asked "tap again" first).
        this.discardSave();
        if (seed !== (this.game?.seed ?? this.settings.seed)) {
            // New world: save the seed and start fresh (see the class comment).
            this.settings.seed = seed;
            saveSettings(this.settings);
            try { sessionStorage.setItem(AUTOPLAY, 'play'); } catch { /* blocked: the menu shows again instead */ }
            location.reload();
            return;
        }
        if (!this.game) {
            // Still loading models: show progress and jump in when the world is built.
            this.pending = 'play';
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
        this.runBanked = false;
        this.runSaved = false;
        this.mainMenu.hide();
        this.waitForWorld();
    }

    /** Continue the saved run (from the main menu). */
    private continueRun(): void {
        const s = this.saved;
        if (!s) return;
        if (s.seed !== (this.game?.seed ?? this.settings.seed)) {
            // It's in another world: switch to that seed and come back straight into the run.
            this.settings.seed = s.seed;
            saveSettings(this.settings);
            try { sessionStorage.setItem(AUTOPLAY, 'continue'); } catch { /* blocked */ }
            location.reload();
            return;
        }
        if (!this.game) {
            this.pending = 'continue';
            this.mainMenu.hide();
            this.loading.set(0.1, 'Loading truck, trees and sounds…');
            this.loading.show();
            return;
        }
        this.enterSaved();
    }

    /** Put the saved run back (stats, weapons, time of day, place) and drive on. */
    private enterSaved(): void {
        if (isPortraitPhone() || !this.saved || !this.game) return;
        this.runBanked = false;
        this.runSaved = true;
        this.mainMenu.hide();
        this.game.restart('loading', this.saved);
        this.waitForWorld();
        this.game.hud.toast('Saved game loaded', 2.2, 'save');
    }

    /** Save the run as it is now (pause menu). Overwrites the one slot. */
    private saveGame(): void {
        if (!this.game || this.game.state !== 'paused') return;
        this.saved = writeSavedRun(this.game.seed, this.game.snapshot());
        this.runSaved = true;
        this.pauseMenu.flashSaved();
        this.pauseMenu.setSaveStatus(this.saveStatus());
        this.mainMenu.setSaved(describeRun(this.saved));
    }

    private saveStatus(): string {
        if (!this.runSaved || !this.saved) return 'Not saved: if you quit now, this run is lost.';
        const mins = Math.floor((Date.now() - this.saved.savedAt) / 60000);
        const when = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`;
        return `Saved ${when}. Quit any time and Continue from the main menu.`;
    }

    /** Throw the saved game away (the run ended, or a new one started). */
    private discardSave(): void {
        if (!this.saved) return;
        this.saved = null;
        this.runSaved = false;
        clearSavedRun();
        this.mainMenu.setSaved(null);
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
        if (this.garage.visible) { this.garage.close(); return; }
        if (this.credits.visible) { this.credits.close(); return; }
        if (this.guide.visible) { this.guide.hide(); return; } // Esc: back without starting
        const state = this.game?.state;
        if (state === 'playing') this.pause();
        else if (state === 'paused') this.resume();
    }

    private pause(): void {
        if (this.game?.state !== 'playing') return;
        this.game.setState('paused');
        this.pauseMenu.open(this.input.bindings, this.saveStatus());
    }

    private resume(): void {
        if (this.game?.state !== 'paused') return;
        this.pauseMenu.hide();
        this.game.setState('playing');
    }

    /** Bank the current run's coins and bests (once per run). Returns the records it broke. */
    private bankRun(): BestKey[] {
        if (this.runBanked || !this.game) return [];
        this.runBanked = true;
        const s = this.game.stats;
        if (s.time < 1 && s.coins === 0) return []; // quit straight away: not a run
        const records = bankRun(this.progress, s);
        saveProgress(this.progress);
        this.mainMenu.setBank(this.progress.bank);
        return records;
    }

    private openGarage(): void {
        const from = document.activeElement as HTMLElement | null;
        this.garage.open(this.progress, () => from?.focus());
    }

    /** Buy the next level of an upgrade: the truck changes at once (between runs, so nothing jumps). */
    private buy(id: UpgradeId): void {
        if (!buyUpgrade(this.progress, id)) return;
        applyUpgrades(this.progress.upgrades);
        saveProgress(this.progress);
        this.mainMenu.setBank(this.progress.bank);
        this.garage.render();
        this.audio?.coin();
    }

    private openSettings(): void {
        // Settings sits on top of the menu that opened it; Back returns there with focus restored.
        const from = document.activeElement as HTMLElement | null;
        this.settingsMenu.open(() => from?.focus());
    }

    /** A fresh run (pause → Restart run, or game over → Try again): ends this run and its save. */
    private restart(): void {
        if (!this.game) return;
        this.bankRun(); // restarting from pause still keeps the coins collected so far
        this.discardSave();
        this.runBanked = false;
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart();
        this.waitForWorld();
    }

    /** Back to the main menu: the car goes back to the start and waits there behind the menu. */
    private toMenu(): void {
        if (!this.game) return;
        // A saved run isn't over: its coins are banked when it ends (Continue carries on from the save).
        // An unsaved run is over: keep the coins collected so far.
        if (this.runSaved && this.saved) this.runBanked = true;
        else this.bankRun();
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart('menu');
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.open(this.input.bindings);
    }
}

/** Resolve after the browser has painted at least one frame. */
function nextPaint(): Promise<void> {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

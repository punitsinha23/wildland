import { installRotateCover, isPortraitPhone, onPortrait } from '@/ui/Screen';
import { Garage } from '@/ui/Garage';
import { saves } from '@/core/SaveService';
import { clearSavedRun, describeRun, loadSavedRun, SAVED_RUN_KEY, saveRunAndBank, type SavedRun } from '@/gameplay/SaveGame';
import {
    applyUpgrades, equipVehicleAndSave, equipWeaponAndSave, finalizeAndSaveRun, loadProgress, newRunId, PROGRESS_KEY,
    purchaseUpgrade, purchaseVehicle, purchaseWeapon, type BestKey, type Progress,
} from '@/gameplay/Progression';
import { weaponDef, type WeaponId } from '@/config/WeaponDefs';
import { vehicleDef, type VehicleId } from '@/config/Vehicles';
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
import { BestScreen } from '@/ui/BestScreen';
import { GuideScreen } from '@/ui/GuideScreen';
import { keyLabel } from '@/input/InputManager';

export interface Assets {
    vehicleModel?: THREE.Group;
    vehicleId?: VehicleId;
    vegetationAssets?: VegetationAsset[];
    zombieAssets?: Partial<Record<ZombieType, ZombieAsset>>;
    props?: Props;
    weaponId?: WeaponId;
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
    private bestScreen = new BestScreen();
    private guide = new GuideScreen();
    /** Coins, upgrades and personal bests kept between runs (M8). */
    private progress: Progress = loadProgress();
    private garage: Garage;
    /** The vehicle currently built in the world (booted with the equipped one). */
    private activeVehicle: VehicleId = this.progress.equipped;
    /** Serialises vehicle swaps: loading two models at once would race. */
    private vehicleSwap: Promise<void> = Promise.resolve();
    /** Unique ID for the current active run (prevents double-banking across saves/continues/tabs). */
    private runId = newRunId();
    /** True once the current run has been finalized (or when sitting on the main menu). */
    private runFinished = true;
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
        this.garage = new Garage({
            buyUpgrade: (id) => this.buy(id),
            buyVehicle: (id) => this.buyNewVehicle(id),
            equipVehicle: (id) => this.equip(id),
            buyWeapon: (id) => this.buyNewWeapon(id),
            equipWeapon: (id) => this.equipWeapon(id),
        });
        this.mainMenu = new MainMenu(this.settings.seed, (seed) => void this.play(seed), () => this.continueRun(), () => this.openGarage(),
            () => this.openSettings(), () => this.bestScreen.open(this.progress, () => {}), () => this.guide.open(this.input.bindings, false, () => {}));
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
        this.mainMenu.setSaved(this.saved && describeRun(this.saved));
        this.pauseMenu = new PauseMenu({
            resume: () => this.resume(),
            save: () => this.saveGame(),
            settings: () => this.openSettings(),
            restart: () => this.restart(),
            quit: () => this.toMenu(),
            hasSave: () => this.runSaved && !!this.saved,
            hasUnsaved: () => !!(this.runSaved && this.saved && this.game && this.game.stats.coins > this.saved.stats.coins),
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
        // Closing or refreshing mid-run banks unsaved runs so earned coins aren't lost.
        const flushUnsaved = () => this.bankOnUnload();
        addEventListener('pagehide', flushUnsaved);
        addEventListener('beforeunload', flushUnsaved);
        // Keep bank, upgrades and save status in sync across open browser tabs.
        addEventListener('storage', (e) => {
            if (e.key === saves.storageKey(PROGRESS_KEY) || e.key === null) {
                this.progress = loadProgress();
                if (!this.game || this.game.state === 'menu' || this.game.state === 'gameOver') {
                    applyUpgrades(this.progress.upgrades);
                    void this.showVehicle(this.progress.equipped);
                }
                this.mainMenu.setBank(this.progress.bank);
                this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
                if (this.garage.visible) this.garage.render(this.progress);
            }
            if (e.key === saves.storageKey(SAVED_RUN_KEY) || e.key === null) {
                this.saved = loadSavedRun();
                this.mainMenu.setSaved(this.saved && describeRun(this.saved));
                if (!this.saved || this.saved.runId !== this.runId) this.runSaved = false;
                if (this.game?.state === 'paused') this.pauseMenu.setSaveStatus(this.saveStatus());
            }
        });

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
            const res = this.finalizeCurrentRun();
            this.discardSave(); // the run is over: its save goes with it
            this.gameOver.open(reason, this.game!.stats, {
                bank: this.progress.bank,
                added: res.coinsAdded,
                records: res.records,
                savedOk: res.ok,
            });
        });
        this.game.setState('menu');
        this.game.start();
        document.body.classList.add('world-ready'); // fades the menu backdrop from solid to see-through
        this.mainMenu.setStatus('');
        const pending = this.pending;
        this.pending = null;
        if (pending === 'play') this.enter();
        else if (pending === 'continue') void this.enterSaved();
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
        this.abandonSavedRun();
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
        void this.startRun();
    }

    /** Put the equipped vehicle in the world, then start a fresh run. */
    private async startRun(): Promise<void> {
        if (isPortraitPhone()) return;
        await this.showVehicle(this.progress.equipped).catch((err) => {
            console.warn('Could not load the equipped vehicle; driving the current one:', err);
        });
        if (isPortraitPhone()) return;
        applyUpgrades(this.progress.upgrades);
        this.runId = newRunId();
        this.runSaved = false;
        this.runFinished = false;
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
        void this.enterSaved();
    }

    /** Put the saved run back (stats, weapons, time of day, place, vehicle) and drive on. */
    private async enterSaved(): Promise<void> {
        const s = this.saved;
        if (isPortraitPhone() || !s || !this.game) return;
        // The saved run keeps the car it was saved in, even if the garage has equipped another.
        if (this.activeVehicle !== s.vehicleId) {
            this.loading.set(0.1, `Loading ${vehicleDef(s.vehicleId).name}…`);
            this.loading.show();
        }
        await this.showVehicle(s.vehicleId).catch((err) => {
            console.warn('Could not load the saved vehicle; continuing in the current one:', err);
        });
        const savedWeapon = s.weaponId ?? 'rifle';
        await this.showWeapon(this.progress.ownedWeapons.includes(savedWeapon) ? savedWeapon : this.progress.equippedWeapon);
        if (isPortraitPhone() || !this.saved || !this.game) return;
        applyUpgrades(this.progress.upgrades);
        this.runId = s.runId;
        this.runSaved = true;
        this.runFinished = false;
        this.mainMenu.hide();
        this.game.restart('loading', s);
        this.waitForWorld();
        this.game.hud.toast('Saved game loaded', 2.2, 'save');
    }

    /** Save the run as it is now (pause menu) and immediately bank any newly collected coins. */
    private saveGame(): void {
        if (!this.game || this.game.state !== 'paused') return;
        const res = saveRunAndBank(this.game.seed, this.game.snapshot(), this.runId);
        if (!res.ok || !res.saved) {
            this.pauseMenu.flashSaveFailed();
            return;
        }
        this.progress = res.progress;
        this.saved = res.saved;
        this.runSaved = true;
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setSaved(describeRun(this.saved));
        if (this.garage.visible) this.garage.render(this.progress);
        this.pauseMenu.flashSaved(res.added);
        this.pauseMenu.setSaveStatus(this.saveStatus());
        if (res.added > 0) this.audio?.coin();
    }

    private saveStatus(): string {
        if (!this.runSaved || !this.saved) {
            const coins = this.game?.stats.coins ?? 0;
            return coins > 0
                ? `Not saved: quitting ends this run (${coins} coins will be banked).`
                : 'Not saved: if you quit now, this run is lost.';
        }
        const mins = Math.floor((Date.now() - this.saved.savedAt) / 60000);
        const when = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`;
        const unsaved = Math.max(0, (this.game?.stats.coins ?? 0) - this.saved.stats.coins);
        if (unsaved > 0) {
            return `Saved ${when} · ${unsaved} new coins not saved yet — Save again to keep them.`;
        }
        return `Saved ${when} (${this.saved.stats.coins} coins in bank). Quit any time and Continue later.`;
    }

    /** Finalize an existing saved run before replacing it with a new one (handles legacy unbanked saves too). */
    private abandonSavedRun(): void {
        if (!this.saved) return;
        const s = this.saved.stats;
        if (s.time >= 1 || s.coins > 0) {
            const res = finalizeAndSaveRun(this.saved.runId, s);
            this.progress = res.progress;
            this.mainMenu.setBank(this.progress.bank);
        }
        this.discardSave();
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
        if (this.bestScreen.visible) { this.bestScreen.close(); return; }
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

    /** Finalize the current run's coins and personal bests (once per runId). */
    private finalizeCurrentRun(): { ok: boolean; coinsAdded: number; records: BestKey[] } {
        if (this.runFinished || !this.game) return { ok: true, coinsAdded: 0, records: [] };
        this.runFinished = true;
        const s = this.game.stats;
        if (s.time < 1 && s.coins === 0) return { ok: true, coinsAdded: 0, records: [] }; // quit straight away: not a run
        const res = finalizeAndSaveRun(this.runId, s);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        return { ok: res.ok, coinsAdded: res.coinsAdded, records: res.records };
    }

    /** Persist an unsaved active run if the tab is closed or refreshed mid-run. */
    private bankOnUnload(): void {
        if (!this.game || this.runFinished) return;
        if (this.game.state !== 'playing' && this.game.state !== 'paused') return;
        if (this.runSaved && this.saved) return;
        this.finalizeCurrentRun();
    }

    private openGarage(): void {
        this.progress = loadProgress();
        this.mainMenu.setBank(this.progress.bank);
        const from = document.activeElement as HTMLElement | null;
        this.garage.open(this.progress, () => from?.focus());
    }

    /** Buy the next level of an upgrade: the truck changes at once (between runs, so nothing jumps). */
    private buy(id: UpgradeId): void {
        const res = purchaseUpgrade(id);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        if (!res.ok) {
            this.garage.setError('Could not save purchase — browser storage is blocked or full.');
            this.garage.render(this.progress);
            return;
        }
        this.garage.setError(null);
        if (!res.bought) {
            this.garage.render(this.progress);
            return;
        }
        applyUpgrades(this.progress.upgrades);
        this.garage.render(this.progress);
        this.audio?.coin();
    }

    /** Buy a vehicle (buying also equips it) and show it behind the menu. */
    private buyNewVehicle(id: VehicleId): void {
        const def = vehicleDef(id);
        const res = purchaseVehicle(id, def.price);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
        if (!res.ok) {
            this.garage.setError('Could not save purchase — browser storage is blocked or full.');
            this.garage.render(this.progress);
            return;
        }
        if (!res.bought) {
            this.garage.render(this.progress);
            return;
        }
        this.garage.setError(null);
        this.garage.render(this.progress);
        this.audio?.coin();
        void this.equipInWorld(id);
    }

    /** Equip a vehicle you own, for the next run and as the menu preview. */
    private equip(id: VehicleId): void {
        const res = equipVehicleAndSave(id);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
        if (!res.ok) {
            this.garage.setError('Could not save the vehicle choice — browser storage is blocked or full.');
            this.garage.render(this.progress);
            return;
        }
        this.garage.setError(null);
        this.garage.render(this.progress);
        if (res.equipped) void this.equipInWorld(id);
    }

    /** Swap the chosen vehicle into the parked car, with a Loading state on its garage card. */
    private async equipInWorld(id: VehicleId): Promise<void> {
        this.garage.setLoading(id, true);
        try {
            await this.showVehicle(id);
        } catch (err) {
            console.warn('Could not load the vehicle model:', err);
            this.garage.setError(`${vehicleDef(id).name} was bought, but its model could not be loaded. Try reloading.`);
        } finally {
            this.garage.setLoading(id, false);
            this.garage.render(this.progress);
        }
    }

    private buyNewWeapon(id: WeaponId): void {
        const res = purchaseWeapon(id, weaponDef(id).price);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        if (!res.ok) { this.garage.setError('Could not save purchase — browser storage is blocked or full.'); this.garage.render(this.progress); return; }
        this.garage.render(this.progress);
        if (res.bought) { this.audio?.coin(); void this.showWeapon(id); }
    }

    private equipWeapon(id: WeaponId): void {
        const res = equipWeaponAndSave(id);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        if (!res.ok) { this.garage.setError('Could not save the weapon choice — browser storage is blocked or full.'); this.garage.render(this.progress); return; }
        this.garage.render(this.progress);
        if (res.equipped) void this.showWeapon(id);
    }

    private async showWeapon(id: WeaponId): Promise<void> {
        this.game?.setWeapon(id);
    }

    /**
     * Put `id` in the parked car (menu or game-over only). Swaps are serialised so two quick
     * clicks can't load and build two models at once.
     */
    private showVehicle(id: VehicleId): Promise<void> {
        const swap = async () => {
            if (!this.game || this.activeVehicle === id) return;
            if (await this.game.setVehicle(vehicleDef(id))) this.activeVehicle = id;
        };
        const task = this.vehicleSwap.then(swap, swap);
        this.vehicleSwap = task.catch(() => {});
        return task;
    }

    private openSettings(): void {
        // Settings sits on top of the menu that opened it; Back returns there with focus restored.
        const from = document.activeElement as HTMLElement | null;
        this.settingsMenu.open(() => from?.focus());
    }

    /** A fresh run (pause → Restart run, or game over → Try again): ends this run and its save. */
    private restart(): void {
        void this.restartRun();
    }

    private async restartRun(): Promise<void> {
        if (!this.game) return;
        this.finalizeCurrentRun(); // restarting from pause still keeps the coins collected so far
        this.discardSave();
        // The next run uses whatever the garage has equipped (buying/equipping on the game-over
        // screen can change it without a live preview).
        if (this.game.state === 'paused') this.game.setState('menu');
        await this.showVehicle(this.progress.equipped).catch((err) => {
            console.warn('Could not load the equipped vehicle; restarting in the current one:', err);
        });
        this.runId = newRunId();
        this.runSaved = false;
        this.runFinished = false;
        applyUpgrades(this.progress.upgrades);
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart();
        this.waitForWorld();
    }

    /** Back to the main menu: the car goes back to the start and waits there behind the menu. */
    private toMenu(): void {
        if (!this.game) return;
        // A saved run isn't over: its saved coins are already in the bank (Continue resumes from the save).
        // An unsaved run is over: finalize and keep the coins collected so far.
        if (this.runSaved && this.saved) this.runFinished = true;
        else this.finalizeCurrentRun();
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart('menu');
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
        this.mainMenu.open(this.input.bindings);
        // The menu always shows the equipped car, not the one the finished run used.
        void this.showVehicle(this.progress.equipped).catch((err) => {
            console.warn('Could not load the equipped vehicle; the menu keeps the last one:', err);
        });
    }
}

/** Resolve after the browser has painted at least one frame. */
function nextPaint(): Promise<void> {
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
}

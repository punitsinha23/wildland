import type { FoundGunId } from '@/config/OnFootConfig';
import { HandGunPrices } from '@/config/Armory';
import { installRotateCover, isPortraitPhone} from '@/ui/Screen';
import { BrowserManager } from './BrowserManager';
import { Garage } from '@/ui/Garage';
import { saves } from '@/core/SaveService';
import { Badges, type Badge } from '@/config/Badges';
import { creditPlay } from '@/gameplay/career/Career';
import { BadgePopup } from '@/ui/BadgePopup';
import { clearSavedRun, describeRun, loadCoopWorld, loadSavedRun, SAVED_RUN_KEY, saveCoopWorld, saveRunAndBank, type CoopWorld, type SavedRun } from '@/gameplay/run/SaveGame';
import { MatchResults } from '@/ui/MatchResults';
import {
    applyUpgrades, equipVehicleAndSave, pickHandGunAndSave, purchaseHandGun, finalizeAndSaveRun, recordPlay, recordSkipped, loadProgress, newRunId, PROGRESS_KEY,
    purchaseUpgrade, purchaseVehicle, type BestKey, type Progress,
} from '@/gameplay/career/Progression';
import type { WeaponId } from '@/config/WeaponDefs';
import { vehicleDef, type VehicleId } from '@/config/Vehicles';
import { Upgrades, type UpgradeId } from '@/config/UpgradeConfig';
import type * as THREE from 'three';
import { Game } from '@/core/Game';
import { gameAnalytics } from '@/analytics/GameAnalytics';
import { InputManager, resolveBindings } from '@/input/InputManager';
import type { AudioManager } from '@/audio/AudioManager';
import type { VegetationAsset } from '@/world/VegetationAssets';
import type { ZombieAsset } from '@/gameplay/zombies/ZombieAsset';
import type { ZombieType } from '@/gameplay/zombies/ZombieManager';
import type { Props } from '@/gameplay/props/Props';
import type { Group } from 'three';
import { applyBrightness, loadSettings, saveSettings, type PlayerSettings } from '@/config/Settings';
import { MainMenu } from '@/ui/MainMenu';
import { LoadingScreen } from '@/ui/LoadingScreen';
import { PauseMenu } from '@/ui/PauseMenu';
import { CreditsScreen } from '@/ui/CreditsScreen';
import { SettingsMenu } from '@/ui/SettingsMenu';
import { TouchLayoutEditor } from '@/ui/TouchLayoutEditor';
import { GameOverScreen } from '@/ui/GameOver';
import { ReviveScreen } from '@/ui/ReviveScreen';
import { carryWorld, coopWorldKey, markDown, payReviveAndSave, reviveOffer, worldMark } from '@/gameplay/revive/Revive';
import { BestScreen } from '@/ui/BestScreen';
import { GameplayConfig } from '@/config/GameplayConfig';
import { GuideScreen } from '@/ui/GuideScreen';
import { Tutorial } from '@/ui/Tutorial';
import { Intro } from '@/ui/Intro';
import { keyLabel } from '@/input/InputManager';
import { Lobby } from '@/ui/Lobby';
import { h } from '@/ui/dom';
import { inviteCode, NetSession } from '@/net/NetSession';
import type { MatchInfo } from '@/net/Protocol';
import { toDifficultyLevel } from '@/gameplay/run/Difficulty';
import { gameLog } from '@/core/Analytics';


export interface Assets {
    vehicleModel?: THREE.Group;
    vehicleId?: VehicleId;
    vegetationAssets?: VegetationAsset[];
    zombieAssets?: Partial<Record<ZombieType, ZombieAsset>>;
    props?: Props;
    environmentModels?: Record<string, Group>;
    weaponId?: WeaponId;
}

/** Longest we wait for terrain before letting the player in anyway (slow machines). */
const MAX_LOAD_SECONDS = 20;
/** sessionStorage flag: after a reload for a new seed, go straight into the game. */
const AUTOPLAY = 'wildlands.autoplay';
/** How often the game saves itself while playing (ms). */
const AUTOSAVE_MS = 30_000;
/** Set (sessionStorage) when going into a match from a saved co-op world (Continue, or a reload mid-match): restore our truck on entering. */
const COOP_RESUME = 'wildlands.coopResume';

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
    /** Play / Continue / a multiplayer match was started before the world existed: go in as soon as it does. */
    private pending: 'play' | 'continue' | 'match' | null = null;
    /**
     * Multiplayer room this tab is in (null = none yet). Restored after the reload that Start
     * does, so the match carries on in the new world.
     */
    private session: NetSession | null = NetSession.restore();
    private lobby: Lobby;
    /** "Reconnecting…" while a match has lost its connection. */
    private netStatus = h('div', { class: 'net-status', role: 'status' });

    private mainMenu: MainMenu;
    private loading = new LoadingScreen();
    private pauseMenu: PauseMenu;
    private settingsMenu: SettingsMenu;
    /** Touch screens: moving the on-screen buttons (made when first opened). */
    private touchEditor: TouchLayoutEditor | null = null;
    private gameOver: GameOverScreen;
    private results: MatchResults;
    /** What the pause menu interrupted, to go back to on Resume. */
    private pausedFrom: 'playing' | 'spectating' = 'playing';
    private revive = new ReviveScreen(() => this.comeBack(), () => this.giveUp());
    /** Why we're dead (the revive screen is up), and the world whose comebacks count. */
    private diedOf = '';
    private world = '';
    private bestScreen = new BestScreen();
    readonly badgePopup = new BadgePopup(
        () => document.hidden || this.pauseMenu?.visible || this.game?.state === 'loading' || (this.game?.state === 'playing' && this.game.hud.announcing),
        (b) => this.audio?.badge(b.xp >= 1000));
    private guide = new GuideScreen();
    private tutorial = new Tutorial();
    private credits = new CreditsScreen();
    /** Coins, upgrades and personal bests kept between runs (M8). */
    private progress: Progress = loadProgress();
    private garage: Garage;
    /** Serialises vehicle swaps: loading two models at once would race. */
    private vehicleSwap: Promise<void> = Promise.resolve();
    /** Unique ID for the current active run (prevents double-banking across saves/continues/tabs). */
    private runId = newRunId();
    /** True once the current run has been finalized (or when sitting on the main menu). */
    private runFinished = true;
    /** The one saved game (see gameplay/run/SaveGame.ts); it always belongs to the current or last run. */
    private saved: SavedRun | null = loadSavedRun();
    /** The run being played has a save (it was saved, or continued from one). */
    private runSaved = false;
    /** When the game last saved itself (performance.now ms), and whether we've said that it does. */
    private autosavedAt = 0;
    private autosaveTold = false;
    /** Another tab wrote the saved game since: don't put this tab's older one over it unless it's being played. */
    private takenOver = false;
    /** The saved co-op world is this match's (there's one slot: another world in it isn't replaced without asking). */
    private coopSlotOurs = false;
    /** The game itself is reloading the page (another world): nothing to warn about. */
    private reloading = false;

    constructor(assets: Promise<Assets>, audio?: AudioManager) {
        this.assets = assets;
        this.audio = audio;
        // Phones play in landscape only (the cover is in index.html); set up first, before any menu.
        installRotateCover();
        // Upgrades bought in earlier sessions change the truck before anything is built.
        this.applyProgress();
        this.garage = new Garage({
            buyUpgrade: (id) => this.buy(id),
            buyVehicle: (id) => this.buyNewVehicle(id),
            equipVehicle: (id) => this.equip(id),
            buyHandGun: (id) => this.buyHandGun(id),
            pickHandGun: (id) => this.pickHandGun(id),
        });
        this.mainMenu = new MainMenu(this.settings.seed, (seed) => void this.play(seed), () => this.continueRun(), () => this.openGarage(),
            () => this.openSettings(), () => this.bestScreen.open(this.progress, () => {}), () => this.guide.open(this.input.bindings, false, () => {}),
            () => this.openTutorial(),
            () => this.openLobby());
        this.lobby = new Lobby({
            session: () => this.netSession(),
            name: () => this.settings.playerName,
            setName: (name) => { this.settings.playerName = name; saveSettings(this.settings); },
            vehicle: () => this.progress.equipped,
            seed: () => this.mainMenu.seedValue,
            difficulty: () => this.settings.difficulty,
            coopWorld: () => loadCoopWorld(),
            describe: (s) => describeRun(s),
            markResume: () => { try { sessionStorage.setItem(COOP_RESUME, '1'); } catch { /* blocked */ } },
            clearResume: () => { try { sessionStorage.removeItem(COOP_RESUME); } catch { /* blocked */ } },
        });
        this.netStatus.hidden = true;
        document.body.append(this.netStatus);
        if (this.session) this.listenSession(this.session);
        this.mainMenu.setDifficulty(this.settings.difficulty, (level) => {
            this.settings.difficulty = level;
            saveSettings(this.settings);
        });
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
        this.mainMenu.setSaved(this.saved && describeRun(this.saved));
        this.pauseMenu = new PauseMenu({
            resume: () => this.resume(),
            save: () => this.saveGame(),
            settings: () => this.openSettings(),
            tutorial: () => this.openTutorial(),
            restart: () => this.restart(),
            quit: () => this.toMenu(),
            hasSave: () => this.runSaved && !!this.saved,
            hasUnsaved: () => this.unsavedCoins() > 0,
        });
        this.pauseMenu.onToggle = (up) => this.badgePopup.freeze(up);
        this.settingsMenu = new SettingsMenu(this.settings, this.input, () => this.applySettings(), () => this.credits.open(() => {}), () => this.arrangeButtons());
        applyBrightness(this.settings);
        this.gameOver = new GameOverScreen(() => this.restart(), () => this.openGarage(), () => this.toMenu());
        this.results = new MatchResults(() => this.backToLobby(), () => { this.results.hide(); this.toMenu(); });
        this.applySettings();
        
        // Registered after InputManager's listener, which swallows keys while a rebind is waiting.
        new BrowserManager({
            getPauseKeys: () => this.input.bindings.pause,
            onPauseKey: () => this.onPauseKey(),
            onClick: () => this.audio?.click(),
            onHidden: () => this.pause(),
            onBlur: () => this.pause(),
            onPortrait: () => this.pause(),
            onFlushUnsaved: () => this.bankOnUnload(),
            onLeaving: () => this.leaving(),
            onStorageChange: (e) => this.onStorageChange(e),
        });

        // After a reload into another world (see play / continueRun): go straight in.
        let autoplay: string | null = null;
        try { autoplay = sessionStorage.getItem(AUTOPLAY); sessionStorage.removeItem(AUTOPLAY); } catch { /* blocked */ }
        if (this.session?.match) {
            // Reloaded into a multiplayer match's world (Start, or a reload mid-match).
            this.pending = 'match';
            this.loading.set(0.05, 'Joining the match…');
            this.loading.show();
        } else if (autoplay === 'play' || (autoplay === 'continue' && this.saved)) {
            this.pending = autoplay;
            this.loading.set(0.05, 'Loading truck, trees and sounds…');
            this.loading.show();
        } else {
            this.mainMenu.open(this.input.bindings);
            this.mainMenu.setStatus('Preparing the world…');
            // An invite link (?room=ABCD): straight to the lobby with the code filled in.
            const code = inviteCode();
            const first = !this.settings.seenTutorial; // the first time anyone opens the game here
            if (code) { // friends are waiting: no opening
                this.openLobby(code);
                if (first) this.openTutorial();
            } else {
                this.mainMenu.wait();
                this.audio?.setOpening(true);
                this.intro = new Intro();
                this.intro.play(first, {
                    leave: () => { this.audio?.setOpening(false); this.mainMenu.enter(); },
                    done: () => { if (first) this.openTutorial(); else this.mainMenu.focus(); },
                });
            }
        }
        // Don't reopen the lobby on later reloads (a new seed, a match starting).
        if (inviteCode()) {
            const u = new URL(location.href);
            u.searchParams.delete('room');
            history.replaceState(null, '', u);
        }
        void this.createWorld();
    }

    /** The opening, if there was one. */
    private intro: Intro | null = null;

    /** Build the game world (with the saved seed) as soon as the models and physics are loaded. */
    private async createWorld(): Promise<void> {
        try {
            const assets = await this.assets;
            if (this.pending) this.loading.set(0.25, 'Building the world…');
            await this.intro?.still; // building it stops everything for a second or so: not while the title lands
            await nextPaint(); // let the screen draw before the heavy synchronous world setup
            // In a match the world is the host's seed, not the one in the menu.
            const seed = this.session?.match?.seed ?? this.settings.seed;
            this.game = new Game({ seed, settings: this.settings, input: this.input, audio: this.audio, ...assets });
            this.game.hud.onPause = () => this.pause();
            this.game.ownedVehicles = () => this.progress.owned; // only your own cars turn up in the world
            this.game.worldCovered = () => this.mainMenu.coversScreen;
        } catch (err) {
            console.error(err);
            const msg = `Couldn't start the game: ${err instanceof Error ? err.message : String(err)}. Try reloading the page.`;
            this.loading.set(0, msg);
            this.mainMenu.setStatus(msg);
            return;
        }
        this.game.events.on('died', ({ reason }) => this.died(reason));
        // Track meaningful in-run actions. Keep these as gameplay facts only; pickup ids and
        // player supplied text/identifiers are intentionally not sent to analytics.
        this.game.events.on('pickup', ({ type, amount, stored }) => {
            gameAnalytics.pickupCollected({
                item_type: type,
                amount: Math.round(amount * 100) / 100,
                stored,
                multiplayer: this.game!.multiplayer,
            });
        });
        this.game.events.on('used', ({ type, amount, auto }) => {
            gameAnalytics.itemUsed({
                item_type: type,
                amount: Math.round(amount * 100) / 100,
                automatic: auto,
                multiplayer: this.game!.multiplayer,
            });
        });
        this.game.events.on('fuelEmpty', () => {
            gameAnalytics.fuelEmpty({ multiplayer: this.game!.multiplayer });
        });
        this.game.events.on('runOver', ({ reason }) => {
            const runStats = this.game!.stats;
            gameAnalytics.track('run_ended', {
                reason,
                difficulty: this.game!.difficulty,
                multiplayer: this.game!.multiplayer,
                time_seconds: Math.round(runStats.time),
                distance_m: Math.round(runStats.distance),
                kills: runStats.kills,
                coins: runStats.coins,
                nights: runStats.nights,
            });
            gameLog.info('run ended', { reason, time_seconds: Math.round(runStats.time), multiplayer: this.game!.multiplayer });
            this.trackPlay(true); // the last coins
            const kept = this.savedCoins(), lost = this.unsavedCoins();
            const res = this.finalizeCurrentRun();
            // The run is over: its save goes with it. (A multiplayer run has none; the save is a single-player one.)
            if (!this.game!.multiplayer) this.discardSave();
            this.gameOver.open(reason, this.game!.stats, {
                bank: this.progress.bank,
                kept,
                lost,
                records: res.records,
                savedOk: res.ok,
                note: this.tooPoor,
            });
            this.tooPoor = undefined;
        });
        this.game.events.on('battleOver', ({ standings, won, prize }) => {
            gameAnalytics.track('battle_finished', { won, prize, players: standings.length });
            this.finalizeCurrentRun(); // multiplayer banks everything collected, the prize included
            this.pauseMenu.hide();
            this.results.open(standings, won, prize, this.progress.bank);
        });
        this.game.setState('menu');
        this.game.start();
        setInterval(() => {
            this.trackPlay();
            if (this.game?.state === 'playing' && performance.now() - this.autosavedAt > AUTOSAVE_MS && this.autosave() && !this.autosaveTold) {
                this.autosaveTold = true;
                this.game.hud.toast('Autosave is on: your game saves by itself', 2.6, 'save');
            }
            if (this.revive.visible) this.revive.update(this.offer());
        }, 1000);
        document.body.classList.add('world-ready'); // fades the menu backdrop from solid to see-through
        this.mainMenu.setStatus('');
        const pending = this.pending;
        this.pending = null;
        if (pending === 'play') this.enter();
        else if (pending === 'continue') void this.enterSaved();
        else if (pending === 'match' && this.session?.match) void this.enterMatch(this.session.match);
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
            this.reloadPage();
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
        this.applyProgress();
        this.runId = newRunId();
        this.runSaved = false;
        this.runFinished = false;
        this.game!.difficulty = this.settings.difficulty;
        gameAnalytics.track('run_started', { difficulty: this.settings.difficulty, vehicle: this.progress.equipped, weapon: this.progress.equippedWeapon });
        gameAnalytics.gameStarted({ difficulty: this.settings.difficulty, vehicle: this.progress.equipped, weapon: this.progress.equippedWeapon, multiplayer: false });
        gameLog.info('run started', { difficulty: this.settings.difficulty, vehicle: this.progress.equipped });
        this.mainMenu.hide();
        this.game!.startOnFoot();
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
            this.reloadPage();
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
        if (this.game.vehicleId !== s.vehicleId) {
            this.loading.set(0.1, `Loading ${vehicleDef(s.vehicleId).name}…`);
            this.loading.show();
        }
        await this.showVehicle(s.vehicleId).catch((err) => {
            console.warn('Could not load the saved vehicle; continuing in the current one:', err);
        });
        const savedWeapon = s.weaponId ?? 'rifle';
        await this.showWeapon(this.progress.ownedWeapons.includes(savedWeapon) ? savedWeapon : this.progress.equippedWeapon);
        if (isPortraitPhone() || !this.saved || !this.game) return;
        this.applyProgress();
        this.runId = s.runId;
        this.runSaved = true;
        this.runFinished = false;
        gameAnalytics.track('run_continued', { vehicle: s.vehicleId, difficulty: s.difficulty ?? this.settings.difficulty });
        gameAnalytics.gameStarted({ difficulty: s.difficulty ?? this.settings.difficulty, vehicle: s.vehicleId, weapon: this.progress.equippedWeapon ?? 'rifle', multiplayer: false });
        this.mainMenu.hide();
        this.game.restart('loading', s);
        this.waitForWorld();
        this.game.hud.toast('Saved game loaded', 2.2, 'save');
    }

    /** When the current run's XP was last written down. */
    private recordedAt = 0;

    /**
     * Count the coins, XP and badges of the run being played. Called every second: new coins go in
     * the bank and a new badge or rank is announced at once, everything else every 10 seconds (or now, with `flush`).
     */
    private trackPlay(flush = false): void {
        const game = this.game;
        if (!game || this.runFinished || game.state === 'menu' || game.state === 'loading') return;
        const news = creditPlay(structuredClone(this.progress), this.runId, game.stats, game.difficulty);
        const now = performance.now();
        if (!flush && !this.unsavedCoins() && !news.badges.length && !news.ranks.length && (!news.xp || now - this.recordedAt < 10_000)) return;
        this.recordedAt = now;
        this.progress = recordPlay(this.runId, game.stats, game.difficulty).progress;
        this.showBadges(news.badges);
        for (const b of news.badges) game.stats.badgeXp += b.xp;
        for (const r of news.ranks) game.hud.toast(`New rank: ${r.name}  +${r.coins} coins`, 4, 'trophy');
        this.mainMenu.setBank(this.progress.bank);
    }

    private showBadges(badges: readonly Badge[]): void {
        for (const b of badges) {
            gameAnalytics.badgeEarned({ badge_id: b.id, xp: b.xp });
            this.badgePopup.add(b, `+${b.xp.toLocaleString('en')} XP`);
        }
    }

    /** For the game-over screen: what coming back would have cost. */
    private tooPoor: string | undefined;

    private offer() { return reviveOffer(this.progress, this.world, this.runId, this.game!.stats.coins); }

    /** Dead: offer the comeback. Alone and without the coins for it, the run is simply over. */
    private died(reason: string): void {
        const game = this.game!, coop = game.multiplayer;
        this.trackPlay(true); // a rank reached just now can pay for it
        this.diedOf = reason;
        gameAnalytics.track('player_died', { reason, multiplayer: coop });
        if (coop) this.progress = markDown(this.world);
        else {
            this.world = this.runId;
            const { price, coins, missing } = this.offer();
            if (missing > 0) {
                this.tooPoor = `Coming back costs ${price} coins, you had ${coins}.`;
                game.endRun(reason);
                return;
            }
            // The save comes back when it's paid: closing the page now must not bring us back for free.
            clearSavedRun();
        }
        this.revive.open(reason, this.offer(), coop);
    }

    /** "Come back" pressed: pay, and on with the same run. */
    private comeBack(): void {
        const game = this.game;
        if (!game || game.state !== 'wrecked') return;
        if (this.runFinished) { this.giveUp(); return; } // counted as over when the page was put away
        const res = payReviveAndSave(this.world, this.runId, game.stats.coins);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        if (res.fromRun === null) {
            this.revive.update(this.offer());
            if (!res.ok) this.revive.failed();
            return;
        }
        game.stats.coins -= res.fromRun;
        gameAnalytics.respawnPurchased({ coins_paid: res.fromRun, multiplayer: game.multiplayer });
        if (!game.multiplayer && this.runSaved && this.saved) saves.save(SAVED_RUN_KEY, this.saved);
        this.revive.hide();
        this.audio?.coin();
        game.revive();
    }

    /** Not paying: the run is over (alone), or out of the match. Dead stays dead there. */
    private giveUp(): void {
        this.revive.hide();
        if (this.game?.multiplayer) this.toMenu();
        else this.game?.endRun(this.diedOf);
    }

    /** Coins of the current run that are safe in the bank: those in its last save. */
    private savedCoins(): number {
        return Math.min(this.game?.stats.coins ?? 0, this.progress.credited[this.runId] ?? 0);
    }

    /** Coins collected that aren't in the bank yet (a second's worth at most, unless storage is blocked). */
    private unsavedCoins(): number {
        return Math.max(0, (this.game?.stats.coins ?? 0) - this.savedCoins());
    }

    /** Save the run as it is now (pause menu) and immediately bank any newly collected coins. */
    private saveGame(): void {
        if (this.game?.multiplayer) { this.saveCoop(); return; }
        if (!this.game || this.game.state !== 'paused' || this.game.hunted) return;
        this.trackPlay(true); // announces a badge earned just now, and counts it in what's saved
        const added = this.writeRun();
        if (added === null) {
            this.pauseMenu.flashSaveFailed();
            return;
        }
        this.pauseMenu.flashSaved(added);
        gameAnalytics.track('run_saved', { coins_banked: added });
        this.pauseMenu.setSaveStatus(this.saveStatus());
        if (added > 0) this.audio?.coin();
    }

    /** Write the run played alone into the save slot. The coins newly banked, or null if it couldn't be saved. */
    private writeRun(): number | null {
        const res = saveRunAndBank(this.game!.seed, this.game!.snapshot(), this.runId);
        if (!res.ok || !res.saved) return null;
        this.progress = res.progress;
        this.saved = res.saved;
        this.runSaved = true;
        this.takenOver = false;
        this.autosavedAt = performance.now();
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.setSaved(describeRun(this.saved));
        return res.added;
    }

    /** Write the co-op world we're in into its slot; a reload of this tab carries on from it. */
    private writeCoop(): boolean {
        if (!saveCoopWorld(this.game!.seed, this.game!.snapshot(), this.session?.room?.code ?? (this.coopSlotOurs ? loadCoopWorld()?.room : null))) return false;
        this.coopSlotOurs = true;
        this.autosavedAt = performance.now();
        try { sessionStorage.setItem(COOP_RESUME, '1'); } catch { /* blocked: a reload starts afresh */ }
        return true;
    }

    /**
     * Save the world without being asked: every AUTOSAVE_MS, on pausing, and on leaving. Changes
     * nothing about the run, so playing on afterwards is fine. False: not now (nothing to save, dying,
     * a battle, or zombies are after us: leaving then goes back to the last save, not out of trouble).
     */
    private autosave(): boolean {
        const game = this.game;
        if (!game || this.runFinished || (game.state !== 'playing' && game.state !== 'paused') || game.dying || game.stats.time < 1) return false;
        if (game.multiplayer) return game.matchMode === 'coop' && this.coopSlotOurs && this.writeCoop();
        if (this.takenOver && game.state !== 'playing') return false;
        if (game.hunted && this.runSaved && this.saved) return false;
        return this.writeRun() !== null;
    }

    /** Someone pressed reload or close (perhaps by accident): save, and true to have the browser ask first. */
    private leaving(): boolean {
        const st = this.game?.state;
        if (this.reloading || this.runFinished || !st || st === 'menu' || st === 'gameOver') return false;
        this.trackPlay(true);
        this.autosave();
        return true;
    }

    private reloadPage(): void {
        this.reloading = true;
        location.reload();
    }

    private saveStatus(): string {
        const ago = (at: number) => {
            const mins = Math.max(0, Math.floor((Date.now() - at) / 60000));
            return mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.floor(mins / 60)} h ago`;
        };
        if (this.game?.matchMode === 'coop') {
            if (!this.coopSlotOurs) return 'Your coins are safe. You have another co-op world saved, so this one isn\'t saving by itself: press Save this world to replace it.';
            const s = loadCoopWorld();
            return `Co-op: the match goes on while you're paused. The world saves by itself${s ? ` (${ago(s.savedAt)})` : ''}: carry on later with Play with friends → Continue.`;
        }
        if (this.game?.multiplayer) return 'Battle: the fight goes on while you\'re paused. Leaving now counts as being out. Your coins are safe.';
        const last = this.runSaved && this.saved ? this.saved : null;
        if (this.game?.hunted) return `Zombies are after you! Get away from them to save.${last ? ` Quit now and you go back to the save from ${ago(last.savedAt)}.` : ''} Your coins are safe.`;
        if (!last) return 'Not saved yet.';
        return `Saved ${ago(last.savedAt)}. The game saves by itself: quit any time and Continue later.`;
    }

    /** Finalize an existing saved run before replacing it with a new one (handles legacy unbanked saves too). */
    private abandonSavedRun(): void {
        if (!this.saved) return;
        const s = this.saved.stats;
        if (s.time >= 1 || s.coins > 0) {
            const res = finalizeAndSaveRun(this.saved.runId, s, s.coins, saves, this.saved.difficulty);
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
    private waitForWorld(then?: () => void): void {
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
                const move = `${keyLabel(b.forward[0])}${keyLabel(b.left[0])}${keyLabel(b.back[0])}${keyLabel(b.right[0])}`;
                if (game.onFoot) game.hud.showHelp(
                    `${move} walk · ${keyLabel(b.boost[0])} run · ${keyLabel(b.enterExit[0])} get in the car · ${keyLabel(b.camera[0])} camera · Esc pause`);
                else game.hud.showHelp(
                    `${move} drive · ${keyLabel(b.boost[0])} boost · ${keyLabel(b.handbrake[0])} handbrake · ${keyLabel(b.camera[0])} camera · Esc pause`);
                then?.();
                return;
            }
            requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
    }

    /** "How to play". Seen once it's closed, however far they got. */
    private openTutorial(): void {
        this.tutorial.open(this.input.bindings, () => {
            if (this.settings.seenTutorial) return;
            this.settings.seenTutorial = true;
            saveSettings(this.settings);
        });
    }

    private onPauseKey(): void {
        if (this.tutorial.visible) { this.tutorial.close(); return; }
        if (this.touchEditor?.visible) { this.touchEditor.close(); return; }
        if (this.settingsMenu.visible) { this.settingsMenu.close(); return; }
        if (this.garage.visible) { this.garage.close(); return; }
        if (this.bestScreen.visible) { this.bestScreen.close(); return; }
        if (this.credits.visible) { this.credits.close(); return; }
        if (this.guide.visible) { this.guide.hide(); return; } // Esc: back without starting
        const state = this.game?.state;
        if (state === 'playing' || state === 'spectating') this.pause();
        else if (state === 'paused') this.resume();
    }

    private pause(): void {
        const st = this.game?.state;
        if (st !== 'playing' && st !== 'spectating') return; // (dead: the revive screen is up)
        this.pausedFrom = st;
        this.game!.setState('paused');
        const g = this.game!;
        this.trackPlay(true);
        this.autosave(); // phones often close a tab put away without a word
        const where = `${GameplayConfig.difficultyLevels[g.difficulty].name} · Day ${g.stats.nights + 1}`;
        this.pauseMenu.open(g.stats, where, this.saveStatus(), g.hunted && !g.multiplayer, g.multiplayer, g.matchMode === 'coop');
    }

    private resume(): void {
        if (this.game?.state !== 'paused') return;
        this.pauseMenu.hide();
        this.game.setState(this.pausedFrom);
    }

    /** A battle is over: leave the world, back to the room's lobby (the host can start another). */
    private backToLobby(): void {
        this.results.hide();
        if (!this.game) return;
        this.finalizeCurrentRun();
        this.game.stopNet();
        this.game.restart('menu');
        this.mainMenu.setBank(this.progress.bank);
        this.mainMenu.open(this.input.bindings);
        if (this.session?.room) this.openLobby();
    }

    /** Co-op (pause menu): keep this world (and our truck in it) to carry on later from the lobby. */
    private saveCoop(): void {
        if (!this.game || this.game.state !== 'paused' || this.game.matchMode !== 'coop') return;
        if (this.writeCoop()) this.pauseMenu.flashSaved(0);
        else this.pauseMenu.flashSaveFailed();
        this.pauseMenu.setSaveStatus(this.saveStatus());
    }

    /** The current run is over: update the personal bests (once per runId) and bank its coins. */
    private finalizeCurrentRun(): { ok: boolean; records: BestKey[] } {
        if (this.runFinished || !this.game) return { ok: true, records: [] };
        this.runFinished = true;
        const s = this.game.stats;
        if (s.time < 1 && s.coins === 0) return { ok: true, records: [] }; // quit straight away: not a run
        const res = finalizeAndSaveRun(this.runId, s, s.coins, saves, this.game.difficulty);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        this.showBadges(res.earned.badges); // earned in the last moment
        for (const b of res.earned.badges) s.badgeXp += b.xp;
        return { ok: res.ok, records: res.records };
    }

    /** The tab is closed or refreshed: save what's being played, or count it as over if it can't be. */
    private bankOnUnload(): void {
        if (!this.game || this.runFinished) return;
        this.trackPlay(true);
        const saved = this.autosave();
        if (this.game.multiplayer) return; // a reload mid-match rejoins it: the run isn't over
        if (this.game.state === 'wrecked') { // closed instead of paying: over
            this.finalizeCurrentRun();
            this.discardSave();
            return;
        }
        if (this.game.state !== 'playing' && this.game.state !== 'paused') return;
        if (saved || (this.runSaved && this.saved)) return;
        this.finalizeCurrentRun();
    }

    private onStorageChange(e: StorageEvent): void {
        if(e.key === saves.storageKey(PROGRESS_KEY) || e.key === null){
            this.progress = loadProgress();
            if(!this.game || this.game.state === 'menu' || this.game.state === 'gameOver'){
                this.applyProgress();
                void this.showVehicle(this.progress.equipped);
            }
            this.mainMenu.setBank(this.progress.bank);
            this.mainMenu.setEquipped(vehicleDef(this.progress.equipped).name);
            if( this.garage.visible) this.garage.render(this.progress);
        }

        if(e.key === saves.storageKey(SAVED_RUN_KEY) || e.key === null){
            this.saved = loadSavedRun();
            this.takenOver = !!this.saved;
            this.mainMenu.setSaved(this.saved && describeRun(this.saved));
            if(!this.saved || this.saved.runId !== this.runId) this.runSaved = false;
            if(this.game?.state === 'paused') this.pauseMenu.setSaveStatus(this.saveStatus())
        }
    }

    private openGarage(): void {
        this.progress = loadProgress();
        this.mainMenu.setBank(this.progress.bank);
        const from = document.activeElement as HTMLElement | null;
        this.garage.open(this.progress, () => from?.focus());
    }

    /** Buy the next level of an upgrade: the truck changes at once (between runs, so nothing jumps). */
    private buy(id: UpgradeId): void {
        const oldLevel = this.progress.upgrades[id];
        const coinCost = Upgrades.find((upgrade) => upgrade.id === id)?.costs[oldLevel ?? 0] ?? 0;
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
        this.applyProgress();
        gameAnalytics.track('upgrade_purchased', { upgrade_id: id });
        gameAnalytics.purchaseCompleted({ purchase_type: 'upgrade', item_id: id, coin_cost: coinCost });
        this.garage.render(this.progress);
        this.audio?.coin();
    }

    /** Buy a vehicle (buying also equips it) and show it behind the menu. */
    private buyNewVehicle(id: VehicleId): void {
        const def = vehicleDef(id);
        const had = this.progress.badges, res = purchaseVehicle(id, def.price);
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
        gameAnalytics.track('vehicle_purchased', { vehicle_id: id, price: def.price });
        gameAnalytics.purchaseCompleted({ purchase_type: 'vehicle', item_id: id, coin_cost: def.price });
        this.garage.render(this.progress);
        this.audio?.coin();
        this.showBadges(Badges.filter((b) => res.progress.badges.includes(b.id) && !had.includes(b.id)));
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

    /** Before a run: the upgrades bought, and the hand gun to start with. */
    private applyProgress(): void {
        applyUpgrades(this.progress.upgrades);
        if (this.game) this.game.startGun = this.progress.handGun;
    }

    private buyHandGun(id: FoundGunId): void {
        const res = purchaseHandGun(id);
        this.progress = res.progress;
        this.mainMenu.setBank(this.progress.bank);
        if (!res.ok) { this.garage.setError('Could not save purchase — browser storage is blocked or full.'); this.garage.render(this.progress); return; }
        this.garage.render(this.progress);
        if (res.bought) {
            gameAnalytics.track('weapon_purchased', { weapon_id: id, price: HandGunPrices[id] ?? 0 });
            gameAnalytics.purchaseCompleted({ purchase_type: 'weapon', item_id: id, coin_cost: HandGunPrices[id] ?? 0 });
            this.audio?.coin();
        }
    }

    private pickHandGun(id: FoundGunId | null): void {
        const res = pickHandGunAndSave(id);
        this.progress = res.progress;
        if (!res.ok) this.garage.setError('Could not save the weapon choice — browser storage is blocked or full.');
        this.garage.render(this.progress);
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
            // Asked of the game, not remembered: a run can end in a different car than it began in.
            if (!this.game || this.game.vehicleId === id) return;
            await this.game.setVehicle(vehicleDef(id));
        };
        const task = this.vehicleSwap.then(swap, swap);
        this.vehicleSwap = task.catch(() => {});
        return task;
    }

    /** The relay session, made on first use (the lobby). */
    private netSession(): NetSession {
        if (!this.session) {
            this.session = new NetSession();
            this.listenSession(this.session);
        }
        return this.session;
    }

    private listenSession(s: NetSession): void {
        s.onRoom = (room) => this.lobby.roomChanged(room);
        s.onCreated = (room) => gameAnalytics.multiplayerWorldCreated({ players: room.players.length });
        s.onError = (reason) => {
            this.lobby.error(reason);
            if (!this.lobby.visible && this.pending === 'match') this.matchClosed(reason);
        };
        s.onStatus = (st) => {
            this.lobby.statusChanged(st);
            const inMatch = !!this.game?.multiplayer || this.pending === 'match';
            this.netStatus.hidden = !(inMatch && st === 'reconnecting');
            this.netStatus.textContent = 'Connection lost: reconnecting…';
        };
        s.onStart = (match) => void this.startMatch(match);
        s.onClosed = (reason) => this.matchClosed(reason);
        s.onEnd = () => { if (this.lobby.visible && s.room) this.lobby.roomChanged(s.room); };
    }

    private openLobby(code?: string | null): void {
        this.lobby.open(() => this.mainMenu.el.querySelector<HTMLButtonElement>('.btn.primary')?.focus(), code);
    }

    /**
     * The host pressed Start (or we joined a running match). The match is played in the host's
     * world: if that isn't the one built here, reload into it (the session survives the reload
     * and rejoins; see the constructor).
     */
    private async startMatch(match: MatchInfo): Promise<void> {
        if (this.game?.multiplayer) return; // already in it
        this.lobby.hide();
        if (match.seed !== (this.game?.seed ?? this.settings.seed)) {
            this.mainMenu.hide();
            this.loading.set(0.05, 'Joining the match…');
            this.loading.show();
            this.reloadPage();
            return;
        }
        if (!this.game) {
            this.pending = 'match';
            this.mainMenu.hide();
            this.loading.set(0.1, 'Loading truck, trees and sounds…');
            this.loading.show();
            return;
        }
        await this.enterMatch(match);
    }

    /** Into the match in this world: a fresh run at our seat on the start line, friends around. */
    private async enterMatch(match: MatchInfo): Promise<void> {
        const game = this.game, session = this.session;
        if (!game || !session) return;
        // Phones: wait until the phone is turned sideways (the rotate cover is up meanwhile).
        while (isPortraitPhone()) await new Promise((r) => setTimeout(r, 400));
        // The seat comes with the room info: wait for the rejoin after a reload.
        for (let i = 0; i < 50 && !session.me; i++) await new Promise((r) => setTimeout(r, 100));
        if (!session.match) return; // the room closed meanwhile
        await this.showVehicle(this.progress.equipped).catch((err) => {
            console.warn('Could not load the equipped vehicle; driving the current one:', err);
        });
        this.applyProgress();
        this.runId = newRunId();
        this.runSaved = false;
        this.runFinished = false;
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.mainMenu.hide();
        this.lobby.hide();
        game.startNet(session, match);
        gameAnalytics.track('match_started', { mode: match.mode, difficulty: match.difficulty, players: session.players.length });
        gameAnalytics.gameStarted({ difficulty: String(match.difficulty), vehicle: this.progress.equipped, weapon: this.progress.equippedWeapon, multiplayer: true });
        gameLog.info('multiplayer match started', { mode: match.mode, players: session.players.length });
        game.difficulty = toDifficultyLevel(match.difficulty);
        // Carrying on a saved co-op world (a room opened from it, or back into the room where friends
        // are still playing it): our truck comes back where it was. The clock is the host's either way.
        let resume: CoopWorld | null = null;
        try {
            if (sessionStorage.getItem(COOP_RESUME)) {
                sessionStorage.removeItem(COOP_RESUME);
                const s = loadCoopWorld();
                if (s && match.mode === 'coop' && s.seed === match.seed) resume = { ...s, vehicleId: this.progress.equipped };
            }
        } catch { /* storage blocked */ }
        this.coopSlotOurs = match.mode === 'coop' && (!!resume || !loadCoopWorld());
        this.world = coopWorldKey(session.room?.code, match.seed);
        if (resume) this.progress = carryWorld(coopWorldKey(resume.room, match.seed), this.world);
        const dead = match.mode === 'coop' && worldMark(this.progress, this.world).down;
        game.restart('loading', resume ?? undefined);
        if (resume) this.progress = recordSkipped(this.runId, resume.stats);
        this.waitForWorld(dead ? () => game.layDown() : undefined);
        const others = session.players.length - 1;
        game.hud.toast(others > 0 ? `${others} ${others === 1 ? 'friend' : 'friends'} in the match` : 'Waiting for friends…', 3, 'car');
    }

    /** Leave the match for good (pause → Leave, game over → Quit). Coins are banked by the caller. */
    private leaveMatch(): void {
        this.game?.stopNet();
        this.session?.leave();
        this.session = null;
        try { sessionStorage.removeItem(COOP_RESUME); } catch { /* blocked */ } // left on purpose: only Continue brings it back
        this.netStatus.hidden = true;
    }

    /** The room is gone (host left, connection lost for good): back to the menu with the reason. */
    private matchClosed(reason: string): void {
        this.netStatus.hidden = true;
        this.autosave(); // while the room's code is still known
        try { sessionStorage.removeItem(COOP_RESUME); } catch { /* blocked */ }
        this.session = null;
        this.lobby.roomClosed(reason);
        if (this.pending === 'match') {
            this.pending = null;
            this.loading.hide();
            this.mainMenu.open(this.input.bindings);
        }
        if (this.game?.multiplayer) {
            this.finalizeCurrentRun(); // bank what was collected
            this.game.stopNet();
            this.pauseMenu.hide();
            this.revive.hide();
            this.gameOver.hide();
            this.game.restart('menu');
            this.mainMenu.setBank(this.progress.bank);
            this.mainMenu.open(this.input.bindings);
        }
        this.mainMenu.setStatus(reason);
    }

    /** Settings → Controls → Arrange buttons: the settings step aside while the buttons are moved. */
    private arrangeButtons(): void {
        this.touchEditor ??= new TouchLayoutEditor(this.settings, this.input, () => this.applySettings());
        this.settingsMenu.hide();
        this.touchEditor.open(() => this.settingsMenu.reopen());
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
        this.finalizeCurrentRun();
        if (!this.game.multiplayer) this.discardSave();
        // The next run uses whatever the garage has equipped (buying/equipping on the game-over
        // screen can change it without a live preview).
        if (this.game.state === 'paused') this.game.setState('menu');
        await this.showVehicle(this.progress.equipped).catch((err) => {
            console.warn('Could not load the equipped vehicle; restarting in the current one:', err);
        });
        this.runId = newRunId();
        this.runSaved = false;
        this.runFinished = false;
        this.applyProgress();
        gameAnalytics.track('run_restarted', { difficulty: this.settings.difficulty, multiplayer: this.game.multiplayer });
        gameAnalytics.gameStarted({ difficulty: this.settings.difficulty, vehicle: this.progress.equipped, weapon: this.progress.equippedWeapon, multiplayer: this.game.multiplayer });
        this.pauseMenu.hide();
        this.gameOver.hide();
        this.game.restart();
        this.waitForWorld();
    }

    /** Back to the main menu: the car goes back to the start and waits there behind the menu. */
    private toMenu(): void {
        if (!this.game) return;
        this.autosave(); // the world as we leave it, for Continue
        if (this.game.multiplayer) {
            this.finalizeCurrentRun(); // bank the match's coins first (multiplayer banks them all)
            this.leaveMatch();
        }
        // A saved run isn't over: its saved coins are already in the bank (Continue resumes from the save).
        // A run that couldn't be saved is over.
        this.trackPlay(true);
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

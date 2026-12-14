import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';
import type { DayNight } from '@/environment/DayNight';

type Range = [number, number];
const between = ([a, b]: Range) => a + Math.random() * (b - a);

/** The kinds of weather that take turns (more later: snow, fog…). */
export type WeatherSpell = 'clear' | 'storm';

/**
 * The weather (M9, spells in M11). It comes in spells of a day or two of game time: clear, hazy
 * sunshine with no rain at all (day or night), then storm, with a dark sky and showers that
 * come and go (day and night) and thunder. A run starts clear. Between spells the sky covers
 * over or clears in a couple of game hours.
 * `rain` (0..1) is how hard it's raining right now and fades in and out; `wetness` (0..1) is
 * how soaked the ground is, which lags behind (it dries slowly) and is what makes the tyres
 * slip. Scene effects live elsewhere (Rain.ts draws the streaks); this only decides the
 * weather and tints the light.
 */
export class Weather {
    rain = 0;
    wetness = 0;
    /** Off in Settings: always clear. */
    enabled = true;
    /** Debug / testing: 'rain' or 'clear' overrides the schedule. */
    force: 'auto' | 'rain' | 'clear' = 'auto';
    /** Multiplayer guests: the host's rain (0..1) replaces the local schedule; null = own schedule. */
    remote: number | null = null;
    /** Multiplayer guests: the host's cloud cover (0..1); null = own (or an older host that doesn't send it). */
    remoteCloud: number | null = null;
    /** Lightning: 1 at a strike, fading in a fraction of a second (it lights up the sky and ground). */
    flash = 0;
    /** The weather now, and game hours until it turns. */
    spell: WeatherSpell = 'clear';
    spellHours = 0;
    private thunderTimer = 8;
    private target = 0;
    private timer: number;
    /** Cloud cover now (0..1), easing towards the spell's. */
    private overcast: number;
    private cfg = GameplayConfig.weather;

    constructor() {
        this.timer = between(this.cfg.firstRain);
        this.spellHours = between(this.cfg.spells.clear.hours);
        this.overcast = this.cfg.spells.clear.overcast;
    }

    /** A new run: clear weather for a day or two, dry ground. */
    reset(): void {
        this.rain = this.wetness = this.target = this.flash = 0;
        this.timer = between(this.cfg.firstRain);
        this.spell = 'clear';
        this.spellHours = between(this.cfg.spells.clear.hours);
        this.overcast = this.cfg.spells.clear.overcast;
    }

    /** Start a spell now (debug, or when the time comes). */
    setSpell(spell: WeatherSpell): void {
        this.spell = spell;
        this.spellHours = between(this.cfg.spells[spell].hours);
        this.timer = spell === 'storm' ? between(this.cfg.firstRain) : 0;
        if (spell === 'clear') this.target = 0;
    }

    /** The rain level being faded towards (the host sends this to the guests). */
    get goal(): number {
        return !this.enabled || this.force === 'clear' ? 0 : this.force === 'rain' ? 1 : this.target;
    }

    /**
     * `dt` seconds of play, `hours` game hours passed in them. Returns what the player should be
     * told about: 'storm' / 'clear' when the weather turns, 'rain' when a shower starts, or null.
     */
    update(dt: number, hours = 0): 'storm' | 'clear' | 'rain' | null {
        const c = this.cfg;
        let started = false;
        let turned: WeatherSpell | null = null;
        if (this.remote !== null) {
            // Guest: the host's weather, faded in at the usual rate.
            started = this.target === 0 && this.remote > 0;
            this.target = this.remote;
            if (this.remoteCloud !== null) this.overcast = this.remoteCloud;
        } else {
            this.spellHours -= hours;
            if (this.spellHours <= 0) {
                this.setSpell(this.spell === 'clear' ? 'storm' : 'clear');
                turned = this.spell;
            }
            // Showers only in a storm: dry spells and showers take turns.
            if (this.spell === 'storm') {
                this.timer -= dt;
                if (this.timer <= 0) {
                    if (this.target > 0) {
                        this.target = 0;
                        this.timer = between(c.clearSeconds);
                    } else {
                        this.target = 0.55 + Math.random() * 0.45; // drizzle … downpour
                        this.timer = between(c.rainSeconds);
                        started = true;
                    }
                }
            } else {
                this.target = 0;
            }
            // The sky covers over / clears in a couple of game hours.
            const want = c.spells[this.spell].overcast, step = hours / c.spells.turnHours;
            this.overcast = want > this.overcast ? Math.min(want, this.overcast + step) : Math.max(want, this.overcast - step);
        }
        const want = !this.enabled || this.force === 'clear' ? 0 : this.force === 'rain' ? 1 : this.target;
        if (want > 0 && this.rain === 0 && this.force === 'rain') started = true;
        const step = dt / c.fadeSeconds;
        if (this.force !== 'auto') this.rain = want; // forced (debug / ?rain): at once
        else this.rain = want > this.rain ? Math.min(want, this.rain + step) : Math.max(want, this.rain - step);
        // The ground soaks up quickly in rain and dries slowly after.
        this.wetness = this.rain > this.wetness
            ? Math.min(this.rain, this.wetness + dt / 8)
            : Math.max(this.rain, this.wetness - dt / c.dryingSeconds);
        if (!this.enabled) return null;
        if (turned) return turned;
        return started && want > 0 ? 'rain' : null;
    }

    /**
     * Per frame (seconds of play): now and then in heavy rain, lightning strikes. Returns the
     * delay (s) until its thunder is heard (further away = longer), or null.
     */
    lightning(dt: number): number | null {
        this.flash = Math.max(0, this.flash - dt * 6);
        if (this.rain < this.cfg.thunderRain) return null;
        this.thunderTimer -= dt;
        if (this.thunderTimer > 0) return null;
        this.thunderTimer = between(this.cfg.thunderGap);
        this.flash = 0.6 + Math.random() * 0.4;
        return 0.2 + Math.random() * 2.3;
    }

    /** How cloudy the sky is (0..1): the spell's cover, or the rain if that's heavier. None with weather off. */
    get cloud(): number {
        if (!this.enabled || this.force === 'clear') return 0;
        if (this.force === 'rain') return 1;
        return Math.max(this.overcast, this.rain);
    }

    /** Tyre grip multiplier for the current wetness. */
    get grip(): number {
        return 1 - (1 - this.cfg.wetGrip) * this.wetness;
    }

    /**
     * Storm light: darken the sun, flatten the sky light and turn the fog a cold slate grey, by the
     * cloud cover (after DayNight has worked out the time of day).
     */
    tint(state: DayNight['state']): void {
        const r = this.cloud;
        if (r <= 0) return;
        state.sunIntensity *= 1 - 0.75 * r;
        state.moonIntensity *= 1 - 0.4 * r; // less than the sun: nights must stay playable
        state.hemiIntensity *= 1 - 0.2 * r;
        state.turbidity += 9 * r;
        state.rayleigh *= 1 - 0.4 * r;
        state.exposure *= 1 - 0.22 * r;
        // Cold, blue-grey storm light instead of warm sunshine.
        state.sunColor.lerp(_grey.setRGB(0.78, 0.82, 0.9), 0.6 * r);
        state.hemiSky.lerp(_grey.setRGB(0.55, 0.6, 0.68), 0.5 * r);
        const f = state.fogColor;
        const grey = (f.r + f.g + f.b) / 3 * 0.72;
        f.lerp(_grey.setRGB(grey * 0.92, grey * 0.98, grey * 1.1), 0.75 * r);
        // Lightning: a cold white flash over everything.
        if (this.flash > 0) {
            state.hemiIntensity += 2.2 * this.flash;
            state.hemiSky.lerp(_grey.setRGB(0.85, 0.9, 1), this.flash);
            f.lerp(_grey.setRGB(0.7, 0.74, 0.82), 0.6 * this.flash);
        }
    }
}

const _grey = new THREE.Color();

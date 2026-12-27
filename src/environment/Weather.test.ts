import { describe, expect, it } from 'vitest';
import { Weather } from '@/environment/Weather';
import { GameplayConfig } from '@/config/GameplayConfig';

const cfg = GameplayConfig.weather;
/** Normal speed: one game minute per real second, so 1 s of play = 1/60 game hour. */
const HOURS_PER_SECOND = 1 / 60;

/** Run `w` for `seconds` of play in 1 s steps; returns every message it gave and the most rain seen. */
function run(w: Weather, seconds: number) {
    const news: string[] = [];
    let maxRain = 0;
    for (let t = 0; t < seconds; t++) {
        const n = w.update(1, HOURS_PER_SECOND);
        if (n) news.push(n);
        maxRain = Math.max(maxRain, w.rain);
    }
    return { news, maxRain };
}

describe('weather spells', () => {
    it('the first day: a minute or two of sunshine, then the wind and the clouds build slowly, then rain', () => {
        for (let run_ = 0; run_ < 20; run_++) {
            const w = new Weather(), at: Record<string, number> = {};
            let wind = 0, cloud = w.cloud;
            for (let t = 1; t <= 260; t++) {
                const n = w.update(1, HOURS_PER_SECOND);
                if (n) at[n] ??= t;
                expect(w.cloud - cloud).toBeLessThan(0.06); // never suddenly
                cloud = w.cloud;
                if (at.storm === undefined) expect(w.wind).toBeCloseTo(0, 5);
                if (n === 'rain') wind = w.wind;
            }
            expect(at.storm).toBeGreaterThanOrEqual(60);
            expect(at.storm).toBeLessThanOrEqual(120);
            expect(at.rain - at.storm).toBeGreaterThanOrEqual(60); // it gathers for a while first
            expect(wind).toBeGreaterThan(0.6); // windy before the first drop
            expect(w.rain).toBeGreaterThan(0.5);
        }
    });

    it('later days start clear: no rain day or night, a mostly open sky', () => {
        const w = new Weather();
        w.reset(false);
        expect(w.spell).toBe('clear');
        // The shortest clear spell, less a minute: still clear all the way through.
        const { news, maxRain } = run(w, cfg.spells.clear.hours[0] * 60 - 60);
        expect(maxRain).toBe(0);
        expect(news).not.toContain('rain');
        expect(w.cloud).toBeCloseTo(cfg.spells.clear.overcast, 5);
    });

    it('turns stormy after the clear spell, with dark skies and showers, then clears again', () => {
        const w = new Weather();
        w.reset(false);
        const clearSeconds = w.spellHours * 60;
        const first = run(w, Math.ceil(clearSeconds) + 1);
        expect(first.news).toContain('storm');
        expect(w.spell).toBe('storm');
        const stormSeconds = w.spellHours * 60;
        // A few game hours in, the sky has covered over.
        run(w, cfg.spells.turnHours * 60 + 60);
        expect(w.cloud).toBeGreaterThanOrEqual(cfg.spells.storm.overcast - 1e-9);
        const storm = run(w, Math.ceil(stormSeconds));
        expect(storm.maxRain).toBeGreaterThan(0.5);
        expect(storm.news).toContain('rain');
        expect(storm.news).toContain('clear');
        expect(w.spell).toBe('clear');
        // The rain stops and the clouds open up again.
        run(w, cfg.spells.turnHours * 60 + cfg.fadeSeconds + 60);
        expect(w.rain).toBe(0);
        expect(w.cloud).toBeCloseTo(cfg.spells.clear.overcast, 5);
    });

    it('a new run starts clear again; weather off is always clear', () => {
        const w = new Weather();
        w.setSpell('storm');
        run(w, 3 * 3600);
        w.reset();
        expect(w.spell).toBe('clear');
        expect(w.rain).toBe(0);
        w.enabled = false;
        w.setSpell('storm');
        expect(run(w, 3 * 3600).maxRain).toBe(0);
        expect(w.cloud).toBe(0);
    });

    it('guests follow the host: its rain and its cloud cover', () => {
        const w = new Weather();
        w.remote = 0.8;
        w.remoteCloud = 0.9;
        run(w, cfg.fadeSeconds + 5);
        expect(w.rain).toBeCloseTo(0.8, 5);
        expect(w.cloud).toBeCloseTo(0.9, 5);
    });
});

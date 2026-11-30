import { h } from '@/ui/dom';

export interface HudState {
    speedKmh: number;
    /** "R", "N", "1"… */
    gear: string;
    /** 0..1 */
    boost: number;
    /** 0..1 */
    fuel: number;
    /** 0..1 */
    health: number;
    coins: number;
    /** Compass bearing of the view in degrees: 0 = north (+Z), 90 = east (+X). */
    bearing: number;
}

const PX_PER_DEG = 2;
const COMPASS_WIDTH = 320; // matches .compass width in ui.css (the strip is centred by measuring it)

/**
 * Heads-up display. Text is only rewritten when a value changes, at most 10× a second;
 * the compass strip moves every frame (a cheap CSS transform).
 */
export class HUD {
    readonly el: HTMLDivElement;
    private speed = h('span', { class: 'speed' }, '0');
    private gear = h('div', { class: 'gear' }, 'N');
    private boostFill = h('div');
    private fuelMeter = h('div', { class: 'meter fuel' });
    private fuelFill = h('div', { class: 'fill' });
    private healthMeter = h('div', { class: 'meter health' });
    private healthFill = h('div', { class: 'fill' });
    private coins = h('div', { class: 'coins' }, '🪙 0');
    private compass = h('div', { class: 'compass' });
    private strip = h('div', { class: 'strip' });
    private toastEl = h('div', { class: 'toast' });
    private help = h('div', { class: 'help' });
    private last: Record<string, string | number> = {};
    private sinceText = 1;
    private toastTimer = 0;
    private helpTimer = 0;

    constructor() {
        this.fuelMeter.append(h('span', {}, '⛽'), h('div', { class: 'track' }, this.fuelFill));
        this.healthMeter.append(h('span', {}, '🔧'), h('div', { class: 'track' }, this.healthFill));
        this.fuelMeter.title = 'Fuel';
        this.healthMeter.title = 'Vehicle health';
        this.compass.append(this.strip);
        this.buildCompass();

        this.el = h('div', { class: 'hud' },
            this.compass,
            this.coins,
            this.toastEl,
            h('div', { class: 'vitals' }, this.fuelMeter, this.healthMeter),
            h('div', { class: 'speedo' },
                h('div', {}, this.speed, h('span', { class: 'unit' }, 'km/h')),
                this.gear,
                h('div', { class: 'boost', title: 'Boost' }, this.boostFill)),
            this.help,
        );
        this.el.hidden = true;
        document.body.append(this.el);
    }

    setVisible(show: boolean): void { this.el.hidden = !show; }

    /** Per frame. */
    update(s: HudState, dt: number): void {
        // Compass: centre the current bearing (the strip covers −180°…540°, so no wrap is visible).
        const b = ((s.bearing % 360) + 360) % 360;
        this.strip.style.transform = `translateX(${COMPASS_WIDTH / 2 - (b + 180) * PX_PER_DEG}px)`;

        if (this.toastTimer > 0) {
            this.toastTimer -= dt;
            if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
        }
        if (this.helpTimer > 0) {
            this.helpTimer -= dt;
            if (this.helpTimer <= 0) this.help.style.opacity = '0';
        }

        this.sinceText += dt;
        if (this.sinceText < 0.1) return;
        this.sinceText = 0;
        this.set('speed', Math.round(s.speedKmh), (v) => { this.speed.textContent = String(v); });
        this.set('gear', s.gear, (v) => { this.gear.textContent = String(v); });
        this.set('boost', Math.round(s.boost * 50), (v) => { this.boostFill.style.width = `${(v as number) * 2}%`; });
        this.set('fuel', Math.round(s.fuel * 200), (v) => {
            this.fuelFill.style.width = `${(v as number) / 2}%`;
            this.fuelMeter.classList.toggle('low', s.fuel < 0.2);
        });
        this.set('health', Math.round(s.health * 200), (v) => {
            this.healthFill.style.width = `${(v as number) / 2}%`;
            this.healthMeter.classList.toggle('low', s.health < 0.25);
        });
        this.set('coins', s.coins, (v) => { this.coins.textContent = `🪙 ${v}`; });
    }

    /** Short message at the top of the screen. */
    toast(text: string, seconds = 1.6): void {
        this.toastEl.textContent = text;
        this.toastEl.classList.add('show');
        this.toastTimer = seconds;
    }

    /** Control hints along the bottom for the first seconds of a run. */
    showHelp(text: string, seconds = 18): void {
        this.help.textContent = text;
        this.help.style.opacity = '1';
        this.helpTimer = seconds;
    }

    private set(key: string, value: string | number, apply: (v: string | number) => void): void {
        if (this.last[key] === value) return;
        this.last[key] = value;
        apply(value);
    }

    private buildCompass(): void {
        const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
        for (let d = -180; d <= 540; d += 15) {
            const deg = ((d % 360) + 360) % 360;
            const name = names[deg];
            const label = h('span', { class: name ? (name.length === 1 ? 'cardinal' : '') + (deg === 0 ? ' north' : '') : '' },
                name ?? (deg % 45 === 0 ? '' : '·'));
            label.style.left = `${(d + 180) * PX_PER_DEG}px`;
            this.strip.append(label);
        }
    }
}

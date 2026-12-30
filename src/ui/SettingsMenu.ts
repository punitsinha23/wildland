import { h, Layer } from '@/ui/dom';
import { applyBrightness, applyPreset, detectQuality, type PlayerSettings, type QualityLevel } from '@/config/Settings';
import { WorldConfig } from '@/config/WorldConfig';
import { DefaultBindings, RebindableActions, isTouchDevice, keyLabel, resolveBindings, type Action, type InputManager } from '@/input/InputManager';

type Tab = 'graphics' | 'controls' | 'audio';

/**
 * Player settings, in three tabs. Every change is applied immediately (live preview)
 * through `onChange`, which also saves.
 */
export class SettingsMenu extends Layer {
    private s: PlayerSettings;
    private input: InputManager;
    private onChange: () => void;
    private onClose: () => void = () => {};
    private refreshers: (() => void)[] = [];
    private pages = {} as Record<Tab, HTMLElement>;
    private tabs = {} as Record<Tab, HTMLButtonElement>;
    private keyRows = h('div', { class: 'keys' });
    private listening: HTMLButtonElement | null = null;
    private onArrange: () => void;

    /** `onArrange`: open the touch-button editor (touch screens only). */
    constructor(settings: PlayerSettings, input: InputManager, onChange: () => void, onCredits: () => void, onArrange: () => void = () => {}) {
        super('settings dim');
        this.s = settings;
        this.input = input;
        this.onChange = onChange;
        this.onArrange = onArrange;

        this.pages.graphics = this.graphicsPage();
        this.pages.controls = this.controlsPage();
        this.pages.audio = this.audioPage();
        // Only the page scrolls: title, tabs and Back stay put (matters on short phone screens).
        for (const page of Object.values(this.pages)) page.classList.add('panel-scroll');
        const tabBar = h('div', { class: 'tabs', role: 'tablist' });
        for (const [t, label] of [['graphics', 'Graphics'], ['controls', 'Controls'], ['audio', 'Audio']] as [Tab, string][]) {
            this.tabs[t] = h('button', { class: 'tab', role: 'tab', onclick: () => this.select(t) }, label);
            tabBar.append(this.tabs[t]);
        }

        this.el.append(h('div', { class: 'panel' },
            h('h2', {}, 'Settings'),
            tabBar,
            this.pages.graphics, this.pages.controls, this.pages.audio,
            h('div', { class: 'settings-footer' },
                h('span', { class: 'hint' }, 'Changes apply right away and are saved.'),
                h('span', { class: 'settings-buttons' },
                    h('button', { class: 'btn small', onclick: onCredits }, 'Credits'),
                    h('button', { class: 'btn', onclick: () => this.close() }, 'Back')),
            ),
        ));
        this.select('graphics');
    }

    /** Open on top of whatever is showing; `onClose` runs when Back / Esc closes it. */
    open(onClose: () => void): void {
        this.onClose = onClose;
        this.refresh();
        this.show();
    }

    /** Back from a screen it opened (the button editor), with what changed there showing. */
    reopen(): void {
        this.refresh();
        this.show();
    }

    close(): void {
        this.stopListening();
        this.hide();
        this.onClose();
    }

    private select(t: Tab): void {
        for (const k of Object.keys(this.pages) as Tab[]) {
            this.pages[k].hidden = k !== t;
            this.tabs[k].classList.toggle('active', k === t);
            this.tabs[k].setAttribute('aria-selected', String(k === t));
        }
        this.stopListening();
    }

    private refresh(): void {
        this.refreshers.forEach((r) => r());
        this.buildKeyRows();
    }

    private changed(graphics = false): void {
        // Hand-tuning a graphics option means the player is choosing now, not the device.
        if (graphics) { this.s.quality = 'custom'; this.s.qualityAuto = false; }
        this.onChange();
        this.refresh();
    }

    // --- pages -------------------------------------------------------------------

    private graphicsPage(): HTMLElement {
        const s = this.s;
        const page = h('div');
        page.append(
            this.range('Brightness', 0.4, 2, 0.05, () => s.brightness, (v) => { s.brightness = v; applyBrightness(s); },
                (v) => `${Math.round(v * 100)}%`, false),
            this.select_('Gore', [['full', 'Full'], ['low', 'Low (little blood, no parts lying about)']], () => s.gore, (v) => { s.gore = v as 'full' | 'low'; this.changed(); }),
            this.check('Vehicle headlights and flashlight', () => s.lightsEnabled, (v) => { s.lightsEnabled = v; this.changed(); }),
            this.check('Automatic (best for this device)', () => s.qualityAuto, (v) => {
                s.qualityAuto = v;
                s.qualityAutoTuned = false;
                if (v) applyPreset(s, detectQuality());
                this.changed();
            }),
            this.qualitySlider(),
            this.range('Render distance', 2, 12, 1, () => s.viewRadius, (v) => { s.viewRadius = v; },
                (v) => `${Math.round(v * WorldConfig.chunkSize / 10) * 10} m`),
            this.select_('Shadows', [['0', 'Off'], ['512', 'Low'], ['1024', 'Medium'], ['2048', 'High']],
                () => String(s.shadowMapSize), (v) => { s.shadowMapSize = Number(v); this.changed(true); }),
            this.check('Trees cast shadows', () => s.vegetationShadows, (v) => { s.vegetationShadows = v; this.changed(true); }),
            this.range('Tree density', 0, 1, 0.1, () => s.treeDensity, (v) => { s.treeDensity = v; }, (v) => `${Math.round(v * 100)}%`),
            this.range('Tree distance', 1, 8, 1, () => s.treeRadius, (v) => { s.treeRadius = v; },
                (v) => `${Math.round(v * WorldConfig.chunkSize / 10) * 10} m`),
            this.range('Grass distance', 0, 120, 10, () => s.grassRadius, (v) => { s.grassRadius = v; }, (v) => (v ? `${v} m` : 'Off')),
            this.range('Resolution scale', 0.5, 1, 0.05, () => s.resolutionScale, (v) => { s.resolutionScale = v; }, (v) => `${Math.round(v * 100)}%`),
            this.check('Bloom & colour grading', () => s.postEffects, (v) => { s.postEffects = v; this.changed(true); }),
            this.check('Smooth edges (needs bloom & grading)', () => s.antialiasing, (v) => { s.antialiasing = v; this.changed(true); }),
            this.check('Contact shadows (needs bloom & grading)', () => s.ambientOcclusion, (v) => { s.ambientOcclusion = v; this.changed(true); }),
            this.check('Reflections & sun rays (needs bloom & grading)', () => s.lightEffects, (v) => { s.lightEffects = v; this.changed(true); }),
            this.check('Detailed ground', () => s.groundDetail, (v) => { s.groundDetail = v; this.changed(true); }),
            this.check('Finest edges and ground (slower)', () => s.fineDetail, (v) => { s.fineDetail = v; this.changed(true); }),
            this.check('Detailed zombies', () => s.zombieDetail, (v) => { s.zombieDetail = v; this.changed(true); }),
            this.check('Wheel dust', () => s.dust, (v) => { s.dust = v; this.changed(true); }),
            this.check('Rain showers', () => s.weather, (v) => { s.weather = v; this.changed(); }),
        );
        return page;
    }

    private controlsPage(): HTMLElement {
        const s = this.s;
        const lookSpeed = this.range(isTouchDevice() ? 'Look speed' : 'Mouse look speed', 0.3, 2.5, 0.1,
            () => s.mouseSensitivity, (v) => { s.mouseSensitivity = v; }, (v) => `${v.toFixed(1)}×`, false);
        const invert = this.check('Invert camera up/down', () => s.invertCameraY, (v) => { s.invertCameraY = v; this.changed(); });
        const footView = this.select_('View on foot', [['third', 'Third person (over the shoulder)'], ['first', 'First person']],
            () => s.footView, (v) => { s.footView = v as 'third' | 'first'; this.changed(); });
        const headMotion = this.range('First-person head sway & blur', 0, 1.5, 0.1, () => s.headMotion, (v) => { s.headMotion = v; },
            (v) => (v ? `${Math.round(v * 100)}%` : 'Off'), false);
        // Touch: no keys to rebind, and the gun always aims itself (both thumbs are driving).
        const tips = this.check('Tips for new players', () => s.tips, (v) => { s.tips = v; this.changed(); });
        const tipsAgain = h('div', { style: 'margin-top:10px;text-align:right' },
            h('button', { class: 'btn small', onclick: () => { s.seenTips = []; s.tips = true; this.changed(); } }, 'Show all tips again'));
        if (isTouchDevice()) {
            const size = this.range('Button size', 0.8, 1.3, 0.05, () => s.touchSize, (v) => { s.touchSize = v; }, (v) => `${Math.round(v * 100)}%`, false);
            const arrange = this.row('On-screen buttons', h('button', { class: 'btn small', onclick: () => this.onArrange() }, 'Arrange buttons'));
            return h('div', {}, footView, headMotion, invert, lookSpeed, arrange, size, tips, tipsAgain);
        }
        return h('div', {},
            footView,
            headMotion,
            invert,
            this.select_('Gun aiming', [['auto', 'Automatic (nearest zombie ahead)'], ['manual', 'Manual (where the camera looks)']],
                () => s.aimMode, (v) => { s.aimMode = v as 'auto' | 'manual'; this.changed(); }),
            lookSpeed,
            tips,
            tipsAgain,
            h('div', { class: 'label' }, 'Keys'),
            h('div', { class: 'hint' }, 'Click a key, then press the new one. Esc cancels, Backspace clears.'),
            this.keyRows,
            h('div', { style: 'margin-top:12px;text-align:right' },
                h('button', { class: 'btn small', onclick: () => { s.keyBindings = {}; this.changed(); } }, 'Reset keys to default')),
        );
    }

    private audioPage(): HTMLElement {
        const s = this.s;
        const pct = (v: number) => `${Math.round(v * 100)}%`;
        return h('div', {},
            this.range('Master volume', 0, 1, 0.05, () => s.masterVolume, (v) => { s.masterVolume = v; }, pct, false),
            this.range('Engine', 0, 1, 0.05, () => s.engineVolume, (v) => { s.engineVolume = v; }, pct, false),
            this.range('Effects', 0, 1, 0.05, () => s.effectsVolume, (v) => { s.effectsVolume = v; }, pct, false),
            this.range('Music', 0, 1, 0.05, () => s.musicVolume, (v) => { s.musicVolume = v; }, pct, false),
            this.check('Mute', () => s.muted, (v) => { s.muted = v; this.changed(); }),
        );
    }

    // --- key rebinding -----------------------------------------------------------

    private buildKeyRows(): void {
        const b = resolveBindings(this.s.keyBindings);
        this.keyRows.replaceChildren(...RebindableActions.map(({ action, label }) => {
            const slots = [0, 1].map((slot) => {
                const btn = h('button', { class: 'btn small keybtn' }, keyLabel(b[action][slot]));
                btn.addEventListener('click', () => this.listen(btn, action, slot));
                return btn;
            });
            return h('div', { class: 'row' }, h('label', {}, label), h('div', { class: 'ctl' }, ...slots));
        }));
    }

    private listen(btn: HTMLButtonElement, action: Action, slot: number): void {
        this.stopListening();
        this.listening = btn;
        btn.classList.add('listening');
        btn.textContent = 'Press key…';
        this.input.captureNextKey((code) => {
            this.listening = null;
            if (code === 'Escape') { this.buildKeyRows(); return; }
            // Pause and debug keys are fixed, so nobody can lock themselves out of the menu.
            if (DefaultBindings.pause.includes(code) || DefaultBindings.debug.includes(code)) {
                btn.textContent = 'Reserved';
                setTimeout(() => this.buildKeyRows(), 700);
                return;
            }
            const all = resolveBindings(this.s.keyBindings);
            const keys = all[action];
            if (code === 'Backspace' || code === 'Delete') {
                keys.splice(slot, 1);
            } else {
                // A key does one thing: take it away from any other action first.
                for (const { action: other } of RebindableActions) {
                    if (other !== action) {
                        const i = all[other].indexOf(code);
                        if (i >= 0) { all[other].splice(i, 1); this.s.keyBindings[other] = all[other]; }
                    }
                }
                const existing = keys.indexOf(code);
                if (existing >= 0) keys.splice(existing, 1);
                keys.splice(Math.min(slot, keys.length), slot < keys.length ? 1 : 0, code);
            }
            this.s.keyBindings[action] = keys;
            this.changed();
        });
    }

    private stopListening(): void {
        if (!this.listening) return;
        this.listening = null;
        this.input.captureNextKey(null);
        this.buildKeyRows();
    }

    // --- control builders --------------------------------------------------------

    private row(label: string, ...ctl: HTMLElement[]): HTMLElement {
        const id = `set-${label.toLowerCase().replace(/[^a-z]+/g, '-')}`;
        ctl[0].id = id;
        return h('div', { class: 'row' }, h('label', { for: id }, label), h('div', { class: 'ctl' }, ...ctl));
    }

    private range(label: string, min: number, max: number, step: number, get: () => number, set: (v: number) => void,
        format: (v: number) => string, graphics = true): HTMLElement {
        const input = h('input', { type: 'range', min, max, step });
        const out = h('output');
        const show = () => { input.value = String(get()); out.textContent = format(get()); };
        input.addEventListener('input', () => { set(Number(input.value)); out.textContent = format(Number(input.value)); if (!graphics) this.onChange(); });
        // Graphics rebuilds are expensive: apply when the slider is released, not on every step.
        input.addEventListener('change', () => this.changed(graphics));
        this.refreshers.push(show);
        return this.row(label, input, out);
    }

    /** Low / Medium / High in one slider. Moving it takes over from automatic. */
    private qualitySlider(): HTMLElement {
        const levels: QualityLevel[] = ['low', 'medium', 'high'];
        const names = { low: 'Low', medium: 'Medium', high: 'High', custom: 'Custom' };
        const input = h('input', { type: 'range', min: 0, max: 2, step: 1, 'aria-label': 'Graphics quality' });
        const out = h('output', { class: 'quality-out' });
        const show = () => {
            const q = this.s.quality;
            input.value = String(q === 'custom' ? 1 : levels.indexOf(q));
            out.textContent = names[q];
        };
        input.addEventListener('input', () => { out.textContent = names[levels[Number(input.value)]]; });
        input.addEventListener('change', () => {
            this.s.qualityAuto = false;
            applyPreset(this.s, levels[Number(input.value)]);
            this.changed();
        });
        this.refreshers.push(show);
        return this.row('Graphics quality', input, out);
    }

    private check(label: string, get: () => boolean, set: (v: boolean) => void): HTMLElement {
        const input = h('input', { type: 'checkbox' });
        input.addEventListener('change', () => set(input.checked));
        this.refreshers.push(() => { input.checked = get(); });
        return this.row(label, input);
    }

    private select_(label: string, options: [string, string][], get: () => string, set: (v: string) => void): HTMLElement {
        const sel = h('select', {}, ...options.map(([v, t]) => h('option', { value: v }, t)));
        sel.addEventListener('change', () => set(sel.value));
        this.refreshers.push(() => { sel.value = get(); });
        return this.row(label, sel);
    }
}

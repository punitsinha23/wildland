import { h, Layer } from '@/ui/dom';
import { TouchControls } from '@/ui/TouchControls';
import type { PlayerSettings } from '@/config/Settings';
import type { InputManager } from '@/input/InputManager';

/** Kept this far inside the screen's edges (px), so a button can't be lost off it. */
const MARGIN = 4;

/**
 * Settings → Controls → Arrange buttons (touch only): the on-screen buttons, in the car or on
 * foot, to drag wherever the thumbs want them. Each move is saved right away (`onChange`);
 * Reset puts the mode's buttons back.
 *
 * It shows its own copy of the controls, so it works from the main menu as well as mid-run, and
 * nothing it touches reaches the game.
 */
export class TouchLayoutEditor extends Layer {
    private s: PlayerSettings;
    private input: InputManager;
    private onChange: () => void;
    private onClose: () => void = () => {};
    private controls: TouchControls | null = null;
    private onFoot = false;
    private modeTabs: Record<'car' | 'foot', HTMLButtonElement>;
    private size: HTMLInputElement;
    private hint = h('div', { class: 'arrange-hint' }, 'Drag a button to move it');
    /** The button being dragged: where the finger started and the button's offset then (vmin). */
    private drag: { id: string; el: HTMLElement; pointer: number; x: number; y: number; from: [number, number]; box: DOMRect } | null = null;
    private ids = new Map<Element, string>();

    constructor(settings: PlayerSettings, input: InputManager, onChange: () => void) {
        super('touch-arrange');
        this.s = settings;
        this.input = input;
        this.onChange = onChange;
        this.modeTabs = {
            car: h('button', { class: 'tab', role: 'tab', onclick: () => this.mode(false) }, 'In the car'),
            foot: h('button', { class: 'tab', role: 'tab', onclick: () => this.mode(true) }, 'On foot'),
        };
        this.size = h('input', { type: 'range', min: 0.8, max: 1.3, step: 0.05, 'aria-label': 'Button size' });
        this.size.addEventListener('input', () => { this.s.touchSize = Number(this.size.value); this.changed(); });
        this.el.append(
            this.hint,
            h('div', { class: 'arrange-bar' },
                h('div', { class: 'tabs', role: 'tablist' }, this.modeTabs.car, this.modeTabs.foot),
                h('label', { class: 'arrange-size' }, 'Size', this.size),
                h('button', { class: 'btn small', onclick: () => this.reset() }, 'Reset'),
                h('button', { class: 'btn small primary', onclick: () => this.close() }, 'Done'),
            ),
        );
        this.el.addEventListener('pointerdown', (e) => this.grab(e));
        this.el.addEventListener('pointermove', (e) => this.move(e));
        this.el.addEventListener('pointerup', (e) => this.drop(e));
        this.el.addEventListener('pointercancel', (e) => this.drop(e));
        this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    /** Open on top of the settings; `onClose` runs when Done closes it. */
    open(onClose: () => void): void {
        this.onClose = onClose;
        if (!this.controls) {
            this.controls = new TouchControls(this.input, () => {});
            this.el.prepend(this.controls.el);
        }
        this.size.value = String(this.s.touchSize);
        this.mode(this.onFoot);
        this.show();
    }

    close(): void {
        this.drag = null;
        this.hide();
        this.onClose();
    }

    private mode(onFoot: boolean): void {
        this.onFoot = onFoot;
        this.modeTabs.car.classList.toggle('active', !onFoot);
        this.modeTabs.foot.classList.toggle('active', onFoot);
        this.modeTabs.car.setAttribute('aria-selected', String(!onFoot));
        this.modeTabs.foot.setAttribute('aria-selected', String(onFoot));
        const c = this.controls!;
        c.setLayout(this.s.touchLayout, this.s.touchSize);
        this.ids.clear();
        for (const b of c.arrange(onFoot)) this.ids.set(b.el, b.id);
        this.mark();
    }

    /** Back to the usual places, for the mode on screen (the other mode keeps its layout). */
    private reset(): void {
        for (const id of this.ids.values()) delete this.s.touchLayout[TouchControls.layoutKey(id, this.onFoot)];
        this.changed();
        this.mark();
    }

    private changed(): void {
        this.controls?.setLayout(this.s.touchLayout, this.s.touchSize);
        this.onChange();
    }

    /** Outline the buttons that aren't in their usual place. */
    private mark(): void {
        for (const [el, id] of this.ids) el.classList.toggle('moved', !!this.s.touchLayout[TouchControls.layoutKey(id, this.onFoot)]);
    }

    private grab(e: PointerEvent): void {
        const el = (e.target as Element).closest('.tc-btn');
        const id = el && this.ids.get(el);
        if (!el || !id || this.drag) return;
        e.preventDefault();
        (el as HTMLElement).setPointerCapture(e.pointerId);
        el.classList.add('dragging');
        this.hint.hidden = true;
        const from = this.s.touchLayout[TouchControls.layoutKey(id, this.onFoot)] ?? [0, 0];
        this.drag = { id, el: el as HTMLElement, pointer: e.pointerId, x: e.clientX, y: e.clientY, from: [from[0], from[1]], box: el.getBoundingClientRect() };
    }

    private move(e: PointerEvent): void {
        const d = this.drag;
        if (!d || e.pointerId !== d.pointer) return;
        // Kept on screen: the box it started in may move no further than the edges allow.
        const dx = clamp(e.clientX - d.x, MARGIN - d.box.left, innerWidth - MARGIN - d.box.right);
        const dy = clamp(e.clientY - d.y, MARGIN - d.box.top, innerHeight - MARGIN - d.box.bottom);
        const vmin = Math.min(innerWidth, innerHeight) / 100;
        const x = round(d.from[0] + dx / vmin), y = round(d.from[1] + dy / vmin);
        d.el.style.translate = `${x}vmin ${y}vmin`;
        this.s.touchLayout[TouchControls.layoutKey(d.id, this.onFoot)] = [x, y];
    }

    private drop(e: PointerEvent): void {
        const d = this.drag;
        if (!d || e.pointerId !== d.pointer) return;
        this.drag = null;
        d.el.classList.remove('dragging');
        const key = TouchControls.layoutKey(d.id, this.onFoot), off = this.s.touchLayout[key];
        // Dropped back where it belongs: forget it, so it follows any later change to the defaults.
        if (off && Math.abs(off[0]) < 1 && Math.abs(off[1]) < 1) delete this.s.touchLayout[key];
        this.changed();
        this.mark();
    }
}

function clamp(v: number, lo: number, hi: number): number { return Math.min(hi, Math.max(lo, v)); }
function round(v: number): number { return Math.round(v * 10) / 10; }

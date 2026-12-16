import { h } from '@/ui/dom';
import type { InputManager } from '@/input/InputManager';

/** Within this much of the middle (of the ring's radius) the thumb is just resting. */
const DEAD = 0.14;
/** This far out you're walking at full speed. */
const FULL_WALK = 0.75;
/** At the ring you run; you keep running until the thumb comes back inside the second mark. */
const RUN_ON = 0.96;
const RUN_OFF = 0.82;

export interface StickValue { /** −1…1, right positive. */ x: number; /** −1…1, ahead positive. */ y: number; run: boolean }

/** What a thumb `dx`, `dy` px from the middle of a ring `radius` px wide asks for. `running`: whether it was running already. */
export function stickValue(dx: number, dy: number, radius: number, running: boolean): StickValue {
    const far = Math.hypot(dx, dy) / radius;
    if (!(far > DEAD)) return { x: 0, y: 0, run: false };
    const push = Math.min(1, 0.25 + (0.75 * (far - DEAD)) / (FULL_WALK - DEAD)), k = push / (far * radius);
    return { x: dx * k, y: 0 - dy * k, run: far >= (running ? RUN_OFF : RUN_ON) };
}

/**
 * The walking stick: put a thumb anywhere in the bottom left and the ring comes to it. A little way
 * out walks slowly, further walks, all the way to the ring runs (it lights up); roll the thumb round
 * to change direction at any time.
 */
export class Joystick {
    readonly el: HTMLDivElement;
    private input: InputManager;
    private knob = h('div', { class: 'tc-stick-knob' });
    private base = h('div', { class: 'tc-stick-base' }, this.knob);
    private finger: { id: number; x: number; y: number; radius: number } | null = null;
    private running = false;

    constructor(input: InputManager) {
        this.input = input;
        this.el = h('div', { class: 'tc-stick', role: 'application', 'aria-label': 'Walk (push to the edge to run)' }, this.base) as HTMLDivElement;
        this.el.addEventListener('pointerdown', (e) => {
            if (this.finger) return;
            e.preventDefault();
            e.stopPropagation(); // not a look around
            this.el.setPointerCapture(e.pointerId);
            this.grab(e);
        });
        this.el.addEventListener('pointermove', (e) => { if (e.pointerId === this.finger?.id) this.move(e.clientX, e.clientY); });
        const end = (e: PointerEvent) => { if (e.pointerId === this.finger?.id) this.release(); };
        this.el.addEventListener('pointerup', end);
        this.el.addEventListener('pointercancel', end);
        this.el.addEventListener('lostpointercapture', end);
        this.el.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    setVisible(show: boolean): void {
        if (this.el.hidden === !show) return;
        if (!show) this.release();
        this.el.hidden = !show;
    }

    /** Let go: you stop, and the ring goes back to its corner. */
    release(): void {
        this.finger = null;
        this.running = false;
        this.input.setStick(0, 0, false);
        this.base.style.transform = this.knob.style.transform = '';
        this.el.classList.remove('held', 'run');
    }

    /** The ring comes to the thumb, but stays whole on the screen. */
    private grab(e: PointerEvent): void {
        const r = this.base.getBoundingClientRect(), radius = r.width / 2, home = { x: r.left + radius, y: r.top + radius };
        const x = Math.max(radius + 4, e.clientX), y = Math.min(window.innerHeight - radius - 4, e.clientY);
        this.finger = { id: e.pointerId, x, y, radius };
        this.base.style.transform = `translate(${x - home.x}px, ${y - home.y}px)`;
        this.el.classList.add('held');
        this.move(e.clientX, e.clientY);
    }

    private move(px: number, py: number): void {
        const f = this.finger;
        if (!f) return;
        const dx = px - f.x, dy = py - f.y, v = stickValue(dx, dy, f.radius, this.running);
        this.running = v.run;
        this.input.setStick(v.x, v.y, v.run);
        const k = Math.min(1, (f.radius * 0.8) / Math.max(1, Math.hypot(dx, dy)));
        this.knob.style.transform = `translate(${dx * k}px, ${dy * k}px)`;
        this.el.classList.toggle('run', v.run);
    }
}

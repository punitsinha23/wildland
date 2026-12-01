/** Abstract driving intent. Keyboard, gamepad, AI or network can all produce this. */
export interface ControlState {
    throttle: number;   // 0..1
    brake: number;      // 0..1 (also reverse when nearly stopped)
    steer: number;      // -1 (right) .. 1 (left)
    handbrake: boolean;
    boost: boolean;
}

/** Default keys per action (KeyboardEvent.code). Players can override these in Settings. */
export const DefaultBindings = {
    forward: ['KeyW', 'ArrowUp'],
    back: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    handbrake: ['Space'],
    boost: ['ShiftLeft', 'ShiftRight'],
    reset: ['KeyR'],
    camera: ['KeyC'],
    fire: ['KeyF'],
    grenade: ['KeyG'],
    useFuel: ['Digit1'],
    useRepair: ['Digit2'],
    mute: ['KeyM'],
    pause: ['Escape', 'KeyP'],
    debug: ['F3', 'Backquote'],
};
export type Action = keyof typeof DefaultBindings;
export type Bindings = Record<Action, string[]>;

/** Actions shown in the rebinding menu, with labels. Pause and debug stay fixed so nobody locks themselves out. */
export const RebindableActions: { action: Action; label: string }[] = [
    { action: 'forward', label: 'Accelerate' },
    { action: 'back', label: 'Brake / reverse' },
    { action: 'left', label: 'Steer left' },
    { action: 'right', label: 'Steer right' },
    { action: 'handbrake', label: 'Handbrake' },
    { action: 'boost', label: 'Boost' },
    { action: 'reset', label: 'Flip / reset car' },
    { action: 'camera', label: 'Change camera' },
    { action: 'fire', label: 'Shoot (hold)' },
    { action: 'grenade', label: 'Throw grenade' },
    { action: 'useFuel', label: 'Use fuel can' },
    { action: 'useRepair', label: 'Use repair kit' },
    { action: 'mute', label: 'Mute sound' },
];

/** Defaults with the player's overrides on top. */
export function resolveBindings(overrides: Partial<Record<string, string[]>>): Bindings {
    const out = {} as Bindings;
    for (const a of Object.keys(DefaultBindings) as Action[]) {
        out[a] = [...(overrides[a] ?? DefaultBindings[a])];
    }
    return out;
}

/** Short label for a key code: KeyW → W, ArrowUp → ↑, ShiftLeft → L Shift. */
export function keyLabel(code: string | undefined): string {
    if (!code) return '—';
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    const named: Record<string, string> = {
        ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Space: 'Space', Escape: 'Esc',
        ShiftLeft: 'L Shift', ShiftRight: 'R Shift', ControlLeft: 'L Ctrl', ControlRight: 'R Ctrl',
        AltLeft: 'L Alt', AltRight: 'R Alt', Backquote: '`', Enter: 'Enter', Tab: 'Tab',
    };
    return named[code] ?? code.replace(/^Numpad/, 'Num ');
}

/** Tracks raw keyboard state. Knows nothing about cars. */
export class InputManager {
    bindings: Bindings = resolveBindings({});
    private down = new Set<string>();
    private pressed = new Set<string>();
    /** While set, the next key press goes here instead of to the game (key rebinding). */
    private capture: ((code: string) => void) | null = null;

    constructor() {
        addEventListener('keydown', (e) => {
            if (this.capture) {
                // Nobody else sees this key (so Esc cancels the rebind instead of closing a menu).
                e.preventDefault();
                e.stopImmediatePropagation();
                const cb = this.capture;
                this.capture = null;
                cb(e.code);
                return;
            }
            // Typing in a text box (seed input) must not drive the car or get blocked.
            if (isTextField(e.target)) return;
            if (Object.values(this.bindings).some((codes) => codes.includes(e.code))) e.preventDefault();
            if (!e.repeat) this.pressed.add(e.code);
            this.down.add(e.code);
        });
        addEventListener('keyup', (e) => this.down.delete(e.code));
        addEventListener('blur', () => this.clear());
    }

    isDown(action: Action): boolean {
        return this.bindings[action].some((c) => this.down.has(c));
    }

    /** True once per key press (edge-triggered). */
    consumePressed(action: Action): boolean {
        const codes = this.bindings[action];
        const hit = codes.some((c) => this.pressed.has(c));
        codes.forEach((c) => this.pressed.delete(c));
        return hit;
    }

    /** Forget held keys and unread presses (window lost focus: we'd never see their keyup). */
    clear(): void {
        this.down.clear();
        this.pressed.clear();
    }

    /**
     * Forget presses nobody has read yet (on menu changes, so an Esc or C pressed in a menu
     * doesn't fire again in game). Held keys stay: their keyup still arrives while paused.
     */
    clearPresses(): void {
        this.pressed.clear();
    }

    /** Send the next key press to `cb` (Esc included, so the caller can treat it as cancel). */
    captureNextKey(cb: ((code: string) => void) | null): void {
        this.capture = cb;
    }
}

function isTextField(t: EventTarget | null): boolean {
    return t instanceof HTMLInputElement && (t.type === 'text' || t.type === 'search') || t instanceof HTMLTextAreaElement;
}

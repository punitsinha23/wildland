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
    /** On foot, held: look round (behind you, too) while you go on the way you were. */
    freeLook: ['KeyB', 'Mouse1'],
    enterExit: ['KeyE'],
    fire: ['KeyF', 'Mouse0'],
    aim: ['Mouse2', 'KeyZ'],
    switchWeapon: ['KeyQ'],
    holster: ['KeyH'],
    /** On foot: the melee weapon out, then the next one, then the gun again. */
    melee: ['Digit3'],
    /** Hands full: leave one for the weapon at your feet. */
    swap: ['KeyY'],
    torch: ['KeyL'],
    crouch: ['KeyX'],
    prone: ['KeyV'],
    /** On foot: the emotes to pick from. */
    emote: ['KeyJ'],
    /** Touch: stand → crouch → lie down → stand; running: slide. */
    stance: [],
    grenade: ['KeyG'],
    /** On foot: throw a bone for the dogs. */
    bone: ['Digit4'],
    useFuel: ['Digit1'],
    useRepair: ['Digit2'],
    bag: ['Tab', 'KeyI'],
    /** Computer, on foot: let the mouse pointer go / take it back, without pausing. */
    cursor: ['AltLeft'],
    mute: ['KeyM'],
    map: ['KeyN'],
    pause: ['Escape', 'KeyP'],
    debug: ['F3', 'Backquote'],
    // Test mode only (see WeaponTest).
    testWeapons: ['KeyT'],
    testPrevious: ['BracketLeft'],
    testNext: ['BracketRight'],
};
export type Action = keyof typeof DefaultBindings;
export type Bindings = Record<Action, string[]>;

/** Actions shown in the rebinding menu, with labels. Pause and debug stay fixed so nobody locks themselves out. */
export const RebindableActions: { action: Action; label: string }[] = [
    { action: 'forward', label: 'Accelerate / walk' },
    { action: 'back', label: 'Brake / reverse / step back' },
    { action: 'left', label: 'Steer left / step left' },
    { action: 'right', label: 'Steer right / step right' },
    { action: 'handbrake', label: 'Handbrake / jump' },
    { action: 'boost', label: 'Boost / run' },
    { action: 'reset', label: 'Flip car / reload' },
    { action: 'camera', label: 'Change camera' },
    { action: 'freeLook', label: 'Look around / behind (hold, on foot)' },
    { action: 'enterExit', label: 'Get out / get in' },
    { action: 'fire', label: 'Shoot (hold)' },
    { action: 'aim', label: 'Scope, 2× (tap or hold, on foot)' },
    { action: 'switchWeapon', label: 'Switch weapon' },
    { action: 'melee', label: 'Melee weapon / next one (on foot)' },
    { action: 'swap', label: 'Swap for the weapon on the ground' },
    { action: 'holster', label: 'Guns away / out (on foot)' },
    { action: 'torch', label: 'Flashlight on / off (on foot)' },
    { action: 'crouch', label: 'Crouch / stand up; running: slide (on foot)' },
    { action: 'prone', label: 'Lie down / stand up (on foot)' },
    { action: 'emote', label: 'Emotes (on foot)' },
    { action: 'grenade', label: 'Throw grenade' },
    { action: 'bone', label: 'Throw a bone (bait for dogs)' },
    { action: 'useFuel', label: 'Use fuel can' },
    { action: 'useRepair', label: 'Use first-aid kit' },
    { action: 'bag', label: 'Open the bag' },
    { action: 'cursor', label: 'Show / hide the mouse pointer (on foot)' },
    { action: 'mute', label: 'Mute sound' },
    { action: 'map', label: 'Map: bigger / smaller / off' },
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
        AltLeft: 'L Alt', AltRight: 'R Alt', Backquote: '`', Enter: 'Enter', Tab: 'Tab', Mouse0: 'Left mouse', Mouse1: 'Middle mouse', Mouse2: 'Right mouse',
    };
    return named[code] ?? code.replace(/^Numpad/, 'Num ');
}

/** A phone or tablet (touch is the main input, no hover): shows the on-screen controls. */
/** Wheel travel (px) that counts as one notch: a mouse gives ~100 a click, a trackpad a little at a time. */
const WHEEL_NOTCH = 50;

export function isTouchDevice(): boolean {
    return typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse)').matches;
}

/** Tracks raw keyboard state (plus on-screen touch buttons). Knows nothing about cars. */
export class InputManager {
    bindings: Bindings = resolveBindings({});
    private down = new Set<string>();
    private pressed = new Set<string>();
    /** Actions held / just pressed through on-screen (touch) buttons. */
    private virtualDown = new Set<Action>();
    private virtualPressed = new Set<Action>();
    /** The on-screen walking stick: −1…1 to the right and ahead, and whether it's pushed far enough to run. */
    readonly stick = { x: 0, y: 0, run: false };
    /** While set, the next key press goes here instead of to the game (key rebinding). */
    private capture: ((code: string) => void) | null = null;
    /** Mouse wheel: whole notches not yet read (+ = towards you), and the part of one so far. */
    private notches = 0;
    private wheelPart = 0;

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
        // The mouse buttons count as keys, too. The left and middle ones only while the game has the mouse (on foot):
        // otherwise it's a click in a menu, or drags the camera round the car.
        addEventListener('mousedown', (e) => {
            if (e.button !== 2 && !((e.button === 0 || e.button === 1) && document.pointerLockElement)) return;
            if (e.button === 1) e.preventDefault(); // no auto-scrolling
            this.pressed.add(`Mouse${e.button}`); this.down.add(`Mouse${e.button}`);
        });
        addEventListener('mouseup', (e) => this.down.delete(`Mouse${e.button}`));
        // The wheel, over the game only (not a menu that scrolls). Smooth trackpads add up to notches.
        addEventListener('wheel', (e) => {
            if (!document.pointerLockElement && !(e.target instanceof HTMLCanvasElement)) return;
            this.wheelPart += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY;
            const whole = Math.trunc(this.wheelPart / WHEEL_NOTCH);
            this.notches += whole;
            this.wheelPart -= whole * WHEEL_NOTCH;
        }, { passive: true });
        addEventListener('blur', () => this.clear());
    }

    isDown(action: Action): boolean {
        return this.virtualDown.has(action) || this.bindings[action].some((c) => this.down.has(c));
    }

    /** An on-screen button: hold (`down`) or release an action, exactly like its key. */
    setVirtual(action: Action, down: boolean): void {
        if (down && !this.virtualDown.has(action)) this.virtualPressed.add(action);
        if (down) this.virtualDown.add(action);
        else this.virtualDown.delete(action);
    }

    setStick(x: number, y: number, run: boolean): void {
        this.stick.x = x; this.stick.y = y; this.stick.run = run;
    }

    /** True once per key press or on-screen tap (edge-triggered). */
    consumePressed(action: Action): boolean {
        const codes = this.bindings[action];
        // Read both sources before clearing either: a key and a tap on the same frame
        // must not leave a stale press behind for the next frame.
        const key = codes.some((c) => this.pressed.has(c));
        codes.forEach((c) => this.pressed.delete(c));
        const tap = this.virtualPressed.delete(action);
        return key || tap;
    }

    /** Mouse-wheel notches since the last read: + scrolled towards you (down), − away (up). */
    consumeWheel(): number {
        const n = this.notches;
        this.notches = 0;
        return n;
    }

    /** Forget held keys and unread presses (window lost focus: we'd never see their keyup). */
    clear(): void {
        this.down.clear();
        this.pressed.clear();
        this.virtualDown.clear();
        this.virtualPressed.clear();
        this.notches = this.wheelPart = 0;
        this.setStick(0, 0, false);
    }

    /**
     * Forget presses nobody has read yet (on menu changes, so an Esc or C pressed in a menu
     * doesn't fire again in game). Held keys stay: their keyup still arrives while paused.
     */
    /** A key by itself, whatever it's bound to (picking from a numbered list). */
    consumeCode(code: string): boolean { return this.pressed.delete(code); }

    clearPresses(): void {
        this.pressed.clear();
        this.virtualPressed.clear();
        this.notches = this.wheelPart = 0;
    }

    /** Send the next key press to `cb` (Esc included, so the caller can treat it as cancel). */
    captureNextKey(cb: ((code: string) => void) | null): void {
        this.capture = cb;
    }
}

function isTextField(t: EventTarget | null): boolean {
    return t instanceof HTMLInputElement && (t.type === 'text' || t.type === 'search') || t instanceof HTMLTextAreaElement;
}

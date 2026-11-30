/** Abstract driving intent. Keyboard, gamepad, AI or network can all produce this. */
export interface ControlState {
    throttle: number;   // 0..1
    brake: number;      // 0..1 (also reverse when nearly stopped)
    steer: number;      // -1 (right) .. 1 (left)
    handbrake: boolean;
    boost: boolean;
}

export const KeyBindings = {
    forward: ['KeyW', 'ArrowUp'],
    back: ['KeyS', 'ArrowDown'],
    left: ['KeyA', 'ArrowLeft'],
    right: ['KeyD', 'ArrowRight'],
    handbrake: ['Space'],
    boost: ['ShiftLeft', 'ShiftRight'],
    reset: ['KeyR'],
    camera: ['KeyC'],
    mute: ['KeyM'],
};
export type Action = keyof typeof KeyBindings;

/** Tracks raw keyboard state. Knows nothing about cars. */
export class InputManager {
    private down = new Set<string>();
    private pressed = new Set<string>();

    constructor() {
        addEventListener('keydown', (e) => {
            if (Object.values(KeyBindings).some((codes) => codes.includes(e.code))) e.preventDefault();
            if (!e.repeat) this.pressed.add(e.code);
            this.down.add(e.code);
        });
        addEventListener('keyup', (e) => this.down.delete(e.code));
        addEventListener('blur', () => this.down.clear());
    }

    isDown(action: Action): boolean {
        return KeyBindings[action].some((c) => this.down.has(c));
    }

    /** True once per key press (edge-triggered). */
    consumePressed(action: Action): boolean {
        const hit = KeyBindings[action].some((c) => this.pressed.has(c));
        KeyBindings[action].forEach((c) => this.pressed.delete(c));
        return hit;
    }
}

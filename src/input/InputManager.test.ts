import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InputManager, isTouchDevice } from './InputManager';

type KeyHandler = (e: KeyboardEvent) => void;

/** InputManager listens on `window` when it is constructed; tests only need the keydown hook. */
function installKeyboard(): () => KeyHandler {
    let handler: KeyHandler | undefined;
    vi.stubGlobal('addEventListener', (type: string, cb: KeyHandler) => {
        if (type === 'keydown') handler = cb;
    });
    // isTextField() uses instanceof; Node has no DOM classes.
    vi.stubGlobal('HTMLInputElement', class { type = 'text'; });
    vi.stubGlobal('HTMLTextAreaElement', class {});
    return () => {
        if (!handler) throw new Error('no keydown listener registered');
        return handler;
    };
}

describe('InputManager virtual (touch) actions', () => {
    let keydown: () => KeyHandler;

    beforeEach(() => { keydown = installKeyboard(); });
    afterEach(() => vi.unstubAllGlobals());

    it('detects touch-only devices', () => {
        const match = vi.fn().mockReturnValue({ matches: true });
        vi.stubGlobal('matchMedia', match);
        expect(isTouchDevice()).toBe(true);
        expect(match).toHaveBeenCalledWith('(hover: none) and (pointer: coarse)');
        match.mockReturnValue({ matches: false });
        expect(isTouchDevice()).toBe(false);
    });

    it('holds and releases a virtual action like a key', () => {
        const input = new InputManager();
        expect(input.isDown('forward')).toBe(false);
        input.setVirtual('forward', true);
        expect(input.isDown('forward')).toBe(true);
        input.setVirtual('forward', false);
        expect(input.isDown('forward')).toBe(false);
    });

    it('keeps a quick tap until the press is consumed', () => {
        const input = new InputManager();
        input.setVirtual('grenade', true);
        input.setVirtual('grenade', false);
        expect(input.consumePressed('grenade')).toBe(true);
        expect(input.consumePressed('grenade')).toBe(false);
    });

    it('clears a key press even when a tap for the same action wins', () => {
        const input = new InputManager();
        input.setVirtual('fire', true);
        keydown()({ code: 'KeyF', repeat: false, target: null, preventDefault() {} } as KeyboardEvent);
        expect(input.consumePressed('fire')).toBe(true);
        expect(input.consumePressed('fire')).toBe(false);
    });

    it('forgets held buttons and unread taps on clear / clearPresses', () => {
        const input = new InputManager();
        input.setVirtual('forward', true);
        input.clear();
        expect(input.isDown('forward')).toBe(false);

        input.setVirtual('camera', true);
        input.clearPresses();
        expect(input.consumePressed('camera')).toBe(false);
    });
});

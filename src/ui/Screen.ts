import { h } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { isTouchDevice } from '@/input/InputManager';

/**
 * Phone screen handling: landscape only, and full screen.
 *
 * - On a phone held upright a "turn your phone sideways" cover sits over everything (menus
 *   too), so nothing can be started until it's turned. Tablets are fine either way.
 * - Full screen hides the browser bars; on Android it also locks the screen to landscape.
 *   Browsers that can't do it (iPhone Safari) don't get the button.
 */

/** Same rule as the #rotate-cover CSS in index.html: a phone-sized screen held upright. */
const portraitQuery = typeof matchMedia === 'function'
    ? matchMedia('(orientation: portrait) and (max-width: 600px), (orientation: portrait) and (max-height: 600px)')
    : null;

/** True while a phone is upright: the game must not run. */
export function isPortraitPhone(): boolean {
    return isTouchDevice() && !!portraitQuery?.matches;
}

/** Call `cb` whenever the phone turns upright. */
export function onPortrait(cb: () => void): void {
    portraitQuery?.addEventListener('change', () => { if (isPortraitPhone()) cb(); });
}

/**
 * Phones: mark the page as touch (the touch layout's CSS keys off body.touch) and finish the
 * "turn your phone" cover. The cover itself is in index.html, so it shows from the first
 * paint, before any script runs; here it gets its full-screen button.
 */
export function installRotateCover(): void {
    if (!isTouchDevice()) return;
    document.body.classList.add('touch');
    const card = document.querySelector('#rotate-cover .rotate-card');
    if (card && canFullscreen()) {
        card.append(h('button', { class: 'btn primary', onclick: () => void enterFullscreen() }, icon('expand'), 'Play full screen'));
    }
    // Taps on the cover must never reach the game or the menus underneath.
    document.getElementById('rotate-cover')?.addEventListener('pointerdown', (e) => e.stopPropagation());
}

type FsDoc = Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => Promise<void>; webkitFullscreenEnabled?: boolean };
type FsEl = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> };
type LockableOrientation = ScreenOrientation & { lock?: (o: string) => Promise<void> };

function canFullscreen(): boolean {
    const d = document as FsDoc;
    return !!(d.fullscreenEnabled || d.webkitFullscreenEnabled);
}

function isFullscreen(): boolean {
    const d = document as FsDoc;
    return !!(d.fullscreenElement || d.webkitFullscreenElement);
}

async function enterFullscreen(): Promise<void> {
    const el = document.documentElement as FsEl;
    try {
        if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' });
        else await el.webkitRequestFullscreen?.();
    } catch { return; }
    // Android: turn the game sideways by itself. Not supported everywhere; the cover handles the rest.
    try { await (screen.orientation as LockableOrientation | undefined)?.lock?.('landscape'); } catch { /* not allowed here */ }
}

async function exitFullscreen(): Promise<void> {
    const d = document as FsDoc;
    try {
        if (d.exitFullscreen) await d.exitFullscreen();
        else await d.webkitExitFullscreen?.();
    } catch { /* already out */ }
}

/**
 * A round button that toggles full screen; its icon follows the current state (Esc or the
 * system back gesture can leave full screen too). Null where full screen isn't possible.
 */
export function fullscreenButton(className: string): HTMLButtonElement | null {
    if (!canFullscreen()) return null;
    const btn = h('button', { class: `${className} fullscreen-btn`, tabindex: '-1' });
    const sync = () => {
        const on = isFullscreen();
        btn.replaceChildren(icon(on ? 'shrink' : 'expand'));
        btn.title = on ? 'Exit full screen' : 'Full screen';
        btn.setAttribute('aria-label', btn.title);
    };
    btn.addEventListener('pointerdown', (e) => e.stopPropagation()); // not a camera drag
    btn.addEventListener('click', () => {
        btn.blur(); // Space / Enter while driving mustn't press it again
        void (isFullscreen() ? exitFullscreen() : enterFullscreen());
    });
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    sync();
    return btn;
}

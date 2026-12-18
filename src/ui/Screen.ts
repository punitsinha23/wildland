import { h } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { isTouchDevice } from '@/input/InputManager';

/**
 * Phone screen handling: landscape only, and full screen.
 *
 * - On a phone held upright a "turn your phone sideways" cover sits over everything (menus
 *   too), so nothing can be started until it's turned. Tablets are fine either way.
 * - Full screen hides the browser bars; on Android it also locks the screen to landscape.
 *   Browsers that can't do it don't get the button; on an iPhone the menu and the cover offer
 *   a short "Add to Home Screen" guide instead, since opened from there it has no browser bars.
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
    } else if (card && needsHomeScreen()) {
        card.append(h('button', { class: 'btn primary', onclick: openHomeScreenGuide }, icon('expand'), 'Play full screen'));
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

/** An iPhone browser tab: no full screen for pages, but the game can go on the Home Screen. */
function needsHomeScreen(): boolean {
    const standalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
        || matchMedia('(display-mode: standalone)').matches;
    return /iPhone|iPod|iPad/.test(navigator.userAgent) && !canFullscreen() && !standalone;
}

/** How to put the game on the iPhone's Home Screen. Sits above everything, the rotate cover too. */
function openHomeScreenGuide(): void {
    if (document.querySelector('.home-guide')) return;
    const close = () => guide.remove();
    const guide = h('div', { class: 'home-guide', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Play full screen' },
        h('div', { class: 'home-guide-card' },
            h('h2', {}, 'Play full screen'),
            h('p', {}, 'On iPhone, full screen works from the Home Screen:'),
            h('ol', {},
                h('li', {}, 'Tap ', h('b', {}, 'Share'), ' ', icon('share'), ' in the browser (it may be inside the ', h('b', {}, '•••'), ' menu)'),
                h('li', {}, 'Choose ', h('b', {}, 'Add to Home Screen'), ', then ', h('b', {}, 'Add')),
                h('li', {}, 'Open ', h('b', {}, 'Wildlands'), ' from its new icon')),
            h('p', { class: 'home-guide-note' }, 'Progress saved in this browser may not carry over.'),
            h('button', { class: 'btn primary', onclick: close }, 'Got it')));
    guide.addEventListener('pointerdown', (e) => e.stopPropagation());
    guide.addEventListener('click', (e) => { if (e.target === guide) close(); });
    document.body.append(guide);
    guide.querySelector('button')?.focus();
}

/** The main menu's button for that guide; null where it isn't needed. */
export function homeScreenButton(className: string): HTMLButtonElement | null {
    if (!needsHomeScreen()) return null;
    return h('button', { class: className, title: 'Full screen', 'aria-label': 'Full screen', onclick: openHomeScreenGuide }, icon('expand'));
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

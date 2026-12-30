import { h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { isTouchDevice, keyLabel, type Action, type Bindings } from '@/input/InputManager';

/** Something to press, or to do with the mouse. */
type Press = Action | 'mouse:move' | 'mouse:drag' | 'mouse:wheel';
/** One thing you can do. `keys` on a computer (`+`: held together); `touch`: the button's picture, or words for a gesture. */
interface Move { name: string; text: string; keys?: Press[]; plus?: boolean; touch?: IconName | { say: string }; touchText?: string }
interface Page { tab: string; icon: IconName; title: string; lead: string; moves: Move[] }

export const TUTORIAL: Page[] = [
    {
        tab: 'Move', icon: 'road', title: 'Getting around', lead: 'You start on foot. Find your feet first, then find a car.',
        moves: [
            { name: 'Walk', text: 'Go any way you like.', keys: ['forward', 'left', 'back', 'right'], touch: { say: 'Left stick' }, touchText: 'Push the stick on the left.' },
            { name: 'Look around', text: 'Move the mouse. You walk where you look.', keys: ['mouse:move'], touch: { say: 'Drag' }, touchText: 'Drag a finger anywhere on the right.' },
            { name: 'Run', text: 'Hold it. It uses up your breath.', keys: ['boost'], touch: { say: 'Stick to the edge' }, touchText: 'Push the stick all the way. It uses up your breath.' },
            { name: 'Jump', text: 'Over low walls and fences.', keys: ['handbrake'], touch: 'jump' },
            { name: 'Change the view', text: 'Through his eyes, or from behind him.', keys: ['camera'], touch: 'camera' },
            { name: 'Flashlight', text: 'He takes it out by himself when it\'s dark. This switches it off or on.', keys: ['torch'], touch: { say: 'By itself' }, touchText: 'He takes it out when it gets dark.' },
        ],
    },
    {
        tab: 'Escape', icon: 'boost', title: 'Getting away', lead: 'You can\'t fight them all. Knowing how to run saves your life.',
        moves: [
            { name: 'Slide', text: 'While running. Zombies can\'t hold on to you.', keys: ['boost', 'crouch'], plus: true, touch: 'crouch', touchText: 'Tap it while running. Zombies can\'t hold on to you.' },
            { name: 'Look behind you', text: 'Hold it and move the mouse. You keep running straight.', keys: ['freeLook'], touch: 'eye', touchText: 'Hold it and drag. You keep running straight.' },
            { name: 'Crouch', text: 'Lower and slower. Again: stand up.', keys: ['crouch'], touch: 'crouch', touchText: 'Tap it standing still. Lower and slower.' },
            { name: 'Lie down', text: 'As low as it gets. Again: stand up.', keys: ['prone'], touch: 'crouch', touchText: 'Tap it once more. A third tap: stand up.' },
            { name: 'Guns away', text: 'Empty hands run faster: a full sprint.', keys: ['holster'], touch: 'hand' },
        ],
    },
    {
        tab: 'Fight', icon: 'ammo', title: 'Fighting back', lead: 'Aim for the head. And always know which way you\'ll run.',
        moves: [
            { name: 'Shoot', text: 'Hold it to keep firing.', keys: ['fire'], touch: 'round', touchText: 'Hold it, and drag to aim.' },
            { name: 'Aim closer', text: 'Through the sights or the scope.', keys: ['aim'], touch: 'scope' },
            { name: 'Reload', text: 'He also does it by himself when it\'s empty.', keys: ['reset'], touch: { say: 'By itself' }, touchText: 'He reloads when it\'s empty.' },
            { name: 'Switch weapon', text: 'Or turn the mouse wheel.', keys: ['switchWeapon', 'mouse:wheel'], touch: 'swap', touchText: 'The small button with the two arrows.' },
            { name: 'Melee weapon', text: 'No ammo needed, but they wear out and break. Again for the next one.', keys: ['melee'], touch: 'melee', touchText: 'No ammo needed, but they wear out and break. Tap again for the next one.' },
            { name: 'Grenade', text: 'Best thrown into a crowd.', keys: ['grenade'], touch: 'grenade' },
            { name: 'Bone', text: 'Zombies killed with a blade leave one. Throw it: dogs run to it and forget you.', keys: ['bone'], touch: 'bone' },
        ],
    },
    {
        tab: 'Drive', icon: 'car', title: 'Behind the wheel', lead: 'A car is fast and safe, until it runs dry or falls apart.',
        moves: [
            { name: 'Get in, get out', text: 'Stand beside a car. To get out, stop first.', keys: ['enterExit'], touch: 'car' },
            { name: 'Drive', text: 'Gas, brake and steer.', keys: ['forward', 'left', 'back', 'right'], touch: { say: '▲ ▼  ◀ ▶' }, touchText: 'Left thumb: gas and brake. Right thumb: steer.' },
            { name: 'Boost', text: 'A burst of speed. It fills up again.', keys: ['boost'], touch: 'boost' },
            { name: 'Handbrake', text: 'Slide round tight corners.', keys: ['handbrake'], touch: 'handbrake' },
            { name: 'Flip it back', text: 'When the car is on its roof.', keys: ['reset'], touch: 'flip', touchText: 'A button appears when the car is on its roof.' },
            { name: 'Look around', text: 'Drag with the mouse.', keys: ['mouse:drag'], touch: { say: 'Drag' }, touchText: 'Drag anywhere on the screen.' },
        ],
    },
    {
        tab: 'Supplies', icon: 'bag', title: 'Staying alive', lead: 'Follow the glowing lights: that\'s where the useful things are.',
        moves: [
            { name: 'First aid', text: 'Green glow. Heals you, not the car.', keys: ['useRepair'], touch: 'heart' },
            { name: 'Fuel', text: 'Orange glow. Pour a can into the car, parked.', keys: ['useFuel'], touch: 'fuel' },
            { name: 'Open the bag', text: 'Your guns and everything you\'ve found.', keys: ['bag'], touch: 'bag' },
            { name: 'Map', text: 'Bigger, smaller or off.', keys: ['map'], touch: { say: 'Tap the map' }, touchText: 'Bigger or smaller.' },
            { name: 'Emotes', text: 'Then press a number: drop to your knees, wave, dance…', keys: ['emote'], touch: 'emote', touchText: 'Drop to your knees, wave, dance…' },
            { name: 'Pause and save', text: 'The game saves by itself, and your coins are always kept.', keys: ['pause'], touch: 'pause' },
        ],
    },
];

/** A key (or mouse button) on the page, and what lights it up. */
interface Cap { el: HTMLElement; codes: string[]; row: HTMLElement }

/**
 * "How to play": a few short pages of what each key or button does. Opens by itself the first time
 * anyone opens the game; after that from the main menu and the pause menu. On a computer it's something
 * to try: press a key and it lights up on the page (the game doesn't get it).
 */
export class Tutorial extends Layer {
    private tabs = h('div', { class: 'tut-tabs', role: 'tablist' });
    private body = h('div', { class: 'panel-scroll tut-body' });
    private skip: HTMLButtonElement;
    private back: HTMLButtonElement;
    private next: HTMLButtonElement;
    private hint = h('span', { class: 'tut-hint' });
    private bindings: Bindings | null = null;
    private page = 0;
    private caps: Cap[] = [];
    /** What's been tried, so it's still ticked when you come back to a page. */
    private tried = new Set<string>();
    private onClose: () => void = () => {};
    private readonly touch = isTouchDevice();

    constructor() {
        super('tutorial dim');
        this.skip = h('button', { class: 'btn tut-skip', onclick: () => this.close() }, 'Skip');
        this.back = h('button', { class: 'btn', onclick: () => this.turn(this.page - 1) }, 'Back');
        this.next = h('button', { class: 'btn primary', onclick: () => (this.page < TUTORIAL.length - 1 ? this.turn(this.page + 1) : this.close()) }, 'Next');
        this.el.setAttribute('role', 'dialog');
        this.el.setAttribute('aria-modal', 'true');
        this.el.setAttribute('aria-label', 'How to play');
        this.el.append(h('div', { class: 'panel tut-panel' },
            h('div', { class: 'tut-head' }, h('h2', {}, 'How to play'), this.skip),
            this.tabs, this.body,
            h('div', { class: 'settings-footer tut-foot' }, this.hint, this.back, this.next)));
        if (this.touch) return;
        // Before anyone else hears of it: a key tried here must not do anything in the game behind.
        addEventListener('keydown', (e) => this.key(e), true);
        addEventListener('keyup', (e) => { if (this.visible && e.code === 'Space' && this.shows('Space')) e.preventDefault(); }, true); // (would press the button in focus)
        this.el.addEventListener('mousedown', (e) => {
            if (e.button === 1) e.preventDefault(); // no auto-scrolling
            if (!(e.target as Element).closest('button')) this.light(`Mouse${e.button}`);
        });
        this.el.addEventListener('contextmenu', (e) => e.preventDefault());
        this.el.addEventListener('wheel', () => this.light('mouse:wheel'), { passive: true });
        let moved = 0;
        this.el.addEventListener('mousemove', (e) => {
            moved += Math.abs(e.movementX) + Math.abs(e.movementY);
            if (moved < 250) return;
            moved = 0;
            this.light(e.buttons & 1 ? 'mouse:drag' : 'mouse:move');
        });
    }

    open(bindings: Bindings, onClose: () => void = () => {}): void {
        this.bindings = bindings;
        this.onClose = onClose;
        this.tried.clear();
        this.show();
        this.turn(0);
    }

    close(): void {
        if (!this.visible) return;
        this.hide();
        this.onClose();
    }

    private turn(to: number): void {
        this.page = Math.max(0, Math.min(TUTORIAL.length - 1, to));
        const p = TUTORIAL[this.page], last = this.page === TUTORIAL.length - 1;
        this.tabs.replaceChildren(...TUTORIAL.map((t, i) => h('button', { class: `tut-tab${i === this.page ? ' on' : ''}`, role: 'tab', 'aria-selected': String(i === this.page), onclick: () => this.turn(i) },
            icon(t.icon), h('span', {}, t.tab))));
        this.caps = [];
        this.body.replaceChildren(h('h3', {}, p.title), h('p', { class: 'tut-lead' }, p.lead), h('div', { class: 'tut-moves' }, ...p.moves.map((m) => this.row(m))));
        this.body.scrollTop = 0;
        this.back.hidden = this.page === 0;
        this.skip.hidden = last;
        this.next.textContent = last ? 'Got it' : 'Next';
        this.hint.textContent = this.touch ? `${this.page + 1} of ${TUTORIAL.length}` : 'Try it: press the keys, and they light up.';
        for (const c of this.caps) this.mark(c);
        this.next.focus();
    }

    private row(m: Move): HTMLElement {
        const how = h('div', { class: 'tut-how' }), row = h('div', { class: 'tut-move' }, how,
            h('div', { class: 'tut-what' }, h('b', {}, m.name), h('p', {}, (this.touch && m.touchText) || m.text)));
        if (this.touch) {
            const t = m.touch;
            how.append(typeof t === 'string' ? h('span', { class: 'tut-touch' }, icon(t)) : h('span', { class: 'tut-say' }, t?.say ?? ''));
            return row;
        }
        const wasd = m.keys!.length === 4;
        how.classList.toggle('tut-wasd', wasd);
        m.keys!.forEach((k, i) => {
            if (i && !wasd) how.append(h('span', { class: 'tut-or' }, m.plus ? '+' : 'or'));
            const cap = this.cap(k);
            how.append(cap.el);
            this.caps.push({ ...cap, row });
        });
        return row;
    }

    private cap(k: Press): Omit<Cap, 'row'> {
        if (k === 'mouse:move' || k === 'mouse:drag') return { el: mouse(k === 'mouse:drag' ? 'left' : 'move', k === 'mouse:drag' ? 'Drag' : 'Move'), codes: [k] };
        if (k === 'mouse:wheel') return { el: mouse('wheel', 'Wheel'), codes: [k] };
        const codes = this.bindings![k], button = codes.find((c) => c === 'Mouse0' || c === 'Mouse2');
        if (button) return { el: mouse(button === 'Mouse0' ? 'left' : 'right', button === 'Mouse0' ? 'Left click' : 'Right click'), codes };
        return { el: h('kbd', { class: 'tut-key' }, keyLabel(codes[0])), codes };
    }

    private shows(code: string): boolean { return this.caps.some((c) => c.codes.includes(code)); }

    private key(e: KeyboardEvent): void {
        // Esc closes (see App), Enter goes on, and shortcuts are the browser's.
        if (!this.visible || e.code === 'Escape' || e.code === 'Enter' || e.ctrlKey || e.metaKey) return;
        const shown = this.shows(e.code);
        if (e.code === 'Tab' && !shown) return;
        e.stopImmediatePropagation();
        if (!shown) return;
        e.preventDefault();
        this.light(e.code);
    }

    /** Something was pressed: light up what it is on this page. */
    private light(code: string): void {
        for (const c of this.caps) {
            if (!c.codes.includes(code)) continue;
            this.tried.add(c.codes.join());
            this.mark(c);
            c.el.classList.remove('hit');
            void c.el.offsetWidth; // start the flash again
            c.el.classList.add('hit');
        }
    }

    private mark(c: Cap): void {
        if (!this.tried.has(c.codes.join())) return;
        c.el.classList.add('done');
        const all = this.caps.filter((o) => o.row === c.row), either = all.length === 2 && all[1].codes[0] === 'mouse:wheel';
        const done = (o: Cap) => this.tried.has(o.codes.join());
        if (either ? all.some(done) : all.every(done)) c.row.classList.add('done');
    }
}

/** A little mouse with the part to use lit up. */
function mouse(part: 'left' | 'right' | 'wheel' | 'move', label: string): HTMLElement {
    const on = 'var(--ui-accent-hi)', el = h('span', { class: 'tut-mouse' });
    const fill = (p: string) => (p === part ? on : 'none');
    el.innerHTML = `<svg viewBox="0 0 36 44" width="36" height="44" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
        <path d="M17 7H15a8 8 0 0 0-8 8v4h10z" fill="${fill('left')}"/><path d="M19 7h2a8 8 0 0 1 8 8v4H19z" fill="${fill('right')}"/>
        <path d="M7 21h22v7a11 11 0 0 1-22 0z"/><rect x="16" y="9.500" width="4" height="8" rx="2" fill="${part === 'wheel' ? on : '#14110f'}"/>
        ${part === 'move' ? `<path d="M4 20l-3 3 3 3M32 20l3 3-3 3M15 4l3-3 3 3M15 41l3 3 3-3" stroke="${on}"/>` : ''}</svg>`;
    el.append(h('small', {}, label));
    return el;
}

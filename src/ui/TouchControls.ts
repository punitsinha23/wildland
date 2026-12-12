import { h } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import type { Action, InputManager } from '@/input/InputManager';

/** A thumb zone; a finger can slide between the buttons of one zone without lifting. */
type Zone = 'drive' | 'steer' | 'actions' | 'items';

interface Btn { el: HTMLButtonElement; action: Action; zone: Zone }

/**
 * On-screen controls for phones and tablets.
 *
 *   left thumb:  accelerate / brake-reverse (with boost and handbrake beside them)
 *   right thumb: steer left / right, with shoot / grenade / camera just above
 *   above the pedals: refuel (pour a carried can) and repair (use a carried kit), with counts
 *
 * Every button holds its action in the InputManager exactly like its key would, so the
 * game doesn't know (or care) whether a key or a thumb is driving. In the drive and steer
 * zones a finger can slide from one button to the next (gas → brake, left → right) the way
 * thumbs naturally rock; action buttons never pick up a sliding finger, so a grenade is
 * only thrown on purpose. Shoot and grenade only show while there's something to use.
 *
 * Flipping the truck back over uses the existing "Flip upright" button, which appears
 * by itself when the truck is stuck on its side or roof. Holding the phone upright is
 * handled by the rotate cover (ui/Screen.ts).
 */
export class TouchControls {
    readonly el: HTMLDivElement;
    private input: InputManager;
    private byEl = new Map<Element, Btn>();
    /** The button each finger (pointer id) is holding. */
    private fingers = new Map<number, Btn>();
    private fire: Btn;
    private switchWeapon: Btn;
    private grenade: Btn;
    private camera: Btn;
    private useCar: Btn;
    private holster: Btn;
    private fuelCount = h('span', { class: 'tc-count' });
    private repairCount = h('span', { class: 'tc-count' });
    private refuelBtn: Btn;
    private repairBtn: Btn;

    constructor(input: InputManager) {
        this.input = input;
        document.body.classList.add('touch');

        const gas = this.button('forward', 'drive', 'tc-gas', chevron(-90), 'Accelerate');
        const brake = this.button('back', 'drive', 'tc-brake', chevron(90), 'Brake / reverse');
        const boost = this.button('boost', 'drive', 'tc-boost', icon('boost'), 'Boost');
        const handbrake = this.button('handbrake', 'drive', 'tc-handbrake', icon('handbrake'), 'Handbrake');
        const left = this.button('left', 'steer', 'tc-left', chevron(180), 'Steer left');
        const right = this.button('right', 'steer', 'tc-right', chevron(0), 'Steer right');
        this.camera = this.button('camera', 'actions', 'tc-camera', icon('camera'), 'Change camera');
        this.useCar = this.button('enterExit', 'actions', 'tc-car', icon('car'), 'Get out of the car / get in');
        this.holster = this.button('holster', 'actions', 'tc-holster', icon('hand'), 'Put the guns away / take one out');
        this.switchWeapon = this.button('switchWeapon', 'actions', 'tc-switch', icon('ammo'), 'Switch weapon');
        this.grenade = this.button('grenade', 'actions', 'tc-grenade', icon('grenade'), 'Throw grenade');
        this.fire = this.button('fire', 'actions', 'tc-fire', icon('ammo'), 'Shoot');
        this.refuelBtn = this.button('useFuel', 'items', 'tc-item tc-refuel', icon('fuel'), 'Refuel (pour a fuel can)');
        this.repairBtn = this.button('useRepair', 'items', 'tc-item tc-repair', icon('heart'), 'First aid (use a first-aid kit)');
        this.refuelBtn.el.append(this.fuelCount);
        this.repairBtn.el.append(this.repairCount);

        this.el = h('div', { class: 'touch-controls' },
            this.zone('tc-items', this.refuelBtn.el, this.repairBtn.el),
            this.zone('tc-drive', gas.el, boost.el, brake.el, handbrake.el),
            this.zone('tc-actions', this.camera.el, this.useCar.el, this.holster.el, this.switchWeapon.el, this.grenade.el, this.fire.el),
            this.zone('tc-steer', left.el, right.el),
        );
        this.el.hidden = true;
        this.setWeapons(0, 0, null, 0);
        this.setOnFoot(false, false);
        document.body.append(this.el);
    }

    /** Shown only while playing; hiding lets go of every button and any unread taps. */
    setVisible(show: boolean): void {
        if (!show) {
            for (const id of [...this.fingers.keys()]) this.lift(id);
            this.input.clearPresses();
        }
        this.el.hidden = !show;
    }

    /** On foot there's no camera to change, but guns to put away; the car button shows when you can get out, or in. */
    setOnFoot(onFoot: boolean, canUseCar: boolean): void {
        this.show(this.camera, !onFoot);
        this.show(this.useCar, canUseCar);
        this.show(this.holster, onFoot);
    }

    /** Shoot / grenade only appear while there are rounds / grenades to use. */
    setWeapons(ammo: number, rifleAmmo: number, equippedAmmo: number | null, grenades: number): void {
        this.show(this.fire, ammo > 0);
        this.show(this.switchWeapon, equippedAmmo !== null && rifleAmmo > 0 && equippedAmmo > 0);
        this.show(this.grenade, grenades > 0);
    }

    /**
     * Carried fuel cans / first-aid kits. The buttons always show (so you know they exist), dimmed
     * at zero; `refuelling` lights the fuel button while a can is being poured.
     */
    setItems(fuelCans: number, repairKits: number, refuelling: boolean): void {
        this.fuelCount.textContent = String(fuelCans);
        this.repairCount.textContent = String(repairKits);
        this.refuelBtn.el.classList.toggle('empty', fuelCans === 0 && !refuelling);
        this.repairBtn.el.classList.toggle('empty', repairKits === 0);
        this.refuelBtn.el.classList.toggle('busy', refuelling);
    }

    private show(b: Btn, on: boolean): void {
        if (b.el.hidden === !on) return;
        b.el.hidden = !on;
        if (!on) for (const [id, held] of this.fingers) if (held === b) this.lift(id);
    }

    private button(action: Action, zone: Zone, cls: string, content: Node, label: string): Btn {
        const el = h('button', { class: `tc-btn ${cls}`, tabindex: '-1', 'aria-label': label, 'aria-pressed': 'false' }, content);
        const b: Btn = { el, action, zone };
        this.byEl.set(el, b);
        return b;
    }

    /**
     * A thumb zone. The zone (not the button) captures the finger, so it keeps getting the
     * finger's moves and can hand the press to whichever button the thumb slides onto.
     */
    private zone(cls: string, ...buttons: HTMLButtonElement[]): HTMLDivElement {
        const z = h('div', { class: `tc-zone ${cls}` }, ...buttons);
        z.addEventListener('pointerdown', (e) => {
            const b = this.at(e);
            if (!b) return;
            e.preventDefault();
            e.stopPropagation(); // not a camera drag
            z.setPointerCapture(e.pointerId);
            this.hold(e.pointerId, b);
        });
        z.addEventListener('pointermove', (e) => {
            const cur = this.fingers.get(e.pointerId);
            if (!cur || cur.zone === 'actions') return;
            // Off every button (a thumb drifting past the edge) keeps the current press.
            const b = this.at(e);
            if (b && b !== cur && b.zone === cur.zone) this.hold(e.pointerId, b);
        });
        const end = (e: PointerEvent) => this.lift(e.pointerId);
        z.addEventListener('pointerup', end);
        z.addEventListener('pointercancel', end);
        z.addEventListener('lostpointercapture', end);
        z.addEventListener('contextmenu', (e) => e.preventDefault()); // long-press menu
        return z;
    }

    /** The visible button under the finger (elementFromPoint ignores pointer capture). */
    private at(e: PointerEvent): Btn | undefined {
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.tc-btn');
        return el ? this.byEl.get(el) : undefined;
    }

    private hold(id: number, b: Btn): void {
        const prev = this.fingers.get(id);
        this.fingers.set(id, b);
        if (prev) this.refresh(prev);
        this.refresh(b);
    }

    private lift(id: number): void {
        const b = this.fingers.get(id);
        if (!b) return;
        this.fingers.delete(id);
        this.refresh(b);
    }

    /** A button is down while any finger holds it (two thumbs on one button = one press). */
    private refresh(b: Btn): void {
        let down = false;
        for (const held of this.fingers.values()) if (held === b) { down = true; break; }
        this.input.setVirtual(b.action, down);
        b.el.classList.toggle('down', down);
        b.el.setAttribute('aria-pressed', String(down));
    }
}

/** A rounded chevron pointing at `deg` (0 = right, 90 = down). */
function chevron(deg: number): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'tc-arrow');
    svg.style.transform = `rotate(${deg}deg)`;
    const p = document.createElementNS(ns, 'path');
    p.setAttribute('d', 'M9 5l7 7-7 7');
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '3');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    svg.append(p);
    return svg;
}

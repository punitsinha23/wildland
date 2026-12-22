import { h } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { Joystick } from '@/ui/Joystick';
import type { Action, InputManager } from '@/input/InputManager';

/** A thumb zone; a finger can slide between the buttons of one zone without lifting. */
type Zone = 'drive' | 'steer' | 'actions' | 'items';

interface Btn { el: HTMLButtonElement; action: Action; zone: Zone }

/**
 * On-screen controls for phones and tablets.
 *
 *   in the car   left thumb: up / down arrows (gas, brake-reverse), boost and handbrake beside them
 *                right thumb: left / right arrows to steer, shoot and grenade just above
 *   on foot      left thumb: a stick to walk and run (ui/Joystick.ts)
 *                right thumb: shoot (dragging it aims, too), grenade, scope, jump; drag anywhere else to look
 *   both         a column beside the right thumb: car, switch weapon, camera or guns away;
 *                refuel and first aid, with counts, beside the left thumb
 *
 * Every button has its own place (ui.css), so nothing moves when another one comes or goes.
 * Buttons hold their action in the InputManager exactly like a key would, so the game doesn't
 * know (or care) whether a key or a thumb is driving. In the drive and steer zones a finger can
 * slide from one button to the next (gas → brake, left → right) the way thumbs naturally rock;
 * action buttons never pick up a sliding finger, so a grenade is only thrown on purpose. Shoot
 * and grenade only show while there's something to use.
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
    private stick: Joystick;
    private driving: Btn[];
    private jump: Btn;
    private scope: Btn;
    private onFoot: boolean | null = null;
    private passenger = false;
    /** The finger on the shoot button, where it was last: on foot, dragging it aims. */
    private aim: { id: number; x: number; y: number } | null = null;
    private onLook: (dx: number, dy: number) => void;
    private fire: Btn;
    private switchWeapon: Btn;
    private grenade: Btn;
    private camera: Btn;
    private useCar: Btn;
    private holster: Btn;
    private bagBtn: Btn;
    private fuelCount = h('span', { class: 'tc-count' });
    private repairCount = h('span', { class: 'tc-count' });
    private refuelBtn: Btn;
    private repairBtn: Btn;

    /** `onLook`: a finger holding the shoot button on foot moved this far (px). */
    constructor(input: InputManager, onLook: (dx: number, dy: number) => void) {
        this.input = input;
        this.onLook = onLook;
        this.stick = new Joystick(input);
        document.body.classList.add('touch');

        const gas = this.button('forward', 'drive', 'tc-gas', chevron(-90), 'Accelerate');
        const brake = this.button('back', 'drive', 'tc-brake', chevron(90), 'Brake / reverse');
        const boost = this.button('boost', 'drive', 'tc-boost', icon('boost'), 'Boost');
        const handbrake = this.button('handbrake', 'drive', 'tc-handbrake', icon('handbrake'), 'Handbrake');
        const left = this.button('left', 'steer', 'tc-left', chevron(180), 'Steer left');
        const right = this.button('right', 'steer', 'tc-right', chevron(0), 'Steer right');
        this.driving = [gas, brake, boost, handbrake, left, right];
        this.jump = this.button('handbrake', 'actions', 'tc-jump', chevron(-90), 'Jump');
        this.scope = this.button('aim', 'actions', 'tc-scope', icon('scope'), 'Scope: look closer, and back');
        this.camera = this.button('camera', 'actions', 'tc-camera', icon('camera'), 'Change camera');
        this.useCar = this.button('enterExit', 'actions', 'tc-car', icon('car'), 'Get out of the car / get in');
        this.holster = this.button('holster', 'actions', 'tc-holster', icon('hand'), 'Put the guns away / take one out');
        this.switchWeapon = this.button('switchWeapon', 'actions', 'tc-switch', icon('ammo'), 'Switch weapon');
        this.grenade = this.button('grenade', 'actions', 'tc-grenade', icon('grenade'), 'Throw grenade');
        this.fire = this.button('fire', 'actions', 'tc-fire', icon('ammo'), 'Shoot');
        this.refuelBtn = this.button('useFuel', 'items', 'tc-item tc-refuel', icon('fuel'), 'Refuel (pour a fuel can)');
        this.bagBtn = this.button('bag', 'items', 'tc-item tc-bag', icon('bag'), 'Open the bag');
        this.repairBtn = this.button('useRepair', 'items', 'tc-item tc-repair', icon('heart'), 'First aid (use a first-aid kit)');
        this.refuelBtn.el.append(this.fuelCount);
        this.repairBtn.el.append(this.repairCount);

        this.el = h('div', { class: 'touch-controls' },
            this.stick.el,
            this.zone('tc-items', this.refuelBtn.el, this.repairBtn.el, this.bagBtn.el),
            this.zone('tc-drive', gas.el, boost.el, brake.el, handbrake.el),
            this.zone('tc-actions', this.camera.el, this.useCar.el, this.holster.el, this.switchWeapon.el, this.grenade.el, this.scope.el, this.jump.el, this.fire.el),
            this.zone('tc-steer', left.el, right.el),
        );
        this.el.hidden = true;
        this.setWeapons(0, 0, null, 0);
        this.setOnFoot(false, false);
        this.setScope(false, false);
        document.body.append(this.el);
    }

    /** Shown only while playing; hiding lets go of every button and any unread taps. */
    setVisible(show: boolean): void {
        if (!show) {
            for (const id of [...this.fingers.keys()]) this.lift(id);
            this.stick.release();
            this.input.clearPresses();
        }
        this.el.hidden = !show;
    }

    /** At the wheel: the arrows. On foot: the stick, a jump button, and guns to put away. A passenger only looks and shoots. The car button shows when you can get out, or in. */
    setOnFoot(onFoot: boolean, canUseCar: boolean, passenger = false): void {
        this.show(this.useCar, canUseCar);
        if (onFoot === this.onFoot && passenger === this.passenger) return;
        this.onFoot = onFoot;
        this.passenger = passenger;
        this.el.classList.toggle('on-foot', onFoot);
        this.stick.setVisible(onFoot && !passenger);
        for (const b of this.driving) this.show(b, !onFoot);
        this.show(this.jump, onFoot && !passenger);
        this.show(this.holster, onFoot);
    }

    /** Shoot / grenade only appear while there are rounds / grenades to use. */
    setWeapons(ammo: number, rifleAmmo: number, equippedAmmo: number | null, grenades: number): void {
        this.show(this.fire, ammo > 0);
        this.show(this.switchWeapon, equippedAmmo !== null && rifleAmmo > 0 && equippedAmmo > 0);
        this.show(this.grenade, grenades > 0);
    }

    /** The scope button (on foot, with a gun out): lit while you're looking through it. */
    setScope(can: boolean, on: boolean): void {
        this.show(this.scope, can);
        this.scope.el.classList.toggle('on', on);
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
            if (b === this.fire) this.aim = { id: e.pointerId, x: e.clientX, y: e.clientY };
        });
        z.addEventListener('pointermove', (e) => {
            const cur = this.fingers.get(e.pointerId), aim = this.aim;
            if (cur === this.fire && aim?.id === e.pointerId) {
                if (this.onFoot) this.onLook(e.clientX - aim.x, e.clientY - aim.y);
                aim.x = e.clientX; aim.y = e.clientY;
            }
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

import { FootGuns, isLooseGun, OnFootConfig, type FootGunId } from '@/config/OnFootConfig';
import { BAG_SIZE, type BagItem } from '@/gameplay/bag/Bag';
import { h } from '@/ui/dom';
import { wearBar } from '@/ui/HUD';
import { gunArt, type GunArtId } from '@/ui/GunArt';
import { icon } from '@/ui/Icons';
import { AMMO_TYPES, Ammo, ammoCss, type AmmoType } from '@/config/Ammo';

/** What the bag screen shows. */
export interface BagView {
    slots: readonly (BagItem | null)[];
    /** The gun in your hands (on foot), or null. */
    held: FootGunId | null;
    /** The melee weapons: they take no box. */
    melee: readonly { id: FootGunId; condition: number }[];
    /** Guns carried. */
    guns: number;
    meleeKey: string;
    grenades: number;
    /** Rounds carried of each kind (not in a box). */
    ammo: Record<AmmoType, number>;
    closeKey: string;
}

/** What the boxes do when clicked, dropped or dragged. */
export interface BagActions { use: (i: number) => void; drop: (i: number) => void; swap: (a: number, b: number) => void; melee: (id: FootGunId) => void; dropMelee: (id: FootGunId) => void; close: () => void }

const gunOf = (item: BagItem): FootGunId | null => (item.startsWith('gun:') ? (item.slice(4) as FootGunId) : null);

/**
 * The bag (Tab): twelve boxes, one gun or one thing in each. Click a box to take the gun out or
 * use the thing; drag a box onto another to swap them; × (or right-click) leaves it on the ground.
 */
export class BagScreen {
    readonly el: HTMLElement;
    private grid: HTMLElement;
    private melee: HTMLElement;
    private title: HTMLElement;
    private foot: HTMLElement;
    private drawn = '';
    private dragging = -1;
    private on: BagActions;

    constructor(on: BagActions) {
        this.on = on;
        this.title = h('h2', {});
        this.grid = h('div', { class: 'bag-grid' });
        this.melee = h('div', { class: 'bag-melee' });
        this.foot = h('p', { class: 'bag-foot' });
        const panel = h('div', { class: 'bag-panel', role: 'dialog', 'aria-label': 'Bag' },
            h('header', {}, this.title, h('button', { class: 'bag-close', 'aria-label': 'Close the bag', onclick: () => on.close() }, '×')),
            this.grid, this.melee, this.foot);
        this.el = h('div', { class: 'bag' }, panel);
        this.el.hidden = true;
        // Clicks here are not shots, and the right button is for dropping, not a menu.
        for (const e of ['pointerdown', 'mousedown']) this.el.addEventListener(e, (ev) => ev.stopPropagation());
        this.el.addEventListener('contextmenu', (ev) => ev.preventDefault());
        // A click outside the panel closes it.
        this.el.addEventListener('click', (ev) => { if (ev.target === this.el) on.close(); });
        document.body.appendChild(this.el);
    }

    get open(): boolean { return !this.el.hidden; }
    set open(on: boolean) {
        this.el.hidden = !on;
        if (!on) this.drawn = '';
    }

    /** Per frame while open: redrawn only when something in it changed. */
    show(v: BagView): void {
        const key = JSON.stringify(v);
        if (key === this.drawn) return;
        this.drawn = key;
        const used = v.slots.filter((s) => s !== null).length;
        this.title.textContent = `Bag ${used} / ${BAG_SIZE} · Guns ${v.guns} / ${OnFootConfig.carry.guns}`;
        this.grid.replaceChildren(...v.slots.map((item, i) => this.box(item, i, v)));
        this.melee.replaceChildren(h('span', {}, h('kbd', {}, v.meleeKey), `Melee ${v.melee.length} / ${OnFootConfig.carry.melee}`), ...v.melee.map(({ id, condition }) => {
            const name = FootGuns[id].name, held = id === v.held, el = h('div', { class: `bag-box${held ? ' held' : ''}` },
                h('button', { class: 'bag-use', onclick: () => this.on.melee(id), title: `Take out the ${name}` }, gunArt(id as GunArtId), h('b', {}, name), wearBar(condition)),
                h('button', { class: 'bag-drop', 'aria-label': `Drop ${name}`, title: 'Drop it here', onclick: () => this.on.dropMelee(id) }, '×'));
            el.addEventListener('contextmenu', () => this.on.dropMelee(id));
            return el;
        }));
        this.foot.replaceChildren(
            h('span', { class: 'bag-ammo' }, ...AMMO_TYPES.map((t) => h('span', { class: 'bag-ammo-kind', style: `color:${ammoCss(t)}`, title: Ammo[t].name },
                icon('ammo'), `${v.ammo[t]}`, h('small', {}, Ammo[t].tag)))),
            h('span', {}, 'Click: take out / use'), h('span', {}, 'Drag: move'), h('span', {}, '× or right-click: drop'),
            h('span', {}, h('kbd', {}, v.closeKey), 'close'));
    }

    private box(item: BagItem | null, i: number, v: BagView): HTMLElement {
        const gun = item && gunOf(item);
        const held = gun !== null && gun === v.held;
        const el = h('div', { class: `bag-box${item ? '' : ' empty'}${held ? ' held' : ''}`, 'data-i': i });
        if (item) {
            // A gun's box says which ammo it takes, in that ammo's colour.
            const kind = gun ? FootGuns[gun].ammo : null;
            const [art, name, note] = gun
                ? [gunArt(gun), FootGuns[gun].name, held ? 'In your hands' : kind ? '' : 'Never runs out']
                : item === 'grenade' ? [icon('grenade'), 'Grenades', `× ${v.grenades}`]
                    : item === 'fuel' ? [icon('fuel'), 'Fuel can', 'For the car'] : [icon('medkit'), 'First-aid kit', 'Heals you'];
            const canDrop = !gun || isLooseGun(gun);
            el.append(h('button', { class: 'bag-use', onclick: () => this.on.use(i), title: gun ? `Take out the ${name}` : `Use: ${name}` },
                art, h('b', {}, name), kind && !held ? h('small', { class: 'bag-ammo-note', style: `color:${ammoCss(kind)}` }, `${Ammo[kind].tag} · ${v.ammo[kind]}`) : h('small', {}, note)));
            if (canDrop) el.append(h('button', { class: 'bag-drop', 'aria-label': `Drop ${name}`, title: 'Drop it here', onclick: () => this.on.drop(i) }, '×'));
            el.addEventListener('contextmenu', () => { if (canDrop) this.on.drop(i); });
            el.draggable = true;
            el.addEventListener('dragstart', (e) => { this.dragging = i; e.dataTransfer?.setData('text/plain', String(i)); el.classList.add('lifted'); });
            el.addEventListener('dragend', () => { this.dragging = -1; el.classList.remove('lifted'); });
        }
        el.addEventListener('dragover', (e) => { if (this.dragging >= 0) { e.preventDefault(); el.classList.add('over'); } });
        el.addEventListener('dragleave', () => el.classList.remove('over'));
        el.addEventListener('drop', (e) => {
            e.preventDefault();
            el.classList.remove('over');
            if (this.dragging >= 0 && this.dragging !== i) this.on.swap(this.dragging, i);
            this.dragging = -1;
        });
        return el;
    }
}

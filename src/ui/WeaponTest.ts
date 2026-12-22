import { FoundWeapons } from '@/config/FoundWeapons';
import { FOOT_GUN_IDS, FootGuns, isFoundGun, type FootGunId } from '@/config/OnFootConfig';
import { h } from '@/ui/dom';
import { gunArt } from '@/ui/GunArt';

const GROUPS = [['Rifles', ['rifle', 'smg']], ['Pistols', ['pistol']], ['Shotguns', ['shotgun']], ['Snipers', ['sniper']], ['Melee', ['melee']]] as const;
const kindOf = (id: FootGunId): string => isFoundGun(id) ? FoundWeapons[id].kind : id === 'm4' ? 'rifle' : 'pistol';

/** Test mode (F3), on foot: every weapon to try, one click away. */
export class WeaponTest {
    readonly el: HTMLElement;
    private list: HTMLElement;
    private hint: HTMLElement;
    private buttons = new Map<FootGunId, HTMLButtonElement>();

    constructor(on: { pick: (id: FootGunId) => void; toggle: () => void }) {
        this.hint = h('button', { class: 'weapon-test-hint', onclick: on.toggle });
        this.list = h('div', { class: 'weapon-test-list', role: 'dialog', 'aria-label': 'Test weapons' },
            ...GROUPS.map(([title, kinds]) => h('section', {}, h('h3', {}, title), h('div', {},
                ...FOOT_GUN_IDS.filter((id) => (kinds as readonly string[]).includes(kindOf(id))).map((id) => {
                    const b = h('button', { onclick: () => on.pick(id) }, gunArt(id), h('span', {}, FootGuns[id].name));
                    this.buttons.set(id, b);
                    return b;
                })))));
        this.list.hidden = true;
        this.el = h('div', { class: 'weapon-test' }, this.hint, this.list);
        this.el.hidden = true;
        // Clicks here are not shots.
        for (const e of ['pointerdown', 'mousedown']) this.el.addEventListener(e, (ev) => ev.stopPropagation());
        document.body.appendChild(this.el);
    }

    get open(): boolean { return !this.list.hidden; }
    set open(on: boolean) { this.list.hidden = !on; }

    /** Per frame: the weapon in hand, or null while there's nothing to test (in the car, paused, test mode off). */
    show(gun: FootGunId | null): void {
        this.el.hidden = gun === null;
        if (gun === null) { this.open = false; return; }
        const text = `T  All weapons     [  ]  Previous / next     ${FootGuns[gun].name}`;
        if (this.hint.textContent === text) return;
        this.hint.textContent = text;
        for (const [id, b] of this.buttons) b.classList.toggle('on', id === gun);
    }
}

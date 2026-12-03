import { h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { isTouchDevice, keyLabel, type Bindings } from '@/input/InputManager';

interface Kind { name: string; icon: IconName; danger: string; level: 'high' | 'low' | 'boom'; text: string }

const KINDS: Kind[] = [
    {
        name: 'Runners', icon: 'runner', danger: 'Dangerous', level: 'high',
        text: 'By day a few, and they give up if you get away. At night they hunt in packs, sprint after you and never stop. If they catch a slow truck they grab on and can roll it.',
    },
    {
        name: 'Walkers', icon: 'walker', danger: 'Slow', level: 'low',
        text: 'Come out at night. They shuffle after you and never run. Only a problem if you stop and let them gather round.',
    },
    {
        name: 'Crawlers', icon: 'crawler', danger: 'Explosive', level: 'boom',
        text: 'Crawl at the truck and blow up when they get close. Shoot them first — or let them go off in a crowd: the blast kills every zombie near it.',
    },
];

/**
 * "How to survive": the three kinds of zombie and the goal. Opens by itself before the first
 * game, and from the main menu any time.
 */
export class GuideScreen extends Layer {
    private keys = h('p', { class: 'guide-keys' });
    private action: HTMLButtonElement;
    private onClose: () => void = () => {};

    constructor() {
        super('guide dim');
        this.action = h('button', { class: 'btn primary', onclick: () => this.close() }, 'Got it');
        this.el.append(h('div', { class: 'panel guide-panel' },
            h('h2', {}, 'How to survive'),
            h('div', { class: 'panel-scroll' },
                h('p', { class: 'guide-goal' }, 'Gather fuel and weapons while it\'s light. Survive the night.'),
                h('div', { class: 'guide-kinds' }, ...KINDS.map((k) => h('div', { class: `guide-kind ${k.level}` },
                    h('div', { class: 'guide-portrait' }, icon(k.icon)),
                    h('div', {},
                        h('h3', {}, k.name, h('span', { class: 'guide-tag' }, k.danger)),
                        h('p', {}, k.text))))),
                h('div', { class: 'guide-tips' },
                    h('div', {}, icon('fuel'), 'Fuel runs out — follow the orange beams to cans.'),
                    h('div', {}, icon('ammo'), 'Blue beams: rifles. Red beams: grenades.'),
                    h('div', {}, icon('coin'), 'Some zombies drop coins: drive over them.')),
                this.keys),
            h('div', { class: 'settings-footer' }, h('span'), this.action),
        ));
    }

    /** `playing`: opened right before a game (button says "Start"); otherwise from the menu ("Back"). */
    open(bindings: Bindings, playing: boolean, onClose: () => void): void {
        this.onClose = onClose;
        if (isTouchDevice()) {
            this.keys.replaceChildren(
                'On-screen buttons: steer and pedal to drive, hold Shoot to fire, tap Grenade or Switch weapon. ' +
                'Refuel and Repair are above the pedals (refuelling takes a few seconds, and the truck stops), drag the screen to look around, ' +
                'and use the top-right button to pause.');
        } else {
            const k = (a: keyof Bindings) => keyLabel(bindings[a][0]);
            this.keys.replaceChildren(
                'Drive ', h('kbd', {}, k('forward')), h('kbd', {}, k('left')), h('kbd', {}, k('back')), h('kbd', {}, k('right')),
                '  ·  shoot ', h('kbd', {}, k('fire')), '  ·  switch weapon ', h('kbd', {}, k('switchWeapon')), '  ·  grenade ', h('kbd', {}, k('grenade')),
                '  ·  boost ', h('kbd', {}, k('boost')), '  ·  pause ', h('kbd', {}, k('pause')));
        }
        this.action.replaceChildren(...(playing ? [icon('play'), 'Start'] : ['Back']));
        this.show();
        this.action.focus();
    }

    close(): void {
        this.hide();
        this.onClose();
    }
}

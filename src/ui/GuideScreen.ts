import { h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { isTouchDevice, keyLabel, type Bindings } from '@/input/InputManager';

interface Kind { name: string; image: string; danger: string; level: 'high' | 'low' | 'boom'; text: string }

const KINDS: Kind[] = [
    {
        name: 'Runners', image: 'images/zombie-runner.webp', danger: 'Dangerous', level: 'high',
        text: 'By day they give up if you get away. At night they hunt in packs and never stop. They grab a slow truck and can roll it.',
    },
    {
        name: 'Walkers', image: 'images/zombie-walker.webp', danger: 'Slow', level: 'low',
        text: 'They shuffle after you at night and never run. Only a problem if you stop and let them gather round.',
    },
    {
        name: 'Soldiers', image: 'images/zombie-soldier.webp', danger: 'Armoured', level: 'high',
        text: 'A few turn up at night. Slower than runners, but they take 5 or 6 bullets and hit harder. Run them over if you can.',
    },
    {
        name: 'Crawlers', image: 'images/zombie-crawler.webp', danger: 'Explosive', level: 'boom',
        text: 'They blow up next to your truck. Shoot them first, ideally in a crowd: the blast kills every zombie near it.',
    },
    {
        name: 'Brutes', image: 'images/zombie-boss.webp', danger: 'Boss', level: 'high',
        text: 'Some nights, one or two come for you. You can\'t run them down. Shoot from a distance, and drive off when the claws go up.',
    },
];

interface Rule { icon: IconName; title: string; text: string }

/** The rule that costs players the most: it gets its own box. */
const SAVE_RULES: Rule[] = [
    { icon: 'save', title: 'Save to keep your coins', text: 'Pause and press Save game. Saved coins are yours for good.' },
    { icon: 'skull', title: 'Die and you lose the rest', text: 'All coins since your last save are gone. Restarting or quitting loses them too.' },
    { icon: 'warning', title: 'No saving while chased', text: 'If zombies are after you, get away from them first.' },
];

const RULES: Rule[] = [
    { icon: 'fuel', title: 'Watch your fuel', text: 'Run dry and you\'re walking. Follow the orange beams to cans.' },
    { icon: 'ammo', title: 'Arm yourself', text: 'Blue beams are rifles, red beams are grenades.' },
    { icon: 'heart', title: 'Protect yourself', text: 'Green beams are first-aid kits: they heal you, not the car. Get away from zombies and you slowly heal too.' },
    { icon: 'stamina', title: 'Mind your breath', text: 'On foot, running uses up stamina. Run dry and you can only walk until you\'ve rested.' },
    { icon: 'car', title: 'Find another car', text: 'The car cannot be repaired. When it is wrecked, get out, holster your weapon and head to town for another one.' },
    { icon: 'road', title: 'Fear the tunnels', text: 'It\'s always night in there, even at noon.' },
];

const ruleList = (rules: Rule[], cls: string) => h('div', { class: cls }, ...rules.map((r) => h('div', { class: 'guide-rule' },
    icon(r.icon), h('div', {}, h('b', {}, r.title), h('p', {}, r.text)))));

/**
 * "How to survive": the goal, the kinds of zombie, and the rules. Opens by itself before the first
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
                    h('div', { class: 'guide-portrait' }, h('img', { src: import.meta.env.BASE_URL + k.image, alt: '', width: 560, height: 420 })),
                    h('div', { class: 'guide-kind-text' },
                        h('h3', {}, k.name, h('span', { class: 'guide-tag' }, k.danger)),
                        h('p', {}, k.text))))),
                ruleList(SAVE_RULES, 'guide-rules guide-save'),
                ruleList(RULES, 'guide-rules'),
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
                'Refuel and First aid are above the pedals (refuelling takes a few seconds, and the truck stops), drag the screen to look around, ' +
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

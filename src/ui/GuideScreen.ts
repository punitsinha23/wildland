import { h, Layer } from '@/ui/dom';
import { icon, type IconName } from '@/ui/Icons';
import { isTouchDevice, keyLabel, type Bindings } from '@/input/InputManager';

interface Kind { name: string; image: string; danger: string; level: 'high' | 'low' | 'boom'; text: string }

const KINDS: Kind[] = [
    {
        name: 'Women', image: 'images/zombie-woman.webp', danger: 'Dangerous', level: 'high',
        text: 'Most shamble after you with their arms out, but some run: walking won\'t get you away. By day they give up if you get away. At night one brings the whole pack, and they never stop.',
    },
    {
        name: 'Men', image: 'images/zombie-man.webp', danger: 'Dangerous', level: 'high',
        text: 'A little slower, and just as stubborn. Running down a whole pack of them costs you speed and dents the car. Stop, and they gather round, grab hold of your truck and can roll it.',
    },
    {
        name: 'Crawlers', image: 'images/zombie-crawler.webp', danger: 'Explosive', level: 'boom',
        text: 'They blow up next to your truck. Shoot them first, ideally in a crowd: the blast kills every zombie near it.',
    },
];

interface Rule { icon: IconName; title: string; text: string }

/** What's kept and what isn't: it gets its own box. */
const SAVE_RULES: Rule[] = [
    { icon: 'save', title: 'Your coins are safe', text: 'Every coin you pick up is yours for good, even if you die. The game saves by itself.' },
    { icon: 'skull', title: 'Die and the run is over', text: 'Unless you pay coins to come back: 50 the first time, then twice as much each time in the same world.' },
    { icon: 'warning', title: 'No saving while chased', text: 'If you quit with zombies after you, you go back to the last save. Get away from them first.' },
];

const RULES: Rule[] = [
    { icon: 'fuel', title: 'Watch your fuel', text: 'Run dry and you\'re walking. Follow the orange glow to cans.' },
    { icon: 'ammo', title: 'Arm yourself', text: 'Gold glow is a new gun, red grenades. Ammo glows in its colour: blue rifle, white pistol, pink shotgun shells, purple sniper — the same colour as the counter on your gun.' },
    { icon: 'heart', title: 'Protect yourself', text: 'Green glow is a first-aid kit: they heal you, not the car. Get away from zombies and you slowly heal too.' },
    { icon: 'stamina', title: 'Mind your breath', text: 'On foot, running uses up stamina. Run dry and you can only walk until you\'ve rested.' },
    { icon: 'breath', title: 'Water keeps them off', text: 'Zombies won\'t go into lakes or rivers, but you can\'t shoot while swimming, and you drown if you stay in too long. Watch your breath.' },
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
                'In the car: up and down arrows drive, left and right arrows steer. On foot: the stick on the left walks (push it to the edge to run), drag the screen to look around. ' +
                'Hold Shoot to fire, tap Grenade or Switch weapon. Refuel and First aid are on the left (refuelling takes a few seconds, and the truck stops). Tap the map to zoom out, ' +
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

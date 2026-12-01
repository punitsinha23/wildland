import { h } from '@/ui/dom';
import { isTouchDevice, keyLabel, type Bindings } from '@/input/InputManager';

/** "How to play" card: keys on desktop, the on-screen buttons on phones and tablets. */
export function controlsCard(b: Bindings): HTMLElement {
    const keys = (codes: string[]) => h('td', {}, ...codes.map((c) => h('kbd', {}, keyLabel(c))));
    const row = (label: string, codes: string[]) => h('tr', {}, h('td', {}, label), keys(codes.slice(0, 2)));
    const info = (label: string, text: string) => h('tr', {}, h('td', {}, label), h('td', { class: 'hint' }, text));
    if (isTouchDevice()) {
        return h('div', { class: 'panel controls' },
            h('h3', {}, 'Controls'),
            h('table', {},
                info('Drive', 'On-screen steering and pedals'),
                info('Boost / handbrake', 'Buttons above the pedals'),
                info('Shoot / grenade', 'Shoot (hold) and Grenade buttons'),
                info('Camera', 'View button'),
                info('Flip / reset', '“Flip upright” button when stuck'),
                info('Use fuel / repair', 'Tap the × badges by the meters'),
                info('Look around', 'Drag the screen'),
                info('Pause', 'Top-right button in the HUD'),
            ),
        );
    }
    return h('div', { class: 'panel controls' },
        h('h3', {}, 'Controls'),
        h('table', {},
            h('tr', {}, h('td', {}, 'Drive'), keys([b.forward[0], b.left[0], b.back[0], b.right[0]].filter(Boolean))),
            row('Handbrake', b.handbrake),
            row('Boost', b.boost),
            row('Flip / reset', b.reset),
            row('Camera', b.camera),
            row('Shoot (hold)', b.fire),
            row('Grenade', b.grenade),
            row('Use fuel can', b.useFuel),
            row('Use repair kit', b.useRepair),
            h('tr', {}, h('td', {}, 'Look around'), h('td', { class: 'hint' }, 'drag mouse')),
            row('Mute', b.mute),
            row('Pause', b.pause),
        ),
    );
}

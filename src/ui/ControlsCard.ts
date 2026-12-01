import { h } from '@/ui/dom';
import { keyLabel, type Bindings } from '@/input/InputManager';

/** "How to play" card built from the current key bindings (so rebinding shows up here too). */
export function controlsCard(b: Bindings): HTMLElement {
    const keys = (codes: string[]) => h('td', {}, ...codes.map((c) => h('kbd', {}, keyLabel(c))));
    const row = (label: string, codes: string[]) => h('tr', {}, h('td', {}, label), keys(codes.slice(0, 2)));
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

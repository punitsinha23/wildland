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
                info('Drive', 'Left thumb: up arrow gas, down arrow brake / reverse. Right thumb: steer'),
                info('Boost / handbrake', 'Beside the gas and brake'),
                info('Shoot / grenade / switch weapon', 'Right side, once available'),
                info('Camera', 'Camera button: chase, far or hood in the car; third or first person on foot'),
                info('Flip / reset', '“Flip upright” button when stuck'),
                info('Refuel / first aid', 'Buttons on the left (refuelling takes ~5 s, parked)'),
                info('Look around', 'Drag the screen'),
                info('Get out / get in', 'Car button, when stopped or next to a car'),
                info('On foot', 'Left stick walks; push it to the edge to run. Up arrow jumps. Scope button: 2× closer. Keep holding Shoot and drag to aim. Hand button: guns away, run faster'),
                info('Map', 'Tap it to zoom out or in'),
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
            row('Camera (on foot: third / first person)', b.camera),
            row('Shoot (hold; mouse on foot)', b.fire),
            row('Switch weapon (or mouse wheel)', b.switchWeapon),
            row('Grenade', b.grenade),
            row('Use fuel can', b.useFuel),
            row('Use first-aid kit', b.useRepair),
            row('Bag (guns and items)', b.bag),
            h('tr', {}, h('td', {}, 'Look around'), h('td', { class: 'hint' }, 'drag mouse')),
            row('Get out / get in', b.enterExit),
            h('tr', {}, h('td', {}, 'On foot'), h('td', { class: 'hint' }, `mouse looks, left click shoots, right click opens the scope, the wheel zooms it (or switches gun), ${keyLabel(b.boost[0])} runs, ${keyLabel(b.handbrake[0])} jumps, ${keyLabel(b.reset[0])} reloads`)),
            row('Look behind you (hold, and move the mouse)', b.freeLook),
            row('Scope, 2× (tap or hold, on foot)', b.aim),
            row('Guns away (run faster)', b.holster),
            row('Flashlight', b.torch),
            row('Mouse pointer', b.cursor),
            row('Crouch (again: stand up)', b.crouch),
            row('Slide (while running)', b.crouch),
            row('Lie down (again: stand up)', b.prone),
            row('Mute', b.mute),
            row('Map size', b.map),
            row('Pause', b.pause),
        ),
    );
}

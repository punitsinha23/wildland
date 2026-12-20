import { Badges } from '@/config/Badges';
import type { BadgePopup } from '@/ui/BadgePopup';
import { h } from '@/ui/dom';

/** Dev only (open the game with ?badges): see and hear every badge as if you'd just earned it. Nothing is really earned. */
export function showBadgeTest(popup: BadgePopup): void {
    let at = 0;
    const one = (i: number) => { const b = Badges[i]; popup.add(b, `+${b.xp.toLocaleString('en')} XP`); };
    const pick = h('select', { 'aria-label': 'Badge' }, ...Badges.map((b, i) => h('option', { value: String(i) }, `${i + 1}. ${b.name}`)));
    const play = (i: number) => { at = i; pick.value = String(i); popup.clear(); one(i); };
    document.body.append(h('div', { class: 'badge-test' },
        h('b', {}, 'Badge test'), pick,
        h('button', { class: 'btn', onclick: () => play(Number(pick.value)) }, 'Show'),
        h('button', { class: 'btn', onclick: () => play((at + 1) % Badges.length) }, 'Next'),
        h('button', { class: 'btn', onclick: () => { popup.clear(); Badges.forEach((_, i) => one(i)); } }, 'Play all'),
        h('button', { class: 'btn', onclick: () => popup.clear() }, 'Stop')));
}

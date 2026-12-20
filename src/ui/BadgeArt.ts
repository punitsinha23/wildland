import { badgeImage, type Badge } from '@/config/Badges';
import { h } from '@/ui/dom';

/** A badge's picture, or a plain metal plate with its name until it has one. */
export function badgeArt(b: Badge, cls = ''): HTMLElement {
    if (b.shape === undefined) return h('div', { class: `badge-plate ${cls}`, title: b.name }, b.name);
    const img = h('img', { src: badgeImage(b.id), alt: b.name, title: b.name, class: cls, draggable: 'false' });
    img.style.setProperty('--shape', String(b.shape));
    return img;
}

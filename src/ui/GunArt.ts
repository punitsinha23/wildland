import { isFoundGun, type FoundGunId } from '@/config/OnFootConfig';
import type { WeaponId } from '@/config/WeaponDefs';

/** Side-on gun silhouettes for the HUD's weapon panel (muzzle left), in the current text colour. */
const ART = {
    m4: `<path d="M2 16.5h7v5H2zM9 17.8h24v2.6H9zM26 18l2-8h2.5v8zM33 14.5h30v9.5H33zM63 12.5h34V25H63zM69 7h19v3.6H69zM71 10h3v3h-3zM83 10h3v3h-3zM66 25h11.5l3.5 15H70.500zM87 25h8l5.500 13.500h-7.500zM97 15.500h16v4.500H97zM112 13.500h22v17h-7l-15-8z"/>`,
    pistol: `<path d="M36 9h60v11H36zM40 20h54v4H40zM74 24h20l7 18H82zM56 24h18v9H58.500l-2.500-4zM59 26v4l1.500 1H72v-5z" fill-rule="evenodd"/><path d="M38 6.500h4V9h-4zM90 6.500h5V9h-5z"/>`,
    rifle: `<path d="M2 17.500h42v3H2zM8 13h2.500v5H8zM36 15.500h34V24H36zM70 13.500h26V25H70zM74 8h20v3.500H74zM77 11h3v3h-3zM89 11h3v3h-3zM73 25h10l1.500 10H75zM90 25h7l7 10h-7zM96 15h14l26-1v18l-9 1-21-9H96z"/>`,
} satisfies Record<WeaponId | 'm4' | 'pistol', string>;

export type GunArtId = keyof typeof ART | FoundGunId;

export function gunArt(id: GunArtId): HTMLSpanElement {
    const el = document.createElement('span');
    el.className = `gun-art gun-${id}`;
    el.setAttribute('aria-hidden', 'true');
    if (isFoundGun(id)) { // drawn from the model by scripts/build-foundguns.mjs
        const url = `url(${import.meta.env.BASE_URL}images/guns/${id}.webp) center / contain no-repeat`;
        el.append(Object.assign(document.createElement('i'), { style: `mask: ${url}; -webkit-mask: ${url}` }));
        return el;
    }
    el.innerHTML = `<svg viewBox="0 0 138 44" xmlns="http://www.w3.org/2000/svg" fill="currentColor">${ART[id]}</svg>`;
    return el;
}

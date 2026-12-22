import { isFoundGun, type FoundGunId } from '@/config/OnFootConfig';
import type { WeaponId } from '@/config/WeaponDefs';

/** Side-on gun silhouettes for the HUD's weapon panel (muzzle left), in the current text colour. */
const ART = {
    m4: `<path d="M2 16.5h7v5H2zM9 17.8h24v2.6H9zM26 18l2-8h2.5v8zM33 14.5h30v9.5H33zM63 12.5h34V25H63zM69 7h19v3.6H69zM71 10h3v3h-3zM83 10h3v3h-3zM66 25h11.5l3.5 15H70.500zM87 25h8l5.500 13.500h-7.500zM97 15.500h16v4.500H97zM112 13.500h22v17h-7l-15-8z"/>`,
    pistol: `<path d="M36 9h60v11H36zM40 20h54v4H40zM74 24h20l7 18H82zM56 24h18v9H58.500l-2.500-4zM59 26v4l1.500 1H72v-5z" fill-rule="evenodd"/><path d="M38 6.500h4V9h-4zM90 6.500h5V9h-5z"/>`,
    rifle: `<path d="M2 17.500h42v3H2zM8 13h2.500v5H8zM36 15.500h34V24H36zM70 13.500h26V25H70zM74 8h20v3.500H74zM77 11h3v3h-3zM89 11h3v3h-3zM73 25h10l1.500 10H75zM90 25h7l7 10h-7zM96 15h14l26-1v18l-9 1-21-9H96z"/>`,
    lmg: `<path d="M2 17h40v3.500H2zM2 15.500h7v6.500H2zM16 20l-7 20h3l8-20zM22 20l6 20h3l-5-20zM38 13.500h26V24H38zM64 11h38v14H64zM60 25h22v14H60zM90 25h8l5 13h-7.500zM102 14h14l20-1v16l-9 1-12-7h-13zM70 7h16v2.500H70zM70 9h2.500v3H70zM84 9h2v3h-2z"/>`,
    hmg: `<path d="M2 15h48v6H2zM2 13h9v10H2zM20 12h4v12h-4zM30 12h4v12h-4zM40 12h4v12h-4zM50 10h52v17H50zM102 13h10v3h-10zM102 21h10v3h-10zM110 11h5v16h-5zM58 27h22v13H58zM84 27h6l5 13h-6z"/>`,
    sniper: `<path d="M2 18h58v2.600H2zM2 16h9v6.500H2zM50 16h24v8H50zM74 14.500h24V25H74zM66 5.500h34v6H66zM62 4.500h6v8h-6zM98 4.500h6v8h-6zM74 11h3v4h-3zM90 11h3v4h-3zM78 25h9v7h-9zM96 15.500h12l28-1.500v18l-10 1-16-8h-5l2 9h-7z"/>`,
    launcher: `<path d="M4 11h44v12H4zM48 13h12v9H48zM58 8h30v28a15 12 0 0 1-30-6zM88 14h14v10H88zM92 24h8l5 13h-7.500zM102 15h14l20-1v17l-9 1-12-8h-13zM50 23h6v11h-6zM66 4h14v3H66z"/>`,
    rpg: `<path d="M2 18l12-6 12 2v10l-12 2zM26 16h84v7H26zM110 16l14-5v17l-14-5zM60 23h7l3 13h-7zM80 23h7l3 13h-7zM66 8h3v8h-3zM64 7h12v3H64z"/>`,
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

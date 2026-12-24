import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { Upgrades, type UpgradeId } from '@/config/UpgradeConfig';
import { ownsVehicle, nextCost, upgradeLevel, type Progress } from '@/gameplay/career/Progression';
import { Vehicles, type VehicleId } from '@/config/Vehicles';
import { vehiclePreview } from '@/ui/GaragePreviews';
import { FootGuns, type FoundGunId } from '@/config/OnFootConfig';
import { HAND_GUN_IDS, HandGunPrices } from '@/config/Armory';
import { Ammo } from '@/config/Ammo';
import { gunArt } from '@/ui/GunArt';

export interface GarageActions {
    buyUpgrade: (id: UpgradeId) => void;
    buyVehicle: (id: VehicleId) => void;
    equipVehicle: (id: VehicleId) => void;
    buyHandGun: (id: FoundGunId) => void;
    /** Equip this owned gun (one at a time). */
    pickHandGun: (id: FoundGunId) => void;
}

type Tab = 'vehicles' | 'armory' | 'upgrades';

const FOOTER = 'Save your run to bank its coins. Vehicles and upgrades last for good.';

/**
 * Garage: buy and equip vehicles, spend banked coins on upgrades, and see your personal bests.
 * Opens from the main menu and the game-over screen. Buying/equipping goes through `actions`,
 * which own the rules (Progression) and saving; this screen only shows the state.
 */
export class Garage extends Layer {
    private bank = h('span', { class: 'bank-amount' });
    private tabBar = h('div', { class: 'tabs', role: 'tablist' });
    private tabs = {} as Record<Tab, HTMLButtonElement>;
    private pages = {} as Record<Tab, HTMLElement>;
    private footerHint = h('span', { class: 'hint' }, FOOTER);
    private progress: Progress | null = null;
    private actions: GarageActions;
    private onClose: () => void = () => {};
    private currentTab: Tab = 'vehicles';
    /** Vehicles whose model is still downloading (their card shows "Loading…"). */
    private loading = new Set<VehicleId>();

    constructor(actions: GarageActions) {
        super('garage dim');
        this.actions = actions;
        this.pages.vehicles = h('div');
        this.pages.armory = h('div');
        this.pages.upgrades = h('div');
        for (const [t, label] of [['vehicles', 'Vehicles'], ['armory', 'Armory'], ['upgrades', 'Upgrades']] as [Tab, string][]) {
            this.tabs[t] = h('button', { class: 'tab', role: 'tab', onclick: () => this.select(t) }, label);
            this.tabBar.append(this.tabs[t]);
        }
        // Only the page scrolls: title, tabs and Back stay put (matters on short phone screens).
        const pageScroll = h('div', { class: 'panel-scroll' }, this.pages.vehicles, this.pages.armory, this.pages.upgrades);
        this.el.append(h('div', { class: 'panel garage-panel' },
            h('div', { class: 'garage-head' },
                h('h2', {}, 'Garage'),
                h('div', { class: 'bank', title: 'Coins in the bank' }, icon('coin'), this.bank)),
            this.tabBar,
            pageScroll,
            h('div', { class: 'settings-footer' },
                this.footerHint,
                h('button', { class: 'btn', onclick: () => this.close() }, 'Back')),
        ));
        this.select('vehicles');
    }

    open(progress: Progress, onClose: () => void): void {
        this.progress = progress;
        this.onClose = onClose;
        this.setError(null);
        this.render();
        this.show();
        this.tabs[this.currentTab].focus({ preventScroll: true });
    }

    close(): void {
        this.hide();
        this.onClose();
    }

    /** Show a storage/model error in the footer, or restore the normal hint when null. */
    setError(msg: string | null): void {
        this.footerHint.textContent = msg ?? FOOTER;
        this.footerHint.classList.toggle('garage-error', msg !== null);
    }

    /** A vehicle's model is downloading, or has finished. */
    setLoading(id: VehicleId, loading: boolean): void {
        if (loading) this.loading.add(id);
        else this.loading.delete(id);
        if (this.visible) this.render();
    }

    /** Redraw from the current progress (or a freshly loaded one). */
    render(progress?: Progress): void {
        if (progress) this.progress = progress;
        const p = this.progress;
        if (!p) return;
        this.bank.textContent = String(p.bank);
        this.renderVehicles(p);
        this.renderArmory(p);
        this.renderUpgrades(p);
    }

    private select(t: Tab): void {
        this.currentTab = t;
        for (const k of Object.keys(this.pages) as Tab[]) {
            this.pages[k].hidden = k !== t;
            this.tabs[k].classList.toggle('active', k === t);
            this.tabs[k].setAttribute('aria-selected', String(k === t));
        }
    }

    private renderVehicles(p: Progress): void {
        this.pages.vehicles.replaceChildren(h('div', { class: 'vehicle-cards' }, ...Vehicles.map((def) => {
            const owned = ownsVehicle(p, def.id);
            const equipped = p.equipped === def.id;
            const loading = this.loading.has(def.id);
            const affordable = p.bank >= def.price;

            let action: HTMLButtonElement;
            if (loading) {
                action = h('button', { class: 'btn small vehicle-buy', disabled: true }, 'Loading…');
            } else if (equipped) {
                action = h('button', { class: 'btn small vehicle-buy equipped', disabled: true }, 'Equipped');
            } else if (owned) {
                action = h('button', {
                    class: 'btn small vehicle-buy',
                    'aria-label': `Equip ${def.name}`,
                    onclick: () => this.actions.equipVehicle(def.id),
                }, 'Equip');
            } else {
                action = h('button', {
                    class: 'btn small vehicle-buy', disabled: !affordable,
                    'aria-label': `Buy ${def.name} for ${def.price} coins`,
                    onclick: () => this.actions.buyVehicle(def.id),
                }, h('span', { class: 'buy-word' }, 'Buy'), h('span', { class: 'cost' }, icon('coin'), String(def.price)));
            }

            const stats = (['speed', 'grip', 'armour', 'fuel'] as const).map((key) => {
                const value = Math.max(1, Math.min(5, def.stats[key]));
                return h('div', { class: 'vehicle-stat' },
                    h('span', { class: 'stat-name' }, key === 'armour' ? 'Armour' : key[0].toUpperCase() + key.slice(1)),
                    h('div', { class: 'vehicle-bar', 'aria-label': `${key} ${value} of 5` },
                        ...[1, 2, 3, 4, 5].map((i) => h('span', { class: i <= value ? 'on' : '' }))));
            });

            const card = h('div', {
                class: `upgrade-card vehicle-card${equipped ? ' equipped' : ''}${owned ? '' : ' locked'}${affordable || owned ? '' : ' unaffordable'}`,
                'data-vehicle': def.id,
            },
                this.previewBox(def.name, vehiclePreview(def)),
                h('div', { class: 'vehicle-name' }, def.name),
                h('p', { class: 'upgrade-blurb' }, def.blurb),
                h('div', { class: 'vehicle-stats' }, ...stats),
                action);

            // The whole card is the Equip button, once you own it (the button itself still works).
            card.addEventListener('click', (e) => {
                if ((e.target as Element).closest('button') || !owned || equipped || loading) return;
                this.actions.equipVehicle(def.id);
            });
            return card;
        }), comingSoonCard('More vehicles are on the way.')));
    }

    private renderUpgrades(p: Progress): void {
        const card = (u: (typeof Upgrades)[number]): HTMLElement => {
            const level = upgradeLevel(p, u.id);
            const cost = nextCost(p, u);
            const pips = h('div', { class: 'pips', 'aria-label': `Level ${level} of ${u.costs.length}` },
                ...u.costs.map((_, i) => h('span', { class: i < level ? 'pip on' : 'pip' })));
            const buy = cost === null
                ? h('button', { class: 'btn small upgrade-buy maxed', disabled: true }, 'Maxed')
                : h('button', {
                    class: 'btn small upgrade-buy', disabled: p.bank < cost,
                    'aria-label': `Upgrade ${u.name} for ${cost} coins`,
                    onclick: () => this.actions.buyUpgrade(u.id),
                }, h('span', { class: 'buy-word' }, 'Upgrade'), h('span', { class: 'cost' }, icon('coin'), String(cost)));
            return h('div', { class: `upgrade-card${cost === null ? ' maxed' : ''}` },
                h('div', { class: 'upgrade-top' }, h('div', { class: 'upgrade-icon' }, icon(u.icon)),
                    h('div', {}, h('div', { class: 'upgrade-name' }, u.name), pips)),
                h('p', { class: 'upgrade-blurb' }, u.blurb),
                h('p', { class: 'upgrade-effect' }, `Each level: ${u.perLevel}`),
                buy);
        };
        const group = (g: 'vehicle' | 'character') => Upgrades.filter((u) => u.group === g).map(card);
        this.pages.upgrades.replaceChildren(
            h('h3', { class: 'garage-section' }, 'Vehicle'),
            h('div', { class: 'garage-cards' }, ...group('vehicle')),
            h('h3', { class: 'garage-section' }, 'Character'),
            h('p', { class: 'garage-section-note' }, 'Yourself, on foot: in every run and every match.'),
            h('div', { class: 'garage-cards' }, ...group('character'), comingSoonCard('More upgrades are on the way.')));
    }

    private renderArmory(p: Progress): void {
        // Bought once; the one equipped is in your bag every run and match, next to the M4 and the pistol.
        const cards = HAND_GUN_IDS.map((id) => {
            const g = FootGuns[id], price = HandGunPrices[id] ?? 0;
            const owned = p.ownedHandGuns.includes(id), equipped = p.handGun === id;
            const action = equipped
                ? h('button', { class: 'btn small vehicle-buy equipped', disabled: true }, 'Equipped')
                : owned
                    ? h('button', { class: 'btn small vehicle-buy', onclick: () => this.actions.pickHandGun(id) }, 'Equip')
                    : h('button', { class: 'btn small vehicle-buy', disabled: p.bank < price,
                        'aria-label': `Buy ${g.name} for ${price} coins`, onclick: () => this.actions.buyHandGun(id) },
                        h('span', { class: 'buy-word' }, 'Buy'), h('span', { class: 'cost' }, icon('coin'), String(price)));
            const facts = `Power ${g.damage}${g.pellets ? ` ×${g.pellets}` : ''} · ${g.fireRate}/s · ${g.range} m · ${g.magazine} rounds${g.ammo ? ` · ${Ammo[g.ammo].name.toLowerCase()}` : ''}`;
            const card = h('div', { class: `upgrade-card hand-gun-card${equipped ? ' equipped' : ''}${owned ? '' : ' locked'}` },
                h('div', { class: 'hand-gun-art' }, gunArt(id)),
                h('div', { class: 'vehicle-name weapon-name' }, g.name),
                h('p', { class: 'upgrade-effect' }, facts), action);
            // Once owned, the whole card equips it.
            card.addEventListener('click', (e) => {
                if ((e.target as Element).closest('button') || !owned || equipped) return;
                this.actions.pickHandGun(id);
            });
            return card;
        });
        this.pages.armory.replaceChildren(
            h('p', { class: 'garage-section-note' }, 'Buy a gun once and it\'s yours for good. Equip one: it\'s in your bag at the start of every run and match, with a box of its ammo, next to the M4 and the pistol you always have. One equipped gun at a time.'),
            h('div', { class: 'garage-cards hand-gun-cards' }, ...cards));
    }

    private previewBox(label: string, load: Promise<string | null>): HTMLElement {
        const img = h('img', { class: 'garage-preview-image', alt: `${label} model preview`, hidden: true });
        const box = h('div', { class: 'garage-preview loading' }, img, h('span', {}, 'Loading preview…'));
        void load.then((src) => {
            if (!src) {
                box.classList.remove('loading');
                box.classList.add('preview-failed');
                box.lastElementChild!.textContent = 'Preview unavailable';
                return;
            }
            img.src = src;
            img.hidden = false;
            box.classList.remove('loading');
            box.lastElementChild?.remove();
        });
        return box;
    }
}

function comingSoonCard(message: string): HTMLElement {
    return h('div', { class: 'upgrade-card coming-soon-card', 'aria-label': `Coming soon. ${message}` },
        h('span', { class: 'coming-soon-mark', 'aria-hidden': 'true' }, '✦'),
        h('div', { class: 'upgrade-name' }, 'Coming Soon'),
        h('p', { class: 'upgrade-blurb' }, message));
}

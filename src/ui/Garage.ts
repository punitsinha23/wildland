import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { Upgrades, type UpgradeId } from '@/config/UpgradeConfig';
import { ownsVehicle, nextCost, upgradeLevel, type Progress } from '@/gameplay/Progression';
import { Vehicles, type VehicleId } from '@/config/Vehicles';
import { formatDistance, formatTime } from '@/gameplay/RunStats';

export interface GarageActions {
    buyUpgrade: (id: UpgradeId) => void;
    buyVehicle: (id: VehicleId) => void;
    equipVehicle: (id: VehicleId) => void;
}

type Tab = 'vehicles' | 'upgrades';

const FOOTER = 'Coins from every run go to the bank. Vehicles and upgrades last for good.';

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
    private records = h('div', { class: 'garage-records' });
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
        this.pages.upgrades = h('div');
        for (const [t, label] of [['vehicles', 'Vehicles'], ['upgrades', 'Upgrades']] as [Tab, string][]) {
            this.tabs[t] = h('button', { class: 'tab', role: 'tab', onclick: () => this.select(t) }, label);
            this.tabBar.append(this.tabs[t]);
        }
        // Only the page scrolls: title, tabs and Back stay put (matters on short phone screens).
        const pageScroll = h('div', { class: 'panel-scroll' }, this.pages.vehicles, this.pages.upgrades,
            h('h3', { class: 'garage-sub' }, icon('trophy'), 'Personal bests'), this.records);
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
        this.renderUpgrades(p);
        const b = p.best;
        const rec = (value: string, label: string) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
        this.records.replaceChildren(
            rec(formatDistance(b.distance), 'Distance'),
            rec(formatTime(b.time), 'Survived'),
            rec(String(b.nights), 'Nights'),
            rec(String(b.kills), 'Zombies'),
            rec(String(b.coins), 'Most coins'),
            rec(String(p.runs), 'Runs'),
        );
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
        })));
    }

    private renderUpgrades(p: Progress): void {
        this.pages.upgrades.replaceChildren(h('div', { class: 'garage-cards' }, ...Upgrades.map((u) => {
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
        })));
    }
}

import { OnFootConfig, type OpticKind } from '@/config/OnFootConfig';
import { h } from '@/ui/dom';
import { fullscreenButton } from '@/ui/Screen';
import { icon, type IconName } from '@/ui/Icons';
import { formatDistance, formatTime } from '@/gameplay/run/RunStats';
import { Minimap, type MinimapView } from '@/ui/Minimap';
import { badgeImage } from '@/config/Badges';
import { gunArt, type GunArtId } from '@/ui/GunArt';
import { Ammo, ammoCss, type AmmoType } from '@/config/Ammo';
import { TESTING } from '@/config/Testing';

export interface HudState {
    speedKmh: number;
    /** "R", "N", "1"… */
    gear: string;
    /** 0..1 */
    boost: number;
    /** 0..1 */
    fuel: number;
    /** 0..1 */
    health: number;
    /** Player health remains visible while driving. */
    playerHealth: number;
    /** 0..1 on foot; null (hidden) at the wheel. `winded`: ran dry, can't run yet. */
    stamina: number | null;
    /** Breath left (0..1) in deep water, or null when there's nothing to say about it. */
    breath: number | null;
    winded: boolean;
    coins: number;
    /** XP earned in this run. */
    xp: number;
    kills: number;
    /** Metres driven, and nights survived. */
    distance: number;
    nights: number;
    /** The time of day, and the real seconds until night or day begins. */
    clock: { time: string; night: boolean; seconds: number };
    /** The objective card, or null. */
    goal: { title: string; text: string } | null;
    /** Carried items and the keys that use them. */
    fuelCans: number;
    repairKits: number;
    fuelKey: string;
    repairKey: string;
    /** Touch screens turn the carried-item badges and low-level prompts into buttons. */
    touch: boolean;
    /** Compass bearing of the view in degrees: 0 = north (−Z), 90 = east (+X). */
    bearing: number;
    /** Where the player is (WORLD) and what's around them, for the minimap. */
    map: Pick<MinimapView, 'x' | 'z' | 'renderX' | 'renderZ' | 'zombies' | 'buildings' | 'zone'>;
    /** Battle: the zone line ("Zone shrinks in 0:42"), red when you're outside it; null hides it. */
    zone?: { text: string; outside: boolean } | null;
    /** Rival survivors to show on the compass; `hostile` = after you right now. */
    rivals: { id: number; bearing: number; distance: number; hostile: boolean; friend?: string; /** Walking: a dot instead of a car. */ onFoot?: boolean }[];
    /** Something to steer towards (nearest fuel when low), shown on the compass; null hides it. */
    target: { bearing: number; distance: number; icon: IconName } | null;
    /** Anything to shoot with? null: no gun yet. (For the crosshair.) */
    ammo: number | null;
    /** The gun in use (null hides the panel). `reserve`: rounds besides the loaded ones; null: none to show, Infinity: endless. */
    gun: { art: GunArtId; name: string; loaded: number; reserve: number | null; /** The ammo it fires (null: none needed). */ ammo?: AmmoType | null; /** Melee: how much of it is left (1 new … 0 broken). */ condition?: number } | null;
    /** On foot with the guns put away. */
    holstered: boolean;
    holsterKey: string;
    /** The gun you can switch to. */
    otherGun: { name: string; rounds: number } | null;
    /** The melee weapon the melee key takes out (null: none, or it's in your hands). */
    melee?: { name: string; key: string } | null;
    switchKey: string;
    grenades: number;
    fireKey: string;
    grenadeKey: string;
    /** Bones to throw to the dogs (0 hides them). */
    bones: number;
    boneKey: string;
    /** Where the gun is aimed, in screen pixels (null hides the reticle); `manual` shows a centre crosshair. */
    reticle: { x: number; y: number } | null;
    manualAim: boolean;
    /** On foot: how far (px) the crosshair's lines stand from the centre, showing the guns' spread; null: a plain cross. */
    spread?: number | null;
    /** Urgent "do this now" lines (low fuel / health), shown until the problem is gone. `key` is drawn as a key cap. */
    prompts: HudPrompt[];
    /** Pouring a fuel can: progress 0..1, or null when not refuelling. */
    refuel: number | null;
}

/** `use`: tapping the prompt uses that item (touch screens, where there's no key to press). */
export interface HudPrompt { icon: IconName; before: string; key?: string; after?: string; use?: 'fuel' | 'repair' | 'swap' }

const PX_PER_DEG = 2.6;

/** How much of a melee weapon is left: green, then amber, red when it's about to break. */
export function wearBar(condition: number): HTMLElement {
    const left = Math.max(0, Math.min(1, condition));
    return h('div', { class: `wear${left <= OnFootConfig.wear.warn ? ' low' : left <= 0.6 ? ' mid' : ''}`, title: `Condition ${Math.round(left * 100)}%` }, h('i', { style: `width:${Math.round(left * 100)}%` }));
}

/** One bar of the vitals: its icon, "80 / 100" and the bar itself. */
class Meter {
    private fill = h('div', { class: 'fill' });
    private value = h('span', { class: 'value' });
    readonly el: HTMLDivElement;

    constructor(kind: string, symbol: IconName, title: string) {
        this.el = h('div', { class: `meter ${kind}`, title }, icon(symbol), this.value, h('div', { class: 'track' }, this.fill));
    }

    /** `percent` 0..100. */
    set(percent: number): void {
        this.fill.style.width = `${percent}%`;
        this.value.textContent = `${percent} / 100`;
    }
}

/**
 * Heads-up display. Text is only rewritten when a value changes, at most 10× a second;
 * the compass strip moves every frame (a cheap CSS transform).
 */
export class HUD {
    readonly el: HTMLDivElement;
    private speed = h('span', { class: 'speed' }, '0');
    private gear = h('div', { class: 'gear' }, 'N');
    private boostFill = h('div');
    private playerMeter = new Meter('player-health', 'plus', 'Your health');
    private staminaMeter = new Meter('stamina', 'stamina', 'Stamina');
    private breathMeter = new Meter('breath', 'breath', 'Breath');
    private fuelMeter = new Meter('fuel', 'fuel', 'Fuel');
    private healthMeter = new Meter('health', 'shield', 'Vehicle health');
    private coinCount = h('span', {}, '0');
    private killCount = h('span', {}, '0');
    private coins = h('div', { class: 'coins', title: 'Coins' }, icon('coin'), this.coinCount);
    private xpCount = h('span', {}, '0');
    private xp = h('div', { class: 'xp', title: 'XP earned in this run' }, h('b', {}, 'XP'), this.xpCount);
    private kills = h('div', { class: 'kills', title: 'Zombies killed' }, icon('skull'), this.killCount);
    private distanceCount = h('span', {}, '0 m');
    private nightCount = h('span', {}, '0');
    private distance = h('div', { class: 'distance', title: 'Distance driven' }, icon('road'), this.distanceCount);
    private nights = h('div', { class: 'nights', title: 'Nights survived' }, icon('moon'), this.nightCount);
    private clockIcon = h('span', { class: 'clock-icon' });
    private clockTime = h('b', {});
    private clockLeft = h('span', { class: 'clock-left' });
    private clock = h('div', { class: 'clock plate', title: 'Time of day, and how long until it changes' }, this.clockIcon, this.clockTime, this.clockLeft);
    private goal = h('div', { class: 'goal plate' });
    private zoneText = h('span', {});
    private zoneEl = h('div', { class: 'zone-line plate', title: 'Battle zone: stay inside the blue circle' }, icon('zone'), this.zoneText);
    /** Called when a prompt with `use` is tapped. */
    onUse?: (item: 'fuel' | 'repair' | 'swap') => void;
    /** Called when the on-screen pause button is clicked. */
    onPause?: () => void;
    private pauseBtn = h('button', {
        class: 'pause-btn', title: 'Pause (Esc)', tabindex: '-1', 'aria-label': 'Pause',
        // Blur at once so Space / Enter while driving can't "click" it again.
        onclick: (e: Event) => { (e.currentTarget as HTMLElement).blur(); this.onPause?.(); },
    }, icon('pause'));
    /** Testing mode only: called when the day / night button is clicked. */
    onDayNight?: () => void;
    private dayNightBtn = h('button', {
        class: 'pause-btn day-night-btn', title: 'Testing: switch day / night', tabindex: '-1', 'aria-label': 'Switch day or night',
        onclick: (e: Event) => { (e.currentTarget as HTMLElement).blur(); this.onDayNight?.(); },
    }, icon('moon'));
    /** Shows what the testing button switches to: the moon by day, the sun at night. */
    setDayNightButton(night: boolean): void {
        if (this.dayNightBtn.dataset.night === String(night)) return;
        this.dayNightBtn.dataset.night = String(night);
        this.dayNightBtn.replaceChildren(icon(night ? 'sun' : 'moon'));
        this.dayNightBtn.title = night ? 'Testing: make it day' : 'Testing: make it night';
    }
    /** The round map in the corner (N or a tap: bigger / smaller / off). */
    readonly minimap = new Minimap();
    private compass = h('div', { class: 'compass' });
    private strip = h('div', { class: 'strip' });
    private toastEl = h('div', { class: 'toast' });
    private bannerEl = h('div', { class: 'banner' });
    /** The boss's health, under the compass while one is near. */
    private bossFill = h('div', { class: 'boss-fill' });
    private bossEl = h('div', { class: 'boss-bar', hidden: '' }, h('div', { class: 'boss-name' }, tinted(icon('skull'), '#ff5a45'), 'The Brute'), h('div', { class: 'boss-track' }, this.bossFill));
    private bossShown = -1;
    private bannerTimer = 0;
    private help = h('div', { class: 'help' });
    private marker = h('div', { class: 'marker' });
    private rivalMarkers = new Map<number, { el: HTMLElement; label: HTMLElement }>();
    private markerLabel = h('div', { class: 'marker-label' });
    private hurt = h('div', { class: 'hurt' });
    /** The edges of the screen beating with your heart. */
    private pulse = h('div', { class: 'pulse' });
    private gun = h('div', { class: 'gun plate' });
    private medkitSlot = h('div', { class: 'slot plate medkit', title: 'First-aid kits' });
    private grenadeSlot = h('div', { class: 'slot plate grenade', title: 'Grenades' });
    private boneSlot = h('div', { class: 'slot plate bone', title: 'Bones: bait for dogs' });
    private canSlot = h('div', { class: 'slot plate can', title: 'Fuel cans' });
    private compassHalf = 160;
    /** What the survivor says. */
    private subtitle = h('div', { class: 'subtitle', role: 'status' });
    private subtitleTimer = 0;
    private wound = h('div', { class: 'wound' });
    private reticle = h('div', { class: 'reticle' });
    private crosshair = h('div', { class: 'crosshair' }, h('i'), h('i'), h('i'), h('i'));
    private crossGap = -1;
    /** Looking through the scope: the dark round its glass, and the cross hairs on it. */
    private scopeEl = h('div', { class: 'scope' }, h('div', { class: 'scope-glass' }));
    private scopeLevel = 0;
    private scopeKind: OpticKind = 'x2';
    /** The badge for two or three zombies with one shot. */
    private multiEl = h('img', { class: 'headshot multi', src: badgeImage('double-kill'), alt: '', draggable: 'false' }) as HTMLImageElement;
    /** The small badge for a headshot. */
    private headshotEl = h('img', { class: 'headshot', src: badgeImage('headshot'), alt: 'Headshot', draggable: 'false' }) as HTMLImageElement;
    private prompts = h('div', { class: 'prompts' });
    private hurtLevel = 0;
    /** The red edges while zombies are at you: how strong they should be (0…1), and are. */
    private mauled = 0;
    private mauledLevel = 0;
    private hitArrow = h('div', { class: 'hit-arrow' });
    private hitArrowLevel = 0;
    /** Multiplayer: who wrecked whom, newest at the bottom. */
    private feedEl = h('div', { class: 'kill-feed', role: 'log' });
    /** Out of a battle: whose car we're watching, with buttons to switch. */
    private spectateName = h('b', {});
    private spectateEl = h('div', { class: 'spectate', role: 'status' },
        h('button', { class: 'btn small', 'aria-label': 'Watch the previous player', onclick: () => this.onSpectate?.(-1) }, '◀'),
        h('span', {}, 'Watching ', this.spectateName),
        h('button', { class: 'btn small', 'aria-label': 'Watch the next player', onclick: () => this.onSpectate?.(1) }, '▶'));
    /** Spectator arrows pressed (−1 previous, +1 next). */
    onSpectate?: (step: 1 | -1) => void;
    private refuelFill = h('div', { class: 'fill' });
    private refuelBar = h('div', { class: 'refuel', role: 'status' },
        h('div', { class: 'refuel-label' }, icon('fuel'), 'Refuelling — the truck can\'t move'),
        h('div', { class: 'refuel-track' }, this.refuelFill));
    /** One-time tips for new players: one card at a time, queued. Tap / click to dismiss. */
    private tipEl = h('div', { class: 'tip plate', role: 'status' });
    private tipQueue: { title: string; text: string }[] = [];
    private tipTimer = 0;
    private last: Record<string, string | number> = {};
    private sinceText = 1;
    private toastTimer = 0;
    private helpTimer = 0;

    constructor() {
        this.staminaMeter.el.hidden = this.breathMeter.el.hidden = true;
        this.compass.append(this.strip);
        this.refuelBar.hidden = true;
        this.spectateEl.hidden = true;
        this.zoneEl.hidden = true;
        this.tipEl.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.tipTimer = Math.min(this.tipTimer, 0.01); });
        this.buildCompass();
        new ResizeObserver(() => { this.compassHalf = this.compass.clientWidth / 2; }).observe(this.compass); // narrower on phones

        this.el = h('div', { class: 'hud' },
            this.scopeEl,
            this.wound,
            this.pulse,
            this.hurt,
            this.hitArrow,
            this.compass,
            h('div', { class: 'compass-needle' }),
            this.marker,
            this.markerLabel,
            h('div', { class: 'tally' }, h('div', { class: 'counts plate' }, this.distance, this.nights, this.kills, this.coins, this.xp), fullscreenButton('pause-btn'), ...(TESTING ? [this.dayNightBtn] : []), this.pauseBtn),
            this.clock,
            this.zoneEl,
            h('div', { class: 'hud-left' },
                h('div', { class: 'vitals plate' }, this.playerMeter.el, this.breathMeter.el, this.staminaMeter.el, this.fuelMeter.el, this.healthMeter.el),
                this.goal,
                this.tipEl),
            this.feedEl,
            this.spectateEl,
            this.toastEl,
            this.bannerEl,
            this.bossEl,
            this.multiEl, this.headshotEl,
            // On touch screens these stack up between the thumbs; elsewhere each has its own place.
            h('div', { class: 'mid' }, this.prompts, this.refuelBar, this.subtitle),
            this.reticle,
            this.crosshair,
            h('div', { class: 'corner' },
                h('div', { class: 'slots' }, this.boneSlot, this.medkitSlot, this.grenadeSlot, this.canSlot),
                h('div', { class: 'corner-row' },
                    h('div', { class: 'speedo plate' },
                        h('div', {}, this.speed, h('span', { class: 'unit' }, 'km/h')),
                        h('div', { class: 'gear-row' }, this.gear, h('div', { class: 'boost', title: 'Boost' }, this.boostFill))),
                    this.gun)),
            this.help,
            this.minimap.el,
        );
        this.el.hidden = true;
        document.body.append(this.el);
    }

    setVisible(show: boolean): void { this.el.hidden = !show; }

    /** Per frame. */
    update(s: HudState, dt: number): void {
        this.minimap.update({ ...s.map, bearing: s.bearing, rivals: s.rivals, target: s.target });
        // Compass: centre the current bearing (the strip covers −180°…540°, so no wrap is visible).
        const b = ((s.bearing % 360) + 360) % 360;
        this.strip.style.transform = `translateX(${-(b + 180) * PX_PER_DEG}px)`;

        // Target marker: offset from the centre by the angle between view and target.
        if (s.target) {
            const off = ((s.target.bearing - b + 540) % 360) - 180; // −180..180
            const limit = this.compassHalf - 10, px = Math.max(-limit, Math.min(limit, off * PX_PER_DEG));
            this.marker.style.transform = `translateX(${px}px)`;
            this.marker.classList.toggle('edge', Math.abs(off * PX_PER_DEG) > limit);
            if (this.marker.dataset.icon !== s.target.icon) { this.marker.replaceChildren(icon(s.target.icon)); this.marker.dataset.icon = s.target.icon; }
        }
        this.marker.hidden = this.markerLabel.hidden = !s.target;
        this.updateRivalMarkers(s.rivals, b);

        if (this.hurtLevel > 0 || this.mauledLevel > 0 || this.mauled > 0) {
            this.hurtLevel = Math.max(0, this.hurtLevel - dt * 1.8);
            // In quickly, out slowly.
            this.mauledLevel = this.mauled > this.mauledLevel ? Math.min(this.mauled, this.mauledLevel + dt * 4) : Math.max(this.mauled, this.mauledLevel - dt * 1.2);
            this.hurt.style.opacity = String(Math.max(this.hurtLevel, this.mauledLevel));
        }

        if (this.hitArrowLevel > 0) {
            this.hitArrowLevel = Math.max(0, this.hitArrowLevel - dt);
            this.hitArrow.style.opacity = String(Math.min(1, this.hitArrowLevel));
        }

        if (this.bannerTimer > 0) {
            this.bannerTimer -= dt;
            if (this.bannerTimer <= 0) this.bannerEl.classList.remove('show');
        }
        // Tips: the next one comes up a moment after the last one goes (not over a big banner).
        this.tipTimer -= dt;
        if (this.tipTimer <= 0 && this.tipEl.classList.contains('show')) {
            this.tipEl.classList.remove('show');
            this.tipTimer = 0.8;
        } else if (this.tipTimer <= 0 && this.tipQueue.length && this.bannerTimer <= 0) {
            const t = this.tipQueue.shift()!;
            this.tipEl.replaceChildren(icon('bulb'), h('div', {}, h('b', {}, t.title), h('span', {}, t.text)),
                h('span', { class: 'tip-close', 'aria-label': 'Dismiss tip' }, '×'));
            this.tipEl.classList.add('show');
            this.tipTimer = 7 + t.text.length / 30; // long enough to read
        }
        if (this.toastTimer > 0) {
            this.toastTimer -= dt;
            if (this.toastTimer <= 0) this.toastEl.classList.remove('show');
        }
        if (this.subtitleTimer > 0) {
            this.subtitleTimer -= dt;
            if (this.subtitleTimer <= 0) this.subtitle.classList.remove('show');
        }
        if (this.helpTimer > 0) {
            this.helpTimer -= dt;
            if (this.helpTimer <= 0) this.help.style.opacity = '0';
        }

        // Reticle follows the target every frame (a transform, cheap).
        this.reticle.hidden = !s.reticle;
        if (s.reticle) this.reticle.style.transform = `translate(${s.reticle.x}px, ${s.reticle.y}px)`;
        this.crosshair.hidden = !(s.manualAim && s.ammo !== null && s.ammo > 0);
        const gap = s.spread == null ? 0 : Math.round(Math.min(60, 3 + s.spread));
        if (gap !== this.crossGap) { this.crossGap = gap; this.crosshair.style.setProperty('--gap', `${gap}px`); }

        this.sinceText += dt;
        if (this.sinceText < 0.1) return;
        this.sinceText = 0;
        this.set('speed', Math.round(s.speedKmh), (v) => { this.speed.textContent = String(v); });
        this.set('gear', s.gear, (v) => { this.gear.textContent = String(v); });
        this.set('boost', Math.round(s.boost * 50), (v) => { this.boostFill.style.width = `${(v as number) * 2}%`; });
        this.set('fuel', s.stamina === null ? Math.ceil(s.fuel * 100) : -1, (v) => {
            this.fuelMeter.el.hidden = v === -1; // on foot: only what's about you
            if (v !== -1) this.fuelMeter.set(v as number);
            this.fuelMeter.el.classList.toggle('low', s.fuel < 0.2);
        });
        this.set('health', s.stamina === null ? Math.ceil(s.health * 100) : -1, (v) => {
            this.healthMeter.el.hidden = v === -1;
            if (v !== -1) this.healthMeter.set(v as number);
            this.healthMeter.el.classList.toggle('low', s.health < 0.25);
        });
        this.set('playerHealth', Math.ceil(s.playerHealth * 100), (v) => {
            this.playerMeter.set(v as number);
            this.playerMeter.el.classList.toggle('low', s.playerHealth < 0.25);
            this.wound.style.opacity = String(Math.max(0, Math.min(1, (0.5 - s.playerHealth) * 2.2)));
        });
        this.set('stamina', s.stamina === null ? -1 : Math.round(s.stamina * 100), (v) => {
            this.staminaMeter.el.hidden = v === -1;
            if (v !== -1) this.staminaMeter.set(v as number);
        });
        this.set('breath', s.breath === null ? -1 : Math.round(s.breath * 100), (v) => {
            this.breathMeter.el.hidden = v === -1;
            if (v !== -1) this.breathMeter.set(v as number);
            this.breathMeter.el.classList.toggle('low', (v as number) < OnFootConfig.water.warn * 100);
        });
        this.set('winded', s.winded ? 1 : 0, (v) => { this.staminaMeter.el.classList.toggle('low', v === 1); });
        this.set('medkits', `${s.repairKits}|${s.repairKey}`, () => this.slot(this.medkitSlot, 'medkit', s.repairKits, s.repairKey));
        this.set('grenades', `${s.grenades}|${s.grenadeKey}`, () => this.slot(this.grenadeSlot, 'grenade', s.grenades, s.grenadeKey));
        this.set('bones', `${s.bones}|${s.boneKey}`, () => { this.boneSlot.hidden = s.bones <= 0; this.slot(this.boneSlot, 'bone', s.bones, s.boneKey); });
        this.set('cans', `${s.fuelCans}|${s.fuelKey}`, () => this.slot(this.canSlot, 'fuel', s.fuelCans, s.fuelKey));
        this.set('xp', s.xp, (v) => { this.xpCount.textContent = v.toLocaleString('en'); });
        this.set('coins', s.coins, (v) => { this.coinCount.textContent = String(v); });
        this.set('gun', s.gun ? `${s.gun.art}|${s.gun.ammo}|${s.gun.loaded}|${s.gun.reserve}|${Math.ceil((s.gun.condition ?? 1) * 50)}|${s.otherGun?.name}|${s.otherGun?.rounds}|${s.switchKey}|${s.melee?.name}|${s.melee?.key}` : s.holstered ? `away|${s.holsterKey}` : '', () => this.drawGun(s));
        this.set('kills', s.kills, (v) => { this.killCount.textContent = String(v); });
        this.set('distance', formatDistance(s.distance), (v) => { this.distanceCount.textContent = String(v); });
        this.set('nights', s.nights, (v) => { this.nightCount.textContent = String(v); });
        this.set('zone', s.zone ? `${s.zone.outside ? 1 : 0}|${s.zone.text}` : '', () => {
            this.zoneEl.hidden = !s.zone;
            this.el.classList.toggle('has-zone', !!s.zone);
            this.zoneEl.classList.toggle('outside', !!s.zone?.outside);
            this.zoneText.textContent = s.zone?.text ?? '';
        });
        const { night, seconds } = s.clock;
        this.set('clock', s.clock.time, (v) => { this.clockTime.textContent = String(v); });
        this.set('night', night ? 1 : 0, () => {
            this.clockIcon.replaceChildren(icon(night ? 'moon' : 'sun'));
            this.clock.classList.toggle('night', night);
        });
        // The last minute before dark stands out.
        this.set('darkSoon', !night && seconds <= 60 ? 1 : 0, (v) => { this.clock.classList.toggle('soon', v === 1); });
        this.set('clockLeft', Number.isFinite(seconds) ? `${night ? 'Dawn' : 'Night'} in |${formatTime(Math.ceil(seconds))}` : '', (v) => {
            const [label, left] = String(v).split('|');
            this.clockLeft.replaceChildren(h('i', {}, label), left ?? '');
        });
        this.set('goal', s.goal ? `${s.goal.title}|${s.goal.text}` : '', () => {
            this.goal.hidden = !s.goal;
            if (s.goal) this.goal.replaceChildren(icon('objective'), h('div', {}, h('b', {}, s.goal.title), h('span', { class: 'goal-text' }, s.goal.text)));
        });
        this.set('refuel', s.refuel === null ? -1 : Math.round(s.refuel * 50), (v) => {
            this.refuelBar.hidden = v === -1;
            this.refuelFill.style.width = `${Math.max(0, v as number) * 2}%`;
        });
        this.set('prompts', s.prompts.map((p) => `${p.icon}|${p.before}|${p.key}|${p.after}|${p.use}`).join('/'), () => {
            this.prompts.hidden = s.prompts.length === 0;
            this.prompts.replaceChildren(...s.prompts.map((p) => {
                const el = h('div', { class: `prompt ${p.icon}${p.use ? ' tappable' : ''}` },
                    icon(p.icon), p.before, ...(p.key ? [h('kbd', {}, p.key)] : []), p.after ?? '');
                const use = p.use;
                if (use) el.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.onUse?.(use); });
                return el;
            }));
        });
        const dist = s.target ? (s.target.distance >= 1000 ? (s.target.distance / 1000).toFixed(1) + ' km' : Math.round(s.target.distance / 10) * 10 + ' m') : '';
        this.set('target', s.target ? `${s.target.icon}|${dist}` : '', () => {
            this.markerLabel.replaceChildren(...(s.target ? [icon(s.target.icon), dist] : []));
        });
    }

    /** A car (or a dot, for someone on foot) on the compass for each rival, with its distance: red when it's after you. At the edge = behind or off to that side. */
    private updateRivalMarkers(rivals: HudState['rivals'], bearing: number): void {
        for (const [id, m] of this.rivalMarkers) {
            if (rivals.some((r) => r.id === id)) continue;
            m.el.remove();
            this.rivalMarkers.delete(id);
        }
        this.el.classList.toggle('has-rivals', rivals.length > 0);
        if (!rivals.length) return;
        const limit = this.compassHalf - 10;
        for (const r of rivals) {
            let m = this.rivalMarkers.get(r.id);
            if (!m) {
                const label = h('span', {});
                m = { el: h('div', { class: 'rival-marker' }, icon('car'), h('i', { class: 'foot-dot' }), label), label };
                this.compass.after(m.el);
                this.rivalMarkers.set(r.id, m);
            }
            const off = ((r.bearing - bearing + 540) % 360) - 180; // −180..180
            m.el.style.transform = `translateX(${Math.max(-limit, Math.min(limit, off * PX_PER_DEG))}px)`;
            m.el.classList.toggle('hostile', r.hostile);
            m.el.classList.toggle('on-foot', !!r.onFoot);
            // A friend in multiplayer: their colour.
            m.el.classList.toggle('friend', !!r.friend);
            if (r.friend) m.el.style.setProperty('--friend', r.friend);
            const text = `${Math.round(r.distance / 5) * 5} m`;
            if (m.label.textContent !== text) m.label.textContent = text;
        }
    }

    /** An item slot: picture, how many, and the key that uses one. Dimmed when there are none. */
    private slot(el: HTMLElement, symbol: IconName, count: number, key: string): void {
        el.classList.toggle('empty', count <= 0);
        el.replaceChildren(icon(symbol), h('kbd', {}, key), h('b', {}, String(count)));
    }

    /** The gun panel: silhouette, rounds loaded / in reserve, and the gun you can switch to. */
    private drawGun(s: HudState): void {
        this.gun.hidden = !s.gun && !s.holstered;
        this.gun.classList.toggle('empty', s.gun?.loaded === 0);
        if (s.gun) {
            const rounds = (n: number) => (n === Infinity ? '∞' : String(n));
            // The ammo's colour and name, the same as its pickup's glow and box.
            const kind = s.gun.ammo ?? null, colour = kind ? ammoCss(kind) : undefined;
            this.gun.replaceChildren(gunArt(s.gun.art),
                h('div', { class: 'gun-count' }, s.gun.loaded === Infinity && s.gun.reserve === null ? 'Melee' : tinted(icon('ammo'), colour),
                    kind ? h('span', { class: 'ammo-tag', style: `color:${colour};border-color:${colour}` }, Ammo[kind].tag) : '',
                    s.gun.loaded === Infinity && s.gun.reserve === null ? '' : h('b', {}, rounds(s.gun.loaded)), s.gun.reserve === null ? '' : `/ ${rounds(s.gun.reserve)}`),
                s.gun.condition === undefined ? '' : wearBar(s.gun.condition),
                h('div', { class: 'gun-foot' }, h('span', {}, s.gun.name),
                    s.otherGun && h('span', {}, h('kbd', {}, s.switchKey), `${s.otherGun.name} ${rounds(s.otherGun.rounds)}`)),
                ...(s.melee ? [h('div', { class: 'gun-foot' }, h('span', {}), h('span', {}, h('kbd', {}, s.melee.key), s.melee.name))] : []));
        } else if (s.holstered) {
            this.gun.replaceChildren(h('div', { class: 'gun-count' }, icon('hand'), 'Guns away'),
                h('div', { class: 'gun-foot' }, h('span', {}), h('span', {}, h('kbd', {}, s.holsterKey), 'Take out')));
        }
    }

    /** A line of speech along the bottom of the screen. */
    say(text: string, seconds = 4, who = 'Survivor'): void {
        this.subtitle.replaceChildren(h('b', {}, `${who}:`), text);
        this.subtitle.classList.add('show');
        this.subtitleTimer = seconds;
    }

    /** One heartbeat at the screen edges, `strength` 0…1. */
    beat(strength: number): void {
        this.pulse.animate([{ opacity: 0 }, { opacity: strength, offset: 0.18 }, { opacity: strength * 0.45, offset: 0.36 }, { opacity: strength * 0.75, offset: 0.48 }, { opacity: 0 }], { duration: 620, easing: 'ease-out' });
    }

    /** Zombies are clawing at you: red edges for as long as they do, `strength` 0…1 (0 = nobody). */
    setMauled(strength: number): void { this.mauled = strength; }

    /** Dark red flash at the screen edges; `amount` is the health lost (0..1). */
    flashDamage(amount: number): void {
        this.hurtLevel = Math.min(1, this.hurtLevel + 0.35 + amount * 2);
    }

    /** Red arc showing where a shot came from: `angle` in radians clockwise from straight ahead. */
    hitFrom(angle: number): void {
        this.hitArrowLevel = 1.4;
        this.hitArrow.style.transform = `rotate(${angle}rad)`;
    }

    /**
     * A line in the kill feed (multiplayer), e.g. [Ann] wrecked [Bob] · Rifle. Parts with a colour
     * are player names. Lines fade after a few seconds; only the last few are kept.
     */
    feed(parts: { text: string; color?: string }[], seconds = 6): void {
        const line = h('div', { class: 'feed-line' }, ...parts.map((p) => {
            if (!p.color) return p.text;
            const name = h('b', {}, p.text);
            name.style.color = p.color;
            return name;
        }));
        this.feedEl.append(line);
        while (this.feedEl.childElementCount > 4) this.feedEl.firstElementChild?.remove();
        setTimeout(() => line.classList.add('gone'), seconds * 1000);
        setTimeout(() => line.remove(), seconds * 1000 + 600);
    }

    /** Out of a battle: show who we're watching (null hides the bar). */
    setSpectating(who: { name: string; color: string } | null): void {
        this.spectateEl.hidden = !who;
        this.el.classList.toggle('is-spectating', !!who);
        if (!who) return;
        this.spectateName.textContent = who.name;
        this.spectateName.style.color = who.color;
    }

    /** Big message across the middle of the screen (start of a run, nightfall). */
    banner(title: string, subtitle: string, seconds = 5, symbol?: IconName, colour?: string): void {
        this.bannerEl.replaceChildren(
            h('div', { class: 'banner-title' }, ...(symbol ? [tinted(icon(symbol), colour)] : []), title),
            h('div', { class: 'banner-sub' }, subtitle));
        this.bannerEl.classList.add('show');
        this.bannerTimer = seconds;
    }

    /** The boss's health bar: `hp` 0..1 left, or null to hide it (none near). Red and pulsing once it's enraged. */
    bossBar(hp: number | null, angry = false): void {
        const shown = hp === null ? -1 : Math.round(hp * 200) / 200 + (angry ? 2 : 0);
        if (shown === this.bossShown) return;
        this.bossShown = shown;
        this.bossEl.hidden = hp === null;
        if (hp === null) return;
        this.bossFill.style.width = `${(hp * 100).toFixed(1)}%`;
        this.bossEl.classList.toggle('angry', angry);
    }

    /** A big message is on the screen (badges wait for it to go). */
    get announcing(): boolean { return this.bannerTimer > 0; }

    /** Two zombies, or three and more, with one shot: its badge pops up, every time. */
    multiKill(kills: number): void {
        this.multiEl.src = badgeImage(kills > 2 ? 'triple-kill' : 'double-kill');
        this.multiEl.alt = kills > 2 ? 'Triple kill' : 'Double kill';
        this.pop(this.multiEl, 1700);
    }

    /** The headshot badge: pops up for a moment (again for every one). */
    headshot(): void { this.pop(this.headshotEl, 1150); }

    private pop(el: HTMLElement, duration: number): void {
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.getAnimations().forEach((a) => a.cancel());
        el.animate([
            { opacity: 0, transform: `scale(${still ? 1 : 1.9})` },
            { opacity: 1, transform: 'scale(0.94)', offset: 0.11, easing: 'ease-out' },
            { opacity: 1, transform: 'scale(1)', offset: 0.17 },
            { opacity: 1, transform: 'scale(1)', offset: 0.75 },
            { opacity: 0, transform: `scale(${still ? 1 : 0.92}) translateY(${still ? 0 : -8}px)` },
        ], { duration });
    }

    /** How far the scope is up to the eye, 0 … 1. */
    setScope(level: number, kind: OpticKind = 'x2'): void {
        const v = kind === 'iron' ? 0 : Math.round(Math.max(0, level - 0.55) / 0.45 * 50) / 50;
        if (this.scopeKind !== kind) { this.scopeEl.className = `scope optic-${kind}`; this.scopeKind = kind; }
        if (v === this.scopeLevel) return;
        this.scopeLevel = v;
        this.scopeEl.style.opacity = String(v);
        this.scopeEl.style.visibility = v > 0 ? 'visible' : 'hidden';
    }

    /** Queue a one-time tip (see config/Tips.ts). */
    tip(title: string, text: string): void {
        this.tipQueue.push({ title, text });
    }

    /** New run: drop any tips still waiting. */
    clearTips(): void {
        for (const el of [this.headshotEl, this.multiEl]) el.getAnimations().forEach((a) => a.cancel());
        this.tipQueue = [];
        this.tipTimer = 0;
        this.tipEl.classList.remove('show');
    }

    /** Short message at the top of the screen. */
    /** `colour`: an ammo kind's colour (see Ammo), for the icon and the edge. */
    toast(text: string, seconds = 1.6, symbol?: IconName, colour?: string): void {
        this.toastEl.replaceChildren(...(symbol ? [tinted(icon(symbol), colour)] : []), text);
        this.toastEl.style.borderLeft = colour ? `4px solid ${colour}` : '';
        this.toastEl.classList.add('show');
        this.toastTimer = seconds;
    }

    /** Control hints along the bottom for the first seconds of a run. */
    showHelp(text: string, seconds = 18): void {
        this.help.textContent = text;
        this.help.style.opacity = '1';
        this.helpTimer = seconds;
    }

    private set(key: string, value: string | number, apply: (v: string | number) => void): void {
        if (this.last[key] === value) return;
        this.last[key] = value;
        apply(value);
    }

    private buildCompass(): void {
        const names: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
        for (let d = -180; d <= 540; d += 15) {
            const deg = ((d % 360) + 360) % 360;
            const name = names[deg];
            const label = h('span', { class: name ? (name.length === 1 ? 'cardinal' : '') + (deg === 0 ? ' north' : '') : '' },
                name ?? '');
            label.style.left = `${(d + 180) * PX_PER_DEG}px`;
            this.strip.append(label);
        }
    }
}

/** An icon in a colour of its own (an ammo kind's), or as it is. */
function tinted<T extends Element>(el: T, colour?: string): T {
    if (colour) (el as unknown as HTMLElement).style.color = colour;
    return el;
}

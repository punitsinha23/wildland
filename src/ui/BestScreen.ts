import { Badges, BADGE_GROUPS, badgeHint, type Badge, type BadgeFacts } from '@/config/Badges';
import { levelOf, rankOf, XpConfig, xpForLevel } from '@/config/RankConfig';
import { isTouchDevice } from '@/input/InputManager';
import { badgeArt } from '@/ui/BadgeArt';
import { h, Layer } from '@/ui/dom';
import { icon } from '@/ui/Icons';
import { formatDistance, formatTime, newRunStats } from '@/gameplay/run/RunStats';
import type { Progress } from '@/gameplay/career/Progression';

const num = (n: number) => n.toLocaleString('en');

/** Your rank, personal records and all the badges, on one screen. */
export class BestScreen extends Layer {
    private onClose: () => void = () => {};
    private rank = h('div', { class: 'best-rank' });
    private stats = h('div', { class: 'stats best-stats' });
    private badges = h('div', { class: 'best-badges' });
    private info = h('div', { class: 'best-info', role: 'status' });
    private back = h('button', { class: 'btn', onclick: () => this.close() }, 'Back');

    constructor() {
        super('best-screen dim');
        this.el.append(h('div', { class: 'panel best-panel' },
            h('div', { class: 'best-head' }, h('h2', {}, icon('trophy'), 'Your Best'), this.rank),
            this.stats,
            this.badges,
            h('div', { class: 'settings-footer' }, this.info, this.back),
        ));
    }

    open(progress: Progress, onClose: () => void): void {
        this.onClose = onClose;
        const b = progress.best;
        this.drawRank(progress.xp);
        const stat = (value: string, label: string) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, label));
        this.stats.replaceChildren(
            stat(formatDistance(b.distance), 'Distance'),
            stat(formatTime(b.time), 'Survived'),
            stat(num(b.nights), b.nights === 1 ? 'Night' : 'Nights'),
            stat(num(b.kills), 'Zombies'),
            stat(num(b.coins), 'Coins'),
            stat(num(progress.runs), progress.runs === 1 ? 'Run' : 'Runs'),
        );
        // How far along you are: your best run for the "one run" badges, everything you've done for the others.
        const facts: BadgeFacts = {
            run: { ...newRunStats(), kills: b.kills, nights: b.nights, distance: b.distance },
            difficulty: 'medium', career: progress.career, vehicles: progress.owned.length, weapons: progress.ownedHandGuns.length,
        };
        this.badges.replaceChildren(...BADGE_GROUPS.map((group) => {
            const list = Badges.filter((a) => a.group === group), won = list.filter((a) => progress.badges.includes(a.id)).length;
            const el = h('section', { class: `best-group${won === list.length ? ' complete' : ''}` },
                h('h3', {}, group, h('span', {}, `${won}/${list.length}`)),
                ...list.map((a) => this.tile(a, progress.badges.includes(a.id), facts)));
            el.style.setProperty('--n', String(list.length));
            return el;
        }), h('div', { class: 'best-total' }, h('b', {}, `${progress.badges.length}/${Badges.length}`), h('span', {}, 'Badges earned')));
        this.info.textContent = `${isTouchDevice() ? 'Tap' : 'Point at'} a badge to see how to earn it.`;
        this.show();
        this.badges.scrollTop = 0;
        this.back.focus({ preventScroll: true });
    }

    private drawRank(xp: number): void {
        const level = levelOf(xp), from = xpForLevel(level), to = xpForLevel(level + 1), top = level >= XpConfig.maxLevel;
        const fill = h('i');
        fill.style.width = `${top ? 100 : (xp - from) / (to - from) * 100}%`;
        this.rank.replaceChildren(
            h('b', {}, rankOf(xp).name),
            h('span', {}, top ? `Level ${level} · ${num(xp)} XP` : `Level ${level} · ${num(xp)} / ${num(to)} XP`),
            h('div', { class: 'best-bar' }, fill));
    }

    private tile(b: Badge, earned: boolean, facts: BadgeFacts): HTMLElement {
        const km = b.group === 'Explorer' || b.group === 'Road', at = Math.min(b.goal, b.value(facts));
        const far = km ? `${+(Math.floor(at / 100) / 10).toFixed(1)}/${b.goal / 1000} km` : `${num(at)}/${num(b.goal)}`;
        const tile = h('button', { class: `best-badge ${earned ? 'earned' : 'locked'}`, 'aria-label': `${b.name}, ${earned ? 'earned' : far}` },
            badgeArt(b), h('span', {}, earned ? 'Earned' : far));
        tile.querySelector('[title]')?.removeAttribute('title'); // the line at the bottom says it
        const pick = () => {
            this.badges.querySelector('.picked')?.classList.remove('picked');
            tile.classList.add('picked');
            this.info.replaceChildren(h('b', {}, b.name), ` · ${badgeHint(b)} · +${num(b.xp)} XP · ${earned ? 'Earned' : far}`);
        };
        for (const e of ['pointerenter', 'focus', 'click']) tile.addEventListener(e, pick);
        return tile;
    }

    close(): void {
        this.hide();
        this.onClose();
    }
}

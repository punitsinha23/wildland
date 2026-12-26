import { h } from '@/ui/dom';
import { isTouchDevice } from '@/input/InputManager';
import type { Obstacle } from '@/world/Houses';
import { newTerrainSample, type TerrainGenerator } from '@/world/TerrainGenerator';

/** World metres per map tile, and per tile pixel. */
const TILE = 256;
const RES = 4;
const N = TILE / RES;
/** Time (ms) a frame may spend painting tiles; the nearest are painted first. */
const BUDGET_MS = 2.5;
/** Painted tiles kept (least recently drawn dropped first). */
const MAX_TILES = 96;

export type MinimapSize = 'small' | 'large' | 'off';
/** On-screen diameter (CSS px) and the ground radius (m) it shows, per size. */
const SIZES: Record<Exclude<MinimapSize, 'off'>, { px: number; radius: number }> = {
    small: { px: 186, radius: 150 },
    large: { px: 320, radius: 480 },
};

export interface MinimapView {
    /** The player (WORLD). */
    x: number;
    z: number;
    /** Compass bearing of the view (deg, 0 = north / −Z, 90 = east / +X): the map turns so this is up. */
    bearing: number;
    /** Rivals and the steer-to target, relative to the player (bearing deg, distance m). */
    rivals: { bearing: number; distance: number; hostile: boolean; friend?: string }[];
    target: { bearing: number; distance: number } | null;
    /** Living zombies near you: metres east, metres south, 1 if it's after you, 2 for the boss (flat triples). */
    zombies: readonly number[];
    /** Building footprints (RENDER space), and where the player is in that space. */
    buildings: readonly (readonly Obstacle[])[];
    renderX: number;
    renderZ: number;
    /** Battle: the zone now and the circle it's closing to (WORLD). */
    zone?: { now: { x: number; z: number; r: number }; next: { x: number; z: number; r: number } } | null;
}

interface Tile { canvas: HTMLCanvasElement; used: number }
interface Job { key: string; tx: number; tz: number; img: ImageData; heights: Float32Array; row: number }

/**
 * A square, heading-up map of the ground around the player, muted like an old aerial photo: land shaded by its slopes, lakes,
 * dirt trails, roads and the town pad, painted from the terrain generator itself in world-aligned
 * tiles (a few rows a frame, so it never stalls a frame), with the buildings, zombies, rivals and the current target.
 */
export class Minimap {
    readonly el: HTMLDivElement;
    private canvas = h('canvas', { class: 'minimap-canvas' }) as HTMLCanvasElement;
    private ctx = this.canvas.getContext('2d')!;
    private gen: TerrainGenerator | null = null;
    private tiles = new Map<string, Tile>();
    private job: Job | null = null;
    private sample = newTerrainSample();
    private frame = 0;
    private _size: MinimapSize = 'small';
    private dpr = 1;

    constructor() {
        this.el = h('div', { class: 'minimap', title: 'Map (N: bigger / smaller / off)' }, this.canvas) as HTMLDivElement;
        this.el.addEventListener('pointerdown', (e) => { e.stopPropagation(); this.cycle(); });
        this.applySize();
    }

    get size(): MinimapSize { return this._size; }

    /** small → large → off → small. A touch screen has no key to bring it back, so there it only goes near ↔ far. */
    cycle(): MinimapSize {
        this._size = this._size === 'small' ? 'large' : this._size === 'large' && !isTouchDevice() ? 'off' : 'small';
        this.applySize();
        return this._size;
    }

    /** The world to draw (a new world drops the old one's tiles). */
    setTerrain(gen: TerrainGenerator): void {
        if (gen === this.gen) return;
        this.gen = gen; this.tiles.clear(); this.job = null;
    }

    private applySize(): void {
        this.el.hidden = this._size === 'off';
        if (this._size === 'off') return;
        const { px } = SIZES[this._size];
        this.dpr = Math.min(2, window.devicePixelRatio || 1);
        this.el.style.setProperty('--map-size', `${px}px`);
        this.canvas.width = this.canvas.height = Math.round(px * this.dpr);
    }

    /** Per frame, while the HUD shows. */
    update(view: MinimapView): void {
        if (this._size === 'off' || !this.gen) return;
        this.frame++;
        const { radius } = SIZES[this._size];
        this.paintTiles(view.x, view.z, radius);
        this.draw(view, radius);
    }

    // --- tiles -----------------------------------------------------------------

    /** Paint the nearest missing tile(s) in view, a few rows at a time, within the frame budget. */
    private paintTiles(x: number, z: number, radius: number): void {
        const t0 = performance.now();
        while (performance.now() - t0 < BUDGET_MS) {
            if (!this.job) {
                const next = this.nearestMissing(x, z, radius * 1.42);
                if (!next) return;
                this.job = { key: `${next.tx},${next.tz}`, tx: next.tx, tz: next.tz, img: new ImageData(N, N), heights: new Float32Array((N + 1) * (N + 1)), row: -1 };
            }
            const job = this.job;
            this.paintRow(job);
            if (++job.row >= N) this.finish(job);
        }
    }

    private nearestMissing(x: number, z: number, reach: number): { tx: number; tz: number } | null {
        const r = Math.ceil(reach / TILE), cx = Math.floor(x / TILE), cz = Math.floor(z / TILE);
        let best: { tx: number; tz: number } | null = null, bestD = Infinity;
        for (let tx = cx - r; tx <= cx + r; tx++) for (let tz = cz - r; tz <= cz + r; tz++) {
            if (this.tiles.has(`${tx},${tz}`)) continue;
            const d = Math.hypot((tx + 0.5) * TILE - x, (tz + 0.5) * TILE - z);
            if (d < reach + TILE * 0.71 && d < bestD) { bestD = d; best = { tx, tz }; }
        }
        return best;
    }

    /**
     * One row of the job's tile (row −1 only gathers the heights above row 0, for the shading).
     * `heights` holds rows −1..N−1 and columns −1..N−1 of the tile, so every pixel can compare
     * itself with the one above and the one to its left.
     */
    private paintRow(job: Job): void {
        const gen = this.gen!, s = this.sample, W = N + 1, row = job.row, data = job.img.data;
        const wz = job.tz * TILE + (row + 0.5) * RES, x0 = job.tx * TILE;
        const hRow = (row + 1) * W;
        job.heights[hRow] = gen.height(x0 - RES / 2, wz);
        if (row < 0) {
            for (let c = 0; c < N; c++) job.heights[c + 1] = gen.height(x0 + (c + 0.5) * RES, wz);
            return;
        }
        for (let c = 0; c < N; c++) {
            const wx = x0 + (c + 0.5) * RES;
            gen.sample(wx, wz, s);
            const hgt = s.height;
            job.heights[hRow + c + 1] = hgt;
            // Light from the north-west: slopes facing it are brighter.
            const slope = (hgt - job.heights[hRow + c]) + (hgt - job.heights[hRow - W + c + 1]);
            const shade = Math.max(0.55, Math.min(1.35, 1 + slope * 0.09));
            // Land: dark and nearly grey, so roads, buildings and dots stand out.
            let r = 50 + 10 * s.plains, g = 52 + 7 * s.plains, b = 45 + 4 * s.plains;
            r += (76 - r) * s.mountain; g += (74 - g) * s.mountain; b += (70 - b) * s.mountain;
            r *= shade; g *= shade; b *= shade;
            if (s.town > 0.5) { r += (72 - r) * 0.5; g += (70 - g) * 0.5; b += (65 - b) * 0.5; }
            const water = gen.waterLevel(wx, wz) > hgt;
            if (water) { r = 30; g = 46; b = 58; } else {
                const trail = Math.max(0, Math.min(1, (s.trail - s.road - 0.35) * 2));
                if (trail > 0) { r += (98 - r) * trail; g += (89 - g) * trail; b += (74 - b) * trail; }
                const road = Math.max(0, Math.min(1, (s.road - 0.25) * 2));
                if (road > 0) { r += (134 - r) * road; g += (131 - g) * road; b += (124 - b) * road; }
            }
            const i = (row * N + c) * 4;
            data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255;
        }
    }

    private finish(job: Job): void {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = N;
        canvas.getContext('2d')!.putImageData(job.img, 0, 0);
        this.tiles.set(job.key, { canvas, used: this.frame });
        this.job = null;
        if (this.tiles.size > MAX_TILES) {
            let oldest = '', when = Infinity;
            for (const [k, t] of this.tiles) if (t.used < when) { when = t.used; oldest = k; }
            this.tiles.delete(oldest);
        }
    }

    // --- drawing ---------------------------------------------------------------

    private draw(view: MinimapView, radius: number): void {
        const ctx = this.ctx, size = this.canvas.width, half = size / 2, scale = size / (2 * radius);
        const turn = (view.bearing * Math.PI) / 180;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, size, size);
        ctx.save();
        ctx.fillStyle = '#1b1b18'; ctx.fillRect(0, 0, size, size); // unpainted ground
        // World → map: the player at the centre, north (−Z) up, then turned so the view faces up.
        ctx.translate(half, half); ctx.rotate(-turn); ctx.scale(scale, scale);
        ctx.imageSmoothingEnabled = true;
        const reach = radius * 1.42, x0 = Math.floor((view.x - reach) / TILE), x1 = Math.floor((view.x + reach) / TILE);
        const z0 = Math.floor((view.z - reach) / TILE), z1 = Math.floor((view.z + reach) / TILE);
        for (let tx = x0; tx <= x1; tx++) for (let tz = z0; tz <= z1; tz++) {
            const tile = this.tiles.get(`${tx},${tz}`); if (!tile) continue;
            tile.used = this.frame;
            // A hair of overlap hides the seams between tiles.
            ctx.drawImage(tile.canvas, tx * TILE - view.x - 0.6, tz * TILE - view.z - 0.6, TILE + 1.2, TILE + 1.2);
        }
        ctx.fillStyle = 'rgba(158,154,145,0.8)';
        for (const list of view.buildings) for (const o of list) {
            const dx = o.x - view.renderX, dz = o.z - view.renderZ;
            if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
            ctx.save();
            ctx.transform(o.cos, -o.sin, o.sin, o.cos, dx, dz); // a turn about +Y, seen from above
            ctx.fillRect(-o.hx, -o.hz, o.hx * 2, o.hz * 2);
            ctx.restore();
        }
        // Zombies: red, brighter and bigger once they're after you.
        for (const hunting of [0, 1]) {
            const r = ((hunting ? 3.2 : 2.3) * this.dpr) / scale;
            ctx.fillStyle = hunting ? '#ff2a1f' : 'rgba(196,48,40,0.75)';
            ctx.beginPath();
            for (let i = 0; i < view.zombies.length; i += 3) {
                if (view.zombies[i + 2] !== hunting) continue;
                ctx.moveTo(view.zombies[i] + r, view.zombies[i + 1]);
                ctx.arc(view.zombies[i], view.zombies[i + 1], r, 0, Math.PI * 2);
            }
            ctx.fill();
        }
        // The boss: a big ringed dot, on top of the rest.
        for (let i = 0; i < view.zombies.length; i += 3) {
            if (view.zombies[i + 2] !== 2) continue;
            const r = (5.5 * this.dpr) / scale;
            ctx.beginPath();
            ctx.arc(view.zombies[i], view.zombies[i + 1], r, 0, Math.PI * 2);
            ctx.fillStyle = '#ff2a1f';
            ctx.fill();
            ctx.lineWidth = (2 * this.dpr) / scale;
            ctx.strokeStyle = '#ffe2a0';
            ctx.stroke();
        }
        // Battle zone: blue haze outside it, its edge, and the next circle in white.
        if (view.zone) {
            const { now, next } = view.zone, line = (1.6 * this.dpr) / scale;
            ctx.beginPath();
            ctx.rect(-reach, -reach, reach * 2, reach * 2);
            ctx.moveTo(now.x - view.x + Math.max(0, now.r), now.z - view.z);
            ctx.arc(now.x - view.x, now.z - view.z, Math.max(0, now.r), 0, Math.PI * 2, true);
            ctx.fillStyle = 'rgba(40,120,255,0.22)'; ctx.fill('evenodd');
            ctx.lineWidth = line * 1.4; ctx.strokeStyle = '#5ab4ff';
            ctx.beginPath(); ctx.arc(now.x - view.x, now.z - view.z, Math.max(0, now.r), 0, Math.PI * 2); ctx.stroke();
            if (next.r < now.r - 0.5) {
                ctx.setLineDash([line * 4, line * 3]); ctx.lineWidth = line; ctx.strokeStyle = 'rgba(255,255,255,0.9)';
                ctx.beginPath(); ctx.arc(next.x - view.x, next.z - view.z, Math.max(0, next.r), 0, Math.PI * 2); ctx.stroke();
                ctx.setLineDash([]);
            }
        }
        ctx.restore();

        const u = this.dpr;
        const at = (bearing: number, distance: number, clampTo: number) => {
            // Out of range: held on the square's edge, in its direction.
            const a = ((bearing - view.bearing) * Math.PI) / 180, sin = Math.sin(a), cos = Math.cos(a);
            const rim = clampTo / Math.max(Math.abs(sin), Math.abs(cos)), d = Math.min(distance * scale, rim);
            return { x: half + sin * d, y: half - cos * d, edge: distance * scale >= rim };
        };
        // Rivals: red when after you, a friend's colour, else white.
        for (const r of view.rivals) {
            const p = at(r.bearing, r.distance, half - 6 * u);
            ctx.beginPath(); ctx.arc(p.x, p.y, (p.edge ? 3 : 4) * u, 0, Math.PI * 2);
            ctx.fillStyle = r.friend ?? (r.hostile ? '#ff5a45' : '#f2efe6'); ctx.fill();
            ctx.lineWidth = 1.2 * u; ctx.strokeStyle = 'rgba(0,0,0,0.7)'; ctx.stroke();
        }
        // The target (fuel, a beam, a threat): a diamond, held on the rim when it's out of range.
        if (view.target) {
            const p = at(view.target.bearing, view.target.distance, half - 7 * u), k = 5 * u;
            ctx.beginPath(); ctx.moveTo(p.x, p.y - k); ctx.lineTo(p.x + k, p.y); ctx.lineTo(p.x, p.y + k); ctx.lineTo(p.x - k, p.y); ctx.closePath();
            ctx.fillStyle = '#ffb050'; ctx.fill(); ctx.lineWidth = 1.2 * u; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.stroke();
        }
        // You: an arrow at the centre, always pointing up (the way you look).
        const k = 7 * u;
        ctx.beginPath(); ctx.moveTo(half, half - k); ctx.lineTo(half + k * 0.7, half + k * 0.75); ctx.lineTo(half, half + k * 0.35); ctx.lineTo(half - k * 0.7, half + k * 0.75); ctx.closePath();
        ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.lineWidth = 1.5 * u; ctx.strokeStyle = '#1a1a1a'; ctx.stroke();
        // North on the rim.
        const n = at(0, Infinity, half - 9 * u);
        ctx.fillStyle = 'rgba(9,8,7,0.85)'; ctx.fillRect(n.x - 8 * u, n.y - 8 * u, 16 * u, 16 * u);
        ctx.fillStyle = '#f4eddd'; ctx.font = `500 ${12 * u}px 'Wild Head', sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('N', n.x, n.y + 0.5 * u);
    }
}

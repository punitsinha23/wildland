import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { FloatingOrigin } from '@/core/FloatingOrigin';
import { newTerrainSample, type TerrainGenerator, type TerrainSample } from '@/world/TerrainGenerator';

const CELL = 256;
const SEARCH_STEP = 8;
const MODEL_SCALE = 0.008;
const _sample: TerrainSample = newTerrainSample();

interface Entry { wx: number; wz: number; mesh: THREE.Group }

/** Places the supplied portal model where paved roads enter mountain cuts. */
export class TunnelEntrances {
    private entries = new Map<string, Entry[]>();
    private model?: THREE.Group;
    private scene: THREE.Scene;
    private terrain: TerrainGenerator;
    private origin: FloatingOrigin;

    constructor(scene: THREE.Scene, terrain: TerrainGenerator, origin: FloatingOrigin) {
        this.scene = scene;
        this.terrain = terrain;
        this.origin = origin;
        const url = `${import.meta.env.BASE_URL}models/tunnel.glb`;
        void new GLTFLoader().loadAsync(url).then(({ scene: model }) => {
            model.updateMatrixWorld(true);
            const bounds = new THREE.Box3().setFromObject(model);
            model.userData.roadFloorOffset = -bounds.min.y * MODEL_SCALE;
            model.scale.setScalar(MODEL_SCALE);
            this.model = model;
        }).catch((error) => console.warn('Tunnel entrance model could not be loaded:', error));
    }

    /** Scan only nearby world cells, once, as terrain streams in around the player: one a frame (each takes a few ms). */
    update(wx: number, wz: number): void {
        const cx = Math.floor(wx / CELL), cz = Math.floor(wz / CELL);
        let scanned = false;
        for (let z = cz - 1; z <= cz + 1; z++) {
            for (let x = cx - 1; x <= cx + 1; x++) {
                const key = `${x},${z}`;
                if (scanned || this.entries.has(key)) continue;
                this.entries.set(key, this.scanCell(x, z));
                scanned = true;
            }
        }
        for (const [key, list] of this.entries) {
            const [x, z] = key.split(',').map(Number);
            if (Math.abs(x - cx) <= 2 && Math.abs(z - cz) <= 2) continue;
            for (const entry of list) this.scene.remove(entry.mesh);
            this.entries.delete(key);
        }
        if (this.model) this.showNearby(cx, cz);
    }

    /** Keep world-space portal positions aligned across floating-origin shifts. */
    shift(dx: number, dz: number): void {
        for (const list of this.entries.values()) for (const entry of list) {
            entry.mesh.position.x -= dx;
            entry.mesh.position.z -= dz;
        }
    }

    private scanCell(cx: number, cz: number): Entry[] {
        const found: Entry[] = [];
        let fallback: { wx: number; wz: number } | null = null;
        const x0 = cx * CELL, z0 = cz * CELL;
        for (let z = z0; z < z0 + CELL; z += SEARCH_STEP) {
            for (let x = x0; x < x0 + CELL; x += SEARCH_STEP) {
                const s = this.terrain.baseSample(x, z, _sample);
                // Match the rendered carriageway instead of guessing its location from
                // a second distance threshold; the old threshold missed some roads.
                if (s.road < 0.5 || s.mountain < 0.08) continue;
                if (!fallback) fallback = { wx: x, wz: z };
                const tx = s.roadTangentX, tz = s.roadTangentZ;
                const before = this.terrain.baseSample(x - tx * 96, z - tz * 96, _sample).mountain;
                const after = this.terrain.baseSample(x + tx * 96, z + tz * 96, _sample).mountain;
                const edge = Math.min(before, after) < 0.1 || Math.abs(before - after) > 0.12;
                if (!edge || found.some((entry) => Math.hypot(entry.wx - x, entry.wz - z) < 140)) continue;
                // Place the entrance on the low side of the mountain transition.
                const direction = before < after ? -1 : 1;
                found.push({ wx: x + tx * direction * 8, wz: z + tz * direction * 8, mesh: new THREE.Group() });
            }
        }
        // Broad, flat-topped ridges can have no detectable edge inside one scan cell.
        // Still give every paved mountain-cut cell a portal rather than leaving a bare cut.
        if (found.length === 0 && fallback) found.push({ ...fallback, mesh: new THREE.Group() });
        return found;
    }

    private showNearby(cx: number, cz: number): void {
        if (!this.model) return;
        for (const [key, list] of this.entries) {
            const [x, z] = key.split(',').map(Number);
            if (Math.abs(x - cx) > 1 || Math.abs(z - cz) > 1) continue;
            for (const entry of list) {
                if (entry.mesh.children.length) continue;
                const portal = this.model.clone(true);
                const groundY = this.terrain.height(entry.wx, entry.wz);
                portal.position.set(this.origin.toRenderX(entry.wx), groundY + this.model.userData.roadFloorOffset, this.origin.toRenderZ(entry.wz));
                const s = this.terrain.baseSample(entry.wx, entry.wz, _sample);
                portal.rotation.y = Math.atan2(s.roadTangentX, s.roadTangentZ);
                entry.mesh.add(portal);
                this.scene.add(entry.mesh);
            }
        }
    }
}

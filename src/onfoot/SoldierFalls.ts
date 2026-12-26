import * as THREE from 'three';
import { SoldierConfig as C } from '@/config/SoldierConfig';

export type FallName = 'back' | 'forward' | 'crumple';

/** As scripts/build-soldier-moves.mjs writes it. */
export interface FallsFile {
    fps: number;
    bones: string[];
    falls: Record<FallName, { frames: number; hips: number[]; turns: string }>;
}

/** The soldier somewhere in a fall, in his own space (feet where they were, facing +Z). */
export interface FallPose {
    /** How far each joint is turned from the T-pose. */
    turns: Map<string, THREE.Quaternion>;
    hips: THREE.Vector3;
    /** 0 … 1: on the ground and still. */
    done: number;
}

/** The recorded ways of going down. Everybody shares one download; a pose is only good until the next is asked for. */
export class SoldierFalls {
    private static file: Promise<FallsFile> | null = null;
    private turns: Record<FallName, Int16Array>;
    private out: FallPose = { turns: new Map(), hips: new THREE.Vector3(), done: 0 };

    private file: FallsFile;

    constructor(file: FallsFile) {
        this.file = file;
        const unpack = (s: string) => new Int16Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer);
        this.turns = { back: unpack(file.falls.back.turns), forward: unpack(file.falls.forward.turns), crumple: unpack(file.falls.crumple.turns) };
        for (const b of file.bones) this.out.turns.set(b, new THREE.Quaternion());
    }

    static async load(): Promise<SoldierFalls> {
        SoldierFalls.file ??= fetch(import.meta.env.BASE_URL + C.moves).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.json() as Promise<FallsFile>; });
        SoldierFalls.file.catch(() => { SoldierFalls.file = null; }); // try again next time
        return new SoldierFalls(await SoldierFalls.file);
    }

    seconds(fall: FallName): number { return (this.file.falls[fall].frames - 1) / this.file.fps; }

    /** When in this fall the hips first come down to `height` (m); at most a quarter of the way through. */
    reaches(fall: FallName, height: number): number {
        const { hips, frames } = this.file.falls[fall], last = Math.floor(frames / 4);
        for (let f = 0; f < last; f++) if (hips[f * 3 + 1] <= height + 0.05) return f / this.file.fps;
        return last / this.file.fps;
    }

    /** The pose `t` seconds in; `mirrored`: left and right swapped. */
    pose(fall: FallName, t: number, mirrored = false): FallPose {
        const { bones, fps, falls } = this.file, { frames, hips } = falls[fall], data = this.turns[fall], out = this.out;
        const x = THREE.MathUtils.clamp(t * fps, 0, frames - 1), i = Math.min(frames - 2, Math.floor(x)), k = x - i;
        bones.forEach((b, n) => {
            const side = b.slice(-1), name = mirrored && (side === 'L' || side === 'R') ? b.slice(0, -1) + (side === 'L' ? 'R' : 'L') : b;
            const at = (i * bones.length + n) * 4, q = out.turns.get(name)!.fromArray(data, at).normalize();
            q.slerp(_q.fromArray(data, at + bones.length * 4).normalize(), k);
            if (mirrored) q.set(q.x, -q.y, -q.z, q.w); // reflected in x
        });
        out.hips.fromArray(hips, i * 3).lerp(_v.fromArray(hips, (i + 1) * 3), k);
        if (mirrored) out.hips.x *= -1;
        out.done = x / (frames - 1);
        return out;
    }
}

const _q = new THREE.Quaternion();
const _v = new THREE.Vector3();

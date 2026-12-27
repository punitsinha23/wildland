import { OnFootConfig } from '@/config/OnFootConfig';

const C = OnFootConfig.water;

/**
 * How long you last in deep water. It runs down while you swim (or sit in a car that's gone under),
 * comes back quickly once you can stand, and when it's gone you start to drown.
 */
export class Breath {
    /** 1 (rested) … 0 (drowning). */
    level = 1;

    reset(): void { this.level = 1; }

    /** Nothing left: losing health. */
    get drowning(): boolean { return this.level <= 0; }

    /** Share of your health (0..1) the water takes in this time. */
    update(dt: number, deep: boolean, hard = false): number {
        if (!deep) { this.level = Math.min(1, this.level + dt / C.restSeconds); return 0; }
        this.level = Math.max(0, this.level - dt / C.breathSeconds * (hard ? C.hardCost : 1));
        return this.level > 0 ? 0 : dt / C.drownSeconds;
    }
}

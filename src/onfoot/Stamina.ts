import { OnFootConfig } from '@/config/OnFootConfig';

const C = OnFootConfig.stamina;

/**
 * Running wind: goes down while running (faster in a full sprint), comes back when you stop or walk.
 * Run it dry and you can only walk until some of it is back. Also says how hard you're breathing.
 */
export class Stamina {
    /** 0 (spent) … 1 (fresh). */
    level = 1;
    /** Ran dry: no running until `recoverTo` is back. */
    winded = false;
    private sinceRun = Infinity;

    get canRun(): boolean { return !this.winded; }

    /** 0 … 1: nothing at first, louder the longer you run; stopping after a good run leaves you panting too. */
    get breathing(): number {
        const from = this.sinceRun === 0 ? C.breathRunning : C.breathResting;
        return Math.min(1, Math.max(0, (from - this.level) / C.breathRange));
    }

    reset(): void {
        this.level = 1;
        this.winded = false;
        this.sinceRun = Infinity;
    }

    /** One quick effort (a slide). */
    spend(share: number): void {
        this.level = Math.max(0, this.level - share);
        this.sinceRun = 0;
        if (this.level <= 0) this.winded = true;
    }

    /** Close to death: up to at least `level` again, whatever was left. */
    secondWind(level: number): void {
        this.level = Math.max(this.level, level);
        this.winded = false;
    }

    /** `running`: really moving at a run; `sprint`: how far the sprint has built up (0…1); `still`: standing, or sat in a car. */
    update(dt: number, running: boolean, sprint: number, still: boolean): void {
        if (running) {
            this.sinceRun = 0;
            this.level = Math.max(0, this.level - dt / C.runSeconds * (1 + (C.sprintCost - 1) * sprint));
            if (this.level <= 0) this.winded = true;
            return;
        }
        this.sinceRun += dt;
        if (this.sinceRun > C.restDelay) this.level = Math.min(1, this.level + dt / (still ? C.restSeconds : C.walkRestSeconds));
        if (this.level >= C.recoverTo) this.winded = false;
    }
}

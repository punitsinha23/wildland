export class Time { 
    readonly fixedDt = 1/60;
    readonly maxSubsteps = 5;
    private accumulator = 0;
    private last = performance.now() / 1000;
    alpha = 0
    /** How fast game time runs (1 = normal): slow motion. */
    scale = 1;
    /** Game seconds since the previous frame (real ones × `scale`, clamped). */
    frameDt = 0;
    /** Real seconds since the previous frame (clamped). */
    realDt = 0;
    /** Real seconds since start (clamped per frame). */
    elapsedReal = 0;

    tick(): number {
        const now = performance.now() / 1000;
        let frame = now - this.last;
        this.last = now;
        frame = Math.min(frame, 0.25);
        this.realDt = frame;
        this.elapsedReal += frame;
        frame *= this.scale;
        this.frameDt = frame;

        this.accumulator += frame;
        let step = 0;

        while(this.accumulator >= this.fixedDt && step < this.maxSubsteps){
            this.accumulator -= this.fixedDt;
            step++;
        }
        if( step === this.maxSubsteps) this.accumulator = 0;
        this.alpha = this.accumulator / this.fixedDt;
        return step
    }

    /** Throw away time that built up while paused, so resuming doesn't fast-forward physics. */
    discard(): void {
        this.accumulator = 0;
        this.alpha = 0;
    }
}
export class Time { 
    readonly fixedDt = 1/60;
    readonly maxSubsteps = 5;
    private accumulator = 0;
    private last = performance.now() / 1000;
    alpha = 0

    tick(): number {
        const now = performance.now() / 1000;
        let frame = now - this.last;
        this.last = now;
        frame = Math.min(frame, 0.25);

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
}
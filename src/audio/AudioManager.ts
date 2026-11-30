/**
 * Engine + road sound with the Web Audio API.
 *
 * engine.mp3: 0–2.2 s is a starter crank (played once), 2.5–10 s is a steady engine note
 * that we loop and pitch-shift with RPM. road.mp3 is a cabin rumble that fades in with speed.
 *
 * Browsers only allow audio after a user gesture, so everything starts on the first key/click.
 */

export interface AudioState {
    rpm: number;
    idleRpm: number;
    redlineRpm: number;
    throttle: number;     // 0..1 pedal in the current direction
    speed: number;        // m/s, absolute
    grounded: boolean;
}

const ENGINE_URL = 'audio/engine.mp3';
const ROAD_URL = 'audio/road.mp3';
const STARTER = { start: 0, end: 2.4 };     // seconds in engine.mp3
const ENGINE_LOOP = { start: 3.0, end: 9.8 };
const CROSSFADE = 0.3;                      // seconds blended at the loop seam

export class AudioManager {
    private ctx: AudioContext;
    private master: GainNode;
    private engineGain: GainNode;
    private engineFilter: BiquadFilterNode;
    private roadGain: GainNode;
    private engineSource?: AudioBufferSourceNode;
    private roadSource?: AudioBufferSourceNode;
    private starter?: AudioBuffer;
    private engineLoop?: AudioBuffer;
    private roadLoop?: AudioBuffer;
    private started = false;
    private muted = false;
    private volume = 0.8;

    constructor() {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);

        // Engine: source → low-pass (opens with throttle) → gain → master.
        this.engineFilter = this.ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = 1200;
        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineFilter.connect(this.engineGain).connect(this.master);

        this.roadGain = this.ctx.createGain();
        this.roadGain.gain.value = 0;
        this.roadGain.connect(this.master);

        const unlock = () => {
            this.start();
            removeEventListener('keydown', unlock);
            removeEventListener('pointerdown', unlock);
        };
        addEventListener('keydown', unlock);
        addEventListener('pointerdown', unlock);
    }

    /** Fetch and decode the sounds. Safe to call before the user has interacted. */
    async load(): Promise<void> {
        const base = import.meta.env.BASE_URL;
        const [engine, road] = await Promise.all([
            this.decode(base + ENGINE_URL),
            this.decode(base + ROAD_URL),
        ]);
        this.starter = this.slice(engine, STARTER.start, STARTER.end);
        this.engineLoop = this.makeLoop(engine, ENGINE_LOOP.start, ENGINE_LOOP.end);
        this.roadLoop = this.makeLoop(road, 1, road.duration - 1);
        if (this.ctx.state === 'running') this.start();
    }

    /** Per frame: map vehicle state to pitch, volume and tone. */
    update(s: AudioState): void {
        if (!this.engineSource) return;
        const t = this.ctx.currentTime;
        const rev = Math.min(1, Math.max(0, (s.rpm - s.idleRpm) / (s.redlineRpm - s.idleRpm)));

        // Pitch: 0.8× at idle up to ~2.3× at redline (the loop was recorded near idle).
        this.engineSource.playbackRate.setTargetAtTime(0.8 + rev * 1.5, t, 0.04);
        // Louder and brighter under load.
        this.engineGain.gain.setTargetAtTime(0.35 + 0.25 * rev + 0.3 * s.throttle, t, 0.06);
        this.engineFilter.frequency.setTargetAtTime(900 + 2500 * s.throttle + 2500 * rev, t, 0.08);

        // Road rumble grows with speed; mostly gone when airborne.
        const speedFactor = Math.min(1, s.speed / 30);
        this.roadGain.gain.setTargetAtTime(speedFactor * 0.7 * (s.grounded ? 1 : 0.15), t, 0.15);
        this.roadSource?.playbackRate.setTargetAtTime(0.85 + speedFactor * 0.35, t, 0.2);
    }

    toggleMute(): boolean {
        this.muted = !this.muted;
        this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
        return this.muted;
    }

    get isMuted(): boolean { return this.muted; }

    /** Resume the context, crank the starter, then bring in the engine and road loops. */
    private start(): void {
        void this.ctx.resume();
        if (this.started || !this.engineLoop || !this.roadLoop || !this.starter) return;
        this.started = true;
        const t = this.ctx.currentTime + 0.05;

        const crank = this.ctx.createBufferSource();
        crank.buffer = this.starter;
        const crankGain = this.ctx.createGain();
        crankGain.gain.value = 0.9;
        crank.connect(crankGain).connect(this.master);
        crank.start(t);

        const engineAt = t + this.starter.duration - 0.25;
        this.engineSource = this.ctx.createBufferSource();
        this.engineSource.buffer = this.engineLoop;
        this.engineSource.loop = true;
        this.engineSource.connect(this.engineFilter);
        this.engineSource.start(engineAt);
        this.engineGain.gain.setValueAtTime(0, engineAt);
        this.engineGain.gain.linearRampToValueAtTime(0.4, engineAt + 0.3);

        this.roadSource = this.ctx.createBufferSource();
        this.roadSource.buffer = this.roadLoop;
        this.roadSource.loop = true;
        this.roadSource.connect(this.roadGain);
        this.roadSource.start(t);
    }

    private async decode(url: string): Promise<AudioBuffer> {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
        return this.ctx.decodeAudioData(await res.arrayBuffer());
    }

    private slice(src: AudioBuffer, start: number, end: number): AudioBuffer {
        const sr = src.sampleRate;
        const from = Math.floor(start * sr);
        const len = Math.floor((end - start) * sr);
        const out = this.ctx.createBuffer(src.numberOfChannels, len, sr);
        for (let ch = 0; ch < src.numberOfChannels; ch++) {
            out.getChannelData(ch).set(src.getChannelData(ch).subarray(from, from + len));
        }
        return out;
    }

    /**
     * Cut [start, end] and blend its tail into its head with an equal-power crossfade,
     * so it loops with no click or gap.
     */
    private makeLoop(src: AudioBuffer, start: number, end: number): AudioBuffer {
        const sr = src.sampleRate;
        const fade = Math.floor(CROSSFADE * sr);
        const from = Math.floor(start * sr);
        const len = Math.floor((end - start) * sr) - fade;
        const out = this.ctx.createBuffer(src.numberOfChannels, len, sr);
        for (let ch = 0; ch < src.numberOfChannels; ch++) {
            const s = src.getChannelData(ch);
            const d = out.getChannelData(ch);
            d.set(s.subarray(from, from + len));
            for (let i = 0; i < fade; i++) {
                const x = i / fade;
                d[i] = s[from + i] * Math.sin(x * Math.PI / 2) + s[from + len + i] * Math.cos(x * Math.PI / 2);
            }
        }
        return out;
    }
}

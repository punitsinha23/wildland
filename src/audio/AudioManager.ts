/**
 * Engine + road sound with the Web Audio API.
 *
 * engine.mp3: 0–2.2 s is a starter crank (played once), 2.5–10 s is a steady engine note
 * that we loop and pitch-shift with RPM. road.mp3 is a cabin rumble that fades in with speed.
 *
 * Skids, wind and landing thuds are made from filtered noise, so they need no extra files.
 *
 * Mixing: engine + road → engineBus, skid + wind + thuds → fxBus, both → gameGate → master;
 * music → musicGain → master. Pausing closes the gate (engine and effects go quiet) but the
 * music keeps playing, so menus aren't silent.
 * Browsers only allow audio after a user gesture; the menu's Play click unlocks it,
 * then `begin()` cranks the engine.
 */

export interface AudioState {
    rpm: number;
    idleRpm: number;
    redlineRpm: number;
    throttle: number;     // 0..1 pedal in the current direction
    speed: number;        // m/s, absolute
    grounded: boolean;
    /** 0..1 how hard the tires are sliding. */
    skid: number;
    /** False when out of fuel: the engine note winds down to silence. */
    engineOn: boolean;
}

const ENGINE_URL = 'audio/engine.mp3';
const MUSIC_URL = 'audio/music-day.mp3';
const ROAD_URL = 'audio/road.mp3';
const STARTER = { start: 0, end: 2.4 };     // seconds in engine.mp3
const ENGINE_LOOP = { start: 3.0, end: 9.8 };
const CROSSFADE = 0.3;                      // seconds blended at the loop seam

export class AudioManager {
    private ctx: AudioContext;
    private master: GainNode;
    private engineBus: GainNode;
    private fxBus: GainNode;
    private gameGate: GainNode;
    private musicGain: GainNode;
    private music: HTMLAudioElement;
    private musicVolume = 0.5;
    /** 0..1 set by the game (fades with daylight). */
    private musicLevel = 1;
    private skidGain: GainNode;
    private skidFilter: BiquadFilterNode;
    private windGain: GainNode;
    private windFilter: BiquadFilterNode;
    private noise: AudioBuffer;
    private engineGain: GainNode;
    private engineFilter: BiquadFilterNode;
    private roadGain: GainNode;
    private engineSource?: AudioBufferSourceNode;
    private roadSource?: AudioBufferSourceNode;
    private starter?: AudioBuffer;
    private engineLoop?: AudioBuffer;
    private roadLoop?: AudioBuffer;
    private started = false;
    private wantStart = false;
    private noiseStarted = false;
    private muted = false;
    private volume = 0.8;

    constructor() {
        this.ctx = new AudioContext();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        this.master.connect(this.ctx.destination);
        this.gameGate = this.ctx.createGain();
        this.gameGate.gain.value = 0; // opened by setGameSounds(true) when driving starts
        this.gameGate.connect(this.master);
        this.engineBus = this.ctx.createGain();
        this.engineBus.connect(this.gameGate);
        this.fxBus = this.ctx.createGain();
        this.fxBus.connect(this.gameGate);

        // Music streams from an <audio> element (a 4 MB track decoded up front would cost
        // ~100 MB of RAM and a long wait), routed through Web Audio for volume and fades.
        this.music = new Audio(import.meta.env.BASE_URL + MUSIC_URL);
        this.music.loop = true;
        this.music.preload = 'auto';
        this.music.crossOrigin = 'anonymous';
        this.musicGain = this.ctx.createGain();
        this.musicGain.gain.value = 0;
        this.ctx.createMediaElementSource(this.music).connect(this.musicGain).connect(this.master);

        // Engine: source → low-pass (opens with throttle) → gain → master.
        this.engineFilter = this.ctx.createBiquadFilter();
        this.engineFilter.type = 'lowpass';
        this.engineFilter.frequency.value = 1200;
        this.engineGain = this.ctx.createGain();
        this.engineGain.gain.value = 0;
        this.engineFilter.connect(this.engineGain).connect(this.engineBus);

        this.roadGain = this.ctx.createGain();
        this.roadGain.gain.value = 0;
        this.roadGain.connect(this.engineBus);

        // Two seconds of white noise, looped, feeds the skid and wind sounds (and thuds).
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

        // Tire skid: noise through a narrow band-pass (a hiss with a bit of squeal).
        this.skidFilter = this.ctx.createBiquadFilter();
        this.skidFilter.type = 'bandpass';
        this.skidFilter.frequency.value = 1400;
        this.skidFilter.Q.value = 2.5;
        this.skidGain = this.ctx.createGain();
        this.skidGain.gain.value = 0;
        this.skidFilter.connect(this.skidGain).connect(this.fxBus);

        // Wind: low-passed noise that gets louder and brighter with speed.
        this.windFilter = this.ctx.createBiquadFilter();
        this.windFilter.type = 'lowpass';
        this.windFilter.frequency.value = 300;
        this.windGain = this.ctx.createGain();
        this.windGain.gain.value = 0;
        this.windFilter.connect(this.windGain).connect(this.fxBus);

        // Only resume the context (and the music) here; the engine starts when the game calls begin().
        const unlock = () => {
            void this.ctx.resume();
            this.startMusic();
            // Keep listening until both the context and the music are really running.
            if (this.ctx.state === 'running' && !this.music.paused) {
                removeEventListener('keydown', unlock, true);
                removeEventListener('pointerdown', unlock, true);
            }
        };
        // Capture phase: menus stop pointerdown from bubbling (so clicks don't drag the camera),
        // but a click on a menu button is exactly the gesture that may start sound.
        addEventListener('keydown', unlock, true);
        addEventListener('pointerdown', unlock, true);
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
        if (this.wantStart) this.start();
    }

    /** Start the engine (crank + loops). Call from a user gesture or after one has happened. */
    begin(): void {
        this.wantStart = true;
        this.start();
    }

    /** Per frame: map vehicle state to pitch, volume and tone. */
    update(s: AudioState): void {
        const t = this.ctx.currentTime;
        // Effects don't need the engine samples.
        const skid = s.grounded ? Math.min(1, s.skid) : 0;
        this.skidGain.gain.setTargetAtTime(0.5 * skid * skid, t, 0.05);
        this.skidFilter.frequency.setTargetAtTime(1100 + 700 * skid, t, 0.1);
        const wind = Math.min(1, s.speed / 45);
        this.windGain.gain.setTargetAtTime(0.03 + 0.4 * wind * wind, t, 0.3);
        this.windFilter.frequency.setTargetAtTime(250 + 1400 * wind, t, 0.3);

        if (!this.engineSource) return;
        if (!s.engineOn) {
            // Out of fuel: the note sags and fades over about a second.
            this.engineSource.playbackRate.setTargetAtTime(0.5, t, 0.5);
            this.engineGain.gain.setTargetAtTime(0, t, 0.35);
            this.roadGain.gain.setTargetAtTime(Math.min(1, s.speed / 30) * 0.7 * (s.grounded ? 1 : 0.15), t, 0.15);
            return;
        }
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

    /** A landing or crash: 0..1 strength. A low thump plus a short burst of filtered noise. */
    impact(strength: number): void {
        if (this.ctx.state !== 'running' || strength <= 0.02) return;
        const t = this.ctx.currentTime;
        const k = Math.min(1, strength);

        const thump = this.ctx.createOscillator();
        thump.type = 'sine';
        thump.frequency.setValueAtTime(110, t);
        thump.frequency.exponentialRampToValueAtTime(38, t + 0.25);
        const tg = this.ctx.createGain();
        tg.gain.setValueAtTime(0.0001, t);
        tg.gain.exponentialRampToValueAtTime(0.9 * k, t + 0.01);
        tg.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        thump.connect(tg).connect(this.fxBus);
        thump.start(t);
        thump.stop(t + 0.4);

        const crunch = this.ctx.createBufferSource();
        crunch.buffer = this.noise;
        const f = this.ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 400 + 900 * k;
        const ng = this.ctx.createGain();
        ng.gain.setValueAtTime(0.5 * k, t);
        ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.18 + 0.12 * k);
        crunch.connect(f).connect(ng).connect(this.fxBus);
        crunch.start(t, Math.random());
        crunch.stop(t + 0.35);
    }

    /** Pickup jingle: a quick rising pair of notes (fuel) or a softer triad (repair). */
    pickup(kind: 'fuel' | 'repair'): void {
        if (this.ctx.state !== 'running') return;
        const notes = kind === 'fuel' ? [660, 990] : [523, 659, 784];
        notes.forEach((f, i) => this.blip(f, this.ctx.currentTime + i * 0.08, 0.18, 0.22, 'triangle'));
    }

    /** Low-fuel warning: two short low beeps. */
    warning(): void {
        if (this.ctx.state !== 'running') return;
        const t = this.ctx.currentTime;
        this.blip(440, t, 0.12, 0.16, 'square');
        this.blip(440, t + 0.2, 0.12, 0.16, 'square');
    }

    private blip(freq: number, at: number, length: number, volume: number, type: OscillatorType): void {
        const o = this.ctx.createOscillator();
        o.type = type;
        o.frequency.value = freq;
        const g = this.ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(volume, at + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, at + length);
        o.connect(g).connect(this.fxBus);
        o.start(at);
        o.stop(at + length + 0.05);
    }

    /** Volumes 0..1. */
    setVolumes(master: number, engine: number, effects: number, music: number): void {
        const t = this.ctx.currentTime;
        this.musicVolume = music;
        this.musicGain.gain.setTargetAtTime(music * this.musicLevel, t, 0.1);
        this.volume = master;
        this.master.gain.setTargetAtTime(this.muted ? 0 : master, t, 0.05);
        this.engineBus.gain.setTargetAtTime(engine, t, 0.05);
        this.fxBus.gain.setTargetAtTime(effects, t, 0.05);
    }

    setMuted(muted: boolean): void {
        this.muted = muted;
        this.master.gain.setTargetAtTime(muted ? 0 : this.volume, this.ctx.currentTime, 0.05);
    }

    toggleMute(): boolean {
        this.setMuted(!this.muted);
        return this.muted;
    }

    get isMuted(): boolean { return this.muted; }

    /** Engine, road and effects on (driving) or off (menus, pause). Music is not affected. */
    setGameSounds(on: boolean): void {
        this.gameGate.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.08);
    }

    /** Music loudness 0..1 on top of the music volume setting, e.g. fading out as night falls. */
    setMusicLevel(level: number): void {
        if (Math.abs(level - this.musicLevel) < 0.01) return;
        this.musicLevel = level;
        // Slow time constant: a gentle fade even if the level jumps.
        this.musicGain.gain.setTargetAtTime(this.musicVolume * level, this.ctx.currentTime, 1.5);
        if (level > 0.01) this.startMusic();
    }

    private startMusic(): void {
        if (!this.music.paused || this.musicLevel <= 0.01) return;
        this.music.play().catch(() => { /* no user gesture yet: the unlock listener retries */ });
    }

    /** Resume the context, start the noise loops, crank the starter, then bring in the engine and road loops. */
    private start(): void {
        void this.ctx.resume();
        if (!this.noiseStarted) {
            this.noiseStarted = true;
            // Noise loops for skid and wind (silent until update() raises their gain).
            for (const filter of [this.skidFilter, this.windFilter]) {
                const n = this.ctx.createBufferSource();
                n.buffer = this.noise;
                n.loop = true;
                n.connect(filter);
                n.start(this.ctx.currentTime, Math.random() * 2);
            }
        }
        // The engine samples may still be decoding; load() calls start() again when they're in.
        if (this.started || !this.engineLoop || !this.roadLoop || !this.starter) return;
        this.started = true;
        const t = this.ctx.currentTime + 0.05;

        const crank = this.ctx.createBufferSource();
        crank.buffer = this.starter;
        const crankGain = this.ctx.createGain();
        crankGain.gain.value = 0.9;
        crank.connect(crankGain).connect(this.engineBus);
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

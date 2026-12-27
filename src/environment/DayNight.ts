import * as THREE from 'three';

const smooth = THREE.MathUtils.smoothstep;

/** Hours at which the game calls it night, and day again (daylight falls below 0.45 / rises above 0.55, see Game). */
export const NIGHTFALL = 17.93, DAWN = 6.14;

/** Real seconds from dawn to nightfall, and from nightfall to dawn (at `timeScale` 1). */
export const DAY_SECONDS = 4 * 60, NIGHT_SECONDS = 8 * 60;
const DAY_HOURS = NIGHTFALL - DAWN, NIGHT_HOURS = 24 - DAY_HOURS;

/**
 * Time of day → sun direction and a "lighting state" (colours and strengths) that the
 * sky, lights, fog and headlights all follow. Pure maths, no scene objects.
 */
export class DayNight {
    /** Hours, 0–24. */
    time: number;
    /** How fast the clock runs: 1 = a day of DAY_SECONDS and a night of NIGHT_SECONDS; 0 = stopped. */
    timeScale: number;

    readonly sunDirection = new THREE.Vector3();
    readonly state = {
        /** −1..1: sine of the sun's elevation. */
        sunHeight: 0,
        /** 0 = night, 1 = full day. */
        daylight: 1,
        /** 0..1 — sunrise/sunset glow. */
        golden: 0,
        sunColor: new THREE.Color(),
        sunIntensity: 3,
        moonIntensity: 0,
        hemiSky: new THREE.Color(),
        hemiGround: new THREE.Color(),
        hemiIntensity: 0.8,
        fogColor: new THREE.Color(),
        /** 0..1 — how much the headlights should be on. */
        headlights: 0,
        rayleigh: 2,
        turbidity: 8,
        exposure: 1,
    };

    constructor(time = 15, timeScale = 1) {
        this.time = time;
        this.timeScale = timeScale;
        this.compute();
    }

    update(dt: number): void {
        this.time = (this.time + this.hoursPerSecond * dt + 24) % 24;
        this.compute();
    }

    /** Game hours that pass per real second now: the day and the night each take their own time. */
    get hoursPerSecond(): number {
        const night = this.time >= NIGHTFALL || this.time < DAWN;
        return this.timeScale * (night ? NIGHT_HOURS / NIGHT_SECONDS : DAY_HOURS / DAY_SECONDS);
    }

    private compute(): void {
        // Sun rises at 6:00 in the east (+x), peaks at noon (~65° up, towards the south −z), sets at 18:00.
        const dayAngle = ((this.time - 6) / 12) * Math.PI;         // 0 at sunrise, π at sunset
        const elevation = Math.sin(dayAngle) * THREE.MathUtils.degToRad(65);
        const azimuth = dayAngle;                                    // sweeps east → south → west
        this.sunDirection.set(Math.cos(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.sin(azimuth) * Math.cos(elevation) * 0.6).normalize();

        const s = this.state;
        const h = this.sunDirection.y;
        s.sunHeight = h;
        s.daylight = smooth(h, -0.12, 0.18);
        const golden = smooth(h, -0.05, 0.05) * (1 - smooth(h, 0.08, 0.35)); // sunrise / sunset glow
        s.golden = golden;

        // Clear days: warm sunshine against blue sky light, and blue-grey air in the distance.
        // The dread is for the night (and for storms, see Weather.tint).
        // Sun light: warm white by day, deep orange low down, gone at night.
        s.sunColor.setRGB(1, 0.94, 0.84, SRGB).lerp(_tmp.setRGB(1, 0.5, 0.24, SRGB), golden);
        // Crisp: the sky light (SkyProbe) keeps the shady side readable, so the sun can be strong.
        s.sunIntensity = 3.1 * smooth(h, -0.02, 0.2);
        // Moon: cold light from the opposite side: shapes and the road at a distance. Night is still
        // for the headlights and the torch; past their reach is where things come from.
        // It only comes up once the sun is gone, so the shadows don't jump as one takes over from the other.
        s.moonIntensity = 1.1 * (1 - smooth(h, -0.1, 0));

        s.hemiSky.setRGB(0.58, 0.68, 0.82, SRGB).lerp(_tmp.setRGB(0.9, 0.62, 0.48, SRGB), golden * 0.6).lerp(_tmp.setRGB(0.25, 0.33, 0.5, SRGB), 1 - s.daylight);
        s.hemiGround.setRGB(0.3, 0.26, 0.2, SRGB).lerp(_tmp.setRGB(0.07, 0.07, 0.09, SRGB), 1 - s.daylight);
        s.hemiIntensity = 0.6 + 0.15 * s.daylight;

        // Fog ≈ horizon colour: pale blue-grey by day, rust at sunset, deep blue at night (a little
        // under the night sky's own horizon, see Sky: far things melt into haze, not into black).
        s.fogColor.setRGB(0.66, 0.73, 0.8, SRGB).lerp(_tmp.setRGB(0.72, 0.46, 0.32, SRGB), golden).lerp(_tmp.setRGB(0.1, 0.135, 0.2, SRGB), 1 - s.daylight);

        s.headlights = 1 - smooth(h, -0.02, 0.12);
        // A clean blue; little haze: with the sun low, thick haze turns half the screen into glare.
        s.rayleigh = 1.5 + 1.3 * golden;
        s.turbidity = 2.5 + 3 * golden;
        s.exposure = 1 + 0.15 * (1 - s.daylight); // the eye adapts a little at night, not enough to see by
    }

    /** Inside a tunnel (0..1): no sun or sky light but the glow of old lamps, dusty air, headlights on. After `update`, which resets it. */
    darken(gloom: number): void {
        if (gloom <= 0) return;
        const s = this.state;
        // Sun and moon alike, so the sky doesn't mistake day for night.
        s.sunIntensity *= 1 - 0.97 * gloom;
        s.moonIntensity *= 1 - 0.97 * gloom;
        // The same by day and by night: what lights things here (people, cars) is the lamps overhead.
        s.hemiIntensity += (1.35 - s.hemiIntensity) * gloom;
        s.hemiSky.lerp(_tmp.setRGB(0.82, 0.62, 0.42), gloom);
        s.hemiGround.lerp(_tmp.setRGB(0.3, 0.22, 0.15), gloom);
        s.fogColor.lerp(_tmp.setRGB(0.06, 0.045, 0.03), gloom);
        s.headlights = Math.max(s.headlights, Math.min(1, gloom * 2));
    }

    /** Is it night, and how many real seconds until that changes (Infinity when the clock stands still)? */
    get turn(): { night: boolean; seconds: number } {
        const night = this.time >= NIGHTFALL || this.time < DAWN;
        const hours = ((night ? DAWN : NIGHTFALL) - this.time + 24) % 24;
        return { night, seconds: this.timeScale > 0 ? hours / this.hoursPerSecond : Infinity };
    }

    /** "15:30" style label. */
    get clock(): string {
        const h = Math.floor(this.time), m = Math.floor((this.time - h) * 60);
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
}

const _tmp = new THREE.Color();
/** Palette colours below are written as sRGB (like hex colours), not linear. */
const SRGB = THREE.SRGBColorSpace;

import * as THREE from 'three';

const smooth = THREE.MathUtils.smoothstep;

/**
 * Time of day → sun direction and a "lighting state" (colours and strengths) that the
 * sky, lights, fog and headlights all follow. Pure maths, no scene objects.
 */
export class DayNight {
    /** Hours, 0–24. */
    time: number;
    /** Game minutes per real second. */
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
        this.time = (this.time + (this.timeScale * dt) / 60 + 24) % 24;
        this.compute();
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

        // Sun light: white-ish by day, orange low down, gone at night.
        s.sunColor.setRGB(1, 0.94, 0.86, SRGB).lerp(_tmp.setRGB(1, 0.55, 0.28, SRGB), golden);
        s.sunIntensity = 3.2 * smooth(h, -0.02, 0.2);
        // Moon: faint blue light from the opposite side at night.
        s.moonIntensity = 0.45 * (1 - s.daylight);

        s.hemiSky.setRGB(0.75, 0.85, 1, SRGB).lerp(_tmp.setRGB(0.95, 0.7, 0.55, SRGB), golden * 0.6).lerp(_tmp.setRGB(0.18, 0.24, 0.4, SRGB), 1 - s.daylight);
        s.hemiGround.setRGB(0.35, 0.29, 0.2, SRGB).lerp(_tmp.setRGB(0.05, 0.05, 0.07, SRGB), 1 - s.daylight);
        s.hemiIntensity = 0.25 + 0.6 * s.daylight;

        // Fog ≈ horizon colour: hazy blue by day, warm at sunset, deep blue at night.
        s.fogColor.setRGB(0.76, 0.83, 0.88, SRGB).lerp(_tmp.setRGB(0.86, 0.66, 0.52, SRGB), golden).lerp(_tmp.setRGB(0.035, 0.05, 0.09, SRGB), 1 - s.daylight);

        s.headlights = 1 - smooth(h, -0.02, 0.12);
        s.rayleigh = 1.6 + 2.4 * golden;
        s.turbidity = 5 + 7 * golden;
        s.exposure = 1 + 0.35 * (1 - s.daylight); // let the eye adapt a little at night
    }

    /** Inside a tunnel (0..1): no sun or sky light, black fog, headlights on. After `update`, which resets it. */
    darken(gloom: number): void {
        if (gloom <= 0) return;
        const s = this.state;
        // Sun and moon alike, so the sky doesn't mistake day for night.
        s.sunIntensity *= 1 - 0.97 * gloom;
        s.moonIntensity *= 1 - 0.97 * gloom;
        s.hemiIntensity *= 1 - 0.55 * gloom;
        s.fogColor.lerp(_tmp.setRGB(0.003, 0.003, 0.004), gloom);
        s.headlights = Math.max(s.headlights, Math.min(1, gloom * 2));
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

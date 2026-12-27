import * as THREE from 'three';
import { GameplayConfig } from '@/config/GameplayConfig';

/** Where the wind blows to (x, z): one direction for the trees, the rain, the smoke and the clouds. */
export const WIND_WAY = new THREE.Vector2(0.91, 0.41).normalize();

/** Shared by every material that moves in the wind. */
export const windUniforms = {
    /** Seconds of blowing: runs faster in a storm. (Never multiply a clock by the wind's speed: everything would jump.) */
    uWindTime: { value: 0 },
    /** How hard it blows this moment, gusts and all: 0 (a breeze) … 1. */
    uWindPower: { value: 0 },
    /** The same without the gusts: changes slowly. */
    uWindSteady: { value: 0 },
    uWindWay: { value: WIND_WAY },
};

/** For vertex shaders. */
export const WIND_GLSL = /* glsl */ `
    uniform float uWindTime, uWindPower;
    uniform vec2 uWindWay;
    // How hard the storm blows at a place: gusts roll downwind across the land, on a crooked front.
    float windAt(vec2 at) {
        float along = dot(at, uWindWay), across = dot(at, vec2(-uWindWay.y, uWindWay.x));
        return uWindPower * (0.72 + 0.28 * sin(uWindTime * 1.1 - along * 0.06 + 1.4 * sin(across * 0.035)));
    }
    // A push over the ground (x, z), in the axes of a turned model.
    vec3 windLocal(mat4 m, vec2 push) {
        vec3 w = vec3(push.x, 0.0, push.y);
        return vec3(dot(m[0].xyz, w), dot(m[1].xyz, w), dot(m[2].xyz, w)) / max(length(m[0].xyz), 0.0001);
    }
    // A tree at (x, z), h of the way up: rocks gently in a breeze; in a storm it's bent over downwind and thrashes.
    vec2 treeSway(float h, vec2 at) {
        float t = uWindTime, phase = at.x * 0.37 + at.y * 0.23, blow = windAt(at);
        vec2 breeze = vec2(sin(t * 1.3 + phase), 0.7 * cos(t * 1.1 + phase * 1.3)) * 0.018;
        float along = 0.115 + 0.075 * sin(t * 1.55 + phase) + 0.024 * sin(t * 3.7 + phase * 2.3);
        float across = 0.045 * sin(t * 1.3 + phase * 1.7);
        return h * h * breeze + pow(max(h, 0.0), 1.5) * blow * (uWindWay * along + vec2(-uWindWay.y, uWindWay.x) * across);
    }`;

/**
 * The wind: a breeze in fair weather, a gale in a storm. It comes in gusts, which build in a second
 * and die away over a few. How stormy it is comes from the Weather, so in multiplayer everyone has
 * the same wind (only the gusts are each player's own).
 */
export class Wind {
    /** 0 … 1 without the gusts. */
    steady = 0;
    /** The gust now, 0 (a lull) … 1. */
    gust = 0;
    /** True in the one frame a strong gust hits. */
    struck = false;
    private aim = 0;
    private left = 0;
    private cfg = GameplayConfig.weather.wind;

    /** How hard it blows this moment, 0 … 1. */
    get power(): number { return this.steady * (this.cfg.lull + (1 - this.cfg.lull) * this.gust); }

    /** Per frame, seconds of play. `storm`: see Weather.wind. */
    update(dt: number, storm: number): void {
        this.struck = false;
        if (dt > 0) {
            const c = this.cfg;
            this.steady += (storm - this.steady) * (1 - Math.exp(-dt / c.easeSeconds));
            this.left -= dt;
            if (this.left <= 0) {
                // Gusts and lulls take turns, no two alike.
                const blow = this.aim < 0.5;
                this.aim = blow ? 0.6 + Math.random() * 0.4 : Math.random() * 0.3;
                const [a, b] = blow ? c.gustSeconds : c.lullSeconds;
                this.left = a + Math.random() * (b - a);
                this.struck = blow && this.steady > 0.3;
            }
            this.gust += (this.aim - this.gust) * (1 - Math.exp(-dt / (this.aim > this.gust ? c.riseSeconds : c.fallSeconds)));
        }
        windUniforms.uWindTime.value += dt * (1 + 0.8 * this.power);
        windUniforms.uWindPower.value = this.power;
        windUniforms.uWindSteady.value = this.steady;
    }

    /** Calm again (a new run). */
    reset(): void {
        this.steady = this.gust = this.aim = this.left = 0;
        this.struck = false;
    }
}

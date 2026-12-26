import type { RunStats } from '@/gameplay/run/RunStats';
import type { VehicleConfigType } from '@/config/VehicleConfig';

/**
 * Fuel and damage rules. Pure functions on plain data, so they're easy to test and a
 * multiplayer server could run exactly the same rules.
 */

/** Burn one step of fuel. `throttle` 0..1. Returns true on the step the tank runs dry. */
export function burnFuel(s: Pick<RunStats, 'fuel'>, cfg: VehicleConfigType['fuel'], throttle: number, boosting: boolean, dt: number): boolean {
    if (s.fuel <= 0) return false;
    const litres = (cfg.idleBurn + cfg.throttleBurn * throttle + (boosting ? cfg.boostBurn : 0)) * dt;
    s.fuel = Math.max(0, s.fuel - litres / cfg.capacity);
    return s.fuel === 0;
}

/**
 * Health lost in one crash. `crashSpeed` = speed (m/s) the hit took off the truck;
 * `landingSpeed` = how fast it was falling when it touched down. Small knocks cost nothing.
 */
export function crashDamage(crashSpeed: number, landingSpeed: number, cfg: VehicleConfigType['durability']): number {
    const over = Math.max(0, crashSpeed - cfg.safeCrashSpeed, landingSpeed - cfg.safeLandingSpeed);
    return Math.min(cfg.maxDamagePerHit, over * cfg.damagePerSpeed);
}

/**
 * What a crash takes off the person inside, out of `harm`. While the car still goes it can't be what
 * finishes you off: it leaves you `least` health (or what little you had).
 */
export function crashInjury(harm: number, health: number, carWorks: boolean, least: number): number {
    return carWorks ? Math.min(harm, Math.max(0, health - least)) : harm;
}

/** Apply damage; returns the amount actually lost. */
export function applyDamage(s: RunStats, amount: number): number {
    const before = s.health;
    s.health = Math.max(0, s.health - amount);
    return before - s.health;
}

/** Add fuel or health (fractions), capped at full. Returns what was actually added. */
export function refill(current: number, amount: number): number {
    return Math.min(1, current + amount) - current;
}

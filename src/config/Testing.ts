/**
 * TESTING MODE — on when the env var VITE_TESTING_MODE is `true` (in .env, or `VITE_TESTING_MODE=true npm run dev`);
 * off by default, and it must be off for a production build.
 *
 * When on:
 * - every vehicle and weapon is owned (equip anything in the garage),
 * - the bank always holds at least TESTING_COINS, so every upgrade can be bought,
 * - a "TESTING" badge shows in the corner, so a test build can't pass for a real one,
 * - everything is saved under a separate `wildlands.testing.` prefix, so the real save
 *   (coins, purchases, bests, the run in progress) is never touched, and switching
 *   back to `false` gives the player's real progress back exactly as it was,
 * - the debug panel (F3: invincible, time of day, spawn the Brute…) can be opened; otherwise it can't.
 */
const TESTING_SWITCH = import.meta.env.VITE_TESTING_MODE?.trim().toLowerCase() === 'true';

/** The switch, except under Vitest: the unit tests always check the real (production) rules. */
export const TESTING = TESTING_SWITCH && import.meta.env.MODE !== 'test';

/** Coins the bank is topped up to while testing. */
export const TESTING_COINS = 999_999;

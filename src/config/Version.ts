/**
 * The version string shown on the menu. Read from package.json at build time by Vite
 * (`__APP_VERSION__`); the fallback keeps tests and non-Vite contexts working.
 */
export const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '0.0.0';

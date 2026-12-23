import posthog from 'posthog-js';

/**
 * PostHog analytics. `initAnalytics()` runs once at boot (main.ts); everything else
 * imports `posthog` from here and calls it directly, e.g. `posthog.capture('event_name')`.
 *
 * Keys come from the build environment (VITE_PUBLIC_POSTHOG_PROJECT_TOKEN / VITE_PUBLIC_POSTHOG_HOST).
 * With no token, production stays a silent no-op; development fails loudly.
 */

let initialized = false;

export function initAnalytics(): void {
    if (initialized) return;
    const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN;
    const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST;
    const missing = !token ? 'VITE_PUBLIC_POSTHOG_PROJECT_TOKEN' : !host ? 'VITE_PUBLIC_POSTHOG_HOST' : undefined;
    if (missing) {
        if (import.meta.env.DEV) {
            throw new Error(`${missing} variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once ${missing} is configured`);
        }
        return;
    }
    posthog.init(token as string, {
        api_host: host,
        defaults: '2026-08-30',
        // Uncaught errors and unhandled promise rejections (window.onerror / onunhandledrejection) become $exception events.
        capture_exceptions: true,
        // PostHog Logs: only records sent through `gameLog` below are exported (console capture stays off).
        logs: {
            serviceName: 'wildland-web',
            environment: import.meta.env.MODE,
        },
    });
    initialized = true;
}

type LogAttributes = Parameters<typeof posthog.logger.info>[1];

/**
 * Dedicated logger for PostHog Logs. Only lines written through this object leave the browser;
 * the app's existing console output is not exported. Safe to call before/without init (no-op).
 * Keep attributes to non-sensitive gameplay facts (no player names, no free text).
 */
export const gameLog = {
    info(message: string, attributes?: LogAttributes): void {
        if (initialized) posthog.logger.info(message, attributes);
    },
    warn(message: string, attributes?: LogAttributes): void {
        if (initialized) posthog.logger.warn(message, attributes);
    },
};

export { posthog };

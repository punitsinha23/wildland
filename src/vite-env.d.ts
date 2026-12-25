/// <reference types="vite/client" />

/** App version injected by Vite from package.json (see vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
    /** Multiplayer relay WebSocket URL, e.g. wss://wildlands-relay.onrender.com (see server/relay.ts). */
    readonly VITE_RELAY_URL?: string;
    /** PostHog public project token (see core/Analytics.ts). */
    readonly VITE_PUBLIC_POSTHOG_PROJECT_TOKEN?: string;
    /** PostHog ingestion host (see core/Analytics.ts). */
    readonly VITE_PUBLIC_POSTHOG_HOST?: string;
    /** 'true' turns on testing mode (see config/Testing.ts); anything else, or unset, leaves it off. */
    readonly VITE_TESTING_MODE?: string;
}

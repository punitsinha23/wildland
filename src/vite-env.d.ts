/// <reference types="vite/client" />

/** App version injected by Vite from package.json (see vite.config.ts). */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
    /** Multiplayer relay WebSocket URL, e.g. wss://wildlands-relay.onrender.com (see server/relay.ts). */
    readonly VITE_RELAY_URL?: string;
}

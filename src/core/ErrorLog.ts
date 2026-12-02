import { APP_VERSION } from '@/config/Version';

/**
 * Lightweight client-side error logging (M9).
 *
 * Uncaught errors and unhandled promise rejections are logged to the console and kept
 * in a small ring buffer (also mirrored to localStorage, so a reload doesn't lose them).
 * If `VITE_ERROR_ENDPOINT` is set at build time they are POSTed there too; with no
 * endpoint this is purely local, which is enough to diagnose a friend's crash.
 *
 * Nothing here may itself throw: logging must never break the game.
 */

const STORAGE_KEY = 'wildlands.errors.v1';
const MAX_ERRORS = 25;

export interface LoggedError {
    time: number;
    message: string;
    stack?: string;
    source?: string;
    version: string;
}

const buffer: LoggedError[] = [];
let installed = false;

function loadStored(): LoggedError[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return [];
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) ? (parsed as LoggedError[]) : [];
    } catch {
        return [];
    }
}

function persist(): void {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(buffer.slice(-MAX_ERRORS)));
    } catch {
        /* storage full or blocked */
    }
}

/** Send the error to an optional collector. No endpoint configured = console/local only. */
function report(entry: LoggedError): void {
    const url: string | undefined = import.meta.env.VITE_ERROR_ENDPOINT;
    if (!url) return;
    try {
        const body = JSON.stringify(entry);
        if (navigator.sendBeacon) navigator.sendBeacon(url, body);
        else void fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true });
    } catch {
        /* never let reporting throw */
    }
}

function record(entry: LoggedError): void {
    buffer.push(entry);
    if (buffer.length > MAX_ERRORS) buffer.splice(0, buffer.length - MAX_ERRORS);
    persist();
    report(entry);
}

/** Errors kept from this and earlier sessions (most recent last). */
export function recentErrors(): LoggedError[] {
    return [...buffer];
}

export function clearErrors(): void {
    buffer.length = 0;
    try {
        localStorage.removeItem(STORAGE_KEY);
    } catch {
        /* blocked */
    }
}

/** Install the global handlers once. Call before the game starts. */
export function installErrorLogging(): void {
    if (installed || typeof window === 'undefined') return;
    installed = true;
    buffer.push(...loadStored());

    const add = (message: string, stack?: string, source?: string): void => {
        const entry: LoggedError = { time: Date.now(), message, stack, source, version: APP_VERSION };
        console.error('[Wildlands]', message, stack ?? '');
        record(entry);
    };

    window.addEventListener('error', (event) => {
        add(
            event.message || 'Unknown error',
            event.error instanceof Error ? event.error.stack : undefined,
            event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
        );
    });
    window.addEventListener('unhandledrejection', (event) => {
        const reason: unknown = event.reason;
        if (reason instanceof Error) add(`Unhandled rejection: ${reason.message}`, reason.stack);
        else add(`Unhandled rejection: ${String(reason)}`);
    });
}

import { TESTING } from '@/config/Testing';

/**
 * Everything the game saves goes through this interface, so the storage can later be
 * swapped for a backend (accounts, cloud saves, leaderboards) without touching game code.
 */
export interface SaveService {
    load<T>(key: string): T | undefined;
    save(key: string, value: unknown): boolean;
    remove(key: string): boolean;
    /** Full storage key (e.g. for matching `window` `storage` events across tabs). */
    storageKey(key: string): string;
}

/** Browser storage. It can be missing or blocked (private mode), so every call is guarded. */
export class LocalSaveService implements SaveService {
    private prefix: string;

    constructor(prefix = 'wildlands.') {
        this.prefix = prefix;
    }

    storageKey(key: string): string {
        return this.prefix + key;
    }

    load<T>(key: string): T | undefined {
        try {
            const raw = localStorage.getItem(this.storageKey(key));
            return raw ? (JSON.parse(raw) as T) : undefined;
        } catch {
            return undefined;
        }
    }

    save(key: string, value: unknown): boolean {
        try {
            localStorage.setItem(this.storageKey(key), JSON.stringify(value));
            return true;
        } catch {
            return false;
        }
    }

    remove(key: string): boolean {
        try {
            localStorage.removeItem(this.storageKey(key));
            return true;
        } catch {
            return false;
        }
    }
}

/** The one save service the game uses. Testing mode keeps its own saves apart from the real ones. */
export const saves: SaveService = new LocalSaveService(TESTING ? 'wildlands.testing.' : 'wildlands.');

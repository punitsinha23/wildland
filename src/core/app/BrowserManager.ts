import { onPortrait } from "@/ui/Screen";

interface BrowserManagerOptions {
    getPauseKeys: () => string[];
    onPauseKey: () => void;
    onClick: () => void;
    onHidden: () => void;
    onBlur: () => void;
    onFlushUnsaved: () => void;
    onStorageChange: (e: StorageEvent) => void;
    onPortrait: () => void;
}

export class BrowserManager {
    constructor(options: BrowserManagerOptions) {
        this.registerKeyboardEvents(options);
        this.registerClickEvents(options);
        this.registerVisibilityChange(options);
        this.registerBlur(options);
        this.registerFlushUnsaved(options);
        this.registerStorageEvent(options);
        this.registerPortraitEvent(options);
    }

    private registerKeyboardEvents(options: BrowserManagerOptions) {
        window.addEventListener('keydown', (e) => {
            if (e.repeat || !options.getPauseKeys().includes(e.code)) return;

            const typing =
                e.target instanceof HTMLInputElement &&
                e.target.type === 'text';

            if (typing && e.code !== 'Escape') return;

            options.onPauseKey();
        });
    }

    private registerClickEvents(options: BrowserManagerOptions) {
        document.addEventListener('click', (e) => {
            if ((e.target as HTMLElement | null)?.closest?.('.layer button, #rotate-cover button, .hud .pause-btn ')) {
                options.onClick();
            }
        }, true);
    }

    private registerVisibilityChange(options: BrowserManagerOptions) {
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) options.onHidden();
        });
    }

    private registerBlur(options: BrowserManagerOptions) {
        window.addEventListener('blur', () => options.onBlur());
    }

    private registerFlushUnsaved(options: BrowserManagerOptions) {
        const flushUnsaved = () => options.onFlushUnsaved();

        window.addEventListener('pagehide', flushUnsaved);
        window.addEventListener('beforeunload', flushUnsaved);
    }

    private registerStorageEvent(options: BrowserManagerOptions) {
        window.addEventListener('storage', (e) => {
            options.onStorageChange(e);
        });
    }

    private registerPortraitEvent(options: BrowserManagerOptions) {
        onPortrait(options.onPortrait);
    }
}

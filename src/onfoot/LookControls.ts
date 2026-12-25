/**
 * Looking around on foot. On a computer the mouse is captured (pointer lock): moving it looks, the
 * buttons shoot and raise the scope (see InputManager).
 */
export class LookControls {
    private enabled = false;
    private locked = false;
    private drag: { id: number; x: number; y: number } | null = null;
    private el: HTMLElement;
    private capture: boolean;
    private onLook: (dx: number, dy: number) => void;
    private onLost: () => void;

    /** `capture`: use the mouse pointer (false on touch screens). `onLost`: the player pressed Esc, which frees the mouse. */
    constructor(el: HTMLElement, capture: boolean, on: { look: (dx: number, dy: number) => void; lost: () => void }) {
        this.el = el;
        this.capture = capture;
        this.onLook = on.look;
        this.onLost = on.lost;
        document.addEventListener('pointerlockchange', () => {
            const locked = document.pointerLockElement === el;
            if (locked && !this.enabled) { document.exitPointerLock(); return; } // granted after we no longer wanted it
            const lost = this.locked && !locked && this.enabled;
            this.locked = locked;
            if (locked) this.drag = null;
            if (!lost) return;
            // A moment later: if the browser also sent us the Esc key, that has paused the game already.
            setTimeout(() => { if (this.enabled && !this.locked) this.onLost(); }, 60);
        });
        document.addEventListener('mousemove', (e) => { if (this.enabled && this.locked) this.onLook(e.movementX, e.movementY); });
        el.addEventListener('pointerdown', (e) => {
            if (!this.enabled || this.locked || this.drag) return;
            e.preventDefault();
            this.request();
            this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
            // Keep receiving look movement when the cursor/finger leaves the canvas mid-drag.
            // Pointer lock takes over on desktop; capture is the fallback for refused requests
            // and the normal path on touch devices.
            try { el.setPointerCapture(e.pointerId); } catch { /* the browser may have locked it already */ }
        });
        addEventListener('pointermove', (e) => {
            const d = this.drag;
            if (!this.enabled || this.locked || !d || e.pointerId !== d.id) return;
            this.onLook(e.clientX - d.x, e.clientY - d.y);
            d.x = e.clientX; d.y = e.clientY;
        });
        const end = (e: PointerEvent) => {
            if (this.drag?.id !== e.pointerId) return;
            this.drag = null;
            try { if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId); } catch { /* already released */ }
        };
        addEventListener('pointerup', end);
        addEventListener('pointercancel', end);
    }

    setEnabled(on: boolean): void {
        if (on === this.enabled) return;
        this.enabled = on;
        this.drag = null;
        if (on) this.request();
        else {
            if (document.pointerLockElement === this.el) document.exitPointerLock();
        }
    }

    /**
     * Let the mouse pointer go without pausing, or take it back (so does a click on the view).
     * Returns true when the pointer was let go.
     */
    toggleCursor(): boolean {
        if (!this.enabled || !this.capture) return false;
        if (!this.locked) { this.request(); return false; }
        this.locked = false; // on purpose: not "lost", which would pause
        document.exitPointerLock();
        return true;
    }

    /** Ask for the mouse. Browsers may refuse (no recent click, or just after Esc): a click on the view asks again. */
    private request(): void {
        if (!this.capture || !this.el.requestPointerLock) return;
        try { void Promise.resolve(this.el.requestPointerLock()).catch(() => {}); } catch { /* refused: drag instead */ }
    }
}

/** Tiny DOM helpers for the menus and HUD (no framework). */

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

/** h('button', { class: 'btn', onclick: fn }, 'Play') → <button class="btn">Play</button> */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === false) continue;
        if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
        else if (k in el && k !== 'class' && k !== 'style' && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
        else el.setAttribute(k, String(v === true ? '' : v));
    }
    for (const c of children) if (c) el.append(c);
    return el;
}

/** A full-screen layer. All menus are layers; showing one doesn't hide the others. */
export class Layer {
    readonly el: HTMLDivElement;

    constructor(className: string) {
        this.el = h('div', { class: `layer ${className}` });
        this.el.hidden = true;
        // Clicks on menus must never start a camera drag on the canvas underneath.
        this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
        document.body.append(this.el);
    }

    get visible(): boolean { return !this.el.hidden; }
    show(): void { this.el.hidden = false; }
    hide(): void { this.el.hidden = true; }
}

/**
 * A button for something that can't be undone (e.g. throwing away a saved game): when
 * `needsConfirm()` is true, the first press turns it into "`confirmText`" and only a second
 * press within 4 s runs `action`. Otherwise one press does it.
 */
export function confirmButton(cls: string, label: (Node | string)[], confirmText: string, needsConfirm: () => boolean, action: () => void): HTMLButtonElement {
    const btn = h('button', { class: cls }, ...label);
    let armed = 0;
    const reset = () => { clearTimeout(armed); armed = 0; btn.classList.remove('confirm'); btn.replaceChildren(...label); };
    btn.addEventListener('click', () => {
        if (armed || !needsConfirm()) { reset(); action(); return; }
        btn.classList.add('confirm');
        btn.replaceChildren(confirmText);
        armed = window.setTimeout(reset, 4000);
    });
    return btn;
}

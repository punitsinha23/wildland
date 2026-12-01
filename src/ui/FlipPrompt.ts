import { icon } from '@/ui/Icons';
/** "Flip upright" button shown when the vehicle is stuck on its side or roof. */
export class FlipPrompt {
    private el = document.createElement('button');
    private visible = false;

    constructor(onFlip: () => void) {
        this.el.className = 'flip-prompt';
        this.el.append(icon('flip'), 'Flip upright');
        this.el.insertAdjacentHTML('beforeend', '<kbd>R</kbd>');
        Object.assign(this.el.style, {
            position: 'fixed', left: '50%', bottom: '18%', transform: 'translateX(-50%)',
            padding: '12px 22px', font: '600 18px/1 system-ui, sans-serif', color: '#fff',
            background: 'rgba(200, 70, 30, 0.92)', border: '2px solid rgba(255,255,255,0.8)',
            borderRadius: '10px', cursor: 'pointer', display: 'none', zIndex: '10',
            boxShadow: '0 4px 18px rgba(0,0,0,0.35)',
        } satisfies Partial<CSSStyleDeclaration>);
        const kbd = this.el.querySelector('kbd');
        if (kbd) Object.assign(kbd.style, {
            marginLeft: '10px', padding: '2px 7px', border: '1px solid #fff', borderRadius: '4px',
            font: '600 14px/1 ui-monospace, monospace',
        });
        // Don't let the click start a camera drag on the canvas underneath.
        this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
        this.el.addEventListener('click', () => { onFlip(); this.el.blur(); });
        document.body.appendChild(this.el);
    }

    setVisible(show: boolean): void {
        if (show === this.visible) return;
        this.visible = show;
        this.el.style.display = show ? 'block' : 'none';
    }
}

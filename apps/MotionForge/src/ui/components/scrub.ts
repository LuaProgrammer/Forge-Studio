// Drag a label left/right to change its value (VectorForge's gliding drag: Shift fine, Ctrl coarse).
import { glideDrag } from '@forge/controls/mathfield';

export function makeScrub(el: HTMLElement, o: { get: () => number; set: (v: number) => void; done?: () => void; step?: number }) {
  el.classList.add('scrub');
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, v0 = o.get();
    let dx = 0, moved = false;
    const pre = (ev: PointerEvent) => {
      if (Math.abs(ev.clientX - x0) < 3) return;
      moved = true;
      off();
      glideDrag(el, ev, (d) => { dx += d; o.set(v0 + Math.round(dx) * (o.step || 1)); }, () => o.done?.());
    };
    const off = () => { window.removeEventListener('pointermove', pre, true); window.removeEventListener('pointerup', up, true); };
    const up = () => { if (!moved) off(); };
    window.addEventListener('pointermove', pre, true);
    window.addEventListener('pointerup', up, true);
  });
}

// Drag a swatch onto the canvas (Inkscape): the object under the pointer gets it as its fill, or its stroke with
// Shift held. The object lights up while the swatch is over it. A short press without moving is still a click.
import type { Editor } from '../core/editor';
import type { Paint, VNode } from '@forge/drawing/model/types';
import { localBounds } from '@forge/drawing/geometry/compute';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { h } from './dom';

/** A paint for one object: gradients are laid across its own bounds (like applying a swatch). */
function fitTo(ed: Editor, id: string, p: Paint): Paint {
  if (p.type !== 'linear' && p.type !== 'radial') return JSON.parse(JSON.stringify(p));
  const b = localBounds(ed.store, id) ?? { x: 0, y: 0, w: 100, h: 100 };
  return p.type === 'linear'
    ? { ...p, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops: p.stops.map((s) => ({ ...s })) }
    : { ...p, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops: p.stops.map((s) => ({ ...s })) };
}

/** The object a drop at a screen point would paint (the innermost one, not its group). */
function targetAt(ed: Editor, canvas: HTMLCanvasElement, x: number, y: number): string | null {
  const r = canvas.getBoundingClientRect();
  if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
  const id = ed.hit(ed.viewport.toWorld({ x: x - r.left, y: y - r.top }), true);
  const n = id ? ed.store.get(id) : null;
  return n && n.type !== 'layer' && n.type !== 'group' ? id : null;
}

/** Make a swatch button draggable onto objects. `paint()` is read when the drag starts. */
export function swatchDraggable(el: HTMLElement, ed: Editor, paint: () => Paint) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const x0 = e.clientX, y0 = e.clientY;
    let chip: HTMLElement | null = null, target: string | null = null;
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.vf-canvas');
    const move = (ev: PointerEvent) => {
      if (!chip) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        const p = paint();
        chip = h('div', { class: `sw-dragchip${p.type === 'none' ? ' none' : ''}` });
        if (p.type !== 'none') chip.style.background = paintPreview(p);
        document.body.append(chip);
        document.body.classList.add('sw-dragging');
      }
      chip.style.left = `${ev.clientX + 10}px`; chip.style.top = `${ev.clientY + 10}px`;
      chip.classList.toggle('stroke', ev.shiftKey);
      const t = canvas ? targetAt(ed, canvas, ev.clientX, ev.clientY) : null;
      if (t !== target) { target = t; ed.hoverId = t; ed.requestRender(); }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      if (!chip) return;
      chip.remove(); document.body.classList.remove('sw-dragging');
      // A drag isn't a click.
      el.addEventListener('click', (c) => { c.stopImmediatePropagation(); c.preventDefault(); }, { capture: true, once: true });
      ed.hoverId = null;
      if (target) {
        const which = ev.shiftKey ? 'stroke' : 'fill', n = ed.store.get(target)!;
        const style: Partial<VNode['style']> = { [which]: fitTo(ed, target, paint()) };
        if (which === 'stroke' && n.style.strokeWidth <= 0) style.strokeWidth = 1;
        ed.store.update(target, { style } as Partial<VNode>);
        ed.store.emit('change');
        ed.store.commit(which === 'fill' ? 'Drop fill' : 'Drop stroke');
      }
      ed.requestRender();
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
  });
}

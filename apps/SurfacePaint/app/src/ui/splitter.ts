// Draggable edges between the sections of a workspace (the 3D and 2D views, the graph and its previews, the side
// panel, its layers and properties): a thin line that widens under the pointer; dragging it sets the sizes, which are
// kept in localStorage (one key per place, so each layout remembers its own). Double-click puts it back.

export interface SplitOpts {
  /** The two sections it sits between, in screen order (left/top first): may change with the layout. */
  pair(): [HTMLElement, HTMLElement];
  /** 'h': side by side (drag left and right); 'v': one over the other. */
  dir(): 'h' | 'v';
  /** Where the sizes are kept (may change with the layout). */
  key(): string;
  /** Size in pixels of one section instead of a share of both: which one ('a' first, 'b' second), and its limits. */
  px?: { which: 'a' | 'b'; min: number; max: () => number };
  /** Called after a change (views redraw on resize). */
  moved?(): void;
}

const read = (k: string): number | null => { try { const v = localStorage.getItem(k); return v == null ? null : +v; } catch { return null; } };
const write = (k: string, v: number | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, String(v)); } catch { /* */ } };

/** Make `bar` a draggable edge. Returns `apply()`, which sets the stored sizes again (call it when the layout changes). */
export function splitter(bar: HTMLElement, o: SplitOpts) {
  bar.classList.add('sp-split'); bar.setAttribute('role', 'separator');
  const set = (v: number | null) => {
    const [a, b] = o.pair(); const d = o.dir(); bar.dataset.dir = d; bar.setAttribute('aria-orientation', d === 'h' ? 'vertical' : 'horizontal');
    bar.title = 'Drag to resize · double-click: back to the default';
    if (o.px) {
      const t = o.px.which === 'a' ? a : b; const prop = d === 'h' ? 'width' : 'height';
      if (v == null) { t.style.removeProperty(prop); t.style.removeProperty('max-' + prop); t.style.removeProperty('flex'); }
      else { const px = Math.max(o.px.min, Math.min(o.px.max(), v)); t.style.setProperty(prop, px + 'px'); t.style.setProperty('max-' + prop, 'none'); t.style.flex = '0 0 auto'; }
    } else {
      if (v == null) { a.style.removeProperty('flex'); b.style.removeProperty('flex'); }
      else { const f = Math.max(0.08, Math.min(0.92, v)); a.style.flex = `${f} 1 0`; b.style.flex = `${1 - f} 1 0`; }
    }
  };
  const apply = () => set(read(o.key()));
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return; e.preventDefault(); e.stopPropagation(); bar.setPointerCapture(e.pointerId); bar.classList.add('drag');
    const [a, b] = o.pair(); const d = o.dir(); const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
    const p0 = d === 'h' ? e.clientX : e.clientY; const sa = d === 'h' ? ra.width : ra.height, sb = d === 'h' ? rb.width : rb.height;
    let last: number | null = null;
    const mv = (ev: PointerEvent) => {
      const dp = (d === 'h' ? ev.clientX : ev.clientY) - p0;
      last = o.px ? (o.px.which === 'a' ? sa + dp : sb - dp) : (sa + dp) / Math.max(1, sa + sb);
      set(last); o.moved?.();
    };
    const up = () => { bar.removeEventListener('pointermove', mv); bar.removeEventListener('pointerup', up); bar.classList.remove('drag'); if (last != null) write(o.key(), last); o.moved?.(); };
    bar.addEventListener('pointermove', mv); bar.addEventListener('pointerup', up);
  });
  bar.addEventListener('dblclick', (e) => { e.preventDefault(); write(o.key(), null); set(null); o.moved?.(); });
  apply();
  return { apply };
}

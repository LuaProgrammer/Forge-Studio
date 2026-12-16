// Moving the Tools panel and the control bar (SurfacePaint: "the more customization the better"): drag the grip. The
// Tools panel docks on the left or right window edge or floats; the control bar docks under the menu bar, above the
// status bar, or floats. Positions are part of the workspace.
import { h } from './dom';
import { icon } from './host';
import { DropSlot, dragSession, reach } from './dragflow';
import type { ToolsSlot } from './workspace';

export type BarKind = 'tools' | 'control' | 'commands' | 'swatch' | 'strip';
export type BarPlace = 'left' | 'right' | 'top' | 'bottom' | 'float';

/**
 * A drop spot worked out by the bar's owner: where it docks, which slot, and where room opens for it (in `box` before
 * `ref`; `order`: its place in a row laid out with CSS order).
 */
export interface BarZone { at: BarPlace; slot?: number; room?: { box: Element; ref?: Element | null; order?: number } }

/** Wrap a bar with a grip; `drop` gets where it ended up. `zoneAt` says where it would dock. */
export function movableBar(kind: BarKind, bar: HTMLElement, drop: (at: BarPlace, pos: { x: number; y: number }, slot?: number) => void, zoneAt: (x: number, y: number) => BarZone) {
  const tall = kind === 'tools' || kind === 'strip';
  const what = { tools: 'the Tools panel', strip: 'the panel strip', commands: 'the commands bar', control: 'the tool controls bar', swatch: 'the swatch bar' }[kind];
  const grip = h('div', { class: `bar-grip ${tall ? 'tools' : 'control'}`, title: tall ? `Drag to move ${what}: either window edge, beside a panel dock, or floating` : `Drag to move ${what}: above or below the canvas, in any order with the other bars, or floating` }, icon('grip', 10));
  const wrap = h('div', { class: `bar-wrap ${tall ? 'tools' : 'control'} ${kind}` }, grip, bar);
  grip.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const was = { at: (wrap.dataset.at ?? 'float') as BarPlace, pos: { x: parseFloat(wrap.style.left) || 0, y: parseFloat(wrap.style.top) || 0 } };
    const r = wrap.getBoundingClientRect(), ox = e.clientX - r.left, oy = e.clientY - r.top;
    const slot = new DropSlot('bar', tall ? 'width' : 'height'), size = tall ? { width: r.width } : { height: r.height };
    let zone: BarZone = { at: 'float' }, first = true;
    const put = (ev: PointerEvent) => {
      const x = Math.max(0, Math.min(window.innerWidth - 60, ev.clientX - ox)), y = Math.max(0, Math.min(window.innerHeight - 30, ev.clientY - oy));
      return { x: Math.round(x), y: Math.round(y) };
    };
    dragSession(e, {
      threshold: 4,
      start: () => { wrap.classList.add('dragging'); },
      move: (x, y) => {
        wrap.classList.add('floating');
        wrap.style.left = `${x - ox}px`; wrap.style.top = `${y - oy}px`;
        if (!slot.has(x, y)) {
          zone = zoneAt(x, y);
          const at = zone.room, order = at?.order === undefined ? '' : String(at.order);
          if (!at) slot.close();
          else {
            // The room it leaves is there at once (nothing jumps); after that it opens wherever the bar would dock.
            if (slot.el.style.order !== order) { slot.close(); slot.el.style.order = order; }
            slot.put(at.box, at.ref ?? null, size, first);
          }
        }
        first = false;
      },
      drop: (ev) => { slot.end(); wrap.classList.remove('dragging'); drop(zone.at, put(ev), zone.slot); },
      cancel: () => { slot.end(); wrap.classList.remove('dragging'); placeBar(wrap, was.at, was.pos); },
    });
  };
  return wrap;
}

/** Put a wrapped bar where the layout says. */
export function placeBar(wrap: HTMLElement, at: BarPlace, pos?: { x: number; y: number }) {
  wrap.classList.toggle('floating', at === 'float');
  wrap.dataset.at = at;
  if (at === 'float' && pos) { wrap.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, pos.x))}px`; wrap.style.top = `${Math.max(0, Math.min(window.innerHeight - 30, pos.y))}px`; }
  else { wrap.style.left = wrap.style.top = ''; }
}

// ───────────── where bars dock ─────────────
const shown = (el: HTMLElement | null) => !!el && el.offsetWidth > 0 && getComputedStyle(el).display !== 'none';
/** The main row: `.main` holding the Tools panel, the left dock, `.center`, the strip's wrap and the right dock. */
export interface MainRow { main: HTMLElement; left: HTMLElement; strip: HTMLElement }
/**
 * Where a dragged Tools panel would dock: the nearest gap in the main row (either window edge, between a dock and the
 * canvas, or between the panel strip and the right dock), or floating when no gap is near.
 */
export function toolsZone(r: MainRow, x: number, y: number): BarZone {
  const m = r.main.getBoundingClientRect();
  if (y < m.top - 20 || y > m.bottom + 20) return { at: 'float' };
  const center = (r.main.querySelector(':scope > .center') as HTMLElement).getBoundingClientRect();
  const gaps: number[] = [m.left, shown(r.left) ? r.left.getBoundingClientRect().right : m.left, center.right, shown(r.strip) && !r.strip.classList.contains('floating') ? r.strip.getBoundingClientRect().right : center.right, m.right];
  let best = -1, d = reach(40, 120);
  gaps.forEach((gx, i) => { const dd = Math.abs(x - gx); if (dd < d) { d = dd; best = i; } });
  if (best < 0) return { at: 'float' };
  return { at: best <= 1 ? 'left' : 'right', slot: best, room: { box: r.main, order: [5, 15, 25, 35, 45][best] } };
}
/** Where a dragged panel strip would dock: either window edge, beside the left dock, or between the canvas and the right dock. */
export function stripZone(r: MainRow, x: number, y: number): BarZone {
  const m = r.main.getBoundingClientRect();
  if (y < m.top - 20 || y > m.bottom + 20) return { at: 'float' };
  const center = (r.main.querySelector(':scope > .center') as HTMLElement).getBoundingClientRect();
  const gaps: [number, ToolsSlot][] = [[m.left, 0], [shown(r.left) ? r.left.getBoundingClientRect().right : m.left, 1], [center.right, 2], [m.right, 4]];
  let best: [number, ToolsSlot] | null = null, d = reach(40, 120);
  for (const g of gaps) { const dd = Math.abs(x - g[0]); if (dd < d) { d = dd; best = g; } }
  if (!best) return { at: 'float' };
  return { at: best[1] <= 1 ? 'left' : 'right', slot: best[1], room: { box: r.main, order: [6, 16, 30, 30, 46][best[1]] } };
}
/** A bar dragged near the top or bottom of the work area: which dock, and its place among the bars there. */
export function barZone(main: HTMLElement, docks: { top: HTMLElement; bottom: HTMLElement }, self: HTMLElement, y: number): BarZone {
  const m = main.getBoundingClientRect(), far = reach(46, 110);
  const at = y < m.top + far ? 'top' : y > m.bottom - far ? 'bottom' : null;
  if (!at) return { at: 'float' };
  const dock = docks[at], wraps = ([...dock.children] as HTMLElement[]).filter((w) => w !== self && !w.hidden && !w.classList.contains('floating') && !w.classList.contains('drop-slot'));
  const slot = wraps.filter((w) => { const r = w.getBoundingClientRect(); return r.top + r.height / 2 < y; }).length;
  return { at, slot, room: { box: dock, ref: wraps[slot] ?? null } };
}

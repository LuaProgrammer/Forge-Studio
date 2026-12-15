// Moving the Tools panel and the control bar (SurfacePaint: "the more customization the better"): drag the grip. The
// Tools panel docks on the left or right window edge or floats; the control bar docks under the menu bar, above the
// status bar, or floats. Positions are part of the workspace.
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { DropSlot, dragSession } from '@forge/controls/dragflow';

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
  const grip = h('div', { class: `bar-grip ${tall ? 'tools' : 'control'}`, title: tall ? `Drag to move ${what}: either window edge, beside a panel dock, or floating` : `Drag to move ${what}: above or below the canvas, in any order with the other bars, or floating` }, svgIcon(ICONS.grip, 10));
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

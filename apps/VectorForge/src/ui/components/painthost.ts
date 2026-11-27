// What a color box or the color selector edits: a "paint host" reads and writes one paint. The editor's fill and
// stroke are the usual hosts; a gradient stop, a pattern preset color or the document background are others.
import type { Editor } from '../../core/editor';
import type { Paint, VNode } from '../../core/model/types';
import { localBounds } from '../../core/geometry/compute';
import { activeStyle, getPaint, setPaint, styleTargets } from '../widgets';
import { hasSlot, slotName, slotPaint, slotPatch } from '../../core/paint/paintslot';

export type PaintMode = 'color' | 'gradient' | 'pattern' | 'image';
export type Box = { x: number; y: number; w: number; h: number };

export interface PaintHost {
  get(): Paint;
  /** `final` = the change is done (one undo step); false while dragging. */
  set(p: Paint, final: boolean): void;
  /** Shown in the pop-up's title. */
  label: string;
  /** Allowed modes (default all four). */
  modes?: PaintMode[];
  /** Whether "none" is offered (default true). */
  allowNone?: boolean;
  /** The object whose paint this is (the first one, for several): where on-canvas handles go. */
  targetId?(): string | undefined;
  /** Local bounds a new gradient / pattern / image is laid into. */
  bounds?(): Box;
  /** Redraw when the paint changes elsewhere (undo, the canvas); returns an unsubscribe. */
  subscribe?(fn: () => void): () => void;
  /** The editor, for the eyedropper on the canvas, pattern picking, pictures and the document's colors. */
  ed?: Editor;
}

export const modeOf = (p: Paint): PaintMode | null =>
  p.type === 'solid' ? 'color' : p.type === 'linear' || p.type === 'radial' || p.type === 'mesh' ? 'gradient' : p.type === 'pattern' ? 'pattern' : p.type === 'image' ? 'image' : null;

/** Move a gradient made for bounds `a` into bounds `b` (same relative placement). */
function refit(p: Paint, a: Box, b: Box): Paint {
  const X = (x: number) => b.x + ((x - a.x) / (a.w || 1)) * b.w, Y = (y: number) => b.y + ((y - a.y) / (a.h || 1)) * b.h;
  const sc = Math.max(b.w / (a.w || 1), b.h / (a.h || 1));
  if (p.type === 'linear') return { ...p, x1: X(p.x1), y1: Y(p.y1), x2: X(p.x2), y2: Y(p.y2), ...(p.pts ? { pts: p.pts.map((q) => ({ ...q, x: X(q.x), y: Y(q.y), ...(q.r !== undefined ? { r: q.r * sc } : {}) })) } : {}), ...(p.layers ? { layers: p.layers.map((L) => ({ ...L, x1: X(L.x1), y1: Y(L.y1), x2: X(L.x2), y2: Y(L.y2) })) } : {}) };
  if (p.type === 'radial') return { ...p, cx: X(p.cx), cy: Y(p.cy), fx: X(p.fx), fy: Y(p.fy), r: p.r * Math.max(b.w / (a.w || 1), b.h / (a.h || 1)) };
  return p;
}

/**
 * The editor's fill or stroke (the selection's, or the style for new objects). Gradients follow each object's bounds.
 * `index` picks one of the extra fills / strokes (Appearance's rows; −1, the default, the main one).
 */
export function editorPaintHost(ed: Editor, which: 'fill' | 'stroke', index = -1): PaintHost {
  const box = (id?: string): Box => (id && localBounds(ed.store, id)) || { x: 0, y: 0, w: 100, h: 100 };
  const extra = () => index >= 0 && hasSlot(activeStyle(ed), which, index);
  return {
    label: slotName(which, index),
    ed,
    get: () => (extra() ? slotPaint(activeStyle(ed), which, index) : getPaint(ed, which)),
    bounds: () => box(styleTargets(ed)[0]),
    targetId: () => styleTargets(ed)[0],
    set(p, final) {
      const ids = styleTargets(ed);
      if (extra()) {
        const b0 = box(ids[0]);
        for (const id of ids) {
          const st = ed.store.get(id)!.style;
          if (hasSlot(st, which, index)) ed.store.update(id, { style: slotPatch(st, which, index, JSON.parse(JSON.stringify(ids.length > 1 ? refit(p, b0, box(id)) : p))) } as Partial<VNode>, true);
        }
        ed.store.emit('change');
        if (final) ed.store.commit(slotName(which, index));
        return;
      }
      if ((p.type === 'linear' || p.type === 'radial') && ids.length > 1) {
        const b0 = box(ids[0]);
        for (const id of ids) ed.store.update(id, { style: { [which]: JSON.parse(JSON.stringify(refit(p, b0, box(id)))) } } as Partial<VNode>, true);
        ed.store.emit('change');
        if (final) ed.store.commit(which === 'fill' ? 'Fill' : 'Stroke');
        return;
      }
      setPaint(ed, p, final ? (which === 'fill' ? 'Fill' : 'Stroke') : false, which);
    },
    subscribe(fn) {
      const a = ed.store.onFrame('change', fn), b = ed.store.onFrame('selection', fn);
      return () => { a(); b(); };
    },
  };
}

/** A host for a plain color kept anywhere (a stop, a preset color, the document background). */
export function colorHost(label: string, get: () => { color: string; alpha: number }, set: (color: string, alpha: number, final: boolean) => void, o: { ed?: Editor; allowNone?: boolean } = {}): PaintHost {
  return {
    label, ed: o.ed, modes: ['color'], allowNone: o.allowNone ?? false,
    get: () => { const c = get(); return { type: 'solid', color: c.color, alpha: c.alpha }; },
    set: (p, final) => { if (p.type === 'solid') set(p.color, p.alpha, final); },
  };
}

/** Every solid color used in the document (fills, strokes, gradient stops), most used first. */
export function documentColors(ed: Editor, max = 40): string[] {
  const n = new Map<string, number>();
  const add = (c: string) => n.set(c.toLowerCase(), (n.get(c.toLowerCase()) ?? 0) + 1);
  for (const node of Object.values(ed.store.doc.nodes)) for (const p of [node.style.fill, node.style.stroke]) {
    if (p.type === 'solid') add(p.color);
    else if (p.type === 'linear' || p.type === 'radial') p.stops.forEach((s) => add(s.color));
  }
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, max);
}

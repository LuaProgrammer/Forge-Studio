// Boxes around layers, measured on what they draw: shapes and paths by their curves, so the box of a turned shape fits
// it exactly, and groups by the layers inside them.
import { subsBounds } from '@forge/motion/core/geometry/path';
import { P } from '@forge/motion/core/model/project';
import { evalLayer } from '@forge/motion/core/model/interp';
import { layerBounds, layerShape, layerWorld } from '@forge/motion/render/geometry';
import { S } from '../state/app-state';

export interface Rect { x: number; y: number; w: number; h: number }
const point = (m: DOMMatrix, x: number, y: number) => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x, q.y]; };

/** A layer's box in another space: `inv` takes composition space there (none: composition space itself). */
export function boxIn(L, inv?: DOMMatrix, t = S.t): Rect | null {
  if (L.type === 'sound') return null;   // a sound has no place on the canvas
  if (L.type === 'null') {
    const kids = P.layers.filter((l) => l.parent === L.id && l.visible);
    const bs = kids.map((k) => boxIn(k, inv, t)).filter(Boolean) as Rect[];
    if (bs.length) return join(bs);
  }
  const ev = evalLayer(L, t), w = layerWorld(L, t, ev), m = inv ? inv.multiply(w) : w, subs = L.type === 'shape' || L.type === 'path' ? layerShape(L, ev) : null;
  if (subs?.some((s) => s.p.length)) {
    const lin = (x: number, y: number) => [m.a * x + m.c * y, m.b * x + m.d * y];
    const b = subsBounds(subs.map((s) => ({ c: s.c, p: s.p.map((v) => { const a = point(m, v[0], v[1]), i = lin(v[2], v[3]), o = lin(v[4], v[5]); return [a[0], a[1], i[0], i[1], o[0], o[1]]; }) })));
    if (Number.isFinite(b.x + b.y + b.w + b.h)) return b;
  }
  const b = layerBounds(L, ev), q = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([x, y]) => point(m, x, y));
  const xs = q.map((p) => p[0]), ys = q.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys);
  return Number.isFinite(x + y) ? { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y } : null;
}
export function join(bs: Rect[]): Rect {
  const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y };
}
/* world-space axis-aligned box of a layer */
export function worldBox(L, t = S.t) {
  const ev = evalLayer(L, t), m = layerWorld(L, t, ev), b = boxIn(L, undefined, t) ?? { x: m.e, y: m.f, w: 0, h: 0 };
  const x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ev, m };
}

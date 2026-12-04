import { evalLayer } from '../core/model/interp';
import { layerBounds, layerWorld } from '../render/geometry';
import { S } from '../state/app-state';

/* world-space axis-aligned box of a layer */
export function worldBox(L, t = S.t) {
  const ev = evalLayer(L, t), m = layerWorld(L, t, ev), b = layerBounds(L, ev); let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [px, py] of [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]]) { const q = m.transformPoint(new DOMPoint(px, py)); x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  return { x0, y0, x1, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, ev, m };
}

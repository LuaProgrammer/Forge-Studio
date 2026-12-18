import { pathTo2D } from '@forge/motion/core/geometry/path';
import { effAlive, effLocked, effVisible } from '@forge/motion/core/groups';
import { fillsOf, strokesOf } from '@forge/motion/core/model/paints';
import { evalLayer } from '@forge/motion/core/model/interp';
import { P } from '@forge/motion/core/model/project';
import { layerBounds, layerShape, layerWorld } from '@forge/motion/render/geometry';
import { paintVisible } from '@forge/motion/render/paint';


/* hit testing in comp coordinates */
export function hitLayer(pt, t, ctxHit) {
  for (const L of P.layers) {
    if (L.type === 'null' || L.type === 'sound' || effLocked(L) || !effVisible(L) || !effAlive(L, t)) continue;
    if (hitTestLayer(L, pt, t, ctxHit)) return L;
  }
  return null;
}
export function hitTestLayer(L, pt, t, ctxHit, tol = 4) {
  const ev = evalLayer(L, t), m = layerWorld(L, t, ev), inv = m.inverse(), q = inv.transformPoint(new DOMPoint(pt[0], pt[1]));
  if (L.type === 'image' || L.type === 'model' || L.type === 'text' || L.type === 'null' || L.type === 'particles') { const b = layerBounds(L, ev); return q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h; }
  const subs = layerShape(L, ev); if (!subs) return false;
  ctxHit.setTransform(1, 0, 0, 1, 0, 0);
  const sc = Math.max(1e-6, Math.hypot(m.a, m.b));
  const closed = subs.filter(s => s.c);
  if (closed.length && fillsOf(L, ev).some(f => paintVisible(f.paint)) && ctxHit.isPointInPath(pathTo2D(closed), q.x, q.y)) return true;
  const width = Math.max(0, ev.strokeWidth || 0, ...strokesOf(L, ev).map(s => s.width * (s.align === 'outside' ? 2 : 1)));
  ctxHit.lineWidth = width + tol * 2 / sc;
  return ctxHit.isPointInStroke(pathTo2D(subs), q.x, q.y);
}

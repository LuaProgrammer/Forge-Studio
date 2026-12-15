// Fitting gradients to an object. A gradient's points are kept in the object's own (local) space, so a gradient laid
// in one box looks wrong in another: a new shape given the "current" gradient got it at the size of the box it was
// picked in, and stayed that way until it was applied again. These helpers move a gradient from one box to another
// (same relative placement), and fit a whole style when a new object has its final size.
import type { Paint, Style } from '../model/types';

export interface FitBox { x: number; y: number; w: number; h: number }
/** The boxes a style's gradients were laid in (the main fill / stroke, and the extra ones over them). */
export interface FitBoxes { fill?: FitBox; stroke?: FitBox }

/** The box a gradient is laid in when none is known (what the fill pop-up uses with nothing selected). */
export const DEFAULT_FIT_BOX: FitBox = { x: 0, y: 0, w: 100, h: 100 };

/** Move a gradient made for box `a` into box `b` (same relative placement). Other paints are returned as they are. */
export function refitPaint(p: Paint, a: FitBox, b: FitBox): Paint {
  const X = (x: number) => b.x + ((x - a.x) / (a.w || 1)) * b.w, Y = (y: number) => b.y + ((y - a.y) / (a.h || 1)) * b.h;
  const sc = Math.max(b.w / (a.w || 1), b.h / (a.h || 1));
  if (p.type === 'linear') return { ...p, x1: X(p.x1), y1: Y(p.y1), x2: X(p.x2), y2: Y(p.y2), ...(p.pts ? { pts: p.pts.map((q) => ({ ...q, x: X(q.x), y: Y(q.y), ...(q.r !== undefined ? { r: q.r * sc } : {}) })) } : {}), ...(p.layers ? { layers: p.layers.map((L) => ({ ...L, x1: X(L.x1), y1: Y(L.y1), x2: X(L.x2), y2: Y(L.y2) })) } : {}) };
  if (p.type === 'radial') return { ...p, cx: X(p.cx), cy: Y(p.cy), fx: X(p.fx), fy: Y(p.fy), r: p.r * sc };
  return p;
}

const same = (a: FitBox, b: FitBox) => Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6;
const isGrad = (p: Paint) => p.type === 'linear' || p.type === 'radial';

/** Does the style have a gradient that needs fitting? */
export const hasGradient = (st: Style) => isGrad(st.fill) || isGrad(st.stroke) || !!st.fills?.some((f) => isGrad(f.paint)) || !!st.strokes?.some((f) => isGrad(f.paint));

/**
 * The style with its gradients moved from the boxes in `from` (default: the usual one) into `to`: the main fill and
 * stroke and every extra one. Returns the same style when nothing needs to move.
 */
export function refitStyle(st: Style, from: FitBoxes, to: FitBox): Style {
  const f = from.fill ?? DEFAULT_FIT_BOX, s = from.stroke ?? DEFAULT_FIT_BOX;
  const go = (p: Paint, a: FitBox): Paint => (isGrad(p) && !same(a, to) ? refitPaint(p, a, to) : p);
  const out: Style = { ...st, fill: go(st.fill, f), stroke: go(st.stroke, s) };
  if (st.fills) out.fills = st.fills.map((x) => ({ ...x, paint: go(x.paint, f) }));
  if (st.strokes) out.strokes = st.strokes.map((x) => ({ ...x, paint: go(x.paint, s) }));
  return out;
}

/* ================= the box shapes =================
   VectorForge's Shapes tool shapes (vforge/core/geometry/shapes.ts, unchanged) and MotionForge's own, all drawn the
   same way: a recipe that fills a box of the layer's Size, with settings that can be keyframed. */
import { SHAPES } from '../../vforge/core/geometry/shapes';
import { arcAnchors, pathBounds } from '../../vforge/core/geometry/path';
import type { Anchor, PathData } from '../../vforge/core/model/types';

export interface BoxParam { key: string; label: string; def: number; min: number; max: number; step?: number; suffix?: string; title?: string; toggle?: boolean }
export interface BoxShape { name: string; params: BoxParam[]; build: (w: number, h: number, p: Record<string, number>) => PathData; aspect?: (p: Record<string, number>) => number }

const A = (x: number, y: number, r = 0): Anchor => (r > 0 ? { x, y, ix: x, iy: y, ox: x, oy: y, r, cs: 'round' } : { x, y, ix: x, iy: y, ox: x, oy: y });
/** A smooth or cornered anchor with absolute handles. */
const B = (x: number, y: number, ix: number, iy: number, ox: number, oy: number): Anchor => ({ x, y, ix, iy, ox, oy });
const poly = (pts: [number, number][], r = 0): PathData => [{ closed: true, nodes: pts.map(([x, y]) => A(x, y, r)) }];
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Stretch a path drawn in any units so it fills the box exactly. */
function fit(d: PathData, w: number, h: number): PathData {
  const b = pathBounds(d); if (!b || b.w <= 0 || b.h <= 0) return d;
  const sx = w / b.w, sy = h / b.h;
  return d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a, x: (a.x - b.x) * sx, y: (a.y - b.y) * sy, ix: (a.ix - b.x) * sx, iy: (a.iy - b.y) * sy, ox: (a.ox - b.x) * sx, oy: (a.oy - b.y) * sy })) }));
}
/** Join circle arcs end to start into one closed outline (shared points become one corner). */
function joinArcs(parts: Anchor[][]): PathData {
  const nodes: Anchor[] = [];
  for (const part of parts) {
    const last = nodes[nodes.length - 1], f = part[0];
    if (last && Math.hypot(last.x - f.x, last.y - f.y) < 1e-6) { last.ox = f.ox; last.oy = f.oy; last.smooth = false; nodes.push(...part.slice(1)); } else nodes.push(...part);
  }
  const first = nodes[0], last = nodes[nodes.length - 1];
  if (nodes.length > 1 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) { first.ix = last.ix; first.iy = last.iy; first.smooth = false; nodes.pop(); }
  return [{ closed: true, nodes }];
}
const reversed = (nodes: Anchor[]) => [...nodes].reverse().map((a) => ({ ...a, ix: a.ox, iy: a.oy, ox: a.ix, oy: a.iy }));
/** A box with rounded corners, clockwise (a hole when reversed). */
function box(x: number, y: number, w: number, h: number, r: number): Anchor[] { return [A(x, y, r), A(x + w, y, r), A(x + w, y + h, r), A(x, y + h, r)]; }
const ROUND: BoxParam = { key: 'round', label: 'Corners', def: 0, min: 0, max: 1000, suffix: 'px' };

const OWN: Record<string, BoxShape> = {
  parallelogram: {
    name: 'Parallelogram', params: [{ key: 'slant', label: 'Slant', def: 25, min: -90, max: 90, suffix: '%', title: 'How far the top leans, as a part of the width' }, ROUND],
    build: (w, h, p) => { const s = (w * Math.abs(p.slant)) / 100; return p.slant >= 0 ? poly([[s, 0], [w, 0], [w - s, h], [0, h]], p.round) : poly([[0, 0], [w - s, 0], [w, h], [s, h]], p.round); },
  },
  trapezoid: {
    name: 'Trapezoid', params: [{ key: 'top', label: 'Top width', def: 60, min: 0, max: 100, suffix: '%' }, { key: 'lean', label: 'Top at', def: 50, min: 0, max: 100, suffix: '%', title: '50 %: symmetrical' }, ROUND],
    build: (w, h, p) => { const t = (w * p.top) / 100, x = ((w - t) * p.lean) / 100; return t < 0.01 ? poly([[x, 0], [w, h], [0, h]], p.round) : poly([[x, 0], [x + t, 0], [w, h], [0, h]], p.round); },
  },
  chevron: {
    name: 'Chevron', params: [{ key: 'point', label: 'Point', def: 40, min: 1, max: 90, suffix: '%', title: 'How long the tip is' }, { key: 'tail', label: 'Tail cut', def: 100, min: 0, max: 100, suffix: '%', title: '100 %: the tail matches the tip (a chevron); 0 %: a flat tail (a tag)' }, ROUND],
    build: (w, h, p) => { const t = (w * p.point) / 100, n = (t * p.tail) / 100; return poly([[0, 0], [w - t, 0], [w, h / 2], [w - t, h], [0, h], ...(n > 0.01 ? [[n, h / 2] as [number, number]] : [])], p.round); },
  },
  tick: {
    name: 'Check mark', params: [{ key: 'thick', label: 'Thickness', def: 28, min: 5, max: 60, suffix: '%' }, ROUND],
    build: (_w, _h, p) => {
      const t = p.thick / 100;
      return fit(poly([[0, 0.55], [t * 0.75, 0.55 - t * 0.75], [0.38, 0.93 - t * 0.75], [1 - t * 0.75, 0.07], [1, 0.07 + t * 0.75], [0.38, 0.69 + t * 0.75]], 0).map((sp) => ({ ...sp, nodes: sp.nodes.map((a) => A(a.x, a.y, p.round)) })), _w, _h);
    },
  },
  frame: {
    name: 'Frame', params: [{ key: 'thick', label: 'Thickness', def: 14, min: 1, max: 50, suffix: '%', title: 'Border thickness as a part of the shorter side' }, ROUND],
    build: (w, h, p) => {
      const t = (Math.min(w, h) * p.thick) / 100, r = Math.min(p.round, w / 2, h / 2);
      const out: PathData = [{ closed: true, nodes: box(0, 0, w, h, r) }];
      if (w - 2 * t > 0.5 && h - 2 * t > 0.5) out.push({ closed: true, nodes: reversed(box(t, t, w - 2 * t, h - 2 * t, Math.max(0, r - t))) });
      return out;
    },
  },
  squircle: {
    name: 'Squircle', params: [{ key: 'square', label: 'Squareness', def: 70, min: 0, max: 100, suffix: '%', title: '0 %: an ellipse · 100 %: nearly a box' }],
    build: (w, h, p) => {
      const k = 0.5523 + (0.995 - 0.5523) * clamp(p.square, 0, 100) / 100, a = w / 2, b = h / 2;
      return [{ closed: true, nodes: [B(a, 0, a - a * k, 0, a + a * k, 0), B(w, b, w, b - b * k, w, b + b * k), B(a, h, a + a * k, h, a - a * k, h), B(0, b, 0, b + b * k, 0, b - b * k)].map((n) => ({ ...n, smooth: true })) }];
    },
  },
  droplet: {
    name: 'Droplet', params: [{ key: 'tip', label: 'Tip height', def: 60, min: 10, max: 200, suffix: '%', title: 'How far the point stands above the round part' }, { key: 'neck', label: 'Neck', def: 50, min: 0, max: 100, suffix: '%', title: '0 %: straight sides · more: sides curving into the point' }],
    build: (w, h, p) => {
      // A unit circle with a point above it; the sides leave the circle on its tangents.
      const d = 1 + p.tip / 100, a = Math.acos(1 / d), a0 = -Math.PI / 2 + a, a1 = Math.PI * 1.5 - a;
      const arc = arcAnchors(0, 0, 1, a0, a1), top: Anchor = A(0, -d);
      const f = arc[0], l = arc[arc.length - 1], n = (p.neck / 100) * 0.5;
      const mix = (u: Anchor, v: { x: number; y: number }, t: number) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
      const c1 = mix(l, top, 0.4), c2 = mix(f, top, 0.4);
      l.ox = c1.x; l.oy = c1.y; f.ix = c2.x; f.iy = c2.y;
      top.ix = top.x - n * 0.12; top.iy = top.y + n; top.ox = top.x + n * 0.12; top.oy = top.y + n;
      return fit([{ closed: true, nodes: [top, ...arc] }], w, h);
    },
  },
  cloud: {
    name: 'Cloud', params: [{ key: 'puffs', label: 'Puffs', def: 7, min: 3, max: 24, step: 1 }, { key: 'puff', label: 'Puffiness', def: 60, min: 5, max: 100, suffix: '%' }],
    build: (w, h, p) => {
      const n = Math.max(3, Math.round(p.puffs)), bulge = 0.15 + (p.puff / 100) * 0.85;
      const at = (i: number) => { const a = -Math.PI / 2 + (i * Math.PI * 2) / n + Math.PI / n; return { x: Math.cos(a), y: Math.sin(a) * 0.65 }; };
      const nodes: Anchor[] = [];
      for (let i = 0; i < n; i++) {
        const P0 = at(i), P1 = at(i + 1), dx = P1.x - P0.x, dy = P1.y - P0.y, L = Math.hypot(dx, dy) || 1;
        const ox = (dy / L) * L * bulge * 0.75, oy = (-dx / L) * L * bulge * 0.75;
        if (!nodes.length) nodes.push(A(P0.x, P0.y));
        const from = nodes[nodes.length - 1];
        from.ox = P0.x + ox; from.oy = P0.y + oy;
        if (i < n - 1) nodes.push(B(P1.x, P1.y, P1.x + ox, P1.y + oy, P1.x, P1.y)); else { nodes[0].ix = P1.x + ox; nodes[0].iy = P1.y + oy; }
      }
      return fit([{ closed: true, nodes }], w, h);
    },
  },
  bolt: {
    name: 'Lightning', params: [{ key: 'thick', label: 'Thickness', def: 50, min: 10, max: 100, suffix: '%' }, ROUND],
    build: (w, h, p) => {
      const t = (p.thick - 50) / 100 * 0.3;
      return fit(poly([[0.55 - t, 0], [0.92 + t, 0], [0.62 + t, 0.36], [0.88 + t, 0.36], [0.18, 1], [0.4 - t, 0.56], [0.12 - t, 0.56]], p.round), w, h);
    },
  },
  shield: {
    name: 'Shield', params: [{ key: 'shoulder', label: 'Side height', def: 45, min: 5, max: 90, suffix: '%', title: 'Where the sides start curving to the point' }, { key: 'belly', label: 'Belly', def: 60, min: 0, max: 100, suffix: '%' }, ROUND],
    build: (w, h, p) => {
      const y = (h * p.shoulder) / 100, k = p.belly / 100, r = p.round;
      const R = B(w, y, w, y, w, y + (h - y) * k), T = B(w / 2, h, w / 2 + (w / 2) * k * 0.8, h - (h - y) * 0.12, w / 2 - (w / 2) * k * 0.8, h - (h - y) * 0.12), L = B(0, y, 0, y + (h - y) * k, 0, y);
      return [{ closed: true, nodes: [A(0, 0, r), A(w, 0, r), R, T, L] }];
    },
  },
  flower: {
    name: 'Flower', params: [{ key: 'petals', label: 'Petals', def: 6, min: 3, max: 48, step: 1 }, { key: 'center', label: 'Center', def: 45, min: 5, max: 95, suffix: '%', title: 'Where the petals start, as a part of the radius' }, { key: 'width', label: 'Petal width', def: 70, min: 5, max: 160, suffix: '%' }],
    build: (w, h, p) => {
      const n = Math.max(3, Math.round(p.petals)), r0 = p.center / 100, step = (Math.PI * 2) / n, bow = (p.width / 100) * step * 0.75;
      const at = (r: number, a: number) => ({ x: Math.cos(a) * r, y: Math.sin(a) * r });
      const nodes: Anchor[] = [];
      for (let i = 0; i < n; i++) {
        const a = -Math.PI / 2 + (i - 0.5) * step, c = a + step / 2;
        // From the gap before the petal, out to its tip and back to the gap after it.
        const g = at(r0, a), tip = at(1, c), ga = at(r0 + (1 - r0) * 0.9, a + step / 2 - bow), gb = at(r0 + (1 - r0) * 0.9, a + step / 2 + bow);
        if (!nodes.length) nodes.push(A(g.x, g.y));
        const from = nodes[nodes.length - 1]; from.ox = ga.x; from.oy = ga.y;
        const t = { x: -Math.sin(c), y: Math.cos(c) }, tw = bow * 0.55;
        nodes.push(B(tip.x, tip.y, tip.x - t.x * tw, tip.y - t.y * tw, tip.x + t.x * tw, tip.y + t.y * tw));
        const next = at(r0, a + step);
        if (i < n - 1) nodes.push(B(next.x, next.y, gb.x, gb.y, next.x, next.y)); else { nodes[0].ix = gb.x; nodes[0].iy = gb.y; }
      }
      return fit([{ closed: true, nodes }], w, h);
    },
  },
  pin: {
    name: 'Map pin', params: [{ key: 'tail', label: 'Tail', def: 90, min: 10, max: 250, suffix: '%', title: 'How far the point reaches below the head' }, { key: 'hole', label: 'Hole', def: 40, min: 0, max: 85, suffix: '%' }],
    build: (w, h, p) => {
      const d = 1 + p.tail / 100, a = Math.acos(1 / d), a0 = Math.PI / 2 + a, a1 = Math.PI * 2.5 - a;
      const head = arcAnchors(0, 0, 1, a0, a1);
      const out = joinArcs([[A(0, d)], head, [A(0, d)]]);
      if (p.hole > 0) { const k = p.hole / 100; out.push({ closed: true, nodes: joinArcs([arcAnchors(0, 0, k, Math.PI * 2, 0)])[0].nodes }); }
      return fit(out, w, h);
    },
  },
};

/** Every box shape: VectorForge's, then MotionForge's own. */
export const BOX_SHAPES: Record<string, BoxShape> = { ...(SHAPES as unknown as Record<string, BoxShape>), ...OWN };
/** The layer property that holds one setting of a shape kind. */
export const boxProp = (kind: string, key: string) => `sh_${kind}_${key}`;

/** Does this kind take a corner radius (its own “Corners” setting)? */
export const roundable = (kind: string) => !!BOX_SHAPES[kind]?.params.some((p) => p.key === 'round');
/** The kind's settings from a layer's values. */
export function boxParams(kind: string, ev: Record<string, any>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const q of BOX_SHAPES[kind]?.params || []) { const v = q.key === 'round' ? ev.radius : ev[boxProp(kind, q.key)]; out[q.key] = clamp(Number.isFinite(v) ? v : q.def, q.min, q.max); }
  return out;
}
/** The shape's natural width ÷ height (what Ctrl+drag keeps). */
export const boxAspect = (kind: string) => { const s = BOX_SHAPES[kind]; return s?.aspect ? s.aspect(boxParams(kind, {})) : 1; };

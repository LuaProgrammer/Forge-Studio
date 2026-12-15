// Text as outlines: the letters drawn big on a canvas, their edges traced (the Rust engine's `mask_rings`) and fitted
// back to curves. Used where text has to be geometry — an envelope warp on text, Object to Path — since the browser
// gives no glyph outlines. Rich text letters keep their own weight, slant and underline; colors don't apply to outlines.
import type { PathData, SubPath, TextNode } from '../model/types';
import { textGlyphs, type TextGlyphs } from './textglyphs';
import { engine } from './boolean';
import { maskRings } from './maskrings';
import { densify, fitRing } from './fit';
import { apply, multiply, type Mat, type Vec } from '../math/matrix';
import { canvasTextSettings, runOutline } from './typeset';

const cache = new Map<string, PathData>();

/** One traced pixel-edge ring (a staircase) as a smooth outline in the same pixel units; null when it is a speck. */
export function letterRing(ring: Vec[]): SubPath | null {
  const e = engine();
  // The staircase's corners, then the midpoints of its edges (no jaggies), simplified and fitted.
  const corners: Vec[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[(i - 1 + ring.length) % ring.length], b = ring[i], q = ring[(i + 1) % ring.length];
    if ((b.x - a.x) * (q.y - b.y) - (b.y - a.y) * (q.x - b.x) !== 0) corners.push(b);
  }
  if (corners.length < 3) return null;
  // A staircase never has two long edges in a row, so a corner between two is a real one (a stem's end, say) and
  // is kept: going from midpoint to midpoint there would cut straight across the letter.
  const long = (a: Vec, b: Vec) => Math.hypot(b.x - a.x, b.y - a.y) > 2.5;
  const trace = corners.flatMap((p, i) => {
    const prev = corners[(i - 1 + corners.length) % corners.length], q = corners[(i + 1) % corners.length];
    const mid = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    return long(prev, p) && long(p, q) ? [p, mid] : [mid];
  });
  const simple = e.simplify(trace, 0.6);
  if (simple.length < 3) return null;
  // Points along the straight edges keep the curve fit from bowing them.
  return fitRing(densify(simple, true, 6), true, 0.6, 40);
}

export function textOutlines(t: TextNode, g: TextGlyphs = textGlyphs(null, t)): PathData {
  const key = JSON.stringify([t.text, t.runs, t.fontFamily, t.fontSize, t.fontWeight, t.fontStyle, t.letterSpacing, t.lineHeight, t.align, t.boxWidth, t.ot, t.axes, t.caps, t.kerning, t.wordSpacing, g.runs.some((r) => r.shaped),
    g.placed ? g.runs.map((r) => r.m!.map((v) => Math.round(v * 1000))) : 0, t.inShape ? g.runs.map((r) => [r.text, Math.round(r.x * 100), Math.round(r.y * 100)]) : 0, g.runs.map((r) => (r.color ?? '') + r.text)]);
  const hit = cache.get(key);
  if (hit) return hit;
  // Shaped text has its real outlines: no tracing.
  if (g.runs.length && g.runs.every((r) => !r.text || r.shaped)) {
    const out: PathData = [];
    for (const r of g.runs) {
      if (!r.shaped) { if (r.under) out.push(rectSub(r.under, r.m)); continue; }
      for (const sp of runOutline(r.shaped.sh, r.shaped.x, r.shaped.y)) out.push(r.m ? mapSub(sp, r.m) : sp);
      if (r.under) out.push(rectSub(r.under, r.m));
    }
    if (cache.size > 256) cache.clear();
    cache.set(key, out);
    return out;
  }
  const L = g.box, pad = t.fontSize * 0.5;
  // About 160 px per letter height: smooth curves after fitting, and never past 4096 px a side.
  let S = Math.max(0.25, Math.min(40, 160 / Math.max(1, t.fontSize)));
  S = Math.min(S, 4096 / (L.w + pad * 2), 4096 / (L.h + pad * 2));
  const W = Math.max(1, Math.ceil((L.w + pad * 2) * S)), H = Math.max(1, Math.ceil((L.h + pad * 2) * S));
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!ctx) return [];
  const base: Mat = [S, 0, 0, S, (pad - L.x) * S, (pad - L.y) * S];
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = g.align;
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${g.letterSpacing}px`;
  canvasTextSettings(ctx as unknown as Record<string, string>, t);
  for (const r of g.runs) {
    ctx.setTransform(...(r.m ? multiply(base, r.m) : base));
    ctx.font = r.font;
    if (r.text) ctx.fillText(r.text, r.x, r.y);
    if (r.under) ctx.fillRect(r.under.x, r.under.y, r.under.w, r.under.h);
  }
  const px = ctx.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  const out: PathData = [], k = 1 / S;
  // Back to the text's own coordinates.
  const mx = (x: number) => x * k - pad + L.x, my = (y: number) => y * k - pad + L.y;
  for (const ring of maskRings(mask, W, H)) {
    const sp = letterRing(ring);
    if (sp) out.push({ closed: true, nodes: sp.nodes.map((a) => ({ ...a, x: mx(a.x), y: my(a.y), ix: mx(a.ix), iy: my(a.iy), ox: mx(a.ox), oy: my(a.oy) })) });
  }
  if (cache.size > 256) cache.clear();
  cache.set(key, out);
  return out;
}

function mapSub(sp: SubPath, m: Mat): SubPath {
  return { closed: sp.closed, nodes: sp.nodes.map((a) => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) };
}
function rectSub(u: { x: number; y: number; w: number; h: number }, m?: Mat): SubPath {
  const pt = (x: number, y: number) => ({ x, y, ix: x, iy: y, ox: x, oy: y });
  const sp: SubPath = { closed: true, nodes: [pt(u.x, u.y), pt(u.x + u.w, u.y), pt(u.x + u.w, u.y + u.h), pt(u.x, u.y + u.h)] };
  return m ? mapSub(sp, m) : sp;
}

// Text as outlines: the letters drawn big on a canvas, their edges traced (the Rust engine's `mask_rings`) and fitted
// back to curves. Used where text has to be geometry — an envelope warp on text, Object to Path — since the browser
// gives no glyph outlines. Rich text letters keep their own weight and slant; colors don't apply to outlines.
import type { PathData, TextNode } from '../model/types';
import { fontString, pieceWidth, textBaseline, textLayout } from './compute';
import { hasRuns, pieceFont, styledLines } from './richtext';
import { engine } from './boolean';
import { maskRings } from './maskrings';
import { fitRing } from './fit';
import type { Vec } from '../math/matrix';

const cache = new Map<string, PathData>();

export function textOutlines(t: TextNode): PathData {
  const key = JSON.stringify([t.text, t.runs, t.fontFamily, t.fontSize, t.fontWeight, t.fontStyle, t.letterSpacing, t.lineHeight, t.align, t.boxWidth]);
  const hit = cache.get(key);
  if (hit) return hit;
  const L = textLayout(t), pad = t.fontSize * 0.5;
  // About 160 px per letter height: smooth curves after fitting, and never past 4096 px a side.
  let S = Math.max(0.25, Math.min(40, 160 / Math.max(1, t.fontSize)));
  S = Math.min(S, 4096 / (L.width + pad * 2), 4096 / (L.height + pad * 2));
  const W = Math.max(1, Math.ceil((L.width + pad * 2) * S)), H = Math.max(1, Math.ceil((L.height + pad * 2) * S));
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
  const ctx = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | null;
  if (!ctx) return [];
  ctx.setTransform(S, 0, 0, S, pad * S, pad * S);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) (ctx as unknown as { letterSpacing: string }).letterSpacing = `${t.letterSpacing}px`;
  const ax = t.align === 'middle' ? L.width / 2 : t.align === 'end' ? L.width : 0;
  if (hasRuns(t)) {
    ctx.textAlign = 'left';
    styledLines(t).forEach((pieces, i) => {
      let x = t.align === 'middle' ? ax - L.widths[i] / 2 : t.align === 'end' ? ax - L.widths[i] : 0;
      for (const p of pieces) { ctx.font = pieceFont(t, p.cs); ctx.fillText(p.text, x, textBaseline(t, i)); x += pieceWidth(t, p); }
    });
  } else {
    ctx.font = fontString(t);
    ctx.textAlign = t.align === 'middle' ? 'center' : t.align === 'end' ? 'right' : 'left';
    L.lines.forEach((line, i) => ctx.fillText(line, ax, textBaseline(t, i)));
  }
  const px = ctx.getImageData(0, 0, W, H).data, mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  const e = engine(), out: PathData = [];
  for (const ring of maskRings(mask, W, H)) {
    // The staircase's corners, then the midpoints of its edges (no jaggies), simplified and fitted.
    const corners: Vec[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[(i - 1 + ring.length) % ring.length], b = ring[i], q = ring[(i + 1) % ring.length];
      if ((b.x - a.x) * (q.y - b.y) - (b.y - a.y) * (q.x - b.x) !== 0) corners.push(b);
    }
    if (corners.length < 3) continue;
    const mids = corners.map((p, i) => { const q = corners[(i + 1) % corners.length]; return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; });
    const simple = e.simplify(mids, 0.45);
    if (simple.length < 3) continue;
    const sp = fitRing(simple, true, 0.6, 45);
    // Back to the text's own coordinates.
    const k = 1 / S, m = (x: number) => x * k - pad;
    out.push({ closed: true, nodes: sp.nodes.map((a) => ({ ...a, x: m(a.x), y: m(a.y), ix: m(a.ix), iy: m(a.iy), ox: m(a.ox), oy: m(a.oy) })) });
  }
  if (cache.size > 64) cache.clear();
  cache.set(key, out);
  return out;
}

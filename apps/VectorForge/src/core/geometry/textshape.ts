// Text inside a shape (Inkscape's flowed text, SVG 2's shape-inside; Illustrator's Area Type): the text fills the
// inside of another object (a shape, a path or a group of them) line by line, each line broken into the spans where
// the shape is wide enough. The shape stays its own object and the text follows it live; words that don't fit are
// not shown (the text overflows, like Inkscape's).
//
// Laid out in the text's own coordinates: the shape's outline is brought there through both objects' world matrices.
import { invert, multiply, type Mat, type Rect, type Vec } from '../math/matrix';
import type { Store } from '../model/store';
import type { TextNode, VNode } from '../model/types';
import { flattenPath } from './path';
import { engine } from './boolean';
import { geomKey, metaballOf, nodeGeometry } from './compute';
import { charStyles, pieceFont, sameStyle, type CharStyle, type TextPiece } from './richtext';
import { canvasTextSettings, casedText, runWidth, typeEpoch } from './typeset';

/** One line's span: the characters [a, b) at x (left edge of the letters), on a baseline. */
export interface ShapeSpan { a: number; b: number; x: number; y: number; w: number; pieces: TextPiece[] }
export interface ShapeTextLayout { spans: ShapeSpan[]; overflow: boolean; region: Rect; rings: Vec[][]; box: Rect }

/** Objects text can flow into: anything with an outline, or a group of them. */
export const canHoldText = (n: VNode | undefined): boolean => !!n && ['path', 'rect', 'ellipse', 'star', 'boolean', 'offset', 'group'].includes(n.type);

let mctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
const measurer = () => {
  if (mctx === undefined) mctx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d') : typeof document !== 'undefined' ? document.createElement('canvas').getContext('2d') : null;
  return mctx;
};

/** The holding object's region (closed outlines; a group's shapes melted together), in coordinates `M` takes it to. */
export function regionRings(store: Store, id: string, M: Mat): Vec[][] {
  const n = store.get(id);
  if (!n) return [];
  const e = engine();
  const own = (nid: string, m: Mat): Vec[][] => {
    const d = nodeGeometry(store, nid);
    if (!d?.length) return [];
    // Open paths are closed for the region (Inkscape does the same with shape-inside).
    return flattenPath(d, 0.2, m).map((r) => r.pts).filter((r) => r.length >= 3);
  };
  if (n.type === 'group' && !metaballOf(n)) {
    let acc: Vec[][] = [];
    const walk = (gid: string) => {
      const g = store.get(gid);
      for (const c of g && g.type === 'group' ? g.children : []) {
        const cn = store.get(c);
        if (!cn || cn.visible === false || cn.type === 'text' || cn.type === 'image') continue;
        if (cn.type === 'group' && !metaballOf(cn)) { walk(c); continue; }
        const rings = own(c, multiply(M, multiply(invert(store.worldMatrix(id)), store.worldMatrix(c))));
        if (rings.length) acc = e.boolean('union', acc, 0, e.normalize(rings, 1), 0);
      }
    };
    walk(id);
    return acc;
  }
  const rule = n.style?.fillRule === 'nonzero' ? 0 : 1;
  return e.normalize(own(id, M), rule);
}

/** Where a horizontal line crosses the rings: the inside spans, left to right (even-odd). */
function scan(rings: Vec[][], y: number): [number, number][] {
  const xs: number[] = [];
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > y) !== (b.y > y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
  }
  xs.sort((p, q) => p - q);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] > xs[i]) out.push([xs[i], xs[i + 1]]);
  return out;
}
/** Spans inside the shape all the way from y0 to y1 (the line's height). */
function bandSpans(rings: Vec[][], y0: number, y1: number): [number, number][] {
  let acc: [number, number][] | null = null;
  for (let k = 0; k <= 4; k++) {
    const s = scan(rings, y0 + ((y1 - y0) * (0.02 + 0.96 * k / 4)));
    if (!acc) { acc = s; continue; }
    const next: [number, number][] = [];
    for (const [a0, a1] of acc) for (const [b0, b1] of s) { const lo = Math.max(a0, b0), hi = Math.min(a1, b1); if (hi > lo) next.push([lo, hi]); }
    acc = next;
    if (!acc.length) break;
  }
  return acc ?? [];
}

const cache = new WeakMap<TextNode, { key: string; lay: ShapeTextLayout | null }>();
function keyOf(store: Store, t: TextNode): string {
  const ref = t.inShape!.ref, f = (m: Mat) => m.map((v) => v.toFixed(4)).join(',');
  const deep = (id: string): string => { const n = store.get(id); if (!n) return 'x'; return `${geomKey(store, id)}@${f(store.worldMatrix(id))}${n.visible === false ? 'h' : ''}${'children' in n && n.type === 'group' ? `[${n.children.map(deep).join(';')}]` : ''}`; };
  return JSON.stringify([typeEpoch, t.text, t.runs, t.caps, t.ot, t.axes, t.kerning, t.wordSpacing, t.fontFamily, t.fontSize, t.fontWeight, t.fontStyle, t.letterSpacing, t.lineHeight, t.align, t.inShape, deep(ref), f(store.worldMatrix(t.id))]);
}

/** The text's layout inside its shape (null when the shape is gone or has no inside). */
export function shapeTextLayout(store: Store, t: TextNode): ShapeTextLayout | null {
  if (!t.inShape) return null;
  const key = keyOf(store, t), hit = cache.get(t);
  if (hit && hit.key === key) return hit.lay;
  const lay = layout(store, t);
  cache.set(t, { key, lay });
  return lay;
}

function layout(store: Store, t: TextNode): ShapeTextLayout | null {
  const sh = t.inShape!, ref = store.get(sh.ref);
  if (!ref || ref.id === t.id) return null;
  const M = multiply(invert(store.worldMatrix(t.id)), store.worldMatrix(sh.ref));
  let rings = regionRings(store, sh.ref, M);
  if (sh.padding > 0 && rings.length) rings = engine().offset(rings, 1, -sh.padding);
  rings = rings.filter((r) => r.length >= 3);
  if (!rings.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  const region = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };

  const text = casedText(t), cs = charStyles(t.text, t.runs), ctx = measurer();
  const width = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b;) {
      let j = i + 1;
      while (j < b && sameStyle(cs[j], cs[i])) j++;
      const piece = text.slice(i, j);
      if (ctx) { ctx.font = pieceFont(t, cs[i]); canvasTextSettings(ctx, t); w += runWidth(t, piece, ctx.font, () => ctx.measureText(piece).width); } else w += piece.length * t.fontSize * 0.55;
      w += piece.length * t.letterSpacing;
      i = j;
    }
    return w - (b > a ? t.letterSpacing : 0);
  };
  const pieces = (a: number, b: number): TextPiece[] => {
    const out: TextPiece[] = [];
    for (let i = a; i < b;) { let j = i + 1; while (j < b && sameStyle(cs[j], cs[i])) j++; out.push({ text: text.slice(i, j), cs: cs[i] as CharStyle }); i = j; }
    return out;
  };
  const LH = t.fontSize * t.lineHeight, base = t.fontSize * (0.8 + (t.lineHeight - 1) / 2);
  const minSpan = t.fontSize * 0.6;
  const spans: ShapeSpan[] = [];
  let pos = 0, band = 0, overflow = false;
  const isSpace = (c: string | undefined) => c === ' ' || c === '\t';
  // The end of the word starting at i (after any spaces).
  const wordEnd = (i: number) => { while (isSpace(text[i])) i++; while (i < text.length && !isSpace(text[i]) && text[i] !== '\n') i++; return i; };
  while (pos < text.length) {
    const top = y0 + band * LH;
    if (top + LH > y1 + 1e-6) { overflow = true; break; }
    if (text[pos] === '\n') { pos++; band++; continue; }
    const avail = bandSpans(rings, top, top + LH).filter(([a, b]) => b - a >= minSpan);
    for (const [sx0, sx1] of avail) {
      while (isSpace(text[pos])) pos++;
      if (pos >= text.length || text[pos] === '\n') break;
      const w = sx1 - sx0;
      let end = pos;
      for (;;) {
        const we = wordEnd(end);
        if (we === end || width(pos, we) > w) break;
        end = we;
        if (end >= text.length || text[end] === '\n') break;
      }
      if (end === pos) continue; // not even one word fits here: try the next span
      const cw = width(pos, end);
      const x = t.align === 'middle' ? sx0 + (w - cw) / 2 : t.align === 'end' ? sx1 - cw : sx0;
      spans.push({ a: pos, b: end, x, y: top + base, w: cw, pieces: pieces(pos, end) });
      pos = end;
      if (text[pos] === '\n') { pos++; break; }
    }
    band++;
    // Nothing left but spaces.
    if (!text.slice(pos).trim()) break;
  }
  let box: Rect;
  if (spans.length) {
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const s of spans) { bx0 = Math.min(bx0, s.x); bx1 = Math.max(bx1, s.x + s.w); by0 = Math.min(by0, s.y - base); by1 = Math.max(by1, s.y - base + LH); }
    box = { x: bx0, y: by0, w: Math.max(1, bx1 - bx0), h: by1 - by0 };
  } else box = { ...region };
  return { spans, overflow, region, rings, box };
}

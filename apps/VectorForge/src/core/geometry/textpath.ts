// Text along a path (Path › Text Along a Path): Inkscape's Put on Path, plus Illustrator's brackets, baseline offset,
// fit to the path's length and its five ways of laying the letters on the path.
//
// The path stays its own object; the text follows it live. Glyphs are laid out in the text's own coordinates: the
// path's outline is brought there through both objects' world matrices, flattened to a polyline, and every letter
// sits at its arc length between the start and end brackets (percent of the path's length). Flip runs the text the
// other way on the other side, like Inkscape's side="right".
import { apply, invert, multiply, type Mat, type Vec } from '../math/matrix';
import type { Store } from '../model/store';
import type { TextNode, TextOnPath, TextPathEffect } from '../model/types';
import { flattenPath, pathBounds } from './path';
import { fontString, measureText, nodeGeometry } from './compute';
import { charStyles, pieceFont, sameStyle, type CharStyle } from './richtext';
import { casedText } from './typeset';

export const TEXT_PATH_EFFECTS: [TextPathEffect, string, string][] = [
  ['rainbow', 'Rainbow', 'Letters turn with the path (the usual)'],
  ['skew', 'Skew', 'Letters stay upright and lean with the path'],
  ['ribbon', '3D Ribbon', 'Letters keep level tops and bottoms and twist with the path'],
  ['stair', 'Stair Step', 'Letters stay upright, each one standing on the path'],
  ['gravity', 'Gravity', 'Letters point away from the middle of the path'],
];

export const defaultTextOnPath = (ref: string): TextOnPath => ({ ref, start: 0, end: 100, flip: false, baseline: 0, fit: false, effect: 'rainbow' });

/** The path as a polyline in the text's coordinates, with arc lengths (reversed when flipped). */
export interface PathFrame { pts: Vec[]; cum: number[]; L: number; closed: boolean; center: Vec }

export function pathFrame(store: Store, t: TextNode, op: TextOnPath = t.onPath!): PathFrame | null {
  const p = store.get(op.ref);
  if (!p || p.id === t.id) return null;
  const d = nodeGeometry(store, op.ref);
  if (!d?.length) return null;
  const M: Mat = multiply(invert(store.worldMatrix(t.id)), store.worldMatrix(op.ref));
  const ring = flattenPath(d, 0.15, M)[0];
  if (!ring || ring.pts.length < 2) return null;
  let pts = ring.pts.slice();
  if (ring.closed) pts.push(pts[0]);
  if (op.flip) pts = pts.reverse();
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  const L = cum[cum.length - 1];
  if (L < 1e-6) return null;
  const b = pathBounds(d, M) ?? { x: 0, y: 0, w: 0, h: 0 };
  return { pts, cum, L, closed: ring.closed, center: { x: b.x + b.w / 2, y: b.y + b.h / 2 } };
}

/** Point and unit tangent at arc length s (clamped; wraps on closed paths). */
export function frameAt(f: PathFrame, s: number): { p: Vec; t: Vec } {
  if (f.closed) s = ((s % f.L) + f.L) % f.L;
  else s = Math.max(0, Math.min(f.L, s));
  let lo = 0, hi = f.cum.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (f.cum[mid] <= s) lo = mid; else hi = mid; }
  const a = f.pts[lo], b = f.pts[hi], seg = f.cum[hi] - f.cum[lo] || 1, u = (s - f.cum[lo]) / seg;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  return { p: { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u }, t: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
}

/** Arc length of the polyline point nearest to `q` (text coordinates). */
export function nearestArc(f: PathFrame, q: Vec): number {
  let best = Infinity, at = 0;
  for (let i = 1; i < f.pts.length; i++) {
    const a = f.pts[i - 1], b = f.pts[i], abx = b.x - a.x, aby = b.y - a.y, l2 = abx * abx + aby * aby || 1e-12;
    const u = Math.max(0, Math.min(1, ((q.x - a.x) * abx + (q.y - a.y) * aby) / l2));
    const d = Math.hypot(q.x - (a.x + abx * u), q.y - (a.y + aby * u));
    if (d < best) { best = d; at = f.cum[i - 1] + (f.cum[i] - f.cum[i - 1]) * u; }
  }
  return at;
}

/** One placed letter; `cs` is its own rich text style (core/geometry/richtext.ts) and `i` its index in `text`. */
export interface PlacedGlyph { ch: string; m: Mat; adv: number; i: number; cs: CharStyle }
export interface TextPathLayout { glyphs: PlacedGlyph[]; overflow: boolean; frame: PathFrame; startS: number; endS: number }

/** Lay the text along its path: one matrix per letter (glyph space: baseline at y 0, the letter from x 0 to its advance). */
export function textPathLayout(store: Store, t: TextNode): TextPathLayout | null {
  const op = t.onPath;
  if (!op) return null;
  const f = pathFrame(store, t, op);
  if (!f) return null;
  // Line breaks (with the spaces around them) become one space; each letter keeps its index for its rich text style.
  const src = casedText(t), styles = charStyles(t.text, t.runs), chars: string[] = [], idx: number[] = [];
  for (let i = 0; i < src.length; i++) {
    if (/\s/.test(src[i])) {
      let j = i; while (j < src.length && /\s/.test(src[j])) j++;
      if (src.slice(i, j).includes('\n')) { chars.push(' '); idx.push(i); i = j - 1; continue; }
    }
    chars.push(src[i]); idx.push(i);
  }
  const plain = fontString(t);
  // Advances with the font's kerning: differences of the widths of growing prefixes (started again where the style,
  // and so maybe the font, changes).
  const advs: number[] = [];
  let prev = 0, acc = '';
  chars.forEach((ch, k) => {
    const cs = styles[idx[k]] ?? {};
    if (k && !sameStyle(cs, styles[idx[k - 1]] ?? {})) { acc = ''; prev = 0; }
    acc += ch;
    const w = measureText(acc, cs.bold !== undefined || cs.italic !== undefined ? pieceFont(t, cs) : plain, t.fontSize, t);
    advs.push(w - prev + t.letterSpacing); prev = w;
  });
  const total = advs.reduce((a, b) => a + b, 0) - (chars.length ? t.letterSpacing : 0);
  const s0 = (Math.max(0, Math.min(100, op.start)) / 100) * f.L, s1 = (Math.max(0, Math.min(100, op.end)) / 100) * f.L;
  // A closed outline with its end bracket at 100%: the text goes on round past the seam, a whole lap from the start
  // (clicking a shape's outline with the Text tool starts the text where you click).
  const wrap = f.closed && op.end >= 100 && op.start > 0 && op.start < 100;
  const startS = wrap ? s0 : Math.min(s0, s1), endS = wrap ? s0 + f.L : Math.max(s0, s1), room = endS - startS;
  let extra = 0, from: number;
  if (op.fit && chars.length > 1) { extra = (room - total) / (chars.length - 1); from = startS; }
  else from = t.align === 'middle' ? (startS + endS) / 2 - total / 2 : t.align === 'end' ? endS - total : startS;
  const glyphs: PlacedGlyph[] = [];
  let x = from, overflow = false;
  chars.forEach((ch, k) => {
    const adv = advs[k];
    const mid = x + adv / 2;
    x += adv + extra;
    if (mid < startS - 1e-6 || mid > endS + 1e-6 || (!f.closed && (mid < 0 || mid > f.L))) { if (ch.trim()) overflow = true; return; }
    const { p, t: tg } = frameAt(f, mid);
    const up = { x: tg.y, y: -tg.x };
    const base = { x: p.x + up.x * op.baseline, y: p.y + up.y * op.baseline };
    let m: Mat;
    switch (op.effect) {
      case 'skew': m = [tg.x, tg.y, 0, 1, base.x, base.y]; break;
      case 'ribbon': m = [1, 0, -up.x, -up.y, base.x, base.y]; break;
      case 'stair': m = [1, 0, 0, 1, base.x, base.y]; break;
      case 'gravity': {
        let gx = base.x - f.center.x, gy = base.y - f.center.y; const gl = Math.hypot(gx, gy) || 1; gx /= gl; gy /= gl;
        // Up is away from the middle; the letter's x axis is up turned a quarter clockwise.
        m = [-gy, gx, -gx, -gy, base.x, base.y];
        break;
      }
      default: m = [tg.x, tg.y, -up.x, -up.y, base.x, base.y];
    }
    // The letter's own origin is its left edge: shift it back by half its advance along its x axis.
    m = [m[0], m[1], m[2], m[3], m[4] - m[0] * adv / 2, m[5] - m[1] * adv / 2];
    glyphs.push({ ch, m, adv, i: idx[k], cs: styles[idx[k]] ?? {} });
  });
  return { glyphs, overflow, frame: f, startS, endS };
}

/** Bounds of the laid-out letters in the text's coordinates. */
export function textPathBounds(l: TextPathLayout, fontSize: number) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of l.glyphs) for (const q of [{ x: 0, y: -fontSize * 0.8 }, { x: g.adv, y: -fontSize * 0.8 }, { x: g.adv, y: fontSize * 0.25 }, { x: 0, y: fontSize * 0.25 }]) {
    const p = apply(g.m, q);
    x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
  }
  if (!Number.isFinite(x0)) { const p = frameAt(l.frame, l.startS).p; return { x: p.x, y: p.y - fontSize * 0.8, w: 1, h: fontSize }; }
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

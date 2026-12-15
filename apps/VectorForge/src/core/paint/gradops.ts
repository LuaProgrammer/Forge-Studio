// Gradient helpers shared by the gradient editor and the screen gradient picker (SurfacePaint's Gradient Editor, ported):
// fit a gradient to colors picked along a line, space stops evenly, reverse, desaturate, invert colors.
import type { GradientStop } from '@forge/drawing/model/types';
import { hexToRgb, rgbToHex } from '@forge/drawing/renderer/paint';

export const MAX_STOPS = 16;

/**
 * The colors along a picked line as a gradient of at most `n` stops: placed by how far along the line they are, then
 * stops are added one at a time where the gradient so far differs most from the line, until there are `n` (or the
 * gradient matches the line closely).
 */
export function fitGradient(samples: { x: number; y: number; hex: string }[], n: number): GradientStop[] {
  if (!samples.length) return [];
  if (samples.length === 1) return [{ offset: 0, color: samples[0].hex, alpha: 1 }, { offset: 1, color: samples[0].hex, alpha: 1 }];
  const d = [0];
  for (let i = 1; i < samples.length; i++) d.push(d[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  const L = d[d.length - 1] || 1;
  const pts = samples.map((s, i) => ({ t: d[i] / L, c: hexToRgb(s.hex) }));
  // Even steps along the line.
  const M = 96, line: { t: number; c: number[] }[] = [];
  for (let k = 0; k < M; k++) {
    const t = k / (M - 1);
    let j = 1;
    while (j < pts.length - 1 && pts[j].t < t) j++;
    const p = pts[j - 1], q = pts[j], f = q.t > p.t ? Math.max(0, Math.min(1, (t - p.t) / (q.t - p.t))) : 0;
    line.push({ t, c: p.c.map((v, i) => v + (q.c[i] - v) * f) });
  }
  const keys = [0, M - 1];
  const at = (t: number) => {
    const ks = keys.slice().sort((a, b) => a - b);
    for (let i = 1; i < ks.length; i++) { const a = line[ks[i - 1]], b = line[ks[i]]; if (t <= b.t) { const f = (t - a.t) / Math.max(1e-6, b.t - a.t); return a.c.map((v, j) => v + (b.c[j] - v) * f); } }
    return line[M - 1].c;
  };
  while (keys.length < Math.max(2, Math.min(MAX_STOPS, n))) {
    let best = -1, err = 0;
    for (let k = 1; k < M - 1; k++) {
      if (keys.some((q) => Math.abs(q - k) < 4)) continue; // not right beside a stop it already has
      const c = at(line[k].t), e = Math.hypot(c[0] - line[k].c[0], c[1] - line[k].c[1], c[2] - line[k].c[2]);
      if (e > err) { err = e; best = k; }
    }
    if (best < 0 || err < 3) break;
    keys.push(best);
  }
  return keys.sort((a, b) => a - b).map((k) => ({ offset: +line[k].t.toFixed(4), color: rgbToHex(...(line[k].c.map((v) => Math.round(v)) as [number, number, number])), alpha: 1 }));
}

const sorted = (s: GradientStop[]) => s.slice().sort((a, b) => a.offset - b.offset);
/** Stops spaced out evenly (their order kept). */
export const evenStops = (s: GradientStop[]) => sorted(s).map((p, i, a) => ({ ...p, offset: a.length > 1 ? i / (a.length - 1) : 0 }));
/** End to end. */
export const reverseStops = (s: GradientStop[]) => sorted(s).reverse().map((p) => ({ ...p, offset: 1 - p.offset }));
const mapColor = (s: GradientStop[], f: (r: number, g: number, b: number) => [number, number, number]) => s.map((p) => ({ ...p, color: rgbToHex(...f(...(hexToRgb(p.color) as [number, number, number]))) }));
/** Every stop to its gray (Rec. 709 luma). */
export const desaturateStops = (s: GradientStop[]) => mapColor(s, (r, g, b) => { const y = Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b); return [y, y, y]; });
/** Every stop to its opposite color. */
export const invertStops = (s: GradientStop[]) => mapColor(s, (r, g, b) => [255 - r, 255 - g, 255 - b]);
/** The gradient's color at t (straight interpolation, like the renderer). */
export function stopColorAt(s: GradientStop[], t: number): { color: string; alpha: number } {
  const a = sorted(s);
  if (!a.length) return { color: '#000000', alpha: 1 };
  if (t <= a[0].offset) return { color: a[0].color, alpha: a[0].alpha };
  for (let i = 1; i < a.length; i++) if (t <= a[i].offset) {
    const p = a[i - 1], q = a[i], f = (t - p.offset) / Math.max(1e-6, q.offset - p.offset), x = hexToRgb(p.color), y = hexToRgb(q.color);
    return { color: rgbToHex(...(x.map((v, j) => Math.round(v + (y[j] - v) * f)) as [number, number, number])), alpha: p.alpha + (q.alpha - p.alpha) * f };
  }
  const l = a[a.length - 1];
  return { color: l.color, alpha: l.alpha };
}
/** Simplify: drop stops the gradient can do without (within `tol` of what their neighbors give). */
export function simplifyStops(s: GradientStop[], tol = 6): GradientStop[] {
  let a = sorted(s);
  for (let changed = true; changed && a.length > 2;) {
    changed = false;
    for (let i = 1; i < a.length - 1; i++) {
      const rest = [...a.slice(0, i), ...a.slice(i + 1)], c = stopColorAt(rest, a[i].offset), x = hexToRgb(c.color), y = hexToRgb(a[i].color);
      if (Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < tol && Math.abs(c.alpha - a[i].alpha) < 0.03) { a = rest; changed = true; break; }
    }
  }
  return a;
}

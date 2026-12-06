// VectorForge's color picker shapes (ui/components/colorselector/shapes.ts), as MotionForge's color pop-up uses them.
// The color picker's shapes besides the HSV square: an HSL square, a hue ring around a triangle (Inkscape / GTK),
// a hue ring around a square, and a full wheel (angle = hue, distance = saturation). Each is drawn on one canvas and
// maps pointer positions to hue / saturation / value (HSV, 0…360 / 0…100) and back. Pure geometry + pixels, no DOM state.
import { hsbToRgb } from './colormath';

export type PickerShape = 'square' | 'triangle' | 'ring' | 'wheel' | 'sliders';
export type PickerModel = 'hsv' | 'hsl';
/** The picker state the shapes read and write (HSV, plus HSL for the HSL shapes). */
export interface Hsv { h: number; s: number; v: number }

const TAU = Math.PI * 2;
const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));

/** HSV (0…100) ↔ HSL (0…100) with the same hue. */
export function hsvToHsl(s: number, v: number): [number, number] {
  s /= 100; v /= 100;
  const l = v * (1 - s / 2);
  const sl = l <= 0 || l >= 1 ? 0 : (v - l) / Math.min(l, 1 - l);
  return [sl * 100, l * 100];
}
export function hslToHsv(s: number, l: number): [number, number] {
  s /= 100; l /= 100;
  const v = l + s * Math.min(l, 1 - l);
  return [v ? 2 * (1 - l / v) * 100 : 0, v * 100];
}

/** Where things are on a canvas of w × h (CSS px). */
export function layout(w: number, h: number) {
  const cx = w / 2, cy = h / 2;
  const R = Math.max(10, Math.min(w, h) / 2 - 4);
  const t = Math.max(12, R * 0.15);
  const rIn = R - t;
  return { cx, cy, R, rIn, t, side: (rIn - 5) * Math.SQRT2, tri: rIn - 3 };
}
type Lay = ReturnType<typeof layout>;
/** Screen angle of a hue: 0° to the right, counter-clockwise (as in Inkscape's wheel). */
const ang = (hue: number) => (-hue * Math.PI) / 180;
const hueAt = (x: number, y: number, L: Lay) => ((Math.atan2(-(y - L.cy), x - L.cx) * 180) / Math.PI + 360) % 360;

/** The triangle's corners: the pure hue, white, black. */
function triangle(hue: number, L: Lay) {
  const p = (a: number) => [L.cx + Math.cos(a) * L.tri, L.cy + Math.sin(a) * L.tri] as [number, number];
  const a = ang(hue);
  return { H: p(a), W: p(a + (TAU * 2) / 3), B: p(a + TAU / 3) };
}
function bary(px: number, py: number, A: number[], B: number[], C: number[]) {
  const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
  const a = ((B[1] - C[1]) * (px - C[0]) + (C[0] - B[0]) * (py - C[1])) / d;
  const b = ((C[1] - A[1]) * (px - C[0]) + (A[0] - C[0]) * (py - C[1])) / d;
  return [a, b, 1 - a - b];
}
function closestOnSeg(px: number, py: number, A: number[], B: number[]): [number, number] {
  const dx = B[0] - A[0], dy = B[1] - A[1];
  const t = clamp(((px - A[0]) * dx + (py - A[1]) * dy) / (dx * dx + dy * dy));
  return [A[0] + dx * t, A[1] + dy * t];
}

/** Which part a press lands on: the hue ring, or the inside (triangle / square / wheel / HSL square). */
export function regionAt(shape: PickerShape, x: number, y: number, w: number, h: number): 'ring' | 'inner' {
  if (shape !== 'triangle' && shape !== 'ring') return 'inner';
  const L = layout(w, h);
  return Math.hypot(x - L.cx, y - L.cy) >= L.rIn - 1 ? 'ring' : 'inner';
}

/** Apply a pointer position to the color (returns the new HSV). `model` picks HSL for the HSL square / wheel. */
export function pointTo(shape: PickerShape, model: PickerModel, region: 'ring' | 'inner', x: number, y: number, w: number, h: number, c: Hsv): Hsv {
  const L = layout(w, h);
  if (region === 'ring') return { ...c, h: hueAt(x, y, L) };
  if (shape === 'square') {
    // Only the HSL square is drawn here (the HSV one is the DOM square): x = saturation, up = lightness.
    const [s, v] = hslToHsv(clamp(x / w) * 100, (1 - clamp(y / h)) * 100);
    return { h: c.h, s, v };
  }
  if (shape === 'ring') {
    const x0 = L.cx - L.side / 2, y0 = L.cy - L.side / 2;
    const sx = clamp((x - x0) / L.side), sy = clamp((y - y0) / L.side);
    if (model === 'hsl') { const [s, v] = hslToHsv(sx * 100, (1 - sy) * 100); return { h: c.h, s, v }; }
    return { h: c.h, s: sx * 100, v: (1 - sy) * 100 };
  }
  if (shape === 'triangle') {
    const T = triangle(c.h, L);
    let [wh, ww, wb] = bary(x, y, T.H, T.W, T.B);
    if (wh < 0 || ww < 0 || wb < 0) {
      // Outside: the closest point on the edge.
      const cands = [closestOnSeg(x, y, T.H, T.W), closestOnSeg(x, y, T.W, T.B), closestOnSeg(x, y, T.B, T.H)];
      const best = cands.reduce((m, p) => (Math.hypot(p[0] - x, p[1] - y) < Math.hypot(m[0] - x, m[1] - y) ? p : m));
      [wh, ww, wb] = bary(best[0], best[1], T.H, T.W, T.B).map((q) => clamp(q));
    }
    const v = clamp(wh + ww);
    return { h: c.h, s: v > 1e-4 ? clamp(wh / v) * 100 : c.s, v: v * 100 };
  }
  // Wheel: angle = hue, distance = saturation; value / lightness stays (it's on the bar below).
  const d = clamp(Math.hypot(x - L.cx, y - L.cy) / L.R);
  const hue = d > 0.001 ? hueAt(x, y, L) : c.h;
  if (model === 'hsl') { const [, l] = hsvToHsl(c.s, c.v); const [s, v] = hslToHsv(d * 100, l); return { h: hue, s, v }; }
  return { h: hue, s: d * 100, v: c.v };
}

/** The knobs to draw for a color: [x, y] in CSS px (the ring knob first when there is a ring). */
export function knobsFor(shape: PickerShape, model: PickerModel, w: number, h: number, c: Hsv): [number, number][] {
  const L = layout(w, h);
  const out: [number, number][] = [];
  const ringR = (L.rIn + L.R) / 2;
  if (shape === 'triangle' || shape === 'ring') out.push([L.cx + Math.cos(ang(c.h)) * ringR, L.cy + Math.sin(ang(c.h)) * ringR]);
  const [sl, ll] = hsvToHsl(c.s, c.v);
  if (shape === 'square') out.push([(sl / 100) * w, (1 - ll / 100) * h]);
  else if (shape === 'ring') {
    const x0 = L.cx - L.side / 2, y0 = L.cy - L.side / 2;
    const [sx, sy] = model === 'hsl' ? [sl, ll] : [c.s, c.v];
    out.push([x0 + (sx / 100) * L.side, y0 + (1 - sy / 100) * L.side]);
  } else if (shape === 'triangle') {
    const T = triangle(c.h, L);
    const v = c.v / 100, s = c.s / 100, wh = v * s, ww = v * (1 - s), wb = 1 - v;
    out.push([T.H[0] * wh + T.W[0] * ww + T.B[0] * wb, T.H[1] * wh + T.W[1] * ww + T.B[1] * wb]);
  } else if (shape === 'wheel') {
    const d = (model === 'hsl' ? sl : c.s) / 100 * L.R;
    out.push([L.cx + Math.cos(ang(c.h)) * d, L.cy + Math.sin(ang(c.h)) * d]);
  }
  return out;
}

/** What the background depends on (redraw only when it changes). */
export function bgKey(shape: PickerShape, model: PickerModel, w: number, h: number, c: Hsv) {
  const [, l] = hsvToHsl(c.s, c.v);
  const dep = shape === 'wheel' ? (model === 'hsl' ? `l${l.toFixed(1)}` : `v${c.v.toFixed(1)}`) : shape === 'square' ? `h${c.h.toFixed(1)}` : `h${c.h.toFixed(1)}`;
  return `${shape}|${model}|${w}x${h}|${dep}`;
}

/** Paint the background (no knobs) into `img` (size w·dpr × h·dpr). */
export function drawBackground(img: ImageData, dpr: number, shape: PickerShape, model: PickerModel, w: number, h: number, c: Hsv) {
  const L = layout(w, h);
  const W = img.width, H = img.height, d = img.data;
  const pure = hsbToRgb(c.h, 100, 100);
  const T = shape === 'triangle' ? triangle(c.h, L) : null;
  const x0 = L.cx - L.side / 2, y0 = L.cy - L.side / 2;
  const [, lNow] = hsvToHsl(c.s, c.v);
  const px = 1 / dpr;
  for (let j = 0; j < H; j++) {
    const y = (j + 0.5) / dpr;
    for (let i = 0; i < W; i++) {
      const x = (i + 0.5) / dpr;
      let r = 0, g = 0, b = 0, a = 0;
      if (shape === 'square') {
        [r, g, b] = rgbHsl(c.h, (x / w) * 100, (1 - y / h) * 100); a = 1;
      } else {
        const dist = Math.hypot(x - L.cx, y - L.cy);
        if (shape === 'wheel') {
          const cov = clamp((L.R - dist) / px + 0.5);
          if (cov > 0) {
            const hue = hueAt(x, y, L), sat = clamp(dist / L.R) * 100;
            [r, g, b] = model === 'hsl' ? rgbHsl(hue, sat, lNow) : hsbToRgb(hue, sat, c.v);
            a = cov;
          }
        } else {
          // The hue ring (anti-aliased on both edges).
          const cov = Math.min(clamp((L.R - dist) / px + 0.5), clamp((dist - L.rIn) / px + 0.5));
          if (cov > 0) { [r, g, b] = hsbToRgb(hueAt(x, y, L), 100, 100); a = cov; }
          else if (shape === 'ring') {
            const sx = (x - x0) / L.side, sy = (y - y0) / L.side;
            if (sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1) { [r, g, b] = model === 'hsl' ? rgbHsl(c.h, sx * 100, (1 - sy) * 100) : hsbToRgb(c.h, sx * 100, (1 - sy) * 100); a = 1; }
          } else if (T) {
            const [wh, ww, wb] = bary(x, y, T.H, T.W, T.B);
            const m = Math.min(wh, ww, wb);
            if (m > -0.02) {
              const q = [clamp(wh), clamp(ww), clamp(wb)], s = q[0] + q[1] + q[2];
              r = (pure[0] * q[0] + 255 * q[1]) / s; g = (pure[1] * q[0] + 255 * q[1]) / s; b = (pure[2] * q[0] + 255 * q[1]) / s;
              a = clamp(m / 0.02 + 1);
            }
          }
        }
      }
      const k = (j * W + i) * 4;
      d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = a * 255;
    }
  }
}
function rgbHsl(hh: number, s: number, l: number): [number, number, number] {
  const [sv, v] = hslToHsv(s, l);
  return hsbToRgb(hh, sv, v);
}

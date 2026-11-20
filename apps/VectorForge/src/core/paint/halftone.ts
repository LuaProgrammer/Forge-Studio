// Effect › Pixelate › Color Halftone (Illustrator's and Photoshop's): the object is drawn as a grid of dots per ink
// channel, each grid turned to its own screen angle, each dot as big as that channel's ink is strong under it.
//  • CMYK: cyan, magenta, yellow and black dots multiplied on white (printed look; black comes from gray component
//    replacement), default angles 108°, 162°, 90°, 45° (Illustrator's channel 1–4 defaults);
//  • RGB: red, green and blue light dots added on black;
//  • Mono: one channel of black dots from the lightness, on white.
// Only the color sets a dot's size: a half-transparent part gets the same dots as an opaque one (transparency does
// not fade the effect away). Where the object has nothing at all there are no dots, and the result is clipped to the
// object's shape (hard-edged). The paper (white, or black for RGB) can be left out for dots only.
// Pure: works on RGBA pixels and draws into any 2D context, so it can be tested and cached.

export type HalftoneMode = 'cmyk' | 'rgb' | 'mono';
export interface Halftone {
  /** Largest dot radius in document px (4–127 in Illustrator; any size from 1 here). */
  radius: number;
  mode: HalftoneMode;
  /** Screen angle per channel in degrees: C M Y K (or R G B, or the one mono channel). */
  angles: number[];
  /** Dot shape (round like Illustrator; square or line screens for other looks). */
  shape?: 'round' | 'square' | 'line';
  /** Draw the paper under the dots (white; black for RGB). Off: the dots alone on transparency. Default on. */
  paper?: boolean;
}
export const HALFTONE_DEFAULT: Halftone = { radius: 8, mode: 'mono', angles: [45], shape: 'round', paper: true };
/** Each mode's screen angles by default (Illustrator's channel 1–4 for CMYK). */
export const HALFTONE_ANGLES: Record<HalftoneMode, number[]> = { cmyk: [108, 162, 90, 45], rgb: [108, 162, 90], mono: [45] };

import { engine } from '../geometry/boolean';

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Ink of one channel (0–1) at an RGBA pixel, unpremultiplied colors. */
function inks(r: number, g: number, b: number, mode: HalftoneMode): number[] {
  if (mode === 'rgb') return [r / 255, g / 255, b / 255];
  if (mode === 'mono') return [1 - (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255];
  // Medium black generation (like a press's GCR): black takes 70 % of the gray the three inks share, so mixed colors
  // stay colorful and only real darks get big black dots.
  const c = 1 - r / 255, m = 1 - g / 255, y = 1 - b / 255, k = Math.min(c, m, y) * 0.7;
  return [c - k, m - k, y - k, k];
}
const COLORS: Record<HalftoneMode, string[]> = { cmyk: ['#00ffff', '#ff00ff', '#ffff00', '#000000'], rgb: ['#ff0000', '#00ff00', '#0000ff'], mono: ['#000000'] };

/**
 * Turn `src` (w × h RGBA, straight alpha) into halftone dots drawn into `out` (same size). `radius` in pixels.
 */
export function drawHalftone(out: Ctx2D, src: Uint8ClampedArray, w: number, h: number, ht: Halftone, radius: number) {
  const R = Math.max(0.75, radius), cell = R * 2;
  const mode = ht.mode, chans = COLORS[mode];
  const at = (x: number, y: number) => { const xi = Math.max(0, Math.min(w - 1, x | 0)), yi = Math.max(0, Math.min(h - 1, y | 0)); return (yi * w + xi) * 4; };
  // Average over a few points of the cell (the center and four around it), weighted by coverage.
  const sample = (cx: number, cy: number) => {
    let r = 0, g = 0, b = 0, a = 0;
    const q = R * 0.5;
    for (const [ox, oy] of [[0, 0], [-q, -q], [q, -q], [-q, q], [q, q]]) {
      const i = at(cx + ox, cy + oy), al = src[i + 3] / 255;
      r += src[i] * al; g += src[i + 1] * al; b += src[i + 2] * al; a += al;
    }
    return a > 0 ? { r: r / a, g: g / a, b: b / a, a: 1 } : { r: 0, g: 0, b: 0, a: 0 };
  };
  // Where the dots go and how much ink each gets: the Rust engine's `halftone_dots` when loaded, else the same here.
  const e = engine();
  let dots: ArrayLike<number>;
  const modeCode = mode === 'cmyk' ? 0 : mode === 'rgb' ? 1 : 2;
  if (e.halftoneDots) dots = e.halftoneDots(src instanceof Uint8Array ? src : new Uint8Array(src.buffer, src.byteOffset, src.byteLength), w, h, modeCode, R, new Float64Array(chans.map((_, i) => ht.angles[i] ?? 45)));
  else {
    const out2: number[] = [];
    const diag = Math.hypot(w, h);
    chans.forEach((_, ci) => {
      const ang = ((ht.angles[ci] ?? 45) * Math.PI) / 180, co = Math.cos(ang), si = Math.sin(ang);
      // Walk the turned grid over the whole picture (its diagonal covers every corner).
      const n = Math.ceil(diag / cell) + 1;
      for (let gy = -n; gy <= n; gy++) for (let gx = -n; gx <= n; gx++) {
        const u = gx * cell, v = gy * cell;
        const cx = w / 2 + u * co - v * si, cy = h / 2 + u * si + v * co;
        if (cx < -cell || cy < -cell || cx > w + cell || cy > h + cell) continue;
        const p = sample(cx, cy);
        if (p.a <= 0.01) continue;
        // The color alone sets the ink (not how transparent it is).
        const ink = inks(p.r, p.g, p.b, mode)[ci];
        if (ink <= 0.004) continue;
        out2.push(ci, cx, cy, ink);
      }
    });
    dots = out2;
  }
  out.save();
  out.setTransform(1, 0, 0, 1, 0, 0);
  out.globalCompositeOperation = 'source-over';
  if (ht.paper !== false) { out.fillStyle = mode === 'rgb' ? '#000000' : '#ffffff'; out.fillRect(0, 0, w, h); }
  else out.clearRect(0, 0, w, h);
  // On paper the inks mix (multiply / add light); without paper they just overlap.
  out.globalCompositeOperation = ht.paper === false ? 'source-over' : mode === 'rgb' ? 'lighter' : 'multiply';
  chans.forEach((color, ci) => {
    const ang = ((ht.angles[ci] ?? 45) * Math.PI) / 180, co = Math.cos(ang), si = Math.sin(ang);
    out.fillStyle = color;
    out.beginPath();
    for (let k = 0; k < dots.length; k += 4) {
      if (dots[k] !== ci) continue;
      const cx = dots[k + 1], cy = dots[k + 2], ink = dots[k + 3];
      // The dot covers as much of its cell as the ink asks for (area, not radius); past about 78 % the round dots
      // touch and grow on until the cell is covered at 100 %.
      const ink1 = Math.min(1, ink), full = Math.PI / 4;
      const rr = ink1 <= full ? 2 * R * Math.sqrt(ink1 / Math.PI) : R * (1 + (Math.SQRT2 - 1) * ((ink1 - full) / (1 - full)));
      if (ht.shape === 'square') { out.moveTo(cx + rr * Math.cos(ang + Math.PI / 4), cy + rr * Math.sin(ang + Math.PI / 4)); for (let q = 1; q < 4; q++) out.lineTo(cx + rr * Math.cos(ang + Math.PI / 4 + (q * Math.PI) / 2), cy + rr * Math.sin(ang + Math.PI / 4 + (q * Math.PI) / 2)); out.closePath(); }
      else if (ht.shape === 'line') { const t = Math.min(cell, cell * ink) / 2; out.moveTo(cx - R * co + t * si, cy - R * si - t * co); out.lineTo(cx + R * co + t * si, cy + R * si - t * co); out.lineTo(cx + R * co - t * si, cy + R * si + t * co); out.lineTo(cx - R * co - t * si, cy - R * si + t * co); out.closePath(); }
      else { out.moveTo(cx + rr, cy); out.arc(cx, cy, rr, 0, Math.PI * 2); }
    }
    out.fill();
  });
  out.restore();
}

/** The object's coverage as a hard-edged mask (anything at all → fully on), in place on RGBA pixels. */
export function hardMask(px: Uint8ClampedArray) {
  const e = engine();
  if (e.hardMask) { e.hardMask(new Uint8Array(px.buffer, px.byteOffset, px.byteLength)); return; }
  for (let i = 3; i < px.length; i += 4) px[i] = px[i] > 4 ? 255 : 0;
}

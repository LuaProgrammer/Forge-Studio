// Copied from VectorForge (src/core/paint/imagefx.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
// Image fill adjustments, done by the Rust engine when it is loaded (wasm-geometry/src/pixels.rs, the same sums).
// Every setting is 0 when off; `applyFx` changes RGBA pixels in place (pure, no canvas),
// so it runs the same in the app, in workers and in unit tests. Blur and pixelate need neighbors and are done by
// the caller (blur via the canvas filter, pixelate via `pixelate`).
import { engine } from '../geometry/boolean';
import type { ImageFx } from '../model/types';

export interface FxSpec { key: keyof ImageFx; label: string; min: number; max: number; group: 'light' | 'color' | 'fun' }
/** The sliders, in the order the Image panel shows them. */
export const FX_SPECS: FxSpec[] = [
  { key: 'exposure', label: 'Exposure', min: -100, max: 100, group: 'light' },
  { key: 'contrast', label: 'Contrast', min: -100, max: 100, group: 'light' },
  { key: 'highlights', label: 'Highlights', min: -100, max: 100, group: 'light' },
  { key: 'shadows', label: 'Shadows', min: -100, max: 100, group: 'light' },
  { key: 'saturation', label: 'Saturation', min: -100, max: 100, group: 'color' },
  { key: 'temperature', label: 'Temperature', min: -100, max: 100, group: 'color' },
  { key: 'tint', label: 'Tint', min: -100, max: 100, group: 'color' },
  { key: 'hue', label: 'Hue shift', min: -180, max: 180, group: 'color' },
  { key: 'grayscale', label: 'Grayscale', min: 0, max: 100, group: 'fun' },
  { key: 'sepia', label: 'Sepia', min: 0, max: 100, group: 'fun' },
  { key: 'invert', label: 'Invert', min: 0, max: 100, group: 'fun' },
  { key: 'posterize', label: 'Posterize', min: 0, max: 100, group: 'fun' },
  { key: 'pixelate', label: 'Pixelate', min: 0, max: 100, group: 'fun' },
  { key: 'blur', label: 'Blur', min: 0, max: 100, group: 'fun' },
  { key: 'vignette', label: 'Vignette', min: 0, max: 100, group: 'fun' },
];

export const fxActive = (fx: Partial<ImageFx>) => FX_SPECS.some((s) => (fx[s.key] ?? 0) !== 0);
/** Blur radius in source pixels for a Blur value (0…100), relative to the picture's size. */
export const blurPx = (v: number, size: number) => (v / 100) * size * 0.04;
/** Block size in pixels for a Pixelate value (0…100). */
export const pixelBlock = (v: number, size: number) => Math.max(1, Math.round((v / 100) ** 1.5 * size * 0.12));
/** Color levels for a Posterize value (1…100 → 32…2). */
export const posterLevels = (v: number) => Math.max(2, Math.round(32 - (v / 100) * 30));

/** The settings in the order the Rust engine takes them. */
const FX_ORDER: (keyof ImageFx)[] = ['exposure', 'contrast', 'highlights', 'shadows', 'saturation', 'temperature', 'tint', 'hue', 'grayscale', 'sepia', 'invert', 'posterize', 'vignette'];
const bytes = (px: Uint8ClampedArray) => new Uint8Array(px.buffer, px.byteOffset, px.byteLength);

const clamp = (v: number) => (v < 0 ? 0 : v > 255 ? 255 : v);

/** Adjust RGBA pixels (straight alpha) in place. w/h are used by the vignette. */
export function applyFx(px: Uint8ClampedArray, w: number, h: number, fx: Partial<ImageFx>) {
  const e = engine();
  if (e.imageFx) { e.imageFx(bytes(px), w, h, Float64Array.from(FX_ORDER, (k) => fx[k] ?? 0)); return; }
  const g = (k: keyof ImageFx) => fx[k] ?? 0;
  const exp = 2 ** (g('exposure') / 50);
  const con = g('contrast') / 100, cf = con >= 0 ? 1 + con * 2 : 1 + con;
  const sat = 1 + g('saturation') / 100 * (g('saturation') > 0 ? 1.5 : 1);
  const temp = g('temperature') / 100 * 40, tint = g('tint') / 100 * 40;
  const hi = g('highlights') / 100, sh = g('shadows') / 100;
  const hueA = (g('hue') * Math.PI) / 180, hc = Math.cos(hueA), hs = Math.sin(hueA);
  // Hue rotation matrix (luminance preserving, as CSS hue-rotate).
  const H = [
    0.213 + hc * 0.787 - hs * 0.213, 0.715 - hc * 0.715 - hs * 0.715, 0.072 - hc * 0.072 + hs * 0.928,
    0.213 - hc * 0.213 + hs * 0.143, 0.715 + hc * 0.285 + hs * 0.140, 0.072 - hc * 0.072 - hs * 0.283,
    0.213 - hc * 0.213 - hs * 0.787, 0.715 - hc * 0.715 + hs * 0.715, 0.072 + hc * 0.928 + hs * 0.072,
  ];
  const gray = g('grayscale') / 100, sep = g('sepia') / 100, inv = g('invert') / 100;
  const post = g('posterize') > 0 ? posterLevels(g('posterize')) : 0;
  const vig = g('vignette') / 100;
  const cx = w / 2, cy = h / 2, rmax = Math.hypot(cx, cy) || 1;
  for (let i = 0; i < px.length; i += 4) {
    let r = px[i], gg = px[i + 1], b = px[i + 2];
    if (exp !== 1) { r *= exp; gg *= exp; b *= exp; }
    if (hi || sh) {
      const L = (0.299 * r + 0.587 * gg + 0.114 * b) / 255;
      const k = 1 + hi * Math.max(0, L - 0.5) * 1.6 + sh * Math.max(0, 0.5 - L) * 2.4;
      r *= k; gg *= k; b *= k;
    }
    if (cf !== 1) { r = (r - 128) * cf + 128; gg = (gg - 128) * cf + 128; b = (b - 128) * cf + 128; }
    if (temp || tint) { r += temp; b -= temp; gg -= tint; r += tint * 0.5; b += tint * 0.5; }
    if (hueA) { const R = r, G = gg, B = b; r = H[0] * R + H[1] * G + H[2] * B; gg = H[3] * R + H[4] * G + H[5] * B; b = H[6] * R + H[7] * G + H[8] * B; }
    if (sat !== 1) { const L = 0.299 * r + 0.587 * gg + 0.114 * b; r = L + (r - L) * sat; gg = L + (gg - L) * sat; b = L + (b - L) * sat; }
    if (gray) { const L = 0.299 * r + 0.587 * gg + 0.114 * b; r += (L - r) * gray; gg += (L - gg) * gray; b += (L - b) * gray; }
    if (sep) {
      const R = 0.393 * r + 0.769 * gg + 0.189 * b, G = 0.349 * r + 0.686 * gg + 0.168 * b, B = 0.272 * r + 0.534 * gg + 0.131 * b;
      r += (R - r) * sep; gg += (G - gg) * sep; b += (B - b) * sep;
    }
    if (inv) { r += (255 - 2 * r) * inv; gg += (255 - 2 * gg) * inv; b += (255 - 2 * b) * inv; }
    if (post) { const q = 255 / (post - 1); r = Math.round(clamp(r) / q) * q; gg = Math.round(clamp(gg) / q) * q; b = Math.round(clamp(b) / q) * q; }
    if (vig) {
      const p = i / 4, x = p % w, y = (p - x) / w;
      const d = Math.hypot(x - cx, y - cy) / rmax, k = 1 - vig * Math.min(1, Math.max(0, (d - 0.35) / 0.65)) ** 1.6;
      r *= k; gg *= k; b *= k;
    }
    px[i] = clamp(r); px[i + 1] = clamp(gg); px[i + 2] = clamp(b);
  }
}

/** Average blocks of `n` × `n` pixels (Pixelate), in place. */
export function pixelate(px: Uint8ClampedArray, w: number, h: number, n: number) {
  if (n <= 1) return;
  const e = engine();
  if (e.pixelate) { e.pixelate(bytes(px), w, h, n); return; }
  for (let by = 0; by < h; by += n) for (let bx = 0; bx < w; bx += n) {
    let r = 0, g = 0, b = 0, a = 0, c = 0;
    const ex = Math.min(w, bx + n), ey = Math.min(h, by + n);
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4; r += px[i]; g += px[i + 1]; b += px[i + 2]; a += px[i + 3]; c++; }
    r /= c; g /= c; b /= c; a /= c;
    for (let y = by; y < ey; y++) for (let x = bx; x < ex; x++) { const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a; }
  }
}

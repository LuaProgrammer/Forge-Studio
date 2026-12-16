// Color conversions (the suite's) and the channel shifts of the swatch tools.
import { hsbToRgb, hslToRgb, rgbToHsb, rgbToHsl } from '@forge/controls/colormath';
export * from '@forge/controls/colormath';

// ───────────── channel shifts (Hue Changer, extension color sliders) ─────────────

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0')).join('')}`;
const fromHex = (hex: string): [number, number, number] => {
  let h = hex.replace('#', '').trim();
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  const v = parseInt(h.slice(0, 6), 16);
  return Number.isNaN(v) ? [0, 0, 0] : [(v >> 16) & 255, (v >> 8) & 255, v & 255];
};

/**
 * Move a 0…100 amount by a relative step (−100…100) that keeps each color's place: +50 goes half the way to 100,
 * −50 halves it. A dark red and a light red stay a dark and a light color after the change.
 */
export const relativeStep = (x: number, d: number) => clamp(d >= 0 ? x + ((100 - x) * d) / 100 : x * (1 + d / 100), 0, 100);

/** A color's HSV (hue 0…360, saturation and value 0…100). */
export const hexToHsv = (hex: string) => { const [h, s, v] = rgbToHsb(...fromHex(hex)); return { h, s, v }; };
export const hsvToHex = (h: number, s: number, v: number) => toHex(...hsbToRgb((((h % 360) + 360) % 360), clamp(s, 0, 100), clamp(v, 0, 100)));

/**
 * Shift one color's hue (degrees, wraps), saturation and value (relative −100…100, see `relativeStep`), each color on
 * its own: a darker red turned +120° is a darker green. `colorize` sets every hue to `h` instead of turning it.
 * Grays (no saturation) keep no hue to turn: they only change brightness unless `colorize` gives them one.
 */
export function shiftHsv(hex: string, d: { h?: number; s?: number; v?: number; l?: number }, colorize = false): string {
  const c = hexToHsv(hex);
  const h = colorize ? (d.h ?? 0) : c.h + (d.h ?? 0);
  let s = relativeStep(c.s, d.s ?? 0), v = relativeStep(c.v, d.v ?? 0);
  if (d.l) { const [, sl, l] = rgbToHsl(...hsbToRgb(c.h, s, v)); const [s2, v2] = hslToHsvPair(sl, relativeStep(l, d.l)); s = s2; v = v2; }
  const out = hsvToHex(h, s, v);
  return hex.length === 9 ? out + hex.slice(7) : out;
}
function hslToHsvPair(s: number, l: number): [number, number] {
  const S = s / 100, L = l / 100, v = L + S * Math.min(L, 1 - L);
  return [v ? 2 * (1 - L / v) * 100 : 0, v * 100];
}

export type ColorChannel = 'hue' | 'saturation' | 'value' | 'lightness' | 'red' | 'green' | 'blue' | 'alpha';
/** The natural range of a channel (absolute or relative). */
export function channelRange(ch: ColorChannel, relative: boolean): [number, number] {
  if (ch === 'hue') return relative ? [-180, 180] : [0, 360];
  if (ch === 'red' || ch === 'green' || ch === 'blue') return relative ? [-255, 255] : [0, 255];
  return relative ? [-100, 100] : [0, 100];
}
/** `base` with one channel set (absolute) or moved (relative) to `x`. */
export function withChannel(base: string, ch: ColorChannel, x: number, relative: boolean): string {
  const [r, g, b] = fromHex(base);
  if (ch === 'red' || ch === 'green' || ch === 'blue') {
    const i = ch === 'red' ? 0 : ch === 'green' ? 1 : 2, c = [r, g, b];
    c[i] = relative ? c[i] + x : x;
    return toHex(c[0], c[1], c[2]);
  }
  if (ch === 'alpha') return toHex(r, g, b);
  if (relative) return shiftHsv(base, ch === 'hue' ? { h: x } : ch === 'saturation' ? { s: x } : ch === 'value' ? { v: x } : { l: x });
  const c = hexToHsv(base);
  if (ch === 'hue') return hsvToHex(x, c.s || 100, c.v || 100);
  if (ch === 'saturation') return hsvToHex(c.h, x, c.v || 100);
  if (ch === 'value') return hsvToHex(c.h, c.s, x);
  const [hh, sl] = rgbToHsl(r, g, b); return toHex(...hslToRgb(hh, sl, x));
}
/** A CSS gradient showing what each point of a channel slider gives (the slider's track). */
export function channelTrack(base: string, ch: ColorChannel, relative: boolean, min?: number, max?: number): string {
  const [lo, hi] = [min ?? channelRange(ch, relative)[0], max ?? channelRange(ch, relative)[1]];
  if (ch === 'alpha') { const c = toHex(...fromHex(base)); return `linear-gradient(90deg, ${c}00, ${c}), repeating-conic-gradient(#888 0 25%, #ccc 0 50%) 0 0 / 8px 8px`; }
  const n = ch === 'hue' ? 13 : 7;
  const stops = Array.from({ length: n }, (_, i) => withChannel(base, ch, lo + ((hi - lo) * i) / (n - 1), relative));
  return `linear-gradient(90deg, ${stops.join(', ')})`;
}

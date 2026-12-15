// Color conversions shared by the Color panel, the color wheel and the swatch tools.
export function rgbToHsb(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((hh * 60) + 360) % 360, mx ? (d / mx) * 100 : 0, mx * 100];
}
export function hsbToRgb(hh: number, s: number, v: number): [number, number, number] {
  s /= 100; v /= 100;
  const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const [hh] = rgbToHsb(r * 255, g * 255, b * 255);
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [hh, s * 100, l * 100];
}
export function hslToRgb(hh: number, s: number, l: number): [number, number, number] {
  s /= 100; l /= 100;
  const v = l + s * Math.min(l, 1 - l), sv = v ? 2 * (1 - l / v) : 0;
  return hsbToRgb(hh, sv * 100, v * 100);
}
export function rgbToCmyk(r: number, g: number, b: number): [number, number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  return [((1 - r - k) / (1 - k)) * 100, ((1 - g - k) / (1 - k)) * 100, ((1 - b - k) / (1 - k)) * 100, k * 100];
}
export function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [255 * (1 - c / 100) * (1 - k / 100), 255 * (1 - m / 100) * (1 - k / 100), 255 * (1 - y / 100) * (1 - k / 100)];
}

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

// Color formats for color boxes and the picker: HSV (default), HEX, RGB, CMYK, HSL. One place writes a color as text
// and reads typed text back, whatever the person types (any format, CSS colors, names).
import { hexToRgb, parseColor, rgbToHex } from '../../drawing/src/renderer/paint';
import { cmykToRgb, hslToRgb, hsbToRgb, rgbToCmyk, rgbToHsb, rgbToHsl } from './colormath';
import type { PickerShape } from './colorshapes';

export interface ColorPrefs { colorFormat?: string; colorPicker?: string; recentColors?: string[] }
let read: () => ColorPrefs = () => ({}), write: (p: ColorPrefs, quiet?: boolean) => void = () => {};
/** Where the app keeps the picker's shape, the format and (if it lists them) the recent colors. */
export function setColorMemory(get: () => ColorPrefs, set: (p: ColorPrefs, quiet?: boolean) => void) { read = get; write = set; }

export type ColorFormat = 'hsv' | 'hex' | 'rgb' | 'cmyk' | 'hsl';
export const COLOR_FORMATS: [ColorFormat, string][] = [['hsv', 'HSV'], ['hex', 'HEX'], ['rgb', 'RGB'], ['cmyk', 'CMYK'], ['hsl', 'HSL']];
export const colorFormat = (): ColorFormat => (COLOR_FORMATS.find((f) => f[0] === read().colorFormat)?.[0]) ?? 'hsv';
const fmtListeners = new Set<() => void>();
export function setColorFormat(f: ColorFormat) { write({ colorFormat: f }); fmtListeners.forEach((fn) => fn()); }
/** The picker's shape (square, triangle, ring, wheel, sliders); picked together with the format in the picker's menu. */
export const pickerShape = (): PickerShape => (PICKER_MENU.find((m) => m.shape === read().colorPicker)?.shape) ?? 'square';
export function setPicker(shape: PickerShape, f: ColorFormat) { write({ colorPicker: shape }); setColorFormat(f); }
/** The picker menu: groups are shapes, entries the format its boxes show (value `shape:format`). */
export const PICKER_MENU: { shape: PickerShape; label: string; formats: ColorFormat[] }[] = [
  { shape: 'square', label: 'Square', formats: ['hsv', 'hsl', 'hex', 'rgb', 'cmyk'] },
  { shape: 'triangle', label: 'Triangle', formats: ['hsv', 'hex', 'rgb'] },
  { shape: 'ring', label: 'Ring', formats: ['hsv', 'hsl', 'hex', 'rgb'] },
  { shape: 'wheel', label: 'Wheel', formats: ['hsv', 'hsl', 'hex', 'rgb'] },
  { shape: 'sliders', label: 'Sliders', formats: ['hsv', 'hsl', 'rgb', 'cmyk'] },
];
/** Redraw when the format changes anywhere (every color box follows one setting). */
export function onColorFormat(fn: () => void) { fmtListeners.add(fn); return () => fmtListeners.delete(fn); }

const R = Math.round;
/** A color written in a format: `0° 83% 83%`, `D32424`, `211 36 36`, `0 83 83 17`. */
export function formatColor(hex: string, f: ColorFormat = colorFormat(), cmyk?: [number, number, number, number]): string {
  const [r, g, b] = hexToRgb(hex);
  switch (f) {
    case 'hex': return hex.replace('#', '').toUpperCase();
    case 'rgb': return `${r} ${g} ${b}`;
    case 'cmyk': { const c = cmyk ?? rgbToCmyk(r, g, b); return c.map((v) => R(v)).join(' '); }
    case 'hsl': { const [hh, s, l] = rgbToHsl(r, g, b); return `${R(hh)}° ${R(s)}% ${R(l)}%`; }
    default: { const [hh, s, v] = rgbToHsb(r, g, b); return `${R(hh)}° ${R(s)}% ${R(v)}%`; }
  }
}

/** Read a typed color: numbers in the box's format, hex (3/6/8 digits), `rgb()`/`hsl()`, names. Null when unreadable. */
export function readColor(text: string, f: ColorFormat = colorFormat()): { color: string; alpha?: number; cmyk?: [number, number, number, number] } | null {
  const t = text.trim();
  if (!t) return null;
  const hex = t.replace(/^#/, '');
  if (/^[0-9a-f]{3}$|^[0-9a-f]{6}$|^[0-9a-f]{8}$/i.test(hex) && (f === 'hex' || /[a-f]/i.test(hex) || t.startsWith('#') || hex.length !== 3)) {
    const p = parseColor(`#${hex}`);
    if (p) return p.alpha < 1 ? { color: p.color, alpha: p.alpha } : { color: p.color };
  }
  if (/^[a-z]+\(/i.test(t) || /^[a-z]+$/i.test(t)) {
    const m = /^(hsv|hsb|cmyk)\(([^)]*)\)$/i.exec(t);
    if (m) return readColor(m[2], m[1].toLowerCase() === 'cmyk' ? 'cmyk' : 'hsv');
    const p = parseColor(t);
    return p ? { color: p.color, alpha: p.alpha < 1 ? p.alpha : undefined } : null;
  }
  const n = t.replace(/[°%]/g, ' ').split(/[\s,;/]+/).filter(Boolean).map(Number);
  if (n.some((v) => !Number.isFinite(v))) return null;
  const cl = (v: number, hi: number) => Math.max(0, Math.min(hi, v));
  if (f === 'cmyk' && n.length >= 4) { const c = n.slice(0, 4).map((v) => cl(v, 100)) as [number, number, number, number]; return { color: rgbToHex(...cmykToRgb(...c)), cmyk: c }; }
  if (n.length < 3) return null;
  const [a, b, c] = n;
  if (f === 'rgb' || f === 'hex') return { color: rgbToHex(cl(a, 255), cl(b, 255), cl(c, 255)) };
  if (f === 'hsl') return { color: rgbToHex(...hslToRgb(((a % 360) + 360) % 360, cl(b, 100), cl(c, 100))) };
  return { color: rgbToHex(...hsbToRgb(((a % 360) + 360) % 360, cl(b, 100), cl(c, 100))) };
}

/** Remember a color in the Recent row (newest first, 16 kept). */
export function rememberColor(hex: string) {
  const list = [hex.toLowerCase(), ...(read().recentColors ?? []).filter((c) => c !== hex.toLowerCase())].slice(0, 16);
  write({ recentColors: list }, true);
}

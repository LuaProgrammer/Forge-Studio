// Interface themes, shared by VectorForge and MotionForge (SurfacePaint rewrites its stylesheet's own grays, which are this
// file's `forge` ones): a theme is a hue / saturation tint for the grays, a lift (lighter or darker backgrounds), an optional
// accent and a light flag that turns the grays around. An app gives the grays its stylesheet uses (`Levels`); without a theme
// accent it shows its own. `FORGE` is the look of the suite: one dark gray in every app, with an accent per app.
export interface Theme {
  id: string; name: string; light?: boolean; hue?: number; sat?: number; lift?: number; accent?: string; custom?: boolean;
  /** Exact gray levels (0–255) where the theme doesn't follow the formula. */
  levels?: Partial<Record<string, number>>;
}
/** The suite's dark gray: window, panels, fields, lines, text. */
export const FORGE = {
  win: 0x18, panel: 0x25, raised: 0x2c, head: 0x20, field: 0x1b, button: 0x33, hover: 0x34, row: 0x3e, line: 0x11, edge: 0x3a, board: 0x1e, ruler: 0x20, text: 0xcd, bright: 0xf2, muted: 0xa3, faint: 0x7c,
};
/** The themes every app offers after its own first ones. */
export const THEMES: Theme[] = [
  { id: 'dark', name: 'Dark', lift: -0.125 },
  { id: 'medium-dark', name: 'Medium Dark (Illustrator)' },
  { id: 'medium-light', name: 'Medium Light', light: true, lift: -0.02 },
  { id: 'light', name: 'Light', light: true, lift: 0.17 },
  { id: 'graphite', name: 'Graphite', lift: -0.07, hue: 220, sat: 0.04 },
  { id: 'midnight', name: 'Midnight blue', hue: 222, sat: 0.24, lift: -0.1 },
  { id: 'nord', name: 'Nordic slate', hue: 214, sat: 0.17, lift: -0.04, accent: '#5e9cc8' },
  { id: 'plum', name: 'Plum', hue: 268, sat: 0.18, lift: -0.08, accent: '#9d6bf0' },
  { id: 'forest', name: 'Forest', hue: 148, sat: 0.14, lift: -0.08, accent: '#3fa36b' },
  { id: 'mocha', name: 'Mocha', hue: 26, sat: 0.18, lift: -0.07, accent: '#d0844a' },
  { id: 'paper', name: 'Paper (warm light)', light: true, hue: 40, sat: 0.3, lift: 0.12, accent: '#c06a28' },
  { id: 'frost', name: 'Frost (cool light)', light: true, hue: 210, sat: 0.32, lift: 0.12 },
];
/** The app's CSS variables: their gray level (0–255) in the Medium Dark design, and whether it is a background or text. */
export type Levels = Record<string, [level: number, kind: 'bg' | 'fg']>;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
const toHex = (c: number[]) => `#${c.map(hex2).join('')}`;
const rgbOf = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
function hsl(hue: number, s: number, l: number): number[] {
  l = clamp01(l);
  const a = s * Math.min(l, 1 - l), f = (n: number) => { const k = (n + hue / 30) % 12; return (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255; };
  return [f(0), f(8), f(4)];
}
/** `a` with `k` (0…1) of `b` in it. */
export const mix = (a: string, b: string, k: number) => { const p = rgbOf(a), q = rgbOf(b); return toHex(p.map((v, i) => v + (q[i] - v) * k)); };
export const hexA = (x: string, a: number) => `rgba(${rgbOf(x).join(', ')}, ${a})`;

/** A gray level in the theme: tinted, lifted, or for a light theme turned around (text dark, panels light). */
export function mapGray(v: number, kind: 'bg' | 'fg', t: Theme, shift: number): string {
  const L = v / 255, hue = t.hue ?? 0, s = t.sat ?? 0;
  if (t.light) {
    const l = kind === 'bg' ? 0.985 - L * 0.75 + (t.lift ?? 0) + shift : 1.04 - L;
    return toHex(hsl(hue, kind === 'bg' ? s : s * 0.35, kind === 'bg' ? Math.min(0.97, l) : Math.max(0.05, l)));
  }
  return toHex(hsl(hue, kind === 'bg' ? s : s * 0.25, kind === 'bg' ? L + (t.lift ?? 0) + shift : L));
}
/** The app's variables in a theme. `brightness`: -1…1, the slider in Preferences. */
export function grays(levels: Levels, t: Theme, brightness = 0): Record<string, string> {
  const b = Math.max(-1, Math.min(1, brightness)), shift = (b * (b < 0 ? 24 : 46)) / 255, out: Record<string, string> = {};
  for (const [k, [v, kind]] of Object.entries(levels)) {
    const exact = t.levels?.[k], at = exact === undefined ? 0 : exact + (kind === 'bg' ? shift * 255 : 0);
    out[k] = exact === undefined ? mapGray(v, kind, t, shift) : toHex([at, at, at]);
  }
  return out;
}

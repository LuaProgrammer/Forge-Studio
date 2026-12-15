// Interface themes, brightness and corner radius (Edit › Preferences › Interface), from VectorForge, so the suite
// looks the same: a theme is a hue / saturation tint for the grays, a lift (lighter or darker backgrounds), an
// optional accent and a light flag that turns the grays around. The stylesheet only uses the variables written here.
import { BRAND } from '../brand';
import { clamp } from '../core/util';
import { Prefs, onPrefs, setPrefs } from '../state/prefs';
import { UI } from './ui';

export interface Theme { id: string; name: string; light?: boolean; hue?: number; sat?: number; lift?: number; accent?: string; custom?: boolean; /** Exact gray levels (0–255) where the theme doesn't follow the formula. */ levels?: Partial<Record<string, number>> }

export const THEMES: Theme[] = [
  // MotionForge's own dark gray, as the app has always looked.
  { id: 'motion-dark', name: `${BRAND.name} Dark`, levels: { '--bg': 0x2b, '--panel': 0x38, '--panel-hi': 0x43, '--input': 0x2a, '--border': 0x23, '--line': 0x4a, '--text': 0xe3, '--dim': 0xa6, '--paste': 0x28, '--hover': 0x4a, '--row': 0x50, '--tool-on': 0x25, '--menu': 0x3e } },
  { id: 'darkest', name: 'Darkest', lift: -0.19 },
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
export const allThemes = (): Theme[] => [...THEMES, ...(Prefs.customThemes ?? [])];
export const themeOf = (id?: string) => allThemes().find((t) => t.id === id) ?? THEMES[0];

/** Interface gray levels (0–255) of the Medium Dark design every theme is derived from. */
const LEVELS: Record<string, [number, 'bg' | 'fg']> = {
  '--bg': [0x3e, 'bg'],        // menu bar, document tabs
  '--panel': [0x53, 'bg'],     // panels and tool column
  '--panel-hi': [0x5a, 'bg'],  // raised strips, hovered rows
  '--input': [0x45, 'bg'],     // text fields, dropdowns
  '--border': [0x34, 'bg'],    // separators
  '--line': [0x6c, 'bg'],      // borders on raised items
  '--paste': [0x4c, 'bg'],     // canvas around the composition
  '--hover': [0x68, 'bg'],
  '--row': [0x6e, 'bg'],       // selected rows
  '--tool-on': [0x3a, 'bg'],
  '--menu': [0x55, 'bg'],
  '--text': [0xe0, 'fg'],
  '--dim': [0xb8, 'fg'],
};

const hex2 = (n: number) => Math.round(clamp(n, 0, 255)).toString(16).padStart(2, '0');
function hsl(h: number, s: number, l: number): [number, number, number] {
  l = clamp(l, 0, 1);
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const toHex = (c: number[]) => '#' + c.map(hex2).join('');

/** A gray level in the theme: tinted, lifted, or for a light theme turned around (text dark, panels light). */
function mapGray(v: number, kind: 'bg' | 'fg', t: Theme, shift: number): string {
  const L = v / 255, h = t.hue ?? 0, s = t.sat ?? 0;
  if (t.light) {
    const l = kind === 'bg' ? 0.985 - L * 0.75 + (t.lift ?? 0) + shift : 1.04 - L;
    return toHex(hsl(h, kind === 'bg' ? s : s * 0.35, kind === 'bg' ? Math.min(0.97, l) : Math.max(0.05, l)));
  }
  const l = kind === 'bg' ? L + (t.lift ?? 0) + shift : L;
  return toHex(hsl(h, kind === 'bg' ? s : s * 0.25, l));
}

const rgbOf = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const mix = (a: string, b: string, k: number) => { const p = rgbOf(a), q = rgbOf(b); return toHex(p.map((v, i) => v + (q[i] - v) * k)); };
const hexA = (x: string, a: number) => { const [r, g, b] = rgbOf(x); return `rgba(${r}, ${g}, ${b}, ${a})`; };

export function themeVars(t: Theme, brightness = 0): Record<string, string> {
  const shift = (brightness * (brightness < 0 ? 24 : 46)) / 255;
  const out: Record<string, string> = {};
  for (const [k, [v, kind]] of Object.entries(LEVELS)) {
    const exact = t.levels?.[k];
    out[k] = exact === undefined ? mapGray(v, kind, t, shift) : toHex([0, 0, 0].map(() => exact + (kind === 'bg' ? shift * 255 : 0)));
  }
  const accent = t.accent ?? BRAND.accentColor;
  out['--accent'] = accent;
  out['--accent-hi'] = mix(accent, t.light ? '#000000' : '#ffffff', 0.18);
  // The property picked in the timeline: a lighter row.
  out['--row-cur'] = mix(out['--bg'], t.light ? '#000000' : '#ffffff', 0.16);
  out['--accent-soft'] = hexA(accent, t.light ? 0.2 : 0.28);
  out['--shadow'] = t.light ? 'rgba(0,0,0,.2)' : 'rgba(0,0,0,.5)';
  out['--glow'] = t.light ? 'rgba(0,0,0,.07)' : 'rgba(255,255,255,.06)';
  out['--text-hi'] = t.light ? '#000000' : '#ffffff';
  return out;
}

export function applyTheme() {
  const t = themeOf(Prefs.theme);
  const vars = themeVars(t, clamp(+Prefs.uiBrightness || 0, -1, 1));
  const st = document.documentElement.style;
  for (const [k, v] of Object.entries(vars)) st.setProperty(k, v);
  if (!Prefs.pasteboardMatchesUI) st.setProperty('--paste', t.light ? '#d6d6d6' : '#282828');
  st.setProperty('--r', `${clamp(Prefs.uiRadius ?? 3, 0, 10)}px`);
  st.colorScheme = t.light ? 'light' : 'dark';
  document.documentElement.dataset.theme = t.id;
  document.body.classList.toggle('theme-light', !!t.light);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--bg']);
  // The canvases draw with these colors.
  UI.themeChanged();
}
export const setTheme = (id: string) => setPrefs({ theme: themeOf(id).id });
export function cycleTheme(dir: number) {
  const all = allThemes(), i = all.findIndex((t) => t.id === themeOf(Prefs.theme).id);
  setTheme(all[clamp(i + dir, 0, all.length - 1)].id);
}

/** Colors for a theme preview card: window, panel, text, accent. */
export function themeSwatch(t: Theme) {
  const v = themeVars(t);
  return { win: v['--bg'], panel: v['--panel'], text: v['--text'], accent: v['--accent'] };
}

/** One of the theme's colors, for canvas drawing (`cssVar('accent')`). */
export const cssVar = (n: string) => getComputedStyle(document.documentElement).getPropertyValue('--' + n).trim();
/** The theme's accent at an opacity, for canvas overlays (marquees, highlights). */
export const accentA = (a: number) => { const c = cssVar('accent'); return /^#[0-9a-f]{6}$/i.test(c) ? hexA(c, a) : `rgba(123, 97, 255, ${a})`; };

let last = '';
const look = () => JSON.stringify([Prefs.theme, Prefs.uiBrightness, Prefs.uiRadius, Prefs.pasteboardMatchesUI, Prefs.customThemes]);
/** Apply the saved theme now, and again whenever one of its preferences changes. */
export function initTheme() {
  last = look();
  applyTheme();
  onPrefs(() => { const k = look(); if (k !== last) { last = k; applyTheme(); } });
}

// Interface themes, brightness and corner radius (Edit › Preferences › Interface). Same model as SurfacePaint:
// a theme is a hue/saturation tint for the grays, a lift (lighter/darker backgrounds), an optional accent and a light
// flag that turns the grays around. The stylesheet only uses the variables written here, so every panel follows.
// Default is Illustrator's "Medium Dark" gray; Dark / Medium Light / Light match its other brightness steps.
import { PREFS, onPrefs } from './prefs';

export interface Theme { id: string; name: string; light?: boolean; hue?: number; sat?: number; lift?: number; accent?: string; custom?: boolean }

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
export const allThemes = (): Theme[] => [...THEMES, ...(PREFS.customThemes ?? [])];
export const themeOf = (id?: string) => allThemes().find((t) => t.id === id) ?? THEMES[1];

/** Interface gray levels (0–255) of the Medium Dark design every theme is derived from. */
const LEVELS: Record<string, [number, 'bg' | 'fg']> = {
  '--win': [0x3e, 'bg'],        // menu bar, document tabs, status bar
  '--panel': [0x53, 'bg'],      // panels and tool bar
  '--panel-2': [0x5a, 'bg'],    // panel headers, raised strips
  '--head': [0x47, 'bg'],       // panel tab strips
  '--field': [0x45, 'bg'],      // text fields, dropdowns
  '--field-2': [0x62, 'bg'],    // buttons
  '--hover': [0x68, 'bg'],
  '--line': [0x34, 'bg'],       // separators
  '--line-2': [0x6c, 'bg'],     // borders on raised items
  '--pasteboard': [0x4c, 'bg'], // canvas around the artboard
  '--ruler': [0x47, 'bg'],
  '--text': [0xe0, 'fg'],
  '--text-hi': [0xfa, 'fg'],
  '--muted': [0xb8, 'fg'],
  '--faint': [0x90, 'fg'],
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
function hsl(h: number, s: number, l: number): [number, number, number] {
  l = clamp01(l);
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const toHex = (c: number[]) => '#' + c.map(hex2).join('');

/** A gray level in the theme: tinted, lifted, or for a light theme turned around (text dark, panels light). */
export function mapGray(v: number, kind: 'bg' | 'fg', t: Theme, shift: number): string {
  const L = v / 255, h = t.hue ?? 0, s = t.sat ?? 0;
  if (t.light) {
    const l = kind === 'bg' ? 0.985 - L * 0.75 + (t.lift ?? 0) + shift : 1.04 - L;
    return toHex(hsl(h, kind === 'bg' ? s : s * 0.35, kind === 'bg' ? Math.min(0.97, l) : Math.max(0.05, l)));
  }
  const l = kind === 'bg' ? L + (t.lift ?? 0) + shift : L;
  return toHex(hsl(h, kind === 'bg' ? s : s * 0.25, l));
}

export function themeVars(t: Theme, brightness = 0): Record<string, string> {
  const shift = (brightness * (brightness < 0 ? 24 : 46)) / 255;
  const out: Record<string, string> = {};
  for (const [k, [v, kind]] of Object.entries(LEVELS)) out[k] = mapGray(v, kind, t, shift);
  const accent = t.accent ?? (t.light ? '#1473e6' : '#2d8ceb');
  out['--accent'] = accent;
  out['--accent-hi'] = mix(accent, '#ffffff', 0.18);
  out['--accent-soft'] = hexA(accent, t.light ? 0.16 : 0.22);
  out['--sel-row'] = hexA(accent, t.light ? 0.2 : 0.32);
  out['--shadow'] = t.light ? 'rgba(0,0,0,.18)' : 'rgba(0,0,0,.45)';
  out['--glow'] = t.light ? 'rgba(0,0,0,.06)' : 'rgba(255,255,255,.06)';
  return out;
}

export function applyTheme() {
  const t = themeOf(PREFS.theme);
  const vars = themeVars(t, Math.max(-1, Math.min(1, +PREFS.uiBrightness || 0)));
  const st = document.documentElement.style;
  for (const [k, v] of Object.entries(vars)) st.setProperty(k, v);
  if (!PREFS.pasteboardMatchesUI) st.setProperty('--pasteboard', t.light ? '#d6d6d6' : '#2a2a2a');
  st.setProperty('--r', `${Math.max(0, Math.min(10, PREFS.uiRadius ?? 2))}px`);
  st.colorScheme = t.light ? 'light' : 'dark';
  document.documentElement.dataset.theme = t.id;
  document.body?.classList.toggle('theme-light', !!t.light);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', vars['--win']);
}

/** Colors for a theme preview swatch: window, panel, text, accent. */
export function themeSwatch(t: Theme) {
  const v = themeVars(t);
  return { win: v['--win'], panel: v['--panel'], text: v['--text'], accent: v['--accent'] };
}

const rgbOf = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const mix = (a: string, b: string, k: number) => { const p = rgbOf(a), q = rgbOf(b); return '#' + p.map((v, i) => hex2(v + (q[i] - v) * k)).join(''); };
const hexA = (x: string, a: number) => { const [r, g, b] = rgbOf(x); return `rgba(${r}, ${g}, ${b}, ${a})`; };

let last = '';
onPrefs(() => {
  const k = JSON.stringify([PREFS.theme, PREFS.uiBrightness, PREFS.uiRadius, PREFS.pasteboardMatchesUI, PREFS.customThemes]);
  if (k !== last) { last = k; applyTheme(); }
});

// Interface themes, brightness and corner radius (Edit › Preferences › Interface), the suite's
// (packages/controls/src/theme.ts): a theme is a hue / saturation tint for the grays, a lift (lighter or darker backgrounds), an
// optional accent and a light flag that turns the grays around. The stylesheet only uses the variables written here.
import { FORGE, grays, hexA, mix, THEMES as SHARED, type Levels, type Theme } from '@forge/controls/theme';
import { BRAND } from '../brand';
import { clamp } from '@forge/motion/core/util';
import { Prefs, onPrefs, setPrefs } from '../state/prefs';
import { UI } from './ui';

export type { Theme } from '@forge/controls/theme';

export const THEMES: Theme[] = [
  // The look every app of the suite starts with.
  { id: 'forge', name: 'Forge Dark', levels: { '--bg': FORGE.win, '--panel': FORGE.panel, '--panel-hi': FORGE.raised, '--input': FORGE.field, '--border': FORGE.line, '--line': FORGE.edge, '--text': FORGE.text, '--dim': FORGE.muted, '--paste': FORGE.board, '--hover': FORGE.hover, '--row': FORGE.row, '--tool-on': FORGE.line, '--menu': FORGE.raised } },
  // The gray MotionForge had before the suite shared one.
  { id: 'motion-dark', name: `${BRAND.name} Dark`, levels: { '--bg': 0x2b, '--panel': 0x38, '--panel-hi': 0x43, '--input': 0x2a, '--border': 0x23, '--line': 0x4a, '--text': 0xe3, '--dim': 0xa6, '--paste': 0x28, '--hover': 0x4a, '--row': 0x50, '--tool-on': 0x25, '--menu': 0x3e } },
  { id: 'darkest', name: 'Darkest', lift: -0.19 },
  ...SHARED,
];
export const allThemes = (): Theme[] => [...THEMES, ...(Prefs.customThemes ?? [])];
export const themeOf = (id?: string) => allThemes().find((t) => t.id === id) ?? THEMES[0];

/** Interface gray levels (0–255) of the Medium Dark design every theme is derived from. */
const LEVELS: Levels = {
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

export function themeVars(t: Theme, brightness = 0): Record<string, string> {
  const out = grays(LEVELS, t, brightness);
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

// Interface themes, brightness and corner radius (Edit › Preferences › Interface). Same model as SurfacePaint:
// a theme is a hue/saturation tint for the grays, a lift (lighter/darker backgrounds), an optional accent and a light
// flag that turns the grays around. The stylesheet only uses the variables written here, so every panel follows.
// The themes and their math are the suite's (packages/controls/src/theme.ts); the first one is the look all its apps share.
// Medium Dark is Illustrator's gray, Dark / Medium Light / Light its other brightness steps.
import { FORGE, grays, hexA, mix, THEMES as SHARED, type Levels, type Theme } from '@forge/controls/theme';
import { BRAND } from '../brand';
import { PREFS, onPrefs } from './prefs';

export type { Theme } from '@forge/controls/theme';

export const THEMES: Theme[] = [
  // The look every app of the suite starts with.
  { id: 'forge', name: 'Forge Dark', levels: { '--win': FORGE.win, '--panel': FORGE.panel, '--panel-2': FORGE.raised, '--head': FORGE.head, '--field': FORGE.field, '--field-2': FORGE.button, '--hover': FORGE.hover, '--line': FORGE.line, '--line-2': FORGE.edge, '--pasteboard': FORGE.board, '--ruler': FORGE.ruler, '--text': FORGE.text, '--text-hi': FORGE.bright, '--muted': FORGE.muted, '--faint': FORGE.faint } },
  ...SHARED,
];
export const allThemes = (): Theme[] => [...THEMES, ...(PREFS.customThemes ?? [])];
export const themeOf = (id?: string) => allThemes().find((t) => t.id === id) ?? THEMES[0];

/** Interface gray levels (0–255) of the Medium Dark design every theme is derived from. */
const LEVELS: Levels = {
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

export function themeVars(t: Theme, brightness = 0): Record<string, string> {
  const out = grays(LEVELS, t, brightness);
  const accent = t.accent ?? (t.light ? mix(BRAND.accentColor, '#000000', 0.12) : BRAND.accentColor);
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

let last = '';
onPrefs(() => {
  const k = JSON.stringify([PREFS.theme, PREFS.uiBrightness, PREFS.uiRadius, PREFS.pasteboardMatchesUI, PREFS.customThemes]);
  if (k !== last) { last = k; applyTheme(); }
});

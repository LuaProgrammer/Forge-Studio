// Interface themes and brightness (Edit › Preferences › Interface). The app's stylesheet is read once: every neutral
// gray it uses (panels, fields, lines, headers, text…) is remembered, then rewritten for the chosen theme: tinted for
// the colored dark themes, turned around for the light ones. The brightness slider (like After Effects' Appearance ›
// Brightness) moves the interface grays lighter or darker on top. Accent and status colors, and the 3D and 2D views,
// stay as they are (a theme may bring its own accent).
import { PREFS } from '../core/prefs';
import { bus } from '../util';

export interface Theme { id: string; name: string; light?: boolean; /** hue (degrees) and saturation (0–1) of the grays */ hue?: number; sat?: number; /** lightness added to the backgrounds (0–1) */ lift?: number; accent?: string; /** made in Preferences (kept in PREFS.customThemes) */ custom?: boolean }
export const THEMES: Theme[] = [
  { id: 'default', name: 'Substance gray' },
  { id: 'graphite', name: 'Graphite (darker)', lift: -0.035 },
  { id: 'midnight', name: 'Midnight blue', hue: 222, sat: 0.24 },
  { id: 'nord', name: 'Nordic slate', hue: 214, sat: 0.17, lift: 0.04, accent: '#5e9cc8' },
  { id: 'plum', name: 'Plum', hue: 268, sat: 0.18, lift: 0.01, accent: '#9d6bf0' },
  { id: 'forest', name: 'Forest', hue: 148, sat: 0.14, accent: '#3fa36b' },
  { id: 'mocha', name: 'Mocha', hue: 26, sat: 0.18, lift: 0.01, accent: '#d0844a' },
  { id: 'ocean', name: 'Deep ocean', hue: 196, sat: 0.3, accent: '#2bb3c9' },
  { id: 'dracula', name: 'Vampire', hue: 250, sat: 0.2, lift: 0.015, accent: '#bd93f9' },
  { id: 'solar', name: 'Solar dark', hue: 192, sat: 0.45, lift: 0.01, accent: '#c99a1a' },
  { id: 'crimson', name: 'Crimson', hue: 352, sat: 0.16, accent: '#e0504f' },
  { id: 'olive', name: 'Olive drab', hue: 70, sat: 0.14, accent: '#9fb33c' },
  { id: 'carbon', name: 'Carbon (high contrast)', lift: -0.06, accent: '#ffb000' },
  { id: 'steel', name: 'Steel (lighter dark)', hue: 210, sat: 0.06, lift: 0.07, accent: '#4a90e2' },
  { id: 'light', name: 'Light', light: true },
  { id: 'paper', name: 'Paper (warm light)', light: true, hue: 40, sat: 0.3, accent: '#c06a28' },
  { id: 'frost', name: 'Frost (cool light)', light: true, hue: 210, sat: 0.32 },
  { id: 'sakura', name: 'Sakura (pink light)', light: true, hue: 340, sat: 0.35, accent: '#d14f86' },
  { id: 'mint', name: 'Mint (green light)', light: true, hue: 150, sat: 0.28, accent: '#279e6a' },
];
/** The built-in themes and the ones you made. */
export const allThemes = (): Theme[] => [...THEMES, ...(PREFS.customThemes ?? [])];
export const themeOf = (id?: string) => allThemes().find((t) => t.id === id) || THEMES[0];

/** How far the grays move at the ends of the brightness slider (in 0-255 steps): less room downwards. */
const LIGHTER = 46, DARKER = 24;
/** Grays up to this level are interface backgrounds and lines; lighter ones are text. */
const MAX_GREY = 0x70;

interface Slot { style: CSSStyleDeclaration; prop: string; value: string; priority: string }
let slots: Slot[] | null = null;
const COLOR = /#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,\s*[\d.]+\s*)?\)/gi;
const neutral = (r: number, g: number, b: number) => Math.max(r, g, b) - Math.min(r, g, b) <= 10;
// pure black (behind alpha pictures) and pure white (text on the accent) stay as they are
const isGrey = (c: number[]) => neutral(c[0], c[1], c[2]) && Math.max(...c) > 0 && Math.min(...c) < 255;
const translucent = (a?: string) => !!a && parseFloat(a.replace(',', '')) < 1;
function parse(_m: string, hex?: string, r?: string, g?: string, b?: string): [number, number, number] | null {
  if (hex) { const h = hex.length === 3 ? hex.split('').map((x) => x + x).join('') : hex; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  if (r != null) return [+r, +g!, +b!];
  return null;
}
/** Lightness (0–1) of a color. */
const lightness = (c: number[]) => (Math.max(...c) + Math.min(...c)) / 510;
/** A dark colored background (selection blues, dark status tints): light themes lighten these too. */
const darkTint = (c: number[]) => !neutral(c[0], c[1], c[2]) && lightness(c) < 0.32;
const rgbOf = (x: string) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
/** Hue (degrees), saturation and lightness (0–1) of a color. */
function toHsl(c: number[]): [number, number, number] {
  const [r, g, b] = c.map((x) => x / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const hue = d === 0 ? 0 : mx === r ? 60 * (((g - b) / d) % 6) : mx === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4);
  return [(hue + 360) % 360, s, l];
}
/** The design's blue family (the accent and its selection tints, hovers and focus rings): a theme's accent repaints it. */
const ACCENT_HSL = toHsl([0x2f, 0x80, 0xe0]);
const isBlue = (c: number[]) => { const [hh, s] = toHsl(c); return s > 0.35 && hh >= 195 && hh <= 235; };
const touches = (v: string) => { let found = false; v.replace(COLOR, (m, hex, r, g, b, a) => { const c = parse(m, hex, r, g, b); if (c && (isGrey(c) || isBlue(c) || (!translucent(a) && darkTint(c)) || (translucent(a) && Math.min(...c) >= 250))) found = true; return m; }); return found; };
/** Every style value in the app's own stylesheet with a gray in it. */
function collect(): Slot[] {
  const out: Slot[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if ((rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
      const st = (rule as CSSStyleRule).style; if (!st) continue;
      if ((rule as CSSStyleRule).selectorText?.includes('theme-light')) continue;   // written for the light themes already
      for (let i = 0; i < st.length; i++) { const prop = st[i]; const value = st.getPropertyValue(prop); if (value && touches(value)) out.push({ style: st, prop, value, priority: st.getPropertyPriority(prop) }); }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) { let rules: CSSRuleList | null = null; try { rules = sheet.cssRules; } catch { continue; } if (rules) walk(rules); }
  return out;
}
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
function hsl(h: number, s: number, l: number): [number, number, number] {
  l = clamp01(l); const a = s * Math.min(l, 1 - l); const f = (n: number) => { const k = (n + h / 30) % 12; return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
/** A gray (0–255 level) in the theme: tinted, lifted, or for a light theme turned around. */
function mapGrey(v: number, t: Theme, shift: number): [number, number, number] {
  const L = v / 255; const bg = v <= MAX_GREY; const h = t.hue ?? 0, s = t.sat ?? 0;
  if (t.light) {
    // backgrounds become light (the darkest, the lines and edges, a mid gray); text becomes dark
    const l = bg ? (v <= 0x14 ? 0.72 : 0.985 - L * 0.75) + shift : 1.02 - L;
    return hsl(h, bg ? s : s * 0.35, l);
  }
  const l = bg ? L + (t.lift || 0) + shift : L;
  return hsl(h, bg ? s : s * 0.25, l);
}
/** Apply the theme and brightness from Preferences. */
export function applyTheme() {
  const t = themeOf(PREFS.theme); const b = Math.max(-1, Math.min(1, +PREFS.uiBrightness || 0));
  const plain = t.id === 'default' && !b;
  // A theme with its own accent: every blue in the design takes the accent's hue, its saturation scaled the same way.
  const acc = t.accent ? toHsl(rgbOf(t.accent)) : null;
  const recolor = (c: [number, number, number]): [number, number, number] => {
    if (!acc || !isBlue(c)) return c;
    const [, s, l] = toHsl(c), k = ACCENT_HSL[1] > 0 ? acc[1] / ACCENT_HSL[1] : 1;
    // Lightness follows the accent's too (a pale accent pales its tints), half as much as the difference.
    return hsl(acc[0], Math.max(0, Math.min(1, s * k)), Math.max(0, Math.min(1, l + (acc[2] - ACCENT_HSL[2]) * 0.5)));
  };
  if (!slots) { if (plain) return; slots = collect(); }
  const shift = (b * (b < 0 ? DARKER : LIGHTER)) / 255;
  for (const sl of slots) {
    const v = plain ? sl.value : sl.value.replace(COLOR, (m0, hex, r, g, bb, a) => {
      const c0 = parse(m0, hex, r, g, bb); if (!c0) return m0;
      const c = recolor(c0), moved = c !== c0;
      const m = !moved ? m0 : a ? `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}${a})` : `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;
      if (translucent(a)) {
        // see-through white (hover glows) is see-through black on a light theme
        if (t.light && Math.min(...c) >= 250) return `rgba(0, 0, 0${a.replace(/[\d.]+/, (x) => String(Math.round(parseFloat(x) * 0.9 * 1000) / 1000))})`;
        return m;
      }
      if (darkTint(c)) {
        if (!t.light) return m;
        // keep its hue, as a mid tone: the white text selections use still reads on it, and so does dark text
        const mx = Math.max(...c) / 255, mn = Math.min(...c) / 255, l = (mx + mn) / 2, d = mx - mn; const sat = d / (1 - Math.abs(2 * l - 1) || 1);
        const [r1, g1, b1] = c.map((x) => x / 255); const hue = d === 0 ? 0 : mx === r1 ? 60 * (((g1 - b1) / d) % 6) : mx === g1 ? 60 * ((b1 - r1) / d + 2) : 60 * ((r1 - g1) / d + 4);
        const [nr, ng, nb] = hsl((hue + 360) % 360, Math.min(0.6, sat), 0.56 + l * 0.35);
        return a ? `rgba(${Math.round(nr)}, ${Math.round(ng)}, ${Math.round(nb)}${a})` : `#${hex2(nr)}${hex2(ng)}${hex2(nb)}`;
      }
      if (!isGrey(c)) return m;
      const lvl = (c[0] + c[1] + c[2]) / 3; if (!t.light && t.id === 'default' && lvl > MAX_GREY) return m;
      const [nr, ng, nb] = mapGrey(lvl, t, shift);
      return a ? `rgba(${Math.round(nr)}, ${Math.round(ng)}, ${Math.round(nb)}${a})` : `#${hex2(nr)}${hex2(ng)}${hex2(nb)}`;
    });
    sl.style.setProperty(sl.prop, v, sl.priority);
  }
  const st = document.documentElement.style;
  if (t.accent) { const c = t.accent; st.setProperty('--accent', c); st.setProperty('--accent-hi', mix(c, '#ffffff', 0.18)); st.setProperty('--accent-soft', hexA(c, 0.2)); }
  else { st.removeProperty('--accent'); st.removeProperty('--accent-hi'); st.removeProperty('--accent-soft'); }
  st.colorScheme = t.light ? 'light' : 'dark'; document.documentElement.dataset.theme = t.id; document.body?.classList.toggle('theme-light', !!t.light);
}
/** The old name (brightness only). */
export const applyUiBrightness = applyTheme;
const mix = (a: string, b: string, k: number) => { const p = rgbOf(a), q = rgbOf(b); return '#' + p.map((v, i) => hex2(v + (q[i] - v) * k)).join(''); };
const hexA = (x: string, a: number) => { const [r, g, b] = rgbOf(x); return `rgba(${r}, ${g}, ${b}, ${a})`; };
/** A theme's colors for a swatch: window, panel, text, accent. */
export function themeSwatch(t: Theme) {
  const c = (v: number) => '#' + mapGrey(v, t, 0).map(hex2).join('');
  return { win: c(0x18), panel: c(0x25), text: c(0xcd), accent: t.accent || '#2f80e0' };
}
/** The height the tool bar's buttons and fields were drawn for: a taller bar scales them up with it. */
const TOPBAR_BASE = 34;
/** The tool bar's height from Preferences: the bar and everything on it (buttons, menus, sliders, text) grow together. */
export function applyTopbarHeight() {
  const hpx = Math.round(Math.max(30, Math.min(64, +PREFS.topbarH || 34)));
  const st = document.documentElement.style; st.setProperty('--topbar-h', hpx + 'px'); st.setProperty('--tb-z', (hpx / TOPBAR_BASE).toFixed(3));
}
applyTopbarHeight();
bus.on('prefs', applyTopbarHeight);
let last = '';
bus.on('prefs', () => { const k = (PREFS.theme || 'default') + '|' + (+PREFS.uiBrightness || 0) + '|' + JSON.stringify(themeOf(PREFS.theme)); if (k !== last) { last = k; applyTheme(); } });
/** The accent as drawn now (for pictures drawn on canvases: curves, levels). */
export const accentColor = (hi = true) => (typeof document !== 'undefined' && getComputedStyle(document.documentElement).getPropertyValue(hi ? '--accent-hi' : '--accent').trim()) || (hi ? '#4b95ee' : '#2f80e0');

// Interface brightness (Edit › Preferences › Interface), like After Effects' Appearance › Brightness: every dark
// neutral grey of the interface (panels, fields, lines, headers…) moves lighter or darker together. Text, accent and
// status colours, and the 3D and 2D views, stay as they are.
//
// The app's stylesheet is read once: every grey it uses is remembered, then rewritten for the chosen brightness.
import { PREFS } from '../core/prefs';
import { bus } from '../util';

/** How far the greys move at the ends of the slider (in 0-255 steps): less room downwards, the defaults are dark already. */
const LIGHTER = 46, DARKER = 24;
/** Greys up to this level are interface backgrounds and lines (text greys are lighter and keep their value). */
const MAX_GREY = 0x70;

interface Slot { style: CSSStyleDeclaration; prop: string; value: string; priority: string }
let slots: Slot[] | null = null;
const COLOR = /#([0-9a-f]{6}|[0-9a-f]{3})\b|rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(,\s*[\d.]+\s*)?\)/gi;

// pure black (behind alpha pictures) and see-through shades (shadows, dimming overlays) stay as they are
function isUiGrey(r: number, g: number, b: number) { return Math.max(r, g, b) - Math.min(r, g, b) <= 10 && Math.max(r, g, b) <= MAX_GREY && Math.max(r, g, b) > 0; }
const hasGrey = (v: string) => { let found = false; v.replace(COLOR, (m, hex, r, g, b, a) => { const c = parse(m, hex, r, g, b); if (c && !translucent(a) && isUiGrey(c[0], c[1], c[2])) found = true; return m; }); return found; };
const translucent = (a?: string) => !!a && parseFloat(a.replace(',', '')) < 1;
function parse(_m: string, hex?: string, r?: string, g?: string, b?: string): [number, number, number] | null {
  if (hex) { const h = hex.length === 3 ? hex.split('').map((x) => x + x).join('') : hex; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  if (r != null) return [+r, +g!, +b!];
  return null;
}
/** Every style value in the app's own stylesheet that uses an interface grey. */
function collect(): Slot[] {
  const out: Slot[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if ((rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
      const st = (rule as CSSStyleRule).style; if (!st) continue;
      for (let i = 0; i < st.length; i++) {
        const prop = st[i]; const value = st.getPropertyValue(prop);
        if (value && hasGrey(value)) out.push({ style: st, prop, value, priority: st.getPropertyPriority(prop) });
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList | null = null;
    try { rules = sheet.cssRules; } catch { continue; } // other origins (fonts) cannot be read
    if (rules) walk(rules);
  }
  return out;
}
const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/** Apply the brightness from Preferences (-1 darkest … 0 as designed … +1 lightest). */
export function applyUiBrightness() {
  const b = Math.max(-1, Math.min(1, +PREFS.uiBrightness || 0));
  if (!slots) { if (!b) return; slots = collect(); }
  const d = b * (b < 0 ? DARKER : LIGHTER);
  for (const s of slots) {
    const v = s.value.replace(COLOR, (m, hex, r, g, bb, a) => {
      const c = parse(m, hex, r, g, bb); if (!c || translucent(a) || !isUiGrey(c[0], c[1], c[2])) return m;
      const [nr, ng, nb] = c.map((x) => x + d);
      return a ? `rgba(${Math.round(Math.max(0, Math.min(255, nr)))}, ${Math.round(Math.max(0, Math.min(255, ng)))}, ${Math.round(Math.max(0, Math.min(255, nb)))}${a})` : `#${hex2(nr)}${hex2(ng)}${hex2(nb)}`;
    });
    s.style.setProperty(s.prop, v, s.priority);
  }
}
/** The height the tool bar's buttons and fields were drawn for: a taller bar scales them up with it. */
const TOPBAR_BASE = 34;
/** The tool bar's height from Preferences: the bar and everything on it (buttons, menus, sliders, text) grow together. */
export function applyTopbarHeight() {
  const hpx = Math.round(Math.max(30, Math.min(64, +PREFS.topbarH || 40)));
  const st = document.documentElement.style; st.setProperty('--topbar-h', hpx + 'px'); st.setProperty('--tb-z', (hpx / TOPBAR_BASE).toFixed(3));
}
applyTopbarHeight();
bus.on('prefs', applyTopbarHeight);
let last = NaN;
bus.on('prefs', () => { const b = +PREFS.uiBrightness || 0; if (b !== last) { last = b; applyUiBrightness(); } });

// Preferences › Interface › Appearance beyond the theme: the corner radius of everything (buttons, fields, cards,
// menus, windows), borders round menus and pop-ups, and the size of the whole interface (UI scale).
import { bus } from '../util';
import { PREFS } from '../core/prefs';

/** The radius the stylesheet was written for (its small controls use 3 px). */
export const BASE_RADIUS = 3;
interface Slot { style: CSSStyleDeclaration; prop: string; value: string; priority: string }
let slots: Slot[] | null = null;
const PX = /(-?\d*\.?\d+)px/g;
/** Every border radius in px in the app's stylesheet (circles and pills, in % or 99x px, are left alone). */
function collect(): Slot[] {
  const out: Slot[] = [];
  const walk = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if ((rule as CSSGroupingRule).cssRules) walk((rule as CSSGroupingRule).cssRules);
      const st = (rule as CSSStyleRule).style; if (!st) continue;
      for (let i = 0; i < st.length; i++) {
        const prop = st[i]; if (!/radius/.test(prop) && prop !== '--r') continue;
        const value = st.getPropertyValue(prop); if (!value || !/px/.test(value) || /%/.test(value)) continue;
        if ([...value.matchAll(PX)].some((m) => +m[1] >= 40)) continue;   // pills and round knobs
        out.push({ style: st, prop, value, priority: st.getPropertyPriority(prop) });
      }
    }
  };
  for (const sheet of Array.from(document.styleSheets)) { let rules: CSSRuleList | null = null; try { rules = sheet.cssRules; } catch { continue; } if (rules) walk(rules); }
  return out;
}
/** A radius from the stylesheet under the chosen corner radius: 0 squares everything; more rounds small controls
 *  by the same amount and big panels a little more, so nothing turns into a pill. */
export function mapRadius(px: number, r: number) {
  if (px <= 0) return 0;
  if (r <= BASE_RADIUS) return Math.round(px * (r / BASE_RADIUS) * 10) / 10;
  return Math.round(Math.min(px * (r / BASE_RADIUS), px + (r - BASE_RADIUS) * 1.6) * 10) / 10;
}
let lastR = BASE_RADIUS;
function applyRadius() {
  const r = Math.max(0, Math.min(12, PREFS.uiRadius ?? BASE_RADIUS));
  if (r === lastR && !slots) return;
  if (!slots) slots = collect();
  for (const s of slots) s.style.setProperty(s.prop, s.value.replace(PX, (_m, n) => mapRadius(+n, r) + 'px'), s.priority);
  lastR = r;
}
// ---- UI scale: CSS zoom on the page. Chromium reports pointer positions and element boxes in screen pixels under
// zoom, while styles stay in page pixels; so pointer positions, boxes, the window size and elementFromPoint are read
// back in page pixels here, once for the whole app (menus, drags, the graph, the 3D view all keep working), and the
// device pixel ratio grows with the zoom so the 3D view and canvases stay sharp.
let Z = 1, patched = false;
export const uiZoom = () => Z;
function patchCoords() {
  if (patched) return; patched = true;
  const desc = (o: any, k: string) => { let p = o; while (p && !Object.getOwnPropertyDescriptor(p, k)) p = Object.getPrototypeOf(p); return p ? Object.getOwnPropertyDescriptor(p, k)! : null; };
  const wrapGet = (o: any, k: string, f: (v: number) => number) => { const d = desc(o, k); if (!d?.get) return; const g = d.get; Object.defineProperty(o, k, { configurable: true, enumerable: d.enumerable, get(this: any) { return f(g.call(this)); } }); };
  for (const k of ['clientX', 'clientY', 'x', 'y']) wrapGet(MouseEvent.prototype, k, (v) => (Z === 1 ? v : v / Z));
  for (const k of ['innerWidth', 'innerHeight']) wrapGet(window, k, (v) => (Z === 1 ? v : v / Z));
  wrapGet(window, 'devicePixelRatio', (v) => v * Z);
  for (const P of [Element.prototype, Range.prototype] as any[]) {
    const g = P.getBoundingClientRect;
    P.getBoundingClientRect = function (this: any) { const r = g.call(this); return Z === 1 ? r : new DOMRect(r.x / Z, r.y / Z, r.width / Z, r.height / Z); };
  }
  const efp = Document.prototype.elementFromPoint;
  Document.prototype.elementFromPoint = function (this: Document, x: number, y: number) { return efp.call(this, x * Z, y * Z); };
}
/** Apply the corner radius, menu borders and UI scale from Preferences. */
export function applyAppearance() {
  applyRadius();
  document.body.classList.toggle('menu-borders', !!PREFS.menuBorders);
  document.body.classList.toggle('roomy', !!PREFS.roomy);
  const z = Math.max(0.8, Math.min(1.5, PREFS.uiScale || 1));
  if (z !== 1) patchCoords(); Z = z;
  document.documentElement.style.setProperty('--ui-scale', String(z));
  const was = document.documentElement.style.zoom || '1';
  document.documentElement.style.zoom = z === 1 ? '' : String(z);
  if (was !== (document.documentElement.style.zoom || '1')) requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
}
let key = '';
bus.on('prefs', () => { const k = [PREFS.uiRadius, PREFS.menuBorders, PREFS.uiScale, PREFS.roomy].join('|'); if (k !== key) { key = k; applyAppearance(); } });

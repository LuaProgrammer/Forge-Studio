// Fonts for text decals and text on paths: a few that every computer has, plus the fonts installed on
// this PC (listed by the SurfacePaint server, loaded on first use).
import { api } from '../io/api';
import { bus } from '../util';

/** System UI: this computer's interface font, and what new text starts in. */
export const SYSTEM_UI = 'system-ui';
const GENERIC = new Set([SYSTEM_UI, 'sans-serif', 'serif', 'monospace', 'cursive', 'fantasy']);
/** A family as CSS: names quoted, generic families not (a quoted "system-ui" or "serif" is not found). */
export const cssFamily = (family: string, q = '"') => (GENERIC.has(family) ? family : `${q}${family.replace(/["'\\]/g, '')}${q}`);
export const fontLabel = (family: string) => (family === SYSTEM_UI ? 'System UI' : family);
export const BASE_FONTS = [SYSTEM_UI, 'Arial', 'Arial Black', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Georgia', 'Times New Roman', 'Courier New', 'Impact', 'Comic Sans MS', 'Source Sans 3', 'sans-serif', 'serif', 'monospace'];
export interface SysFont { family: string; style: string; path: string }
export const FONTS = { system: [] as SysFont[], families: [] as string[], loaded: false, error: '' };
const ready = new Set<string>(BASE_FONTS);
const loading = new Map<string, Promise<void>>();

export async function loadFontList(force = false) {
  if (FONTS.loaded && !force) return FONTS;
  try {
    const r = await api.fonts(); FONTS.system = r.fonts; FONTS.error = '';
    FONTS.families = [...new Set(r.fonts.map((f) => f.family))].filter((f) => !BASE_FONTS.includes(f));
  } catch (e: any) { FONTS.error = e.message; }
  FONTS.loaded = true; bus.emit('fonts');
  return FONTS;
}
const styleOf = (f: SysFont) => ({ weight: /black|heavy/i.test(f.style) ? '900' : /extra ?bold|ultra ?bold/i.test(f.style) ? '800' : /semi ?bold|demi/i.test(f.style) ? '600' : /bold/i.test(f.style) ? '700' : /light/i.test(f.style) ? '300' : /thin/i.test(f.style) ? '100' : '400', style: /italic|oblique/i.test(f.style) ? 'italic' : 'normal' });
/**
 * Make a family usable on canvases. Installed fonts load from their files (every style of the family), so
 * the result does not depend on what the browser can see. Resolves once the font can be drawn.
 */
export function ensureFont(family: string): Promise<void> {
  if (ready.has(family)) return Promise.resolve();
  let p = loading.get(family);
  if (p) return p;
  p = (async () => {
    if (!FONTS.loaded) await loadFontList();
    const files = FONTS.system.filter((f) => f.family === family);
    await Promise.all(files.map(async (f) => {
      try { const st = styleOf(f); const ff = new FontFace(family, `url(${api.fontUrl(f.path)})`, { weight: st.weight, style: st.style }); await ff.load(); (document as any).fonts.add(ff); } catch { /* a broken file: skip it */ }
    }));
    ready.add(family); bus.emit('font-loaded', family);
  })();
  loading.set(family, p);
  return p;
}
export const fontReady = (family: string) => ready.has(family);

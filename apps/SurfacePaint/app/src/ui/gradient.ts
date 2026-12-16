// Gradients, for the whole app: the suite's editor (@forge/controls/gradient: the bar, tools, smoothness, presets, a row per
// stop and the large window) on SurfacePaint's gradients, and picking one off the screen: draw a line over anything, in
// SurfacePaint or outside it, and the colors under it become the gradient. A gradient is a list of [position 0–1,
// '#rrggbb'] (any order), changed in place; its smoothness, when the feature has one, sits beside it as `<key>Smooth`.
import { closeGradientWindow, openGradientWindow as openWindow, setGradientApp, stopsCss, StopsEditor, type StopsOptions } from '@forge/controls/gradient';
import { fitGradient, MAX_STOPS, stopColorAt } from '@forge/drawing/paint/gradops';
import type { GradientStop } from '@forge/drawing/model/types';
import { h } from '../util';
import { toast } from './toast';
import { openColorPicker, pickScreenColor } from './colorpicker';
import { PREFS, setPrefs } from '../core/prefs';
import { api } from '../io/api';

export type Stops = [number, string][];
export interface GradHooks { touch(): void; changed(): void }
export { closeGradientWindow, MAX_STOPS };

const toStops = (s: Stops): GradientStop[] => s.map(([offset, color]) => ({ offset, color, alpha: 1 }));
/** The color of a gradient at `t`. */
export const gradAt = (stops: Stops, t: number): string => stopColorAt(toStops(stops), t).color;
/** CSS for a gradient. */
export const gradientCss = (stops: Stops, smooth = 0): string => stopsCss(toStops(stops), smooth);

setGradientApp({
  memory: () => ({ presets: PREFS.gradientPresets, pickStops: PREFS.gradPickStops }),
  remember: (m) => setPrefs({ ...(m.presets ? { gradientPresets: m.presets } : {}), ...(m.pickStops ? { gradPickStops: m.pickStops } : {}) }),
  pickColor: (anchor, o) => {
    const input = h('input', { type: 'color' }) as HTMLInputElement; input.value = o.get().color;
    input.addEventListener('input', () => o.set({ color: input.value, alpha: 1 }, false));
    input.addEventListener('change', () => o.set({ color: input.value, alpha: 1 }, true));
    openColorPicker(input, anchor);
  },
  pickGradient: (n) => dragPickGradient(n), eyedropper: (live) => pickScreenColor(live),
  say: (t) => toast(t),
});

export interface GradOptions {
  title?: string; smooth?: boolean;
  /** The object the gradient is in now, where undo puts new ones in place (null: gone, and the window closes). */
  at?(): Record<string, any> | null;
}
const selOf = new WeakMap<object, Record<string, number>>();
function options(obj: Record<string, any>, k: string, H: GradHooks, o: GradOptions): StopsOptions {
  if (!Array.isArray(obj[k]) || obj[k].length < 2) obj[k] = [[0, '#000000'], [1, '#ffffff']];
  const at = () => (o.at ? o.at() : obj), list = (): Stops | null => { const v = at()?.[k]; return Array.isArray(v) && v.length > 1 ? v : null; };
  return {
    title: o.title, alpha: false, get: () => { const s = list(); return s && toStops(s); },
    begin: () => H.touch(),
    set: (n) => { const s = list(); if (s) { s.splice(0, s.length, ...n.map((x) => [x.offset, x.color] as [number, string])); H.changed(); } },
    sel: { get: () => { const a = at(); return (a && selOf.get(a)?.[k]) ?? 0; }, set: (i) => { const a = at(); if (a) selOf.set(a, { ...selOf.get(a), [k]: i }); } },
    ...(o.smooth ? { smooth: { get: () => at()?.[k + 'Smooth'] || 0, set: (v: number) => { const a = at(); if (a) { a[k + 'Smooth'] = v; H.changed(); } } } } : {}),
  };
}
/** A gradient in a settings panel. `obj[k]` is the gradient (made black to white when missing). */
export const gradientEditor = (obj: Record<string, any>, k: string, H: GradHooks, o: GradOptions = {}): HTMLElement => new StopsEditor(options(obj, k, H, o)).el;
/** The same gradient in the large window. */
export const openGradientWindow = (obj: Record<string, any>, k: string, H: GradHooks, o: GradOptions = {}) => openWindow(options(obj, k, H, o));

// ---------------------------------------------------------------- Pick gradient
/** Pick gradient by dragging: after the button, a press starts the line, the colors under the pointer are taken while
 *  it is held, letting go ends it. The press must land in SurfacePaint's window (a see-through cover catches it), but
 *  the drag can go anywhere on the screen: the window keeps the pointer while the button is down, and the server reads
 *  the screen under it. Without the desktop app's screen reading, the browser's eyedropper picks colors one by one. */
export async function dragPickGradient(n: number, say: (msg: string) => void = () => {}): Promise<GradientStop[] | null> {
  const native = await api.info().then((i: any) => !!i.screenPick).catch(() => false);
  if (!native) return pickByEyedropper(n, say);
  const sw = h('div.scrpick-sw'); const strip = h('div.gpk-strip'); const tip = h('div.scrpick-tip', { text: 'Press and drag over the colors (out of the window too) · let go to finish · right-click or Esc cancels' });
  const cover = h('div.scrpick', {}, sw, h('div.gpk-panel', {}, tip, strip)); document.body.append(cover);
  const samples: { x: number; y: number; hex: string }[] = []; let down = false, done = false, cancel = false;
  let finish!: () => void; const ended = new Promise<void>((r) => (finish = r));
  const stop = (c: boolean) => { if (done) return; cancel = c; done = true; finish(); };
  const take = (j: { hex: string; x: number; y: number }) => { const last = samples[samples.length - 1]; if (!last || Math.hypot(j.x - last.x, j.y - last.y) >= 1) { samples.push({ x: j.x, y: j.y, hex: j.hex }); strip.style.background = samples.length > 1 ? `linear-gradient(90deg, ${samples.map((q) => q.hex).join(', ')})` : j.hex; } };
  const read = async () => { try { const r = await fetch('/api/screen-color', { cache: 'no-store' }); if (r.ok) return await r.json() as { hex: string; x: number; y: number }; } catch { /* */ } return null; };
  cover.addEventListener('pointermove', (e) => { sw.style.left = e.clientX + 16 + 'px'; sw.style.top = e.clientY + 16 + 'px'; });
  cover.addEventListener('pointerdown', async (e) => {
    if (e.button === 2) { e.preventDefault(); stop(true); return; } if (e.button !== 0 || down) return;
    e.preventDefault(); cover.setPointerCapture(e.pointerId); down = true; cover.classList.add('down');
    tip.textContent = 'Drag over the colors · let go where the line ends'; say('Grabbing colors… let go to finish');
    const j = await read(); if (j && !done) take(j);
  });
  const up = (e: PointerEvent) => { if (down && e.button === 0) stop(false); };
  cover.addEventListener('pointerup', up); cover.addEventListener('pointercancel', () => stop(true));
  cover.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!down) stop(true); });
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); stop(true); } };
  document.addEventListener('keydown', key, true);
  say('Grabbing colors: press and drag over them');
  // the swatch follows what is under the pointer; while the button is down, every new place is a sample
  const poll = (async () => { while (!done) { const j = await read(); if (j && !done) { sw.style.background = j.hex; if (down) take(j); } await new Promise((r) => setTimeout(r, 16)); } })();
  try {
    await ended; await poll;
    if (cancel || !samples.length) { say(cancel ? 'Canceled' : 'Nothing picked'); return null; }
    if (samples.length < 2) return fitGradient(samples.slice(0, 1), n);
    return fitGradient(samples, n);
  } finally { document.removeEventListener('keydown', key, true); cover.remove(); }
}
async function pickByEyedropper(n: number, say: (msg: string) => void): Promise<GradientStop[] | null> {
  const ED = (window as any).EyeDropper; if (!ED) { toast('Picking from the screen needs the desktop app (or a Chromium browser).', 'bad'); return null; }
  const got: string[] = [];
  toast('Pick the colors along your line one by one; press Esc when you have them all', undefined, undefined, 6000);
  for (;;) {
    say(`Pick color ${got.length + 1} (Esc ends)…`);
    try { got.push((await new ED().open()).sRGBHex); } catch { break; }
    if (got.length >= 64) break;
  }
  if (got.length < 2) return got.length ? fitGradient([{ x: 0, y: 0, hex: got[0] }], n) : null;
  return fitGradient(got.map((hex, i) => ({ x: i, y: 0, hex })), n);
}

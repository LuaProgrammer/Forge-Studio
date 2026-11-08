// Gradients, for the whole app: the inline editor (a bar with an arrow under each colour, like Inkscape's), the
// Gradient Editor window (like Substance Designer's: the bar, Desaturate / Invert positions / Invert colours,
// smoothness, the picked key's position and colour with the full colour picker, and Pick gradient), and picking a
// gradient off the screen: draw a line over anything, in SurfacePaint or outside it, and the colours under it
// become the gradient. A gradient is a list of [position 0–1, '#rrggbb'] (any order); its smoothness, when the
// feature has one, sits beside it as `<key>Smooth`. Every editor of the same gradient stays in step.
import { h } from '../util';
import { icon } from './icons';
import { toast } from './toast';
import { iconBtn, btn, slider, colorRow } from './widgets';
import { colorPanel } from './colorpicker';
import { api } from '../io/api';

export type Stops = [number, string][];
export interface GradHooks { touch(): void; changed(): void }
export const MAX_STOPS = 16;

// ---------------------------------------------------------------- colour helpers
const hexRgb = (x: string) => { const n = parseInt(x.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbHex = (c: number[]) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const sorted = (s: Stops) => s.slice().sort((a, b) => a[0] - b[0]);
/** The colour of a gradient at `t`. */
export function gradAt(stops: Stops, t: number): string {
  const s = sorted(stops);
  if (t <= s[0][0]) return s[0][1]; if (t >= s[s.length - 1][0]) return s[s.length - 1][1];
  for (let i = 1; i < s.length; i++) if (t <= s[i][0]) { const a = hexRgb(s[i - 1][1]), b = hexRgb(s[i][1]); const f = (t - s[i - 1][0]) / Math.max(1e-6, s[i][0] - s[i - 1][0]); return rgbHex(a.map((v, j) => v + (b[j] - v) * f)); }
  return s[s.length - 1][1];
}
/** CSS for a gradient (smoothness is shown with extra steps between the keys). */
export function gradientCss(stops: Stops, smooth = 0): string {
  const s = sorted(stops); const parts: string[] = [];
  for (let i = 0; i < s.length; i++) {
    parts.push(`${s[i][1]} ${(s[i][0] * 100).toFixed(2)}%`);
    if (smooth > 0 && i < s.length - 1) for (let k = 1; k < 6; k++) {
      const u = k / 6; const w = u + (u * u * (3 - 2 * u) - u) * smooth; const a = hexRgb(s[i][1]), b = hexRgb(s[i + 1][1]);
      parts.push(`${rgbHex(a.map((v, j) => v + (b[j] - v) * w))} ${((s[i][0] + (s[i + 1][0] - s[i][0]) * u) * 100).toFixed(2)}%`);
    }
  }
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

// ---------------------------------------------------------------- keeping every editor of a gradient in step
const watchers = new Map<Stops, Set<() => void>>();
function watch(stops: Stops, redraw: () => void) { let w = watchers.get(stops); if (!w) { w = new Set(); watchers.set(stops, w); } w.add(redraw); }
function notify(stops: Stops, except?: () => void) { const w = watchers.get(stops); if (w) for (const f of [...w]) if (f !== except) f(); }
const selOf = new WeakMap<Stops, number>();
/** The picked key of a gradient (shared by its editors). */
const getSel = (s: Stops) => Math.max(0, Math.min(selOf.get(s) ?? 0, s.length - 1));

/** The bar with its arrows: double-click to add a key, click an arrow to pick it, drag it along to move it, down
 *  off the bar to remove it. Used by the inline editor and the window. */
function bar(obj: Record<string, any>, k: string, H: GradHooks, onPick: () => void, big = false) {
  const stops: Stops = obj[k];
  const fill = h('div.gd-fill'); const b = h('div.gd-bar' + (big ? '.big' : ''), { title: 'Double-click to add a colour here' }, fill); const marks = h('div.gd-marks');
  const el = h('div.gd-barw', {}, b, marks);
  const paint = () => {
    if (!el.isConnected && el.parentElement) return;
    fill.style.background = gradientCss(stops, obj[k + 'Smooth'] || 0); const sel = getSel(stops);
    marks.replaceChildren(...stops.map(([t, c], i) => {
      const m = h('div.gd-mk' + (i === sel ? '.on' : ''), { title: `${c} at ${t.toFixed(3)} · drag to move, down to remove` }, h('i')); (m.firstChild as HTMLElement).style.background = c; m.style.left = t * 100 + '%';
      m.addEventListener('pointerdown', (e) => grab(e, i)); return m;
    }));
  };
  const grab = (e: PointerEvent, i: number) => {
    e.preventDefault(); e.stopPropagation(); selOf.set(stops, i); notify(stops); onPick();
    const mk = marks.children[i] as HTMLElement; mk.setPointerCapture(e.pointerId); const r = marks.getBoundingClientRect(); let moved = false, gone = false;
    const mv = (ev: PointerEvent) => {
      if (!moved) { moved = true; H.touch(); }
      let t = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)); if (ev.shiftKey) t = Math.round(t * 20) / 20;
      gone = stops.length > 2 && ev.clientY - r.bottom > 30; mk.classList.toggle('gone', gone);
      stops[i][0] = +t.toFixed(4); mk.style.left = t * 100 + '%'; fill.style.background = gradientCss(stops, obj[k + 'Smooth'] || 0); H.changed(); notify(stops, paint);
    };
    const up = () => { mk.removeEventListener('pointermove', mv); mk.removeEventListener('pointerup', up); if (gone) removeKey(obj, k, H, i); else { paint(); notify(stops, paint); } };
    mk.addEventListener('pointermove', mv); mk.addEventListener('pointerup', up);
  };
  b.addEventListener('dblclick', (e) => {
    if (stops.length >= MAX_STOPS) { toast(`A gradient holds ${MAX_STOPS} colours at most`); return; }
    const r = b.getBoundingClientRect(); const t = +Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)).toFixed(4);
    H.touch(); stops.push([t, gradAt(stops, t)]); selOf.set(stops, stops.length - 1); H.changed(); notify(stops); onPick();
  });
  watch(stops, paint); paint();
  return { el, paint };
}
function removeKey(obj: Record<string, any>, k: string, H: GradHooks, i: number) {
  const stops: Stops = obj[k]; if (stops.length <= 2) { toast('A gradient needs two colours at least'); notify(stops); return; }
  H.touch(); stops.splice(i, 1); selOf.set(stops, Math.max(0, Math.min(i, stops.length - 1))); H.changed(); notify(stops);
}
/** Whole-gradient changes, shared by both editors. */
const ops = {
  reverse: (s: Stops) => { for (const sp of s) sp[0] = +(1 - sp[0]).toFixed(4); },
  invertColours: (s: Stops) => { for (const sp of s) sp[1] = rgbHex(hexRgb(sp[1]).map((v) => 255 - v)); },
  desaturate: (s: Stops) => { for (const sp of s) { const [r, g, b] = hexRgb(sp[1]); const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; sp[1] = rgbHex([l, l, l]); } },
  even: (s: Stops) => { const o = s.map((sp) => sp).sort((a, b) => a[0] - b[0]); o.forEach((sp, j) => (sp[0] = +(j / Math.max(1, o.length - 1)).toFixed(4))); },
};
function apply(obj: Record<string, any>, k: string, H: GradHooks, f: (s: Stops) => void) { H.touch(); f(obj[k]); H.changed(); notify(obj[k]); }

// ---------------------------------------------------------------- the inline editor
/** A gradient in a settings panel: the bar, the picked colour's swatch beside its position, and *Edit gradient…*
 *  for the full window. `obj[k]` is the gradient (made black to white when missing). */
export function gradientEditor(obj: Record<string, any>, k: string, H: GradHooks, o: { title?: string; smooth?: boolean } = {}): HTMLElement {
  if (!Array.isArray(obj[k]) || obj[k].length < 2) obj[k] = [[0, '#000000'], [1, '#ffffff']];
  const stops: Stops = obj[k];
  const row = h('div.gd-row'); const hint = h('span.gd-hint');
  const box = h('div.gd', { tabindex: 0, 'aria-label': 'Gradient: arrows mark the colours; Delete removes the picked one' });
  const drawRow = () => {
    if (!box.isConnected && box.parentElement) return;
    const sp = stops[getSel(stops)]; if (!sp) return;
    hint.textContent = `${stops.length} colours · double-click the bar to add`;
    row.replaceChildren(colorRow('', () => sp[1], (v) => { H.touch(); sp[1] = v; H.changed(); notify(stops, drawRow); }, { title: 'This colour' }),
      slider({ label: 'Position', compact: true, min: 0, max: 1, step: 0.001, get: () => sp[0], set: (v: number) => { H.touch(); sp[0] = v; H.changed(); notify(stops, drawRow); } }),
      iconBtn('trash', stops.length > 2 ? 'Remove this colour (Delete)' : 'A gradient needs two colours at least', () => removeKey(obj, k, H, getSel(stops))));
  };
  const B = bar(obj, k, H, () => box.focus({ preventScroll: true }));
  box.addEventListener('keydown', (e) => {
    if (e.target !== box) return; const i = getSel(stops);
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); e.stopPropagation(); removeKey(obj, k, H, i); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); H.touch(); stops[i][0] = +Math.max(0, Math.min(1, stops[i][0] + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.05 : 0.01))).toFixed(4); H.changed(); notify(stops); }
  });
  watch(stops, drawRow); drawRow();
  const tools = h('div.gd-tools', {}, hint, h('div.grow'),
    btn('Reverse', () => apply(obj, k, H, ops.reverse), 'small ghost', 'Flip the gradient end to end'),
    btn('Even', () => apply(obj, k, H, ops.even), 'small ghost', 'Space the colours out evenly'),
    btn('Edit gradient…', () => openGradientWindow(obj, k, H, { title: o.title, smooth: o.smooth }), 'small', 'The Gradient Editor: every key, the full colour picker, smoothness, and Pick gradient (draw a line over anything on the screen)'));
  box.append(B.el, row, tools);
  return box;
}

// ---------------------------------------------------------------- the Gradient Editor window
let win: { el: HTMLElement; close: () => void; stops: Stops } | null = null;
/** The Gradient Editor (like Designer's): a window over the app, moved by its title, that edits this gradient. */
export function openGradientWindow(obj: Record<string, any>, k: string, H: GradHooks, o: { title?: string; smooth?: boolean } = {}) {
  win?.close();
  if (!Array.isArray(obj[k]) || obj[k].length < 2) obj[k] = [[0, '#000000'], [1, '#ffffff']];
  const stops: Stops = obj[k];
  const keyIn = h('input', { type: 'color' }) as HTMLInputElement;   // the colour panel edits this; it goes to the picked key
  const P = colorPanel(keyIn, { cls: '.gw-cpk' });
  let picking = false;
  keyIn.addEventListener('input', () => { const sp = stops[getSel(stops)]; if (!sp || sp[1] === keyIn.value) return; H.touch(); sp[1] = keyIn.value; H.changed(); notify(stops, drawKey); });
  const pos = h('div.gw-pos');
  const drawKey = () => {
    const i = getSel(stops); const sp = stops[i]; if (!sp) return;
    if (keyIn.value !== sp[1]) { keyIn.value = sp[1]; P.sync(); }
    pos.replaceChildren(slider({ label: `Key ${i + 1} of ${stops.length} · position`, min: 0, max: 1, step: 0.001, get: () => sp[0], set: (v: number) => { H.touch(); sp[0] = v; H.changed(); notify(stops, drawKey); } }),
      iconBtn('trash', 'Remove this key (Delete)', () => removeKey(obj, k, H, getSel(stops))));
  };
  const B = bar(obj, k, H, () => drawKey(), true);
  watch(stops, drawKey);
  const nKeys = (() => { try { return +(localStorage.getItem('sp.grad.precision') || 0.5); } catch { return 0.5; } })();
  let precision = nKeys;
  const status = h('span.gw-status');
  const pickBtn = btn('Pick gradient', () => {}, 'small primary', 'Hold the button and drag: move out of this window to where the line starts, over the colours you want (anywhere on the screen, also outside SurfacePaint), and let go where it ends. Right-click or Esc cancels.');
  const got = (g: Stops | null) => { if (g) { H.touch(); stops.splice(0, stops.length, ...g); selOf.set(stops, 0); H.changed(); notify(stops); status.textContent = `Picked ${g.length} colours`; } };
  // held: picks while the button stays down, and the gradient is made when it is let go
  pickBtn.addEventListener('pointerdown', async (e) => {
    if (picking || e.button !== 0) return; picking = true; pickBtn.classList.add('on');
    try { got(await holdPickGradient(e, pickBtn, el, 2 + Math.round(precision * (MAX_STOPS - 2)), (msg) => (status.textContent = msg))); }
    finally { picking = false; pickBtn.classList.remove('on'); }
  });
  const smooth = o.smooth ? [h('div.gw-sub', { text: 'Gradient smoothness' }), slider({ label: 'Smoothness', min: 0, max: 1, step: 0.01, get: () => obj[k + 'Smooth'] || 0, set: (v: number) => { H.touch(); obj[k + 'Smooth'] = v; H.changed(); notify(stops); }, title: '0: straight lines between the keys; 1: eased into and out of each key' })] : [];
  const title = h('div.gw-h', {}, h('span', { html: icon('palette', 14) }), h('b', { text: 'Gradient Editor' + (o.title ? ' · ' + o.title : '') }), h('div.grow'), iconBtn('close', 'Close (Esc)', () => close()));
  const el = h('div.gw', { role: 'dialog', 'aria-label': 'Gradient Editor', tabindex: -1 }, title,
    h('div.gw-body', {},
      B.el,
      h('div.gw-tools', {},
        btn('Desaturate', () => apply(obj, k, H, ops.desaturate), 'small ghost', 'Every key to its grey'),
        btn('Invert positions', () => apply(obj, k, H, ops.reverse), 'small ghost', 'Flip the gradient end to end'),
        btn('Invert colours', () => apply(obj, k, H, ops.invertColours), 'small ghost', 'Every key to its opposite colour'),
        btn('Even', () => apply(obj, k, H, ops.even), 'small ghost', 'Space the keys out evenly'), h('div.grow'),
        btn('Reset', () => apply(obj, k, H, (s) => s.splice(0, s.length, [0, '#000000'], [1, '#ffffff'])), 'small ghost', 'Black to white')),
      ...smooth,
      h('div.gw-sub', { text: 'Gradient key' }), pos, P.el,
      h('div.gw-sub', { text: 'Gradient eyedropper' }),
      h('div.gw-pick', {}, slider({ label: 'Precision', min: 0, max: 1, step: 0.01, get: () => precision, set: (v: number) => { precision = v; try { localStorage.setItem('sp.grad.precision', String(v)); } catch { /* */ } }, title: 'How many keys the picked gradient gets: low keeps the main colours, high follows every change (2 to 16)' }), pickBtn),
      status));
  document.body.append(el);
  el.style.left = Math.max(8, innerWidth / 2 - el.offsetWidth / 2) + 'px'; el.style.top = Math.max(40, innerHeight / 2 - el.offsetHeight / 2) + 'px';
  // moved by its title bar
  title.addEventListener('pointerdown', (e) => {
    if ((e.target as HTMLElement).closest('button')) return; e.preventDefault(); title.setPointerCapture(e.pointerId);
    const x0 = e.clientX - el.offsetLeft, y0 = e.clientY - el.offsetTop;
    const mv = (ev: PointerEvent) => { el.style.left = Math.max(0, Math.min(innerWidth - 60, ev.clientX - x0)) + 'px'; el.style.top = Math.max(0, Math.min(innerHeight - 30, ev.clientY - y0)) + 'px'; };
    const up = () => { title.removeEventListener('pointermove', mv); title.removeEventListener('pointerup', up); };
    title.addEventListener('pointermove', mv); title.addEventListener('pointerup', up);
  });
  const key = (e: KeyboardEvent) => {
    if (picking || !el.contains(document.activeElement) && document.activeElement !== document.body) return;
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && !(e.target as HTMLElement).matches('input, textarea, select')) { e.preventDefault(); e.stopPropagation(); removeKey(obj, k, H, getSel(stops)); }
  };
  const close = () => { if (win?.el !== el) return; win = null; el.remove(); document.removeEventListener('keydown', key, true); };
  document.addEventListener('keydown', key, true);
  drawKey(); el.focus({ preventScroll: true });
  win = { el, close, stops };
}

// ---------------------------------------------------------------- Pick gradient
/** Pick gradient while a button is held (pointer `e` went down on `btn`): the line starts where the pointer leaves
 *  `win` (so the way out of the editor is not part of it), follows the pointer over anything on the screen (the
 *  button keeps the pointer while it is held, so this works outside SurfacePaint too) and ends where it is let go.
 *  Without the desktop app's screen reading, the browser's eyedropper picks colours one by one instead. */
export async function holdPickGradient(e: PointerEvent, btn: HTMLElement, win: HTMLElement | null, n: number, say: (msg: string) => void = () => {}): Promise<Stops | null> {
  e.preventDefault();
  const native = await api.info().then((i: any) => !!i.screenPick).catch(() => false);
  if (!native) return pickByEyedropper(n, say);
  try { btn.setPointerCapture(e.pointerId); } catch { /* */ }
  const sw = h('div.scrpick-sw'); const strip = h('div.gpk-strip'); const tip = h('div.scrpick-tip', { text: 'Keep holding: move to where the line starts, then over the colours · let go to finish · right-click or Esc cancels' });
  const panel = h('div.gpk-panel', {}, tip, strip); const ring = h('div.gpk-hold', {}, sw); document.body.append(ring, panel);
  const samples: { x: number; y: number; hex: string }[] = []; let on = false, done = false, cancel = false, cx = e.clientX, cy = e.clientY;
  const inside = () => { if (!win) return false; const r = win.getBoundingClientRect(); return cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom; };
  const mv = (ev: PointerEvent) => { cx = ev.clientX; cy = ev.clientY; sw.style.left = cx + 16 + 'px'; sw.style.top = cy + 16 + 'px'; if (!on && !inside()) { on = true; tip.textContent = 'Move over the colours · let go where the line ends'; say('Picking… let go where the line ends'); } };
  let finish!: () => void; const ended = new Promise<void>((r) => (finish = r));
  const up = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) { done = true; finish(); } };
  const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); cancel = done = true; finish(); } };
  const ctx = (ev: Event) => { ev.preventDefault(); cancel = done = true; finish(); };
  btn.addEventListener('pointermove', mv); btn.addEventListener('pointerup', up); btn.addEventListener('pointercancel', up); btn.addEventListener('lostpointercapture', up as any);
  document.addEventListener('keydown', key, true); document.addEventListener('contextmenu', ctx, true);
  say('Keep holding and move to where the line starts…');
  const poll = (async () => {
    while (!done) {
      try {
        const r = await fetch('/api/screen-color', { cache: 'no-store' });
        if (r.ok && !done) {
          const j = await r.json(); sw.style.background = j.hex;
          if (on) { const last = samples[samples.length - 1]; if (!last || Math.hypot(j.x - last.x, j.y - last.y) >= 1) { samples.push({ x: j.x, y: j.y, hex: j.hex }); strip.style.background = samples.length > 1 ? `linear-gradient(90deg, ${samples.map((q) => q.hex).join(', ')})` : j.hex; } }
        }
      } catch { /* */ }
      await new Promise((r) => setTimeout(r, 16));
    }
  })();
  try {
    await ended; await poll;
    if (cancel || !samples.length) { say(cancel ? 'Cancelled' : 'Nothing picked: drag out of the window while holding the button'); return null; }
    if (samples.length < 2) return [[0, samples[0].hex], [1, samples[0].hex]];
    return fitGradient(samples, n);
  } finally {
    btn.removeEventListener('pointermove', mv); btn.removeEventListener('pointerup', up); btn.removeEventListener('pointercancel', up); btn.removeEventListener('lostpointercapture', up as any);
    document.removeEventListener('keydown', key, true); document.removeEventListener('contextmenu', ctx, true); ring.remove(); panel.remove();
  }
}
/** Draw a line over anything on the screen and get its colours as a gradient of up to `n` keys. In the desktop app:
 *  click where it starts, move over the colours, click where it ends (outside SurfacePaint too); in a browser: pick
 *  colours one by one with its eyedropper (Esc ends). Resolves to the keys, or null when cancelled. */
export async function pickGradient(n: number, say: (msg: string) => void = () => {}): Promise<Stops | null> {
  const native = await api.info().then((i: any) => !!i.screenPick).catch(() => false);
  if (!native) return pickByEyedropper(n, say);
  const sw = h('div.scrpick-sw'); const strip = h('div.gpk-strip'); const tip = h('div.scrpick-tip', { text: 'Click where the line starts (anywhere on the screen) · right-click or Esc cancels' });
  const cover = h('div.scrpick', {}, sw, h('div.gpk-panel', {}, tip, strip)); document.body.append(cover);
  cover.addEventListener('pointermove', (e) => { sw.style.left = e.clientX + 16 + 'px'; sw.style.top = e.clientY + 16 + 'px'; });
  const samples: { x: number; y: number; hex: string }[] = []; let phase: 'start' | 'line' | 'done' = 'start'; const ph = () => phase;   // set while the loop below waits
  const poll = async () => {
    while (ph() !== 'done') {
      try {
        const r = await fetch('/api/screen-color', { cache: 'no-store' });
        if (r.ok && ph() !== 'done') {
          const j = await r.json(); sw.style.background = j.hex;
          if (ph() === 'line') { const last = samples[samples.length - 1]; if (!last || Math.hypot(j.x - last.x, j.y - last.y) >= 1) { samples.push({ x: j.x, y: j.y, hex: j.hex }); strip.style.background = samples.length > 1 ? `linear-gradient(90deg, ${samples.map((q) => q.hex).join(', ')})` : j.hex; } }
        }
      } catch { /* */ }
      await new Promise((r) => setTimeout(r, 16));
    }
  };
  void poll();
  const click = async () => { try { const r = await fetch('/api/screen-pick', { method: 'POST' }); const j = await r.json(); return j.hex ? (j.hex as string) : null; } catch { return null; } };
  try {
    say('Click where the line starts…');
    const a = await click(); if (!a) return null;
    phase = 'line'; tip.textContent = 'Now move over the colours, then click where the line ends'; say('Move over the colours, then click where it ends…');
    const b = await click(); phase = 'done'; if (!b) return null;
    if (samples.length < 2) return [[0, a], [1, b]];
    return fitGradient(samples, n);
  } finally { phase = 'done'; cover.remove(); }
}
async function pickByEyedropper(n: number, say: (msg: string) => void): Promise<Stops | null> {
  const ED = (window as any).EyeDropper; if (!ED) { toast('Picking from the screen needs the desktop app (or a Chromium browser).', 'bad'); return null; }
  const got: string[] = [];
  toast('Pick the colours along your line one by one; press Esc when you have them all', undefined, undefined, 6000);
  for (;;) {
    say(`Pick colour ${got.length + 1} (Esc ends)…`);
    try { got.push((await new ED().open()).sRGBHex); } catch { break; }
    if (got.length >= 64) break;
  }
  if (got.length < 2) return got.length ? [[0, got[0]], [1, got[0]]] : null;
  return fitGradient(got.map((hex, i) => ({ x: i, y: 0, hex })), n);
}
/** The colours along a drawn line, as a gradient of at most `n` keys: placed by how far along the line they are, then
 *  keys added one at a time where the gradient so far differs most from the line, until there are `n`. */
export function fitGradient(samples: { x: number; y: number; hex: string }[], n: number): Stops {
  const d = [0]; for (let i = 1; i < samples.length; i++) d.push(d[i - 1] + Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y));
  const L = d[d.length - 1] || 1; const pts = samples.map((s, i) => ({ t: d[i] / L, c: hexRgb(s.hex) }));
  // even steps along the line
  const M = 96; const line: { t: number; c: number[] }[] = [];
  for (let k = 0; k < M; k++) { const t = k / (M - 1); let j = 1; while (j < pts.length - 1 && pts[j].t < t) j++; const p = pts[j - 1], q = pts[j]; const f = q.t > p.t ? Math.max(0, Math.min(1, (t - p.t) / (q.t - p.t))) : 0; line.push({ t, c: p.c.map((v, i) => v + (q.c[i] - v) * f) }); }
  const keys = [0, M - 1];
  const at = (t: number) => { const ks = keys.slice().sort((a, b) => a - b); for (let i = 1; i < ks.length; i++) { const a = line[ks[i - 1]], b = line[ks[i]]; if (t <= b.t) { const f = (t - a.t) / Math.max(1e-6, b.t - a.t); return a.c.map((v, j) => v + (b.c[j] - v) * f); } } return line[M - 1].c; };
  while (keys.length < Math.max(2, Math.min(MAX_STOPS, n))) {
    let best = -1, err = 0;
    for (let k = 1; k < M - 1; k++) { if (keys.some((q) => Math.abs(q - k) < 4)) continue; /* not right beside a key it already has */ const c = at(line[k].t); const e = Math.hypot(c[0] - line[k].c[0], c[1] - line[k].c[1], c[2] - line[k].c[2]); if (e > err) { err = e; best = k; } }
    if (best < 0 || err < 3) break; keys.push(best);
  }
  return keys.sort((a, b) => a - b).map((k) => [+line[k].t.toFixed(4), rgbHex(line[k].c)] as [number, string]);
}

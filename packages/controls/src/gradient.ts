// The gradient editor of every app: VectorForge's stop bar, tools, presets and list of stops, with SurfacePaint's
// smoothness and its large window. `StopsEditor` is the part that sits in a panel, `openGradientWindow` the window; both
// edit the stops of whatever `StopsOptions` reads and writes, and editors of the same gradient stay in step. The kinds of
// gradient (linear, conic, mesh…) and where one lies are each app's own.
import type { GradientStop } from '../../drawing/src/model/types';
import { desaturateStops, easedStops, evenStops, invertStops, MAX_STOPS, reverseStops, simplifyStops, stopColorAt } from '../../drawing/src/paint/gradops';
import { rgba } from '../../drawing/src/renderer/paint';
import { readColor } from './colorformat';
import { ColorPicker } from './colorpicker';
import { h } from './dom';
import { icon } from './host';
import { NumberBox } from './numbox';
import { Slider } from './slider';

export interface StopColor { color: string; alpha: number }
export interface GradientPreset { name: string; stops: GradientStop[] }
export interface StopsOptions {
  /** The stops now, in the order they are kept; null when there is no gradient to edit (any more). */
  get(): GradientStop[] | null;
  /** `final` is false while dragging and true when the change is done (one undo step). */
  set(stops: GradientStop[], final: boolean): void;
  /** Called before the first change of each undo step. */
  begin?(): void;
  /** Smoothness, 0…1. Reading null hides it (kinds it means nothing to). */
  smooth?: { get(): number | null; set(v: number, final: boolean): void };
  /** The picked stop, when something else follows it (the handles on the canvas). */
  sel?: { get(): number; set(i: number): void };
  /** Colors with opacity (default true). */
  alpha?: boolean;
  /** How the bar is drawn (default: the stops with their smoothness, left to right). */
  css?(stops: GradientStop[]): string;
  /** What is being edited, for the window's title. */
  title?: string;
  /** Leave the Reverse button to the app. */
  noReverse?: boolean;
  /** The color of one stop in the list, when it isn't the app's usual one (`GradientApp.colorBox`). */
  colorBox?: GradientApp['colorBox'];
  /** Tallest the list of stops gets before it scrolls. */
  listHeight?(): number;
}
/** What the editor takes from the app it is in. */
export interface GradientApp {
  /** The color of one stop in the list: the app's color box, or (without it) a swatch that calls `pickColor`. */
  colorBox?(o: { get(): StopColor; set(c: StopColor, final: boolean): void; alpha: boolean; onOpen(): void }): { el: HTMLElement; sync(): void; destroy?(): void };
  pickColor?(anchor: HTMLElement, o: { get(): StopColor; set(c: StopColor, final: boolean): void; alpha: boolean }): void;
  /** A gradient from colors on the screen, of at most `n` stops. */
  pickGradient?(n: number): Promise<GradientStop[] | null>;
  eyedropper?: (live: (hex: string) => void) => Promise<string | null>;
  /** The user's own presets, and how many stops a picked gradient gets at most. */
  memory(): { presets?: GradientPreset[]; pickStops?: number };
  remember(m: { presets?: GradientPreset[]; pickStops?: number }): void;
  /** More presets than the suite's. */
  presets?: GradientPreset[];
  say(text: string): void;
}
let app: GradientApp = { memory: () => ({}), remember: () => undefined, say: () => undefined };
export function setGradientApp(a: GradientApp) { app = a; }

const S = (offset: number, color: string, alpha = 1): GradientStop => ({ offset, color, alpha });
export const GRADIENT_PRESETS: GradientPreset[] = [
  { name: 'Black to white', stops: [S(0, '#000000'), S(1, '#ffffff')] },
  { name: 'White fade', stops: [S(0, '#ffffff'), S(1, '#ffffff', 0)] },
  { name: 'Black fade', stops: [S(0, '#000000'), S(1, '#000000', 0)] },
  { name: 'Sunset', stops: [S(0, '#ff5f6d'), S(0.5, '#ffa25c'), S(1, '#ffc371')] },
  { name: 'Ocean', stops: [S(0, '#2193b0'), S(1, '#6dd5ed')] },
  { name: 'Neon', stops: [S(0, '#f72585'), S(0.5, '#7209b7'), S(1, '#4cc9f0')] },
  { name: 'Mint', stops: [S(0, '#00b09b'), S(1, '#96c93d')] },
  { name: 'Fire', stops: [S(0, '#f12711'), S(1, '#f5af19')] },
  { name: 'Gold', stops: [S(0, '#7a5a12'), S(0.35, '#f6e27a'), S(0.6, '#d4a017'), S(1, '#fff3b0')] },
  { name: 'Silver', stops: [S(0, '#6e6e6e'), S(0.45, '#f2f2f2'), S(0.7, '#a6a6a6'), S(1, '#e8e8e8')] },
  { name: 'Rainbow', stops: [S(0, '#ff0000'), S(0.17, '#ff9900'), S(0.33, '#ffee00'), S(0.5, '#33dd33'), S(0.67, '#2299ff'), S(0.83, '#6633ff'), S(1, '#cc22cc')] },
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const CHECKER = 'repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0/8px 8px';
const copy = (s: GradientStop[]) => s.map((x) => ({ ...x }));
/** CSS for a gradient, left to right. */
export const stopsCss = (stops: GradientStop[], smooth = 0) => `linear-gradient(90deg, ${easedStops([...stops].sort((a, b) => a.offset - b.offset), smooth).map((s) => `${rgba(s.color, s.alpha)} ${(s.offset * 100).toFixed(2)}%`).join(', ')})`;

// Every editor on the page: a change in one shows in the others.
const live = new Set<StopsModel>();
let dragging = false;
/** A stop is being dragged (panels hold off rebuilding). */
export const draggingStop = () => dragging;
/** Show changes made elsewhere (undo, the canvas) in every open gradient editor. */
export const syncGradients = () => live.forEach((m) => m.follow());

const PICK = 8;

/** Reading and changing one gradient, shared by the panel and the window. */
class StopsModel {
  readonly o: StopsOptions;
  private local = 0;
  private open = false;
  private was = false;
  constructor(o: StopsOptions, private redraw: () => void, private host: () => HTMLElement) { this.o = o; live.add(this); }
  stops() { return this.o.get() ?? []; }
  /** Redraw, or leave the list once the editor has left the page. */
  follow() { const on = this.host().isConnected; if (on) this.was = true; else if (this.was) { live.delete(this); return; } this.redraw(); }
  get sel() { return Math.max(0, Math.min(this.o.sel ? this.o.sel.get() : this.local, this.stops().length - 1)); }
  set sel(i: number) { if (this.o.sel) this.o.sel.set(i); else this.local = i; }
  private start() { if (!this.open) { this.open = true; this.o.begin?.(); } }
  put(stops: GradientStop[], final: boolean) { this.start(); this.o.set(stops, final); if (final) this.open = false; syncGradients(); }
  smooth() { return this.o.smooth?.get() ?? 0; }
  putSmooth(v: number, final: boolean) { this.start(); this.o.smooth!.set(v, final); if (final) this.open = false; syncGradients(); }
  patch(i: number, p: Partial<GradientStop>, final: boolean) { this.put(this.stops().map((s, j) => (j === i ? { ...s, ...p } : { ...s })), final); }
  css(stops = this.stops()) { return this.o.css?.(stops) ?? stopsCss(stops, this.smooth()); }
  colorAt(t: number) { return stopColorAt(this.stops(), t, this.smooth()); }
  full() { if (this.stops().length < MAX_STOPS) return false; app.say(`A gradient holds ${MAX_STOPS} colors at most`); return true; }
  /** A stop at `t` in the color already there; without `t`, halfway to the next one. */
  add(t?: number, final = true): number {
    if (this.full()) return -1;
    const s = this.stops();
    if (t === undefined) {
      const o = [...s].sort((a, b) => a.offset - b.offset), cur = s[this.sel], k = o.indexOf(cur), nx = o[k + 1] ?? o[k - 1];
      t = nx ? (cur.offset + nx.offset) / 2 : 0.5;
    }
    const c = this.colorAt(t);
    this.sel = s.length;
    this.put([...copy(s), { offset: r4(t), color: c.color, alpha: c.alpha }], final);
    return s.length;
  }
  remove(i: number) {
    const s = this.stops();
    if (s.length <= 2) { app.say('A gradient needs at least two stops'); return; }
    this.sel = Math.max(0, i - 1);
    this.put(copy(s.filter((_, j) => j !== i)), true);
  }
  reverse() { const n = this.stops().length, k = [...this.stops()].map((s, i) => ({ s, i })).sort((a, b) => a.s.offset - b.s.offset).findIndex((x) => x.i === this.sel); this.sel = n - 1 - k; this.put(reverseStops(this.stops()), true); }
  /** Delete removes the picked stop, the arrows move it (Shift: further). */
  key(e: KeyboardEvent) {
    const t = e.target as HTMLElement;
    if (t.matches('input, textarea, select, [contenteditable]') || e.ctrlKey || e.metaKey || e.altKey) return false;
    const i = this.sel, s = this.stops()[i];
    if (!s) return false;
    if (e.key === 'Delete' || e.key === 'Backspace') this.remove(i);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') this.patch(i, { offset: r4(clamp01(s.offset + (e.key === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 0.1 : 0.01))) }, true);
    else return false;
    e.preventDefault(); e.stopPropagation();
    return true;
  }
}

/** The bar with a mark per stop. */
class StopBar {
  readonly el: HTMLElement; private bar: HTMLElement; private marks: HTMLElement; private away = -1;
  constructor(private m: StopsModel, big: boolean, private openColor: (i: number) => void) {
    this.bar = h('div', { class: 'cg-bar', title: 'Click to add a stop' });
    this.marks = h('div', { class: 'cg-marks' });
    this.el = h('div', { class: `cg-strip${big ? ' big' : ''}`, tabindex: '0', 'aria-label': 'Gradient stops: Delete removes the picked one, the arrow keys move it' }, this.marks, this.bar);
    this.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); this.el.focus({ preventScroll: true });
      const k = [...this.marks.children].indexOf((e.target as HTMLElement).closest('.cg-mark')!);
      if (k >= 0) { this.m.sel = k; syncGradients(); this.drag(e, k, false); return; }
      const r = this.bar.getBoundingClientRect();
      if (e.clientY < r.top - 2) return;
      const i = this.m.add(clamp01((e.clientX - r.left) / r.width), false);
      if (i >= 0) this.drag(e, i, true);
    });
    this.el.addEventListener('dblclick', (e) => { const k = [...this.marks.children].indexOf((e.target as HTMLElement).closest('.cg-mark')!); if (k >= 0) this.openColor(k); });
    this.el.addEventListener('keydown', (e) => { if (e.target === this.el) this.m.key(e); });
  }
  private drag(e: PointerEvent, i: number, added: boolean) {
    const r = this.marks.getBoundingClientRect(), box = this.el.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    let moved = false, raf = 0, last: PointerEvent | null = null;
    dragging = true;
    this.el.setPointerCapture(e.pointerId);
    const step = (ev: PointerEvent) => {
      const s = this.m.stops(); if (!s[i]) return;
      this.away = s.length > 2 && (ev.clientY - box.bottom > 24 || box.top - ev.clientY > 34) ? i : -1;
      const t = clamp01((ev.clientX - r.left) / Math.max(1, r.width));
      this.m.patch(i, { offset: ev.shiftKey ? Math.round(t * 20) / 20 : r4(t) }, false);
    };
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return;
      moved = true; last = ev;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) step(last); });
    };
    const up = (ev: PointerEvent) => {
      this.el.removeEventListener('pointermove', mv); this.el.removeEventListener('pointerup', up); this.el.removeEventListener('pointercancel', up);
      cancelAnimationFrame(raf); if (last && ev.type === 'pointerup') step(last);
      dragging = false;
      const gone = this.away >= 0; this.away = -1;
      if (gone) this.m.remove(i); else if (moved || added) this.m.put(copy(this.m.stops()), true);
    };
    this.el.addEventListener('pointermove', mv); this.el.addEventListener('pointerup', up); this.el.addEventListener('pointercancel', up);
  }
  sync() {
    const stops = this.m.stops(), sel = this.m.sel;
    this.bar.style.background = `${this.m.css(this.away >= 0 ? stops.filter((_, i) => i !== this.away) : stops)}, ${CHECKER}`;
    if (this.marks.childElementCount !== stops.length) this.marks.replaceChildren(...stops.map(() => h('div', { class: 'cg-mark' }, h('i', {}))));
    stops.forEach((s, i) => {
      const el = this.marks.children[i] as HTMLElement;
      el.style.left = `${s.offset * 100}%`;
      (el.firstElementChild as HTMLElement).style.background = `linear-gradient(${rgba(s.color, s.alpha)}, ${rgba(s.color, s.alpha)}), repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0/6px 6px`;
      el.classList.toggle('picked', i === sel); el.classList.toggle('away', i === this.away);
      el.title = `${Math.round(s.offset * 1000) / 10}% · drag to move (Shift: in steps), drag away to remove, double-click for its color`;
    });
  }
}

const ib = (ic: string, title: string, onclick: (e: MouseEvent) => void) => h('button', { type: 'button', class: 'cg-ib', title, onclick }, icon(ic, 14));
/** The buttons that change the whole gradient. */
function toolButtons(m: StopsModel) {
  const t = (ic: string, title: string, f: (s: GradientStop[]) => GradientStop[]) => ib(ic, title, () => { if (m.stops().length) { m.put(f(m.stops()), true); } });
  return [
    m.o.noReverse ? null : ib('swap', 'Reverse: turn the gradient around', () => m.reverse()),
    t('distH', 'Even: space the stops out evenly', evenStops),
    t('desaturate', 'Desaturate: every stop to its gray', desaturateStops),
    t('invertColors', 'Invert colors: every stop to its opposite color', invertStops),
    t('simplify', 'Simplify: drop the stops the gradient can do without', (s) => simplifyStops(s)),
  ];
}
function pickButton(m: StopsModel) {
  if (!app.pickGradient) return [];
  const n = () => Math.max(2, Math.min(MAX_STOPS, app.memory().pickStops ?? PICK));
  const box = new NumberBox({ integer: true, title: 'Stops: how many the picked gradient gets at most (fewer when the colors allow)', get: n, set: (v) => app.remember({ pickStops: Math.max(2, Math.min(MAX_STOPS, Math.round(v))) }), min: 2, max: MAX_STOPS, step: 1, decimals: 0, cls: 'cg-prec', prop: null });
  const b = h('button', { type: 'button', class: 'cg-btn cg-pick', title: 'Pick gradient: drag a line over any colors on the screen (any monitor, other apps too) and they become the gradient. Esc or right-click cancels.' }, icon('eyedropper', 14), h('span', {}, 'Pick'));
  b.onclick = async () => {
    b.classList.add('on');
    try { const s = await app.pickGradient!(n()); if (s?.length) { m.sel = 0; m.put(s, true); app.say(`Picked a gradient of ${s.length} stops`); } } finally { b.classList.remove('on'); }
  };
  return [b, box.el];
}
function presetRow(m: StopsModel) {
  const row = h('div', { class: 'cg-presets' });
  const fill = () => {
    const mine = app.memory().presets ?? [], flat = m.o.alpha === false;
    const chip = (p: GradientPreset, own: boolean) => {
      const b = h('button', { type: 'button', class: 'cg-chip', title: `${p.name}${own ? ' · right-click to remove' : ''}` });
      b.style.background = `${stopsCss(p.stops)}, repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0/6px 6px`;
      b.onclick = () => { m.sel = 0; m.put(p.stops.map((s) => ({ ...s, ...(flat ? { alpha: 1 } : {}) })), true); };
      if (own) b.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); app.remember({ presets: (app.memory().presets ?? []).filter((x) => x !== p) }); fill(); app.say(`Removed “${p.name}”`); };
      return b;
    };
    const save = h('button', { type: 'button', class: 'cg-chip cg-save', title: 'Save this gradient as a preset' }, icon('plus', 12));
    save.onclick = () => { const s = m.stops(); if (!s.length) return; const all = app.memory().presets ?? []; app.remember({ presets: [...all, { name: `My gradient ${all.length + 1}`, stops: copy(s) }] }); fill(); app.say('Gradient saved to the presets'); };
    row.replaceChildren(...[...GRADIENT_PRESETS, ...(app.presets ?? [])].filter((p) => !flat || p.stops.every((s) => s.alpha === 1)).map((p) => chip(p, false)), ...mine.map((p) => chip(p, true)), save);
  };
  fill();
  return row;
}
const smoothSlider = (m: StopsModel) => new Slider({ label: 'Smoothness', compact: true, min: 0, max: 1, step: 0.01, scale: 100, suffix: '%', decimals: 0, def: 0, prop: null, title: '0: straight from color to color · 100: the colors ease into and out of each stop', get: () => m.smooth(), set: (v, f) => m.putSmooth(v, f) });

/** A swatch, its value as text and (with opacity) how opaque it is. */
function swatchBox(o: Parameters<NonNullable<GradientApp['colorBox']>>[0]) {
  const chip = h('i', {}), sw = h('button', { type: 'button', class: 'cg-sw', title: 'Change this color' }, chip);
  const text = h('input', { type: 'text', class: 'cg-hex', spellcheck: 'false', title: 'Hex, or any color as text: rgb(), hsl(), a name' });
  const op = o.alpha ? new NumberBox({ get: () => Math.round(o.get().alpha * 100), set: (v, f) => o.set({ ...o.get(), alpha: clamp01(v / 100) }, f), min: 0, max: 100, suffix: '%', decimals: 0, title: 'Opacity', prop: 'opacity', cls: 'cg-op' }) : null;
  sw.onclick = () => { o.onOpen(); app.pickColor?.(sw, o); };
  text.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') text.blur(); });
  text.addEventListener('change', () => { const c = readColor(text.value, 'hex'); if (c) o.set({ color: c.color, alpha: o.alpha ? c.alpha ?? o.get().alpha : 1 }, true); sync(); });
  const sync = () => { const c = o.get(), q = rgba(c.color, c.alpha); chip.style.background = `linear-gradient(${q}, ${q}), repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0/6px 6px`; if (document.activeElement !== text) text.value = c.color; op?.sync(); };
  sync();
  return { el: h('div', { class: 'cg-cbox' }, sw, text, op?.el ?? null), sync, destroy: undefined };
}

/** The editor in a panel: the bar, tools, smoothness, presets and a row per stop. */
export class StopsEditor {
  readonly el: HTMLDivElement;
  private m: StopsModel; private bar: StopBar; private smooth: Slider | null; private list: HTMLElement; private head: HTMLElement;
  private rows: { i: number; el: HTMLElement; off: NumberBox; col: ReturnType<NonNullable<GradientApp['colorBox']>> }[] = [];
  private key = '';
  constructor(o: StopsOptions) {
    const m = this.m = new StopsModel(o, () => this.sync(), () => this.el);
    this.bar = new StopBar(m, false, (i) => { const r = this.rows.find((x) => x.i === i); (r?.col.el.querySelector('button') as HTMLElement | null)?.click(); });
    this.smooth = o.smooth ? smoothSlider(m) : null;
    this.list = h('div', { class: 'cg-list' });
    this.head = h('span', {}, 'Stops');
    this.el = h('div', { class: 'cg-stops' }, this.bar.el,
      h('div', { class: 'cg-tools' }, ...pickButton(m), h('span', { class: 'spacer' }), ...toolButtons(m), ib('popout', 'Open the gradient in its own large window', () => openGradientWindow(o))),
      this.smooth?.el ?? null, presetRow(m),
      h('div', { class: 'cg-head' }, this.head, h('button', { type: 'button', class: 'cg-ib', title: 'Add a stop after the picked one', onclick: () => m.add() }, icon('plus', 14))), this.list);
    this.sync();
  }
  /** A line above the stops (default “Stops”). */
  set heading(t: string) { this.head.textContent = t; }
  sync() {
    const stops = this.m.stops();
    if (this.m.o.listHeight) this.list.style.maxHeight = `${this.m.o.listHeight()}px`;
    this.bar.sync();
    if (this.smooth) { this.smooth.el.hidden = this.m.o.smooth!.get() === null; this.smooth.sync(); }
    this.build(stops);
    const sel = this.m.sel;
    for (const r of this.rows) { r.el.classList.toggle('picked', r.i === sel); r.off.sync(); r.col.sync(); }
  }
  /** One row per stop, in the order they lie (left alone while one is typed in or dragged). */
  private build(stops: GradientStop[]) {
    const order = stops.map((s, i) => ({ s, i })).sort((a, b) => a.s.offset - b.s.offset).map((x) => x.i), key = order.join();
    if (this.rows.length === stops.length && (key === this.key || dragging || this.list.contains(document.activeElement))) return;
    this.key = key;
    this.rows.forEach((r) => r.col.destroy?.());
    const m = this.m, at = (i: number) => m.stops()[i] ?? S(0, '#000000');
    this.rows = order.map((i) => {
      const off = new NumberBox({ get: () => Math.round(at(i).offset * 1000) / 10, set: (v, f) => m.patch(i, { offset: r4(clamp01(v / 100)) }, f), min: 0, max: 100, step: 1, decimals: 1, suffix: '%', title: 'Stop location', prop: null, cls: 'cg-off' });
      const col = (m.o.colorBox ?? app.colorBox ?? swatchBox)({ get: () => ({ color: at(i).color, alpha: at(i).alpha }), set: (c, f) => m.patch(i, { color: c.color, alpha: c.alpha }, f), alpha: m.o.alpha !== false, onOpen: () => { m.sel = i; syncGradients(); } });
      const el = h('div', { class: 'cg-row' }, off.el, col.el, ib('minus', 'Remove this stop', (e) => { e.stopPropagation(); m.remove(i); }));
      el.addEventListener('pointerdown', () => { if (m.sel !== i) { m.sel = i; syncGradients(); } });
      return { i, el, off, col };
    });
    this.list.replaceChildren(...this.rows.map((r) => r.el));
  }
}

let win: { close(): void } | null = null, place: { x: number; y: number } | null = null;
export const closeGradientWindow = () => win?.close();
/** The large window: a big bar, the tools, and the picked stop's place and color with the whole color picker. It stays
 *  open over the app, follows undo and whatever is selected next, and closes when there is no gradient any more. */
export function openGradientWindow(o: StopsOptions) {
  win?.close();
  if (!o.get()) return;
  const m: StopsModel = new StopsModel(o, () => sync(), () => el);
  const at = () => m.stops()[m.sel] ?? S(0, '#000000');
  const bar = new StopBar(m, true, () => undefined), smooth = o.smooth ? smoothSlider(m) : null;
  const pos = new Slider({ label: 'Position', compact: true, min: 0, max: 1, step: 0.001, scale: 100, suffix: '%', decimals: 1, def: null, prop: null, title: 'Where the picked stop is', get: () => at().offset, set: (v, f) => m.patch(m.sel, { offset: r4(clamp01(v)) }, f) });
  let taking = false;
  const P = new ColorPicker({ alpha: o.alpha !== false, eyedropper: app.eyedropper, get: () => ({ color: at().color, alpha: at().alpha }), set: (c, f) => { taking = true; m.patch(m.sel, { color: c.color, alpha: c.alpha }, f); taking = false; } });
  const which = h('b', {}), name = h('b', {}, `Gradient${o.title ? ` · ${o.title}` : ''}`);
  const head = h('div', { class: 'cg-win-h' }, name, h('span', { class: 'spacer' }), ib('close', 'Close (Esc)', () => close()));
  const el = h('div', { class: 'cg-win', role: 'dialog', 'aria-label': 'Gradient', tabindex: '-1' }, head,
    h('div', { class: 'cg-win-b' }, bar.el,
      h('div', { class: 'cg-tools' }, ...pickButton(m), h('span', { class: 'spacer' }), ...toolButtons(m), ib('plus', 'Add a stop after the picked one', () => m.add())),
      smooth?.el ?? null, presetRow(m),
      h('div', { class: 'cg-win-k' }, h('div', { class: 'cg-head' }, which, ib('minus', 'Remove this stop (Delete)', () => m.remove(m.sel))), pos.el, P.el)));
  let shown = '';
  const state = () => JSON.stringify([m.stops(), m.sel, o.smooth?.get()]);
  const sync = () => {
    if (!o.get()) { close(); return; }
    shown = state();
    bar.sync(); pos.sync();
    if (smooth) { smooth.el.hidden = o.smooth!.get() === null; smooth.sync(); }
    const order = m.stops().map((x, i) => ({ t: x.offset, i })).sort((a, b) => a.t - b.t);
    which.textContent = `Stop ${order.findIndex((x) => x.i === m.sel) + 1} of ${order.length}`;
    // (Not while the picker itself is the one changing the color: it keeps its hue through grays.)
    if (!taking) P.sync();
  };
  // Undo, the canvas or another selection change the gradient without telling anyone here.
  const watch = setInterval(() => { if (!dragging && (!o.get() || state() !== shown)) sync(); }, 150);
  const close = () => { if (win !== me) return; win = null; clearInterval(watch); live.delete(m); P.destroy(); el.remove(); };
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !document.querySelector('.dd-list')) { e.stopPropagation(); close(); } else if (e.target !== bar.el) m.key(e); });
  head.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault(); head.setPointerCapture(e.pointerId);
    const dx = e.clientX - el.offsetLeft, dy = e.clientY - el.offsetTop;
    const mv = (ev: PointerEvent) => put(ev.clientX - dx, ev.clientY - dy), up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); };
    head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up);
  });
  const put = (x: number, y: number) => { place = { x: Math.max(80 - el.offsetWidth, Math.min(innerWidth - 80, x)), y: Math.max(0, Math.min(innerHeight - 32, y)) }; el.style.left = `${place.x}px`; el.style.top = `${place.y}px`; };
  const me = win = { close };
  document.body.append(el);
  sync();
  if (place) put(place.x, place.y); else { put((innerWidth - el.offsetWidth) / 2, Math.max(40, (innerHeight - el.offsetHeight) / 2)); place = null; }
  el.focus({ preventScroll: true });
}

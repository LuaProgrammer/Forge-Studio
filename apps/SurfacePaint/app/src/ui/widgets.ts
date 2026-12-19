// Panel widgets in the Substance style: label | slider track | value box, collapsible sections, modals, menus.
import { NumberBox } from '@forge/controls/numbox';
import { PREFS, keepPrefs } from '../core/prefs';
import { applyOrder, foldSection, setSectionMemory } from '@forge/controls/sections';
import { subGroup } from '@forge/controls/subgroup';
import { menuKey } from './shortcuts';
import { h, clamp, esc, isHex, normHex } from '../util';
import { Slider } from '@forge/controls/slider';
import { currentList } from '@forge/controls/listpop';
import { icon } from './icons';
import { onTop } from '@forge/controls/tooltip';

export type Upd = HTMLElement & { update?: () => void };
const live = new Set<Upd>();
/** Refresh every mounted widget from its getter (after undo, picker, etc.). */
export function refreshWidgets() { for (const w of [...live]) { if (!w.isConnected) live.delete(w); else w.update?.(); } }
function track(w: Upd) { live.add(w); return w; }

export interface SliderOpts {
  label: string; min: number; max: number; step?: number; get: () => number; set: (v: number) => void;
  fmt?: (v: number) => string; onStart?: () => void; onEnd?: () => void; title?: string; softMax?: number; compact?: boolean; disabled?: () => boolean;
  /** Highest value that can be typed in (above the slider's end, like Substance). Default: 0..1 values stay in range, others allow up to 10× max. */
  hardMax?: number;
  /** Lowest value that can be typed in (below the slider's start). Default: the slider's min. */
  hardMin?: number;
  /** Default value: when the value differs, a small reset arrow appears next to the label. */
  def?: number | (() => number | undefined);
  /** Slider response: 'log' spreads small values over most of the track (min must be > 0), a number > 1 is a power curve
   * (more room at the low end). Typed values are unaffected. */
  curve?: 'log' | number;
  /** On an "… X" slider: a lock of its own for the X / Y pair (e.g. a generator's "same in X and Y" setting). While it is
   * closed the Y slider shows and sets the X value. Without it the pair gets a lock that keeps the two values equal. */
  lock?: { get: () => boolean; set: (v: boolean) => void };
}
const defOf = (d: SliderOpts['def']) => (typeof d === 'function' ? d() : d);
/** The small reset arrow shown next to a changed value. */
function resetBtn(label: string, run: () => void) {
  const b = h('button.sl-reset', { type: 'button', title: 'Reset ' + label + ' to its default', 'aria-label': 'Reset ' + label, hidden: true, html: icon('refresh', 11) });
  b.addEventListener('pointerdown', (e) => e.stopPropagation());
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); run(); });
  return b;
}
/** What a slider's end is remembered under when typing moves it, for this session: panel, section and label. */
function rangeKey(el: HTMLElement, label: string) {
  if (!el.isConnected) return '';
  const sec = el.closest('.sec, details, [data-toolgroup]'); const t = sec?.querySelector('.vsec-t, summary')?.textContent?.trim() || (sec as HTMLElement | null)?.dataset?.toolgroup || '';
  const pane = el.closest('[data-panel], .dock-panel, .modal') as HTMLElement | null; const pn = pane?.dataset?.panel || pane?.querySelector('.dp-title, .modal-title, h2')?.textContent?.trim() || '';
  return pn + '|' + t + '|' + label;
}
/** The suite's slider (packages/controls), with SurfacePaint's options: any number format, an undo step per change
 *  (onStart / onEnd), X / Y pairs. */
export function slider(o: SliderOpts): Upd {
  const step = o.step ?? 0.01;
  const decimals = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  const fmt = o.fmt || ((v: number) => v.toFixed(decimals));
  // typed values may go past the slider's end (10x). Only true fractions stay in range: opacity, flow, hardness
  // and the like, where more than 100% means nothing (sliders can also pass hardMax themselves)
  const fraction = o.min >= 0 && o.max <= 1 && /opacity|flow|hardness|grey|gray|alpha|mix|amount|blend|balance|threshold|lazy/i.test(o.label);
  const typedMax = o.hardMax ?? (fraction ? o.max : o.max > 0 ? o.max * 10 : o.max);
  // the box shows fmt(v) (e.g. 40 for 0.4, or +0.6 for a height of 0.8): read typed numbers back through the same line
  const d0 = parseFloat(fmt(o.min).replace(',', '.')), d1 = parseFloat(fmt(o.max).replace(',', '.'));
  const A = !isNaN(d0) && !isNaN(d1) && o.max !== o.min && d1 !== d0 ? (d1 - d0) / (o.max - o.min) : 1, B = A === 1 && (isNaN(d0) || isNaN(d1)) ? 0 : (isNaN(d0) ? 0 : d0 - A * o.min);
  let open = false;   // a change under way: one undo step from its start to its end
  const s = new Slider({
    label: o.label, title: o.title, min: o.min, max: o.max, softMax: o.softMax, step, curve: o.curve, hardMax: typedMax, hardMin: o.hardMin,
    scale: A, offset: B, format: fmt, decimals: Math.min(6, Math.max(0, Math.ceil(-Math.log10(Math.abs(A) * step) - 1e-6))), integer: false, live: false, fine: true, tab: true,
    compact: o.compact, disabled: () => !!o.disabled?.(), def: o.def === undefined ? null : () => defOf(o.def),
    get: () => o.get(),
    set: (v, final) => {
      const going = open; if (!open) { open = true; o.onStart?.(); }
      if (!going || !final || v !== o.get()) o.set(v);
      if (final) { open = false; o.onEnd?.(); }
    },
    rangeKey: (e) => rangeKey(e, o.label),
    menuReset: (e) => !e.closest('.xp-row'),   // rows that can be exposed as parameters have their own menu, with Reset in it
  });
  const el = track(s.el) as Upd;
  el.title = (o.title ? o.title + '\n' : '') + 'Drag the name, the number or the bar · Shift+drag: fine · Ctrl+drag: coarse steps · double-click the name: type a value (math works: 120/3) · right-click: reset';
  el.update = () => s.sync();
  (el as any).__reset = () => s.reset();
  (el as any).__sl = o;
  return el;
}

// ---- X / Y pairs: a slider "Offset X" directly followed by "Offset Y" becomes one row, "Offset", with the two
// sliders side by side and a lock between them (like Substance's Tiling). Done for every panel as sliders appear.
const AXES: Record<string, string> = { X: 'Y', U: 'V', horizontal: 'vertical', Horizontal: 'Vertical' };
/** The shared name of two slider labels that make an X / Y pair, or null. */
export function pairName(a: string, b: string): string | null {
  if (a === 'Across' && b === 'Down') return 'Repeat';
  const m = /^(.*\S)\s+(X|U|horizontal|Horizontal)$/.exec(a);
  return m && b === m[1] + ' ' + AXES[m[2]] ? m[1] : null;
}
const LOCKS_KEY = 'sp.sliderLocks';
let locks: Record<string, boolean> = {};
try { locks = JSON.parse(localStorage.getItem(LOCKS_KEY) || '{}') || {}; } catch { /* private window */ }
function pairUp(A: Upd, B: Upd, name: string) {
  const a: SliderOpts = (A as any).__sl, b: SliderOpts = (B as any).__sl;
  const own = a.lock; const key = name.toLowerCase();
  const isLocked = () => (own ? own.get() : !!locks[key]);
  const bGet = b.get, bSet = b.set, aSet = a.set;
  const fit = (v: number, o: SliderOpts) => clamp(v, o.hardMin ?? o.min, o.hardMax ?? Math.max(o.max, v));
  if (own) {
    // the pair's own setting: while closed, Y is X
    b.get = () => (own.get() ? a.get() : bGet());
    b.set = (v) => { if (own.get()) { aSet(v); A.update?.(); } else bSet(v); };
    a.set = (v) => { aSet(v); if (own.get()) B.update?.(); };
  } else {
    a.set = (v) => { aSet(v); if (isLocked()) { bSet(fit(v, b)); B.update?.(); } };
    b.set = (v) => { bSet(v); if (isLocked()) { aSet(fit(v, a)); A.update?.(); } };
  }
  const axes = /\sU$/.test(a.label) ? 'U and V' : 'X and Y';
  const lk = h('button.sl2-lock', { type: 'button' }) as HTMLButtonElement;
  const paint = () => { const on = isLocked(); lk.classList.toggle('on', on); lk.innerHTML = icon(on ? 'lock' : 'unlock', 13); lk.title = on ? `${axes} are locked together: click to set them apart` : `Lock ${axes} together`; lk.setAttribute('aria-pressed', String(on)); };
  lk.addEventListener('pointerdown', (e) => e.stopPropagation());
  lk.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation(); const on = !isLocked();
    if (own) own.set(on);
    else {
      locks[key] = on; try { localStorage.setItem(LOCKS_KEY, JSON.stringify(locks)); } catch { /* ignore */ }
      // closing the lock makes Y the same as X
      if (on && Math.abs(bGet() - a.get()) > 1e-9) { b.onStart?.(); bSet(fit(a.get(), b)); b.onEnd?.(); }
    }
    if (lk.isConnected) { paint(); A.update?.(); B.update?.(); }
  });
  const row = h('div.sl2-row');
  const wrap = track(h('div.sl2', { title: a.title || '' }, h('div.sl2-lab', {}, h('span.sl-t', { text: axes === 'U and V' ? name + ' U / V' : name })), row)) as Upd;
  wrap.update = paint;
  A.classList.add('pair'); B.classList.add('pair');
  A.replaceWith(wrap); row.append(A, lk, B);
  paint(); B.update?.();
}
function pairIn(root: ParentNode) {
  for (const A of root.querySelectorAll<Upd>('.sl.slr:not(.pair):not(.compact)')) {
    const B = A.nextElementSibling as Upd | null;
    if (!B || !B.matches('.sl.slr:not(.pair):not(.compact)') || !(A as any).__sl || !(B as any).__sl) continue;
    const name = pairName((A as any).__sl.label, (B as any).__sl.label); if (!name) continue;
    // X, Y and Z (gravity, wind) stay three rows: a lock for two of them would mean nothing
    const C = B.nextElementSibling as Upd | null; if (C && (C as any).__sl && /\sZ$/.test((C as any).__sl.label)) continue;
    pairUp(A, B, name);
  }
}
if (typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
  new MutationObserver((ms) => {
    const roots = new Set<ParentNode>();
    for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.parentNode) roots.add(n.parentNode);
    for (const r of roots) pairIn(r);
  }).observe(document.documentElement, { childList: true, subtree: true });
}

export function colorRow(label: string, get: () => string, set: (v: string) => void, o: { onStart?: () => void; onEnd?: () => void; title?: string; def?: string | (() => string | undefined) } = {}): Upd {
  const cp = h('input.cr-pick', { type: 'color', 'aria-label': label }) as HTMLInputElement;
  const tx = h('input.cr-hex', { type: 'text', spellcheck: 'false', 'aria-label': label + ' hex' }) as HTMLInputElement;
  const cdef = () => (typeof o.def === 'function' ? o.def() : o.def);
  const rs = resetBtn(label, () => { const d = cdef(); if (!d) return; o.onStart?.(); set(d); o.onEnd?.(); el.update!(); });
  const el = track(h('div.sl.color', { title: o.title || '' }, h('span.sl-lab', {}, h('span.sl-t', { text: label }), rs), h('div.cr', {}, cp, tx))) as Upd;
  el.update = () => { const v = get(); if (document.activeElement !== tx) tx.value = v.toUpperCase(); cp.value = v; const d = cdef(); rs.hidden = !d || d.toLowerCase() === v.toLowerCase(); };
  let started = false;
  cp.addEventListener('input', () => { if (!started) { o.onStart?.(); started = true; } set(cp.value); tx.value = cp.value.toUpperCase(); });
  cp.addEventListener('change', () => { started = false; o.onEnd?.(); });
  tx.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') tx.blur(); });
  tx.addEventListener('change', () => { if (isHex(tx.value)) { o.onStart?.(); set(normHex(tx.value)); o.onEnd?.(); } el.update!(); });
  el.update();
  return el;
}

export function selectRow(label: string, options: { v: string | number; l: string }[], get: () => any, set: (v: any) => void, title = ''): Upd {
  const sel = h('select.sel', { 'aria-label': label }) as HTMLSelectElement;
  for (const o of options) sel.appendChild(h('option', { value: String(o.v), text: o.l }));
  const el = track(h('div.sl.select', { title }, h('label.sl-lab', { text: label }), sel)) as Upd;
  el.update = () => { sel.value = String(get()); };
  sel.addEventListener('change', () => { const o = options.find((x) => String(x.v) === sel.value); set(o ? o.v : sel.value); });
  el.update();
  return el;
}

/** A label and a one-line text box (the value is set on change: Enter or leaving the box). */
export function textRow(label: string, get: () => string, set: (v: string) => void, title = '', placeholder = ''): Upd {
  const tx = h('input.sl-text', { type: 'text', 'aria-label': label, placeholder, spellcheck: 'false' }) as HTMLInputElement;
  const el = track(h('div.sl.select', { title }, h('label.sl-lab', { text: label }), tx)) as Upd;
  el.update = () => { if (document.activeElement !== tx) tx.value = get() ?? ''; };
  tx.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') tx.blur(); });
  tx.addEventListener('change', () => set(tx.value));
  el.update();
  return el;
}

export function toggleRow(label: string, get: () => boolean, set: (v: boolean) => void, title = ''): Upd {
  const cb = h('input', { type: 'checkbox' }) as HTMLInputElement;
  const el = track(h('label.tg', { title }, cb, h('span.tg-box'), h('span.tg-lab', { text: label }))) as Upd;
  el.update = () => { cb.checked = get(); };
  cb.addEventListener('change', () => set(cb.checked));
  el.update();
  return el;
}

/** Alt+click on a toggle runs `solo` instead (Substance: enable only this one). */
export function soloable<T extends HTMLElement>(el: T, solo: () => void): T {
  el.addEventListener('click', (e) => { if (!(e as MouseEvent).altKey) return; e.preventDefault(); e.stopPropagation(); solo(); refreshWidgets(); }, true);
  return el;
}
export function seg(options: { v: any; l: string; title?: string; icon?: string }[], get: () => any, set: (v: any) => void, label?: string): Upd {
  const box = h('div.seg', { role: 'group', 'aria-label': label || '' });
  const btns = options.map((o) => {
    const b = h('button', { type: 'button', title: o.title || o.l, html: (o.icon ? icon(o.icon, 14) : '') + (o.l ? `<span>${esc(o.l)}</span>` : '') });
    b.addEventListener('click', () => { set(o.v); el.update!(); });
    box.appendChild(b); return b;
  });
  const el = track(label ? h('div.sl.segrow', {}, h('label.sl-lab', { text: label }), box) : box) as Upd;
  el.update = () => options.forEach((o, i) => btns[i].setAttribute('aria-pressed', String(get() === o.v)));
  el.update();
  return el;
}

// the section cards every app has (@forge/controls/sections); folds and order are kept in the preferences, in one list for
// the whole app (section ids are unique), and what was folded before 0.7 stays folded
setSectionMemory(() => PREFS, keepPrefs);
if (!PREFS.folds) try { const f: Record<string, boolean> = {}; for (const id of JSON.parse(localStorage.getItem('sp.collapsed') || '[]') as string[]) f[id.replace(/^!/, '')] = id[0] === '!'; keepPrefs({ folds: { sp: f } }); } catch { /* */ }
/** What the main Properties sections are for (the ? in their header). */
const HELP: Record<string, string> = {
  Brush: 'How a stroke is laid down: size, flow, spacing and how pen pressure changes them. The rare settings are folded into the groups below.',
  Alpha: 'The shape of each brush dab: a picture whose light parts paint.',
  'Texture / UV': 'The picture itself, in U and V: flips, tiling, offset and how it is turned on the texture.',
  '3D Projection / Transform': 'How the picture is laid on the model in X, Y and Z: the projection, and its turn and position in 3D.',
  Material: 'The channels this layer paints or fills: color, height, roughness, metal, normal, emission and opacity.',
  'Color adjustments': 'Hue, saturation, levels and more on what the layer gives, before it blends with the layers under it.',
  'Layer effects': 'Effects on the layer’s own paint or fill (blur, warp, invert…), before it blends.',
};
export interface SectionExtra {
  /** What the section is for, behind a ? in its header (main sections have one by default). */
  help?: string;
  id?: string; right?: HTMLElement; startCollapsed?: boolean;
  /** What is in it, in two or three words: shown at the right of its heading while it is folded. */
  summary?: () => string;
  /** A feature that is switched on and off: its switch sits on the heading (on opens the section, off folds it). */
  toggle?: { get: () => boolean; set: (on: boolean) => void; title: string };
}
export function section(title: string, body: (HTMLElement | null | false)[], o: SectionExtra = {}) {
  const sum = o.summary ? h('span.vsec-sum') : null;
  const sw = o.toggle ? h('button.sg-sw', { type: 'button', title: o.toggle.title }) : null;
  const sec = foldSection({ key: 'sp', sk: o.id || title, title, body, open: !o.startCollapsed, actions: [sum, sw, o.right].filter(Boolean) as HTMLElement[], cls: 'sec', help: o.help ?? HELP[title] }) as Upd;
  if (sum || sw) {
    sec.update = () => {
      const on = o.toggle ? o.toggle.get() : true;
      if (sw) { sw.textContent = on ? 'on' : 'off'; sw.classList.toggle('on', on); sw.setAttribute('aria-pressed', String(on)); }
      if (sum) sum.textContent = o.toggle && !on ? '' : o.summary!();
    };
    sw?.addEventListener('click', (e) => { e.stopPropagation(); const on = !o.toggle!.get(); o.toggle!.set(on); if (on === sec.classList.contains('closed')) sec.querySelector<HTMLElement>(':scope > .vsec-h')?.click(); sec.update!(); });
    let q = 0; const later = () => { if (!q) q = requestAnimationFrame(() => { q = 0; sec.update?.(); }); };
    for (const ev of ['input', 'change', 'click', 'pointerup', 'keyup']) sec.addEventListener(ev, later);
    sec.update(); track(sec);
  }
  return sec;
}
/** A folding group inside a section (Brush › Pen pressure…): folded, it says what is in it; its fold is remembered. */
export function group(title: string, body: (HTMLElement | null | false)[], o: { summary?: () => string; changed?: () => boolean; toggle?: SectionExtra['toggle']; open?: boolean; id?: string } = {}) {
  const k = 'sg:' + (o.id || title);
  const g = subGroup({ title, body, summary: o.summary, changed: o.changed, toggle: o.toggle, open: o.open,
    memory: { get: () => PREFS.folds?.sp?.[k], set: (open) => keepPrefs({ folds: { ...(PREFS.folds || {}), sp: { ...(PREFS.folds?.sp || {}), [k]: open } } }) } });
  (g as Upd).update = g.refresh; track(g);
  return g;
}
/** Sections of this list can be dragged into another order: put them in the one that was chosen. */
export function sortSections(box: HTMLElement) { box.dataset.sorts = ''; applyOrder(box, 'sp'); }

export interface NumCell { l: string; title: string; get: () => number; set: (v: number) => void; min?: number; max?: number; step?: number; decimals?: number; suffix?: string; disabled?: () => boolean }
/** Two or three numbers on one row under their shared name: X / Y / Z (in the gizmo's colors) or W / H / D, with a lock when given. */
export function numRow(name: string, cells: NumCell[], o: { title?: string; onStart?: () => void; onEnd?: () => void; lock?: { get: () => boolean; set: (on: boolean) => void; title: string } } = {}): Upd {
  let open = false;
  const boxes = cells.map((c) => new NumberBox({ label: c.l, title: c.title, prop: null, min: c.min, max: c.max, step: c.step ?? 0.1, decimals: c.decimals ?? 2, suffix: c.suffix, disabled: c.disabled, get: c.get, cls: 'nv-' + c.l.toLowerCase(),
    set: (v, final) => { if (!open) { open = true; o.onStart?.(); } c.set(v); for (const b of boxes) if (b !== boxes[cells.indexOf(c)]) b.sync(); if (final) { open = false; o.onEnd?.(); } } }));
  const lk = o.lock ? h('button.sl2-lock', { type: 'button', onclick: () => { o.lock!.set(!o.lock!.get()); el.update!(); } }) : null;
  const el = track(h('div.numrow', { title: o.title || '' }, h('div.numrow-lab', {}, h('span.sl-t', { text: name }), lk), h('div.numrow-in', {}, ...boxes.map((b) => b.el)))) as Upd;
  el.update = () => { for (const b of boxes) b.sync(); if (lk) { const on = o.lock!.get(); lk.classList.toggle('on', on); lk.innerHTML = icon(on ? 'lock' : 'unlock', 13); lk.title = o.lock!.title; lk.setAttribute('aria-pressed', String(on)); } };
  el.update(); return el;
}
/** The end of a Texture / UV or 3D Projection heading: which space it works in, and a reset that shows once something differs. */
export function spaceTag(space: '2D' | '3D', changed: () => boolean, reset: () => void, what: string): HTMLElement {
  const rs = iconBtn('refresh', what, (e) => { e.stopPropagation(); reset(); }, 'mini');
  const el = track(h('span.spacetag.s' + space.toLowerCase(), {}, rs, h('b', { text: space, title: space === '2D' ? 'Works on the picture itself, in its own space (U and V)' : 'Works in the 3D scene (X, Y and Z)' }))) as any as Upd;
  el.update = () => { rs.hidden = !changed(); }; el.update(); return el;
}
/** The two flips of a picture or layer, in its own 2D space: buttons that stay pressed. (A copy on the other side of the
 *  model is Mirror, a 3D setting: never mix the two words.) */
export function flipRow(get: (axis: 'u' | 'v') => boolean, set: (axis: 'u' | 'v', on: boolean) => void, what = 'picture', name = 'Flip'): Upd {
  const mk = (a: 'u' | 'v') => h('button.btn.small.ibtn.flipbtn', { type: 'button', 'data-flip': a,
    title: a === 'u' ? `Turns the ${what} over left to right, right where it is. Nothing is added on the other side of the model` : `Turns the ${what} over top to bottom, right where it is. Nothing is added on the other side of the model`,
    html: icon(a === 'u' ? 'flipU' : 'flipV', 14) + `<span>${name} ${a === 'u' ? 'horizontal (U)' : 'vertical (V)'}</span>`, onclick: () => { set(a, !get(a)); el.update!(); } });
  const bs = { u: mk('u'), v: mk('v') };
  const el = track(h('div.row.wrap.fliprow', {}, bs.u, bs.v)) as Upd;
  el.update = () => { for (const a of ['u', 'v'] as const) { const on = get(a); bs[a].classList.toggle('on', on); bs[a].setAttribute('aria-pressed', String(on)); } };
  el.update(); return el;
}
export function iconBtn(name: string, title: string, onclick: (e: MouseEvent) => void, cls = '') {
  return h('button.ib' + (cls ? '.' + cls.trim().split(/[\s.]+/).join('.') : ''), { type: 'button', title, 'aria-label': title, html: icon(name), onclick });
}
export function btn(label: string, onclick: (e: MouseEvent) => void, cls = '', title = '') {
  return h('button.btn' + (cls ? '.' + cls.trim().split(/[\s.]+/).join('.') : ''), { type: 'button', text: label, title, onclick });
}
/** Rich help text: key names become key chips, PBR channel names take their channel color. Only text outside tags is touched. */
const CH_WORDS: [RegExp, string][] = [[/\b(Base colou?r)\b/g, 'color'], [/\b(Roughness)\b/g, 'rough'], [/\b(Metalness|Metallic)\b/g, 'metal'], [/\b(Normal map|Normals?)\b/g, 'normal'], [/\b(Emissive|Emission)\b/g, 'emis'], [/\b(Height)\b/g, 'height'], [/\b(Opacity)\b/g, 'opacity']];
export function rich(html: string): string {
  let inKbd = false;
  return html.split(/(<[^>]+>)/).map((part) => {
    if (part.startsWith('<')) { if (/^<kbd/i.test(part)) inKbd = true; else if (/^<\/kbd/i.test(part)) inKbd = false; return part; }
    if (inKbd || !part) return part;
    let t = part
      .replace(/\b(Ctrl|Alt|Shift|Cmd)(?=[+-])/g, '<kbd>$1</kbd>')
      .replace(/\b(Enter|Esc|Escape|Backspace)\b/g, '<kbd>$1</kbd>')
      .replace(/\b(F(?:1[0-2]|[1-9]))\b/g, '<kbd>$1</kbd>')
      .replace(/\(([A-Z0-9\[\]]|\[ and \])\)/g, (_m, k) => '(' + k.split(' and ').map((x: string) => '<kbd>' + x + '</kbd>').join(' and ') + ')');
    for (const [re, c] of CH_WORDS) t = t.replace(re, '<span class="chn ch-' + c + '">$1</span>');
    return t;
  }).join('');
}
/** An empty panel's message, centered with a faint icon (like Substance's empty panels). */
export const emptyState = (ic: string, title: string, text = '') => h('div.empty-st', {}, h('span.empty-ic', { html: icon(ic, 30) }), h('b', { text: title }), text ? h('span', { text }) : '');
/** Help as bullet points (each item rich text, like note()); an optional first line above them. */
export const tips = (items: string[], lead = '') => h('div.tips', {}, ...(lead ? [h('p.note.dim', { html: rich(lead) })] : []), h('ul.tips-l', {}, ...items.map((t) => h('li', { html: rich(t) }))));
/** Keys written plainly as keycaps: "Ctrl+Shift+G", "Alt+right drag", "Ctrl+C / V" (words starting lowercase stay
 *  text: gestures such as drag, click, wheel). */
export const kb = (spec: string) => spec.split(/( \/ | or | · |, )/).map((part, i) => (i % 2 ? part : part.split('+').map((t) => (/^[a-z]/.test(t) ? t : '<kbd>' + t + '</kbd>')).join('+'))).join('');
/** Controls as a two-column list: the keys or gesture on the left, what it does on the right. */
export const keyRows = (rows: [string, string][]) => h('dl.keyrows', {}, ...rows.flatMap(([k, d]) => [h('dt', { html: k.includes('<') ? k : kb(k) }), h('dd', { html: rich(d) })]));
export const note = (html: string, cls = '') => h('p.note' + (cls ? '.' + cls.trim().split(/[\s.]+/).join('.') : ''), { html: rich(html) });

// ---------------------------------------------------------------- modal dialog
export interface DlgButton { label: string; value: any; primary?: boolean; danger?: boolean }
export function modal(title: string, body: HTMLElement | string, buttons: DlgButton[], o: { width?: number; onOpen?: (root: HTMLElement, close: (v: any) => void) => void } = {}): Promise<any> {
  return new Promise((resolve) => {
    const back = h('div.modal-back');
    const bodyEl = typeof body === 'string' ? h('div.modal-body', { html: body }) : h('div.modal-body', {}, body);
    const acts = h('div.modal-acts');
    const dlg = h('div.modal', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: o.width ? { width: `min(${o.width}px, calc(100vw - 32px))` } : {} },
      h('div.modal-head', {}, h('h2', { text: title }), iconBtn('close', 'Close', () => close(null))), bodyEl, acts);
    let done = false;
    const close = (v: any) => { if (done) return; done = true; back.remove(); document.removeEventListener('keydown', key, true); resolve(v); };
    for (const b of buttons) acts.appendChild(h('button.btn' + (b.primary ? '.primary' : '') + (b.danger ? '.danger' : ''), { type: 'button', text: b.label, onclick: () => close(b.value) }));
    const key = (e: KeyboardEvent) => {
      // A box that handles its own Enter and Esc (the shortcuts editor's name box) keeps them.
      if ((e.target as HTMLElement | null)?.closest?.('[data-own-keys]')) return;
      if (e.key === 'Escape') { e.stopPropagation(); close(null); }
      if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
        const p = buttons.find((b) => b.primary); if (p) { e.preventDefault(); close(p.value); }
      }
    };
    document.addEventListener('keydown', key, true);
    back.addEventListener('pointerdown', (e) => { if (e.target === back) close(null); });
    back.appendChild(dlg); document.body.appendChild(back);
    o.onOpen?.(dlg, close);
    const first = dlg.querySelector<HTMLElement>('input, select, .btn.primary'); first?.focus();
  });
}

// ---------------------------------------------------------------- dropdown / context menus
export interface MenuItem { label?: string; key?: string; /** Command id: the menu shows its current shortcut. */ cmd?: string; run?: () => void; disabled?: boolean; checked?: boolean; sep?: boolean; head?: string; sub?: () => MenuItem[]; icon?: string; /** A color square in place of the icon (color tags). */ swatch?: string; /** Told when the pointer is over the item (true) and leaves it or the menu closes (false). */ hover?: (on: boolean) => void }
let openMenu: HTMLElement | null = null; let menuHovers: MenuItem[] = [];
export function closeMenus() { for (const it of menuHovers) it.hover!(false); menuHovers = []; openMenu?.remove(); openMenu = null; document.querySelectorAll('.mb-btn.open').forEach((b) => b.classList.remove('open')); }
export function showMenu(items: MenuItem[], x: number, y: number, owner?: HTMLElement) {
  closeMenus();
  const m = h('div.menu', { role: 'menu' });
  for (const it of items) {
    if (it.sep) { m.appendChild(h('div.menu-sep')); continue; }
    if (it.head) { m.appendChild(h('div.menu-head', { text: it.head })); continue; }
    const b = h('button.menu-it', { type: 'button', role: 'menuitem', disabled: it.disabled },
      h('span.menu-chk', { html: it.swatch ? `<span class="tag-sw${it.checked ? ' on' : ''}" style="background:${it.swatch}"></span>` : it.icon ? icon(it.icon, 14) : it.checked ? '&#10003;' : '' }), h('span.menu-lab', { text: it.label || '' }), h('span.menu-key', { text: it.sub ? '›' : menuKey(it.cmd, it.key, it.label) }));
    if (it.sub) b.addEventListener('pointerenter', () => {
      const r = b.getBoundingClientRect(); const sub = showSub(it.sub!(), r.right, r.top);
      m.querySelectorAll('.menu.sub').forEach((s) => s !== sub && s.remove()); m.appendChild(sub);
      // flip to the left when there is no room on the right, and keep it on screen vertically
      const sr = sub.getBoundingClientRect();
      if (r.right + sr.width > innerWidth - 4) sub.style.left = Math.max(4, r.left - sr.width) + 'px';
      if (r.top + sr.height > innerHeight - 4) sub.style.top = Math.max(4, innerHeight - sr.height - 4) + 'px';
    });
    else b.addEventListener('pointerenter', () => m.querySelectorAll('.menu.sub').forEach((s) => s.remove()));
    if (it.hover) { b.addEventListener('pointerenter', () => it.hover!(true)); b.addEventListener('pointerleave', () => it.hover!(false)); b.addEventListener('focus', () => it.hover!(true)); b.addEventListener('blur', () => it.hover!(false)); }
    b.addEventListener('click', (e) => { e.stopPropagation(); if (it.sub) return; closeMenus(); it.run?.(); });
    m.appendChild(b);
  }
  menuHovers = items.filter((it) => it.hover);
  document.body.appendChild(m);
  const r = m.getBoundingClientRect();
  // below / right of the point when it fits; else above / left of it; a menu too tall for either stays as close to
  // the point as the screen allows (never thrown to the top corner)
  const fitX = x + r.width <= innerWidth - 6, fitY = y + r.height <= innerHeight - 6;
  const left = fitX ? x : !owner && x - r.width >= 4 ? x - r.width : innerWidth - r.width - 6;
  const top = fitY ? y : !owner && y - r.height >= 4 ? y - r.height : innerHeight - r.height - 6;
  m.style.left = Math.max(4, left) + 'px'; m.style.top = Math.max(4, top) + 'px';
  m.querySelector('.menu-chk:not(:empty)')?.closest('.menu-it')?.scrollIntoView({ block: 'nearest' });
  openMenu = m; owner?.classList.add('open');
  return m;
}
function showSub(items: MenuItem[], x: number, y: number) {
  const m = h('div.menu.sub', { role: 'menu' });
  if (!items.length) m.appendChild(h('div.menu-head', { text: 'Nothing here yet' }));
  for (const it of items) {
    if (it.sep) { m.appendChild(h('div.menu-sep')); continue; }
    const b = h('button.menu-it', { type: 'button', role: 'menuitem', disabled: it.disabled }, h('span.menu-chk', { html: it.swatch ? `<span class="tag-sw${it.checked ? ' on' : ''}" style="background:${it.swatch}"></span>` : it.icon ? icon(it.icon, 14) : it.checked ? '&#10003;' : '' }), h('span.menu-lab', { text: it.label || '' }), h('span.menu-key', { text: it.key || '' }));
    b.addEventListener('click', (e) => { e.stopPropagation(); closeMenus(); it.run?.(); });
    m.appendChild(b);
  }
  m.style.position = 'fixed'; m.style.left = x + 'px'; m.style.top = y + 'px';
  return m;
}
document.addEventListener('pointerdown', (e) => { if (openMenu && !openMenu.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.mb-btn')) closeMenus(); }, true);
window.addEventListener('blur', closeMenus);

/** Angle dial (Substance's brush angle control): drag around the knob, or type a value. */
export function dial(label: string, get: () => number, set: (v: number) => void, def = 0): Upd {
  const knob = h('div.dial', { tabindex: 0, role: 'slider', 'aria-label': label, 'aria-valuemin': -180, 'aria-valuemax': 180 }, h('span.dial-mark'));
  const num = h('input.dial-num', { type: 'text', 'aria-label': label + ' value' }) as HTMLInputElement;
  const rs = resetBtn(label, () => { set(def); el.update!(); });
  const el = track(h('div.dialrow', {}, h('span.sl-lab', {}, h('span.sl-t', { text: label }), rs), knob, num)) as Upd;
  el.update = () => { const v = get(); (knob.firstChild as HTMLElement).style.transform = `rotate(${-v}deg)`; if (document.activeElement !== num) num.value = String(Math.round(v)); rs.hidden = Math.abs(v - def) < 0.5; };
  const fromEv = (e: PointerEvent) => { const r = knob.getBoundingClientRect(); const a = Math.atan2(-(e.clientY - (r.top + r.height / 2)), e.clientX - (r.left + r.width / 2)) * 180 / Math.PI; set(Math.round(a)); el.update!(); };
  knob.addEventListener('pointerdown', (e) => { knob.setPointerCapture(e.pointerId); fromEv(e); const mv = (ev: PointerEvent) => fromEv(ev); const up = () => { knob.removeEventListener('pointermove', mv); knob.removeEventListener('pointerup', up); }; knob.addEventListener('pointermove', mv); knob.addEventListener('pointerup', up); });
  num.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') num.blur(); });
  num.addEventListener('change', () => { const v = parseFloat(num.value); if (!isNaN(v)) set(clamp(v, -180, 180)); el.update!(); });
  el.update();
  return el;
}
/** A heading inside a section, Substance style ("Size", "Flow"…). */
export const sub = (t: string) => h('div.sub-h', { text: t });

// ---------------------------------------------------------------- checkbox click guard
// Panels re-render while you click (a pending edit is saved, a list refreshes). If that happens between pressing and
// releasing the mouse, the browser sends the click to whatever checkbox now sits under the pointer, which toggled the
// wrong one, mostly after scrolling. Remember the checkbox that was pressed and make sure the click goes to it
// (or to its re-rendered copy), never to a neighbor.
const CHECK = 'label.tg, label.chan-on, .chk, .bk-eye';
const ctlOf = (t: EventTarget | null) => ((t as HTMLElement)?.closest?.(CHECK) as HTMLElement | null) || null;
const keyOf = (c: HTMLElement) => {
  const row = c.closest('.tg, .chan, .bk-row, .bk-vrow, .geo-row, .hp-it, .dialrow') || c;
  const area = c.closest('.dock-body, .bk-body, .bake-viz, .modal, .toolprops, .dfloat');
  return (area?.className || '') + '|' + (row.textContent || '').trim() + '|' + (c.getAttribute('aria-label') || '');
};
let press: { el: HTMLElement; key: string; x: number; y: number } | null = null;
document.addEventListener('pointerdown', (e) => { const c = ctlOf(e.target); press = c && e.button === 0 ? { el: c, key: keyOf(c), x: e.clientX, y: e.clientY } : null; }, true);
const twinOf = (p: NonNullable<typeof press>) => {
  let intended: HTMLElement | null = null; let best = Infinity;
  for (const x of document.querySelectorAll<HTMLElement>(CHECK)) {
    if (keyOf(x) !== p.key) continue; const r = x.getBoundingClientRect(); if (!r.width) continue;
    const d = Math.hypot(r.left + r.width / 2 - p.x, r.top + r.height / 2 - p.y); if (d < best) { best = d; intended = x; }
  }
  return intended;
};
// when the pressed checkbox vanished, the browser may send no click at all: deliver it to its copy
document.addEventListener('pointerup', (e) => {
  const p = press; if (!p || e.button !== 0 || p.el.isConnected) return;
  setTimeout(() => { if (press !== p) return; press = null; const t = twinOf(p); if (t && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 8) t.click(); }, 0);
}, true);
document.addEventListener('click', (e) => {
  const p = press; press = null; if (!p) return;
  const c = ctlOf(e.target);
  if (!c && p.el.isConnected) return;    // pressed a checkbox but let go elsewhere: no toggle, as usual
  // the pressed checkbox, or (when it was replaced) its copy: same row text in the same kind of panel, nearest to where it was
  const intended: HTMLElement | null = p.el.isConnected ? p.el : twinOf(p);
  if (c === intended) return;           // the click reached the right checkbox
  e.preventDefault(); e.stopPropagation();
  if (intended && !c) intended.click(); // the click got lost on a container: deliver it
  else if (intended && c) intended.click(); // it landed on a neighbor: send it to the one that was pressed
}, true);

// ---------------------------------------------------------------- help tips
/** A small ⓘ-style question mark: resting the mouse on it (or focusing it) shows a longer explanation. With a
 *  `label` it reads "How to use ?" and so on; `html` can also build the content (tips, keyRows). */
export function helpTip(html: string | (() => HTMLElement), title = '', label = '') {
  const b = h('button.helptip' + (label ? '.labeled' : ''), { type: 'button', 'aria-label': (label || 'What is this?') + (title ? ' ' + title : ''), html: (label ? `<span>${label}</span>` : '') + icon('help', 14) });
  let pop: HTMLElement | null = null;
  const open = () => {
    if (pop) return;
    pop = h('div.helptip-pop' + (typeof html === 'string' ? '' : '.wide'), { role: 'tooltip' }, title ? h('b', { text: title }) : '', typeof html === 'string' ? h('div', { html: rich(html) }) : html());
    document.body.appendChild(pop); onTop(pop);
    const r = b.getBoundingClientRect(); const w = pop.offsetWidth, ph = pop.offsetHeight;
    let x = r.left - w - 8; if (x < 6) x = Math.min(innerWidth - w - 6, r.right + 8);
    pop.style.left = x + 'px'; pop.style.top = Math.max(6, Math.min(innerHeight - ph - 6, r.top - 8)) + 'px';
  };
  const close = () => { pop?.remove(); pop = null; };
  b.addEventListener('pointerenter', open); b.addEventListener('pointerleave', close);
  b.addEventListener('focus', open); b.addEventListener('blur', close);
  b.addEventListener('click', (e) => { e.stopPropagation(); e.preventDefault(); if (pop) close(); else open(); });
  return b;
}

/** A menu opened from a button, placed right at it (like Substance): under the button, starting at its left edge
 *  (or ending at its right edge when the screen stops it); above it when there is no room below; and beside it,
 *  level with it, when the menu is taller than either side allows. `compact` uses short rows (long lists). */
export function showMenuBeside(items: MenuItem[], anchor: HTMLElement | DOMRect, o: { compact?: boolean; owner?: HTMLElement } = {}) {
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : anchor;
  const m = showMenu(items, r.left, r.bottom, o.owner);
  if (o.compact) m.classList.add('compact');
  const w = m.offsetWidth, hh = m.offsetHeight, W = innerWidth, H = innerHeight, pad = 4;
  let x: number, y: number;
  if (r.bottom + hh <= H - pad || r.top - hh >= pad) {
    x = r.left + w <= W - pad ? r.left : Math.max(pad, r.right - w);
    y = r.bottom + hh <= H - pad ? r.bottom + 1 : r.top - hh - 1;
  } else {
    // too tall for above or below: beside the button, as level with it as the screen allows
    x = r.left - w - 2 >= pad ? r.left - w - 2 : Math.min(W - w - pad, r.right + 2);
    y = Math.max(pad, Math.min(H - hh - pad, r.top - 8));
  }
  m.style.left = Math.max(pad, x) + 'px'; m.style.top = Math.max(pad, y) + 'px';
  m.querySelector('.menu-chk:not(:empty)')?.closest('.menu-it')?.scrollIntoView({ block: 'nearest' });
  return m;
}

/** A labeled dropdown whose choices have icons (shown on the button too). */
export function iconDropdown(label: string, options: { v: any; l: string; icon?: string; title?: string }[], get: () => any, set: (v: any) => void, title = ''): HTMLElement {
  const cur = () => options.find((o) => o.v === get()) || options[0];
  const b = h('button.idd', { type: 'button', title, 'aria-haspopup': 'menu' });
  const paint = () => { const c = cur(); b.innerHTML = (c.icon ? icon(c.icon, 15) : '') + `<span>${c.l}</span>` + icon('chevronDown', 12); b.title = c.title || title; };
  paint();
  b.addEventListener('click', () => showMenuBeside(options.map((o) => ({ label: o.l, icon: o.icon, checked: o.v === get(), run: () => { set(o.v); paint(); } })), b));
  return h('div.row.between.idd-row', {}, h('span.lbl', { text: label }), b);
}

// ---------------------------------------------------------------- the wheel over a dropdown steps through its choices
// (every <select> in the app). It waits until the pointer has rested on the dropdown a moment, so scrolling a long panel
// past one does not change it; a focused dropdown takes the wheel at once.
{
  const WHEEL = 'select, .dd, [data-wheel]';
  // the suite's dropdown (.dd) brings its own step; also any element marked data-wheel with a `__wheelStep(dir)` of its own (the layers' blend mode buttons)
  let over: HTMLElement | null = null; let since = 0; let last = 0;
  // a panel that draws itself again after a change puts a new dropdown in the old one's place: it carries on
  const meet = (s: HTMLElement | null, now: number) => { if (s === over) return; const swapped = !!over && !over.isConnected && now - last < 900; over = s; if (!swapped) since = now; };
  document.addEventListener('pointerover', (e) => meet((e.target as HTMLElement)?.closest?.(WHEEL) as HTMLElement | null, performance.now()), true);
  document.addEventListener('wheel', (e) => {
    const t = (e.target as HTMLElement)?.closest?.(WHEEL) as HTMLElement | null;
    if (t && t.tagName !== 'SELECT') {
      const step = (t as any).__wheelStep as ((dir: number) => void) | undefined; if (!step || e.ctrlKey) return;
      const now = performance.now(); meet(t, now);
      if (now - since < 280 && !t.contains(document.activeElement)) return;
      if (currentList() && t.classList.contains('open')) return;         // its list is open: the dropdown moves the highlight itself
      e.preventDefault(); e.stopPropagation();
      if (now - last < 70 || !e.deltaY) return; last = now; step(e.deltaY > 0 ? 1 : -1); return;
    }
    const s = t as HTMLSelectElement | null;
    if (!s || s.disabled || s.multiple || e.ctrlKey) return;
    const now = performance.now(); meet(s, now);
    if (document.activeElement !== s && now - since < 280) return;    // still scrolling past: let the panel scroll
    e.preventDefault(); e.stopPropagation();
    if (now - last < 70 || !e.deltaY) return; last = now;            // one step per notch, however fast a trackpad fires
    const opts = [...s.options]; let i = s.selectedIndex; const dir = e.deltaY > 0 ? 1 : -1;
    do { i += dir; } while (i >= 0 && i < opts.length && opts[i].disabled);
    if (i < 0 || i >= opts.length || i === s.selectedIndex) return;
    s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true }));
  }, { capture: true, passive: false });
}

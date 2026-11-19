import type { Editor } from '../core/editor';
import type { Paint, Style } from '../core/model/types';
import { topLevelSelection } from '../core/commands';
import { paintPreview } from '../core/renderer/paint';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { evalMath, glideDrag, isPlainNumber } from './mathfield';
import { UNITS, UNIT_LIST, type Unit } from '../core/units';
import { setPrefs } from './prefs';
import { applyOrder, sectionGrip } from './sortsections';

type Binding = { el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement; get: () => string | number | boolean };
export const r2 = (v: number) => Math.round(v * 100) / 100;

/**
 * Base for every panel: compact field builders with live bindings. `build()` redraws the panel (selection or
 * structure changed); `refresh()` only updates values (during drags), never touching the focused field.
 */
export abstract class Panel {
  readonly el: HTMLDivElement;
  protected bindings: Binding[] = [];
  private queued = false;
  private sortKey: string;
  constructor(protected ed: Editor, cls: string) {
    this.sortKey = cls;
    this.el = h('div', { class: `panel-body ${cls}` });
    const s = ed.store;
    const re = () => this.schedule();
    s.on('selection', re); s.on('structure', re); s.on('load', re); s.on('tool', re);
    s.on('change', () => this.refresh());
  }
  schedule() { if (this.queued) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.rebuild(); }); }
  rebuild() { this.el.replaceChildren(); this.bindings = []; this.build(); applyOrder(this.el, this.sortKey); }
  abstract build(): void;
  refresh() {
    for (const b of this.bindings) {
      if (document.activeElement === b.el) continue;
      let v: string | number | boolean;
      try { v = b.get(); } catch { this.schedule(); return; }
      if (b.el instanceof HTMLInputElement && b.el.type === 'checkbox') b.el.checked = !!v;
      else if (String(b.el.value) !== String(v)) b.el.value = String(v);
    }
  }
  protected get ids() { return topLevelSelection(this.ed.store); }
  protected commit(label: string) { this.ed.store.commit(label); }

  // ───── builders ─────
  /** A length field in the current display unit (values stay px inside). */
  unum(label: string, get: () => number, set: (v: number, final: boolean) => void, o: { min?: number; title?: string } = {}) {
    const f = UNITS[this.ed.unit];
    return this.num(label, () => get() / f, (v, fin) => set(v * f, fin), { ...o, step: this.ed.unit === 'px' || this.ed.unit === 'pt' ? 1 : 0.1, suffix: this.ed.unit, min: o.min !== undefined ? o.min / f : undefined });
  }
  /** Inkscape's unit menu: changes the unit of every length field and the rulers. */
  unitSelect() {
    const sel = h('select', { class: 'unit-sel', title: 'Units for positions and sizes' }, ...UNIT_LIST.map((u) => h('option', { value: u }, u)));
    sel.value = this.ed.unit;
    sel.onchange = () => { this.ed.unit = sel.value as Unit; this.ed.store.doc.unit = this.ed.unit; setPrefs({ unit: this.ed.unit }); this.ed.store.emit('structure'); this.ed.requestRender(); };
    return sel;
  }
  num(label: string, get: () => number, set: (v: number, final: boolean) => void, o: { step?: number; min?: number; max?: number; suffix?: string; title?: string; icon?: IconName } = {}) {
    const input = h('input', { type: 'number', step: String(o.step ?? 1), value: String(r2(get())), title: o.title ?? label });
    if (o.min !== undefined) input.min = String(o.min);
    if (o.max !== undefined) input.max = String(o.max);
    const clampv = (v: number) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v));
    input.addEventListener('input', () => { if (!isPlainNumber(input.value)) return; const v = parseFloat(input.value); if (!Number.isNaN(v)) set(clampv(v), false); });
    input.addEventListener('change', () => { const v = evalMath(input.value); if (v !== null) { input.value = String(r2(clampv(v))); set(clampv(v), true); } });
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') input.blur();
    });
    const lab = h('label', { class: 'scrub', title: `${o.title ?? label} — drag to change` }, o.icon ? svgIcon(ICONS[o.icon], 12) : label);
    // Drag the label to scrub: Shift glides, Ctrl is coarse, the pointer is locked so the screen edge never stops it.
    lab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      let v = get();
      glideDrag(lab, e, (dx) => { v = clampv(v + dx * (o.step ?? 1) * 0.5); set(r2(v), false); input.value = String(r2(v)); }, () => set(r2(v), true));
    });
    this.bindings.push({ el: input, get: () => r2(get()) });
    return h('div', { class: 'field' }, lab, input, o.suffix ? h('span', { class: 'suffix' }, o.suffix) : null);
  }
  slider(label: string, get: () => number, set: (v: number, final: boolean) => void, min: number, max: number, step = 1, suffix = '') {
    const range = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(get()) });
    const box = h('input', { type: 'number', min: String(min), step: String(step), value: String(r2(get())) });
    range.addEventListener('input', () => { set(+range.value, false); box.value = range.value; });
    range.addEventListener('change', () => set(+range.value, true));
    box.addEventListener('change', () => { const v = evalMath(box.value); if (v !== null) set(v, true); });
    box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') box.blur(); });
    this.bindings.push({ el: range, get: () => get() }, { el: box, get: () => r2(get()) });
    return h('div', { class: 'slider-row' }, h('label', {}, label), range, h('div', { class: 'num-suffix' }, box, suffix ? h('span', {}, suffix) : null));
  }
  select<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, wide = true) {
    const sel = h('select', { title: label }, ...options.map(([v, t]) => h('option', { value: v }, t)));
    sel.value = get();
    sel.addEventListener('change', () => set(sel.value as T));
    sel.addEventListener('keydown', (e) => e.stopPropagation());
    this.bindings.push({ el: sel, get });
    return h('div', { class: `field${wide ? ' wide' : ''}` }, label ? h('label', {}, label) : null, sel);
  }
  check(label: string, get: () => boolean, set: (v: boolean) => void, title?: string) {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = get();
    cb.addEventListener('change', () => set(cb.checked));
    this.bindings.push({ el: cb, get });
    return h('label', { class: 'check', title }, cb, h('span', {}, label));
  }
  iconBtn(icon: IconName, title: string, onclick: () => void, active = false) {
    return h('button', { class: `icon-btn${active ? ' active' : ''}`, title, onclick }, svgIcon(ICONS[icon]));
  }
  btn(text: string, onclick: () => void, cls = '', title?: string) { return h('button', { class: `btn ${cls}`, onclick, title }, text); }
  row(...els: (HTMLElement | null | false)[]) { return h('div', { class: 'row' }, ...els); }
  sub(title: string, ...body: (HTMLElement | null | false)[]) {
    // Sections can be dragged into another order by the grip on their header (Blender).
    const sec = h('section', { class: 'psec', 'data-sk': title.split(' · ')[0] }, h('header', {}, h('span', {}, title)), ...body);
    sec.firstElementChild!.append(sectionGrip(sec, this.sortKey));
    this.el.append(sec);
    return sec;
  }
  hint(text: string) { return h('p', { class: 'hint' }, text); }
}

// ───────────────────────── paint target helpers ─────────────────────────

/** Leaf objects whose style a paint edit applies to (groups pass it to their children, like Illustrator). */
export function styleTargets(ed: Editor): string[] {
  const s = ed.store;
  const out: string[] = [];
  const walk = (id: string) => { const n = s.get(id); if (!n) return; if ((n.type === 'group' || n.type === 'layer') && n.children.length) n.children.forEach(walk); else out.push(id); };
  topLevelSelection(s).forEach(walk);
  return out;
}

/** The style the color panels show: the first selected object's, or the style for new objects. */
export function activeStyle(ed: Editor): Style {
  const t = styleTargets(ed)[0];
  return t ? ed.store.get(t)!.style : ed.currentStyle;
}

export function getPaint(ed: Editor, which = ed.paintTarget): Paint { return activeStyle(ed)[which]; }

export function setStyle(ed: Editor, patch: Partial<Style>, commit: string | false) {
  const targets = styleTargets(ed);
  if (targets.length) {
    for (const id of targets) ed.store.update(id, { style: patch }, true);
    ed.store.emit('change');
    if (commit) ed.store.commit(commit);
  } else {
    ed.currentStyle = { ...ed.currentStyle, ...patch };
    ed.store.emit('change');
    ed.hooks.toolOptionsChanged?.();
  }
}

export function setPaint(ed: Editor, p: Paint, commit: string | false, which = ed.paintTarget) {
  setStyle(ed, { [which]: JSON.parse(JSON.stringify(p)) } as Partial<Style>, commit);
}

/** Illustrator Fill/Stroke widget: overlapping squares, swap and default. */
export function fillStrokeWidget(ed: Editor, size: 'big' | 'small' = 'big', onPick?: (which: 'fill' | 'stroke') => void): HTMLElement {
  const fill = h('button', { class: 'fs-fill', title: 'Fill (click to make active; double-click to pick a color)' });
  const stroke = h('button', { class: 'fs-stroke', title: 'Stroke (click to make active; double-click to pick a color)' }, h('span'));
  const swap = h('button', { class: 'fs-swap', title: 'Swap fill and stroke (Shift+X in the Illustrator keys)' }, svgIcon(ICONS.swap, 11));
  const def = h('button', { class: 'fs-default', title: 'Default fill and stroke' }, h('i'), h('b'));
  const wrap = h('div', { class: `fs-widget ${size}` }, stroke, fill, swap, def);
  const paint = () => {
    const st = activeStyle(ed);
    fill.style.background = st.fill.type === 'none' ? '' : paintPreview(st.fill);
    fill.classList.toggle('none', st.fill.type === 'none');
    stroke.style.borderColor = st.stroke.type === 'solid' ? paintPreview(st.stroke) : 'transparent';
    stroke.style.background = st.stroke.type === 'linear' || st.stroke.type === 'radial' ? paintPreview(st.stroke) : '';
    stroke.classList.toggle('none', st.stroke.type === 'none');
    wrap.classList.toggle('stroke-front', ed.paintTarget === 'stroke');
  };
  fill.onclick = () => { ed.paintTarget = 'fill'; paint(); ed.store.emit('change'); onPick?.('fill'); };
  stroke.onclick = () => { ed.paintTarget = 'stroke'; paint(); ed.store.emit('change'); onPick?.('stroke'); };
  const pick = (which: 'fill' | 'stroke') => {
    const inp = h('input', { type: 'color' });
    const cur = getPaint(ed, which);
    inp.value = cur.type === 'solid' ? cur.color : '#000000';
    inp.oninput = () => setPaint(ed, { type: 'solid', color: inp.value, alpha: cur.type === 'solid' ? cur.alpha : 1 }, false, which);
    inp.onchange = () => ed.store.commit(`${which === 'fill' ? 'Fill' : 'Stroke'} color`);
    inp.click();
  };
  fill.ondblclick = () => pick('fill');
  stroke.ondblclick = () => pick('stroke');
  swap.onclick = () => swapFillStroke(ed);
  def.onclick = () => defaultFillStroke(ed);
  ed.store.on('change', paint); ed.store.on('selection', paint);
  paint();
  return wrap;
}

export function swapFillStroke(ed: Editor) {
  const st = activeStyle(ed);
  setStyle(ed, { fill: st.stroke, stroke: st.fill }, 'Swap fill and stroke');
}
export function defaultFillStroke(ed: Editor) {
  setStyle(ed, { fill: { type: 'solid', color: '#ffffff', alpha: 1 }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 1 }, 'Default fill and stroke');
}

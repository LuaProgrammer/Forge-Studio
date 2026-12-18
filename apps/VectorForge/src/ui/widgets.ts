import { colorsOnly } from '@forge/drawing/model/factory';
import { keepSummary } from '../core/keepstyle';
import type { Editor } from '../core/editor';
import type { Paint, Style } from '@forge/drawing/model/types';
import { topLevelSelection } from '@forge/drawing/commands';
import { effectiveStyle } from '@forge/drawing/cloneown';
import { DEFAULT_FIT_BOX } from '@forge/drawing/paint/refit';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { UNITS, UNIT_LIST, type Unit } from '@forge/drawing/units';
import { applyOrder, foldSection } from './sortsections';
import { sectionTabs, type FilterTab } from '@forge/controls/filterbar';
import { PREFS, setPrefs } from './prefs';
import { selectField, syncBinding, type FieldBinding } from './fields';
import { NumberBox, type NumberBoxOptions } from '@forge/controls/numbox';
import { Slider } from '@forge/controls/slider';
import { Dropdown } from '@forge/controls/dropdown';
import { ColorInput } from './components/colorinput';
import { editorPaintHost, type PaintHost } from './components/painthost';
import { openColorPopup } from './components/colorpopup';
import type { PropKey } from './components/props';

type Binding = FieldBinding;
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
    s.onFrame('change', () => this.refresh());
  }
  schedule() { if (this.queued) return; this.queued = true; requestAnimationFrame(() => { this.queued = false; this.rebuild(); }); }
  rebuild() {
    this.el.replaceChildren(); this.bindings = []; this.build(); applyOrder(this.el, this.sortKey);
    const t = this.tabs;
    if (t) sectionTabs(this.el, { tabs: t.list, kind: t.kind(), memory: { get: (k) => PREFS.propTabs?.[`${this.sortKey}:${k}`], set: (k, v) => setPrefs({ propTabs: { ...(PREFS.propTabs ?? {}), [`${this.sortKey}:${k}`]: v } }) }, allIcon: 'menu' });
  }
  /** Filter tabs over the sections (Properties): the tabs, which tab a section title belongs to, and the kind of selection
   *  (each kind remembers its tab). */
  protected tabs?: { list: FilterTab[]; of: (title: string) => string | undefined; kind: () => string };
  /** What a section is for, shown behind the ? in its header. */
  protected helpOf?: (title: string) => string | undefined;
  abstract build(): void;
  refresh() {
    for (const b of this.bindings) {
      if (b.sync) { try { b.sync(); } catch { this.schedule(); return; } continue; }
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
  unum(label: string, get: () => number, set: (v: number, final: boolean) => void, o: { min?: number; title?: string; prop?: PropKey | null; icon?: IconName } = {}) {
    const f = () => UNITS[this.ed.unit];
    const fine = this.ed.unit === 'px' || this.ed.unit === 'pt';
    const nb = new NumberBox({ label: o.icon ? undefined : label, icon: o.icon, title: o.title ?? label, get: () => get() / f(), set: (v, fin) => set(v * f(), fin), step: fine ? 1 : 0.1, suffix: this.ed.unit === 'px' ? '' : this.ed.unit, min: o.min !== undefined ? o.min / f() : undefined, prop: o.prop, unitScale: f });
    this.bindings.push(syncBinding(nb));
    return nb.el;
  }
  /** Inkscape's unit menu: changes the unit of every length field and the rulers. */
  unitSelect() {
    const dd = new Dropdown({ options: UNIT_LIST.map((u) => ({ value: u, label: u })), value: this.ed.unit, cls: 'unit-sel', title: 'Units for positions and sizes',
      onChange: (v) => { this.ed.unit = v as Unit; this.ed.store.doc.unit = this.ed.unit; setPrefs({ unit: this.ed.unit }); this.ed.store.emit('structure'); this.ed.requestRender(); } });
    return dd.el;
  }
  num(label: string, get: () => number, set: (v: number, final: boolean) => void, o: { step?: number; min?: number; max?: number; suffix?: string; title?: string; icon?: IconName; iconRotate?: number; prop?: PropKey | null; presets?: NumberBoxOptions['presets']; width?: number; decimals?: number; integer?: boolean; reset?: NumberBoxOptions['reset'] } = {}) {
    const nb = new NumberBox({ label: o.icon ? undefined : label || undefined, icon: o.icon, iconRotate: o.iconRotate, title: o.title ?? label, get, set, step: o.step, min: o.min, max: o.max, suffix: o.suffix, prop: o.prop, presets: o.presets, width: o.width, decimals: o.decimals, integer: o.integer, reset: o.reset });
    this.bindings.push(syncBinding(nb));
    return nb.el;
  }
  slider(label: string, get: () => number, set: (v: number, final: boolean) => void, min: number, max: number, step = 1, suffix = '', o: { title?: string; prop?: PropKey | null; compact?: boolean; integer?: boolean } = {}) {
    const sl = new Slider({ label, get, set, min, max, step, suffix, decimals: o.integer ? 0 : step < 1 ? 2 : 1, title: o.title, prop: o.prop, compact: o.compact, integer: o.integer });
    this.bindings.push(syncBinding(sl));
    return sl.el;
  }
  /** `width` (px) overrides the field's default width (e.g. the control bar's compact 78 px). */
  select<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void, wide = true, width?: number) {
    const f = selectField(label, options, get, set, wide);
    if (width) f.el.style.width = `${width}px`;
    this.bindings.push(...f.bindings);
    return f.el;
  }
  /** A color box (swatch, color, opacity) for any paint. */
  color(host: PaintHost, o: { noOpacity?: boolean; cls?: string } = {}) {
    const ci = new ColorInput({ host, ...o });
    this.bindings.push(syncBinding(ci));
    return ci.el;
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
    // A foldable section (Blender's panels): its header folds it, its grip moves it; both are remembered per panel.
    const sec = foldSection({ key: this.sortKey, title, body, cls: 'psec', tab: this.tabs?.of(title), help: this.helpOf?.(title) });
    this.el.append(sec);
    return sec;
  }
  hint(text: string) { return h('p', { class: 'hint' }, text); }
}

// ───────────────────────── paint target helpers ─────────────────────────

/** Leaf objects whose style a paint edit applies to (groups pass it to their children, like Illustrator). */
export function styleTargets(ed: Editor): string[] {
  const s = ed.store;
  // While the Shape Builder builds, the fill and stroke boxes are the style the built shapes get (the current one),
  // not the objects being cut up.
  if (ed.tool?.id === 'builder' && (ed.tool as unknown as { active?: boolean }).active) return [];
  const out: string[] = [];
  const walk = (id: string) => { const n = s.get(id); if (!n) return; if ((n.type === 'group' || n.type === 'layer') && n.children.length) n.children.forEach(walk); else out.push(id); };
  topLevelSelection(s).forEach(walk);
  return out;
}

/** The style the color panels show: the first selected object's, or the style for new objects. */
export function activeStyle(ed: Editor): Style {
  const t = styleTargets(ed)[0];
  // A clone shows what it draws: its original's style, with the properties it keeps for itself.
  return t ? (ed.store.get(t)!.type === 'clone' ? effectiveStyle(ed.store, t) : ed.store.get(t)!.style) : ed.currentStyle;
}

export function getPaint(ed: Editor, which = ed.paintTarget): Paint { return activeStyle(ed)[which]; }

/** With “Keep the stroke width” on, the width last given to objects is also the one new objects start with. */
export function rememberStrokeWidth(ed: Editor, width: number | undefined) {
  if (ed.keepStrokeWidth && width !== undefined && width > 0) ed.currentStyle = { ...ed.currentStyle, strokeWidth: width };
}

export function setStyle(ed: Editor, patch: Partial<Style>, commit: string | false) {
  const targets = styleTargets(ed);
  if (targets.length) {
    for (const id of targets) ed.store.update(id, { style: patch }, true);
    rememberStrokeWidth(ed, patch.strokeWidth);
    // Keep last used (the Fill & Stroke widget's lock): the paints just given to objects are the next new object's.
    // (Other kept properties, the stroke width among them, are taken from any style change by Store.afterStyle.)
    const kf = 'fill' in patch && ed.keepProps.includes('fill'), ks = 'stroke' in patch && ed.keepProps.includes('stroke');
    if (ed.keepLastUsed && (kf || ks)) {
      ed.currentStyle = { ...ed.currentStyle, ...(kf ? { fill: patch.fill! } : {}), ...(ks ? { stroke: patch.stroke! } : {}) };
      ed.currentBoxes = { ...ed.currentBoxes, ...(kf ? { fill: DEFAULT_FIT_BOX } : {}), ...(ks ? { stroke: DEFAULT_FIT_BOX } : {}) };
    }
    ed.store.emit('change');
    if (commit) ed.store.commit(commit);
  } else {
    ed.currentStyle = { ...ed.currentStyle, ...patch };
    // A gradient set for new objects is laid in the pop-up's usual box (nothing is selected to take its size from).
    ed.currentBoxes = { ...ed.currentBoxes, ...('fill' in patch || 'fills' in patch ? { fill: DEFAULT_FIT_BOX } : {}), ...('stroke' in patch || 'strokes' in patch ? { stroke: DEFAULT_FIT_BOX } : {}) };
    ed.store.emit('change');
    ed.hooks.toolOptionsChanged?.();
  }
}

/**
 * Opacity is the selected objects' own (a selected group fades as a whole, so its objects don't show through each
 * other), unlike fill and stroke, which go to the objects inside groups.
 */
export function getOpacity(ed: Editor): number {
  const id = topLevelSelection(ed.store)[0];
  return id ? (ed.store.get(id)!.type === 'clone' ? effectiveStyle(ed.store, id) : ed.store.get(id)!.style).opacity : ed.currentStyle.opacity;
}
export function setOpacity(ed: Editor, v: number, commit: string | false) {
  const ids = topLevelSelection(ed.store), o = Math.max(0, Math.min(1, v));
  if (!ids.length) { ed.currentStyle = { ...ed.currentStyle, opacity: o }; ed.store.emit('change'); return; }
  for (const id of ids) ed.store.update(id, { style: { opacity: o } }, true);
  ed.store.emit('change');
  if (commit) ed.store.commit(commit);
}

export function setPaint(ed: Editor, p: Paint, commit: string | false, which = ed.paintTarget) {
  if (ed.hooks.paintOverride?.(p, which, commit)) return;
  setStyle(ed, { [which]: JSON.parse(JSON.stringify(p)) } as Partial<Style>, commit);
}

/**
 * The toolbox's Fill & Stroke widget, stacked: default colors and Keep last used on top, then the fill swatch, the
 * swap button and the stroke swatch (a frame, clickable all over, the hole too). The front one is ringed.
 */
export function fillStrokeWidget(ed: Editor, size: 'big' | 'small' = 'big', onPick?: (which: 'fill' | 'stroke') => void): HTMLElement {
  const fill = h('button', { class: 'fsx-fill', title: 'Fill (click to make active; double-click to pick a color)' }, h('i', { class: 'fsx-paint' }));
  const stroke = h('button', { class: 'fsx-stroke', title: 'Stroke (click to make active; double-click to pick a color)' }, h('i', { class: 'fsx-paint' }), h('span', { class: 'fsx-hole' }));
  const swap = h('button', { class: 'fsx-swap', title: 'Swap fill and stroke (Shift+X in the Illustrator keys)' }, svgIcon(ICONS.swapV, 13));
  const def = h('button', { class: 'fsx-tool', title: 'Default fill and stroke (white fill, black stroke)' }, svgIcon(ICONS.fsDefault, 14));
  const keep = h('button', { class: 'fsx-tool fsx-keep' }, svgIcon(ICONS.fsKeep, 14));
  const wrap = h('div', { class: `fsx ${size}` }, h('div', { class: 'fsx-top' }, def, keep), fill, swap, stroke);
  const paint = () => {
    const st = activeStyle(ed);
    const fp = fill.firstElementChild as HTMLElement, sp = stroke.firstElementChild as HTMLElement;
    fp.style.background = st.fill.type === 'none' ? '' : paintPreview(st.fill);
    fill.classList.toggle('none', st.fill.type === 'none');
    sp.style.background = st.stroke.type === 'none' ? '' : paintPreview(st.stroke);
    stroke.classList.toggle('none', st.stroke.type === 'none');
    fill.classList.toggle('front', ed.paintTarget === 'fill');
    stroke.classList.toggle('front', ed.paintTarget === 'stroke');
    keep.classList.toggle('on', ed.keepLastUsed);
    keep.title = ed.keepLastUsed
      ? `Keep last used: on. New objects take the ${keepSummary(ed.keepProps)} you last gave an object (click to turn off; choose what is kept in Preferences › Editing)`
      : 'Keep last used: off. New objects take the fill and stroke set with nothing selected (click to turn on)';
  };
  fill.onclick = () => { ed.paintTarget = 'fill'; ed.paintIndex = -1; paint(); ed.store.emit('change'); onPick?.('fill'); };
  stroke.onclick = () => { ed.paintTarget = 'stroke'; ed.paintIndex = -1; paint(); ed.store.emit('change'); onPick?.('stroke'); };
  // Double-click: the color selector pop-up (Color, Gradient, Pattern, Image) for that paint.
  const pick = (which: 'fill' | 'stroke') => openColorPopup(which === 'fill' ? fill : stroke, editorPaintHost(ed, which));
  fill.ondblclick = () => pick('fill');
  stroke.ondblclick = () => pick('stroke');
  swap.onclick = () => swapFillStroke(ed);
  def.onclick = () => defaultFillStroke(ed);
  keep.onclick = () => { ed.setKeepLastUsed?.(!ed.keepLastUsed); paint(); };
  ed.store.onFrame('change', paint); ed.store.onFrame('selection', paint);
  paint();
  return wrap;
}

export function swapFillStroke(ed: Editor) {
  const st = activeStyle(ed);
  setStyle(ed, { fill: st.stroke, stroke: st.fill }, 'Swap fill and stroke');
}
/** White fill, black stroke, and nothing else: blur, effects, opacity, extra paints, dashes, markers… are removed. */
export function defaultFillStroke(ed: Editor) {
  const plain = colorsOnly({ fill: { type: 'solid', color: '#ffffff', alpha: 1 }, stroke: { type: 'solid', color: '#000000', alpha: 1 } });
  // Every optional part is named so it is cleared (a style change merges). The fill rule stays: it is the shape's holes.
  const none = { fills: undefined, fillFx: undefined, strokeFx: undefined, strokes: undefined, blurY: undefined, markerStart: undefined, markerMid: undefined, markerEnd: undefined, markerScale: undefined, markerAdjust: undefined, strokeAlign: undefined, paintOrder: undefined, widthProfile: undefined, halftone: undefined, fitBox: undefined };
  const { fillRule: _keep, ...rest } = plain;
  const targets = styleTargets(ed);
  if (!targets.length) { setStyle(ed, plain, false); return; }
  // A selected group's own fade, blend and blur go too.
  const groups = topLevelSelection(ed.store).filter((id) => !targets.includes(id));
  for (const id of groups) ed.store.update(id, { style: { opacity: 1, blendMode: 'normal', blur: 0, blurY: undefined, halftone: undefined } }, true);
  setStyle(ed, { ...rest, ...none }, 'Default fill and stroke');
}

/**
 * Stroke alignment (Illustrator): Center, Inside or Outside, as three small icon buttons. One component used by
 * Properties, the control bar and the Stroke panel. Open paths always stay centered.
 */
export function strokeAlignSeg(ed: Editor, after?: () => void): HTMLElement {
  const opts: ['center' | 'inside' | 'outside', IconName, string][] = [
    ['center', 'alignStrokeC', 'Align stroke to center'], ['inside', 'alignStrokeI', 'Align stroke to inside (closed shapes)'], ['outside', 'alignStrokeO', 'Align stroke to outside (closed shapes)']];
  const box = h('div', { class: 'seg stroke-align', title: 'Stroke alignment' });
  const paint = () => {
    const cur = activeStyle(ed).strokeAlign ?? 'center';
    box.replaceChildren(...opts.map(([v, ic, title]) => {
      const b = h('button', { class: `icon-btn${cur === v ? ' active' : ''}`, title }, svgIcon(ICONS[ic], 14));
      b.onclick = () => { setStyle(ed, { strokeAlign: v }, 'Stroke alignment'); paint(); after?.(); };
      return b;
    }));
  };
  paint();
  return box;
}

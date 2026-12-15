// Global Colors panel (Illustrator's global swatches, as a palette of its own): the document's global colors as rows.
// Change one (its color box) and every fill, stroke and gradient stop linked to it follows, live. Click a row to
// give the selection that color (linked); the selection's links show at the top with a tint slider.
import type { Editor } from '../../core/editor';
import type { Paint, Swatch, VNode } from '@forge/drawing/model/types';
import { globalSwatches, linkedPaint, linkMatching, syncGlobal, tinted, unlinkGlobal, usersOf, eachColor, globalById } from '../../core/globalcolors';
import { uid } from '@forge/drawing/model/factory';
import { contextMenu } from '../ctxmenu';
import { askText, askYesNo } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { ICONS } from '../icons';
import { colorHost } from '../components/painthost';
import { sliderField } from '../fields';
import { getPaint, Panel, setPaint, styleTargets } from '../widgets';
import { swatchList } from '../swatch-lib';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Make a global color (added to the document's swatches) from a hex color. */
export function addGlobal(ed: Editor, color: string, name: string): Swatch {
  const s = ed.store;
  const w: Swatch = { id: uid('g'), name, paint: { type: 'solid', color: tinted(color), alpha: 1 }, global: true };
  s.doc.swatches = [...swatchList(ed), w];
  return w;
}
/** Change a global color and every paint linked to it (and the style for new objects). */
export function setGlobalColor(ed: Editor, id: string, color: string) {
  const s = ed.store;
  s.doc.swatches = (s.doc.swatches ?? []).map((w) => (w.id === id ? { ...w, paint: { ...(w.paint as Extract<Paint, { type: 'solid' }>), color: tinted(color), cmyk: undefined } } : w));
  const st = clone(ed.currentStyle);
  syncGlobal(s, id, [st]);
  ed.currentStyle = st;
  s.emit('change');
  ed.requestRender();
}

export class GlobalColorsPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'globals'); this.rebuild(); ed.store.on('change', () => { if (this.countKey() !== this.counts) this.schedule(); }); }
  private counts = '';
  private countKey() { return globalSwatches(this.ed.store).map((w) => `${w.id}:${w.name}:${(w.paint as { color: string }).color}`).join('|') + `#${this.ed.store.selection.join()}`; }

  /** Give the active fill or stroke (Shift: the other) of the selection a global color, linked. */
  private apply(w: Swatch, other = false) {
    const ed = this.ed, was = ed.paintTarget;
    if (other) ed.paintTarget = was === 'fill' ? 'stroke' : 'fill';
    const cur = getPaint(ed);
    setPaint(ed, linkedPaint(w, 1, cur.type === 'solid' ? cur.alpha : 1), `Apply ${w.name}`);
    ed.paintTarget = was;
    ed.store.emit('change');
  }

  /** The selection's links: which global color its active paint uses, at what tint. */
  private selectionLink(): { w: Swatch; tint: number } | null {
    const ed = this.ed, ids = styleTargets(ed);
    if (!ids.length) return null;
    const p = ed.store.get(ids[0])?.style[ed.paintTarget];
    if (!p || p.type !== 'solid' || !p.ref) return null;
    const w = globalById(ed.store, p.ref);
    return w ? { w, tint: p.tint ?? 1 } : null;
  }
  private setTint(t: number, final: boolean) {
    const ed = this.ed, k = ed.paintTarget;
    for (const id of styleTargets(ed)) {
      const p = ed.store.get(id)?.style[k];
      if (p?.type !== 'solid' || !p.ref) continue;
      const w = globalById(ed.store, p.ref);
      if (!w) continue;
      ed.store.update(id, { style: { [k]: { ...p, tint: t, color: tinted((w.paint as { color: string }).color, t) } } } as unknown as Partial<VNode>, true);
    }
    ed.store.emit('change'); ed.requestRender();
    if (final) this.commit('Tint');
  }

  private colorRow(w: Swatch) {
    const ed = this.ed, s = ed.store;
    const color = () => (w.paint as { color: string }).color;
    const users = usersOf(s, w.id).length;
    const box = this.color(colorHost(w.name, () => ({ color: (globalById(s, w.id)?.paint as { color: string } | undefined)?.color ?? color(), alpha: 1 }), (c, _a, f) => {
      setGlobalColor(ed, w.id, c);
      if (f) { this.commit(`Change ${w.name}`); this.schedule(); }
    }, { ed }), { noOpacity: true, cls: 'gc-box' });
    const name = h('span', { class: 'gc-name' }, w.name);
    const r = h('div', { class: 'gc-row', title: `${w.name}: click to give the selection this color (linked) · Shift+click: the other of fill / stroke · double-click the name to rename · right-click: more` },
      box, name, h('span', { class: 'gc-hex' }, color().toUpperCase()),
      h('span', { class: `gc-n${users ? '' : ' none'}`, title: users ? `Used by ${users} ${users === 1 ? 'object' : 'objects'}` : 'Not used yet' }, String(users)));
    r.onclick = (e) => { if ((e.target as HTMLElement).closest('.gc-box')) return; this.apply(w, e.shiftKey); };
    name.ondblclick = (e) => { e.stopPropagation(); this.rename(w); };
    r.oncontextmenu = (e) => {
      e.preventDefault();
      const match = Object.values(s.doc.nodes).filter((n) => { let hit = false; eachColor(n.style, (c) => { if (!c.ref && c.color.toLowerCase() === color().toLowerCase()) hit = true; }); return hit; }).length;
      contextMenu(e.clientX, e.clientY, [{ head: w.name },
        { label: 'Apply to fill', icon: 'color', run: () => { const t = ed.paintTarget; ed.paintTarget = 'fill'; this.apply(w); ed.paintTarget = t; } },
        { label: 'Apply to stroke', icon: 'stroke', run: () => { const t = ed.paintTarget; ed.paintTarget = 'stroke'; this.apply(w); ed.paintTarget = t; } },
        { label: `Select objects using it${users ? ` (${users})` : ''}`, icon: 'select', disabled: !users, run: () => { s.setSelection(usersOf(s, w.id)); ed.requestRender(); } },
        { label: `Link objects already in ${color().toUpperCase()}${match ? ` (${match})` : ''}`, icon: 'link', disabled: !match, run: () => { const n = linkMatching(s, w.id); this.commit('Link to global color'); toast(`${n} ${n === 1 ? 'object' : 'objects'} now follow ${w.name}`); this.schedule(); } },
        null,
        { label: 'Rename…', icon: 'edit', run: () => this.rename(w) },
        { label: 'Duplicate', icon: 'duplicate', run: () => { addGlobal(ed, color(), `${w.name} copy`); this.commit('Duplicate global color'); this.schedule(); } },
        { label: 'Make an ordinary swatch', icon: 'unlink', run: () => { unlinkGlobal(s, w.id); s.doc.swatches = (s.doc.swatches ?? []).map((x) => (x.id === w.id ? { ...x, global: undefined } : x)); this.commit('Make ordinary swatch'); this.schedule(); } },
        { label: 'Delete', icon: 'trash', run: () => askYesNo('Delete global color', users ? `Delete “${w.name}”? Its ${users} ${users === 1 ? 'object keeps' : 'objects keep'} the color but stop following it.` : `Delete “${w.name}”?`, 'Delete', () => {
          unlinkGlobal(s, w.id); s.doc.swatches = (s.doc.swatches ?? []).filter((x) => x.id !== w.id); this.commit('Delete global color'); this.schedule();
        }) }]);
    };
    return r;
  }
  private rename(w: Swatch) { askText('Rename global color', 'Name', w.name, (v) => { const s = this.ed.store; s.doc.swatches = (s.doc.swatches ?? []).map((x) => (x.id === w.id ? { ...x, name: v.trim() || x.name } : x)); this.commit('Rename global color'); this.schedule(); }); }

  /** A new global color from the active paint of the selection (or of new objects); its users are linked. */
  private newFromSelection() {
    const ed = this.ed, s = ed.store, p = getPaint(ed);
    if (p.type !== 'solid') { toast(p.type === 'none' ? 'Pick a color first: the active fill or stroke is None' : 'Global colors are plain colors: the active paint is a gradient or pattern', 'error'); return; }
    const n = globalSwatches(s).length + 1;
    askText('New global color', 'Name', `Color ${n}`, (name) => {
      const w = addGlobal(ed, p.color, name.trim() || `Color ${n}`);
      const linked = linkMatching(s, w.id);
      this.commit('New global color');
      this.schedule();
      toast(linked ? `${w.name} made: ${linked} ${linked === 1 ? 'object' : 'objects'} in this color now follow it` : `${w.name} made`);
    });
  }

  build() {
    this.counts = this.countKey();
    const ed = this.ed, list = globalSwatches(ed.store);
    const link = this.selectionLink();
    const add = h('button', { class: 'btn small primary', title: 'Make a global color from the active fill or stroke (objects already in that color are linked to it)' }, svgIcon(ICONS.plus, 12), ' New');
    add.onclick = () => this.newFromSelection();
    this.el.append(h('div', { class: 'row gc-top' }, h('span', { class: 'gc-title' }, `${list.length} global ${list.length === 1 ? 'color' : 'colors'}`), h('span', { class: 'spacer' }), add));
    if (link) {
      const tint = sliderField('Tint', () => Math.round((this.selectionLink()?.tint ?? 1) * 100), (v, f) => this.setTint(Math.max(0, Math.min(100, v)) / 100, f), 0, 100, 1, '%', true);
      this.bindings.push(...tint.bindings);
      this.el.append(h('div', { class: 'gc-sel' },
        h('div', { class: 'row' }, h('span', { class: 'hint' }, `Selection’s ${ed.paintTarget}: `), h('b', {}, link.w.name), h('span', { class: 'spacer' }),
          h('button', { class: 'btn small', title: 'Keep the color, stop following the global color', onclick: () => { unlinkGlobal(ed.store, link.w.id, styleTargets(ed)); this.commit('Unlink color'); this.schedule(); } }, 'Unlink')),
        tint.el));
    }
    this.el.append(list.length ? h('div', { class: 'gc-list' }, ...list.map((w) => this.colorRow(w)))
      : h('div', { class: 'gc-empty' },
        h('p', {}, 'A palette of colors that stay linked: change one here and every object using it changes too.'),
        h('ol', {}, h('li', {}, 'Select an object (or pick a color with nothing selected).'), h('li', {}, 'Press New: its fill (or stroke) becomes a global color, and objects already in it follow it.'), h('li', {}, 'Click a color to give it to the selection; edit its box to recolor everything at once.')),
        h('p', { class: 'hint' }, 'Any swatch can also become one: right-click it in Swatches › Make global.')));
  }
}

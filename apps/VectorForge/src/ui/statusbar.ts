import { artboardOf } from '../core/artboards';
// The status bar (Blender-style): right-click it to choose what it shows — selection, size, layer, document stats,
// page size, unit, snapping, grid, save state, undo steps, memory, version… The zoom box has a dropdown with Fit Page,
// Fit Drawing, Fit Selection and common percentages.
import { BRAND } from '../brand';
import type { Editor } from '../core/editor';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { toUnit, UNIT_LIST, type Unit } from '@forge/drawing/units';
import { h, svgIcon } from './dom';
import { NumberBox } from '@forge/controls/numbox';
import { Dropdown } from '@forge/controls/dropdown';
import { memoryOf } from './memory';
import { ICONS } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';
import { contextMenu, type CtxItem } from './ctxmenu';

export type StatusItem = 'zoom' | 'rotation' | 'artboard' | 'colormode' | 'desk' | 'tool' | 'hint' | 'selection' | 'size' | 'layer' | 'stats' | 'page' | 'unit' | 'snap' | 'grid' | 'saved' | 'undo' | 'cursor' | 'memory' | 'engine' | 'version';
const ITEMS: [StatusItem, string, 'doc' | 'left' | 'right'][] = [
  ['zoom', 'Zoom', 'doc'], ['rotation', 'Canvas rotation', 'doc'], ['artboard', 'Focused artboard', 'doc'], ['colormode', 'Color mode (RGB / CMYK)', 'doc'],
  ['desk', 'Canvas background', 'left'], ['tool', 'Active tool', 'left'], ['hint', 'Tool hints and messages', 'left'],
  ['selection', 'Selection', 'right'], ['size', 'Selection size', 'right'], ['layer', 'Current layer', 'right'], ['stats', 'Document statistics', 'right'],
  ['page', 'Page size', 'right'], ['unit', 'Units', 'right'], ['snap', 'Snapping', 'right'], ['grid', 'Grid', 'right'], ['saved', 'Save state', 'right'],
  ['undo', 'Undo steps', 'right'], ['cursor', 'Cursor position', 'right'], ['memory', 'Memory (RAM and canvas)', 'right'], ['engine', 'Geometry engine', 'right'], ['version', 'Version', 'right'],
];
const DEFAULT: StatusItem[] = ['desk', 'tool', 'hint', 'selection', 'size', 'layer', 'cursor', 'engine'];
/** The document controls are on unless switched off (kept apart, so lists saved before they could be hidden keep them). */
const DOC_ITEMS: StatusItem[] = ['zoom', 'rotation', 'artboard', 'colormode'];
export const statusShown = (): Set<StatusItem> => {
  const off = new Set((PREFS.statusDocOff ?? []) as StatusItem[]);
  return new Set([...DOC_ITEMS.filter((k) => !off.has(k)), ...((PREFS.statusItems as StatusItem[] | undefined) ?? DEFAULT).filter((k) => !DOC_ITEMS.includes(k))]);
};

export interface Artboard { id: string; name: string; x: number; y: number; w: number; h: number }
export interface StatusParts { rotation: { get: () => number; set: (deg: number, snap?: boolean) => void }; artboards: () => Artboard[]; focusArtboard: (id: string) => void; zoom: HTMLElement; desk: HTMLElement; tool: HTMLElement; hint: HTMLElement; cursor: HTMLElement; engine: HTMLElement; dirty: () => boolean; zoomTo: (z: number) => void }

export class StatusBar {
  readonly el = h('div', { class: 'statusbar' });
  private live = new Map<StatusItem, HTMLElement>();
  private timer = 0;
  constructor(private ed: Editor, private keys: Keymap, private parts: StatusParts) {
    this.el.oncontextmenu = (e) => { if (!(e.target as HTMLElement).closest('input, select')) { e.preventDefault(); this.menu(e.clientX, e.clientY); } };
    const s = ed.store, soon = () => { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.refresh(), 60); };
    for (const ev of ['change', 'selection', 'history', 'load', 'structure'] as const) s.on(ev, soon);
    setInterval(() => { if (statusShown().has('memory')) this.refresh(); }, 3000);
    this.build();
  }

  private menu(x: number, y: number) {
    const on = statusShown();
    const items: CtxItem[] = [{ head: 'Show in the status bar' }, ...ITEMS.map(([k, l]) => ({ label: l, check: on.has(k), keep: true, hover: () => this.blink(k), run: () => {
      const cur = statusShown();
      if (cur.has(k)) cur.delete(k); else cur.add(k);
      setPrefs({ statusItems: ITEMS.map((i) => i[0]).filter((i) => !DOC_ITEMS.includes(i) && cur.has(i)), statusDocOff: DOC_ITEMS.filter((i) => !cur.has(i)) });
      this.build();
    } })), null,
    { label: 'Show All', run: () => { setPrefs({ statusItems: ITEMS.map((i) => i[0]).filter((i) => !DOC_ITEMS.includes(i)), statusDocOff: undefined }); this.build(); } },
    { label: 'Reset', run: () => { setPrefs({ statusItems: undefined, statusDocOff: undefined }); this.build(); } }];
    // A line between the document controls and the rest.
    items.splice(1 + DOC_ITEMS.length, 0, null);
    contextMenu(x, y, items);
  }

  /** Point at an item in the bar: one blink in the theme color that fades slowly (hovering it in the bar's menu). */
  blink(k: StatusItem) {
    const el = this.live.get(k);
    if (!el || !el.isConnected) return;
    el.classList.remove('sb-blink');
    void el.offsetWidth; // restart the animation
    el.classList.add('sb-blink');
    el.addEventListener('animationend', () => el.classList.remove('sb-blink'), { once: true });
  }

  /** The zoom box: a NumberBox with Fit page / drawing / selection and zoom levels under its ▾ (made by the app). */
  private zoomBox() { return this.parts.zoom; }

  private rotNB?: NumberBox;
  private artBtn?: Dropdown;
  private artOpts: (unit: string) => void = () => {};
  private artSig = '';
  private modeSel?: HTMLSelectElement;
  /** The document controls, always first: zoom, canvas rotation, focused artboard, color channel. */
  private docControls() {
    const ed = this.ed;
    const rot = new NumberBox({
      title: 'Canvas rotation — type any angle (decimals too), wheel or drag sideways to turn in 15° steps (Alt: free), right-click resets. Ctrl+Shift+wheel on the canvas turns it too.',
      icon: 'rotateT', get: () => this.parts.rotation.get(), set: (v) => this.parts.rotation.set(v), min: -180, max: 180, suffix: '°', cls: 'sb-rot', prop: 'rotation',
      step: 15, dragRate: 0.75, quantize: (v, alt) => (alt ? v : Math.round(v / 15) * 15), resetTo: 0, live: false, decimals: 3, wheelAlways: true,
    });
    this.rotNB = rot;
    // Focused artboard: a list of every artboard in the document; picking one fits it in the window.
    const f = (v: number) => { const u = ed.unit, x = toUnit(v, u); return `${u === 'px' ? Math.round(x * 10) / 10 : Math.round(x * 100) / 100}`; };
    // The same typeable Dropdown as everywhere else: type a name to jump to it.
    const art = new Dropdown({ cls: 'sb-art', icon: 'zoomPage', title: 'Focused artboard — pick one to fit it in the window', listWidth: 220, repick: true,
      onChange: (id) => this.parts.focusArtboard(id) });
    this.artBtn = art;
    this.artOpts = (u) => art.setOptions(this.parts.artboards().map((a) => ({ value: a.id, label: a.name, note: `${f(a.w)} × ${f(a.h)} ${u}` })));
    this.artOpts(ed.unit);
    const mode = new Dropdown({ options: [{ value: 'rgb', label: 'RGB' }, { value: 'cmyk', label: 'CMYK' }], value: ed.store.doc.colorMode ?? 'rgb', cls: 'sb-unit sb-mode', title: 'Document color channel (RGB / CMYK)', onChange: (v) => { ed.store.doc.colorMode = v as 'rgb' | 'cmyk'; ed.store.commit('Color mode'); } });
    this.modeSel = mode.select;
    const on = statusShown(), out: HTMLElement[] = [];
    for (const [k, el] of [['zoom', this.zoomBox()], ['rotation', rot.el], ['artboard', art.el], ['colormode', mode.el]] as const) if (on.has(k)) { this.live.set(k, el); out.push(el); }
    if (!on.has('rotation')) this.rotNB = undefined;
    if (!on.has('artboard')) this.artBtn = undefined;
    if (!on.has('colormode')) this.modeSel = undefined;
    return out;
  }

  build() {
    const on = statusShown();
    this.live.clear();
    const mk = (k: StatusItem): HTMLElement | null => {
      const p = this.parts;
      switch (k) {
        case 'desk': return p.desk;
        case 'tool': return p.tool;
        case 'hint': return p.hint;
        case 'cursor': return p.cursor;
        case 'engine': return p.engine;
        case 'unit': {
          const dd = new Dropdown({ options: UNIT_LIST.map((u) => ({ value: u, label: u })), value: this.ed.unit, cls: 'sb-unit', title: 'Document units',
            onChange: (v) => { this.ed.unit = v as Unit; this.ed.store.doc.unit = this.ed.unit; setPrefs({ unit: this.ed.unit }); this.ed.store.emit('structure'); } });
          return dd.el;
        }
        case 'snap': case 'grid': {
          const b = h('button', { class: 'sb-tog', title: k === 'snap' ? 'Snapping (%)' : 'Grid (#)' }, svgIcon(ICONS[k === 'snap' ? 'magnet' : 'snapGrid'], 13));
          b.onclick = () => { this.keys.run(k === 'snap' ? 'view.snapping' : 'view.showGrid'); this.refresh(); };
          return b;
        }
        default: return h('span', { class: `sb-item sb-${k}` });
      }
    };
    const left: HTMLElement[] = [], right: HTMLElement[] = [];
    for (const [k, , side] of ITEMS) {
      if (!on.has(k) || side === 'doc') continue;
      const el = mk(k);
      if (!el) continue;
      this.live.set(k, el);
      (side === 'left' ? left : right).push(el);
    }
    const doc = this.docControls();
    this.el.replaceChildren(...doc, ...(doc.length ? [h('i', { class: 'st-sep' })] : []), ...left, h('div', { class: 'spacer' }), ...right.flatMap((e, i) => (i ? [h('i', { class: 'st-sep' }), e] : [e])));
    this.refresh();
  }

  refresh() {
    const ed = this.ed, s = ed.store, d = s.doc, u = ed.unit;
    const f = (v: number) => { const x = toUnit(v, u); return u === 'px' ? String(Math.round(x * 10) / 10) : String(Math.round(x * 100) / 100); };
    const set = (k: StatusItem, text: string, title?: string) => { const el = this.live.get(k); if (el) { el.textContent = text; if (title) el.title = title; } };
    const sel = s.selection.filter((id) => s.get(id));
    if (this.live.has('selection')) {
      const types = [...new Set(sel.map((id) => s.get(id)!.type))];
      set('selection', !sel.length ? 'Nothing selected' : sel.length === 1 ? s.get(sel[0])!.name : `${sel.length} objects${types.length === 1 ? ` (${types[0]})` : ''}`);
    }
    if (this.live.has('size')) { const b = sel.length ? selectionBounds(s, sel) : null; set('size', b ? `${f(b.w)} × ${f(b.h)} ${u}` : ''); }
    if (this.live.has('layer')) { const L = s.activeLayer ? s.get(s.activeLayer) : null; set('layer', L ? `Layer: ${L.name}` : ''); }
    if (this.live.has('stats')) {
      const all = Object.values(d.nodes).filter((n) => n.parent !== null || d.root.includes(n.id));
      const layers = all.filter((n) => n.type === 'layer').length;
      const nodes = all.reduce((a, n) => a + (n.type === 'path' ? n.d.reduce((b, sp) => b + sp.nodes.length, 0) : 0), 0);
      set('stats', `Objects ${all.length - layers} · Layers ${layers} · Nodes ${nodes}`);
    }
    if (this.live.has('page')) set('page', d.noPage ? 'No artboards' : `Page ${f(d.width)} × ${f(d.height)} ${u}${d.seamless ? ' · seamless' : ''}`);
    this.rotNB?.sync();
    if (this.artBtn) {
      const ab = artboardOf(d, ed.viewport.visibleWorld());
      // Rebuild the list only when the artboards (or the unit) change.
      const sig = u + JSON.stringify(this.parts.artboards().map((a) => [a.id, a.name, a.w, a.h]));
      if (sig !== this.artSig) { this.artSig = sig; this.artOpts(u); }
      if (document.activeElement !== this.artBtn.input) this.artBtn.value = ab.id;
      this.artBtn.el.title = `Focused artboard: ${ab.name} (${f(ab.w)} × ${f(ab.h)} ${u}) — pick an artboard to fit it in the window`;
      this.artBtn.sync();
    }
    if (this.modeSel && this.modeSel.value !== (d.colorMode ?? 'rgb')) this.modeSel.value = d.colorMode ?? 'rgb';
    if (this.live.has('unit')) (this.live.get('unit') as HTMLSelectElement).value = u;
    if (this.live.has('snap')) this.live.get('snap')!.classList.toggle('on', ed.snapper.settings.enabled);
    if (this.live.has('grid')) this.live.get('grid')!.classList.toggle('on', !!d.grid?.show);
    if (this.live.has('saved')) set('saved', this.parts.dirty() ? '● Unsaved changes' : d.filePath ? 'Saved' : 'Not saved yet', d.filePath ?? '');
    if (this.live.has('undo')) set('undo', `Undo ${s.undoCount()} · Redo ${s.redoCount()}`);
    if (this.live.has('memory')) { const m = memoryOf(ed); set('memory', m.text, m.title); }
    if (this.live.has('version')) set('version', `${BRAND.name} ${__APP_VERSION__}`, `${BRAND.name} ${versionText()}`);
  }
}

declare const __APP_VERSION__: string;
declare const __APP_BUILT__: string;
/** "0.3.0 · built 26 Nov 18:30" (the build date tells two builds of one version apart). */
export function versionText() {
  const d = new Date(__APP_BUILT__);
  const when = isNaN(+d) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `${__APP_VERSION__}${when ? ` · built ${when}` : ''}`;
}

// The status bar (Blender-style): right-click it to choose what it shows — selection, size, layer, document stats,
// page size, unit, snapping, grid, save state, undo steps, memory, version… The zoom box has a dropdown with Fit Page,
// Fit Drawing, Fit Selection and common percentages.
import type { Editor } from '../core/editor';
import { selectionBounds } from '../core/geometry/compute';
import { toUnit, UNIT_LIST, type Unit } from '../core/units';
import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import type { Keymap } from './keymap';
import { PREFS, setPrefs } from './prefs';
import { contextMenu, type CtxItem } from './ctxmenu';

export type StatusItem = 'desk' | 'tool' | 'hint' | 'selection' | 'size' | 'layer' | 'stats' | 'page' | 'unit' | 'snap' | 'grid' | 'saved' | 'undo' | 'cursor' | 'memory' | 'engine' | 'version';
const ITEMS: [StatusItem, string, 'left' | 'right'][] = [
  ['desk', 'Canvas background', 'left'], ['tool', 'Active tool', 'left'], ['hint', 'Tool hints and messages', 'left'],
  ['selection', 'Selection', 'right'], ['size', 'Selection size', 'right'], ['layer', 'Current layer', 'right'], ['stats', 'Document statistics', 'right'],
  ['page', 'Page size', 'right'], ['unit', 'Units', 'right'], ['snap', 'Snapping', 'right'], ['grid', 'Grid', 'right'], ['saved', 'Save state', 'right'],
  ['undo', 'Undo steps', 'right'], ['cursor', 'Cursor position', 'right'], ['memory', 'Memory', 'right'], ['engine', 'Geometry engine', 'right'], ['version', 'Version', 'right'],
];
const DEFAULT: StatusItem[] = ['desk', 'tool', 'hint', 'selection', 'size', 'layer', 'cursor', 'engine'];
export const statusShown = (): Set<StatusItem> => new Set((PREFS.statusItems as StatusItem[] | undefined) ?? DEFAULT);

export interface StatusParts { zoom: HTMLInputElement; desk: HTMLElement; tool: HTMLElement; hint: HTMLElement; cursor: HTMLElement; engine: HTMLElement; dirty: () => boolean; zoomTo: (z: number) => void }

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
    const items: CtxItem[] = [{ head: 'Show in the status bar' }, ...ITEMS.map(([k, l]) => ({ label: l, check: on.has(k), run: () => {
      const cur = statusShown();
      if (cur.has(k)) cur.delete(k); else cur.add(k);
      setPrefs({ statusItems: ITEMS.map((i) => i[0]).filter((i) => cur.has(i)) });
      this.build();
    } })), null, { label: 'Reset', run: () => { setPrefs({ statusItems: undefined }); this.build(); } }];
    contextMenu(x, y, items);
  }

  /** The zoom box and its dropdown. */
  private zoomBox() {
    const drop = h('button', { class: 'zoom-drop', title: 'Zoom presets' }, svgIcon(ICONS.chevronDown, 9));
    drop.onclick = () => {
      const r = drop.getBoundingClientRect();
      contextMenu(r.left - 60, r.top - 4, [
        { label: 'Fit page', icon: 'zoomPage', run: () => this.keys.run('view.zoomPage') },
        { label: 'Fit drawing', icon: 'zoomDrawing', run: () => this.keys.run('view.zoomDrawing') },
        { label: 'Fit selection', icon: 'zoomSel', run: () => this.keys.run('view.zoomSelection') }, null,
        ...[25, 50, 75, 100, 150, 200, 400, 800, 1600].map((z) => ({ label: `${z}%`, run: () => this.parts.zoomTo(z / 100) })),
      ]);
    };
    return h('div', { class: 'zoom-box' }, this.parts.zoom, drop);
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
          const sel = h('select', { class: 'sb-unit', title: 'Document units' }, ...UNIT_LIST.map((u) => h('option', { value: u }, u)));
          sel.value = this.ed.unit;
          sel.onchange = () => { this.ed.unit = sel.value as Unit; this.ed.store.doc.unit = this.ed.unit; setPrefs({ unit: this.ed.unit }); this.ed.store.emit('structure'); };
          return sel;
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
      if (!on.has(k)) continue;
      const el = mk(k);
      if (!el) continue;
      this.live.set(k, el);
      (side === 'left' ? left : right).push(el);
    }
    this.el.replaceChildren(this.zoomBox(), ...left, h('div', { class: 'spacer' }), ...right.flatMap((e, i) => (i ? [h('i', { class: 'st-sep' }), e] : [e])));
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
    if (this.live.has('page')) set('page', `Page ${f(d.width)} × ${f(d.height)} ${u}${d.seamless ? ' · seamless' : ''}`);
    if (this.live.has('unit')) (this.live.get('unit') as HTMLSelectElement).value = u;
    if (this.live.has('snap')) this.live.get('snap')!.classList.toggle('on', ed.snapper.settings.enabled);
    if (this.live.has('grid')) this.live.get('grid')!.classList.toggle('on', !!d.grid?.show);
    if (this.live.has('saved')) set('saved', this.parts.dirty() ? '● Unsaved changes' : d.filePath ? 'Saved' : 'Not saved yet', d.filePath ?? '');
    if (this.live.has('undo')) set('undo', `Undo ${s.undoCount()} · Redo ${s.redoCount()}`);
    if (this.live.has('memory')) { const m = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory; set('memory', m ? `${Math.round(m.usedJSHeapSize / 1048576)} MB` : ''); }
    if (this.live.has('version')) set('version', `VectorForge ${__APP_VERSION__}`);
  }
}

declare const __APP_VERSION__: string;

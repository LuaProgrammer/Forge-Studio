// The status bar (Blender-style): right-click it to choose what it shows — selection, size, layer, document stats,
// page size, unit, snapping, grid, save state, undo steps, memory, version… The zoom box has a dropdown with Fit Page,
// Fit Drawing, Fit Selection and common percentages.
import type { Editor } from '../core/editor';
import { selectionBounds } from '../core/geometry/compute';
import { toUnit, UNIT_LIST, type Unit } from '../core/units';
import { h, svgIcon } from './dom';
import { numberField, selectField } from './fields';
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

export interface StatusParts { rotation: { get: () => number; set: (deg: number, snap?: boolean) => void }; focusArtboard: () => void; zoom: HTMLInputElement; desk: HTMLElement; tool: HTMLElement; hint: HTMLElement; cursor: HTMLElement; engine: HTMLElement; dirty: () => boolean; zoomTo: (z: number) => void }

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
    const items: CtxItem[] = [{ head: 'Show in the status bar' }, ...ITEMS.map(([k, l]) => ({ label: l, check: on.has(k), keep: true, run: () => {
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

  private rotBox?: HTMLInputElement;
  private artBtn?: HTMLButtonElement;
  private modeSel?: HTMLSelectElement;
  /** The document controls, always first: zoom, canvas rotation, focused artboard, color channel. */
  private docControls() {
    const ed = this.ed;
    const rot = numberField('Canvas rotation (degrees) — right-click to reset', () => this.parts.rotation.get(), (v) => this.parts.rotation.set(v), -180, 180, '°', 'sb-rot');
    rot.el.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); rot.input.blur(); this.parts.rotation.set(0); };
    rot.el.title = 'Canvas rotation — type degrees, wheel or drag sideways to turn in 15° steps (Alt: free), right-click resets. Ctrl+Shift+wheel on the canvas turns it too.';
    // Wheel: 15° steps. Drag sideways: snaps to 15° (hold Alt for free turning); a plain click types.
    rot.el.addEventListener('wheel', (e) => { e.preventDefault(); rot.input.blur(); this.parts.rotation.set(this.parts.rotation.get() + (e.deltaY > 0 ? -15 : 15), true); }, { passive: false });
    rot.el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || document.activeElement === rot.input) return;
      const x0 = e.clientX, r0 = this.parts.rotation.get();
      let moved = false;
      const mv = (ev: PointerEvent) => {
        if (!moved && Math.abs(ev.clientX - x0) < 4) return;
        if (!moved) { moved = true; rot.input.blur(); window.getSelection()?.removeAllRanges(); document.body.style.cursor = 'ew-resize'; }
        this.parts.rotation.set(r0 + (ev.clientX - x0) * 0.75, !ev.altKey);
      };
      const up = () => { window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); document.body.style.cursor = ''; if (moved) rot.input.blur(); };
      window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
    });
    this.rotBox = rot.input;
    const art = h('button', { class: 'sb-art', title: 'Focused artboard — click to fit it in the window' }, svgIcon(ICONS.zoomPage, 12), h('span', {}, 'Artboard 1'));
    art.onclick = () => this.parts.focusArtboard();
    this.artBtn = art;
    const mode = selectField('', [['rgb', 'RGB'], ['cmyk', 'CMYK']], () => ed.store.doc.colorMode ?? 'rgb', (v) => { ed.store.doc.colorMode = v; ed.store.commit('Color mode'); }, false);
    mode.select.classList.add('sb-unit'); mode.select.title = 'Document color channel (RGB / CMYK)';
    this.modeSel = mode.select;
    return [this.zoomBox(), rot.el, art, mode.el];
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
    this.el.replaceChildren(...this.docControls(), h('i', { class: 'st-sep' }), ...left, h('div', { class: 'spacer' }), ...right.flatMap((e, i) => (i ? [h('i', { class: 'st-sep' }), e] : [e])));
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
    if (this.rotBox && document.activeElement !== this.rotBox) this.rotBox.value = `${Math.round(this.parts.rotation.get() * 100) / 100}°`;
    if (this.artBtn) this.artBtn.title = `Focused artboard: Artboard 1 (${f(d.width)} × ${f(d.height)} ${u}) — click to fit it in the window`;
    if (this.modeSel && this.modeSel.value !== (d.colorMode ?? 'rgb')) this.modeSel.value = d.colorMode ?? 'rgb';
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

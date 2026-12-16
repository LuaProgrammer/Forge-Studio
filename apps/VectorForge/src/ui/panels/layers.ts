// Layers panel — a hybrid of Inkscape's Layers and Objects and Illustrator's Layers.
//
//   [▸][layer icon] Layer name ··········· [blend & opacity][lock][eye]▌  ← tag bar (the layer's color)
//       [▸][thumb]  object name ·········· [blend & opacity][lock][eye]▌  ← same bar, all the way down the layer
//   3 Layers                                              [add] [delete]
//
// Rules: layers only live at the top (no sublayers); only layers have a tag color, edited with a color wheel; the bar
// on the far right of every row shows the color of the layer it belongs to. Objects show a thumbnail drawn on the
// same background as the canvas page. A locked layer locks everything in it. Double-click a row, or press F2 with the
// pointer over the panel, to rename. Drag rows onto the footer buttons to duplicate or delete them (Photoshop).
import type { Editor } from '../../core/editor';
import { multiply } from '@forge/drawing/math/matrix';
import { isContainer, type BlendMode, type VNode } from '@forge/drawing/model/types';
import { LAYER_COLORS } from '@forge/drawing/model/layers';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { addLayer, byPaintOrder, deleteLayers, duplicate, duplicateIds, duplicateLayers, indexInParent, layersIn, setLocked, topLevelSelection } from '@forge/drawing/commands';
import { parseColor } from '@forge/drawing/renderer/paint';
import { contextMenu, type CtxItem } from '../ctxmenu';
import { clear, h, svgIcon } from '../dom';
import { ICONS, type IconName } from '../icons';
import { openColorPopup } from '../components/colorpopup';
import { colorHost } from '../components/painthost';
import { inlineTextEdit, refreshBindings, searchField, selectField, sliderField, type FieldBinding } from '../fields';
import { backdropKey, paintPageBackdrop } from '../page-backdrop';
import { layersPanelPrefs, onPrefs, PREFS } from '../prefs';
import { goTo } from '../goto';
import { isPropertyQuery, matchesQuery, parseQuery, QUERY_KEYS } from '../layerquery';
import { openList, type ListItem } from '@forge/controls/listpop';
import { clearMeasures, lenText, measureMenu, measureState, removeMeasure, setMeasureGuides } from '../../core/measures';
import type { Measure } from '@forge/drawing/model/types';
import { askText } from '../dialogs';
import { DragCard, DropSlot, dragSession, placeAt, restRect, rowAt, reach } from '@forge/controls/dragflow';

const TYPE_NAMES: Record<VNode['type'], string> = { layer: 'Layer', group: 'Group', path: 'Path', rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star', image: 'Image', text: 'Text', boolean: 'Compound Shape', radial: 'Radial Array', offset: 'Offset', clone: 'Clone' };
const BLENDS: BlendMode[] = ['normal', 'darken', 'multiply', 'color-burn', 'lighten', 'screen', 'color-dodge', 'overlay', 'soft-light', 'hard-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const niceBlend = (m: string) => m.replace('-', ' ').replace(/^./, (c) => c.toUpperCase());
const INDENT = 14;
type DropMode = 'before' | 'after' | 'into';
interface Drag { ids: string[]; layers: boolean }
/** Where dragged rows are headed: onto a footer button, to an end of the stack, or at a row (`light`: the row that takes them in). */
type Aim = { btn: HTMLElement } | { end: 'top' | 'bottom'; before?: HTMLElement | null } | { n: VNode; mode: DropMode; ref: Element | null; depth: number; light: HTMLElement | null; room: boolean } | null;

/** Layer thumbnails are on (Preferences › Interface › Layers panel; default on). */
const thumbsOn = () => PREFS.layerThumbs !== false;
/** The icon of an object's kind (rows without thumbnails). */
function kindIcon(n: VNode): IconName {
  switch (n.type) {
    case 'rect': return 'rect';
    case 'ellipse': return 'ellipse';
    case 'star': return 'star';
    case 'text': return 'text';
    case 'image': return 'image';
    case 'group': return 'group';
    case 'boolean': return 'boolean';
    case 'radial': return 'radial';
    case 'clone': return 'clone';
    case 'offset': return 'outset';
    default: return 'path';
  }
}

export class LayersPanel {
  readonly el: HTMLDivElement;
  private list: HTMLDivElement;
  private count: HTMLSpanElement;
  private search: HTMLInputElement;
  private filterBtn!: HTMLButtonElement;
  private addBtn: HTMLButtonElement;
  private delBtn: HTMLButtonElement;
  /** Layers picked in the panel (layers aren't canvas selections); kept in the store so the Delete key can act on them. */
  private get picked() { return this.s.layerPicks; }
  private set picked(v: Set<string>) { this.s.layerPicks.clear(); for (const id of v) this.s.layerPicks.add(id); }
  private lastClicked: string | null = null;
  /** The last click (row, time): rows are rebuilt after a click, so a double-click is told apart by hand. */
  private lastClick: { id: string; t: number } | null = null;
  private hovering = false;
  /** The row being renamed: the list is not rebuilt meanwhile (that would throw the text box away). */
  private renaming: string | null = null;
  private hoverId: string | null = null;
  private thumbs = new Map<string, { key: string; url: string }>();
  /** Runs an app command (set by the app). */
  onKey: (id: string) => void = () => {};
  /** Right-click on an object's row: the app shows the canvas menu and returns true. */
  onObjectMenu?: (x: number, y: number) => boolean;
  private pending: { id: string; el: HTMLElement }[] = [];
  private thumbQueued = false;

  constructor(private ed: Editor) {
    const s = ed.store;
    this.list = h('div', { class: 'layer-list', tabindex: '0' });
    this.search = searchField('Search layers and objects', () => this.render(), 'ly-search');
    this.count = h('span', { class: 'ly-count' });
    this.addBtn = this.footButton('newLayer', 'New Layer — drop layers or objects here to duplicate them', () => addLayer(s));
    this.delBtn = this.footButton('trash', 'Delete Layer — drop layers or objects here to delete them', () => this.deletePicked());
    const foot = h('footer', { class: 'ly-foot' }, this.count, h('span', { class: 'spacer' }), this.addBtn, this.delBtn);
    // The filter button (right of the search): a floating list of every property query, picked to add it.
    this.filterBtn = h('button', { class: 'icon-btn ly-filter', title: 'Filter by property — w>100, fill:none, type:text, is:hidden… (click for the list)' }, svgIcon(ICONS.filter, 15));
    this.filterBtn.onclick = () => this.filterMenu();
    this.el = h('div', { class: 'layers' }, h('div', { class: 'ly-top' }, this.search, this.filterBtn), this.list, foot);

    this.el.addEventListener('pointerenter', () => { this.hovering = true; });
    this.el.addEventListener('pointerleave', () => { this.hovering = false; this.hoverId = null; });
    this.list.addEventListener('dragleave', (e) => { if (e.target === this.list) this.list.classList.remove('end-hot', 'start-hot'); });
    this.list.addEventListener('contextmenu', (e) => { e.preventDefault(); this.menu(null, e.clientX, e.clientY); });
    this.list.addEventListener('click', (e) => { if (e.target === this.list) { this.picked.clear(); this.render(); } });
    // SurfacePaint: with the pointer over the panel, keys work on the panel first (before the canvas shortcuts get
    // them): F2 or Enter renames the row under the pointer, ↑ / ↓ select the row above / below (Shift adds to the
    // selection), Page Up / Page Down raise or lower the selection one step, H shows / hides and L locks / unlocks
    // the row under the pointer, Delete deletes the selection.
    window.addEventListener('keydown', (e) => {
      if (!this.hovering || !this.el.isConnected || this.renaming || e.ctrlKey || e.metaKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const s = this.s;
      const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if ((e.key === 'F2' || e.key === 'Enter') && !e.shiftKey) { const id = this.renameTarget(); if (id) { eat(); this.rename(id); } return; }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const order = Array.from(this.list.querySelectorAll<HTMLElement>('.layer-row.is-object:not(.inert)')).map((r) => r.dataset.id!);
        if (!order.length) return;
        eat();
        const cur = s.selection.length ? order.indexOf(s.selection[e.key === 'ArrowUp' ? 0 : s.selection.length - 1]) : -1;
        const next = order[Math.max(0, Math.min(order.length - 1, cur < 0 ? 0 : cur + (e.key === 'ArrowUp' ? -1 : 1)))];
        s.setSelection(e.shiftKey ? [...new Set([...s.selection, next])] : [next]);
        this.list.querySelector<HTMLElement>(`.layer-row[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' });
        return;
      }
      if ((e.key === 'PageUp' || e.key === 'PageDown') && s.selection.length) { eat(); this.onKey(e.key === 'PageUp' ? 'object.raise' : 'object.lower'); return; }
      const k = e.key.toLowerCase();
      if ((k === 'h' || k === 'l') && !e.shiftKey && this.hoverId && s.get(this.hoverId)) {
        eat();
        const n = s.get(this.hoverId)!;
        if (k === 'h') { s.update(n.id, { visible: !n.visible }); s.commit(n.visible ? 'Hide' : 'Show'); }
        else { s.update(n.id, { locked: !n.locked }); s.commit(n.locked ? 'Lock' : 'Unlock'); }
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && (this.picked.size || s.selection.length)) { eat(); if (this.picked.size) this.deletePicked(); else this.onKey('edit.delete'); }
    }, true);

    // Structure, selection and loading rebuild the rows; a plain change (an edit, every frame of a drag) only redraws
    // the thumbnails of the objects that changed — unless something a row shows (name, eye, lock…) changed too.
    // Thumbnails (and the rows) follow finished edits only: a drag, a scrub or a live preview changes the document on
    // every frame, but nothing here is redrawn until it is committed (the mouse is let go), and then only the rows
    // whose object changed (the edited object and the groups holding it) get a new thumbnail.
    let queued = false, full = false;
    const run = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; const f = full; full = false; if (f || this.rowsChanged()) this.render(); else this.refreshThumbs(); }); };
    const re = () => { full = true; run(); };
    s.on('structure', re); s.on('selection', re); s.on('load', () => { this.picked.clear(); re(); }); s.on('history', run);
    // A change that is never committed (the document's background, a tag color while its pop-up is open): the rows
    // only, cheaply, once things are quiet.
    let idle = 0;
    s.onFrame('change', () => { clearTimeout(idle); idle = +setTimeout(() => { if (this.rowsChanged() || this.backdropChanged()) run(); }, 250); });
    this.applySizes();
    onPrefs((p) => { if ('layersPanel' in p) this.applySizes(); if ('desk' in p || 'checker' in p || 'layersPanel' in p || 'layerThumbs' in p) re(); });
    this.render();
  }

  /**
   * The search's filter menu (floating, like the fill menu): quick filters, then every property with an example;
   * picking one adds it to the search (a term with the same key is replaced), Clear empties it.
   */
  private filterMenu() {
    const quick: [string, string][] = [['type:path', 'Paths'], ['type:rect,ellipse,star', 'Basic shapes'], ['type:text', 'Text'], ['type:image', 'Pictures'], ['type:group', 'Groups'], ['is:hidden', 'Hidden'], ['is:locked', 'Locked'], ['fill:none', 'No fill'], ['has:stroke', 'With a stroke'], ['has:effects', 'With effects']];
    const items: ListItem[] = [
      { label: 'Quick filters', group: true },
      ...quick.map(([value, label]) => ({ value, label, note: value, icon: 'filter' as IconName })),
      { label: 'Properties — key, then :  =  !=  >  <  >=  <=, then a value (a,b: any of)', group: true },
      ...QUERY_KEYS.map((k) => ({ value: k.example, label: k.label, note: k.example })),
      { label: 'Combine terms with spaces (all must match); start one with - to turn it around: -is:locked', group: true },
      ...(this.search.value.trim() ? [{ value: '', label: 'Clear the search', icon: 'close' as IconName }] : []),
    ];
    openList(this.filterBtn, items, { minWidth: 360, cls: 'ly-filter-list', pick: (v) => {
      if (!v) this.search.value = '';
      else {
        const key = /^-?([a-z]+)[:=!<>]/i.exec(v)?.[1];
        const kept = this.search.value.trim().split(/\s+/).filter((t) => t && (!key || /^-?([a-z]+)/i.exec(t)?.[1] !== key));
        this.search.value = [...kept, v].join(' ');
      }
      this.render();
      this.search.focus();
      // The value part selected, ready to type over (w>200 → 200).
      const m = /[:=<>]+([^\s]*)$/.exec(this.search.value);
      if (m && v) this.search.setSelectionRange(this.search.value.length - m[1].length, this.search.value.length);
    } });
  }

  /** Sizes from Preferences › Interface › Layers panel. */
  private applySizes() {
    const p = layersPanelPrefs();
    // Thumbnails can't be taller than their row.
    const thumb = Math.min(p.thumb, p.objectRow - 2);
    this.el.style.setProperty('--ly-thumb', `${thumb}px`);
    this.el.style.setProperty('--ly-row', `${p.objectRow}px`);
    this.el.style.setProperty('--ly-layer-row', `${p.layerRow}px`);
    this.el.style.setProperty('--ly-tagw', `${p.tagWidth}px`);
  }

  // ───────────── helpers ─────────────
  private get s() { return this.ed.store; }
  private layers() { return this.s.doc.root.filter((id) => this.s.get(id)?.type === 'layer'); }
  /** A layer's tag color (layers made before tags existed fall back to the palette by position). */
  private tagOf(layerId: string | null): string {
    const L = layerId ? this.s.get(layerId) : undefined;
    if (!L || L.type !== 'layer') return '';
    return L.tag ?? LAYER_COLORS[Math.max(0, this.layers().indexOf(L.id)) % LAYER_COLORS.length];
  }
  /** Layers the footer and menu act on: the picked ones, else the active layer. */
  private targetLayers(): string[] {
    const picked = layersIn(this.s, [...this.picked]);
    if (picked.length) return picked;
    const a = this.s.activeLayer ? this.s.layerOf(this.s.activeLayer) : null;
    return a ? [a] : [];
  }
  private renameTarget(): string | null {
    const s = this.s;
    if (this.hoverId && s.get(this.hoverId) && !s.inLockedLayer(this.hoverId)) return this.hoverId;
    if (s.selection.length === 1) return s.selection[0];
    return this.targetLayers()[0] ?? null;
  }
  private deletePicked() {
    const ids = this.targetLayers();
    if (deleteLayers(this.s, ids)) for (const id of ids) this.picked.delete(id);
  }

  // ───────────── render ─────────────
  /** Each shown row's thumbnail element, and what the rows showed at the last render (see rowsChanged). */
  private thumbEls = new Map<string, HTMLElement>();
  private rowSig = '';
  /** What the rows show (names, eyes, locks, folding, tags, the order) — not the artwork, which only the thumbnails show. */
  private signature() {
    const s = this.s;
    let out = '';
    const walk = (ids: string[]) => { for (const id of ids) { const n = s.get(id); if (!n) continue; out += `${id}:${n.name}|${n.visible ? 1 : 0}${n.locked ? 1 : 0}|${'expanded' in n ? n.expanded : ''}|${n.tag ?? ''}|${n.style.opacity}|${n.style.blendMode};`; if (isContainer(n) && n.expanded !== false) walk(n.children); } };
    walk(s.doc.root);
    // The Measurements section's rows too: deleting or editing one changes no object.
    for (const m of s.doc.measures ?? []) out += `${m.id}:${m.name}|${m.hidden ? 1 : 0}${m.locked ? 1 : 0}${m.guide ? 1 : 0}|${m.a.x},${m.a.y},${m.b.x},${m.b.y};`;
    return out;
  }
  private rowsChanged() { return this.signature() !== this.rowSig; }
  private lastBackdrop = '';
  private backdropChanged() { const k = backdropKey(this.s.doc); if (k === this.lastBackdrop) return false; this.lastBackdrop = k; return true; }
  /** Redraw only the thumbnails whose object changed since they were drawn. */
  private refreshThumbs() {
    if (!thumbsOn()) return;
    const s = this.s, bg = backdropKey(s.doc), size = this.thumbSize();
    for (const [id, el] of this.thumbEls) {
      const n = s.get(id);
      if (!n) continue;
      if (this.thumbs.get(id)?.key !== `${n.rev}|${bg}|${size}`) this.pending.push({ id, el });
    }
    if (this.pending.length) this.queueThumbs();
  }

  render() {
    if (this.renaming) return;
    const s = this.s;
    const scroll = this.list.scrollTop;
    clear(this.list);
    this.pending = [];
    this.thumbEls.clear();
    this.rowSig = this.signature();
    for (const id of [...this.picked]) if (s.get(id)?.type !== 'layer') this.picked.delete(id);
    const sel = new Set(s.selection);
    const q = this.search.value.trim().toLowerCase();
    // With a search, show the matches and the containers on the way to them. Plain words match names; property
    // queries (w>100, fill:none, is:hidden… the filter button lists them) match what objects are like.
    const terms = q ? parseQuery(q) : [];
    const memo = new Map<string, boolean>();
    const shown = (id: string): boolean => {
      const hit = memo.get(id); if (hit !== undefined) return hit;
      const n = s.get(id); let ok = false;
      if (n) ok = !q || matchesQuery(s, n, terms) || (isContainer(n) && n.children.some(shown));
      memo.set(id, ok);
      return ok;
    };
    this.filterBtn.classList.toggle('active', isPropertyQuery(q));
    const walk = (ids: string[], depth: number, layer: string | null) => {
      for (const id of [...ids].reverse()) {
        const n = s.get(id);
        if (!n || !shown(id)) continue;
        this.list.append(n.type === 'layer' ? this.layerRow(n) : this.objectRow(n, depth, layer, sel.has(id)));
        if (isContainer(n) && n.children.length && (n.expanded !== false || !!q)) walk(n.children, depth + 1, n.type === 'layer' ? n.id : layer);
      }
    };
    walk(s.doc.root, 0, null);
    this.measureRows(q);
    const count = this.layers().length;
    this.count.textContent = `${count} Layer${count === 1 ? '' : 's'}`;
    this.delBtn.disabled = count === 0;
    this.list.scrollTop = scroll;
    this.queueThumbs();
  }

  /** Measurements open in the panel (their own section, folded with its caret). */
  private measuresOpen = true;
  /**
   * The kept measurements (Measure tool) as a section of their own under the layers: each with its length, lock, eye
   * and delete. Click picks it on the canvas (Delete removes it), double-click renames, right-click for its menu.
   */
  private measureRows(q: string) {
    const ed = this.ed, s = this.s, list = (s.doc.measures ?? []).filter((m) => !q || m.name.toLowerCase().includes(q));
    if (!list.length) return;
    const done = (lbl: string) => { s.emit('change'); s.commit(lbl); ed.requestRender(); this.render(); };
    const rename = (m: Measure) => askText('Rename measurement', 'Name', m.name, (v) => { if (v) { m.name = v; done('Rename measurement'); } });
    const btn = (icon: IconName, cls: string, title: string, run: () => void, size = 13) => {
      const b = h('button', { class: `ly-col ${cls}`, title }, svgIcon(ICONS[icon], size));
      b.onclick = (e) => { e.stopPropagation(); run(); };
      b.ondblclick = (e) => e.stopPropagation();
      return b;
    };
    const allHidden = list.every((m) => m.hidden);
    const caret = h('button', { class: `caret${this.measuresOpen ? ' open' : ''}`, title: this.measuresOpen ? 'Collapse' : 'Expand' }, svgIcon(ICONS.caret, 10));
    caret.onclick = (e) => { e.stopPropagation(); this.measuresOpen = !this.measuresOpen; this.render(); };
    const head = h('div', { class: 'layer-row is-layer ly-measures-head', title: 'Measurements: kept by the Measure tool (M). Never printed or exported.' },
      caret, h('span', { class: 'ly-icon ly-measure-ic' }, svgIcon(ICONS.measureLine, 16)), h('span', { class: 'name' }, `Measurements (${list.length})`),
      btn('trash', 'faint', 'Delete all measurements', () => clearMeasures(ed)),
      btn(allHidden ? 'eyeOff' : 'eye', allHidden ? 'off' : '', allHidden ? 'Show all measurements' : 'Hide all measurements', () => { for (const m of list) m.hidden = !allHidden; done(allHidden ? 'Show measurements' : 'Hide measurements'); }, 14),
      h('span', { class: 'ly-tag', style: { background: 'var(--measure, #ff8a1f)' } }));
    head.oncontextmenu = (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ head: 'Measurements' }, { label: 'Delete all measurements', icon: 'trash', run: () => clearMeasures(ed) }]); };
    this.list.append(head);
    if (!this.measuresOpen) return;
    for (const m of [...list].reverse()) {
      const picked = measureState.sel === m.id;
      const len = Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y);
      const row = h('div', { class: `layer-row is-object ly-measure${picked ? ' selected' : ''}${m.hidden ? ' hidden' : ''}${m.locked ? ' locked' : ''}`, title: `${m.name}: ${lenText(ed, len)} · double-click to rename` },
        h('span', { class: 'ly-indent', style: { width: `${INDENT}px` } }), h('span', { class: 'caret-spacer' }),
        h('span', { class: 'ly-thumb ly-measure-ic' }, svgIcon(ICONS.measureLine, 16)),
        h('span', { class: 'name' }, m.name, h('i', { class: 'ly-measure-len' }, lenText(ed, len))),
        btn('guides', m.guide ? 'on' : 'faint', m.guide ? 'A guide line: click to make it a plain measurement' : 'Make it a guide line (runs across the canvas, snaps along and where it crosses)', () => setMeasureGuides(ed, [m.id], !m.guide)),
        btn('trash', 'faint', 'Delete this measurement', () => removeMeasure(ed, m.id)),
        btn(m.locked ? 'lock' : 'unlock', m.locked ? 'on' : 'faint', m.locked ? 'Unlock' : 'Lock (can’t be dragged)', () => { m.locked = !m.locked; done(m.locked ? 'Lock measurement' : 'Unlock measurement'); }),
        btn(m.hidden ? 'eyeOff' : 'eye', m.hidden ? 'off' : '', m.hidden ? 'Show' : 'Hide', () => { m.hidden = !m.hidden; done(m.hidden ? 'Hide measurement' : 'Show measurement'); }, 14),
        h('span', { class: 'ly-tag', style: { background: 'var(--measure, #ff8a1f)' } }));
      row.onpointerenter = () => { measureState.hot = m.id; ed.requestRender(); };
      row.onpointerleave = () => { if (measureState.hot === m.id) { measureState.hot = null; ed.requestRender(); } };
      row.onclick = () => { measureState.sel = picked ? null : m.id; if (s.selection.length) s.setSelection([]); ed.requestRender(); this.render(); };
      row.ondblclick = (e) => { e.stopPropagation(); rename(m); };
      row.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); measureState.sel = m.id; ed.requestRender(); this.render(); contextMenu(e.clientX, e.clientY, [...measureMenu(ed, m, rename), null, { label: 'Zoom to it', icon: 'zoomSel', run: () => { const r = { x: Math.min(m.a.x, m.b.x), y: Math.min(m.a.y, m.b.y), w: Math.abs(m.b.x - m.a.x) || 1, h: Math.abs(m.b.y - m.a.y) || 1 }; ed.viewport.fit(r, 60); s.emit('view'); ed.requestRender(); } }]); };
      this.list.append(row);
    }
  }

  private caret(n: VNode): HTMLElement {
    if (!isContainer(n) || !n.children.length) return h('span', { class: 'caret-spacer' });
    const open = n.expanded !== false;
    const b = h('button', { class: `caret${open ? ' open' : ''}`, title: open ? 'Collapse (Shift: everything inside too)' : 'Expand (Shift: everything inside too)' }, svgIcon(ICONS.caret, 10));
    b.onclick = (e) => {
      e.stopPropagation();
      // Shift+click (Roblox Studio): this one and every layer and group inside it, all the way down.
      const ids = e.shiftKey ? [n.id, ...this.s.descendants(n.id).filter((d) => { const c = this.s.get(d); return !!c && isContainer(c) && c.children.length > 0; })] : [n.id];
      for (const id of ids) this.s.update(id, { expanded: !open } as Partial<VNode>, true);
      this.render();
    };
    b.ondblclick = (e) => e.stopPropagation();
    return b;
  }

  private name(n: VNode): HTMLElement {
    const s = this.s, par = n.parent ? s.get(n.parent) : null;
    const clipSrc = par?.type === 'group' && par.clip && par.children[par.children.length - 1] === n.id;
    const label = n.type === 'layer' || n.name ? n.name : `<${TYPE_NAMES[n.type]}>`;
    const linked = n.type === 'group' && n.libLink;
    return h('span', { class: 'name', title: label }, clipSrc ? h('i', { class: 'ly-clip', title: par!.type === 'group' && par.clip === 'mask' ? 'Mask' : 'Clipping path' }, svgIcon(ICONS.clipMask, 12)) : null,
      linked ? h('i', { class: 'ly-clip', title: 'Linked Library copy' }, svgIcon(ICONS.link, 12)) : null, label);
  }

  /** The three switches on the right (blend & opacity, lock, visibility); inert inside a locked layer. */
  private switches(n: VNode, inert: boolean): HTMLElement[] {
    const s = this.s;
    const col = (sw: string, icon: IconName, cls: string, title: string, run: (b: HTMLButtonElement) => void, size = 14) => {
      const b = h('button', { class: `ly-col ${cls}`, 'data-sw': sw, title: inert ? 'Inside a locked layer' : title, disabled: inert }, svgIcon(ICONS[icon], size));
      b.onclick = (e) => { e.stopPropagation(); if (!inert) run(b); };
      b.ondblclick = (e) => e.stopPropagation();
      return b;
    };
    const changed = n.style.opacity < 1 || n.style.blendMode !== 'normal';
    return [
      col('blend', 'transparency', changed ? 'on' : 'faint', `Blending & opacity — ${niceBlend(n.style.blendMode)}, ${Math.round(n.style.opacity * 100)}%`, (b) => this.blendMenu(n.id, b), 13),
      col('lock', n.locked ? 'lock' : 'unlock', n.locked ? 'on' : 'faint', n.locked ? 'Unlock' : 'Lock', () => setLocked(s, [n.id], !n.locked), 13),
      col('eye', n.visible ? 'eye' : 'eyeOff', n.visible ? '' : 'off', n.visible ? 'Hide' : 'Show', () => { s.update(n.id, { visible: !n.visible }); s.commit(n.visible ? 'Show' : 'Hide'); }),
    ];
  }

  private layerRow(n: VNode): HTMLElement {
    const s = this.s, tag = this.tagOf(n.id);
    const icon = h('span', { class: 'ly-icon', style: { color: tag } }, svgIcon(ICONS.layer, 16));
    const bar = h('button', { class: 'ly-tag', title: 'Tag color — click to change', style: { background: tag } });
    bar.onclick = (e) => { e.stopPropagation(); this.tagMenu(n.id, bar); };
    bar.ondblclick = (e) => e.stopPropagation();
    const active = s.activeLayer === n.id || (!!s.activeLayer && s.layerOf(s.activeLayer) === n.id);
    const row = h('div', {
      class: `layer-row is-layer${this.picked.has(n.id) ? ' selected' : ''}${active ? ' active-layer' : ''}${n.visible ? '' : ' hidden'}${n.locked ? ' locked' : ''}`,
    }, this.caret(n), icon, this.name(n), ...this.switches(n, false), bar);
    row.dataset.id = n.id;
    row.style.setProperty('--ly', tag);
    row.onclick = (e) => { if (!this.isDouble(n.id, e)) this.clickLayer(n.id, e); };
    this.common(row, n, false);
    return row;
  }

  private objectRow(n: VNode, depth: number, layer: string | null, selected: boolean): HTMLElement {
    const s = this.s, tag = this.tagOf(layer), inert = s.inLockedLayer(n.id);
    // Preferences › Layers panel › Thumbnails off: a small icon of the object's kind instead (nothing to draw or update).
    let thumb: HTMLElement;
    if (thumbsOn()) {
      thumb = h('span', { class: 'ly-thumb' });
      this.pending.push({ id: n.id, el: thumb });
      this.thumbEls.set(n.id, thumb);
      // A thumbnail drawn before shows at once (no flash while the queue gets to it).
      const had = this.thumbs.get(n.id);
      if (had?.url) thumb.style.backgroundImage = `url(${had.url})`;
    } else thumb = h('span', { class: 'ly-kind' }, svgIcon(ICONS[kindIcon(n)], 13));
    const row = h('div', {
      class: `layer-row is-object type-${n.type}${selected ? ' selected' : ''}${n.visible ? '' : ' hidden'}${inert ? ' inert' : ''}${n.locked ? ' locked' : ''}`,
    }, h('span', { class: 'ly-indent', style: { width: `${depth * INDENT}px` } }), this.caret(n), thumb, this.name(n), ...this.switches(n, inert),
      h('span', { class: 'ly-tag', style: { background: tag || 'transparent' } }));
    row.dataset.id = n.id;
    if (tag) row.style.setProperty('--ly', tag);
    row.onclick = (e) => { if (!inert && !this.isDouble(n.id, e)) this.clickObject(n.id, e); };
    this.common(row, n, inert);
    return row;
  }

  /** Hover, rename, menu and drag & drop, shared by both kinds of row. */
  private common(row: HTMLElement, n: VNode, inert: boolean) {
    const s = this.s;
    row.onpointerenter = () => { this.hoverId = n.id; };
    row.ondblclick = (e) => e.stopPropagation();
    row.oncontextmenu = (e) => {
      e.preventDefault(); e.stopPropagation();
      if (n.type === 'layer') { if (!this.picked.has(n.id)) { this.picked = new Set([n.id]); s.activeLayer = n.id; this.render(); } }
      else if (!inert && !s.selection.includes(n.id)) s.setSelection([n.id]);
      this.menu(n, e.clientX, e.clientY);
    };
    row.addEventListener('pointerdown', (e) => {
      if (inert || e.button !== 0 || this.renaming || (e.target as HTMLElement).closest('button, input, .caret, .ly-tag')) return;
      this.dragRows(e, n);
    });
  }

  // ───────────── clicks ─────────────
  /** A second plain click on the same row soon after the first is a double-click: rename. */
  private isDouble(id: string, e: MouseEvent): boolean {
    const now = performance.now(), prev = this.lastClick;
    const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (plain && prev && prev.id === id && now - prev.t < 450) { this.lastClick = null; this.rename(id); return true; }
    this.lastClick = plain ? { id, t: now } : null;
    return false;
  }

  private clickLayer(id: string, e: MouseEvent) {
    const s = this.s;
    if (e.shiftKey && this.lastClicked && s.get(this.lastClicked)?.type === 'layer') {
      const order = [...this.layers()].reverse(), a = order.indexOf(this.lastClicked), b = order.indexOf(id);
      for (const l of order.slice(Math.min(a, b), Math.max(a, b) + 1)) this.picked.add(l);
    } else if (e.ctrlKey || e.metaKey) {
      if (this.picked.has(id)) this.picked.delete(id); else this.picked.add(id);
    } else this.picked = new Set([id]);
    this.lastClicked = id;
    s.activeLayer = id;
    s.scope = null;
    s.setSelection([]);
    this.render();
  }

  private clickObject(id: string, e: MouseEvent) {
    const s = this.s, n = s.get(id)!;
    this.picked.clear();
    // Clicking something inside a group enters that group's scope.
    const parent = n.parent ? s.get(n.parent) : null;
    s.scope = parent && parent.type !== 'layer' ? parent.id : null;
    if (e.shiftKey && this.lastClicked && s.get(this.lastClicked)?.type !== 'layer') {
      const order = Array.from(this.list.querySelectorAll<HTMLElement>('.layer-row.is-object:not(.inert)')).map((r) => r.dataset.id!);
      const a = order.indexOf(this.lastClicked), b = order.indexOf(id);
      const range = a < 0 ? [id] : order.slice(Math.min(a, b), Math.max(a, b) + 1).filter((x) => s.get(x)?.parent === n.parent);
      s.setSelection([...new Set([...s.selection, ...range])]);
    } else if (e.ctrlKey || e.metaKey) {
      s.setSelection(s.selection.includes(id) ? s.selection.filter((x) => x !== id) : [...s.selection, id]);
    } else s.setSelection([id]);
    this.lastClicked = id;
  }

  // ───────────── rename ─────────────
  rename(id: string) {
    const s = this.s, n = s.get(id);
    if (!n || s.inLockedLayer(id) || this.renaming) return;
    // Make sure the row is on screen (its layer or group may be collapsed).
    let opened = false;
    for (const a of s.ancestors(id)) { const p = s.get(a); if (p && isContainer(p) && p.expanded === false) { s.update(a, { expanded: true } as Partial<VNode>, true); opened = true; } }
    if (opened) this.render();
    const row = this.list.querySelector<HTMLElement>(`.layer-row[data-id="${CSS.escape(id)}"]`);
    const label = row?.querySelector<HTMLElement>('.name');
    if (!row || !label) return;
    row.scrollIntoView({ block: 'nearest' });
    this.renaming = id;
    inlineTextEdit(label, n.name, (text) => {
      this.renaming = null;
      if (text && text !== n.name) { s.update(id, { name: text }); s.commit(n.type === 'layer' ? 'Rename layer' : 'Rename'); }
      requestAnimationFrame(() => this.render());
    });
  }

  // ───────────── drag & drop ─────────────
  /** Drag rows (the ones selected, when the one pressed is): the rest make room where they would land. */
  private dragRows(e: PointerEvent, n: VNode) {
    const s = this.s, list = this.list, slot = new DropSlot('row');
    let d: Drag = { ids: [], layers: false }, card: DragCard | null = null, aim: Aim = null, hot: HTMLElement | null = null;
    const rows = () => [...list.querySelectorAll<HTMLElement>(':scope > .layer-row[data-id]')];
    const mine = (id: string) => d.ids.includes(id) || d.ids.some((x) => s.isAncestor(x, id));
    const btns = [[this.addBtn, (x: Drag) => this.duplicateDrag(x), 'Duplicate'], [this.delBtn, (x: Drag) => this.deleteDrag(x), 'Delete']] as const;
    const light = (el: HTMLElement | null) => { if (el === hot) return; hot?.classList.remove('drop-in'); el?.classList.add('drop-in'); hot = el; };
    const tidy = () => { light(null); this.el.classList.remove('dragging'); };
    dragSession(e, {
      scroll: () => [list],
      start: (ev) => {
        if (n.type === 'layer') {
          if (!this.picked.has(n.id)) this.picked = new Set([n.id]);
          d = { ids: layersIn(s, [...this.picked]), layers: true };
        } else {
          const ids = s.selection.includes(n.id) ? topLevelSelection(s) : [n.id];
          d = { ids: ids.filter((id) => !s.inLockedLayer(id)), layers: false };
        }
        this.el.classList.add('dragging');
        const row = rows().find((r) => r.dataset.id === n.id), pic = row?.querySelector<HTMLElement>('.ly-thumb')?.cloneNode() as HTMLElement | undefined;
        card = new DragCard({ title: d.ids.length > 1 ? `${d.ids.length} ${d.layers ? 'layers' : 'objects'}` : n.name || TYPE_NAMES[n.type], picture: pic ?? null, icon: svgIcon(ICONS[n.type === 'layer' ? 'layer' : kindIcon(n)], 16) }, ev.clientX, ev.clientY);
        const own = rows().filter((r) => mine(r.dataset.id!));
        // The room opens at the row that was pressed, as tall as one row.
        const at = own.findIndex((r) => r.dataset.id === n.id);
        slot.take(at > 0 ? [own[at], ...own.filter((_, i) => i !== at)] : own, this.rowRoom(row ?? null, 0));
      },
      move: (x, y) => {
        card!.move(x, y);
        // The list was drawn again meanwhile: its new rows of what is dragged go away too.
        for (const r of rows()) if (mine(r.dataset.id!) && !r.classList.contains('drag-away')) slot.hide([r]);
        if (!slot.has(x, y) || !aim) aim = this.aimAt(x, y, d, rows().filter((r) => !r.classList.contains('drag-away')));
        if (!aim || 'btn' in aim) { slot.close(); light(aim ? aim.btn : null); card!.say(aim ? btns.find((b) => b[0] === (aim as { btn: HTMLElement }).btn)![2] : ''); return; }
        if ('end' in aim) { light(null); const all = rows(); slot.put(list, aim.end === 'top' ? all[0] ?? null : all.length ? all[all.length - 1].nextElementSibling === slot.el ? slot.el.nextElementSibling : all[all.length - 1].nextElementSibling : null, this.rowRoom(all[0] ?? null, 0)); card!.say(''); return; }
        light(aim.light);
        if (aim.room) slot.put(list, aim.ref === slot.el ? slot.el.nextElementSibling : aim.ref, this.rowRoom(rows()[0] ?? null, aim.depth));
        else slot.quiet(true);
        card!.say(aim.mode === 'into' ? `Into ${aim.n.name || TYPE_NAMES[aim.n.type]}` : '');
      },
      drop: () => {
        tidy();
        const to = aim;
        card!.remove(slot.open && to && !('btn' in to) ? slot.el : null);
        if (!to || !d.ids.length) { slot.cancel(); return; }
        slot.finish(() => {
          if ('btn' in to) btns.find((b) => b[0] === to.btn)![1](d);
          else if ('end' in to) this.dropAtEnd(to.end, d);
          else this.dropOn(to.n, to.mode, d);
        });
      },
      cancel: () => { tidy(); card!.remove(); slot.cancel(); },
    });
  }
  /** The room for dropped rows: a row's height, indented to the level they land on. */
  private rowRoom(row: HTMLElement | null, depth: number) { return { height: row?.offsetHeight || 28, margin: `0 4px 0 ${4 + depth * INDENT}px` }; }

  /** What the pointer means for dragged rows, judged by where the rows rest. `rows`: the ones that stay. */
  private aimAt(x: number, y: number, d: Drag, rows: HTMLElement[]): Aim {
    const s = this.s, over = (el: HTMLElement) => { const r = el.getBoundingClientRect(); return x >= r.left - 3 && x <= r.right + 3 && y >= r.top - 3 && y <= r.bottom + 3; };
    for (const b of [this.addBtn, this.delBtn]) if (over(b)) return { btn: b };
    const box = this.el.getBoundingClientRect(), lr = this.list.getBoundingClientRect();
    const far = reach(30, 120); if (x < box.left - far || x > box.right + far || y < box.top - far || y > box.bottom + far) return null;
    const node = (r: HTMLElement) => s.get(r.dataset.id!)!;
    /** The element after a row and everything inside it. */
    const past = (r: HTMLElement) => { let i = rows.indexOf(r) + 1; while (i < rows.length && s.isAncestor(r.dataset.id!, rows[i].dataset.id!)) i++; return rows[i] ?? rows[rows.length - 1].nextElementSibling; };
    if (!rows.length) return { end: 'top' };
    if (d.layers) {
      // Layers only reorder among layers: a layer counts with everything shown in it.
      const tops = rows.filter((r) => node(r).type === 'layer');
      if (!tops.length) return { end: 'top' };
      const mid = tops.map((r) => { const a = restRect(r), i = rows.indexOf(r); let k = i; while (k + 1 < rows.length && s.isAncestor(r.dataset.id!, rows[k + 1].dataset.id!)) k++; return (a.top + restRect(rows[k]).bottom) / 2; });
      const k = mid.findIndex((m) => y < m), at = tops[k < 0 ? tops.length - 1 : k];
      return { n: node(at), mode: k < 0 ? 'after' : 'before', ref: k < 0 ? past(at) : at, depth: 0, light: null, room: true };
    }
    if (y < lr.top) return { end: 'top' };
    const row = rowAt(rows, y);
    if (!row) return placeAt(rows, x, y, 'y') === 0 ? { end: 'top' } : { end: 'bottom' };
    const n = node(row), r = restRect(row), f = (y - r.top) / r.height;
    const depth = Math.round((parseFloat(row.querySelector<HTMLElement>('.ly-indent')?.style.width ?? '') || 0) / INDENT);
    const into = (): Aim => {
      // An open layer or group shows the room at its top, where they land; a closed one just lights up.
      const open = n.type === 'layer' || isContainer(n) ? (n as { expanded?: boolean }).expanded !== false : false;
      return { n, mode: 'into', ref: row.nextElementSibling, depth: depth + 1, light: row, room: open };
    };
    if (n.type === 'layer') return n.locked ? null : into();
    if (s.inLockedLayer(n.id)) return null;
    if (n.type === 'group' && !n.locked && f > 0.25 && f < 0.75) return into();
    return f < 0.5 ? { n, mode: 'before', ref: row, depth, light: null, room: true } : { n, mode: 'after', ref: past(row), depth, light: null, room: true };
  }

  private dropOn(n: VNode, mode: DropMode, d: Drag) {
    const s = this.s;
    if (mode === 'into') {
      for (const id of byPaintOrder(s, d.ids)) s.move(id, n.id);
      if (n.type === 'layer') s.activeLayer = n.id;
    } else {
      // The list shows the top of the paint order first, so "before" (above) is the next index up.
      const ids = d.layers ? layersIn(s, d.ids) : byPaintOrder(s, d.ids);
      for (const id of mode === 'before' ? [...ids].reverse() : ids) {
        const idx = indexInParent(s, n.id);
        s.move(id, n.parent, mode === 'before' ? idx + 1 : idx);
      }
    }
    s.commit(d.layers ? 'Reorder layers' : 'Move in layers');
  }

  /** Dropped in the empty space under the last row (bottom) or over the search box (top): to the very end of the stack. */
  private dropAtEnd(where: 'bottom' | 'top', d: Drag) {
    const s = this.s;
    const ids = d.layers ? layersIn(s, d.ids) : byPaintOrder(s, d.ids);
    if (!ids.length) return;
    // The list shows the top of the paint order first: its bottom is index 0.
    const at = where === 'bottom' ? 0 : s.doc.root.length;
    for (const id of where === 'bottom' ? [...ids].reverse() : ids) s.move(id, null, at);
    if (!d.layers) s.activeLayer = null;
    s.commit(d.layers ? 'Reorder layers' : 'Move out of layers');
  }

  private footButton(icon: IconName, title: string, run: () => void) {
    const b = h('button', { class: 'icon-btn small ly-foot-btn', title }, svgIcon(ICONS[icon], 16));
    b.onclick = run;
    return b;
  }

  private duplicateDrag(d: Drag) {
    const s = this.s;
    if (d.layers) { const out = duplicateLayers(s, d.ids); this.picked = new Set(out); this.render(); return; }
    const out = duplicateIds(s, d.ids);
    s.setSelection(out);
    s.commit('Duplicate');
  }

  private deleteDrag(d: Drag) {
    const s = this.s;
    if (d.layers) { deleteLayers(s, d.ids); for (const id of d.ids) this.picked.delete(id); return; }
    for (const id of d.ids) s.remove(id);
    s.setSelection([]);
    s.commit('Delete');
  }

  // ───────────── menus & popovers ─────────────
  /** Right-click: on a row, what applies to it; anywhere, the footer's commands. */
  private menu(n: VNode | null, x: number, y: number) {
    const s = this.s;
    // An object: the same menu as on the canvas (the row is selected by now). Layers keep their own menu below.
    if (n && n.type !== 'layer' && !s.inLockedLayer(n.id) && this.onObjectMenu?.(x, y)) return;
    const items: CtxItem[] = [];
    if (n) {
      const isLayer = n.type === 'layer', inert = s.inLockedLayer(n.id);
      items.push({ head: n.name || `<${TYPE_NAMES[n.type]}>` },
        { label: 'Go to', icon: 'locate', run: () => goTo(this.ed, [n.id]) },
        { label: 'Rename', icon: 'edit', key: 'F2', disabled: inert, run: () => this.rename(n.id) });
      if (isLayer) items.push({ label: 'Tag Color…', icon: 'color', run: () => { const bar = this.list.querySelector<HTMLElement>(`.layer-row[data-id="${CSS.escape(n.id)}"] .ly-tag`); if (bar) this.tagMenu(n.id, bar); } });
      items.push(
        { label: isLayer ? 'Duplicate Layer' : 'Duplicate', icon: 'duplicate', disabled: inert, run: () => (isLayer ? duplicateLayers(s, this.targetLayers()) : duplicate(s)) },
        { label: n.locked ? 'Unlock' : 'Lock', icon: n.locked ? 'unlock' : 'lock', disabled: inert, run: () => setLocked(s, isLayer ? this.targetLayers() : [n.id], !n.locked) },
        { label: n.visible ? 'Hide' : 'Show', icon: n.visible ? 'eyeOff' : 'eye', disabled: inert, run: () => { for (const id of isLayer ? this.targetLayers() : [n.id]) s.update(id, { visible: !n.visible }, true); s.emit('change'); s.commit(n.visible ? 'Hide' : 'Show'); } },
        null);
    }
    // The footer's buttons, in the same order.
    items.push(
      { label: 'New Layer', icon: 'newLayer', run: () => addLayer(s) },
      { label: 'Delete Layer', icon: 'trash', disabled: this.layers().length === 0, run: () => this.deletePicked() });
    contextMenu(x, y, items);
  }

  /** Small popover under a button; closes on an outside click or Esc. */
  private popover(anchor: HTMLElement, cls: string, ...body: HTMLElement[]): HTMLElement {
    document.querySelector('.ly-pop')?.remove();
    const pop = h('div', { class: `cb-pop ly-pop ${cls}` }, ...body);
    document.body.append(pop);
    const r = anchor.getBoundingClientRect(), pr = pop.getBoundingClientRect();
    pop.style.left = `${Math.max(4, Math.min(r.right - pr.width, window.innerWidth - pr.width - 4))}px`;
    pop.style.top = `${r.bottom + 4 + pr.height > window.innerHeight ? Math.max(4, r.top - pr.height - 4) : r.bottom + 4}px`;
    const close = () => { pop.remove(); document.removeEventListener('pointerdown', off, true); window.removeEventListener('keydown', esc, true); };
    const off = (e: Event) => { if (!pop.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.dd-list')) close(); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    pop.addEventListener('keydown', (e) => { if (e.key !== 'Escape') e.stopPropagation(); });
    setTimeout(() => { document.addEventListener('pointerdown', off, true); window.addEventListener('keydown', esc, true); });
    return pop;
  }

  /** Blending mode and opacity in one menu. */
  private blendMenu(id: string, anchor: HTMLElement) {
    const s = this.s, cur = () => s.get(id)!;
    const bindings: FieldBinding[] = [];
    const op = sliderField('Opacity', () => Math.round(cur().style.opacity * 100), (v, f) => { s.update(id, { style: { opacity: Math.max(0, Math.min(100, v)) / 100 } }); if (f) s.commit('Opacity'); }, 0, 100, 1, '%', true);
    const bl = selectField('Blending', BLENDS.map((m) => [m, niceBlend(m)] as [BlendMode, string]), () => cur().style.blendMode, (v) => { s.update(id, { style: { blendMode: v } }); s.commit('Blend mode'); });
    bindings.push(...op.bindings, ...bl.bindings);
    const pop = this.popover(anchor, 'ly-blend', h('div', { class: 'snap-head' }, cur().name || TYPE_NAMES[cur().type]), bl.el, op.el);
    const stop = s.onFrame('change', () => { if (!pop.isConnected || !s.get(id)) { stop(); return; } refreshBindings(bindings); });
  }

  /** The layer's tag color, in the color selector pop-up. Applies to every picked layer when this one is among them. */
  private tagMenu(id: string, anchor: HTMLElement) {
    const s = this.s;
    const targets = this.picked.has(id) ? layersIn(s, [...this.picked]) : [id];
    const get = () => ({ color: parseColor(this.tagOf(id) || LAYER_COLORS[0])?.color ?? '#808080', alpha: 1 });
    openColorPopup(anchor, colorHost(targets.length > 1 ? `Tag color · ${targets.length} layers` : 'Tag color', get, (hex, _a, final) => {
      for (const t of targets) s.update(t, { tag: hex }, true);
      s.emit('change');
      if (final) s.commit('Tag color');
    }, { ed: this.ed }));
  }

  // ───────────── thumbnails ─────────────
  private queueThumbs() {
    if (this.thumbQueued) return;
    this.thumbQueued = true;
    // Only finished edits get here (see the constructor), so the changed thumbnails are drawn on the next frame, a few
    // per frame when there are many (each is a full render of its object).
    requestAnimationFrame(() => { this.thumbQueued = false; this.drawThumbs(); });
  }

  /** Drawn by the renderer into a small canvas on the page's backdrop; cached by revision and backdrop. */
  private drawThumbs() {
    const s = this.s, bg = backdropKey(s.doc);
    const t0 = performance.now();
    while (this.pending.length) {
      const { id, el } = this.pending.shift()!;
      const n = s.get(id);
      if (!n) continue;
      const key = `${n.rev}|${bg}|${this.thumbSize()}`;
      let c = this.thumbs.get(id);
      if (!c || c.key !== key) { c = { key, url: this.thumb(id) }; this.thumbs.set(id, c); }
      const bgi = c.url ? `url(${c.url})` : '';
      if (el.style.backgroundImage !== bgi) el.style.backgroundImage = bgi;
      if (performance.now() - t0 > 12 && this.pending.length) { this.queueThumbs(); return; }
    }
  }

  private thumbSize() { const p = layersPanelPrefs(); return Math.min(p.thumb, p.objectRow - 2); }

  private thumb(id: string): string {
    const s = this.s, n = s.get(id)!;
    const k = Math.max(1, Math.round(window.devicePixelRatio || 1));
    const size = this.thumbSize() * k;
    const cv = document.createElement('canvas');
    cv.width = cv.height = size;
    const ctx = cv.getContext('2d')!;
    paintPageBackdrop(ctx, s.doc, 0, 0, size, size, 3 * k);
    const b = worldBounds(s, id);
    if (b && b.w > 0 && b.h > 0) {
      const pad = 2 * k, sc = (size - pad * 2) / Math.max(b.w, b.h);
      const ox = (size - b.w * sc) / 2 - b.x * sc, oy = (size - b.h * sc) / 2 - b.y * sc;
      const base = multiply([sc, 0, 0, sc, ox, oy], s.worldMatrix(n.parent));
      try { this.ed.renderer.draw(ctx, base, [id], { hidden: new Set([id]) }); } catch { /* keep the backdrop */ }
    }
    return cv.toDataURL();
  }
}

// Libraries panel (Illustrator's / VectorCraft's presets): save objects, colors, text styles and styles once and use
// them in any document. Graphics are placed as plain copies, or as linked copies (core/liblink.ts; Alt while
// dropping, or right-click › Place linked copy): updating an item refreshes every linked copy. Add with the buttons below, right-click › Save to Library, by dragging objects from the canvas onto the panel,
// or by dropping files (SVG, pictures, .vflib libraries) on it. Drag an item onto the canvas to place it there,
// or onto another item or a group heading to move it.
import type { Editor } from '../../core/editor';
import type { GroupNode, Paint, TextNode, VNode } from '@forge/drawing/model/types';
import { captureNodes, placeNodes, type NodeBundle } from '@forge/drawing/placement';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { DEFAULT_FIT_BOX } from '@forge/drawing/paint/refit';
import { topLevelSelection } from '@forge/drawing/commands';
import { Store } from '@forge/drawing/model/store';
import { createNode, TEXT_DEFAULTS, uid } from '@forge/drawing/model/factory';
import { captureForItem, linkedCopies, linkedGroupOf, placeLinked, refreshCopy, refreshItem, staleCopies, unlink, type LinkSource } from '../../core/liblink';
import {
  addGroup, addItem, addLibrary, deleteLibrary, findItem, groupsOf, importLibraryText, LIB_EXT, libraries, libraryById, libraryFileText,
  loadLibraries, moveItem, onLibraries, removeGroup, removeItem, renameGroup, renameItem, renameLibrary, reorderItem, updateItem, type LibItem, type TextPreset,
} from '../../io/library';
import { download, pickFile, readAsDataURL, safeName } from '../../io/download';
import { Dropdown } from '@forge/controls/dropdown';
import { contextMenu, type CtxItem } from '../ctxmenu';
import { askText, askYesNo } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { searchField, sliderField } from '../fields';
import { ICONS } from '../icons';
import { PREFS, setPrefs } from '../prefs';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { hoverObjectZone, objectZoneAt } from '../objdrop';

type Kind = 'color' | 'text' | 'style' | 'graphic';
const kindOf = (it: LibItem): Kind => it.kind ?? 'graphic';
const SECTIONS: { kind: Kind; name: string }[] = [
  { kind: 'color', name: 'Colors' }, { kind: 'text', name: 'Text styles' }, { kind: 'style', name: 'Styles' }, { kind: 'graphic', name: 'Graphics' },
];
const asSource = (it: LibItem): LinkSource => ({ id: it.id, name: it.name, ver: it.ver ?? 1, data: it.data });
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** What the Properties panel's Library link section calls (set by the panel). */
export const libraryActions: {
  updateFrom?: (groupId: string) => void;
  reveal?: (itemId: string) => void;
} = {};

export class LibraryPanel {
  readonly el: HTMLDivElement;
  private current = PREFS.library ?? 'my';
  private query = '';
  private list: HTMLElement;
  private picker: HTMLElement;
  private sizeRow: HTMLElement;
  private counts = '';

  constructor(private ed: Editor) {
    this.picker = h('div', { class: 'lib-pick' });
    const gridBtn = h('button', { class: 'icon-btn small', title: 'Thumbnails' }, svgIcon(ICONS.grid, 14));
    const listBtn = h('button', { class: 'icon-btn small', title: 'List' }, svgIcon(ICONS.menu, 14));
    const more = h('button', { class: 'icon-btn small', title: 'Library menu: new, import, export, groups' }, svgIcon(ICONS.more, 14));
    more.onclick = () => { const r = more.getBoundingClientRect(); this.libraryMenu(r.left, r.bottom + 2); };
    const size = sliderField('Size', () => PREFS.libraryThumb ?? 64, (v) => { setPrefs({ libraryThumb: Math.round(v) }); this.applySize(); }, 40, 160, 1, ' px', true);
    this.sizeRow = h('div', { class: 'lib-sizerow', title: 'Thumbnail size' }, size.el);
    const view = () => {
      gridBtn.classList.toggle('active', PREFS.libraryList !== true); listBtn.classList.toggle('active', PREFS.libraryList === true);
      this.sizeRow.hidden = PREFS.libraryList === true;
    };
    gridBtn.onclick = () => { setPrefs({ libraryList: false }); view(); this.fill(); };
    listBtn.onclick = () => { setPrefs({ libraryList: true }); view(); this.fill(); };
    this.list = h('div', { class: 'lib-list' });
    const btn = (icon: keyof typeof ICONS, title: string, run: () => void) => { const b = h('button', { class: 'icon-btn small', title }, svgIcon(ICONS[icon], 14)); b.onclick = run; return b; };
    this.el = h('div', { class: 'panel-body lib-panel' },
      h('div', { class: 'row lib-top' }, this.picker, more, listBtn, gridBtn),
      searchField('Search', (q) => { this.query = q.trim().toLowerCase(); this.fill(); }, 'lib-search'),
      this.sizeRow,
      this.list,
      h('div', { class: 'row lib-foot' },
        btn('download', `Import a library (${LIB_EXT}), SVG or picture files`, () => void this.importFiles()),
        h('span', { class: 'spacer' }),
        btn('color', 'Save the selection’s fill color (Shift: its stroke color)', () => this.addColor()),
        btn('text', 'Save the selected text’s font settings and color as a text style', () => this.addText()),
        btn('paintSolid', 'Save the selection’s style (fill, stroke, width, opacity, effects)', () => this.addStyle()),
        btn('plus', 'Add the selection to this library as a graphic', () => void this.addSelection())));
    view();
    this.applySize();
    this.bindFileDrop();
    onLibraries(() => { this.drawPicker(); this.fill(); });
    void loadLibraries().then(() => this.syncLinks());
    // Linked copies in a document that was opened (or brought to the front) follow their items' latest versions.
    ed.store.on('load', () => setTimeout(() => this.syncLinks(), 0));
    // The placed-copy counts follow the document.
    let queued = false;
    ed.store.on('structure', () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; if (this.countKey() !== this.counts) this.fill(); }); });
    libraryActions.updateFrom = (gid) => void this.updateFromSelection(gid);
    libraryActions.reveal = (itemId) => this.reveal(itemId);
    this.drawPicker();
    this.fill();
  }

  private lib() { return libraryById(this.current); }
  private applySize() { this.el.style.setProperty('--lib-size', `${PREFS.libraryThumb ?? 64}px`); }
  private closed(key: string) { return (PREFS.libraryClosed ?? []).includes(key); }
  private toggle(key: string) {
    const cur = PREFS.libraryClosed ?? [];
    setPrefs({ libraryClosed: cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key] });
    this.fill();
  }
  /** How many linked copies each item has in the document in front (to redraw only when they change). */
  private countKey() {
    const m = new Map<string, number>();
    for (const id of linkedCopies(this.ed.store)) { const k = (this.ed.store.get(id) as GroupNode).libLink!.item; m.set(k, (m.get(k) ?? 0) + 1); }
    return [...m].sort().map(([k, v]) => `${k}:${v}`).join(',');
  }

  private drawPicker() {
    const opts = [...libraries().map((l) => ({ value: l.id, label: l.name, note: String(l.items.length) })), { value: '+new', label: 'New library…', icon: 'plus' as const }];
    if (!libraries().some((l) => l.id === this.current)) this.current = libraries()[0].id;
    const dd = new Dropdown({ options: opts, value: this.current, editable: false, cls: 'lib-dd', title: 'Library', onChange: (v) => {
      if (v === '+new') { dd.value = this.current; this.newLibrary(); return; }
      this.current = v; setPrefs({ library: v }); this.fill();
    } });
    dd.el.oncontextmenu = (e) => { e.preventDefault(); this.libraryMenu(e.clientX, e.clientY); };
    this.picker.replaceChildren(dd.el);
  }
  private newLibrary() { askText('New library', 'Name', `Library ${libraries().length + 1}`, (n) => { this.current = addLibrary(n).id; setPrefs({ library: this.current }); }); }
  private libraryMenu(x: number, y: number) {
    const l = this.lib();
    contextMenu(x, y, [{ head: l.name },
      { label: 'New group…', icon: 'folder', run: () => askText('New group', 'Name', `Group ${groupsOf(l.id).length + 1}`, (n) => addGroup(l.id, n.trim() || 'Group')) },
      null,
      { label: `Export library (${LIB_EXT})…`, icon: 'exportI', run: () => this.exportLibrary() },
      { label: 'Import library or files…', icon: 'download', run: () => void this.importFiles() },
      null,
      { label: 'New library…', icon: 'plus', run: () => this.newLibrary() },
      { label: 'Rename library…', icon: 'edit', run: () => askText('Rename library', 'Name', l.name, (n) => renameLibrary(l.id, n)) },
      { label: 'Delete library', icon: 'trash', disabled: libraries().length <= 1, run: () => askYesNo('Delete library', `Delete “${l.name}” and its ${l.items.length} items?`, 'Delete', () => deleteLibrary(l.id)) }]);
  }

  /** Redraw the sections: colors, text styles, styles, then graphics (ungrouped first, then each group). */
  fill() {
    this.counts = this.countKey();
    const used = new Map(this.counts ? this.counts.split(',').map((p) => { const i = p.lastIndexOf(':'); return [p.slice(0, i), Number(p.slice(i + 1))] as [string, number]; }) : []);
    const asList = PREFS.libraryList === true;
    const all = this.lib().items.filter((it) => !this.query || it.name.toLowerCase().includes(this.query) || (it.group ?? '').toLowerCase().includes(this.query));
    const out: HTMLElement[] = [];
    for (const sec of SECTIONS) {
      const items = all.filter((it) => kindOf(it) === sec.kind && (sec.kind !== 'style' || it.style) && (sec.kind !== 'color' || it.paint) && (sec.kind !== 'text' || it.text));
      if (!items.length && sec.kind !== 'graphic') continue;
      const key = `sec:${sec.kind}`, shut = this.closed(key);
      const head = h('button', { class: `lib-sec${shut ? ' shut' : ''}`, 'data-sec': sec.kind, title: shut ? 'Show' : 'Hide' }, svgIcon(ICONS.chevronDown, 10), h('span', {}, sec.name), h('span', { class: 'lib-n' }, items.length ? String(items.length) : ''));
      head.onclick = () => this.toggle(key);
      out.push(head);
      if (shut) continue;
      if (sec.kind !== 'graphic') { out.push(h('div', { class: asList ? 'lib-rows' : `lib-${sec.kind === 'style' ? 'styles' : sec.kind === 'color' ? 'colors' : 'texts'}` }, ...items.map((it) => this.tile(it, asList, used)))); continue; }
      const loose = items.filter((it) => !it.group);
      const groups = groupsOf(this.current).filter((g) => !this.query || items.some((it) => it.group === g) || g.toLowerCase().includes(this.query));
      if (loose.length) out.push(h('div', { class: asList ? 'lib-rows' : 'lib-grid' }, ...loose.map((it) => this.tile(it, asList, used))));
      for (const g of groups) {
        const gi = items.filter((it) => it.group === g), gk = `grp:${this.current}:${g}`, gshut = this.closed(gk);
        const gh = h('button', { class: `lib-gh${gshut ? ' shut' : ''}`, 'data-group': g, title: `${g}: click to ${gshut ? 'open' : 'fold'}, right-click for more, drop items here` },
          svgIcon(ICONS.chevronDown, 10), svgIcon(ICONS.folder, 13), h('span', { class: 'lib-gname' }, g), h('span', { class: 'lib-n' }, String(gi.length)));
        gh.onclick = () => this.toggle(gk);
        gh.oncontextmenu = (e) => { e.preventDefault(); this.groupMenu(g, e.clientX, e.clientY); };
        out.push(gh);
        if (!gshut) out.push(gi.length ? h('div', { class: `${asList ? 'lib-rows' : 'lib-grid'} lib-ingroup` }, ...gi.map((it) => this.tile(it, asList, used))) : h('p', { class: 'hint lib-gempty' }, 'Empty: drag items here.'));
      }
      if (!items.length && !groups.length) out.push(h('p', { class: 'hint lib-empty' }, this.query ? 'Nothing matches.' : 'Empty. Drag objects from the canvas or drop SVG / picture files here, press +, or right-click objects › Save to Library.'));
    }
    this.list.replaceChildren(...out);
  }

  private tile(it: LibItem, asList: boolean, used: Map<string, number>): HTMLElement {
    const k = kindOf(it);
    let t: HTMLElement;
    if (k === 'graphic') {
      const n = used.get(it.id) ?? 0;
      t = h('button', { class: 'lib-item lib-tile', 'data-id': it.id, title: `${it.name}${n ? `\nPlaced ${n}× in this document (linked)` : ''}\nDrag onto the canvas (Alt: a linked copy) · double-click: place in the middle · right-click: more` },
        h('span', { class: 'lib-thumb' }, it.thumb ? h('img', { src: it.thumb, alt: '', draggable: 'false' }) : null, n ? h('span', { class: 'lib-used', title: `Placed ${n}× in this document` }, String(n)) : null),
        asList ? h('span', { class: 'lib-name' }, it.name) : null, asList ? h('span', { class: 'lib-size' }, `${Math.round(it.w)} × ${Math.round(it.h)}`) : null);
      t.ondblclick = () => this.place(it);
    } else if (k === 'color') {
      const sw = h('span', { class: 'lib-style-sw lib-color-sw' });
      sw.style.background = paintPreview(it.paint!);
      t = h('button', { class: 'lib-style lib-tile', 'data-id': it.id, title: `${it.name}\nClick: fill the selection · Shift+click: its stroke · right-click: more` }, sw, asList ? h('span', { class: 'lib-name' }, it.name) : null);
      t.onclick = (e) => this.applyColor(it, e.shiftKey);
    } else if (k === 'text') {
      const p = it.text!;
      const aa = h('span', { class: 'lib-style-sw lib-text-sw' }, 'Aa');
      aa.style.fontFamily = p.fontFamily; aa.style.fontWeight = String(p.fontWeight); aa.style.fontStyle = p.fontStyle;
      if (p.fill && p.fill.type !== 'none') aa.style.color = p.fill.type === 'solid' ? p.fill.color : 'var(--text-hi)';
      t = h('button', { class: 'lib-style lib-tile', 'data-id': it.id, title: `${it.name}\n${p.fontFamily.split(',')[0]} ${p.fontSize}px ${p.fontWeight}\nClick: apply to the selected text (nothing selected: to new text) · right-click: more` },
        aa, asList ? h('span', { class: 'lib-name' }, it.name) : null, asList ? h('span', { class: 'lib-size' }, `${p.fontSize}px`) : null);
      t.onclick = () => this.applyText(it);
    } else {
      const st = it.style!;
      const sw = h('span', { class: 'lib-style-sw' });
      sw.style.background = st.fill.type === 'none' ? 'transparent' : paintPreview(st.fill);
      sw.style.boxShadow = st.stroke.type === 'none' || st.strokeWidth <= 0 ? 'inset 0 0 0 1px var(--line)' : `inset 0 0 0 ${Math.min(5, Math.max(1.5, st.strokeWidth))}px ${st.stroke.type === 'solid' ? st.stroke.color : '#888'}`;
      sw.style.opacity = String(Math.max(0.25, st.opacity));
      t = h('button', { class: 'lib-style lib-tile', 'data-id': it.id, title: `${it.name}\nClick: apply to the selection · right-click: more` }, sw, asList ? h('span', { class: 'lib-name' }, it.name) : null);
      t.onclick = () => this.applyStyle(it);
    }
    t.oncontextmenu = (e) => { e.preventDefault(); this.itemMenu(it, e.clientX, e.clientY); };
    this.drag(t, it);
    return t;
  }

  private itemMenu(it: LibItem, x: number, y: number) {
    const others = libraries().filter((l) => l.id !== this.current), k = kindOf(it), s = this.ed.store;
    const copies = k === 'graphic' ? linkedCopies(s, it.id) : [];
    const groups = groupsOf(this.current);
    const items: CtxItem[] = [{ head: it.name }];
    if (k === 'graphic') items.push(
      { label: 'Place', icon: 'download', run: () => this.place(it) },
      { label: 'Place linked copy', icon: 'link', run: () => this.place(it, undefined, true) },
      { label: 'Update from selection', icon: 'reload', disabled: !topLevelSelection(s).length, run: () => void this.updateFromSelection(undefined, it) },
      { label: `Select placed copies${copies.length ? ` (${copies.length})` : ''}`, icon: 'select', disabled: !copies.length, run: () => { s.setSelection(copies); this.ed.requestRender(); } });
    else if (k === 'color') items.push({ label: 'Fill the selection', icon: 'paintSolid', run: () => this.applyColor(it, false) }, { label: 'Stroke the selection', icon: 'paintSolid', run: () => this.applyColor(it, true) });
    else if (k === 'text') items.push({ label: 'Apply to the selected text', icon: 'text', run: () => this.applyText(it) });
    else items.push({ label: 'Apply to selection', icon: 'paintSolid', run: () => this.applyStyle(it) });
    items.push(null, { label: 'Rename…', icon: 'edit', run: () => askText('Rename', 'Name', it.name, (n) => renameItem(this.current, it.id, n)) });
    if (k === 'graphic') items.push({ label: 'Move to group', icon: 'folder', sub: [
      ...groups.map((g) => ({ label: g, check: it.group === g, run: () => reorderItem(this.current, it.id, null, g) })),
      ...(groups.length ? [null] : []),
      { label: 'New group…', icon: 'plus' as const, run: () => askText('New group', 'Name', `Group ${groups.length + 1}`, (n) => { const g = n.trim() || 'Group'; addGroup(this.current, g); reorderItem(this.current, it.id, null, g); }) },
      ...(it.group ? [{ label: 'No group', run: () => reorderItem(this.current, it.id, null, null) }] : []),
    ] });
    if (others.length) items.push({ label: 'Move to library', icon: 'library', sub: others.map((l) => ({ label: l.name, run: () => moveItem(this.current, it.id, l.id) })) });
    items.push(null, { label: copies.length ? `Delete (its ${copies.length} copies stay, unlinked)` : 'Delete', icon: 'trash', run: () => {
      if (copies.length) { unlink(s, copies); s.commit(`Unlink ${it.name}`); }
      removeItem(this.current, it.id);
    } });
    contextMenu(x, y, items);
  }

  private groupMenu(g: string, x: number, y: number) {
    contextMenu(x, y, [{ head: g },
      { label: 'Rename group…', icon: 'edit', run: () => askText('Rename group', 'Name', g, (n) => { const to = n.trim(); if (to && to !== g) renameGroup(this.current, g, to); }) },
      { label: 'New group…', icon: 'folder', run: () => askText('New group', 'Name', `Group ${groupsOf(this.current).length + 1}`, (n) => addGroup(this.current, n.trim() || 'Group')) },
      null,
      { label: 'Remove group (keep its items)', icon: 'trash', run: () => removeGroup(this.current, g) }]);
  }

  // ───── adding ─────

  /** Keep the first selected object's style as a preset. */
  addStyle() {
    const s = this.ed.store, id = topLevelSelection(s)[0];
    const n = id ? s.get(id) : null;
    if (!n) { toast('Select an object first, then save its style'); return; }
    addItem(this.current, { name: `${n.name} style`, thumb: '', w: 0, h: 0, data: EMPTY(), kind: 'style', style: clone(n.style) });
    toast(`Style saved to ${this.lib().name}`);
  }
  /** Keep the selection's fill color (Shift held, or no fill: its stroke color). */
  addColor() {
    const s = this.ed.store, ids = topLevelSelection(s);
    const leaf = (id: string): VNode | undefined => { const n = s.get(id); return n && (n.type === 'group' || n.type === 'layer') && n.children.length ? leaf(n.children[n.children.length - 1]) : n; };
    const n = ids.length ? leaf(ids[0]) : undefined;
    const shift = !!(window.event as MouseEvent | undefined)?.shiftKey;
    const paint: Paint | undefined = n ? ((shift || n.style.fill.type === 'none') && n.style.stroke.type !== 'none' ? n.style.stroke : n.style.fill) : this.ed.currentStyle?.fill;
    if (!paint || paint.type === 'none') { toast('Select an object with a fill or stroke color first'); return; }
    const name = paint.type === 'solid' ? paint.color.toUpperCase() : `${paint.type[0].toUpperCase()}${paint.type.slice(1)} gradient`;
    addItem(this.current, { name, thumb: '', w: 0, h: 0, data: EMPTY(), kind: 'color', paint: clone(paint) });
    toast(`Color saved to ${this.lib().name}`);
  }
  /** Keep the selected text's font settings and color. */
  addText() {
    const s = this.ed.store;
    const tx = topLevelSelection(s).flatMap((id) => [id, ...s.descendants(id)]).map((id) => s.get(id)).find((n): n is TextNode => n?.type === 'text');
    if (!tx) { toast('Select a text object first, then save its text style'); return; }
    const text: TextPreset = { fontFamily: tx.fontFamily, fontSize: tx.fontSize, fontWeight: tx.fontWeight, fontStyle: tx.fontStyle, lineHeight: tx.lineHeight, letterSpacing: tx.letterSpacing, align: tx.align, fill: clone(tx.style.fill) };
    addItem(this.current, { name: `${tx.fontFamily.split(',')[0].replace(/["']/g, '')} ${Math.round(tx.fontSize)}`, thumb: '', w: 0, h: 0, data: EMPTY(), kind: 'text', text });
    toast(`Text style saved to ${this.lib().name}`);
  }

  /** A thumbnail of objects in the document in front. */
  private async thumbOf(ids: string[]) {
    const b = selectionBounds(this.ed.store, ids);
    try {
      const { rasterize } = await import('../../io/png-export');
      const out = rasterize(this.ed, { ids, scale: Math.min(4, 160 / Math.max(b?.w ?? 1, b?.h ?? 1, 1)), bleed: false, background: false });
      return out ? out.canvas.toDataURL('image/png') : '';
    } catch { return ''; }
  }

  /** Save the selected objects as one item (with a thumbnail). */
  async addSelection(name?: string) {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (!ids.length) { toast('Select objects first, then add them to the library'); return; }
    const b = selectionBounds(s, ids);
    const thumb = await this.thumbOf(ids);
    const first = s.get(ids[0])!;
    addItem(this.current, { name: name ?? (ids.length === 1 ? first.name : `${first.name} + ${ids.length - 1}`), thumb, w: b?.w ?? 0, h: b?.h ?? 0, data: captureForItem(s, ids), ver: 1 });
    toast(`Added to ${this.lib().name}`);
  }

  /**
   * Replace an item's objects with the selection (or a linked copy's own objects, from Properties) and refresh its
   * linked copies in this document; copies in other documents follow when those come to the front.
   */
  async updateFromSelection(groupId?: string, target?: LibItem) {
    const s = this.ed.store;
    const ids = groupId ? [groupId] : topLevelSelection(s);
    if (!ids.length) { toast('Select the objects to save into the item first'); return; }
    const g = groupId ? s.get(groupId) as GroupNode | undefined : undefined;
    const found = target ? findItem(target.id) : g?.libLink ? findItem(g.libLink.item) : null;
    if (!found) { toast('That library item is gone'); return; }
    const pick = g?.libLink ? g.children : ids;
    const b = selectionBounds(s, pick);
    const thumb = await this.thumbOf(pick);
    const it = updateItem(found.lib.id, found.item.id, { data: captureForItem(s, ids, found.item.id), thumb, w: b?.w ?? 0, h: b?.h ?? 0 })!;
    const n = refreshItem(s, asSource(it));
    s.commit(`Update ${it.name}`);
    this.ed.requestRender();
    toast(n ? `${it.name} updated: ${n} linked ${n === 1 ? 'copy' : 'copies'} refreshed` : `${it.name} updated`);
  }

  /** Bring this document's linked copies up to their items' latest versions. */
  syncLinks() {
    const s = this.ed.store;
    const stale = staleCopies(s, (id) => { const f = findItem(id); return f ? asSource(f.item) : undefined; });
    if (!stale.length) return;
    for (const { id, src } of stale) refreshCopy(s, id, src);
    s.commit('Update linked items');
    this.ed.requestRender();
    toast(`${stale.length} linked ${stale.length === 1 ? 'copy' : 'copies'} updated from the Library`);
  }

  /** Show an item in the panel: its library, its group open, the tile flashed. */
  reveal(itemId: string) {
    const f = findItem(itemId);
    if (!f) { toast('That library item is gone'); return; }
    this.current = f.lib.id; setPrefs({ library: f.lib.id });
    if (f.item.group) { const gk = `grp:${f.lib.id}:${f.item.group}`; if (this.closed(gk)) setPrefs({ libraryClosed: (PREFS.libraryClosed ?? []).filter((k) => k !== gk) }); }
    setPrefs({ libraryClosed: (PREFS.libraryClosed ?? []).filter((k) => k !== `sec:${kindOf(f.item)}`) });
    this.drawPicker(); this.fill();
    const el = this.list.querySelector<HTMLElement>(`[data-id="${CSS.escape(itemId)}"]`);
    el?.scrollIntoView({ block: 'nearest' }); el?.classList.add('flash'); setTimeout(() => el?.classList.remove('flash'), 900);
  }

  // ───── using ─────

  /** Give the selection a saved style (or the style for new objects when nothing is selected). */
  applyStyle(it: LibItem) {
    const s = this.ed.store, ids = topLevelSelection(s);
    const st = clone(it.style!);
    if (!ids.length) { this.ed.currentStyle = st; this.ed.currentBoxes = { fill: DEFAULT_FIT_BOX, stroke: DEFAULT_FIT_BOX }; s.emit('change'); toast('Colors set for new objects'); return; }
    for (const id of ids.flatMap((id) => leaves(s, id))) s.update(id, { style: clone(st) }, true);
    s.emit('change'); s.commit(`Apply ${it.name}`); this.ed.requestRender();
  }
  /** Fill (or stroke) the selection with a saved color; with nothing selected, the color for new objects. */
  applyColor(it: LibItem, stroke: boolean) {
    const s = this.ed.store, ids = topLevelSelection(s), p = it.paint!;
    const key = stroke ? 'stroke' : 'fill';
    if (!ids.length) { this.ed.currentStyle = { ...this.ed.currentStyle, [key]: clone(p) }; s.emit('change'); toast(`${stroke ? 'Stroke' : 'Fill'} set for new objects`); return; }
    for (const id of ids.flatMap((id) => leaves(s, id))) s.update(id, { style: { [key]: clone(p) } } as unknown as Partial<VNode>, true);
    s.emit('change'); s.commit(`${stroke ? 'Stroke' : 'Fill'} ${it.name}`); this.ed.requestRender();
  }
  /** Give the selected text objects a saved text style; with none selected, new text gets it. */
  applyText(it: LibItem) {
    const s = this.ed.store, p = it.text!;
    const { fill, ...font } = p;
    const texts = topLevelSelection(s).flatMap((id) => [id, ...s.descendants(id)]).filter((id) => s.get(id)?.type === 'text');
    if (!texts.length) { Object.assign(TEXT_DEFAULTS, font); toast('Text style set for new text'); return; }
    for (const id of texts) s.update(id, { ...font, ...(fill ? { style: { fill: clone(fill) } } : {}) } as Partial<VNode>, true);
    s.emit('change'); s.commit(`Text style ${it.name}`); this.ed.requestRender();
  }

  /** Place an item: centered on a world point, or in the middle of the view; a plain copy unless a linked one is asked for. */
  place(it: LibItem, at?: { x: number; y: number }, linked = false) {
    const ed = this.ed, vp = ed.viewport, s = ed.store;
    const where = at ?? vp.toWorld({ x: vp.width / 2, y: vp.height / 2 });
    const created = linked ? [placeLinked(s, asSource(it), where)] : placeNodes(s, it.data, where);
    s.setSelection(created);
    s.commit(`Place ${it.name}`);
    ed.requestRender();
  }

  // ───── dragging items: onto the canvas (place), onto items and group headings (order, group) ─────
  private drag(el: HTMLElement, it: LibItem) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY;
      let ghost: HTMLElement | null = null;
      let mark: HTMLElement | null = null;
      const setMark = (m: HTMLElement | null, cls = 'drop') => { if (mark && mark !== m) mark.classList.remove('drop', 'drop-before', 'drop-after'); mark = m; m?.classList.add(cls); };
      /** What the pointer is over inside this panel: another tile of the same kind, a group heading or the Graphics heading. */
      type Spot = { tile: HTMLElement; other: LibItem } | { group: string | null; el: HTMLElement };
      const spot = (x: number, y: number): Spot | null => {
        const t = document.elementFromPoint(x, y) as HTMLElement | null;
        if (!t || !this.el.contains(t)) return null;
        const tile = t.closest<HTMLElement>('.lib-tile');
        if (tile && tile !== el) { const other = this.lib().items.find((x) => x.id === tile.dataset.id); if (other && kindOf(other) === kindOf(it)) return { tile, other }; }
        if (kindOf(it) === 'graphic') {
          const gh = t.closest<HTMLElement>('.lib-gh'); if (gh) return { group: gh.dataset.group!, el: gh };
          const sec = t.closest<HTMLElement>('.lib-sec[data-sec="graphic"]'); if (sec) return { group: null, el: sec };
        }
        return null;
      };
      const mv = (ev: PointerEvent) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
          ghost = h('div', { class: 'lib-ghost' }, it.thumb ? h('img', { src: it.thumb, alt: '' }) : (el.querySelector('.lib-style-sw')?.cloneNode(true) as HTMLElement | null));
          document.body.append(ghost); document.body.classList.add('lib-dragging');
        }
        ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`;
        const sp = spot(ev.clientX, ev.clientY);
        if (sp && 'tile' in sp) { const r = sp.tile.getBoundingClientRect(); const after = PREFS.libraryList ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2; setMark(null); setMark(sp.tile, after ? 'drop-after' : 'drop-before'); }
        else setMark(sp?.el ?? null);
        if (kindOf(it) === 'graphic') hoverObjectZone(ev.clientX, ev.clientY, 'libItem');
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true);
        if (!ghost) return;
        ghost.remove(); document.body.classList.remove('lib-dragging'); setMark(null);
        el.addEventListener('click', (c) => { c.stopImmediatePropagation(); }, { capture: true, once: true });
        if (kindOf(it) === 'graphic') hoverObjectZone(-1, -1, 'libItem');
        const sp = spot(ev.clientX, ev.clientY);
        if (sp) {
          if ('tile' in sp) {
            const r = sp.tile.getBoundingClientRect(), after = PREFS.libraryList ? ev.clientY > r.top + r.height / 2 : ev.clientX > r.left + r.width / 2;
            const items = this.lib().items, i = items.indexOf(sp.other);
            // After the target: before the item that follows it in the same kind and group (or the group's end).
            const next = after ? items.slice(i + 1).find((x) => kindOf(x) === kindOf(it) && (x.group ?? '') === (sp.other.group ?? '') && x !== it) : sp.other;
            reorderItem(this.current, it.id, next ? next.id : null, next ? undefined : (sp.other.group ?? null));
          } else reorderItem(this.current, it.id, null, sp.group);
          return;
        }
        if (kindOf(it) !== 'graphic') return;
        // Onto a drop zone (the Custom Pattern window): it takes the item.
        const zone = objectZoneAt(ev.clientX, ev.clientY);
        if (zone?.zone.libItem) { zone.zone.libItem(it); return; }
        const c = document.querySelector<HTMLCanvasElement>('canvas.vf-canvas');
        const r = c?.getBoundingClientRect();
        if (!c || !r || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom || !document.elementFromPoint(ev.clientX, ev.clientY)?.closest('canvas.vf-canvas')) return;
        this.place(it, this.ed.viewport.toWorld({ x: ev.clientX - r.left, y: ev.clientY - r.top }), ev.altKey);
      };
      window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
    });
  }

  // ───── files: library files in and out, SVG and pictures dropped on the panel ─────
  private exportLibrary() {
    const l = this.lib();
    download(libraryFileText(l.id), `${safeName(l.name)}${LIB_EXT}`, 'application/json');
    toast(`Exported ${l.name} (${l.items.length} items)`);
  }
  private async importFiles() {
    const files = await pickFile(`${LIB_EXT},.svg,image/svg+xml,image/png,image/jpeg,image/webp,image/gif`, true);
    await this.takeFiles(files);
  }
  private bindFileDrop() {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');
    this.el.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer!.dropEffect = 'copy'; this.el.classList.add('drop'); });
    this.el.addEventListener('dragleave', (e) => { if (!this.el.contains(e.relatedTarget as Node | null)) this.el.classList.remove('drop'); });
    this.el.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); e.stopPropagation(); this.el.classList.remove('drop');
      const t = (e.target as HTMLElement).closest<HTMLElement>('.lib-gh');
      void this.takeFiles(Array.from(e.dataTransfer!.files), t?.dataset.group);
    });
  }
  /** Library files become libraries; SVG and pictures become graphics in this library (in `group` when given). */
  async takeFiles(files: File[], group?: string) {
    let added = 0;
    for (const f of files) {
      const lower = f.name.toLowerCase();
      try {
        if (lower.endsWith(LIB_EXT)) { const l = importLibraryText(await f.text()); this.current = l.id; setPrefs({ library: l.id }); toast(`Imported library ${l.name} (${l.items.length} items)`); continue; }
        const it = lower.endsWith('.svg') || f.type === 'image/svg+xml' ? await svgItem(await f.text(), f.name.replace(/\.svg$/i, ''))
          : f.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(f.name) ? await pictureItem(f) : null;
        if (!it) { toast(`Not a library, SVG or picture file: ${f.name}`, 'error'); continue; }
        addItem(this.current, { ...it, ...(group ? { group } : {}) });
        added++;
      } catch (err) { console.error(err); toast(`Could not add ${f.name}: ${(err as Error).message}`, 'error'); }
    }
    if (added) toast(`${added} ${added === 1 ? 'item' : 'items'} added to ${this.lib().name}`);
  }
}

const EMPTY = () => ({ nodes: [], roots: [], assets: {} }) as NodeBundle;
const leaves = (s: Store, id: string): string[] => { const n = s.get(id); return n && (n.type === 'group' || n.type === 'layer') ? n.children.flatMap((c) => leaves(s, c)) : [id]; };

/** A picture (data URL or SVG) drawn into a ≤ 160 px PNG. */
async function thumbFromUrl(url: string): Promise<string> {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const w = img.naturalWidth || 160, hh = img.naturalHeight || 160, k = Math.min(1, 160 / Math.max(w, hh));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(hh * k));
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/png');
}
type NewItem = Omit<LibItem, 'id' | 'created'>;
/** An SVG file as a graphic (imported in a scratch document, as File › Import would). */
async function svgItem(text: string, name: string): Promise<NewItem> {
  const { importSVGInto } = await import('../../io/svg-import');
  const s = new Store();
  const gid = importSVGInto(s, text, name);
  if (!gid) throw new Error('nothing to import');
  const b = selectionBounds(s, [gid]);
  let thumb = '';
  try { thumb = await thumbFromUrl(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`); } catch { /* no picture */ }
  return { name, thumb, w: b?.w ?? 0, h: b?.h ?? 0, data: captureNodes(s, [gid]), ver: 1 };
}
/** A picture file as a graphic (one image object at its own size). */
async function pictureItem(f: File): Promise<NewItem> {
  const url = await readAsDataURL(f);
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const s = new Store(), asset = uid('a');
  s.doc.assets[asset] = url;
  const name = f.name.replace(/\.[a-z0-9]+$/i, '');
  const node = createNode({ type: 'image', name, w: img.naturalWidth, h: img.naturalHeight, asset });
  node.transform = { ...node.transform, pivotX: img.naturalWidth / 2, pivotY: img.naturalHeight / 2 };
  s.insert(node, s.insertionParent());
  let thumb = '';
  try { thumb = await thumbFromUrl(url); } catch { /* none */ }
  return { name, thumb, w: img.naturalWidth, h: img.naturalHeight, data: captureNodes(s, [node.id]), ver: 1 };
}

/** True when a screen point is over a Libraries panel (objects dragged from the canvas can be dropped there). */
export const overLibrary = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.lib-panel') as HTMLElement | null;
export { linkedGroupOf };

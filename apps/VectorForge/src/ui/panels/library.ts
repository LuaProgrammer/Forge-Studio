// Libraries panel (Illustrator's / VectorCraft's presets): save objects or groups once and drop them into any
// document later. Add with the + button, right-click › Save to Library, or by dragging objects from the canvas onto
// the panel. Drag an item onto the canvas to place it there (double-click places it in the middle of the view).
import type { Editor } from '../../core/editor';
import { captureNodes, placeNodes } from '../../core/placement';
import { selectionBounds } from '../../core/geometry/compute';
import { DEFAULT_FIT_BOX } from '../../core/paint/refit';
import { topLevelSelection } from '../../core/commands';
import { addItem, addLibrary, deleteLibrary, libraries, libraryById, loadLibraries, moveItem, onLibraries, removeItem, renameItem, renameLibrary, type LibItem } from '../../io/library';
import { Dropdown } from '../components/dropdown';
import { contextMenu } from '../ctxmenu';
import { askText, askYesNo } from '../dialogs';
import { h, svgIcon, toast } from '../dom';
import { searchField } from '../fields';
import { ICONS } from '../icons';
import { PREFS, setPrefs } from '../prefs';
import { paintPreview } from '../../core/renderer/paint';
import { hoverObjectZone, objectZoneAt } from '../objdrop';

export class LibraryPanel {
  readonly el: HTMLDivElement;
  private current = PREFS.library ?? 'my';
  private query = '';
  private list: HTMLElement;
  private picker: HTMLElement;

  constructor(private ed: Editor) {
    this.picker = h('div', { class: 'lib-pick' });
    const gridBtn = h('button', { class: 'icon-btn small', title: 'Thumbnails' }, svgIcon(ICONS.grid, 14));
    const listBtn = h('button', { class: 'icon-btn small', title: 'List' }, svgIcon(ICONS.menu, 14));
    const view = () => { gridBtn.classList.toggle('active', PREFS.libraryList !== true); listBtn.classList.toggle('active', PREFS.libraryList === true); };
    gridBtn.onclick = () => { setPrefs({ libraryList: false }); view(); this.fill(); };
    listBtn.onclick = () => { setPrefs({ libraryList: true }); view(); this.fill(); };
    view();
    this.list = h('div', { class: 'lib-list' });
    const add = h('button', { class: 'icon-btn small', title: 'Add the selection to this library' }, svgIcon(ICONS.plus, 14));
    add.onclick = () => void this.addSelection();
    const addStyle = h('button', { class: 'icon-btn small', title: 'Save the selection’s style (fill, stroke, width, opacity, effects) as a preset' }, svgIcon(ICONS.paintSolid, 14));
    addStyle.onclick = () => this.addStyle();
    const place = h('button', { class: 'icon-btn small', title: 'Place the selected item (or double-click one)' }, svgIcon(ICONS.download, 14));
    place.onclick = () => { const it = this.lib().items[0]; if (it) this.place(it); };
    this.el = h('div', { class: 'panel-body lib-panel' },
      h('div', { class: 'row lib-top' }, this.picker, listBtn, gridBtn),
      searchField('Search', (q) => { this.query = q.trim().toLowerCase(); this.fill(); }, 'lib-search'),
      this.list,
      h('div', { class: 'row lib-foot' }, h('span', { class: 'hint' }, 'Drag objects here, or items onto the canvas'), h('span', { class: 'spacer' }), addStyle, add));
    void place;
    onLibraries(() => { this.drawPicker(); this.fill(); });
    void loadLibraries();
    this.drawPicker();
    this.fill();
  }

  private lib() { return libraryById(this.current); }

  private drawPicker() {
    const opts = [...libraries().map((l) => ({ value: l.id, label: l.name, note: String(l.items.length) })), { value: '+new', label: 'New library…', icon: 'plus' as const }];
    if (!libraries().some((l) => l.id === this.current)) this.current = libraries()[0].id;
    const dd = new Dropdown({ options: opts, value: this.current, editable: false, cls: 'lib-dd', title: 'Library', onChange: (v) => {
      if (v === '+new') { dd.value = this.current; askText('New library', 'Name', `Library ${libraries().length + 1}`, (n) => { this.current = addLibrary(n).id; setPrefs({ library: this.current }); }); return; }
      this.current = v; setPrefs({ library: v }); this.fill();
    } });
    dd.el.oncontextmenu = (e) => {
      e.preventDefault();
      const l = this.lib();
      contextMenu(e.clientX, e.clientY, [{ head: l.name },
        { label: 'Rename library…', icon: 'edit', run: () => askText('Rename library', 'Name', l.name, (n) => renameLibrary(l.id, n)) },
        { label: 'Delete library', icon: 'trash', disabled: libraries().length <= 1, run: () => askYesNo('Delete library', `Delete “${l.name}” and its ${l.items.length} items?`, 'Delete', () => deleteLibrary(l.id)) }]);
    };
    this.picker.replaceChildren(dd.el);
  }

  /** Redraw the items (grid of thumbnails, or a list with names). */
  fill() {
    const all = this.lib().items.filter((it) => !this.query || it.name.toLowerCase().includes(this.query));
    const styles = all.filter((it) => it.kind === 'style' && it.style);
    const items = all.filter((it) => it.kind !== 'style');
    const asList = PREFS.libraryList === true;
    const styleTiles = styles.map((it) => {
      const st = it.style!;
      const sw = h('span', { class: 'lib-style-sw' });
      sw.style.background = st.fill.type === 'none' ? 'transparent' : paintPreview(st.fill);
      sw.style.boxShadow = st.stroke.type === 'none' || st.strokeWidth <= 0 ? 'inset 0 0 0 1px var(--line)' : `inset 0 0 0 ${Math.min(5, Math.max(1.5, st.strokeWidth))}px ${st.stroke.type === 'solid' ? st.stroke.color : '#888'}`;
      sw.style.opacity = String(Math.max(0.25, st.opacity));
      const t = h('button', { class: 'lib-style', title: `${it.name}\nClick: apply to the selection · right-click: more` }, sw, asList ? h('span', { class: 'lib-name' }, it.name) : null);
      t.onclick = () => this.applyStyle(it);
      t.oncontextmenu = (e) => { e.preventDefault(); this.itemMenu(it, e.clientX, e.clientY); };
      return t;
    });
    const tiles = items.map((it) => {
      const t = h('button', { class: 'lib-item', title: `${it.name}\nDrag onto the canvas · double-click: place in the middle · right-click: more` },
        h('span', { class: 'lib-thumb' }, it.thumb ? h('img', { src: it.thumb, alt: '', draggable: 'false' }) : null),
        asList ? h('span', { class: 'lib-name' }, it.name) : null, asList ? h('span', { class: 'lib-size' }, `${Math.round(it.w)} × ${Math.round(it.h)}`) : null);
      t.ondblclick = () => this.place(it);
      t.oncontextmenu = (e) => { e.preventDefault(); this.itemMenu(it, e.clientX, e.clientY); };
      this.dragOut(t, it);
      return t;
    });
    this.list.replaceChildren(
      h('div', { class: 'lib-sec' }, `Styles${styles.length ? ` (${styles.length})` : ''}`),
      styleTiles.length ? h('div', { class: asList ? 'lib-rows' : 'lib-styles' }, ...styleTiles) : h('p', { class: 'hint lib-empty' }, 'Select an object and press the paint button below to keep its style.'),
      h('div', { class: 'lib-sec' }, `Graphics${items.length ? ` (${items.length})` : ''}`),
      tiles.length ? h('div', { class: asList ? 'lib-rows' : 'lib-grid' }, ...tiles)
        : h('p', { class: 'hint lib-empty' }, this.query ? 'Nothing matches.' : 'Empty. Drag objects from the canvas here, press +, or right-click objects › Save to Library.'));
  }

  private itemMenu(it: LibItem, x: number, y: number) {
    const others = libraries().filter((l) => l.id !== this.current);
    contextMenu(x, y, [{ head: it.name },
      it.kind === 'style' ? { label: 'Apply to selection', icon: 'paintSolid', run: () => this.applyStyle(it) } : { label: 'Place', icon: 'download', run: () => this.place(it) },
      { label: 'Rename…', icon: 'edit', run: () => askText('Rename', 'Name', it.name, (n) => renameItem(this.current, it.id, n)) },
      ...(others.length ? [{ label: 'Move to', icon: 'folder' as const, sub: others.map((l) => ({ label: l.name, run: () => moveItem(this.current, it.id, l.id) })) }] : []),
      null,
      { label: 'Delete', icon: 'trash', run: () => removeItem(this.current, it.id) }]);
  }

  /** Keep the first selected object's style as a preset. */
  addStyle() {
    const s = this.ed.store, id = topLevelSelection(s)[0];
    const n = id ? s.get(id) : null;
    if (!n) { toast('Select an object first, then save its style'); return; }
    const style = JSON.parse(JSON.stringify(n.style));
    addItem(this.current, { name: `${n.name} style`, thumb: '', w: 0, h: 0, data: { nodes: [], roots: [] } as unknown as LibItem['data'], kind: 'style', style });
    toast(`Style saved to ${this.lib().name}`);
  }
  /** Give the selection a saved style (or the style for new objects when nothing is selected). */
  applyStyle(it: LibItem) {
    const s = this.ed.store, ids = topLevelSelection(s);
    const st = JSON.parse(JSON.stringify(it.style)) as NonNullable<LibItem['style']>;
    if (!ids.length) { this.ed.currentStyle = st; this.ed.currentBoxes = { fill: DEFAULT_FIT_BOX, stroke: DEFAULT_FIT_BOX }; s.emit('change'); toast('Colors set for new objects'); return; }
    const leaves = (id: string): string[] => { const n = s.get(id); return n && (n.type === 'group' || n.type === 'layer') ? n.children.flatMap(leaves) : [id]; };
    for (const id of ids.flatMap(leaves)) s.update(id, { style: JSON.parse(JSON.stringify(st)) }, true);
    s.emit('change');
    s.commit(`Apply ${it.name}`);
    this.ed.requestRender();
  }

  /** Save the selected objects as one item (with a thumbnail). */
  async addSelection(name?: string) {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (!ids.length) { toast('Select objects first, then add them to the library'); return; }
    const b = selectionBounds(s, ids);
    let thumb = '';
    try {
      const { rasterize } = await import('../../io/png-export');
      const out = rasterize(this.ed, { ids, scale: Math.min(4, 160 / Math.max(b?.w ?? 1, b?.h ?? 1, 1)), bleed: false, background: false });
      thumb = out ? out.canvas.toDataURL('image/png') : '';
    } catch { /* no picture */ }
    const first = s.get(ids[0])!;
    addItem(this.current, { name: name ?? (ids.length === 1 ? first.name : `${first.name} + ${ids.length - 1}`), thumb, w: b?.w ?? 0, h: b?.h ?? 0, data: captureNodes(s, ids) });
    toast(`Added to ${this.lib().name}`);
  }

  /** Place an item: centered on a world point, or in the middle of the view. */
  place(it: LibItem, at?: { x: number; y: number }) {
    const ed = this.ed, vp = ed.viewport;
    const created = placeNodes(ed.store, it.data, at ?? vp.toWorld({ x: vp.width / 2, y: vp.height / 2 }));
    ed.store.setSelection(created);
    ed.store.commit(`Place ${it.name}`);
    ed.requestRender();
  }

  /** Drag an item out onto the canvas (a picture follows the pointer). A press without moving is a click. */
  private dragOut(el: HTMLElement, it: LibItem) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX, y0 = e.clientY;
      let ghost: HTMLElement | null = null;
      const mv = (ev: PointerEvent) => {
        if (!ghost) {
          if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
          ghost = h('div', { class: 'lib-ghost' }, it.thumb ? h('img', { src: it.thumb, alt: '' }) : null);
          document.body.append(ghost); document.body.classList.add('lib-dragging');
        }
        ghost.style.left = `${ev.clientX}px`; ghost.style.top = `${ev.clientY}px`;
        hoverObjectZone(ev.clientX, ev.clientY, 'libItem');
      };
      const up = (ev: PointerEvent) => {
        window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true);
        if (!ghost) return;
        ghost.remove(); document.body.classList.remove('lib-dragging');
        el.addEventListener('click', (c) => { c.stopImmediatePropagation(); }, { capture: true, once: true });
        hoverObjectZone(-1, -1, 'libItem');
        // Onto a drop zone (the Custom Pattern window): it takes the item.
        const zone = objectZoneAt(ev.clientX, ev.clientY);
        if (zone?.zone.libItem) { zone.zone.libItem(it); return; }
        const c = document.querySelector<HTMLCanvasElement>('canvas.vf-canvas');
        const r = c?.getBoundingClientRect();
        if (!c || !r || ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom || !document.elementFromPoint(ev.clientX, ev.clientY)?.closest('canvas.vf-canvas')) return;
        this.place(it, this.ed.viewport.toWorld({ x: ev.clientX - r.left, y: ev.clientY - r.top }));
      };
      window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
    });
  }
}

/** True when a screen point is over a Libraries panel (objects dragged from the canvas can be dropped there). */
export const overLibrary = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.lib-panel') as HTMLElement | null;

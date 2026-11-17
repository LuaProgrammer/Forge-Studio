import type { Editor } from '../core/editor';
import { selectionBounds } from '../core/geometry/compute';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { commandChooser, PROP_ITEMS } from './cmdchooser';
import { evalMath } from './mathfield';
import { resizeSelection, selectionSize } from './controlbar';
import { translateWorld } from '../core/commands';
import { deg360, fromUnit, toUnit, type Unit } from '../core/units';
import { PREFS, setPrefs, type TaskbarPrefs } from './prefs';

/** Everything that can be pinned on the task bar: an action id and its icon. */
export const TASK_ITEMS: { id: string; icon: IconName; short?: string }[] = [
  { id: 'path.union', icon: 'union' }, { id: 'path.difference', icon: 'subtract' }, { id: 'path.intersection', icon: 'intersect' },
  { id: 'path.exclusion', icon: 'exclude' }, { id: 'path.division', icon: 'division' }, { id: 'path.cutPath', icon: 'cutPath' },
  { id: 'path.combine', icon: 'combine' }, { id: 'path.breakApart', icon: 'breakApart' }, { id: 'path.splitPath', icon: 'splitPath' },
  { id: 'path.fracture', icon: 'fracture' }, { id: 'path.flatten', icon: 'flatten' },
  { id: 'path.toPath', icon: 'toPath' }, { id: 'path.strokeToPath', icon: 'strokeToPath' },
  { id: 'path.inset', icon: 'inset' }, { id: 'path.outset', icon: 'outset' }, { id: 'path.simplify', icon: 'simplify' }, { id: 'path.reverse', icon: 'reverse' },
  { id: 'object.group', icon: 'group' }, { id: 'object.ungroup', icon: 'group', short: 'Ungroup' },
  { id: 'edit.duplicate', icon: 'duplicate' }, { id: 'object.lock', icon: 'lock' }, { id: 'object.hide', icon: 'eyeOff' }, { id: 'edit.delete', icon: 'trash' },
  { id: 'object.flipH', icon: 'flipH' }, { id: 'object.flipV', icon: 'flipV' }, { id: 'object.rot90CW', icon: 'rotateT' },
  { id: 'object.top', icon: 'alignT', short: 'To front' }, { id: 'object.bottom', icon: 'alignB', short: 'To back' },
  { id: 'ext.radial', icon: 'radial' }, { id: 'tool.builder', icon: 'builder' },
  { id: 'align.left', icon: 'alignL' }, { id: 'align.hcenter', icon: 'alignHC' }, { id: 'align.right', icon: 'alignR' },
  { id: 'align.top', icon: 'alignT' }, { id: 'align.vcenter', icon: 'alignVC' }, { id: 'align.bottom', icon: 'alignB' },
];
export const TASK_DEFAULT = ['path.union', 'path.difference', 'path.intersection', 'path.exclusion', 'path.division', 'path.combine', 'path.breakApart', 'object.group', 'edit.duplicate', 'object.lock'];

const prefs = (): TaskbarPrefs => ({ items: TASK_DEFAULT, rows: 1, offset: null, ...(PREFS.taskbar ?? {}) });

/**
 * Contextual task bar (Illustrator / Photoshop): floats just under the selection with the commands you pinned.
 * Drag its grip to park it somewhere else (it stays there); ⋯ pins and orders items, switches to two rows,
 * resets its position or hides it.
 */
export class TaskBar {
  readonly el: HTMLDivElement;
  enabled = true;
  private menu: HTMLElement | null = null;

  constructor(private ed: Editor, private keys: Keymap, private host: HTMLElement) {
    this.el = h('div', { class: 'taskbar', hidden: true });
    host.append(this.el);
    const re = () => { this.build(); this.place(); };
    ed.store.on('selection', re);
    ed.store.on('tool', re);
    ed.store.on('load', re);
    document.addEventListener('pointerdown', (e) => { if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu(); }, true);
    this.build();
  }

  private label(id: string) { const it = TASK_ITEMS.find((x) => x.id === id); return it?.short ?? PROP_ITEMS.find((x) => x.id === id)?.label ?? this.keys.actions.get(id)?.label ?? id; }
  /** Menu icons by command (set by the app), so any command can be pinned. */
  icons: Record<string, IconName> = {};
  private iconOf(id: string): IconName { return TASK_ITEMS.find((x) => x.id === id)?.icon ?? PROP_ITEMS.find((x) => x.id === id)?.icon ?? this.icons[id] ?? 'select'; }
  /** Cells an item takes across: property fields are three wide. */
  private span(id: string) { return id.startsWith('prop:') ? 3 : 1; }
  private valid(id: string) { return id.startsWith('prop:') ? PROP_ITEMS.some((x) => x.id === id) : this.keys.actions.has(id); }

  /** Editing the layout: drag icons to any cell, like a phone's home screen. */
  private editing = false;

  /** Every item (and the ⋯ button) gets a cell: saved ones first, the rest fill the first free cells. */
  private layout(ids: string[]): Map<string, [number, number]> {
    const p = prefs(), saved = p.cells ?? {};
    const out = new Map<string, [number, number]>(), used = new Set<string>();
    const all = [...ids, 'more'];
    const free = (id: string, x: number, y: number) => { for (let k = 0; k < this.span(id); k++) if (used.has(`${x + k},${y}`)) return false; return true; };
    const take = (id: string, x: number, y: number) => { out.set(id, [x, y]); for (let k = 0; k < this.span(id); k++) used.add(`${x + k},${y}`); };
    for (const id of all) { const c = saved[id]; if (c && free(id, c[0], c[1])) take(id, c[0], c[1]); }
    const widths = all.reduce((a, id) => a + this.span(id), 0);
    const cols = Math.max(3, p.cells ? Math.max(0, ...[...out].map(([k, c]) => c[0] + this.span(k) - 1)) + 1 : p.rows === 2 ? Math.ceil(widths / 2) : widths);
    for (const id of all) {
      if (out.has(id)) continue;
      let i = 0;
      while (!(i % cols + this.span(id) <= cols && free(id, i % cols, Math.floor(i / cols)))) i++;
      take(id, i % cols, Math.floor(i / cols));
    }
    // Drop empty rows and columns so the bar stays compact.
    const xs = [...new Set([...used].map((k) => +k.split(',')[0]))].sort((a, b) => a - b);
    const ys = [...new Set([...used].map((k) => +k.split(',')[1]))].sort((a, b) => a - b);
    for (const [k, c] of out) out.set(k, [xs.indexOf(c[0]), ys.indexOf(c[1])]);
    return out;
  }

  build() {
    const p = prefs();
    const items = p.items.filter((id) => this.valid(id));
    const grip = h('div', { class: 'tb-grip', title: 'Drag to move the bar' }, svgIcon(ICONS.grip, 12));
    grip.onpointerdown = (e) => this.drag(e);
    const cells = this.layout(items);
    const pad = this.editing ? 1 : 0; // a ring of empty cells to drop into while editing
    const btns = items.map((id) => {
      if (id.startsWith('prop:')) return this.propField(id);
      const a = this.keys.actions.get(id)!;
      const k = this.keys.label(id);
      const b = h('button', { class: 'tb-item', title: `${this.label(id)}${k ? ` (${k})` : ''}` }, svgIcon(ICONS[this.iconOf(id)], 18));
      b.onclick = () => { if (this.editing) return; this.keys.run(id); this.refreshEnabled(); };
      (b as HTMLButtonElement & { _act?: typeof a })._act = a;
      b.dataset.id = id;
      return b;
    });
    const more = h('button', { class: 'tb-item tb-more', title: 'More options' }, svgIcon(ICONS.more, 18));
    more.dataset.id = 'more';
    more.onclick = (e) => { e.stopPropagation(); if (!this.editing) this.moreMenu(more); };
    const cols = Math.max(...[...cells].map(([k, c]) => c[0] + this.span(k))) + pad * 2;
    const rows = Math.max(...[...cells.values()].map((c) => c[1])) + 1 + pad * 2;
    const grid = h('div', { class: 'tb-items', style: { gridTemplateColumns: `repeat(${cols}, 30px)`, gridTemplateRows: `repeat(${rows}, 28px)` } });
    if (this.editing) for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) grid.append(h('div', { class: 'tb-slot', style: { gridColumn: String(x + 1), gridRow: String(y + 1) } }));
    for (const b of [...btns, more]) {
      const c = cells.get(b.dataset.id!)!;
      b.style.gridColumn = `${c[0] + 1 + pad} / span ${this.span(b.dataset.id!)}`; b.style.gridRow = String(c[1] + 1 + pad);
      if (this.editing) b.onpointerdown = (e) => this.moveIcon(e, b, grid, cells, pad);
      grid.append(b);
    }
    this.el.classList.toggle('editing', this.editing);
    if (this.editing) {
      const done = h('button', { class: 'btn small primary tb-done', title: 'Finish arranging' }, 'Done');
      done.onclick = () => this.setEditing(false);
      this.el.replaceChildren(grip, grid, done);
    } else this.el.replaceChildren(grip, grid);
    this.refreshEnabled();
  }

  setEditing(on: boolean) {
    this.editing = on;
    if (on) {
      const stop = (e: PointerEvent) => { if (!this.el.contains(e.target as Node)) { document.removeEventListener('pointerdown', stop, true); this.setEditing(false); } };
      setTimeout(() => document.addEventListener('pointerdown', stop, true));
    }
    this.build(); this.place();
  }

  /** Drag one icon to a cell; dropping on another icon swaps them. Saved as cells, so any shape works. */
  private moveIcon(e: PointerEvent, b: HTMLElement, grid: HTMLElement, cells: Map<string, [number, number]>, pad: number) {
    if (e.button !== 0) return;
    e.preventDefault();
    const id = b.dataset.id!, x0 = e.clientX, y0 = e.clientY;
    b.setPointerCapture(e.pointerId);
    b.classList.add('lifted');
    const cellAt = (x: number, y: number): [number, number] => {
      const r = grid.getBoundingClientRect();
      return [Math.floor((x - r.left) / 32) - pad, Math.floor((y - r.top) / 30) - pad];
    };
    let hot: HTMLElement | null = null;
    b.onpointermove = (ev) => {
      b.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      const [cx, cy] = cellAt(ev.clientX, ev.clientY);
      hot?.classList.remove('hot');
      hot = [...grid.querySelectorAll<HTMLElement>('.tb-slot')].find((sl) => +sl.style.gridColumn - 1 - pad === cx && +sl.style.gridRow - 1 - pad === cy) ?? null;
      hot?.classList.add('hot');
    };
    b.onpointerup = (ev) => {
      b.onpointermove = b.onpointerup = null;
      b.classList.remove('lifted'); b.style.transform = '';
      const [cx, cy] = cellAt(ev.clientX, ev.clientY);
      const from = cells.get(id)!;
      if (cx === from[0] && cy === from[1]) { this.build(); return; }
      // Whatever the dropped item now covers swaps into its old place (layout() sorts out any leftover overlap).
      const w = this.span(id);
      for (const [k, c] of [...cells]) if (k !== id && c[1] === cy && c[0] < cx + w && cx < c[0] + this.span(k)) cells.set(k, [from[0], from[1]]);
      cells.set(id, [cx, cy]);
      const mx = Math.min(...[...cells.values()].map((c) => c[0])), my = Math.min(...[...cells.values()].map((c) => c[1]));
      const out: Record<string, [number, number]> = {};
      for (const [k, c] of cells) out[k] = [c[0] - mx, c[1] - my];
      setPrefs({ taskbar: { ...prefs(), cells: out } });
      this.build(); this.place();
    };
  }

  private refreshEnabled() {
    this.el.querySelectorAll<HTMLButtonElement>('.tb-item').forEach((b) => {
      const a = (b as HTMLButtonElement & { _act?: { enabled?: () => boolean } })._act;
      b.classList.toggle('disabled', !!a?.enabled && !a.enabled());
    });
  }

  /** Called after every canvas render: follow the selection, hide while dragging. */
  place() {
    const ed = this.ed, s = ed.store;
    const b = selectionBounds(s);
    const show = this.enabled && !!b && s.selection.length > 0 && (ed.tool?.id === 'select' || ed.tool?.id === 'direct') && !ed.tool.busy?.();
    this.el.hidden = !show;
    if (!show || !b) return;
    const p = prefs();
    const W = this.host.clientWidth, H = this.host.clientHeight;
    const w = this.el.offsetWidth, hh = this.el.offsetHeight;
    let x: number, y: number;
    if (p.offset) { x = p.offset.x; y = p.offset.y; }
    else {
      const vp = ed.viewport;
      const a = vp.toScreen({ x: b.x, y: b.y }), c = vp.toScreen({ x: b.x + b.w, y: b.y + b.h });
      x = (a.x + c.x) / 2 - w / 2;
      y = c.y + 46; // below the handles and the size label
      if (y + hh > H - 8) y = a.y - hh - 14; // no room below: go above
    }
    x = Math.max(6, Math.min(W - w - 6, x));
    y = Math.max(24, Math.min(H - hh - 6, y));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.refreshEnabled();
    this.el.querySelectorAll<HTMLInputElement & { _sync?: () => void }>('.tb-prop input').forEach((i) => i._sync?.());
  }

  private drag(e: PointerEvent) {
    e.preventDefault();
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(this.el.style.transform);
    const x0 = m ? +m[1] : 0, y0 = m ? +m[2] : 0, px = e.clientX, py = e.clientY;
    let off = { x: x0, y: y0 };
    const mv = (ev: PointerEvent) => {
      off = { x: x0 + ev.clientX - px, y: y0 + ev.clientY - py };
      setPrefs({ taskbar: { ...prefs(), offset: off } });
      this.place();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  private moreMenu(anchor: HTMLElement) {
    this.closeMenu();
    const p = prefs();
    const item = (label: string, run: () => void, check?: boolean) => h('button', { class: `menu-item${check !== undefined ? ' checkable' : ''}${check ? ' checked' : ''}`, onclick: () => { this.closeMenu(); run(); } }, h('span', {}, label));
    const m = h('div', { class: 'ctx-menu' },
      item('Arrange icons', () => this.setEditing(true)),
      item('Pin items…', () => this.customize()),
      item('One row', () => { setPrefs({ taskbar: { ...p, rows: 1, cells: undefined } }); this.build(); this.place(); }, !p.cells && p.rows !== 2),
      item('Two rows', () => { setPrefs({ taskbar: { ...p, rows: 2, cells: undefined } }); this.build(); this.place(); }, !p.cells && p.rows === 2),
      h('div', { class: 'menu-sep' }),
      item('Reset bar position', () => { setPrefs({ taskbar: { ...p, offset: null } }); this.place(); }),
      item('Reset items', () => { setPrefs({ taskbar: { ...p, items: [...TASK_DEFAULT], cells: undefined } }); this.build(); this.place(); }),
      h('div', { class: 'menu-sep' }),
      item('Hide bar', () => this.onHide()));
    document.body.append(m);
    const r = anchor.getBoundingClientRect(), mr = m.getBoundingClientRect();
    m.style.left = `${Math.min(r.left, window.innerWidth - mr.width - 4)}px`;
    m.style.top = `${r.bottom + mr.height + 4 > window.innerHeight ? r.top - mr.height - 4 : r.bottom + 4}px`;
    this.menu = m;
  }
  private closeMenu() { this.menu?.remove(); this.menu = null; }
  onHide: () => void = () => {};

  /** Pick which commands and properties sit on the bar (any command in the app). */
  customize() {
    commandChooser('Contextual Task Bar', this.keys, this.icons, prefs().items, (ids) => { setPrefs({ taskbar: { ...prefs(), items: ids } }); this.build(); this.place(); }, true);
  }

  /** A live property field (X, Y, W, H, rotation, opacity, stroke width) for the selection. */
  private propField(id: string): HTMLElement {
    const s = this.ed.store, ids = () => s.selection.filter((x) => s.get(x));
    const it = PROP_ITEMS.find((x) => x.id === id)!;
    const wb = () => selectionBounds(s, ids()) ?? { x: 0, y: 0, w: 0, h: 0 };
    const one = () => (ids().length === 1 ? s.get(ids()[0])! : null);
    const unit = () => (this.ed.unit ?? 'px') as Unit;
    const get = (): number => {
      switch (id) {
        case 'prop:x': return toUnit(wb().x, unit());
        case 'prop:y': return toUnit(wb().y, unit());
        case 'prop:w': return toUnit(selectionSize(s, ids(), 'w'), unit());
        case 'prop:h': return toUnit(selectionSize(s, ids(), 'h'), unit());
        case 'prop:rot': return deg360(-(one()?.transform.rotation ?? 0));
        case 'prop:opacity': return Math.round((s.get(ids()[0])?.style.opacity ?? 1) * 100);
        default: return (s.get(ids()[0])?.style.strokeWidth ?? 0);
      }
    };
    const set = (v: number) => {
      const sel = ids();
      if (!sel.length) return;
      if (id === 'prop:x' || id === 'prop:y') { const b = wb(), d = fromUnit(v, unit()) - (id === 'prop:x' ? b.x : b.y); for (const x of sel) translateWorld(s, x, id === 'prop:x' ? d : 0, id === 'prop:y' ? d : 0); s.emit('change'); s.commit('Move'); }
      else if (id === 'prop:w' || id === 'prop:h') { resizeSelection(s, sel, id === 'prop:w' ? 'w' : 'h', fromUnit(v, unit()), false); s.commit('Resize'); }
      else if (id === 'prop:rot') { const n = one(); if (n) { s.update(n.id, { transform: { ...n.transform, rotation: -deg360(v) } }); s.commit('Rotate'); } }
      else if (id === 'prop:opacity') { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, opacity: Math.max(0, Math.min(100, v)) / 100 } }); s.commit('Opacity'); }
      else { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, strokeWidth: Math.max(0, v) } }); s.commit('Stroke width'); }
    };
    const short: Record<string, string> = { 'prop:x': 'X', 'prop:y': 'Y', 'prop:w': 'W', 'prop:h': 'H', 'prop:rot': '∠', 'prop:opacity': 'α', 'prop:stroke': '≡' };
    const inp = h('input', { type: 'number', value: String(Math.round(get() * 100) / 100), step: id === 'prop:opacity' ? '5' : '1', title: it.label });
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); };
    inp.onchange = () => { const v = evalMath(inp.value); if (v !== null) set(v); inp.value = String(Math.round(get() * 100) / 100); };
    (inp as HTMLInputElement & { _sync?: () => void })._sync = () => { if (document.activeElement !== inp) inp.value = String(Math.round(get() * 100) / 100); };
    const wrap = h('label', { class: 'tb-prop', title: it.label }, h('span', {}, short[id] ?? ''), inp);
    wrap.dataset.id = id;
    return wrap;
  }
}

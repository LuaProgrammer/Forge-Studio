import { NumberBox } from '@forge/controls/numbox';
import { rememberStrokeWidth } from './widgets';
import type { PropKey } from './components/props';
import type { Editor } from '../core/editor';
import { paintOverflow, selectionBounds } from '@forge/drawing/geometry/compute';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import type { Keymap } from './keymap';
import { commandChooser, PROP_ITEMS } from './cmdchooser';
import { resizeSelection, scaleRules, selectionSize } from './controlbar';
import { translateWorld } from '@forge/drawing/commands';
import { deg360, fromUnit, toUnit, type Unit } from '@forge/drawing/units';
import { PREFS, setPrefs, type TaskbarPrefs } from './prefs';
import { contextMenu } from './ctxmenu';
import type { VNode } from '@forge/drawing/model/types';
import { editorPaintHost } from './components/painthost';
import { openColorPopup } from './components/colorpopup';
import { paintPreview } from '@forge/drawing/renderer/paint';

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
  // VectorCraft's contextual bar and more: edit, offset, recolor, clip / mask, clipboard, order, symbols, export.
  { id: 'tool.direct', icon: 'direct', short: 'Edit Path' }, { id: 'path.offset', icon: 'outset', short: 'Offset Path' }, { id: 'path.expandCorners', icon: 'sharpCorners' },
  { id: 'ext.dynamicOffset', icon: 'outset', short: 'Dynamic offset' }, { id: 'edit.recolor', icon: 'swatches', short: 'Recolor' },
  { id: 'object.clipSet', icon: 'clipMask', short: 'Clip' }, { id: 'object.clipRelease', icon: 'clipMask', short: 'Release clip' }, { id: 'object.maskSet', icon: 'clipMask', short: 'Mask' },
  { id: 'edit.copy', icon: 'copy' }, { id: 'edit.cut', icon: 'cut' }, { id: 'edit.paste', icon: 'paste' }, { id: 'edit.pasteStyle', icon: 'paste', short: 'Paste style' },
  { id: 'edit.clone', icon: 'clone' }, { id: 'object.raise', icon: 'raise' }, { id: 'object.lower', icon: 'lower' },
  { id: 'object.rot90CCW', icon: 'rotCCW' }, { id: 'object.rotCW', icon: 'rotCW' }, { id: 'object.rotCCW', icon: 'rotCCW' },
  { id: 'object.toSymbol', icon: 'symbols' }, { id: 'object.saveToLibrary', icon: 'library', short: 'To library' }, { id: 'object.arrange', icon: 'arrange' },
  { id: 'select.sameFill', icon: 'swatches', short: 'Same fill' }, { id: 'select.sameType', icon: 'select', short: 'Same type' },
  { id: 'view.zoomSelection', icon: 'zoomSel' }, { id: 'file.exportPNG', icon: 'exportI', short: 'Export PNG' }, { id: 'file.exportSVG', icon: 'exportI', short: 'Export SVG' },
  { id: 'ext.iconBoxes', icon: 'iconBox' }, { id: 'path.textOnPath', icon: 'textPath' }, { id: 'object.blendMake', icon: 'blend' },
];
/** Property fields that are on the bar out of the box (fill, stroke, opacity and the corners live here, not up top). */
export const TASK_PROPS = ['prop:fill', 'prop:strokeColor', 'prop:opacity', 'prop:stroke', 'prop:corners'];
export const TASK_DEFAULT = ['path.union', 'path.difference', 'path.intersection', 'path.exclusion', 'path.division', 'path.combine', 'path.breakApart', 'object.group', 'edit.duplicate', 'object.lock', ...TASK_PROPS];

const prefs = (): TaskbarPrefs => {
  const p: TaskbarPrefs = { items: TASK_DEFAULT, rows: 2, offset: null, ...(PREFS.taskbar ?? {}) };
  // A bar saved before the property fields existed gets them once (the user can unpin them again).
  if (PREFS.taskbar && !PREFS.taskbar.v2) {
    const items = [...p.items, ...TASK_PROPS.filter((id) => !p.items.includes(id))];
    setPrefs({ taskbar: { ...p, items, rows: 2, cells: undefined, v2: true } });
    return { ...p, items, rows: 2, cells: undefined, v2: true };
  }
  return p;
};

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
  /** Cells an item takes across: color swatches one, the four corner boxes eight, other property fields three. */
  private span(id: string) { return id === 'prop:fill' || id === 'prop:strokeColor' ? 1 : id === 'prop:corners' ? 8 : id.startsWith('prop:') ? 3 : 1; }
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
    const grip = h('div', { class: `tb-grip${p.offset ? ' pinned' : ''}`, title: p.offset ? 'Pinned in place: drag to move it (⋯ › Pin in place to follow the selection again)' : 'Drag to set how far it sits from the selection (⋯ › Pin in place to fix it)' }, svgIcon(ICONS[p.offset ? 'pin' : 'grip'], 12));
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
      if (b.dataset.id !== 'more') b.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.itemMenu(b.dataset.id!, e.clientX, e.clientY); });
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

  /**
   * Drag one item to a cell. The cells it would cover (a property field covers several) light up together, measured
   * from the item's own left edge, not from the pointer, so a wide field lands where it is drawn. Whatever it covers
   * swaps into its old place. Dragged out of the bar, it is taken off (the bar shows it in red first).
   */
  private moveIcon(e: PointerEvent, b: HTMLElement, grid: HTMLElement, cells: Map<string, [number, number]>, pad: number) {
    if (e.button !== 0) return;
    e.preventDefault();
    const id = b.dataset.id!, x0 = e.clientX, y0 = e.clientY, r0 = b.getBoundingClientRect();
    const w = this.span(id);
    b.setPointerCapture(e.pointerId);
    b.classList.add('lifted');
    const slots = [...grid.querySelectorAll<HTMLElement>('.tb-slot')];
    const cols = Math.max(...slots.map((sl) => +sl.style.gridColumn)), rows = Math.max(...slots.map((sl) => +sl.style.gridRow));
    const others = [...grid.querySelectorAll<HTMLElement>('.tb-item')].filter((x) => x !== b);
    const cellAt = (ev: PointerEvent): [number, number] => {
      const r = grid.getBoundingClientRect();
      const left = r0.left + ev.clientX - x0, top = r0.top + ev.clientY - y0;
      return [Math.round((left - r.left) / 32) - pad, Math.round((top - r.top) / 30) - pad];
    };
    const outside = (ev: PointerEvent) => { const r = this.el.getBoundingClientRect(); return ev.clientX < r.left - 24 || ev.clientX > r.right + 24 || ev.clientY < r.top - 24 || ev.clientY > r.bottom + 24; };
    const fits = (cx: number, cy: number) => cx + pad >= 0 && cy + pad >= 0 && cx + pad + w <= cols && cy + pad < rows;
    b.onpointermove = (ev) => {
      b.style.transform = `translate(${ev.clientX - x0}px, ${ev.clientY - y0}px)`;
      const [cx, cy] = cellAt(ev);
      const out = outside(ev);
      this.el.classList.toggle('removing', out);
      for (const sl of slots) {
        const sx = +sl.style.gridColumn - 1 - pad, sy = +sl.style.gridRow - 1 - pad;
        const on = !out && sy === cy && sx >= cx && sx < cx + w;
        sl.classList.toggle('hot', on && fits(cx, cy));
        sl.classList.toggle('bad', on && !fits(cx, cy));
      }
      // The icons it would land on slide over to the place it came from.
      const home = cells.get(id)!;
      for (const el of others) {
        const c = cells.get(el.dataset.id!);
        const push = !!c && !out && fits(cx, cy) && !(cx === home[0] && cy === home[1]) && c[1] === cy && c[0] < cx + w && cx < c[0] + this.span(el.dataset.id!);
        const to = push ? `${(home[0] - c![0]) * 32}px ${(home[1] - c![1]) * 30}px` : '';
        if (el.style.translate !== to) el.style.translate = to;
      }
    };
    b.onpointerup = (ev) => {
      b.onpointermove = b.onpointerup = null;
      b.classList.remove('lifted'); b.style.transform = '';
      for (const el of others) el.style.translate = '';
      this.el.classList.remove('removing');
      if (outside(ev)) { this.removeItem(id); return; }
      const [cx, cy] = cellAt(ev);
      const from = cells.get(id)!;
      if ((cx === from[0] && cy === from[1]) || !fits(cx, cy)) { this.build(); return; }
      for (const [k, c] of [...cells]) if (k !== id && c[1] === cy && c[0] < cx + w && cx < c[0] + this.span(k)) cells.set(k, [from[0], from[1]]);
      cells.set(id, [cx, cy]);
      const mx = Math.min(...[...cells.values()].map((c) => c[0])), my = Math.min(...[...cells.values()].map((c) => c[1]));
      const out: Record<string, [number, number]> = {};
      for (const [k, c] of cells) out[k] = [c[0] - mx, c[1] - my];
      setPrefs({ taskbar: { ...prefs(), cells: out } });
      this.build(); this.place();
    };
  }

  /** Take an item off the bar. */
  removeItem(id: string) {
    if (id === 'more') return;
    const p = prefs();
    const cells = { ...(p.cells ?? {}) };
    delete cells[id];
    setPrefs({ taskbar: { ...p, items: p.items.filter((x) => x !== id), cells: p.cells ? cells : undefined } });
    this.build(); this.place();
  }

  /** Right-click an item: take it off the bar, or arrange. */
  private itemMenu(id: string, x: number, y: number) {
    contextMenu(x, y, [{ head: this.label(id) },
      { label: 'Remove from the bar', icon: 'close', run: () => this.removeItem(id) },
      { label: this.editing ? 'Done arranging' : 'Arrange icons', icon: 'grid', run: () => this.setEditing(!this.editing) },
      { label: 'Pin items…', icon: 'pin', run: () => this.customize() }]);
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
    const b0 = selectionBounds(s);
    // By what it paints: a thick stroke reaches past the outline, and the bar stays clear of it (its edges are grabbed).
    const r = b0 && s.selection.length <= 200 ? paintOverflow(s, s.selection) : 0;
    const b = b0 && r ? { x: b0.x - r, y: b0.y - r, w: b0.w + 2 * r, h: b0.h + 2 * r } : b0;
    const show = this.enabled && !!b && s.selection.length > 0 && (ed.tool?.id === 'select' || ed.tool?.id === 'direct') && !ed.tool.busy?.();
    this.el.hidden = !show;
    if (!show || !b) return;
    const p = prefs();
    const W = this.host.clientWidth, H = this.host.clientHeight;
    // Following the selection: when it's entirely out of view there is nothing to follow, so the bar goes away.
    if (!p.offset && !this.editing) {
      const vp0 = this.ed.viewport, q = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([px, py]) => vp0.toScreen({ x: px, y: py }));
      const off = Math.max(...q.map((v) => v.x)) < 0 || Math.min(...q.map((v) => v.x)) > W || Math.max(...q.map((v) => v.y)) < 0 || Math.min(...q.map((v) => v.y)) > H;
      if (off) { this.el.hidden = true; return; }
    }
    const w = this.el.offsetWidth, hh = this.el.offsetHeight;
    let x: number, y: number;
    if (p.offset) { x = p.offset.x; y = p.offset.y; }
    else {
      // Illustrator: right under the selection, plus any distance you dragged it. It only stops at the edge of the
      // canvas when the selection's bottom is out of view (it never jumps above the object).
      const vp = ed.viewport, pad = clampPad(p.pad);
      // The selection's corners on screen (the view may be turned), so "under it" is under its lowest point.
      const cs = [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map(([px, py]) => vp.toScreen({ x: px, y: py }));
      const left = Math.min(...cs.map((q) => q.x)), right = Math.max(...cs.map((q) => q.x)), bottom = Math.max(...cs.map((q) => q.y));
      x = (left + right) / 2 - w / 2 + pad.x;
      y = bottom + 40 + pad.y;
    }
    x = Math.max(6, Math.min(W - w - 6, x));
    y = Math.max(24, Math.min(H - hh - 6, y));
    this.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.refreshEnabled();
    this.el.querySelectorAll<HTMLInputElement & { _sync?: () => void }>('.tb-prop input, .tb-prop .tb-color').forEach((i) => i._sync?.());
  }

  /** Drag the grip: pinned, it moves the spot; following the selection, it changes the distance from the object. */
  private drag(e: PointerEvent) {
    e.preventDefault();
    const p0 = prefs(), px = e.clientX, py = e.clientY;
    const off0 = p0.offset, pad0 = clampPad(p0.pad);
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - px, dy = ev.clientY - py;
      if (off0) setPrefs({ taskbar: { ...prefs(), offset: { x: off0.x + dx, y: off0.y + dy } } });
      else setPrefs({ taskbar: { ...prefs(), pad: clampPad({ x: pad0.x + dx, y: pad0.y + dy }) } });
      this.place();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  /** Pin the bar where it is now, or let it follow the selection again. */
  private pinHere(on: boolean) {
    if (!on) { setPrefs({ taskbar: { ...prefs(), offset: null } }); this.build(); this.place(); return; }
    const m = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(this.el.style.transform);
    setPrefs({ taskbar: { ...prefs(), offset: { x: m ? +m[1] : 20, y: m ? +m[2] : 60 } } });
    this.build(); this.place();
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
      item('Pin in place', () => this.pinHere(!p.offset), !!p.offset),
      item('Reset bar position', () => { setPrefs({ taskbar: { ...p, offset: null, pad: undefined } }); this.place(); }),
      item('Reset items', () => { setPrefs({ taskbar: { ...p, items: [...TASK_DEFAULT], rows: 2, cells: undefined, v2: true } }); this.build(); this.place(); }),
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

  /** A color swatch for the selection's fill or stroke: click it for the color selector (live while you pick). */
  private colorField(id: string): HTMLElement {
    const which = id === 'prop:fill' ? 'fill' : 'stroke';
    const host = editorPaintHost(this.ed, which);
    const chip = h('i');
    const b = h('button', { class: `ci-sw tb-color ${which}`, title: `${which === 'fill' ? 'Fill' : 'Stroke'} color — click for the color selector` }, chip);
    const sync = () => {
      const p = host.get();
      chip.style.background = p.type === 'none' ? '' : paintPreview(p.type === 'solid' ? { ...p, alpha: 1 } : p);
      chip.style.setProperty('--a', String(p.type === 'solid' ? p.alpha : 1));
      b.classList.toggle('none', p.type === 'none');
      b.classList.toggle('multi', p.type !== 'solid' && p.type !== 'none');
    };
    b.onclick = () => { if (this.editing) return; this.ed.paintTarget = which; openColorPopup(b, host); };
    (b as HTMLElement & { _sync?: () => void })._sync = sync;
    sync();
    const wrap = h('div', { class: 'tb-prop tb-colorwrap', title: `${which === 'fill' ? 'Fill' : 'Stroke'} color` }, b);
    wrap.dataset.id = id;
    return wrap;
  }

  /** Rectangle corners: one box each (TL, TR, BR, BL), or one for all. Disabled when the selection has no corners. */
  private cornerField(id: string): HTMLElement {
    const s = this.ed.store;
    const rects = () => s.selection.map((x) => s.get(x)).filter((n): n is Extract<VNode, { type: 'rect' }> => n?.type === 'rect');
    const stars = () => s.selection.map((x) => s.get(x)).filter((n): n is Extract<VNode, { type: 'star' }> => n?.type === 'star');
    const box = (i: number | null) => {
      const get = () => { const r = rects()[0]; if (r) return i === null ? r.radius[0] : r.radius[i]; const st = stars()[0]; return st ? st.corner : 0; };
      const set = (v: number, final: boolean) => {
        for (const r of rects()) { const rad = [...r.radius] as typeof r.radius; if (i === null) rad.fill(Math.max(0, v)); else rad[i] = Math.max(0, v); s.update(r.id, { radius: rad } as Partial<VNode>, true); }
        if (i === null) for (const st of stars()) s.update(st.id, { corner: Math.max(0, v) } as Partial<VNode>, true);
        s.emit('change');
        if (final) s.commit('Corners');
      };
      const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
      const nb = new NumberBox({ icon: i === null ? 'roundrect' : 'cornerTL', iconRotate: i === null ? 0 : i * 90, title: i === null ? 'Corner radius (all corners)' : `${names[i]} corner radius`, get, set, min: 0, step: 1, live: true, prop: i === null ? 'radius' : (['radiusTL', 'radiusTR', 'radiusBR', 'radiusBL'] as const)[i], disabled: () => !rects().length && (i !== null || !stars().length) });
      (nb.input as HTMLInputElement & { _sync?: () => void })._sync = () => nb.sync();
      return nb.el;
    };
    const idx: Record<string, number | null> = { 'prop:radius': null, 'prop:rTL': 0, 'prop:rTR': 1, 'prop:rBR': 2, 'prop:rBL': 3 };
    const wrap = id === 'prop:corners' ? h('div', { class: 'tb-prop tb-corners', title: 'Corner radius of each corner' }, box(0), box(1), box(2), box(3))
      : h('div', { class: 'tb-prop', title: PROP_ITEMS.find((x) => x.id === id)?.label ?? '' }, box(idx[id] ?? null));
    wrap.dataset.id = id;
    return wrap;
  }

  /** A live property field (X, Y, W, H, rotation, opacity, stroke width, blur) for the selection. */
  private propField(id: string): HTMLElement {
    if (id === 'prop:fill' || id === 'prop:strokeColor') return this.colorField(id);
    if (id === 'prop:corners' || id === 'prop:radius' || /^prop:r(TL|TR|BR|BL)$/.test(id)) return this.cornerField(id);
    const s = this.ed.store, ids = () => s.selection.filter((x) => s.get(x));
    const it = PROP_ITEMS.find((x) => x.id === id)!;
    const wb = () => selectionBounds(s, ids()) ?? { x: 0, y: 0, w: 0, h: 0 };
    const one = () => (ids().length === 1 ? s.get(ids()[0])! : null);
    const texts = () => ids().map((x) => s.get(x)!).filter((n): n is Extract<VNode, { type: 'text' }> => n.type === 'text');
    const unit = () => (this.ed.unit ?? 'px') as Unit;
    const get = (): number => {
      switch (id) {
        case 'prop:x': return toUnit(wb().x, unit());
        case 'prop:y': return toUnit(wb().y, unit());
        case 'prop:w': return toUnit(selectionSize(s, ids(), 'w'), unit());
        case 'prop:h': return toUnit(selectionSize(s, ids(), 'h'), unit());
        case 'prop:rot': return deg360(one()?.transform.rotation ?? 0);
        case 'prop:opacity': return Math.round((s.get(ids()[0])?.style.opacity ?? 1) * 100);
        case 'prop:blur': return s.get(ids()[0])?.style.blur ?? 0;
        case 'prop:miter': return s.get(ids()[0])?.style.miterLimit ?? 4;
        case 'prop:fontSize': case 'prop:lineHeight': case 'prop:tracking': {
          const t = texts()[0];
          return !t ? 0 : id === 'prop:fontSize' ? t.fontSize : id === 'prop:lineHeight' ? t.lineHeight : t.letterSpacing;
        }
        default: return (s.get(ids()[0])?.style.strokeWidth ?? 0);
      }
    };
    // Live: every step of a drag or a typed number shows on the canvas at once; the undo step is made when it's done.
    const set = (v: number, final: boolean) => {
      const sel = ids();
      if (!sel.length) return;
      const done = (label: string) => { if (final) s.commit(label); else s.emit('change'); };
      if (id === 'prop:x' || id === 'prop:y') { const b = wb(), d = fromUnit(v, unit()) - (id === 'prop:x' ? b.x : b.y); for (const x of sel) translateWorld(s, x, id === 'prop:x' ? d : 0, id === 'prop:y' ? d : 0); s.emit('change'); if (final) s.commit('Move'); }
      else if (id === 'prop:w' || id === 'prop:h') { resizeSelection(s, sel, id === 'prop:w' ? 'w' : 'h', fromUnit(v, unit()), false, scaleRules(this.ed)); done('Resize'); }
      else if (id === 'prop:rot') { const n = one(); if (n) { s.update(n.id, { transform: { ...n.transform, rotation: deg360(v) } }); done('Rotate'); } }
      else if (id === 'prop:opacity') { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, opacity: Math.max(0, Math.min(100, v)) / 100 } }); done('Opacity'); }
      else if (id === 'prop:blur') { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, blur: Math.max(0, v) } }); done('Blur'); }
      else if (id === 'prop:miter') { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, miterLimit: Math.max(1, v) } }); done('Miter limit'); }
      else if (id === 'prop:fontSize' || id === 'prop:lineHeight' || id === 'prop:tracking') {
        const k = id === 'prop:fontSize' ? 'fontSize' : id === 'prop:lineHeight' ? 'lineHeight' : 'letterSpacing';
        const val = k === 'fontSize' ? Math.max(1, v) : k === 'lineHeight' ? Math.max(0.1, v) : v;
        for (const t of texts()) s.update(t.id, { [k]: val } as Partial<VNode>);
        done(k === 'fontSize' ? 'Font size' : k === 'lineHeight' ? 'Line height' : 'Tracking');
      }
      else { for (const x of sel) s.update(x, { style: { ...s.get(x)!.style, strokeWidth: Math.max(0, v) } }); rememberStrokeWidth(this.ed, v); done('Stroke width'); }
    };
    const short: Record<string, string> = { 'prop:x': 'X', 'prop:y': 'Y', 'prop:w': 'W', 'prop:h': 'H', 'prop:rot': '∠', 'prop:opacity': 'α', 'prop:stroke': '≡', 'prop:blur': 'Blur', 'prop:miter': 'Miter', 'prop:fontSize': 'Size', 'prop:lineHeight': '↕', 'prop:tracking': '↔' };
    const props: Record<string, PropKey> = { 'prop:x': 'x', 'prop:y': 'y', 'prop:w': 'w', 'prop:h': 'h', 'prop:rot': 'rotation', 'prop:opacity': 'opacity', 'prop:stroke': 'strokeWidth', 'prop:blur': 'blur' };
    const nb = new NumberBox({ integer: id === 'prop:opacity', label: id === 'prop:rot' ? undefined : short[id], icon: id === 'prop:rot' ? 'rotateT' : undefined, title: it.label, get, set: (v, f) => set(v, f), step: id === 'prop:opacity' ? 5 : id === 'prop:lineHeight' ? 0.05 : 1, prop: props[id] ?? null, live: true, suffix: id === 'prop:rot' ? '°' : id === 'prop:opacity' ? '%' : id === 'prop:fontSize' ? 'px' : '', reset: id === 'prop:opacity' ? 100 : undefined });
    const inp = nb.input;
    (inp as HTMLInputElement & { _sync?: () => void })._sync = () => nb.sync();
    const wrap = h('div', { class: 'tb-prop', title: it.label }, nb.el);
    wrap.dataset.id = id;
    return wrap;
  }
}

/** How far the bar may be pulled from its spot under the selection (it still has to look attached to it). */
function clampPad(p?: { x: number; y: number }) { return { x: Math.max(-240, Math.min(240, p?.x ?? 0)), y: Math.max(-30, Math.min(160, p?.y ?? 0)) }; }

// What makes a list of layers a list of layers, in every app (VectorForge's Layers panel): the parts of a row (caret,
// name, the switches on the right, the tag bar at its end), renaming in place, the keys that work with the pointer over the
// list, and dragging rows through the tree. What the rows hold is each app's own: objects (VectorForge), animated layers
// with their properties (MotionForge's Timeline), texture layers with masks and effects (SurfacePaint, whose rows keep
// their own look). Styles: layerlist.css.
import { DragCard, DropSlot, dragSession, restRect, type CardOpts } from './dragflow';
import { h } from './dom';
import { icon } from './host';

/** How far each level of the tree is indented, in px. */
export const INDENT = 14;

// ───────────── the parts of a row ─────────────
/** The arrow that opens a row (Shift: everything inside it too). Without anything inside: the same room, empty. */
export function rowCaret(o: { has: boolean; open: boolean; toggle(all: boolean): void; what?: string; dim?: boolean }): HTMLElement {
  if (!o.has) return h('span', { class: 'caret-spacer' });
  const b = h('button', { class: `caret${o.open ? ' open' : ''}${o.dim ? ' dim' : ''}`, type: 'button', title: o.what ?? `${o.open ? 'Collapse' : 'Expand'} (Shift: everything inside too)` }, icon('caret', 10));
  b.onclick = (e) => { e.stopPropagation(); o.toggle(e.shiftKey); };
  b.ondblclick = (e) => e.stopPropagation();
  return b;
}
/** One of the switches on the right. `state`: '' (plain), 'on', 'off', or 'faint' (at rest, shown fully on hover). */
export function rowSwitch(o: { name: string; icon: string; state?: string; title: string; size?: number; disabled?: boolean; run(b: HTMLButtonElement, e: MouseEvent): void }): HTMLButtonElement {
  const b = h('button', { class: `ly-col ${o.state ?? ''}`.trim(), type: 'button', 'data-sw': o.name, title: o.title, disabled: !!o.disabled }, icon(o.icon, o.size ?? 14));
  b.onclick = (e) => { e.stopPropagation(); if (!o.disabled) o.run(b, e); };
  b.ondblclick = (e) => e.stopPropagation();
  return b;
}
/** The bar at the end of a row in its layer's color; with `pick` it is a button that changes the color. */
export function rowTag(color: string, pick?: { title: string; run(bar: HTMLElement): void }): HTMLElement {
  if (!pick) return h('span', { class: 'ly-tag', style: { background: color || 'transparent' } });
  const b = h('button', { class: `ly-tag${color ? '' : ' none'}`, type: 'button', title: pick.title, style: { background: color || '' } });
  b.onclick = (e) => { e.stopPropagation(); pick.run(b); };
  b.ondblclick = (e) => e.stopPropagation();
  return b;
}

/** Tells a double-click on a row by time: the first click draws the list again, so the browser never sees the second one. */
export class RowClicks {
  private last: { id: string; t: number } | null = null;
  twice(id: string, e: MouseEvent): boolean {
    // When the mouse was clicked, not when a busy page got to it.
    const now = e.timeStamp, plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey, was = this.last;
    if (plain && was?.id === id && now - was.t < 450) { this.last = null; return true; }
    this.last = plain ? { id, t: now } : null;
    return false;
  }
  forget() { this.last = null; }
}

// ───────────── renaming ─────────────
/** The name box in a row. The list may be drawn again while it is open: call `restore()` after drawing, and the box is back
 *  with what was typed. Enter or a click elsewhere keeps the name, Esc doesn't, Tab / Shift+Tab goes on to the next row. */
export class RowRename {
  private now: { id: string; value: string; sel: [number, number]; input: HTMLInputElement; done: (name: string | null) => void } | null = null;
  /** `label`: the name's element in a row, `order`: the rows Tab goes through, `open`: start renaming one of them. */
  constructor(private o: { label(id: string): HTMLElement | null; order?(): string[]; open?(id: string): void; cls?: string }) {}
  get id() { return this.now?.id ?? null; }
  start(id: string, value: string, done: (name: string | null) => void) {
    if (this.now) this.finish(true);
    this.show(id, value, [0, value.length], done);
  }
  restore() {
    const n = this.now;
    if (!n || n.input.isConnected) return;
    if (!this.o.label(n.id)) { this.now = null; return; }
    this.show(n.id, n.value, n.sel, n.done);
  }
  private show(id: string, value: string, sel: [number, number], done: (name: string | null) => void) {
    const label = this.o.label(id);
    if (!label) return;
    const input = h('input', { type: 'text', class: `rename ${this.o.cls ?? ''}`.trim(), value, spellcheck: 'false', 'aria-label': 'Name' });
    this.now = { id, value, sel, input, done };
    label.replaceWith(input);
    input.focus(); input.setSelectionRange(sel[0], sel[1]);
    const keep = () => { if (this.now?.input === input) { this.now.value = input.value; this.now.sel = [input.selectionStart ?? 0, input.selectionEnd ?? 0]; } };
    input.addEventListener('input', keep); input.addEventListener('keyup', keep);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.finish(true); } else if (e.key === 'Escape') { e.preventDefault(); this.finish(false); }
      else if (e.key === 'Tab' && this.o.order && this.o.open) {
        e.preventDefault();
        const rows = this.o.order(), next = rows[rows.indexOf(id) + (e.shiftKey ? -1 : 1)];
        this.finish(true);
        if (next) requestAnimationFrame(() => requestAnimationFrame(() => this.o.open!(next)));
      }
    });
    // Leaving the page because the list was drawn again isn't the end of it.
    input.addEventListener('blur', () => setTimeout(() => { if (input.isConnected && this.now?.input === input) this.finish(true); }, 0));
    for (const t of ['pointerdown', 'mousedown', 'click', 'dblclick'] as const) input.addEventListener(t, (e) => e.stopPropagation());
  }
  finish(ok: boolean) {
    const n = this.now;
    if (!n) return;
    this.now = null;
    const t = n.input.value.trim();
    n.done(ok && t ? t : null);
  }
}

// ───────────── keys over the list ─────────────
/** Keys for a list of layers while the pointer is over it, before the canvas shortcuts get them: F2 or Enter renames the row
 *  under the pointer, ↑ / ↓ go to the row above / below (Shift adds it), Page Up / Page Down raise or lower the selection,
 *  H shows or hides and L locks or unlocks the row under the pointer, Delete deletes. Each returns whether it did something. */
export interface ListKeys {
  /** The rows (a selector); `data-id` says which. */
  row: string;
  /** Nothing for now (a name box is open, the list isn't in use). */
  off?(): boolean;
  rename?(under: string | null): boolean;
  step?(by: -1 | 1, add: boolean): boolean;
  raise?(by: -1 | 1): boolean;
  show?(id: string): boolean;
  lock?(id: string): boolean;
  remove?(): boolean;
}
export function listKeys(el: HTMLElement, o: ListKeys) {
  // Where the pointer is, not `:hover`: the browser notices only later that a list drawn again has another row there.
  let at: [number, number] | null = null;
  for (const t of ['pointermove', 'pointerdown'] as const) addEventListener(t, (e) => { at = [e.clientX, e.clientY]; }, { capture: true, passive: true });
  document.documentElement.addEventListener('pointerleave', () => { at = null; });
  const below = () => (at ? document.elementFromPoint(at[0], at[1]) : null);
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !el.isConnected || !el.contains(below()) || o.off?.()) return;
    const t = e.target as HTMLElement | null;
    if (t?.matches?.('input, textarea, select, [contenteditable="true"]')) return;
    const under = () => below()?.closest<HTMLElement>(o.row)?.dataset.id ?? null;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    let did = false;
    if ((k === 'F2' || k === 'Enter') && !e.shiftKey) did = !!o.rename?.(under());
    else if (k === 'ArrowUp' || k === 'ArrowDown') did = !!o.step?.(k === 'ArrowUp' ? -1 : 1, e.shiftKey);
    else if (k === 'PageUp' || k === 'PageDown') did = !!o.raise?.(k === 'PageUp' ? 1 : -1);
    else if ((k === 'h' || k === 'l') && !e.shiftKey) { const id = under(); did = !!id && !!(k === 'h' ? o.show : o.lock)?.(id); }
    else if (k === 'Delete' || k === 'Backspace') did = !!o.remove?.();
    if (did) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
}
/** The row ↑ / ↓ goes to from the selected ones. */
export function nextRow(order: string[], selected: string[], by: -1 | 1): string | null {
  if (!order.length) return null;
  const at = selected.map((id) => order.indexOf(id)).filter((i) => i >= 0), from = at.length ? (by < 0 ? Math.min(...at) : Math.max(...at)) : -1;
  return order[from < 0 ? 0 : Math.max(0, Math.min(order.length - 1, from + by))];
}

// ───────────── dragging rows ─────────────
/** Where dragged rows would go. The app adds what it needs to carry it out. */
export interface RowAim {
  /** The room opens before this element (null: at the end), indented to `depth`. Without it nothing opens. */
  room?: { before: Element | null; depth: number } | null;
  /** The row or button that takes them, lit (with `lightCls`, default `drop-in`). */
  light?: HTMLElement | null; lightCls?: string;
  /** Nothing opens, and no room stays open either (a button that takes them). */
  shut?: boolean;
  /** What letting go does, on the card. */
  say?: string | ((copying: boolean) => string);
}
export interface RowDrag<A extends RowAim> {
  /** The element the rows are in. */
  list(): HTMLElement;
  /** Every row, from top to bottom. */
  rows(): HTMLElement[];
  /** Is this row one of the dragged ones (or inside one)? */
  mine(row: HTMLElement): boolean;
  /** The row that was pressed. */
  pressed(rows: HTMLElement[]): HTMLElement | undefined;
  /** The room for what is dragged, at a level of the tree. */
  size(depth: number, row: HTMLElement | null): { height: number; margin: string };
  depth(row: HTMLElement): number;
  /** Called when the press becomes a drag: the card that follows the pointer. */
  start(ev: PointerEvent): CardOpts;
  /** What the pointer means, judged by where the rows that stay rest (`restRect`, `rowAt`). Null: nowhere. */
  look(x: number, y: number, rows: HTMLElement[]): A | null;
  /** Let go: `slot.end()` (or `finish`) and carry it out, or `slot.cancel()` when the rows stay. */
  drop(aim: A, slot: DropSlot, ev: PointerEvent, copying: boolean): void;
  /** Ctrl drags a copy: the dragged rows come back while it is held. */
  copies?: boolean;
  scroll?(): HTMLElement[];
  tick?(x: number, y: number): boolean;
  /** The rows moved: something beside them may have to follow. */
  moved?(): void;
  /** However it ended. */
  end?(): void;
}
/** Drag rows of a tree: they leave the list, the others make room where they would land, and a row that takes them lights up. */
export function dragRows<A extends RowAim>(e: PointerEvent, o: RowDrag<A>) {
  const slot = new DropSlot('row');
  let card: DragCard | null = null, aim: A | null = null, lit: HTMLElement | null = null, litCls = '', copying = false;
  const light = (el: HTMLElement | null, cls = 'drop-in') => { if (el === lit && cls === litCls) return; if (lit) lit.classList.remove(litCls); lit = el; litCls = cls; el?.classList.add(cls); };
  const staying = () => o.rows().filter((r) => !r.classList.contains('drag-away'));
  const tidy = () => { light(null); document.body.classList.remove('flow-copying'); o.end?.(); };
  dragSession(e, {
    scroll: o.scroll, tick: o.tick,
    start: (ev) => {
      card = new DragCard(o.start(ev), ev.clientX, ev.clientY);
      const rows = o.rows(), own = rows.filter((r) => o.mine(r)), first = o.pressed(own);
      // The room opens at the row that was pressed, as tall as one row.
      if (own.length) slot.take(first ? [first, ...own.filter((r) => r !== first)] : own, o.size(first ? o.depth(first) : 0, first ?? null));
      o.moved?.();
    },
    move: (x, y, ev) => {
      card!.move(x, y);
      const copy = !!o.copies && (ev.ctrlKey || ev.metaKey);
      if (copy !== copying) { copying = copy; document.body.classList.toggle('flow-copying', copy); if (copy) slot.back(); }
      // Rows that are still there: the list was drawn again meanwhile, or Ctrl was let go.
      if (!copying) { const late = staying().filter((r) => o.mine(r)); if (late.length) slot.hide(late); }
      if (!aim || !slot.has(x, y)) aim = o.look(x, y, staying());
      light(aim?.light ?? null, aim?.lightCls);
      card!.say(typeof aim?.say === 'function' ? aim.say(copying) : aim?.say ?? '');
      if (!aim || aim.shut) slot.close();
      else if (aim.room) { const at = aim.room.before; slot.put(o.list(), at === slot.el ? slot.el.nextElementSibling : at, o.size(aim.room.depth, null)); } else slot.quiet(true);
      o.moved?.();
    },
    drop: (ev) => {
      const to = aim;
      tidy();
      card!.remove(to?.room && slot.open ? slot.el : null);
      if (to) o.drop(to, slot, ev, copying); else slot.cancel();
      o.moved?.();
    },
    cancel: () => { tidy(); card!.remove(); slot.cancel(); o.moved?.(); },
  });
}
/** Which part of a row the pointer is on: its upper or lower side, or (for one that can take rows in) the middle. */
export function rowPart(row: HTMLElement, y: number, takes: boolean): 'before' | 'into' | 'after' {
  const r = restRect(row), f = (y - r.top) / r.height;
  return takes && f > 0.27 && f < 0.73 ? 'into' : f < 0.5 ? 'before' : 'after';
}
/** The element after a row and everything inside it. */
export function pastRow(rows: HTMLElement[], row: HTMLElement, inside: (r: HTMLElement) => boolean): Element | null {
  let i = rows.indexOf(row);
  while (i + 1 < rows.length && inside(rows[i + 1])) i++;
  return rows[i]?.nextElementSibling ?? null;
}

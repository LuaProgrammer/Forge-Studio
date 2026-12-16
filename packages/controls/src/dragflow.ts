// Dragging things into place, the same way everywhere in the suite: a small card follows the pointer, the things around it
// slide out of the way, and the room that opens is lit: that is where it lands when you let go.
//
//   dragSession  a press that may become a drag (threshold, one move per frame, scrolling at the edges, Esc to call it off)
//   DragCard     the card
//   DropSlot     the lit room; everything beside it slides when it opens, moves or closes
//   sortDrag     all of it together for a plain list: rows, sections, buttons
//   nativeCard   the card for drags the browser runs (draggable="true")
//
// Where something lands is always worked out from where things are at rest (restRect), never from where they happen to be
// while they slide, so nothing flickers back and forth under the pointer.
import { h } from './dom';

/** How hard things snap into place (0…1, a setting in every app): how far a place reaches and how firmly it holds on. */
export const DROP_SNAP_DEFAULT = 60;
let snapPercent: () => number | undefined = () => undefined;
/** Where the app keeps the setting (percent; undefined: the default). */
export function dropSnapFrom(get: () => number | undefined) { snapPercent = get; }
/** A distance (or share) that grows with the setting: `weak` at 0 %, `strong` at 100 %. */
export const reach = (weak: number, strong: number) => weak + (strong - weak) * Math.max(0, Math.min(1, (snapPercent() ?? DROP_SNAP_DEFAULT) / 100));
/** The nearest point within `far` px where `look` finds something. */
export function nearby<T>(x: number, y: number, far: number, look: (x: number, y: number) => T | null): T | null {
  for (let r = 8; r <= far; r += 9) for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, got = look(x + Math.cos(a) * r, y + Math.sin(a) * r); if (got) return got; }
  return null;
}

const MS = 170, EASE = 'cubic-bezier(.2, .8, .2, 1)';
const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// ───────────── sliding ─────────────
const sliding = new WeakMap<Element, Animation>();
function shiftOf(el: Element): { x: number; y: number } {
  const a = sliding.get(el);
  if (!a || a.playState !== 'running') return { x: 0, y: 0 };
  const [x, y] = getComputedStyle(el).translate.split(' ').map(parseFloat);
  return { x: x || 0, y: y || 0 };
}
/** Where an element is once it has stopped sliding. */
export function restRect(el: Element): DOMRect {
  const r = el.getBoundingClientRect(), s = shiftOf(el);
  return s.x || s.y ? new DOMRect(r.left - s.x, r.top - s.y, r.width, r.height) : r;
}
/** Run `change` (it moves things in the page) and let `els` slide from where they were to where they are now. */
export function slide(els: Iterable<HTMLElement>, change: () => void) {
  if (calm()) { change(); return; }
  const was = new Map<HTMLElement, DOMRect>();
  for (const el of els) { const r = el.getBoundingClientRect(); if (r.width || r.height) was.set(el, r); }
  for (const el of was.keys()) { sliding.get(el)?.cancel(); sliding.delete(el); }
  change();
  const go: [HTMLElement, number, number][] = [];
  for (const [el, a] of was) {
    const b = el.getBoundingClientRect();
    if (!b.width && !b.height) continue;
    const dx = a.left - b.left, dy = a.top - b.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) go.push([el, dx, dy]);
  }
  for (const [el, dx, dy] of go) sliding.set(el, el.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }], { duration: MS, easing: EASE }));
}

// ───────────── which place ─────────────
export type Axis = 'x' | 'y' | 'grid';
/** The place a pointer means among `items`: before the first one it hasn't passed the middle of. `grid`: reading order. */
export function placeAt(items: HTMLElement[], x: number, y: number, axis: Axis): number {
  for (let i = 0; i < items.length; i++) {
    const r = restRect(items[i]), mx = r.left + r.width / 2, my = r.top + r.height / 2;
    if (axis === 'y' ? y < my : axis === 'x' ? x < mx : y < r.top || (y <= r.bottom && x < mx)) return i;
  }
  return items.length;
}
/** The row at a height, at rest. */
export const rowAt = (rows: Iterable<HTMLElement>, y: number): HTMLElement | null => {
  for (const el of rows) { const r = restRect(el); if (r.height && y >= r.top && y < r.bottom) return el; }
  return null;
};

// ───────────── the lit room ─────────────
export interface SlotSize { width?: number; height?: number; margin?: string }
export class DropSlot {
  readonly el: HTMLElement;
  private away: HTMLElement[] = [];
  /** `cls` becomes a class `slot-<cls>`. `grow`: its room opens by growing (panels that share a height or a width) instead of appearing at full size. */
  constructor(cls = '', private grow?: 'width' | 'height') { this.el = h('div', { class: `drop-slot${cls ? ` slot-${cls}` : ''}${grow ? ' slot-grow' : ''}` }); }
  get open() { return this.el.isConnected; }
  /** Is the pointer in the room (so nothing has to change)? */
  has(x: number, y: number) {
    if (!this.open) return false;
    const r = this.el.getBoundingClientRect();
    if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return true;
    // It holds on a little past its sides: not toward its neighbors (the next place starts there), only across.
    const n = (this.el.previousElementSibling ?? this.el.nextElementSibling)?.getBoundingClientRect(), m = reach(0, 26);
    if (!n?.width) return false;
    const inRow = Math.min(n.bottom, r.bottom) - Math.max(n.top, r.top) > 2;
    return inRow ? x >= r.left && x <= r.right && y >= r.top - m && y <= r.bottom + m : y >= r.top && y <= r.bottom && x >= r.left - m && x <= r.right + m;
  }
  private beside(...boxes: (Element | null)[]) {
    const out = new Set<HTMLElement>();
    for (const b of boxes) for (const c of b?.children ?? []) if (c instanceof HTMLElement && c !== this.el) out.add(c);
    return out;
  }
  private size(s: SlotSize) {
    const st = this.el.style;
    st.width = s.width === undefined ? '' : `${s.width}px`; st.height = s.height === undefined ? '' : `${s.height}px`; st.margin = s.margin ?? '';
  }
  /** Open the room in `box` before `ref` (null: at the end); `now`: at full size at once. */
  put(box: Element, ref: Element | null, s: SlotSize, now = false) {
    this.quiet(false);
    if (ref === this.el) return;
    if (this.el.parentElement === box && this.el.nextElementSibling === ref) return;
    if (this.grow) { this.leave(); this.size(s); box.insertBefore(this.el, ref); if (!now) this.grown(s); return; }
    slide(this.beside(box, this.el.parentElement), () => { this.size(s); box.insertBefore(this.el, ref); });
  }
  private grown(s: SlotSize) {
    const k = this.grow!, to = s[k] ?? 0;
    if (!calm()) this.el.animate([{ [k]: '0px' }, { [k]: `${to}px` }], { duration: MS, easing: EASE });
  }
  /** The room it leaves shrinks away where it was (a stand-in does that: the slot itself is needed elsewhere). */
  private leave() {
    const k = this.grow!, box = this.el.parentElement;
    if (!box || calm()) return;
    const r = this.el.getBoundingClientRect(), gone = h('div', { class: 'drop-slot slot-grow slot-going', 'aria-hidden': 'true' });
    gone.style[k] = '0px'; gone.style.order = this.el.style.order;
    box.insertBefore(gone, this.el);
    gone.animate([{ [k]: `${r[k]}px` }, { [k]: '0px' }], { duration: MS, easing: EASE }).onfinish = () => gone.remove();
  }
  /** Take elements away and put the room where the first of them was. */
  take(els: HTMLElement[], s: SlotSize) {
    const first = els[0], box = first?.parentElement;
    if (!box) return;
    slide(this.beside(box), () => { this.size(s); box.insertBefore(this.el, first); this.hide(els); });
  }
  /** Take elements away without opening a room. */
  hide(els: HTMLElement[]) { for (const el of els) { el.classList.add('drag-away'); this.away.push(el); } }
  /** Bring them back (Alt: a copy is being dragged, the original stays). */
  back() { const els = this.away; this.away = []; for (const el of els) el.classList.remove('drag-away'); return els; }
  /** Keep the room but don't light it: something else is the target (a folder, a button to join). */
  quiet(on: boolean) { this.el.classList.toggle('slot-quiet', on); }
  /** Close the room; what was beside it slides together. */
  close() {
    if (!this.open) return;
    if (this.grow) { this.leave(); this.el.remove(); return; }
    slide(this.beside(this.el.parentElement), () => this.el.remove());
  }
  /** The drag is over: everything as it was, at once (what comes next draws the new order). */
  end() { this.el.remove(); this.back(); }
  /** Over, and nothing changed: what was taken slides back to its place. */
  cancel() {
    const boxes = [this.el.parentElement, ...this.away.map((el) => el.parentElement)];
    slide(this.beside(...boxes), () => this.end());
  }
  /** Over: `change` is run and the page is left alone until it has been drawn again. */
  finish(change: () => void) { change(); requestAnimationFrame(() => requestAnimationFrame(() => this.end())); }
}

// ───────────── the card ─────────────
export interface CardOpts { title: string; icon?: Node | null; picture?: Node | null; note?: string }
export class DragCard {
  readonly el: HTMLElement;
  private note: HTMLElement;
  private at: { x: number; y: number };
  private to: { x: number; y: number };
  private raf = 0;
  private last = 0;
  constructor(o: CardOpts, x: number, y: number) {
    this.note = h('small', {}, o.note ?? '');
    this.el = h('div', { class: `drag-ghost${o.picture ? ' pic' : ''}`, 'aria-hidden': 'true' }, o.picture ? h('span', { class: 'dg-pic' }, o.picture) : o.icon ? h('span', { class: 'dg-ic' }, o.icon) : null,
      h('span', { class: 'dg-t' }, h('b', {}, o.title), this.note));
    this.at = { x, y }; this.to = { x, y };
    this.paint();
    document.body.append(this.el);
    if (!calm()) this.el.animate([{ opacity: 0, scale: 0.9 }, { opacity: 1, scale: 1 }], { duration: 110, easing: EASE });
  }
  private paint() {
    // Kept inside the window: near its right or bottom edge the card goes to the pointer's other side.
    const w = this.el.offsetWidth, hh = this.el.offsetHeight;
    const x = this.at.x + 14 + w > innerWidth - 4 ? this.at.x - w - 10 : this.at.x + 14, y = this.at.y + 12 + hh > innerHeight - 4 ? this.at.y - hh - 8 : this.at.y + 12;
    this.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  }
  move(x: number, y: number) {
    this.to = { x, y };
    if (calm()) { this.at = { x, y }; this.paint(); return; }
    if (!this.raf) { this.last = performance.now(); this.raf = requestAnimationFrame(this.glide); }
  }
  private glide = (now: number) => {
    // The same glide at any frame rate.
    const k = 1 - Math.exp(-Math.max(1, now - this.last) / 28);
    this.last = now;
    this.at.x += (this.to.x - this.at.x) * k; this.at.y += (this.to.y - this.at.y) * k;
    const far = Math.abs(this.to.x - this.at.x) > 0.3 || Math.abs(this.to.y - this.at.y) > 0.3;
    if (!far) this.at = { ...this.to };
    this.paint();
    this.raf = far ? requestAnimationFrame(this.glide) : 0;
  };
  /** What letting go will do. */
  say(text: string) { if (this.note.textContent !== text) this.note.textContent = text; }
  hide(on: boolean) { this.el.hidden = on; }
  /** Gone; `into` the room it was dropped in. */
  remove(into?: Element | null) {
    cancelAnimationFrame(this.raf);
    const r = into?.getBoundingClientRect();
    if (calm() || this.el.hidden) { this.el.remove(); return; }
    const end = r && r.width ? `translate(${r.left}px, ${r.top}px)` : this.el.style.transform;
    const a = this.el.animate([{ opacity: 1 }, { opacity: 0, transform: end, scale: 0.92 }], { duration: 120, easing: EASE });
    a.onfinish = a.oncancel = () => this.el.remove();
  }
}

// ───────────── the press ─────────────
export interface SessionOpts {
  /** How far the pointer goes before it is a drag (px). */
  threshold?: number;
  start: (ev: PointerEvent) => void;
  /** Once per frame, and again while something scrolls under a resting pointer. */
  move: (x: number, y: number, ev: PointerEvent) => void;
  /** Let go after a drag (`move` has run for that spot). */
  drop: (ev: PointerEvent) => void;
  /** Called off: Esc, or the system took the pointer. */
  cancel: () => void;
  /** Let go without dragging. */
  click?: (ev: PointerEvent) => void;
  /** Boxes that scroll while the pointer rests near their ends. */
  scroll?: () => (Element | null | undefined)[];
  /** Every frame while dragging; true: something moved under the pointer, so `move` runs again. */
  tick?: (x: number, y: number) => boolean | void;
}
/** Near an end of a box that scrolls, and dragged toward it (`dx`, `dy` from the press): scroll it. True if it moved. */
function edgeScroll(box: Element, x: number, y: number, dx: number, dy: number): boolean {
  const r = box.getBoundingClientRect(), REACH = 26, t = box.scrollTop, l = box.scrollLeft;
  if (x < r.left - 30 || x > r.right + 30 || y < r.top - 30 || y > r.bottom + 30) return false;
  const pull = (p: number, a: number, b: number) => (b - a < REACH * 3 ? 0 : p < a + REACH ? -(a + REACH - p) : p > b - REACH ? p - (b - REACH) : 0) * 0.35;
  const go = (v: number, d: number) => (v * d > 0 && Math.abs(d) > 8 ? Math.max(-14, Math.min(14, v)) : 0);
  if (box.scrollHeight > box.clientHeight + 1) box.scrollTop += go(pull(y, r.top, r.bottom), dy);
  if (box.scrollWidth > box.clientWidth + 1) box.scrollLeft += go(pull(x, r.left, r.right), dx);
  return Math.abs(box.scrollTop - t) > 0.4 || Math.abs(box.scrollLeft - l) > 0.4;
}
/** Swallow the click the browser sends after a drag: it isn't a press on whatever lies under the pointer. */
function eatClick() {
  const eat = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', eat, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', eat, true), 0);
}
const KEYS = ['altKey', 'ctrlKey', 'shiftKey', 'metaKey'] as const;
export function dragSession(e: PointerEvent, o: SessionOpts) {
  const x0 = e.clientX, y0 = e.clientY, far = o.threshold ?? 5;
  // After the last move things still slide for a moment: `move` keeps running until they rest, so what is lit is what you get.
  let on = false, last: PointerEvent | null = null, fresh = false, raf = 0, rest = 0, until = 0;
  const step = () => { if (last) { fresh = false; o.move(last.clientX, last.clientY, last); } };
  const tick = () => {
    let moved = false;
    if (last) for (const b of o.scroll?.() ?? []) if (b && edgeScroll(b, last.clientX, last.clientY, last.clientX - x0, last.clientY - y0)) moved = true;
    if (last && o.tick?.(last.clientX, last.clientY)) moved = true;
    if (fresh || moved) { rest = 14; until = performance.now() + 320; }
    if (rest > 0 || performance.now() < until) { rest--; step(); }
    raf = requestAnimationFrame(tick);
  };
  const mv = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    if (!on) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < far) return;
      on = true; last = ev;
      document.body.classList.add('flow-dragging');
      o.start(ev); step();
      rest = 14; until = performance.now() + 320;
      raf = requestAnimationFrame(tick);
      return;
    }
    last = ev; fresh = true;
  };
  const stop = () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true);
    window.removeEventListener('pointercancel', off, true); window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true);
    document.body.classList.remove('flow-dragging');
  };
  const up = (ev: PointerEvent) => {
    if (ev.pointerId !== e.pointerId) return;
    stop();
    if (!on) { o.click?.(ev); return; }
    eatClick();
    const l = last!;
    if (fresh || ev.clientX !== l.clientX || ev.clientY !== l.clientY || KEYS.some((k) => ev[k] !== l[k])) { last = ev; step(); }
    o.drop(ev);
  };
  const off = () => { stop(); if (on) o.cancel(); };
  const key = (ev: KeyboardEvent) => {
    if (!on) return;
    if (ev.type === 'keydown' && ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); off(); return; }
    // Alt, Ctrl or Shift pressed or let go while the pointer rests: as if it had moved with that key held.
    if (last && KEYS.some((k) => ev[k] !== last![k])) { for (const k of KEYS) Object.defineProperty(last, k, { value: ev[k], configurable: true }); fresh = true; }
  };
  window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
  window.addEventListener('pointercancel', off, true); window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
}

// ───────────── a plain list ─────────────
export interface SortOpts {
  /** What is dragged, and everything it can go between (itself included), in order. All in one parent. */
  el: HTMLElement;
  items: HTMLElement[];
  axis?: Axis;
  card: CardOpts | (() => CardOpts);
  /** The elements that travel with an item (a header and its settings); the item itself first. */
  block?: (el: HTMLElement) => HTMLElement[];
  /** Buttons centered in a column: the room is as wide as the button, not the column. */
  narrow?: boolean;
  /** The tallest the room gets (a long section doesn't need all of it). */
  maxHeight?: number;
  scroll?: Element | null;
  threshold?: number;
  /** Is a copy being dragged (Alt)? The original then stays where it is. */
  copy?: (ev: { altKey: boolean }) => boolean;
  /** `to`: the place among the others; for a copy, among all of them. Only called when something changes. */
  drop: (to: number, copy: boolean) => void;
  click?: (copy: boolean) => void;
  /** The list is drawn again a moment after `drop` (not inside it): hold the picture until then. */
  later?: boolean;
  start?: () => void;
}
export function sortDrag(e: PointerEvent, o: SortOpts) {
  if (e.button !== 0) return;
  const axis = o.axis ?? 'y', block = o.block ?? ((el: HTMLElement) => [el]);
  const from = o.items.indexOf(o.el), others = o.items.filter((x) => x !== o.el);
  let card: DragCard | null = null, to = from, copy = !!o.copy?.(e), size: SlotSize = {};
  const slot = new DropSlot();
  const place = () => {
    const pool = copy ? o.items : others, next = pool[to], box = o.el.parentElement;
    if (!box) return;
    const tail = pool.length ? block(pool[pool.length - 1]) : [];
    let ref: Element | null = next ? block(next)[0] : tail.length ? tail[tail.length - 1].nextElementSibling : null;
    if (ref === slot.el) ref = slot.el.nextElementSibling;
    slot.put(box, ref, size);
  };
  const setCopy = (on: boolean) => {
    if (on === copy || !card) return;
    copy = on;
    if (copy) slot.back(); else slot.hide(block(o.el));
    document.body.classList.toggle('flow-copying', copy);
  };
  // (Alt on its own would open the window's menu.)
  const key = (ev: KeyboardEvent) => { if (o.copy && ev.key === 'Alt') ev.preventDefault(); };
  const tidy = () => { window.removeEventListener('keydown', key, true); window.removeEventListener('keyup', key, true); document.body.classList.remove('flow-copying'); };
  dragSession(e, {
    threshold: o.threshold, scroll: () => [o.scroll],
    start: (ev) => {
      o.start?.();
      const r = o.el.getBoundingClientRect(), cs = getComputedStyle(o.el);
      size = { width: axis === 'y' && !o.narrow ? undefined : r.width, height: Math.min(r.height, o.maxHeight ?? Infinity), margin: cs.margin };
      card = new DragCard(typeof o.card === 'function' ? o.card() : o.card, ev.clientX, ev.clientY);
      if (copy) document.body.classList.add('flow-copying'); else slot.take(block(o.el), size);
      window.addEventListener('keydown', key, true); window.addEventListener('keyup', key, true);
    },
    move: (x, y, ev) => {
      card!.move(x, y);
      if (o.copy) setCopy(o.copy(ev));
      if (slot.has(x, y)) return;
      to = placeAt(copy ? o.items : others, x, y, axis);
      place();
    },
    drop: () => {
      tidy();
      card!.remove(slot.el);
      if (!copy && to === from) { slot.cancel(); return; }
      const done = () => o.drop(to, copy);
      if (o.later) slot.finish(done); else { slot.end(); done(); }
    },
    cancel: () => { tidy(); card!.remove(); slot.cancel(); },
    click: () => o.click?.(copy),
  });
}

// ───────────── drags the browser runs ─────────────
let blank: HTMLImageElement | null = null;
if (typeof Image !== 'undefined') { blank = new Image(); blank.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'; }
/** Our card in place of the browser's see-through picture. Call it in `dragstart`; it goes by itself when the drag ends. */
export function nativeCard(e: DragEvent, o: CardOpts): DragCard {
  if (blank) e.dataTransfer?.setDragImage(blank, 0, 0);
  const card = new DragCard(o, e.clientX, e.clientY);
  const mv = (ev: DragEvent) => { if (ev.clientX || ev.clientY) card.move(ev.clientX, ev.clientY); };
  const end = () => { document.removeEventListener('dragover', mv, true); window.removeEventListener('dragend', end, true); window.removeEventListener('drop', end, true); window.removeEventListener('pointerdown', end, true); card.remove(); };
  document.addEventListener('dragover', mv, true);
  // `pointerdown`: a list drawn again mid-drag loses its dragend.
  for (const t of ['dragend', 'drop', 'pointerdown']) window.addEventListener(t, end, true);
  return card;
}

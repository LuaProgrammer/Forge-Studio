// The one drop-down list of the app: dropdowns, number-box presets, the zoom box and the color format menu all open
// this. It places itself below its anchor (above when there's no room), follows the keyboard, can be filtered live,
// and closes on a click elsewhere, Esc, blur or resize.
import { h } from './dom';
import { icon } from './host';

export interface ListItem {
  /** Value handed to `pick`; items without one are headings. */
  value?: string;
  label: string;
  icon?: string;
  /** Shown at the right (a shortcut, a unit…). */
  note?: string;
  disabled?: boolean;
  /** A heading above the next items. */
  group?: boolean;
  /** A separator line. */
  sep?: boolean;
  /** Shown when the pointer rests on it. */
  title?: string;
  /** A small color preview (any CSS background) before the label. */
  swatch?: string;
  /** Draw the label in this CSS font family (font lists preview each face here, never in the box itself). */
  font?: string;
}

export interface ListPop {
  el: HTMLElement;
  /** Show only items whose label contains `q` (case-insensitive); empty shows all. Returns the first match. */
  filter(q: string): ListItem | null;
  /** Mark an item as the keyboard's current one. */
  hot(value: string | null): void;
  /** Move the keyboard highlight; returns the new item. */
  step(dir: 1 | -1): ListItem | null;
  current(): ListItem | null;
  close(): void;
}

let openPop: ListPop | null = null;
/** The list that is open now, if any. */
export const currentList = () => openPop;

/** With `checked`, the list is a set of switches: each row shows its own check and a click toggles it without closing. */
export function openList(anchor: HTMLElement, items: ListItem[], o: { selected?: string | null; checked?: (v: string) => boolean; pick: (v: string) => void; onClose?: () => void; minWidth?: number; keys?: boolean; /** The anchor's own keys (Esc, Enter, arrows…), taken before anything around it sees them. */ onKey?: (e: KeyboardEvent) => void; cls?: string }): ListPop {
  openPop?.close();
  const r = anchor.getBoundingClientRect();
  const rows: { item: ListItem; el: HTMLElement }[] = [];
  let hotV: string | null = o.selected ?? null;
  const els = items.map((it) => {
    if (it.sep) return h('div', { class: 'dd-sep' });
    if (it.group || it.value === undefined) return h('div', { class: 'dd-group' }, it.label);
    const isOn = () => (o.checked ? o.checked(it.value!) : it.value === o.selected);
    const mark0 = () => (isOn() ? icon('check', 12) : !o.checked && it.icon ? icon(it.icon, 14) : null);
    const chk = h('i', { class: 'dd-check' }, mark0());
    const b = h('button', { class: `dd-item${isOn() ? ' on' : ''}${it.disabled ? ' disabled' : ''}${o.checked ? ' dd-multi' : ''}`, tabindex: '-1', title: it.title },
      chk,
      it.swatch ? h('b', { class: 'dd-sw', style: { background: it.swatch } }) : null,
      h('span', it.font ? { class: 'dd-font', style: { fontFamily: it.font } } : {}, it.label), it.note ? h('em', { class: 'dd-note' }, it.note) : null);
    b.addEventListener('pointerdown', (e) => e.preventDefault());
    b.onpointerenter = () => { hotV = it.value!; mark(); };
    b.onclick = () => {
      if (it.disabled) return;
      if (o.checked) { o.pick(it.value!); { const m = mark0(); if (m) chk.replaceChildren(m); else chk.replaceChildren(); } b.classList.toggle('on', isOn()); return; }
      pop.close(); o.pick(it.value!);
    };
    rows.push({ item: it, el: b });
    return b;
  });
  const empty = h('div', { class: 'dd-empty', hidden: true }, 'No match');
  const list = h('div', { class: `dd-list ${o.cls ?? ''}`.trim(), role: 'listbox' }, ...els, empty);
  list.addEventListener('pointerdown', (e) => e.preventDefault());
  document.body.append(list);
  const place = () => {
    const rr = anchor.getBoundingClientRect();
    list.style.minWidth = `${Math.max(rr.width, o.minWidth ?? 120)}px`;
    list.style.maxHeight = '';
    const lh = list.offsetHeight, below = window.innerHeight - rr.bottom - 6;
    const down = lh <= below || below > rr.top;
    list.style.left = `${Math.max(4, Math.min(rr.left, window.innerWidth - list.offsetWidth - 4))}px`;
    list.style.top = `${down ? rr.bottom + 2 : Math.max(4, rr.top - Math.min(lh, rr.top - 6) - 2)}px`;
    list.style.maxHeight = `${Math.max(120, down ? below : rr.top - 6)}px`;
  };
  void r;
  place();
  const visible = () => rows.filter((x) => !x.el.hidden && !x.item.disabled);
  const mark = () => rows.forEach((x) => x.el.classList.toggle('hot', x.item.value === hotV));
  const scroll = () => rows.find((x) => x.item.value === hotV)?.el.scrollIntoView({ block: 'nearest' });
  // The list is on its own in the page: a pop-up or window it belongs to must not take a press in it for one outside.
  const own = (e: Event) => { if (list.contains(e.target as Node)) { e.preventDefault(); e.stopImmediatePropagation(); } };
  const OWN_KEYS = new Set(['Escape', 'Enter', 'ArrowUp', 'ArrowDown', 'Tab', 'F4']);
  const ownKey = (e: KeyboardEvent) => { if (!OWN_KEYS.has(e.key) || !anchor.contains(e.target as Node)) return; o.onKey!(e); e.stopImmediatePropagation(); };
  const down = (e: Event) => { if (!list.contains(e.target as Node) && !anchor.contains(e.target as Node)) pop.close(); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); pop.close(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); pop.step(e.key === 'ArrowDown' ? 1 : -1); }
    if (e.key === 'Enter') { const c = pop.current(); if (c) { e.preventDefault(); e.stopPropagation(); pop.close(); o.pick(c.value!); } }
  };
  const closeOn = () => pop.close();
  window.addEventListener('pointerdown', own, true);
  if (o.onKey) window.addEventListener('keydown', ownKey, true);
  document.addEventListener('pointerdown', down, true);
  if (o.keys !== false) window.addEventListener('keydown', key, true);
  window.addEventListener('blur', closeOn);
  window.addEventListener('resize', closeOn);
  let closed = false;
  const pop: ListPop = {
    el: list,
    filter(q) {
      const t = q.trim().toLowerCase();
      let first: ListItem | null = null;
      for (const x of rows) { const ok = !t || x.item.label.toLowerCase().includes(t); x.el.hidden = !ok; if (ok && !first && !x.item.disabled) first = x.item; }
      // Prefer an item that starts with the text (autofill uses it).
      const starts = t ? rows.find((x) => !x.el.hidden && x.item.label.toLowerCase().startsWith(t))?.item : null;
      list.querySelectorAll<HTMLElement>('.dd-group, .dd-sep').forEach((g) => { g.hidden = !!t; });
      empty.hidden = rows.some((x) => !x.el.hidden);
      const best = starts ?? first;
      hotV = best?.value ?? null; mark(); scroll(); place();
      return best;
    },
    hot(v) { hotV = v; mark(); scroll(); },
    step(dir) {
      const v = visible(); if (!v.length) return null;
      const k = v.findIndex((x) => x.item.value === hotV);
      const n = v[Math.max(0, Math.min(v.length - 1, (k < 0 ? (dir > 0 ? -1 : v.length) : k) + dir))];
      hotV = n.item.value!; mark(); scroll();
      return n.item;
    },
    current() { return rows.find((x) => x.item.value === hotV && !x.el.hidden)?.item ?? null; },
    close() {
      if (closed) return; closed = true;
      window.removeEventListener('pointerdown', own, true);
      window.removeEventListener('keydown', ownKey, true);
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', closeOn);
      window.removeEventListener('resize', closeOn);
      list.remove();
      if (openPop === pop) openPop = null;
      o.onClose?.();
    },
  };
  mark(); scroll();
  openPop = pop;
  return pop;
}

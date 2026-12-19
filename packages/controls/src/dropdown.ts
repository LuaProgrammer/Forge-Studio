// Dropdown: a box you can type into. Typing filters the list live and autofills the top match, with the filled-in
// part selected so the next key simply replaces it; Enter (or leaving the box) takes the match, Esc goes back. The
// ▾ at the right opens the whole list. ↑/↓ step through the options, also with the list closed.
//
// A hidden <select> stays the source of truth (value + `change` events), so any <select> in the app becomes a
// Dropdown on its own (`installDropdowns`) and code that reads or sets `select.value` keeps working.
import { h } from './dom';
import { icon } from './host';
import { openList, currentList, type ListItem, type ListPop } from './listpop';

export interface DropOption { value: string; label: string; icon?: string; note?: string; disabled?: boolean; group?: string; /** A separator line instead of an option. */ sep?: boolean; /** CSS font family the list draws this option in (the box stays in the UI font). */ font?: string; /** A small color preview (any CSS background) before the label. */ swatch?: string }

export interface DropdownOptions {
  options?: DropOption[];
  value?: string;
  onChange?: (v: string) => void;
  title?: string;
  /** Leading label or icon inside the box. */
  label?: string;
  icon?: string;
  width?: number;
  cls?: string;
  /** false: no typing, a plain picker (still keyboard friendly). Default true. */
  editable?: boolean;
  /** Wrap an existing <select> instead of making one. */
  adopt?: HTMLSelectElement;
  /** Class and minimum width of the open list (e.g. a taller list for fonts). */
  listCls?: string;
  listWidth?: number;
  /** Fire `onChange` even when the picked value is the current one (a list of places to go, like the status bar's artboards). */
  repick?: boolean;
}

let measure: CanvasRenderingContext2D | null | undefined;
const NS = '__dd';
type Upgraded = HTMLSelectElement & { [NS]?: Dropdown };

export class Dropdown {
  readonly el: HTMLDivElement;
  readonly select: HTMLSelectElement;
  readonly input: HTMLInputElement;
  private pop: ListPop | null = null;
  private typed = false;
  private listCls?: string;
  private listWidth?: number;
  private repick = false;
  private onRepick?: (v: string) => void;

  constructor(o: DropdownOptions = {}) {
    const sel = o.adopt ?? h('select', { title: o.title ?? '' });
    this.listCls = o.listCls; this.listWidth = o.listWidth; this.repick = !!o.repick; this.onRepick = o.onChange;
    this.select = sel;
    if (!o.adopt && o.options) this.setOptions(o.options);
    if (o.value !== undefined) sel.value = o.value;
    this.input = h('input', { type: 'text', class: 'dd-in', spellcheck: 'false', autocomplete: 'off', title: sel.title || o.title || '' });
    if (o.editable === false) this.input.readOnly = true;
    const arrow = h('button', { class: 'dd-arrow', tabindex: '-1', title: 'Show all' }, icon('chevronDown', 10));
    const lead = o.icon ? h('span', { class: 'dd-lead' }, icon(o.icon, 13)) : o.label ? h('span', { class: 'dd-lead' }, o.label) : null;
    const cls = o.adopt ? Array.from(o.adopt.classList).filter((c) => c !== 'dd-native').join(' ') : '';
    this.el = h('div', { class: `dd ${cls} ${o.cls ?? ''}`.replace(/\s+/g, ' ').trim(), title: sel.title || o.title || '' }, lead, this.input, arrow);
    if (o.width) this.el.style.width = `${o.width}px`;
    if (o.adopt?.parentNode) o.adopt.replaceWith(this.el);
    this.el.append(sel);
    (sel as Upgraded)[NS] = this;
    this.watchValue();
    sel.addEventListener('change', () => this.sync());
    if (o.onChange) sel.addEventListener('change', () => o.onChange!(sel.value));

    arrow.addEventListener('pointerdown', (e) => { e.preventDefault(); if (sel.disabled) return; if (this.pop) { this.close(); return; } this.input.focus(); this.open(false); });
    this.input.addEventListener('pointerdown', (e) => {
      if (this.input.readOnly && !sel.disabled) { e.preventDefault(); this.input.focus(); if (this.pop) this.close(); else this.open(false); }
    });
    this.input.addEventListener('focus', () => {
      this.typed = false;
      if (this.input.readOnly) return;
      this.input.select();
      requestAnimationFrame(() => { if (document.activeElement === this.input && !this.typed) this.input.select(); });
    });
    this.input.addEventListener('input', (e) => this.onType((e as InputEvent).inputType ?? ''));
    this.input.addEventListener('keydown', (e) => this.onKey(e));
    this.input.addEventListener('blur', () => { if (this.typed) this.acceptTyped(); this.close(); this.sync(); });
    // While focused, the wheel anywhere over the box (its text, arrow or label) is the box's: it steps the option, or
    // the highlight in the open list (as ↑ / ↓ do). The scrolling panel around it never takes it.
    this.el.addEventListener('wheel', (e) => {
      if (document.activeElement !== this.input || sel.disabled) return;
      e.preventDefault(); e.stopPropagation();
      const dir = e.deltaY > 0 ? 1 : -1;
      if (this.pop) { const it = this.pop.step(dir); if (it && !this.input.readOnly) { this.input.value = it.label; this.input.select(); } }
      else this.stepValue(dir);
    }, { passive: false });
    // Options that are added, renamed or removed later show up by themselves.
    new MutationObserver(() => this.sync()).observe(sel, { childList: true, subtree: true, characterData: true });
    // The app can step it from outside too (the wheel over a dropdown that isn't focused).
    (this.el as HTMLElement & { __wheelStep?: (dir: number) => void }).__wheelStep = (dir) => { if (!sel.disabled && !this.pop) this.stepValue(dir); };
    this.sync();
  }

  /** The options as list items (read from the <select>, so changes to it show up). */
  private items(): ListItem[] {
    const out: ListItem[] = [];
    for (const ch of Array.from(this.select.children)) {
      if (ch instanceof HTMLOptGroupElement) { out.push({ label: ch.label, group: true }); for (const op of Array.from(ch.children)) if (op instanceof HTMLOptionElement) out.push(this.item(op)); }
      else if (ch instanceof HTMLOptionElement) out.push(this.item(ch));
    }
    return out;
  }
  private item(op: HTMLOptionElement): ListItem { if (op.dataset.sep) return { label: '', sep: true }; return { value: op.value, label: op.textContent ?? '', disabled: op.disabled, icon: op.dataset.icon || undefined, note: op.dataset.note, font: op.dataset.font, swatch: op.dataset.swatch, title: op.title || undefined }; }
  private labelOf(v: string) { return Array.from(this.select.options).find((x) => x.value === v)?.textContent ?? ''; }

  private open(filtered: boolean) {
    this.close();
    this.pop = openList(this.el, this.items(), { selected: this.select.value, keys: false, onKey: (e) => this.onKey(e), cls: this.listCls, minWidth: this.listWidth, pick: (v) => { this.typed = false; this.choose(v); this.input.select(); }, onClose: () => { this.pop = null; this.el.classList.remove('open'); } });
    this.el.classList.add('open');
    if (filtered) this.pop.filter(this.typedText());
  }
  private close() { if (this.pop) { const p = this.pop; this.pop = null; p.close(); } }
  /** What the person typed (the autofilled tail is selected, so it's left out). */
  private typedText() { const v = this.input.value, a = this.input.selectionStart ?? v.length, b = this.input.selectionEnd ?? v.length; return b === v.length && a < b ? v.slice(0, a) : v; }

  private onType(kind: string) {
    if (this.input.readOnly) return;
    this.typed = true;
    const q = this.input.value;
    if (!this.pop) this.open(true);
    const best = this.pop!.filter(q);
    // Autofill: complete the top match and select the rest (not while deleting, or Backspace would never get anywhere).
    if (best && q && !kind.startsWith('delete') && best.label.toLowerCase().startsWith(q.toLowerCase())) {
      this.input.value = best.label;
      this.input.setSelectionRange(q.length, best.label.length);
    }
  }
  private acceptTyped() {
    this.typed = false;
    const t = this.typedText().trim().toLowerCase(), full = this.input.value.trim().toLowerCase();
    const opts = Array.from(this.select.options).filter((x) => !x.disabled);
    const hit = opts.find((x) => (x.textContent ?? '').toLowerCase() === full) ?? (t ? opts.find((x) => (x.textContent ?? '').toLowerCase().startsWith(t)) ?? opts.find((x) => (x.textContent ?? '').toLowerCase().includes(t)) : undefined);
    if (hit) this.choose(hit.value); else this.sync();
  }
  private onKey(e: KeyboardEvent) {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault(); this.typed = false; this.sync();
      // First Esc closes the list (or undoes the typing), the next one leaves the box.
      if (this.pop) { this.close(); this.input.select(); } else this.input.blur();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      const c = this.pop?.current();
      if (c?.value !== undefined) { this.typed = false; this.choose(c.value); } else if (this.typed) this.acceptTyped();
      this.close(); this.input.select();
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (e.altKey && !this.pop) { this.open(false); return; }
      if (this.pop) { const it = this.pop.step(e.key === 'ArrowDown' ? 1 : -1); if (it && !this.input.readOnly) { this.input.value = it.label; this.input.select(); } }
      else this.stepValue(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key === 'F4') { e.preventDefault(); if (this.pop) this.close(); else this.open(false); return; }
    if (e.key === 'Tab' && this.pop) { const c = this.pop.current(); if (c?.value !== undefined && this.typed) { this.typed = false; this.choose(c.value); } this.close(); }
    if ((e.key === ' ' || e.key === 'Enter') && this.input.readOnly) { e.preventDefault(); this.open(false); }
  }
  private stepValue(dir: number) {
    const opts = Array.from(this.select.options).filter((x) => !x.disabled);
    const k = opts.findIndex((x) => x.value === this.select.value);
    const n = opts[Math.max(0, Math.min(opts.length - 1, k + dir))];
    if (n) { this.choose(n.value); if (document.activeElement === this.input) this.input.select(); }
  }
  /** Pick a value as if the person did (fires the select's input/change). */
  choose(v: string) {
    if (v === this.select.value && this.repick) this.onRepick?.(v);
    if (v !== this.select.value) {
      this.keepFocus(() => {
        this.select.value = v;
        this.select.dispatchEvent(new Event('input', { bubbles: true }));
        this.select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    }
    this.sync();
  }
  /**
   * A change often redraws the panel around the box (a grid kind shows other rows), and the box that has focus is then
   * a new one. The focus stays with the person until they move it: the box at the same place takes it.
   */
  private keepFocus(change: () => void) {
    if (document.activeElement !== this.input) { change(); return; }
    const chain: { anc: Element; idx: number }[] = [];
    for (let a = this.el.parentElement; a; a = a.parentElement) chain.push({ anc: a, idx: Array.from(a.querySelectorAll('.dd')).indexOf(this.el) });
    change();
    const restore = () => {
      if (this.input.isConnected) return;
      const ae = document.activeElement;
      if (ae && ae !== document.body && ae !== document.documentElement) return; // focus went somewhere on purpose
      const at = chain.find((c) => c.anc.isConnected);
      if (!at) return;
      const all = Array.from(at.anc.querySelectorAll<HTMLElement>('.dd'));
      const same = (d: HTMLElement | undefined) => !!d && d.title === this.el.title;
      const pick = same(all[at.idx]) ? all[at.idx] : all.find((d) => d.title && d.title === this.el.title) ?? all[at.idx];
      const inp = pick?.querySelector<HTMLInputElement>('input.dd-in');
      if (inp && !inp.disabled) inp.focus();
    };
    restore();
    requestAnimationFrame(restore);
  }

  get value() { return this.select.value; }
  set value(v: string) { this.select.value = v; }
  setOptions(opts: DropOption[]) {
    const groups = new Map<string, HTMLOptGroupElement>();
    const els: HTMLElement[] = [];
    for (const op of opts) {
      const o = h('option', { value: op.value }, op.label);
      if (op.disabled) o.disabled = true;
      if (op.sep) { o.disabled = true; o.dataset.sep = '1'; }
      if (op.icon) o.dataset.icon = op.icon;
      if (op.note) o.dataset.note = op.note;
      if (op.font) o.dataset.font = op.font;
      if (op.swatch) o.dataset.swatch = op.swatch;
      if (op.group) { let g = groups.get(op.group); if (!g) { g = h('optgroup', { label: op.group }); groups.set(op.group, g); els.push(g); } g.append(o); }
      else els.push(o);
    }
    const v = this.select.value;
    this.select.replaceChildren(...els);
    if (v) this.select.value = v;
    if (this.input) this.sync();
  }
  /** As wide as its longest option, like the browser's own (`--dd-w`; see installDropdowns). */
  fit() {
    if (!this.el.isConnected) return;
    const cs = getComputedStyle(this.input), c = (measure ??= document.createElement('canvas').getContext('2d'));
    if (!c) return;
    c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const w = Math.max(0, ...Array.from(this.select.options, (o) => c.measureText(o.textContent ?? '').width));
    this.el.style.setProperty('--dd-w', `${Math.ceil(w) + 32}px`);
  }
  /** Show the selected option's label (not while the person is typing). */
  sync() {
    this.el.classList.toggle('disabled', this.select.disabled);
    this.input.disabled = this.select.disabled;
    if (this.typed && document.activeElement === this.input) return;
    const t = this.labelOf(this.select.value);
    if (this.input.value !== t) this.input.value = t;
    // An option with a color preview shows it in the box too.
    const sw = this.select.selectedOptions[0]?.dataset.swatch;
    let chip = this.el.querySelector<HTMLElement>(':scope > .dd-chip');
    if (sw && !chip) { chip = h('b', { class: 'dd-sw dd-chip' }); this.el.prepend(chip); }
    if (chip) { chip.hidden = !sw; if (sw) chip.style.background = sw; }
    this.input.title = this.select.title || t;
  }
  /** `select.value = …` / `selectedIndex = …` from other code redraw the box too. */
  private watchValue() {
    const sel = this.select, proto = HTMLSelectElement.prototype;
    const dv = Object.getOwnPropertyDescriptor(proto, 'value')!, di = Object.getOwnPropertyDescriptor(proto, 'selectedIndex')!, dd = Object.getOwnPropertyDescriptor(proto, 'disabled')!;
    const self = this;
    Object.defineProperty(sel, 'value', { configurable: true, get() { return dv.get!.call(this); }, set(v) { dv.set!.call(this, v); self.sync(); } });
    Object.defineProperty(sel, 'selectedIndex', { configurable: true, get() { return di.get!.call(this); }, set(v) { di.set!.call(this, v); self.sync(); } });
    Object.defineProperty(sel, 'disabled', { configurable: true, get() { return dd.get!.call(this); }, set(v) { dd.set!.call(this, v); self.sync(); } });
  }
}

/** The Dropdown wrapping a <select>, if it has been upgraded. */
export const dropdownOf = (sel: HTMLSelectElement) => (sel as Upgraded)[NS] ?? null;

/** Turn a <select> into a Dropdown in place (no-op when done already, or marked `dd-native`). */
export function upgradeSelect(sel: HTMLSelectElement): Dropdown | null {
  if ((sel as Upgraded)[NS] || sel.multiple || sel.classList.contains('dd-native') || sel.closest('.dd')) return (sel as Upgraded)[NS] ?? null;
  return new Dropdown({ adopt: sel, editable: sel.options.length > 6 || sel.dataset.editable === 'true' ? true : sel.dataset.editable !== 'false' });
}

/** Every <select> that enters the page becomes a Dropdown. `fit`: each gets its longest option's width (`--dd-w`). */
export function installDropdowns(o: { fit?: boolean } = {}) {
  const up = (s: HTMLSelectElement) => {
    const d = upgradeSelect(s);
    if (!d || !o.fit) return;
    d.fit();
    new MutationObserver(() => d.fit()).observe(s, { childList: true, subtree: true, characterData: true });
  };
  const run = (root: ParentNode) => root.querySelectorAll?.('select').forEach((s) => { if (!dropdownOf(s as HTMLSelectElement)) up(s as HTMLSelectElement); });
  run(document);
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of Array.from(m.addedNodes)) {
      if (n instanceof HTMLSelectElement) { if (!dropdownOf(n)) up(n); }
      else if (n instanceof HTMLElement && n.firstElementChild) run(n);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

export { currentList };

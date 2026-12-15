// NumberBox: the one number input of the app — (label or icon) › number › unit, in a single rounded box.
//  • drag the label, or across the box, to scrub (Shift fine, Ctrl coarse; the pointer glides past the screen edge)
//  • a click without dragging types; ↑/↓ and the wheel (while focused) step; Enter applies, Esc cancels
//  • math works (`120/3+4`), and so do references to object properties: `Rect.rotation + 15`, `[Rect 2].w / 2`
//  • Ctrl+V after copying objects writes the reference to the matching property (Rotation gets `Rect.rotation`,
//    X gets `Rect.x`…); edit it like any expression, Enter applies its value
//  • optional presets behind a ▾ at the right (stroke weights, zoom levels…)
//  • optional default (`reset`): a reset arrow shows at the far right while the value differs from it, like the
//    Slider's; the box's right-click menu has "Reset to …" too. Only for values whose default isn't 0.
// Plain <input type=number> elements made anywhere with `h()` get the same behavior through `enhanceNumberInput`.
import { h } from './dom';
import { icon, refs } from './host';
import { dragRateFor, evalMath, glideDrag, hasReference, isPlainNumber, setNumberEnhancer, type RefResolver } from './mathfield';
import { openList, type ListItem } from './listpop';

export const fmtNum = (v: number, decimals = 2) => { const k = 10 ** decimals; const r = Math.round(v * k) / k; return Object.is(r, -0) ? '0' : String(r); };

export interface NumberBoxOptions {
  label?: string;
  icon?: string;
  /** Turns the icon (corner radius icons reuse one glyph). */
  iconRotate?: number;
  title?: string;
  get: () => number;
  /** `final` is false while scrubbing / typing and true when the change is done (for undo). */
  set: (v: number, final: boolean) => void;
  min?: number; max?: number; step?: number;
  /** Shown after the number, inside the box (`°`, `%`, `px`). */
  suffix?: string;
  decimals?: number;
  /** Whole numbers only (counts, seeds, sizes in pixels…): a typed or dragged fraction rounds to the nearest. On by itself when `decimals` is 0. */
  integer?: boolean;
  /** The object property this box shows (for Ctrl+V of copied objects); guessed from the label when left out. */
  prop?: string | null;
  /** Document px per shown unit, for lengths (references resolve in px). */
  unitScale?: () => number;
  /** A stored value in the box's own unit (boxes that show 0–1 for pixels), for references. */
  refUnit?: (raw: number) => number;
  /** True while the box shows no number (the selected objects differ); `placeholder` stands in for it. */
  blank?: () => boolean;
  placeholder?: string;
  /** How the value is written (default: the number and `suffix`). What it ends with may be typed or left out. */
  format?: (v: number) => string;
  /** Values under ▾ at the right. */
  presets?: (number | { label: string; value?: number; run?: () => void; icon?: string } | null)[];
  /** Extra class on the box. */
  cls?: string;
  /** Fixed width in px. */
  width?: number;
  /** Apply plain numbers while typing (default true). */
  live?: boolean;
  disabled?: () => boolean;
  /** Units per pixel when dragging (default: `step`). */
  dragRate?: number;
  /** Shape a dragged / wheeled value (snap the canvas rotation to 15°; Alt held = free). */
  quantize?: (v: number, alt: boolean) => number;
  /** Right-click puts this value back. */
  resetTo?: number;
  /**
   * The default value: a reset arrow shows at the far right of the box while the value differs from it (as on the
   * Slider), and the box's right-click menu offers it. Meant for values whose default isn't 0.
   */
  reset?: number | (() => number | null);
  /** The wheel steps the value even when the box isn't focused (status bar boxes). */
  wheelAlways?: boolean;
}

/** A resolver turning `Name.prop` into a number in the box's own unit. */
export function refResolver(unitScale?: () => number, refUnit?: (raw: number) => number): RefResolver {
  return (name, prop) => {
    const r = refs.resolve(name, prop);
    if (!r) return null;
    if (refUnit) return refUnit(r.value);
    return r.length && unitScale ? r.value / (unitScale() || 1) : r.value;
  };
}

export class NumberBox {
  readonly el: HTMLDivElement;
  readonly input: HTMLInputElement;
  private hint: HTMLElement;
  private o: NumberBoxOptions;
  private resolve: RefResolver;
  private editing = false;

  constructor(o: NumberBoxOptions) {
    const prop = o.prop === undefined ? refs.guess(o.label ?? '', o.title ?? '') : o.prop;
    // Every box has sensible ends even when its caller left them out: a percentage can't leave 0–100, lengths such as
    // a corner radius or a stroke width can't go negative.
    const caps = prop ? refs.ends(prop) : undefined;
    if (o.suffix?.trim() === '%' && prop === 'opacity') o = { ...o, min: o.min ?? 0, max: o.max ?? 100 };
    else if (caps) o = { ...o, min: o.min ?? caps[0], max: o.max ?? caps[1] };
    const integer = o.integer ?? o.decimals === 0;
    if (integer) o = { ...o, integer, decimals: 0 };
    this.o = o;
    this.resolve = refResolver(o.unitScale, o.refUnit);
    this.input = h('input', { type: 'text', class: 'nb-in', spellcheck: 'false', inputmode: 'decimal', autocomplete: 'off', 'aria-label': o.title ?? o.label ?? 'Number' });
    this.input.dataset.prop = prop ?? '';
    this.hint = h('span', { class: 'nb-eval', hidden: true });
    let lab: HTMLElement | null = null;
    if (o.icon || o.label) {
      const ic = o.icon ? icon(o.icon, 13) : null;
      if (ic && o.iconRotate) ic.style.transform = `rotate(${o.iconRotate}deg)`;
      lab = h('label', { class: 'nb-lab', title: `${o.title ?? o.label ?? ''} — drag to change` }, ic ?? o.label!);
    }
    const caret = o.presets?.length ? h('button', { class: 'nb-drop', tabindex: '-1', title: `${o.title ?? o.label ?? ''} presets` }, icon('chevronDown', 9)) : null;
    this.resetBtn = o.reset !== undefined ? h('button', { class: 'nb-reset', tabindex: '-1', hidden: true }, icon('undo', 11)) : null;
    if (this.resetBtn) {
      this.resetBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
      this.resetBtn.addEventListener('click', (e) => { e.stopPropagation(); this.reset(); });
    }
    this.el = h('div', { class: `nb${o.cls ? ` ${o.cls}` : ''}${lab ? '' : ' no-lab'}`, title: o.title ?? '' }, lab, this.input, this.hint, caret, this.resetBtn);
    if (o.width) this.el.style.width = `${o.width}px`;
    (this.el as HTMLElement & { __nb?: NumberBox }).__nb = this;

    enhanceNumberInput(this.input, {
      step: () => o.step ?? 1, min: () => o.min, max: () => o.max, prop: () => prop, resolve: this.resolve, integer: () => integer,
      scrub: (v, final) => { this.apply(v, final); },
      current: () => o.get(),
      dragRate: o.dragRate ?? dragRateFor(o.step ?? 1, o.min, o.max), quantize: o.quantize, wheelAlways: o.wheelAlways, write: o.format,
    });
    // While focused, the wheel over any part of the box (label, unit, arrows) steps it like over the number itself.
    this.el.addEventListener('wheel', (e) => {
      if (document.activeElement !== this.input || e.target === this.input) return;
      e.preventDefault(); e.stopPropagation();
      this.input.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, deltaX: e.deltaX, deltaMode: e.deltaMode, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, cancelable: true }));
    }, { passive: false });
    if (o.placeholder) this.input.placeholder = o.placeholder;
    if (o.resetTo !== undefined) this.el.addEventListener('contextmenu', (e) => { e.preventDefault(); e.stopPropagation(); this.input.blur(); this.apply(o.resetTo!, true); });
    this.input.addEventListener('focus', () => {
      this.editing = true; this.applied = null; this.input.value = this.text(); this.input.select();
      const v0 = this.input.value;
      requestAnimationFrame(() => { if (document.activeElement === this.input && this.input.value === v0) this.input.select(); });
    });
    this.input.addEventListener('input', () => {
      this.applied = null;
      const t = this.strip(this.input.value);
      const isRef = hasReference(t);
      if (isRef) { const v = evalMath(t, this.resolve); this.hint.hidden = false; this.hint.textContent = v === null ? '?' : `= ${fmtNum(v, o.decimals)}${o.suffix ?? ''}`; this.el.classList.toggle('nb-bad', v === null); }
      else { this.hint.hidden = true; this.el.classList.remove('nb-bad'); }
      if (o.live !== false && isPlainNumber(t)) this.apply(parseFloat(t), false, false);
    });
    this.input.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); this.commit(); this.input.blur(); }
      if (e.key === 'Escape') { e.preventDefault(); this.editing = false; this.pending = null; this.input.value = this.text(); this.hint.hidden = true; this.input.blur(); }
    });
    this.input.addEventListener('change', () => this.commit());
    this.input.addEventListener('blur', () => { this.editing = false; this.pending = null; this.hint.hidden = true; this.el.classList.remove('nb-bad'); this.input.value = this.text(); });
    if (lab) {
      lab.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || o.disabled?.()) return;
        let v = o.get();
        const rate = o.dragRate ?? dragRateFor(o.step ?? 1, o.min, o.max);
        // (The running value stays unrounded, so a whole-number box still moves with a slow drag.)
        glideDrag(lab!, e, (dx) => { v = this.limit(v + dx * rate); this.apply(this.snapStep(v), false); }, () => this.apply(this.snapStep(v), true));
      });
      lab.addEventListener('dblclick', () => this.focus());
    }
    if (caret) caret.addEventListener('click', () => this.openPresets(caret));
    this.sync();
  }

  private resetBtn: HTMLButtonElement | null;
  /** The default value (null when the box has none). */
  defaultValue(): number | null { const r = this.o.reset; return r === undefined ? null : typeof r === 'function' ? r() : r; }
  /** Put the default back (one undo step). */
  reset() { const d = this.defaultValue(); if (d === null) return; this.input.blur(); this.apply(d, true); this.sync(); }
  /** The default as the box writes it (for the reset button's tooltip and menu). */
  defaultText() { const d = this.defaultValue(); return d === null ? '' : `${fmtNum(d, this.o.decimals)}${this.o.suffix ?? ''}`; }

  private limit(v: number) { return Math.min(this.o.max ?? Infinity, Math.max(this.o.min ?? -Infinity, v)); }
  /** Within the ends, and a whole number when the box takes only those. */
  private clamp(v: number) { return this.limit(this.o.integer ? Math.round(v) : v); }
  /** A dragged value lands on the box's own precision (no 37.250000001). */
  private snapStep(v: number) { const d = this.o.decimals ?? 2, k = 10 ** d; return this.clamp(Math.round(v * k) / k); }
  private strip(t: string) { const sfx = this.o.format ? /[^\d.,)\]]*$/.exec(this.text())![0].trim() : this.o.suffix; return (sfx && t.trim().endsWith(sfx) ? t.trim().slice(0, -sfx.length) : t).trim(); }
  /**
   * The value of a drag, wheel or typing still under way. The box shows it even when its setter only takes values at
   * the end (or stores them rounded), so every box follows the pointer live instead of jumping on release.
   */
  private pending: number | null = null;
  private text() {
    if (this.pending === null && this.o.blank?.()) return '';
    if (this.o.format) return this.o.format(this.pending ?? this.o.get());
    return `${fmtNum(this.pending ?? this.o.get(), this.o.decimals)}${this.o.suffix ?? ''}`;
  }
  private apply(v: number, final: boolean, show = true) {
    if (!Number.isFinite(v)) return;
    const c = this.clamp(v);
    this.pending = final ? null : c;
    this.o.set(c, final);
    if (show && document.activeElement !== this.input) this.input.value = this.text();
    this.syncReset();
  }
  private syncReset() {
    if (!this.resetBtn) return;
    const d = this.defaultValue(), k = 10 ** (this.o.decimals ?? 2);
    const same = d === null || !!this.o.blank?.() || Math.round(this.o.get() * k) === Math.round(d * k);
    this.resetBtn.hidden = same || !!this.o.disabled?.();
    this.el.classList.toggle('nb-changed', !same);
    if (!same) this.resetBtn.title = `Reset to the default (${this.defaultText()})`;
  }
  private commit() {
    // (Enter applies, then leaving the box reports the same text once more: that is not a second change.)
    if (this.input.value === this.applied) return;
    const v = evalMath(this.strip(this.input.value), this.resolve);
    if (v !== null) this.apply(v, true, false);
    this.hint.hidden = true;
    this.el.classList.remove('nb-bad');
    this.applied = this.input.value = this.text();
  }
  private applied: string | null = null;
  private openPresets(_anchor: HTMLElement) {
    const ps = this.o.presets ?? [];
    const items: ListItem[] = [];
    const runs = new Map<string, () => void>();
    ps.forEach((p, i) => {
      if (p === null) { items.push({ label: '', group: true }); return; }
      if (typeof p === 'number') { items.push({ value: `n${i}`, label: `${fmtNum(p, this.o.decimals)}${this.o.suffix ?? ''}` }); runs.set(`n${i}`, () => this.apply(p, true)); return; }
      items.push({ value: `n${i}`, label: p.label, icon: p.icon }); runs.set(`n${i}`, () => (p.run ? p.run() : p.value !== undefined && this.apply(p.value, true)));
    });
    const cur = this.o.get();
    const sel = ps.findIndex((p) => (typeof p === 'number' ? p === cur : p?.value === cur));
    openList(this.el, items, { selected: sel >= 0 ? `n${sel}` : null, pick: (v) => { runs.get(v)?.(); this.sync(); }, minWidth: 90 });
  }

  /** Show the current value (skipped while the box is being edited). */
  sync() {
    const dis = !!this.o.disabled?.();
    this.el.classList.toggle('disabled', dis);
    this.input.disabled = dis;
    this.syncReset();
    if (this.editing || document.activeElement === this.input) return;
    const t = this.text();
    if (this.input.value !== t) this.input.value = t;
  }
  focus() { this.input.focus(); }
  /** Change the ends (a range that follows something else, like a composition's length). */
  setRange(min?: number, max?: number) { this.o.min = min; this.o.max = max; }
  /** Change what the box reads and writes (reuse one box for another value). */
  rebind(get: () => number, set: (v: number, final: boolean) => void) { this.o.get = get; this.o.set = set; this.sync(); }
}

interface EnhanceCfg {
  step: () => number; min: () => number | undefined; max: () => number | undefined;
  prop: () => string | null; resolve: RefResolver;
  /** Scrub / wheel / arrows: by default writes the input and fires input/change events. */
  scrub?: (v: number, final: boolean) => void;
  current?: () => number;
  dragRate?: number;
  quantize?: (v: number, alt: boolean) => number;
  wheelAlways?: boolean;
  integer?: () => boolean;
  /** How the box writes a value. */
  write?: (v: number) => string;
}

/**
 * The shared behavior of every number box: drag across to scrub, wheel / arrows step, math and references on change,
 * Ctrl+V of copied objects. Works on a bare <input> (older code builds them with `h('input', { type: 'number' })`).
 */
export function enhanceNumberInput(input: HTMLInputElement, cfg?: Partial<EnhanceCfg>) {
  input.type = 'text';
  input.inputMode = 'decimal';
  input.classList.add('num');
  input.spellcheck = false;
  const num = (a: string) => { const v = parseFloat(input.getAttribute(a) ?? ''); return Number.isNaN(v) ? undefined : v; };
  const c: EnhanceCfg = {
    step: () => num('step') ?? 1, min: () => num('min'), max: () => num('max'),
    prop: () => input.dataset.prop || refs.guess(input.closest('.field, .nb')?.querySelector('label')?.textContent ?? '', input.title || input.closest('[title]')?.getAttribute('title') || ''),
    resolve: refResolver(),
    // A bare <input data-integer> takes whole numbers only.
    integer: () => input.dataset.integer !== undefined,
    ...cfg,
  };
  const whole = (v: number) => (c.integer?.() ? Math.round(v) : v);
  /** One wheel notch or arrow press (never less than 1 for whole numbers). */
  const notch = (k: number) => (c.integer?.() ? Math.max(1, Math.round(c.step() * k)) : c.step() * k);
  const clamp = (v: number) => { const lo = c.min(), hi = c.max(); if (lo !== undefined) v = Math.max(lo, v); if (hi !== undefined) v = Math.min(hi, v); return v; };
  const write = (v: number) => c.write?.(v) ?? fmtNum(v) + (input.value.match(/[^\d.\s-]+$/)?.[0] ?? '');
  const cur = () => c.current?.() ?? evalMath(input.value, c.resolve) ?? 0;
  const put = (v: number, final: boolean) => {
    v = whole(v);
    if (c.scrub) { c.scrub(v, final); return; }
    input.value = fmtNum(v, 4);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    if (final) input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  if (!cfg) {
    // Bare inputs: the expression becomes its value before the field's own change listeners run.
    input.addEventListener('change', () => {
      const int = input.dataset.integer !== undefined;
      if (isPlainNumber(input.value) && !int) return;
      const v = evalMath(input.value, c.resolve);
      if (v !== null) input.value = fmtNum(v, int ? 0 : 4);
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !isPlainNumber(input.value)) { const v = evalMath(input.value, c.resolve); if (v !== null) input.value = fmtNum(v, 4); } });
  }
  input.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || document.activeElement === input || input.disabled || input.readOnly) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let started = false;
    let v = cur();
    const pre = (ev: PointerEvent) => {
      if (started || Math.abs(ev.clientX - x0) + Math.abs(ev.clientY - y0) < 3) return;
      started = true;
      window.removeEventListener('pointermove', pre, true);
      window.removeEventListener('pointerup', click, true);
      const q = (x: number, alt: boolean) => (c.quantize ? c.quantize(x, alt) : x);
      let alt = ev.altKey;
      const rate = c.dragRate ?? dragRateFor(c.step(), c.min(), c.max());
      const tidy = (x: number) => clamp(Math.round(x * 1e4) / 1e4);
      glideDrag(input, ev, (dx, mev) => { alt = mev.altKey; v = clamp(v + dx * rate); put(q(tidy(v), alt), false); }, () => put(q(tidy(v), alt), true));
    };
    const click = () => {
      window.removeEventListener('pointermove', pre, true);
      window.removeEventListener('pointerup', click, true);
      if (!started) { input.focus(); input.select(); }
    };
    window.addEventListener('pointermove', pre, true);
    window.addEventListener('pointerup', click, true);
  });
  input.addEventListener('wheel', (e) => {
    if ((document.activeElement !== input && !c.wheelAlways) || input.disabled || input.readOnly) return;
    e.preventDefault(); e.stopPropagation();
    const k = e.shiftKey ? 10 : e.ctrlKey ? 0.1 : 1;
    const v = whole(clamp(cur() + (e.deltaY < 0 ? 1 : -1) * notch(k)));
    put(c.quantize ? c.quantize(v, e.altKey) : v, true);
    if (c.scrub) input.value = write(v);
  }, { passive: false });
  input.addEventListener('keydown', (e) => {
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.defaultPrevented && !hasReference(input.value)) {
      e.preventDefault();
      const v = whole(clamp(cur() + (e.key === 'ArrowUp' ? 1 : -1) * notch(e.shiftKey ? 10 : 1)));
      put(v, true);
      if (c.scrub) { input.value = write(v); input.select(); }
    }
  });
  // Ctrl+V of copied objects: the reference to the matching property (`Rect.rotation`), ready to edit.
  input.addEventListener('paste', (e) => {
    const text = e.clipboardData?.getData('text/plain') ?? '';
    if (!refs.isObjectPaste(text)) return;
    e.preventDefault();
    const ref = refs.paste(c.prop());
    if (!ref) { input.closest('.nb, .field')?.classList.add('nb-miss'); setTimeout(() => input.closest('.nb, .field')?.classList.remove('nb-miss'), 500); return; }
    const a = input.selectionStart ?? 0, b = input.selectionEnd ?? input.value.length;
    const all = a === 0 && b === input.value.length;
    input.setRangeText(ref, all ? 0 : a, all ? input.value.length : b, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

setNumberEnhancer((input) => enhanceNumberInput(input));

/**
 * Every <input type=number> that shows up anywhere (made by an extension, a pasted page, code that didn't use `h()`)
 * gets the number box behavior too: drag to scrub, wheel and ↑/↓ to step, math. The browser's own spinner number
 * fields ignore all of that, which is why such boxes felt dead.
 */
export function installNumberInputs() {
  const fix = (i: HTMLInputElement) => { if (i.type === 'number' && !i.dataset.nbDone) { i.dataset.nbDone = '1'; enhanceNumberInput(i); } };
  const run = (root: ParentNode) => root.querySelectorAll?.('input[type="number"]').forEach((x) => fix(x as HTMLInputElement));
  run(document);
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of Array.from(m.addedNodes)) {
      if (n instanceof HTMLInputElement) fix(n);
      else if (n instanceof HTMLElement && n.firstElementChild) run(n);
    }
  }).observe(document.body, { childList: true, subtree: true });
}

// Slider (two lines): the name and a number box on top, a thin line with a ring knob below.
//  • press the line to jump there, then drag (relative, gliding past the screen edge; Shift fine, Ctrl coarse steps)
//  • drag the name to scrub, double-click it to type; the number box is a NumberBox (math, references, Ctrl+V)
//  • right-click resets to the default; typing past the end moves the end there for the session
import { h } from './dom';
import { icon } from './host';
import { glideDrag } from './mathfield';
import { NumberBox } from './numbox';

export interface SliderOptions {
  label: string;
  get: () => number;
  set: (v: number, final: boolean) => void;
  min: number; max: number; step?: number;
  suffix?: string; decimals?: number; title?: string;
  /** Whole numbers only, as shown (after `scale`): track, name drag, typing and wheel all snap. On by itself when `decimals` is 0. */
  integer?: boolean;
  /** Right-click goes back to this (default: the value when the slider was made; null or an undefined result: no reset). */
  def?: number | null | (() => number | undefined);
  /** Typed values may go this far (default: 10× the end; never past `max` when `hardMax` is set). */
  hardMax?: number;
  /** Lowest value that can be typed (default: `min`). */
  hardMin?: number;
  /** The line ends here, before `max` (values in between are typed or stepped to). */
  softMax?: number;
  /** How the line spreads its values: 'log' gives small ones most of it (`min` above 0), a number above 1 is a power curve. */
  curve?: 'log' | number;
  /** Smaller, for bars and pop-ups. */
  compact?: boolean;
  /** CSS background of the line (color sliders). */
  track?: () => string;
  prop?: string | null;
  disabled?: () => boolean;
  cls?: string;
  /** The number box shows value × scale + offset (a 0…1 value as a percentage: scale 100). */
  scale?: number;
  offset?: number;
  /** How the number box writes a value (default: the number and `suffix`). */
  format?: (v: number) => string;
  /** Apply plain numbers while typing (default true). */
  live?: boolean;
  /** Keep an end that was moved by typing under this name (default: the label and its ends). Asked once the slider is in the page. */
  rangeKey?: (el: HTMLElement) => string;
  /** Right-click resets (default). False leaves it to a menu of the row's own. */
  menuReset?: (el: HTMLElement) => boolean;
  /** Dragging with Shift goes between steps (a hundredth of one). */
  fine?: boolean;
  /** The line can be reached with Tab. */
  tab?: boolean;
}

const RANGES = new Map<string, number>();

export class Slider {
  readonly el: HTMLDivElement;
  readonly box: NumberBox;
  private fill: HTMLElement;
  private knob: HTMLElement;
  private trackEl: HTMLElement;
  /** Where the line ends now. */
  private hi: number;
  private hard: number;
  private o: SliderOptions;
  private first: number;
  private resetBtn: HTMLButtonElement | null;
  private key = '';
  private looked = false;

  constructor(o: SliderOptions) {
    this.o = o;
    this.first = o.get();
    this.hi = o.softMax ?? o.max;
    // Fractions (opacity…) never pass their end; other values may be typed up to ten times past it.
    const hard = this.hard = o.hardMax ?? (o.suffix === '%' && o.min >= 0 && o.max <= 100 ? o.max : o.max > 0 ? o.max * 10 : o.max);
    this.fill = h('div', { class: 'sl-fill' });
    this.knob = h('div', { class: 'sl-knob' });
    this.trackEl = h('div', { class: 'sl-track', role: 'slider', tabindex: o.tab ? '0' : '-1', 'aria-label': o.label, 'aria-valuemin': String(o.min), 'aria-valuemax': String(o.max) }, this.fill, this.knob);
    const name = h('span', { class: 'sl-t sl-scrub', title: `${o.title ?? o.label} — drag to change, double-click to type${o.def === null ? '' : ', right-click to reset'}` }, o.label);
    const k = o.scale ?? 1, b = o.offset ?? 0, step = o.step ?? 1;
    const decimals = o.decimals ?? (k !== 1 ? 0 : undefined);
    const integer = o.integer ?? decimals === 0;
    const show = (v: number) => v * k + b, lo = show(o.hardMin ?? o.min), top = show(hard);
    this.box = new NumberBox({
      get: () => show(o.get()), min: Math.min(lo, top), max: Math.max(lo, top), step: integer ? Math.max(1, Math.round(Math.abs(step * k))) : Math.abs(step * k), suffix: o.suffix, decimals, integer, title: o.title ?? o.label, prop: o.prop, cls: 'sl-num', disabled: o.disabled, live: o.live,
      format: o.format && ((dv) => o.format!((dv - b) / k)),
      set: (dv, f) => { const v = (dv - b) / k; this.widen(v, true); o.set(v, f); this.draw(); },
    });
    // A reset button shows next to the name once the value differs from an explicit default.
    this.resetBtn = o.def !== undefined && o.def !== null ? h('button', { class: 'sl-reset', tabindex: '-1', 'aria-label': `Reset ${o.label}`, onclick: (e: Event) => { e.preventDefault(); e.stopPropagation(); this.reset(); } }, icon('undo', 11)) : null;
    this.resetBtn?.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.el = h('div', { class: `sl slr${o.compact ? ' compact' : ''}${o.cls ? ` ${o.cls}` : ''}`, title: o.title ?? '' }, h('span', { class: 'sl-lab' }, name, this.resetBtn), this.box.el, this.trackEl);
    if (o.track) this.el.classList.add('sl-color');
    (this.el as HTMLElement & { __sl?: unknown }).__sl = this;

    const bend = o.curve !== undefined;
    /** On the step, within the line. Values on a curve get a step that suits their size, so tiny ones stay reachable. */
    const q = (v: number, end = this.hi, free = false) => {
      let s: number;
      if (bend) { const p10 = 10 ** Math.floor(Math.log10(Math.min(step, Math.max(1e-4, Math.abs(v) * 0.01)))); s = Math.round(v / p10) * p10; }
      else { const st = free && o.fine ? step / 100 : step; s = Math.round((v - o.min) / st) * st + o.min; }
      s = +s.toFixed(6);
      return Math.min(end, Math.max(o.min, integer ? (Math.round(show(s)) - b) / k : s));
    };
    const put = (v: number, final: boolean) => { o.set(v, final); this.sync(); };
    const coarse = (v: number) => { const s = (this.hi - o.min) / 20; return q(o.min + Math.round((v - o.min) / s) * s); };
    this.trackEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || o.disabled?.()) return;
      if (o.tab) this.trackEl.focus();
      const r = this.trackEl.getBoundingClientRect(), w = Math.max(1, r.width);
      // With Shift the knob stays where it is and creeps from there.
      let t = e.shiftKey ? this.toT(o.get()) : Math.min(1, Math.max(0, (e.clientX - r.left) / w));
      if (!e.shiftKey) put(q(this.fromT(t)), false);
      this.el.classList.add('drag');
      glideDrag(this.trackEl, e, (dx, ev) => {
        const ctrl = ev.ctrlKey || ev.metaKey;
        t = Math.min(1, Math.max(0, t + (ctrl ? dx / 10 : dx) / w));
        put(ctrl ? coarse(this.fromT(t)) : q(this.fromT(t), this.hi, ev.shiftKey), false);
      }, () => { this.el.classList.remove('drag'); put(o.get(), true); });
    });
    name.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || o.disabled?.()) return;
      const w = this.trackEl.getBoundingClientRect().width || 120;
      let t = this.toT(o.get()), moved = false;
      glideDrag(name, e, (dx, ev) => {
        if (!moved) { moved = true; this.el.classList.add('drag'); }
        const ctrl = ev.ctrlKey || ev.metaKey;
        t = Math.min(1, Math.max(0, t + (ctrl ? dx / 10 : dx) / w));
        put(ctrl ? coarse(this.fromT(t)) : q(this.fromT(t), this.hi, ev.shiftKey), false);
      }, () => { this.el.classList.remove('drag'); if (moved) put(o.get(), true); else this.sync(); });
    });
    name.addEventListener('dblclick', (e) => { e.preventDefault(); this.box.focus(); });
    this.el.addEventListener('contextmenu', (e) => { if ((e.target as HTMLElement).closest('input') || this.defaultValue() === null || o.menuReset?.(this.el) === false) return; e.preventDefault(); e.stopPropagation(); this.reset(); });
    this.trackEl.addEventListener('keydown', (e) => {
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
      if (!dir || o.disabled?.()) return;
      e.preventDefault(); e.stopPropagation();
      put(q(o.get() + dir * Math.max(integer ? Math.abs(1 / k) : 0, step) * (e.shiftKey ? 10 : 1), Math.max(this.hi, o.max)), true);
    });
    this.sync();
  }

  /** The default value (null: none to go back to). */
  defaultValue(): number | null { const d = this.o.def; return d === null ? null : d === undefined ? this.first : typeof d === 'function' ? d() ?? null : d; }
  reset() { const d = this.defaultValue(); if (d === null) return; this.widen(d, false); this.o.set(d, true); this.sync(); }
  /** A value past the end of the line moves the end there (`keep`: for other sliders of the same name too, this session). */
  private widen(v: number, keep: boolean) {
    if (!(v > this.hi) || v > this.hard) return;
    this.hi = v;
    if (keep) { const key = this.rangeKey(); if (key) RANGES.set(key, Math.max(RANGES.get(key) ?? 0, v)); }
  }
  private rangeKey() { return this.key ||= this.o.rangeKey ? this.o.rangeKey(this.el) : `${this.o.label}|${this.o.min}|${this.o.max}`; }
  /** Where a value sits on the line (0…1), and back. */
  private toT(v: number) {
    const { min, curve } = this.o, hi = this.hi;
    if (curve === 'log' && min > 0) return Math.min(1, Math.max(0, Math.log(Math.max(v, min) / min) / (Math.log(hi / min) || 1)));
    const t = Math.min(1, Math.max(0, (v - min) / ((hi - min) || 1)));
    return typeof curve === 'number' ? t ** (1 / curve) : t;
  }
  private fromT(t: number) {
    const { min, curve } = this.o, hi = this.hi;
    if (curve === 'log' && min > 0) return min * (hi / min) ** t;
    return min + (typeof curve === 'number' ? t ** curve : t) * (hi - min);
  }
  private draw() {
    const v = this.o.get(), step = this.o.step ?? 1;
    if (!this.looked && (this.el.isConnected || !this.o.rangeKey)) { const key = this.rangeKey(); if (key) { this.looked = true; const r = RANGES.get(key); if (r !== undefined) this.widen(r, false); } }
    this.widen(v, false);
    const t = this.toT(v), d = this.defaultValue();
    this.fill.style.width = `${t * 100}%`;
    this.knob.style.left = `${t * 100}%`;
    if (this.o.track) this.trackEl.style.setProperty('--sl-bg', this.o.track());
    this.trackEl.setAttribute('aria-valuenow', String(v));
    this.el.classList.toggle('dis', !!this.o.disabled?.());
    // (Half a step is as near as the line gets.)
    const changed = d !== null && Math.abs(v - d) > (this.o.format ? Math.max(1e-6, step * 0.5) : 1e-9);
    this.el.classList.toggle('changed', changed);
    if (this.resetBtn) { this.resetBtn.hidden = !changed; if (changed) this.resetBtn.title = this.o.format ? `Reset to ${this.o.format(d!)}` : `Back to ${+(d! * (this.o.scale ?? 1) + (this.o.offset ?? 0)).toFixed(4)}${this.o.suffix ?? ''}`; }
  }
  /** Redraw from the current value. */
  sync() { this.draw(); this.box.sync(); }
}

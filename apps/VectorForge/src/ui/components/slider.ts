// Slider (SurfacePaint's two-line slider): the name and a number box on top, a thin line with a ring knob below.
//  • press the line to jump there, then drag (relative, gliding past the screen edge; Shift fine, Ctrl coarse steps)
//  • drag the name to scrub, double-click it to type; the number box is a NumberBox (math, references, Ctrl+V)
//  • right-click resets to the default; typing past the end moves the end there for the session
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { glideDrag } from '../mathfield';
import { NumberBox } from './numbox';
import type { PropKey } from './props';

export interface SliderOptions {
  label: string;
  get: () => number;
  set: (v: number, final: boolean) => void;
  min: number; max: number; step?: number;
  suffix?: string; decimals?: number; title?: string;
  /** Whole numbers only, as shown (after `scale`): track, name drag, typing and wheel all snap. On by itself when `decimals` is 0. */
  integer?: boolean;
  /** Right-click goes back to this (default: the value when the slider was made). */
  def?: number;
  /** Typed values may go this far (default: 10× the end; never past `max` when `hardMax` is set). */
  hardMax?: number;
  /** Smaller, for bars and pop-ups. */
  compact?: boolean;
  /** CSS background of the line (color sliders). */
  track?: () => string;
  prop?: PropKey | null;
  disabled?: () => boolean;
  cls?: string;
  /** The number box shows value × scale (a 0…1 value as a percentage: scale 100). */
  scale?: number;
}

const RANGES = new Map<string, number>();

export class Slider {
  readonly el: HTMLDivElement;
  readonly box: NumberBox;
  private fill: HTMLElement;
  private knob: HTMLElement;
  private trackEl: HTMLElement;
  private hi: number;
  private o: SliderOptions;
  private def: number;
  private resetBtn: HTMLButtonElement | null;

  constructor(o: SliderOptions) {
    this.o = o;
    this.def = o.def ?? o.get();
    const key = `${o.label}|${o.min}|${o.max}`;
    this.hi = Math.max(o.max, RANGES.get(key) ?? o.max);
    // Fractions (opacity…) never pass their end; other values may be typed up to ten times past it.
    const hard = o.hardMax ?? (o.suffix === '%' && o.min >= 0 && o.max <= 100 ? o.max : o.max > 0 ? o.max * 10 : o.max);
    this.fill = h('div', { class: 'sl-fill' });
    this.knob = h('div', { class: 'sl-knob' });
    this.trackEl = h('div', { class: 'sl-track', role: 'slider', tabindex: '-1', 'aria-label': o.label }, this.fill, this.knob);
    const name = h('span', { class: 'sl-t sl-scrub', title: `${o.title ?? o.label} — drag to change, double-click to type, right-click to reset` }, o.label);
    const k = o.scale ?? 1;
    const decimals = o.decimals ?? (k !== 1 ? 0 : undefined);
    const integer = o.integer ?? decimals === 0;
    this.box = new NumberBox({
      get: () => o.get() * k, min: o.min * k, max: hard * k, step: integer ? Math.max(1, Math.round((o.step ?? 1) * k)) : (o.step ?? 1) * k, suffix: o.suffix, decimals, integer, title: o.title ?? o.label, prop: o.prop, cls: 'sl-num', disabled: o.disabled,
      set: (dv, f) => { const v = dv / k; if (v > this.hi) { this.hi = v; RANGES.set(key, v); } o.set(v, f); this.draw(); },
    });
    // A reset button shows next to the name once the value differs from an explicit default.
    this.resetBtn = o.def !== undefined ? h('button', { class: 'sl-reset', tabindex: '-1', title: `Back to ${o.def * (o.scale ?? 1)}${o.suffix ?? ''}`, onclick: () => this.reset() }, svgIcon(ICONS.undo, 11)) : null;
    this.el = h('div', { class: `sl slr${o.compact ? ' compact' : ''}${o.cls ? ` ${o.cls}` : ''}`, title: o.title ?? '' }, h('span', { class: 'sl-lab' }, name, this.resetBtn), this.box.el, this.trackEl);
    if (o.track) this.el.classList.add('sl-color');
    (this.el as HTMLElement & { __sl?: Slider }).__sl = this;

    const q = (v: number) => { const st = o.step ?? 1, s = Math.round((v - o.min) / st) * st + o.min; return Math.min(this.hi, Math.max(o.min, integer ? Math.round(s * k) / k : s)); };
    this.trackEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || o.disabled?.()) return;
      const r = this.trackEl.getBoundingClientRect(), span = this.hi - o.min;
      let v = o.min + Math.min(1, Math.max(0, (e.clientX - r.left) / Math.max(1, r.width))) * span;
      o.set(q(v), false); this.sync();
      this.el.classList.add('drag');
      glideDrag(this.trackEl, e, (dx, ev) => {
        v = Math.min(this.hi, Math.max(o.min, v + (dx * span) / Math.max(1, r.width)));
        const out = ev.ctrlKey || ev.metaKey ? q(o.min + Math.round((v - o.min) / (span / 20)) * (span / 20)) : q(v);
        o.set(out, false); this.sync();
      }, () => { this.el.classList.remove('drag'); o.set(o.get(), true); this.sync(); });
    });
    name.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || o.disabled?.()) return;
      const w = this.trackEl.getBoundingClientRect().width || 120, span = this.hi - o.min;
      let v = o.get(), moved = false;
      glideDrag(name, e, (dx) => { moved = true; v = Math.min(this.hi, Math.max(o.min, v + (dx * span) / w)); o.set(q(v), false); this.sync(); }, () => { if (moved) o.set(o.get(), true); this.sync(); });
    });
    name.addEventListener('dblclick', () => this.box.focus());
    this.el.addEventListener('contextmenu', (e) => { if ((e.target as HTMLElement).closest('input')) return; e.preventDefault(); e.stopPropagation(); this.reset(); });
    this.trackEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault(); e.stopPropagation();
      o.set(q(o.get() + (e.key === 'ArrowRight' ? 1 : -1) * Math.max(integer ? 1 / k : 0, o.step ?? 1) * (e.shiftKey ? 10 : 1)), true); this.sync();
    });
    this.sync();
  }

  reset() { this.o.set(this.def, true); this.sync(); }
  private draw() {
    const v = this.o.get(), t = Math.min(1, Math.max(0, (v - this.o.min) / ((this.hi - this.o.min) || 1)));
    this.fill.style.width = `${t * 100}%`;
    this.knob.style.left = `${t * 100}%`;
    if (this.o.track) this.trackEl.style.setProperty('--sl-bg', this.o.track());
    this.el.classList.toggle('dis', !!this.o.disabled?.());
    this.el.classList.toggle('changed', Math.abs(v - this.def) > 1e-9);
    if (this.resetBtn) this.resetBtn.hidden = Math.abs(v - this.def) <= 1e-9;
  }
  /** Redraw from the current value. */
  sync() { this.draw(); this.box.sync(); }
}

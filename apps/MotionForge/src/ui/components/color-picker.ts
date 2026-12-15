// The color picker body of MotionForge's color pop-up: VectorForge's color picker (its SolidPicker). One menu picks the
// shape — the HSV square (the default), the HSL square, a hue ring around a triangle (Inkscape / GTK), a hue ring around
// a square, a wheel, or sliders — and the format its boxes show (HSV, HSL, HEX, RGB, CMYK). Hue, saturation and value
// are kept apart from RGB, so grays and black don't lose them while you drag.
import { h } from '../../core/util';
import { Prefs, setPrefs } from '../../state/prefs';
import { cmykToRgb, hsbToRgb, rgbToCmyk, rgbToHsb } from './colormath';
import { bgKey, drawBackground, hslToHsv, hsvToHsl, knobsFor, pointTo, regionAt, type PickerShape } from './color-shapes';
import { Dropdown } from '@forge/controls/dropdown';
import { numInput, type NumInput } from './number-input';

export type ColorFormat = 'hsv' | 'hsl' | 'hex' | 'rgb' | 'cmyk';
/** The picker menu: groups are shapes, entries the format the boxes show (value `shape:format`), as in VectorForge. */
export const PICKER_MENU: { shape: PickerShape; label: string; formats: ColorFormat[] }[] = [
  { shape: 'square', label: 'Square', formats: ['hsv', 'hsl', 'hex', 'rgb', 'cmyk'] },
  { shape: 'triangle', label: 'Triangle', formats: ['hsv', 'hex', 'rgb'] },
  { shape: 'ring', label: 'Ring', formats: ['hsv', 'hsl', 'hex', 'rgb'] },
  { shape: 'wheel', label: 'Wheel', formats: ['hsv', 'hsl', 'hex', 'rgb'] },
  { shape: 'sliders', label: 'Sliders', formats: ['hsv', 'hsl', 'rgb', 'cmyk'] },
];
export const PICKER_SHAPES: [PickerShape, string][] = PICKER_MENU.map((m) => [m.shape, m.label]);
export const COLOR_FORMATS: [ColorFormat, string][] = [['hsv', 'HSV'], ['hsl', 'HSL'], ['hex', 'HEX'], ['rgb', 'RGB'], ['cmyk', 'CMYK']];

/** The chosen shape and format (Preferences › Editing › Colors, or the picker's own menu). A format the shape doesn't
 * list falls back to the square. */
export function pickerChoice(): { shape: PickerShape; format: ColorFormat } {
  const f = (Prefs.colorFormat as ColorFormat) || 'hsv', sh = (Prefs.colorPicker as PickerShape) || 'square';
  const g = PICKER_MENU.find((m) => m.shape === sh);
  return g?.formats.includes(f) ? { shape: sh, format: f } : { shape: 'square', format: f };
}

/** rgba: 0…255 ×3 and alpha 0…1 (MotionForge's colors). */
export type RGBA = number[];
export interface ColorPickerOptions { get(): RGBA; set(c: RGBA, final: boolean): void }

const toHex = (r: number, g: number, b: number) => '#' + [r, g, b].map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const fromHex = (hx: string): number[] => { const n = parseInt(hx.replace('#', '').slice(0, 6), 16) || 0; return [n >> 16 & 255, n >> 8 & 255, n & 255]; };

export class ColorPicker {
  readonly el: HTMLDivElement;
  /** The shape / format menu (the pop-up puts it in its top row). */
  readonly menu: HTMLElement;
  private o: ColorPickerOptions;
  private hue = 0; private sat = 0; private val = 0;
  private lastHex = '';
  private sv: HTMLElement; private svKnob: HTMLElement;
  private hueBar: HTMLElement; private hueKnob: HTMLElement;
  private lvBar: HTMLElement; private lvKnob: HTMLElement;
  private alphaBar: HTMLElement; private alphaKnob: HTMLElement;
  private shapeEl: HTMLElement; private canvas: HTMLCanvasElement; private bgCache = ''; private bg: ImageData | null = null;
  private slidersEl: HTMLElement; private sliderBars: { bar: HTMLElement; knob: HTMLElement; i: number }[] = [];
  private fields: HTMLElement; private boxes: (HTMLInputElement | NumInput)[] = []; private alphaBox: NumInput;
  private dd: Dropdown;
  private ro: ResizeObserver | null = null;

  constructor(o: ColorPickerOptions) {
    this.o = o;
    this.adopt(this.hexNow(), true);
    this.svKnob = h('i', { class: 'cs-knob' });
    this.sv = h('div', { class: 'cs-sv', title: 'Saturation and brightness' }, this.svKnob);
    this.hueKnob = h('i', { class: 'cs-knob' });
    this.hueBar = h('div', { class: 'cs-bar cs-hue', title: 'Hue' }, this.hueKnob);
    this.lvKnob = h('i', { class: 'cs-knob' });
    this.lvBar = h('div', { class: 'cs-bar cs-lv' }, this.lvKnob);
    this.alphaKnob = h('i', { class: 'cs-knob' });
    this.alphaBar = h('div', { class: 'cs-bar cs-alpha', title: 'Opacity' }, h('b'), this.alphaKnob);
    this.canvas = h('canvas');
    this.shapeEl = h('div', { class: 'cs-shape' }, this.canvas);
    this.slidersEl = h('div', { class: 'cs-sliders' });
    this.fields = h('div', { class: 'cs-fields' });
    this.alphaBox = numInput({ value: Math.round(this.alpha() * 100), min: 0, max: 100, int: true, dec: 0, title: 'Opacity (%)', live: (v) => this.put(v / 100, false), onChange: (v) => this.put(v / 100, true) });
    this.alphaBox.classList.add('cs-a');
    this.dd = new Dropdown({
      options: PICKER_MENU.flatMap((g) => g.formats.map((f) => ({ value: `${g.shape}:${f}`, label: `${g.label} ${f.toUpperCase()}`, group: g.label }))),
      value: this.menuValue(), editable: false, cls: 'cs-fmt', listWidth: 130,
      title: 'Picker and color format: the shape of the picker (square, triangle, ring, wheel, sliders) and how its boxes write the color',
      onChange: (v) => { const [sh, f] = v.split(':'); setPrefs({ colorPicker: sh, colorFormat: f }); this.refreshMode(); },
    });
    this.menu = this.dd.el;
    this.el = h('div', { class: 'cs-solid' },
      this.sv, this.shapeEl, this.slidersEl,
      h('div', { class: 'cs-bars' }, this.hueBar, this.lvBar, this.alphaBar),
      h('div', { class: 'cs-fmt-row' }, this.fields, this.alphaBox, h('span', { class: 'unit' }, '%')));
    this.drag(this.sv, (x, y, f) => { this.sat = x * 100; this.val = (1 - y) * 100; this.put(this.alpha(), f); });
    this.drag(this.hueBar, (x, _y, f) => { this.hue = x * 360; this.put(this.alpha(), f); });
    this.drag(this.alphaBar, (x, _y, f) => this.put(Math.round(x * 100) / 100, f));
    this.drag(this.lvBar, (x, _y, f) => {
      if (this.model() === 'hsl') { const [sl] = hsvToHsl(this.sat, this.val); [this.sat, this.val] = hslToHsv(sl, x * 100); } else this.val = x * 100;
      this.put(this.alpha(), f);
    });
    this.shapeDrag();
    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.drawShape()) : null;
    this.ro?.observe(this.shapeEl);
    this.refreshMode();
  }
  destroy() { this.ro?.disconnect(); }

  /** Take a new color from outside (the original, a swatch, the eyedropper). */
  take(c: RGBA) { this.adopt(toHex(c[0], c[1], c[2]), true); this.sync(); }
  /** Show the shape and format from the preferences (after the menu or Preferences changed them). */
  refreshMode() { this.dd.value = this.menuValue(); this.applyShape(); this.buildFields(); this.sync(); }

  private hexNow() { const c = this.o.get(); return toHex(c[0], c[1], c[2]); }
  private alpha() { return this.o.get()[3] ?? 1; }
  private menuValue() { const c = pickerChoice(); return `${c.shape}:${c.format}`; }
  private shape(): PickerShape { return pickerChoice().shape; }
  private format(): ColorFormat { return pickerChoice().format; }
  private model(): 'hsv' | 'hsl' { return this.format() === 'hsl' ? 'hsl' : 'hsv'; }

  private applyShape() {
    const sh = this.shape(), hsl = this.model() === 'hsl';
    this.el.dataset.shape = sh;
    this.sv.hidden = !(sh === 'square' && !hsl);
    this.shapeEl.hidden = !(sh === 'triangle' || sh === 'ring' || sh === 'wheel' || (sh === 'square' && hsl));
    this.shapeEl.classList.toggle('tall', sh !== 'square');
    this.slidersEl.hidden = sh !== 'sliders';
    this.hueBar.hidden = sh !== 'square';
    this.lvBar.hidden = sh !== 'wheel';
    this.lvBar.title = hsl ? 'Lightness' : 'Brightness (value)';
    this.bgCache = '';
    if (sh === 'sliders') this.buildSliders();
  }

  /** Press and drag on the canvas shapes (a press on the ring keeps turning the hue until release). */
  private shapeDrag() {
    const el = this.canvas;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const r0 = el.getBoundingClientRect();
      const region = regionAt(this.shape(), e.clientX - r0.left, e.clientY - r0.top, r0.width, r0.height);
      const at = (ev: PointerEvent, f: boolean) => {
        const r = el.getBoundingClientRect();
        const c = pointTo(this.shape(), this.model(), region, ev.clientX - r.left, ev.clientY - r.top, r.width, r.height, { h: this.hue, s: this.sat, v: this.val });
        this.hue = c.h; this.sat = c.s; this.val = c.v;
        this.put(this.alpha(), f);
      };
      at(e, false);
      this.shapeEl.classList.add('drag');
      let last: PointerEvent | null = null, raf = 0;
      const mv = (ev: PointerEvent) => { last = ev; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) at(last, false); }); };
      const up = (ev: PointerEvent) => { cancelAnimationFrame(raf); raf = 0; last = null; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); this.shapeEl.classList.remove('drag'); at(ev, true); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }
  private drawShape() {
    if (this.shapeEl.hidden) return;
    const w = this.shapeEl.clientWidth, hgt = this.shapeEl.clientHeight;
    if (!w || !hgt) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const sh = this.shape(), model = this.model(), c = { h: this.hue, s: this.sat, v: this.val };
    const W = Math.round(w * dpr), H = Math.round(hgt * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const key = bgKey(sh, model, W, H, c);
    if (key !== this.bgCache || !this.bg) {
      this.bg = ctx.createImageData(W, H);
      drawBackground(this.bg, W / w, sh, model, w, hgt, c);
      this.bgCache = key;
    }
    ctx.putImageData(this.bg, 0, 0);
    ctx.save(); ctx.scale(W / w, H / hgt);
    const knobs = knobsFor(sh, model, w, hgt, c);
    const col = this.hexNow();
    knobs.forEach(([x, y], i) => {
      const ring = i === 0 && knobs.length > 1;
      const r = this.shapeEl.classList.contains('drag') ? 7.5 : 6.5;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = ring ? toHex(...hsbToRgb(this.hue, 100, 100)) : col; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.stroke();
    });
    ctx.restore();
  }

  /** Channel names and ranges of a format (the boxes and the sliders share them). */
  private channels(f: ColorFormat) {
    if (f === 'rgb' || f === 'hex') return { names: ['Red', 'Green', 'Blue'], max: [255, 255, 255] };
    if (f === 'cmyk') return { names: ['Cyan', 'Magenta', 'Yellow', 'Black'], max: [100, 100, 100, 100] };
    if (f === 'hsl') return { names: ['Hue', 'Saturation', 'Lightness'], max: [360, 100, 100] };
    return { names: ['Hue', 'Saturation', 'Brightness (value)'], max: [360, 100, 100] };
  }
  private chanGet(f: ColorFormat, i: number): number {
    const rgb = fromHex(this.hexNow());
    if (f === 'rgb' || f === 'hex') return rgb[i];
    if (f === 'cmyk') return rgbToCmyk(rgb[0], rgb[1], rgb[2])[i];
    if (f === 'hsl') { const [sl, l] = hsvToHsl(this.sat, this.val); return [this.hue, sl, l][i]; }
    return [this.hue, this.sat, this.val][i];
  }
  private chanSet(f: ColorFormat, i: number, v: number, fin: boolean) {
    const a = this.alpha();
    if (f === 'rgb' || f === 'hex') { const q = fromHex(this.hexNow()); q[i] = v; const hx = toHex(q[0], q[1], q[2]); this.adopt(hx, true); this.put(a, fin, hx); }
    else if (f === 'cmyk') { const rgb = fromHex(this.hexNow()), q = rgbToCmyk(rgb[0], rgb[1], rgb[2]); q[i] = v; const hx = toHex(...cmykToRgb(...q)); this.adopt(hx, true); this.put(a, fin, hx); }
    else if (f === 'hsl') {
      if (i === 0) this.hue = v;
      else { const q = hsvToHsl(this.sat, this.val); q[i - 1] = v; [this.sat, this.val] = hslToHsv(q[0], q[1]); }
      this.put(a, fin);
    } else { if (i === 0) this.hue = v; if (i === 1) this.sat = v; if (i === 2) this.val = v; this.put(a, fin); }
  }
  private buildSliders() {
    const f = this.format(), { names, max } = this.channels(f);
    this.sliderBars = names.map((n, i) => {
      const knob = h('i', { class: 'cs-knob' });
      const bar = h('div', { class: 'cs-bar cs-chbar', title: n }, knob);
      this.drag(bar, (x, _y, fin) => this.chanSet(f, i, Math.round(x * max[i] * 10) / 10, fin));
      return { bar, knob, i };
    });
    this.slidersEl.replaceChildren(...this.sliderBars.map((b, i) => h('div', { class: 'cs-slider' }, h('span', null, names[i][0]), b.bar)));
  }
  /** Each slider's gradient: the colors it would give with the other channels as they are. */
  private syncSliders() {
    const f = this.format(), { max } = this.channels(f);
    const rgb = fromHex(this.hexNow()), cmyk = rgbToCmyk(rgb[0], rgb[1], rgb[2]);
    const [sl, ll] = hsvToHsl(this.sat, this.val);
    const at = (i: number, t: number): string => {
      const x = t * max[i];
      if (f === 'rgb') { const q = [...rgb]; q[i] = x; return toHex(q[0], q[1], q[2]); }
      if (f === 'cmyk') { const q = [...cmyk] as [number, number, number, number]; q[i] = x; return toHex(...cmykToRgb(...q)); }
      if (f === 'hsl') { const q = [this.hue, sl, ll]; q[i] = x; const [s2, v2] = hslToHsv(q[1], q[2]); return toHex(...hsbToRgb(q[0] % 360, s2, v2)); }
      const q = [this.hue, this.sat, this.val]; q[i] = x; return toHex(...hsbToRgb(q[0] % 360, q[1], q[2]));
    };
    for (const b of this.sliderBars) {
      const n = b.i === 0 && (f === 'hsv' || f === 'hsl') ? 12 : f === 'hsl' && b.i === 2 ? 4 : 6;
      b.bar.style.background = `linear-gradient(90deg, ${Array.from({ length: n + 1 }, (_, k) => at(b.i, k / n)).join(', ')})`;
      b.knob.style.left = `${(this.chanGet(f, b.i) / max[b.i]) * 100}%`;
      b.knob.style.background = this.hexNow();
    }
  }

  /** Take a color's hue / saturation / value (keeping hue and saturation when the color has none). */
  private adopt(hex: string, force = false) {
    if (!force && hex.toLowerCase() === this.lastHex) return;
    const [r, g, b] = fromHex(hex), [hh, s, v] = rgbToHsb(r, g, b);
    if (s > 0.5 && v > 0.5) this.hue = hh;
    if (v > 0.5) this.sat = s;
    this.val = v;
    this.lastHex = hex.toLowerCase();
  }
  private put(alpha: number, final: boolean, hex = toHex(...hsbToRgb(this.hue % 360, this.sat, this.val))) {
    this.lastHex = hex.toLowerCase();
    const [r, g, b] = fromHex(hex);
    this.o.set([r, g, b, Math.max(0, Math.min(1, alpha))], final);
    this.sync();
  }
  private drag(el: HTMLElement, fn: (x: number, y: number, final: boolean) => void) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const at = (ev: PointerEvent, f: boolean) => { const r = el.getBoundingClientRect(); fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)), f); };
      at(e, false);
      el.classList.add('drag');
      // Pointer moves come faster than frames: apply the latest one once per frame.
      let last: PointerEvent | null = null, raf = 0;
      const mv = (ev: PointerEvent) => { last = ev; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) at(last, false); }); };
      const up = (ev: PointerEvent) => { cancelAnimationFrame(raf); raf = 0; last = null; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.classList.remove('drag'); at(ev, true); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }

  /** The channel boxes for the format (HEX is one text box, with 8 digits for opacity too). */
  private buildFields() {
    const f = this.format();
    this.boxes = [];
    if (f === 'hex') {
      const inp = h('input', { type: 'text', class: 'inp cs-hex', spellcheck: 'false', title: 'Hex color (3, 6 or 8 digits)' }) as HTMLInputElement;
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = this.hexNow().slice(1).toUpperCase(); inp.blur(); } });
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('change', () => {
        const v = inp.value.trim().replace('#', '');
        if (!/^([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(v)) { inp.value = this.hexNow().slice(1).toUpperCase(); return; }
        const six = v.length === 3 ? v.split('').map((c) => c + c).join('') : v.slice(0, 6);
        this.adopt('#' + six, true); this.put(v.length === 8 ? parseInt(v.slice(6), 16) / 255 : this.alpha(), true, '#' + six);
      });
      this.boxes.push(inp);
      this.fields.replaceChildren(inp);
      this.fields.dataset.n = '1';
      return;
    }
    const { names, max } = this.channels(f);
    names.forEach((t, i) => {
      const b = numInput({ value: Math.round(this.chanGet(f, i)), min: 0, max: max[i], int: true, dec: 0, title: t + (max[i] === 360 ? ' (°)' : max[i] === 100 ? ' (%)' : ''), live: (v) => this.chanSet(f, i, v, false), onChange: (v) => this.chanSet(f, i, v, true) });
      b.classList.add('cs-ch');
      this.boxes.push(b);
    });
    this.fields.replaceChildren(...this.boxes.map((b, i) => h('label', { class: 'cs-chl', title: names[i] }, h('span', null, names[i][0]), b)));
    this.fields.dataset.n = String(this.boxes.length);
  }

  /** Redraw from the current color. */
  sync() {
    const hex = this.hexNow(), a = this.alpha();
    this.adopt(hex);
    const pure = toHex(...hsbToRgb(this.hue % 360, 100, 100));
    this.sv.style.setProperty('--hue', pure);
    this.svKnob.style.left = `${this.sat}%`;
    this.svKnob.style.top = `${100 - this.val}%`;
    this.svKnob.style.background = hex;
    this.hueKnob.style.left = `${(this.hue / 360) * 100}%`;
    this.hueKnob.style.background = pure;
    this.alphaKnob.style.left = `${a * 100}%`;
    this.alphaBar.style.setProperty('--c', hex);
    this.alphaKnob.style.background = hex;
    if (!this.lvBar.hidden) {
      const hsl = this.model() === 'hsl', [sl, ll] = hsvToHsl(this.sat, this.val);
      this.lvBar.style.background = hsl
        ? `linear-gradient(90deg, #000, ${toHex(...hsbToRgb(this.hue % 360, ...hslToHsv(sl, 50)))}, #fff)`
        : `linear-gradient(90deg, #000, ${toHex(...hsbToRgb(this.hue % 360, this.sat, 100))})`;
      this.lvKnob.style.left = `${hsl ? ll : this.val}%`;
      this.lvKnob.style.background = hex;
    }
    if (!this.slidersEl.hidden) this.syncSliders();
    this.drawShape();
    const f = this.format();
    this.boxes.forEach((b, i) => {
      if (b.contains(document.activeElement)) return;
      b.value = f === 'hex' ? hex.slice(1).toUpperCase() + (a < 0.999 ? Math.round(a * 255).toString(16).padStart(2, '0').toUpperCase() : '') : String(Math.round(this.chanGet(f, i)));
    });
    if (!this.alphaBox.active) this.alphaBox.value = String(Math.round(a * 100));
  }
}

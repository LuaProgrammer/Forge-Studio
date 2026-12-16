// The color picker of every app (VectorForge's): a saturation × value square (or an HSL square, a triangle or square in
// a hue ring, a wheel, or sliders: one menu picks the shape and how colors are written), hue and opacity bars, the
// eyedropper, the color's numbers and rows of swatches.
import { hexToRgb, rgbToHex } from '../../drawing/src/renderer/paint';
import { cmykToRgb, hsbToRgb, rgbToCmyk, rgbToHsb } from './colormath';
import { h } from './dom';
import { icon } from './host';
import { Dropdown } from './dropdown';
import { NumberBox } from './numbox';
import { PICKER_MENU, colorFormat, onColorFormat, pickerShape, readColor, rememberColor, setPicker, type ColorFormat } from './colorformat';
import { bgKey, drawBackground, hslToHsv, hsvToHsl, knobsFor, pointTo, regionAt, type PickerShape } from './colorshapes';

export interface ColorValue { color: string; alpha: number; cmyk?: [number, number, number, number] }
/** A swatch: a plain color, or something else the app does with it (`pick`). */
export interface Swatch { bg: string; title: string; color?: string; alpha?: number; pick?: () => void }
export interface SwatchList { value: string; label: string; items: () => Swatch[]; none: string }
export interface ColorPickerOptions {
  get(): ColorValue;
  set(c: ColorValue, final: boolean): void;
  /** Colors with opacity (default true). */
  alpha?: boolean;
  /** Pick from the screen; `live` may show the color under the pointer meanwhile. Without it there is no eyedropper. */
  eyedropper?: (live: (hex: string) => void) => Promise<string | null>;
  /** Swatches to choose from; a menu switches between several. */
  lists?: SwatchList[];
}

/** The list shown last (one for the whole app, for as long as it runs). */
let shownList = '';

export class ColorPicker {
  readonly el: HTMLDivElement;
  private o: ColorPickerOptions;
  /** Hue and saturation survive grays and black (they'd be lost in RGB). */
  private hue = 0;
  private sat = 0;
  private val = 0;
  private sv: HTMLElement; private svKnob: HTMLElement;
  private hueBar: HTMLElement; private hueKnob: HTMLElement;
  private alphaBar: HTMLElement; private alphaKnob: HTMLElement;
  private fields: HTMLElement;
  private boxes: (NumberBox | HTMLInputElement)[] = [];
  private alphaBox: NumberBox;
  private fmt: Dropdown;
  private swatchRow: HTMLElement | null = null;
  private lastHex = '';
  /** The color under the eyedropper, shown before it is taken. */
  private shown: string | null = null;
  private off: () => void;
  /** The other shapes: one canvas (HSL square, triangle, ring, wheel). */
  private shapeEl: HTMLElement; private canvas: HTMLCanvasElement; private bgCache = ''; private bg: ImageData | null = null;
  /** The value / lightness bar under the wheel. */
  private lvBar: HTMLElement; private lvKnob: HTMLElement;
  /** Sliders: one bar per channel of the format. */
  private slidersEl: HTMLElement; private sliderBars: { bar: HTMLElement; knob: HTMLElement; i: number }[] = [];
  private barsRow: HTMLElement;
  private ro: ResizeObserver | null = null;

  constructor(o: ColorPickerOptions) {
    this.o = o;
    this.adopt(o.get().color, true);
    this.svKnob = h('i', { class: 'cs-knob' });
    this.sv = h('div', { class: 'cs-sv', title: 'Saturation and brightness' }, this.svKnob);
    this.hueKnob = h('i', { class: 'cs-knob' });
    this.hueBar = h('div', { class: 'cs-bar cs-hue', title: 'Hue' }, this.hueKnob);
    this.alphaKnob = h('i', { class: 'cs-knob' });
    this.alphaBar = h('div', { class: 'cs-bar cs-alpha', title: 'Opacity' }, h('b'), this.alphaKnob);
    const drop = h('button', { type: 'button', class: 'cs-drop', hidden: !o.eyedropper, title: 'Pick a color from anywhere on the screen (any monitor, other apps too) · Esc cancels' }, icon('eyedropper', 15));
    drop.onclick = async () => {
      const was = this.o.get().color, c = await o.eyedropper!((hex) => { this.adopt(hex, true); this.svKnob.style.background = hex; this.shown = hex; this.sync(true); this.shown = null; });
      this.adopt(c ?? was, true);
      if (c) this.put(this.o.get().alpha, true, c); else this.sync(true);
    };
    this.fmt = new Dropdown({
      options: PICKER_MENU.flatMap((g) => g.formats.map((f) => ({ value: `${g.shape}:${f}`, label: f.toUpperCase(), group: g.label }))),
      value: this.menuValue(), editable: false, cls: 'cs-fmt', listWidth: 130,
      title: 'Picker and color format: the shape of the picker (square, triangle, ring, wheel, sliders) and how colors are written (every color box follows the format)',
      onChange: (v) => { const [sh, f] = v.split(':'); setPicker(sh as PickerShape, f as ColorFormat); },
    });
    this.fields = h('div', { class: 'cs-fields' });
    this.alphaBox = new NumberBox({ integer: true, get: () => Math.round(this.o.get().alpha * 100), set: (v, f) => this.put(v / 100, f), min: 0, max: 100, suffix: '%', title: 'Opacity', cls: 'cs-a', prop: 'opacity', decimals: 0, reset: 100 });
    this.canvas = h('canvas', {});
    this.shapeEl = h('div', { class: 'cs-shape' }, this.canvas);
    this.lvKnob = h('i', { class: 'cs-knob' });
    this.lvBar = h('div', { class: 'cs-bar cs-lv' }, this.lvKnob);
    this.slidersEl = h('div', { class: 'cs-sliders' });
    this.barsRow = h('div', { class: 'cs-bars' }, this.hueBar, this.lvBar, this.alphaBar);
    this.el = h('div', { class: 'cs-solid' },
      this.sv, this.shapeEl, this.slidersEl,
      h('div', { class: 'cs-bars-row' }, drop, this.barsRow),
      h('div', { class: 'cs-fmt-row' }, this.fmt.el, this.fields, this.alphaBox.el));
    if (o.alpha === false) { this.alphaBar.hidden = true; this.alphaBox.el.hidden = true; }
    if (o.lists?.length) this.el.append(this.swatchSection(o.lists));
    this.drag(this.sv, (x, y, f) => { this.sat = x * 100; this.val = (1 - y) * 100; this.put(this.o.get().alpha, f); });
    this.drag(this.hueBar, (x, _y, f) => { this.hue = x * 360; this.put(this.o.get().alpha, f); });
    this.drag(this.alphaBar, (x, _y, f) => this.put(Math.round(x * 100) / 100, f));
    this.drag(this.lvBar, (x, _y, f) => {
      if (this.model() === 'hsl') { const [sl] = hsvToHsl(this.sat, this.val); [this.sat, this.val] = hslToHsv(sl, x * 100); } else this.val = x * 100;
      this.put(this.o.get().alpha, f);
    });
    this.shapeDrag();
    this.ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => this.drawShape()) : null;
    this.ro?.observe(this.shapeEl);
    this.applyShape();
    this.buildFields();
    this.off = onColorFormat(() => { this.fmt.value = this.menuValue(); this.applyShape(); this.buildFields(); this.sync(true); });
    this.sync();
  }
  destroy() { this.off(); this.ro?.disconnect(); }

  private menuValue() {
    const sh = pickerShape(), f = colorFormat();
    const g = PICKER_MENU.find((m) => m.shape === sh);
    return g?.formats.includes(f) ? `${sh}:${f}` : `square:${f}`;
  }
  /** The shape in use (a format the shape doesn't list falls back to the square). */
  private shape(): PickerShape { return this.menuValue().split(':')[0] as PickerShape; }
  /** HSL shapes: the square, ring and wheel follow the HSL format. */
  private model(): 'hsv' | 'hsl' { return colorFormat() === 'hsl' ? 'hsl' : 'hsv'; }
  /** Show the parts the shape uses. */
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
  /** Press and drag on the canvas shapes (a press on the ring keeps moving the hue until release). */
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
        this.put(this.o.get().alpha, f);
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
    const col = this.o.get().color;
    knobs.forEach(([x, y], i) => {
      const ring = i === 0 && knobs.length > 1;
      const r = this.shapeEl.classList.contains('drag') ? 7.5 : 6.5;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = ring ? rgbToHex(...hsbToRgb(this.hue, 100, 100)) : col; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, r + 1.5, 0, Math.PI * 2); ctx.lineWidth = 1; ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.stroke();
    });
    ctx.restore();
  }

  /** Channel names, ranges and get / set for a format (the boxes and the sliders share them). */
  private channels(f: ColorFormat) {
    const ff = f === 'hex' ? 'rgb' : f;
    if (ff === 'rgb') return { f: ff, names: ['Red', 'Green', 'Blue'], max: [255, 255, 255] };
    if (ff === 'cmyk') return { f: ff, names: ['Cyan', 'Magenta', 'Yellow', 'Black'], max: [100, 100, 100, 100] };
    if (ff === 'hsl') return { f: ff, names: ['Hue', 'Saturation', 'Lightness'], max: [360, 100, 100] };
    return { f: ff, names: ['Hue', 'Saturation', 'Brightness (value)'], max: [360, 100, 100] };
  }
  private chanGet(f: ColorFormat, i: number): number {
    const rgb = hexToRgb(this.o.get().color);
    if (f === 'rgb' || f === 'hex') return rgb[i];
    if (f === 'cmyk') return (this.o.get().cmyk ?? rgbToCmyk(...rgb))[i];
    if (f === 'hsl') { const [sl, l] = hsvToHsl(this.sat, this.val); return [this.hue, sl, l][i]; }
    return [this.hue, this.sat, this.val][i];
  }
  private chanSet(f: ColorFormat, i: number, v: number, fin: boolean) {
    const a = this.o.get().alpha;
    if (f === 'rgb' || f === 'hex') { const q = hexToRgb(this.o.get().color); q[i] = v; const hx = rgbToHex(...q); this.adopt(hx, true); this.put(a, fin, hx); }
    else if (f === 'cmyk') { const q = this.o.get().cmyk ?? rgbToCmyk(...hexToRgb(this.o.get().color)); q[i] = v; const hx = rgbToHex(...cmykToRgb(...q)); this.adopt(hx, true); this.put(a, fin, hx, q.map((x) => Math.round(x * 10) / 10) as [number, number, number, number]); }
    else if (f === 'hsl') {
      if (i === 0) this.hue = v;
      else { const q = hsvToHsl(this.sat, this.val); q[i - 1] = v; [this.sat, this.val] = hslToHsv(q[0], q[1]); }
      this.put(a, fin);
    } else { if (i === 0) this.hue = v; if (i === 1) this.sat = v; if (i === 2) this.val = v; this.put(a, fin); }
  }
  private buildSliders() {
    const { f, names, max } = this.channels(colorFormat());
    this.sliderBars = names.map((n, i) => {
      const knob = h('i', { class: 'cs-knob' });
      const bar = h('div', { class: 'cs-bar cs-chbar', title: n }, knob);
      this.drag(bar, (x, _y, fin) => this.chanSet(f as ColorFormat, i, Math.round(x * max[i] * 10) / 10, fin));
      return { bar, knob, i };
    });
    this.slidersEl.replaceChildren(...this.sliderBars.map((b, i) => h('div', { class: 'cs-slider' }, h('span', {}, names[i][0]), b.bar)));
  }
  /** Each slider's gradient: the colors it would give, the other channels as they are. */
  private syncSliders() {
    const { f, max } = this.channels(colorFormat());
    const rgb = hexToRgb(this.o.get().color);
    const cmyk = this.o.get().cmyk ?? rgbToCmyk(...rgb);
    const [sl, ll] = hsvToHsl(this.sat, this.val);
    const at = (i: number, t: number): string => {
      const x = t * max[i];
      if (f === 'rgb') { const q = [...rgb] as [number, number, number]; q[i] = x; return rgbToHex(...q); }
      if (f === 'cmyk') { const q = [...cmyk] as [number, number, number, number]; q[i] = x; return rgbToHex(...cmykToRgb(...q)); }
      if (f === 'hsl') { const q = [this.hue, sl, ll]; q[i] = x; const [s2, v2] = hslToHsv(q[1], q[2]); return rgbToHex(...hsbToRgb(q[0], s2, v2)); }
      const q = [this.hue, this.sat, this.val]; q[i] = x; return rgbToHex(...hsbToRgb(q[0] % 360, q[1], q[2]));
    };
    for (const b of this.sliderBars) {
      const n = b.i === 0 && (f === 'hsv' || f === 'hsl') ? 12 : f === 'hsl' && b.i === 2 ? 4 : 6;
      b.bar.style.background = `linear-gradient(90deg, ${Array.from({ length: n + 1 }, (_, k) => at(b.i, k / n)).join(', ')})`;
      const val = this.chanGet(f as ColorFormat, b.i);
      b.knob.style.left = `${(val / max[b.i]) * 100}%`;
      b.knob.style.background = this.o.get().color;
    }
  }

  /** Take a color's hue / saturation / value (keeping hue and saturation when the color has none). */
  private adopt(hex: string, force = false) {
    if (!force && hex.toLowerCase() === this.lastHex) return;
    const [hh, s, v] = rgbToHsb(...hexToRgb(hex));
    if (s > 0.5 && v > 0.5) this.hue = hh;
    if (v > 0.5) this.sat = s;
    this.val = v;
    this.lastHex = hex.toLowerCase();
  }
  private hex() { return rgbToHex(...hsbToRgb(this.hue, this.sat, this.val)); }
  private put(alpha: number, final: boolean, hex = this.hex(), cmyk?: [number, number, number, number]) {
    this.lastHex = hex.toLowerCase();
    this.o.set({ color: hex, alpha: Math.max(0, Math.min(1, alpha)), cmyk }, final);
    if (final) { rememberColor(hex); this.fillSwatches(); }
    this.sync(true);
  }
  private drag(el: HTMLElement, fn: (x: number, y: number, final: boolean) => void) {
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      const at = (ev: PointerEvent, f: boolean) => { const r = el.getBoundingClientRect(); fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)), f); };
      at(e, false);
      el.classList.add('drag');
      // Pointer moves come faster than frames: apply the latest one once per frame (smooth, no backlog).
      let last: PointerEvent | null = null, raf = 0;
      const mv = (ev: PointerEvent) => { last = ev; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (last) at(last, false); }); };
      const up = (ev: PointerEvent) => { cancelAnimationFrame(raf); raf = 0; last = null; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); el.classList.remove('drag'); at(ev, true); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
  }

  /** The channel boxes for the chosen format (HEX is one text box). */
  private buildFields() {
    const f = colorFormat();
    this.boxes = [];
    const a = () => this.o.get().alpha;
    if (f === 'hex') {
      const inp = h('input', { type: 'text', class: 'cs-hex', spellcheck: 'false', title: 'Hex color (3, 6 or 8 digits)' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = this.o.get().color.slice(1).toUpperCase(); inp.blur(); } });
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('change', () => { const c = readColor(inp.value, 'hex'); if (c) { this.adopt(c.color, true); this.put(c.alpha ?? a(), true, c.color); } else inp.value = this.o.get().color.slice(1).toUpperCase(); });
      this.boxes.push(inp);
      this.fields.replaceChildren(inp);
      this.fields.dataset.n = '1';
      return;
    }
    const { names, max } = this.channels(f);
    names.forEach((t, i) => this.boxes.push(new NumberBox({ integer: true, get: () => Math.round(this.chanGet(f, i)), set: (v, fin) => this.chanSet(f, i, v, fin), min: 0, max: max[i], title: t, suffix: max[i] === 360 ? '°' : '', decimals: 0, cls: 'cs-ch', prop: null })));
    this.fields.replaceChildren(...this.boxes.map((b) => (b as NumberBox).el));
    this.fields.dataset.n = String(this.boxes.length);
  }

  private swatchSection(lists: SwatchList[]) {
    if (!lists.some((l) => l.value === shownList)) shownList = lists[0].value;
    const src = lists.length > 1 ? new Dropdown({ options: lists.map((l) => ({ value: l.value, label: l.label })), value: shownList, editable: false, cls: 'cs-src', onChange: (v) => { shownList = v; this.fillSwatches(); } }).el : null;
    this.swatchRow = h('div', { class: 'cs-swatches' });
    this.fillSwatches();
    return h('div', { class: 'cs-sw-sec' }, src, this.swatchRow);
  }
  /** Draw the swatches again (the app changed them). */
  fillSwatches() {
    const row = this.swatchRow, list = this.o.lists?.find((l) => l.value === shownList);
    if (!row || !list) return;
    const chips = list.items().map((s) => {
      const b = h('button', { type: 'button', class: 'cs-sw', title: s.title, onclick: () => { if (s.color) this.take(s.color, s.alpha, true); else s.pick?.(); } });
      b.style.background = s.bg;
      return b;
    });
    row.replaceChildren(...(chips.length ? chips : [h('span', { class: 'cs-none' }, list.none)]));
  }
  /** Take a color from outside: a swatch, the color it started with. `tell`: the app hears of it too. */
  take(hex: string, alpha = this.o.get().alpha, tell = false) { this.adopt(hex, true); if (tell) this.put(alpha, true, hex); else this.sync(true); }

  /** Redraw from the current color (`internal`: the change came from here, keep hue/saturation as they are). */
  sync(internal = false) {
    const c = this.shown ? { ...this.o.get(), color: this.shown } : this.o.get();
    if (!internal) this.adopt(c.color);
    const pure = rgbToHex(...hsbToRgb(this.hue, 100, 100));
    this.sv.style.setProperty('--hue', pure);
    this.svKnob.style.left = `${this.sat}%`;
    this.svKnob.style.top = `${100 - this.val}%`;
    this.svKnob.style.background = c.color;
    this.hueKnob.style.left = `${(this.hue / 360) * 100}%`;
    this.hueKnob.style.background = pure;
    this.alphaKnob.style.left = `${c.alpha * 100}%`;
    if (!this.lvBar.hidden) {
      const hsl = this.model() === 'hsl', [sl, ll] = hsvToHsl(this.sat, this.val);
      this.lvBar.style.background = hsl
        ? `linear-gradient(90deg, #000, ${rgbToHex(...hsbToRgb(this.hue, ...hslToHsv(sl, 50)))}, #fff)`
        : `linear-gradient(90deg, #000, ${rgbToHex(...hsbToRgb(this.hue, this.sat, 100))})`;
      this.lvKnob.style.left = `${hsl ? ll : this.val}%`;
      this.lvKnob.style.background = c.color;
    }
    if (!this.slidersEl.hidden) this.syncSliders();
    this.drawShape();
    this.alphaBar.style.setProperty('--c', c.color);
    this.alphaKnob.style.background = c.color;
    for (const b of this.boxes) {
      if (b instanceof HTMLInputElement) { if (document.activeElement !== b) b.value = c.color.replace('#', '').toUpperCase(); }
      else b.sync();
    }
    this.alphaBox.sync();
  }
}

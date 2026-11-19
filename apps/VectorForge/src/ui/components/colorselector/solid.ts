// The color picker body (Color mode of the color selector, and the stop / preset color pop-ups): a saturation ×
// value square, hue and opacity bars, the eyedropper, the color in the chosen format and the page's colors.
import { BRAND } from '../../../brand';
import type { Editor } from '../../../core/editor';
import type { Paint } from '../../../core/model/types';
import { hexToRgb, paintPreview, rgbToHex } from '../../../core/renderer/paint';
import { cmykToRgb, hsbToRgb, hslToRgb, rgbToCmyk, rgbToHsb, rgbToHsl } from '../../colormath';
import { h, svgIcon, toast } from '../../dom';
import { ICONS } from '../../icons';
import { PREFS } from '../../prefs';
import { DEFAULT_SWATCHES } from '../../swatch-lib';
import { Dropdown } from '../dropdown';
import { NumberBox } from '../numbox';
import { COLOR_FORMATS, colorFormat, onColorFormat, readColor, rememberColor, setColorFormat, type ColorFormat } from '../colorfmt';
import { documentColors } from '../painthost';

export interface ColorValue { color: string; alpha: number; cmyk?: [number, number, number, number] }
export interface SolidPickerOptions {
  get(): ColorValue;
  set(c: ColorValue, final: boolean): void;
  ed?: Editor;
  /** The page's colors / swatches / recent row (default true). */
  swatches?: boolean;
  /** A swatch that is not a plain color (a gradient swatch) was clicked. */
  onPaint?: (p: Paint) => void;
}

/** Pick a color from anywhere on the screen (Chromium's EyeDropper); null when cancelled or unsupported. */
export async function pickScreenColor(): Promise<string | null> {
  const ED = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
  if (!ED) { toast(`The eyedropper needs a Chromium browser (or the ${BRAND.name} app).`); return null; }
  try { const r = await new ED().open(); const v = r.sRGBHex; if (v.startsWith('#')) return v.toLowerCase(); const m = /rgba?\(([^)]+)\)/.exec(v); if (!m) return null; const [r1, g, b] = m[1].split(/[\s,]+/).map(Number); return rgbToHex(r1, g, b); } catch { return null; }
}

let swatchSource: 'page' | 'swatches' | 'recent' = 'page';

export class SolidPicker {
  readonly el: HTMLDivElement;
  private o: SolidPickerOptions;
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
  private off: () => void;

  constructor(o: SolidPickerOptions) {
    this.o = o;
    this.adopt(o.get().color, true);
    this.svKnob = h('i', { class: 'cs-knob' });
    this.sv = h('div', { class: 'cs-sv', title: 'Saturation and brightness' }, this.svKnob);
    this.hueKnob = h('i', { class: 'cs-knob' });
    this.hueBar = h('div', { class: 'cs-bar cs-hue', title: 'Hue' }, this.hueKnob);
    this.alphaKnob = h('i', { class: 'cs-knob' });
    this.alphaBar = h('div', { class: 'cs-bar cs-alpha', title: 'Opacity' }, h('b'), this.alphaKnob);
    const drop = h('button', { class: 'icon-btn cs-drop', title: 'Pick a color from the screen' }, svgIcon(ICONS.eyedropper, 15));
    drop.onclick = async () => { const c = await pickScreenColor(); if (c) { this.adopt(c, true); this.put(this.o.get().alpha, true, c); } };
    this.fmt = new Dropdown({ options: COLOR_FORMATS.map(([v, l]) => ({ value: v, label: l })), value: colorFormat(), editable: false, cls: 'cs-fmt', title: 'Color format (every color box follows it)', onChange: (v) => setColorFormat(v as ColorFormat) });
    this.fields = h('div', { class: 'cs-fields' });
    this.alphaBox = new NumberBox({ get: () => Math.round(this.o.get().alpha * 100), set: (v, f) => this.put(v / 100, f), min: 0, max: 100, suffix: '%', title: 'Opacity', cls: 'cs-a', prop: 'opacity', decimals: 0, reset: 100 });
    this.el = h('div', { class: 'cs-solid' },
      this.sv,
      h('div', { class: 'cs-bars-row' }, drop, h('div', { class: 'cs-bars' }, this.hueBar, this.alphaBar)),
      h('div', { class: 'cs-fmt-row' }, this.fmt.el, this.fields, this.alphaBox.el));
    if (o.swatches !== false) this.el.append(this.swatchSection());
    this.drag(this.sv, (x, y, f) => { this.sat = x * 100; this.val = (1 - y) * 100; this.put(this.o.get().alpha, f); });
    this.drag(this.hueBar, (x, _y, f) => { this.hue = x * 360; this.put(this.o.get().alpha, f); });
    this.drag(this.alphaBar, (x, _y, f) => this.put(Math.round(x * 100) / 100, f));
    this.buildFields();
    this.off = onColorFormat(() => { this.fmt.value = colorFormat(); this.buildFields(); });
    this.sync();
  }
  destroy() { this.off(); }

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
    const rgb = () => hexToRgb(this.o.get().color);
    const cmyk = (): [number, number, number, number] => this.o.get().cmyk ?? rgbToCmyk(...rgb());
    const a = () => this.o.get().alpha;
    const box = (title: string, max: number, get: () => number, set: (v: number, fin: boolean) => void, suffix = '') =>
      new NumberBox({ get: () => Math.round(get()), set, min: 0, max, title, suffix, decimals: 0, cls: 'cs-ch', prop: null });
    if (f === 'hex') {
      const inp = h('input', { type: 'text', class: 'cs-hex', spellcheck: 'false', title: 'Hex color (3, 6 or 8 digits)' });
      inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') inp.blur(); if (e.key === 'Escape') { inp.value = this.o.get().color.slice(1).toUpperCase(); inp.blur(); } });
      inp.addEventListener('focus', () => inp.select());
      inp.addEventListener('change', () => { const c = readColor(inp.value, 'hex'); if (c) { this.adopt(c.color, true); this.put(c.alpha ?? a(), true, c.color); } else inp.value = this.o.get().color.slice(1).toUpperCase(); });
      this.boxes.push(inp);
      this.fields.replaceChildren(inp);
      return;
    }
    const ch = (i: number) => (v: number, fin: boolean) => {
      if (f === 'rgb') { const q = rgb(); q[i] = v; const hx = rgbToHex(...q); this.adopt(hx, true); this.put(a(), fin, hx); }
      else if (f === 'cmyk') { const q = cmyk(); q[i] = v; const hx = rgbToHex(...cmykToRgb(...q)); this.adopt(hx, true); this.put(a(), fin, hx, q.map((x) => Math.round(x * 10) / 10) as [number, number, number, number]); }
      else if (f === 'hsl') { const q = rgbToHsl(...rgb()); if (i === 0) this.hue = v; q[0] = this.hue; q[i] = v; const hx = rgbToHex(...hslToRgb(q[0], q[1], q[2])); this.adopt(hx, true); if (i === 0) this.hue = v; this.put(a(), fin, hx); }
      else { if (i === 0) this.hue = v; if (i === 1) this.sat = v; if (i === 2) this.val = v; this.put(a(), fin); }
    };
    if (f === 'rgb') ['Red', 'Green', 'Blue'].forEach((t, i) => this.boxes.push(box(t, 255, () => rgb()[i], ch(i))));
    else if (f === 'cmyk') ['Cyan', 'Magenta', 'Yellow', 'Black'].forEach((t, i) => this.boxes.push(box(t, 100, () => cmyk()[i], ch(i))));
    else if (f === 'hsl') ['Hue', 'Saturation', 'Lightness'].forEach((t, i) => this.boxes.push(box(t, i ? 100 : 360, () => (i === 0 ? this.hue : rgbToHsl(...rgb())[i]), ch(i), i ? '' : '°')));
    else ['Hue', 'Saturation', 'Brightness (value)'].forEach((t, i) => this.boxes.push(box(t, i ? 100 : 360, () => [this.hue, this.sat, this.val][i], ch(i), i ? '' : '°')));
    this.fields.replaceChildren(...this.boxes.map((b) => (b as NumberBox).el));
    this.fields.dataset.n = String(this.boxes.length);
  }

  private swatchSection() {
    const src = new Dropdown({ options: [{ value: 'page', label: 'On this page' }, { value: 'swatches', label: 'Swatches' }, { value: 'recent', label: 'Recent' }], value: swatchSource, editable: false, cls: 'cs-src', onChange: (v) => { swatchSource = v as typeof swatchSource; this.fillSwatches(); } });
    this.swatchRow = h('div', { class: 'cs-swatches' });
    this.fillSwatches();
    return h('div', { class: 'cs-sw-sec' }, src.el, this.swatchRow);
  }
  private fillSwatches() {
    const row = this.swatchRow; if (!row) return;
    const ed = this.o.ed;
    const chip = (bg: string, title: string, pick: () => void) => { const b = h('button', { class: 'cs-sw', title, onclick: pick }); b.style.background = bg; return b; };
    let chips: HTMLElement[] = [];
    if (swatchSource === 'swatches') {
      const list = ed?.store.doc.swatches ?? DEFAULT_SWATCHES;
      chips = list.filter((s) => s.paint.type !== 'none').map((s) => chip(paintPreview(s.paint), s.name, () => {
        if (s.paint.type === 'solid') { this.adopt(s.paint.color, true); this.put(s.paint.alpha, true, s.paint.color); } else this.o.onPaint?.(s.paint);
      }));
    } else {
      const cols = swatchSource === 'recent' ? PREFS.recentColors ?? [] : ed ? documentColors(ed) : [];
      chips = cols.map((c) => chip(c, c.toUpperCase(), () => { this.adopt(c, true); this.put(this.o.get().alpha, true, c); }));
    }
    row.replaceChildren(...(chips.length ? chips : [h('span', { class: 'cs-none' }, swatchSource === 'recent' ? 'No recent colors yet' : 'No colors yet')]));
  }

  /** Redraw from the current color (`internal`: the change came from here, keep hue/saturation as they are). */
  sync(internal = false) {
    const c = this.o.get();
    if (!internal) this.adopt(c.color);
    const pure = rgbToHex(...hsbToRgb(this.hue, 100, 100));
    this.sv.style.setProperty('--hue', pure);
    this.svKnob.style.left = `${this.sat}%`;
    this.svKnob.style.top = `${100 - this.val}%`;
    this.svKnob.style.background = c.color;
    this.hueKnob.style.left = `${(this.hue / 360) * 100}%`;
    this.hueKnob.style.background = pure;
    this.alphaKnob.style.left = `${c.alpha * 100}%`;
    this.alphaBar.style.setProperty('--c', c.color);
    this.alphaKnob.style.background = c.color;
    for (const b of this.boxes) {
      if (b instanceof HTMLInputElement) { if (document.activeElement !== b) b.value = c.color.replace('#', '').toUpperCase(); }
      else b.sync();
    }
    this.alphaBox.sync();
  }
}

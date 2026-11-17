import type { Editor } from '../../core/editor';
import { uid } from '../../core/model/factory';
import type { GradientStop, Paint, Swatch } from '../../core/model/types';
import { localBounds } from '../../core/geometry/compute';
import { hexToRgb, paintPreview, rgbToHex } from '../../core/renderer/paint';
import { DEG } from '../../core/math/matrix';
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { askYesNo } from '../dialogs';
import { fillStrokeWidget, getPaint, Panel, setPaint, styleTargets } from '../widgets';

// ───────────────────────── color maths ─────────────────────────
export function rgbToHsb(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [((hh * 60) + 360) % 360, mx ? (d / mx) * 100 : 0, mx * 100];
}
export function hsbToRgb(hh: number, s: number, v: number): [number, number, number] {
  s /= 100; v /= 100;
  const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = hh < 60 ? [c, x, 0] : hh < 120 ? [x, c, 0] : hh < 180 ? [0, c, x] : hh < 240 ? [0, x, c] : hh < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const [hh] = rgbToHsb(r * 255, g * 255, b * 255);
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [hh, s * 100, l * 100];
}
export function hslToRgb(hh: number, s: number, l: number): [number, number, number] {
  s /= 100; l /= 100;
  const v = l + s * Math.min(l, 1 - l), sv = v ? 2 * (1 - l / v) : 0;
  return hsbToRgb(hh, sv * 100, v * 100);
}
export function rgbToCmyk(r: number, g: number, b: number): [number, number, number, number] {
  r /= 255; g /= 255; b /= 255;
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return [0, 0, 0, 100];
  return [((1 - r - k) / (1 - k)) * 100, ((1 - g - k) / (1 - k)) * 100, ((1 - b - k) / (1 - k)) * 100, k * 100];
}
export function cmykToRgb(c: number, m: number, y: number, k: number): [number, number, number] {
  return [255 * (1 - c / 100) * (1 - k / 100), 255 * (1 - m / 100) * (1 - k / 100), 255 * (1 - y / 100) * (1 - k / 100)];
}

type Mode = 'hsl' | 'hsv' | 'rgb' | 'cmyk';
const MODES: [Mode, string][] = [['hsl', 'HSL'], ['hsv', 'HSV'], ['rgb', 'RGB'], ['cmyk', 'CMYK']];
let lastMode: Mode = 'hsv';
let wheelOpen = true;

/**
 * Color panel (F6), like Inkscape's Fill and Stroke colors: HSL / HSV / RGB / CMYK sliders with live gradients, alpha,
 * an RGBA hex field and a foldable color triangle. Edits the active Fill or Stroke, or the selected gradient stop.
 */
export class ColorPanel extends Panel {
  private mode: Mode = lastMode;
  /** Keep hue/saturation while the color is gray or black so the sliders don't jump. */
  private hue = 210;
  private sat = 70;
  private stopIndex: number | null = null;
  constructor(ed: Editor) {
    super(ed, 'color');
    // A CMYK document (New Document › Color Mode) opens the panel in CMYK.
    let seen: string | undefined;
    const cm = () => { const d = ed.store.doc, key = `${d.name}|${d.colorMode}`; if (key === seen) return; seen = key; if (d.colorMode === 'cmyk' && this.mode !== 'cmyk') { this.mode = 'cmyk'; this.rebuild(); } };
    ed.store.on('load', cm); ed.store.on('change', cm);
    this.rebuild();
  }

  /** Which color this panel edits: a solid paint, or the selected stop of a gradient. */
  private current(): { color: string; alpha: number } | null {
    const p = getPaint(this.ed);
    if (p.type === 'solid') return { color: p.color, alpha: p.alpha };
    if (p.type === 'linear' || p.type === 'radial') { const st = p.stops[Math.min(this.stopIndex ?? 0, p.stops.length - 1)]; return st ? { color: st.color, alpha: st.alpha } : null; }
    return null;
  }
  setColor(color: string, alpha: number, final: boolean, cmyk?: [number, number, number, number]) {
    const p = getPaint(this.ed);
    if (cmyk && p.type !== 'linear' && p.type !== 'radial') { setPaint(this.ed, { type: 'solid', color, alpha, cmyk: cmyk.map((v) => Math.round(v * 10) / 10) as [number, number, number, number] }, final ? 'Color' : false); return; }
    if (p.type === 'linear' || p.type === 'radial') {
      const i = Math.min(this.stopIndex ?? 0, p.stops.length - 1);
      setPaint(this.ed, { ...p, stops: p.stops.map((s, j) => (j === i ? { ...s, color, alpha } : s)) } as Paint, final ? 'Gradient stop color' : false);
    } else setPaint(this.ed, { type: 'solid', color, alpha }, final ? 'Color' : false);
  }
  editStop(i: number) { this.stopIndex = i; this.rebuild(); }

  build() {
    const ed = this.ed;
    const cur = this.current();
    const c = cur ?? { color: '#000000', alpha: 1 };
    const rgbNow = () => hexToRgb(this.current()?.color ?? c.color);
    const alphaNow = () => this.current()?.alpha ?? 1;
    const remember = () => { const [hh, s, v] = rgbToHsb(...rgbNow()); if (s > 0.5 && v > 0.5) this.hue = hh; if (v > 0.5) this.sat = s; };
    remember();
    const modeSel = this.select('', MODES, () => this.mode, (v) => { this.mode = lastMode = v; this.rebuild(); }, false);
    const sw = (color: string, title: string) => { const b = h('button', { class: 'sw', title, onclick: () => this.setColor(color, 1, true) }); b.style.background = color; return b; };
    const head = h('div', { class: 'row color-head' }, fillStrokeWidget(ed, 'small', () => this.schedule()),
      h('div', { class: 'col' }, h('div', { class: 'row' }, modeSel,
        h('button', { class: 'icon-btn small', title: 'None', onclick: () => setPaint(ed, { type: 'none' }, 'None') }, svgIcon(ICONS.none, 14)), sw('#000000', 'Black'), sw('#ffffff', 'White'))));
    this.el.append(head);
    if (!cur) this.el.append(this.hint(getPaint(ed).type === 'none' ? 'None — pick a color or a swatch to paint.' : 'Select a gradient stop in the Gradient panel to edit its color.'));
    const sliders: HTMLElement[] = [];
    const bar = (label: string, max: number, get: () => number, set: (v: number, f: boolean) => void, bg: () => string) => {
      const row = this.slider(label, () => Math.round(get()), set, 0, max);
      const range = row.querySelector('input[type=range]') as HTMLInputElement;
      range.classList.add('color-range');
      const paint = () => { range.style.background = bg(); };
      paint();
      this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { paint(); return ''; } });
      sliders.push(row);
    };
    const put = (rgb: number[], f: boolean) => this.setColor(rgbToHex(rgb[0], rgb[1], rgb[2]), alphaNow(), f);
    const grad = (fn: (t: number) => number[], n = 7) => `linear-gradient(90deg,${[...Array(n)].map((_, i) => rgbToHex(...(fn(i / (n - 1)) as [number, number, number]))).join(',')})`;
    if (this.mode === 'hsv') {
      const v = () => rgbToHsb(...rgbNow())[2];
      bar('H', 360, () => this.hue, (x, f) => { this.hue = x; put(hsbToRgb(x, this.sat, v()), f); }, () => grad((t) => hsbToRgb(t * 360, this.sat, v())));
      bar('S', 100, () => this.sat, (x, f) => { this.sat = x; put(hsbToRgb(this.hue, x, v()), f); }, () => grad((t) => hsbToRgb(this.hue, t * 100, v()), 2));
      bar('V', 100, v, (x, f) => put(hsbToRgb(this.hue, this.sat, x), f), () => grad((t) => hsbToRgb(this.hue, this.sat, t * 100), 2));
    } else if (this.mode === 'hsl') {
      const hsl = () => rgbToHsl(...rgbNow());
      const sl = () => { const q = hsl(); return [q[2] > 0.5 && q[2] < 99.5 ? q[1] : this.sat, q[2]]; };
      bar('H', 360, () => this.hue, (x, f) => { this.hue = x; const [s2, l] = sl(); put(hslToRgb(x, s2, l), f); }, () => { const [s2, l] = sl(); return grad((t) => hslToRgb(t * 360, s2, l)); });
      bar('S', 100, () => sl()[0], (x, f) => { this.sat = x; put(hslToRgb(this.hue, x, sl()[1]), f); }, () => grad((t) => hslToRgb(this.hue, t * 100, sl()[1]), 2));
      bar('L', 100, () => sl()[1], (x, f) => put(hslToRgb(this.hue, sl()[0], x), f), () => grad((t) => hslToRgb(this.hue, sl()[0], t * 100), 3));
    } else if (this.mode === 'rgb') {
      const ch = (i: number) => (v: number, f: boolean) => { const cc = rgbNow(); cc[i] = v; put(cc, f); };
      const g2 = (i: number) => () => grad((t) => { const q = rgbNow(); q[i] = t * 255; return q; }, 2);
      bar('R', 255, () => rgbNow()[0], ch(0), g2(0));
      bar('G', 255, () => rgbNow()[1], ch(1), g2(1));
      bar('B', 255, () => rgbNow()[2], ch(2), g2(2));
    } else {
      // Exact CMYK values are kept on the color (and exported), not just converted to RGB.
      const ck = (): [number, number, number, number] => { const p = getPaint(ed); return p.type === 'solid' && p.cmyk ? [...p.cmyk] : rgbToCmyk(...rgbNow()); };
      const ch = (i: number) => (v: number, f: boolean) => { const q = ck(); q[i] = v; const rgb = cmykToRgb(...q); this.setColor(rgbToHex(rgb[0], rgb[1], rgb[2]), alphaNow(), f, q); };
      const g2 = (i: number) => () => grad((t) => { const q = ck(); q[i] = t * 100; return cmykToRgb(...q); }, 2);
      bar('C', 100, () => ck()[0], ch(0), g2(0));
      bar('M', 100, () => ck()[1], ch(1), g2(1));
      bar('Y', 100, () => ck()[2], ch(2), g2(2));
      bar('K', 100, () => ck()[3], ch(3), g2(3));
    }
    bar('A', 100, () => alphaNow() * 100, (v, f) => this.setColor(this.current()?.color ?? c.color, v / 100, f), () => `linear-gradient(90deg,transparent,${this.current()?.color ?? c.color}), repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0/8px 8px`);
    // RGBA hex, like Inkscape (6 or 8 digits accepted).
    const hexOf = () => { const q = this.current(); return q ? `${q.color.replace('#', '')}${Math.round(q.alpha * 255).toString(16).padStart(2, '0')}`.toLowerCase() : ''; };
    const hex = h('input', { type: 'text', class: 'hex', value: hexOf(), title: 'RGBA — 6 or 8 hex digits' });
    hex.addEventListener('keydown', (e) => e.stopPropagation());
    hex.addEventListener('change', () => {
      const v = hex.value.trim().replace(/^#/, '');
      if (/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) this.setColor(`#${v.slice(0, 6).toLowerCase()}`, v.length === 8 ? parseInt(v.slice(6), 16) / 255 : alphaNow(), true);
    });
    this.bindings.push({ el: hex, get: hexOf });
    const picker = h('input', { type: 'color', value: c.color, title: 'System color picker' });
    picker.oninput = () => this.setColor(picker.value, alphaNow(), false);
    picker.onchange = () => this.commit('Color');
    this.bindings.push({ el: picker, get: () => this.current()?.color ?? '#000000' });
    // Color triangle (GTK / GIMP): drag the ring for the hue, inside the triangle for saturation and value. Foldable.
    const W = 180, R = W / 2, RIN = R - 16, TR = RIN - 4;
    const wheel = h('canvas', { class: 'wheel', width: W, height: W });
    const wc = wheel.getContext('2d')!;
    // Triangle corners: the pure hue points at the hue's angle, white and black follow at +120° and +240°.
    const corners = () => { const a = this.hue * DEG; return [0, 1, 2].map((k) => ({ x: R + Math.cos(a + (k * 2 * Math.PI) / 3) * TR, y: R + Math.sin(a + (k * 2 * Math.PI) / 3) * TR })); };
    const bary = (x: number, y: number) => {
      const [A, B, C] = corners();
      const d = (B.y - C.y) * (A.x - C.x) + (C.x - B.x) * (A.y - C.y);
      const u = ((B.y - C.y) * (x - C.x) + (C.x - B.x) * (y - C.y)) / d, v = ((C.y - A.y) * (x - C.x) + (A.x - C.x) * (y - C.y)) / d;
      return [u, v, 1 - u - v];
    };
    const drawWheel = () => {
      const img = wc.createImageData(W, W);
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        const dx = x - R + 0.5, dy = y - R + 0.5, dd = Math.hypot(dx, dy), i = (y * W + x) * 4;
        let rgb: number[] | null = null, al = 255;
        if (dd <= R && dd >= RIN) { rgb = hsbToRgb(((Math.atan2(dy, dx) / DEG) + 360) % 360, 100, 100); al = dd > R - 1 ? (R - dd) * 255 : dd < RIN + 1 ? (dd - RIN) * 255 : 255; }
        else {
          const [hu, wh, bk] = bary(x + 0.5, y + 0.5);
          if (hu >= -0.01 && wh >= -0.01 && bk >= -0.01) {
            const v = Math.max(0, Math.min(1, hu + wh)), sv = v > 1e-6 ? Math.max(0, Math.min(1, hu / v)) : 0;
            rgb = hsbToRgb(this.hue, sv * 100, v * 100);
          }
        }
        if (!rgb) continue;
        img.data[i] = rgb[0]; img.data[i + 1] = rgb[1]; img.data[i + 2] = rgb[2]; img.data[i + 3] = al;
      }
      wc.putImageData(img, 0, 0);
      const ring = (x: number, y: number) => { wc.beginPath(); wc.arc(x, y, 5, 0, Math.PI * 2); wc.lineWidth = 3; wc.strokeStyle = '#000'; wc.stroke(); wc.lineWidth = 1.5; wc.strokeStyle = '#fff'; wc.stroke(); };
      const a = this.hue * DEG;
      ring(R + Math.cos(a) * (R - 8), R + Math.sin(a) * (R - 8));
      const [, sN, vN] = rgbToHsb(...rgbNow()), s1 = (vN > 0.5 ? sN : this.sat) / 100, v1 = vN / 100;
      const [A, B, C] = corners(), wa = s1 * v1, wb = (1 - s1) * v1, wk = 1 - v1;
      ring(A.x * wa + B.x * wb + C.x * wk, A.y * wa + B.y * wb + C.y * wk);
    };
    let grab: 'ring' | 'tri' | null = null;
    const pickWheel = (e: PointerEvent, f: boolean) => {
      const bb = wheel.getBoundingClientRect(), k = W / bb.width;
      const x = (e.clientX - bb.left) * k, y = (e.clientY - bb.top) * k;
      if (!grab) grab = Math.hypot(x - R, y - R) >= RIN - 2 ? 'ring' : 'tri';
      if (grab === 'ring') {
        this.hue = ((Math.atan2(y - R, x - R) / DEG) + 360) % 360;
        const [, sN, vN] = rgbToHsb(...rgbNow());
        put(hsbToRgb(this.hue, vN > 0.5 ? sN : this.sat, Math.max(vN, 1)), f);
      } else {
        let [hu, wh, bk] = bary(x, y);
        hu = Math.max(0, hu); wh = Math.max(0, wh); bk = Math.max(0, bk);
        const t = hu + wh + bk || 1; hu /= t; wh /= t;
        const v = hu + wh, sv = v > 1e-6 ? hu / v : this.sat / 100;
        this.sat = sv * 100;
        put(hsbToRgb(this.hue, sv * 100, v * 100), f);
      }
      drawWheel();
    };
    wheel.onpointerdown = (e) => { grab = null; wheel.setPointerCapture(e.pointerId); pickWheel(e, false); wheel.onpointermove = (ev) => pickWheel(ev, false); };
    wheel.onpointerup = (e) => { wheel.onpointermove = null; pickWheel(e, true); grab = null; };
    this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { if (wheelOpen) drawWheel(); return ''; } });
    const fold = h('button', { class: `fold-head${wheelOpen ? ' open' : ''}` }, svgIcon(ICONS.caret, 10), h('span', {}, 'Color Triangle'));
    const wheelBox = h('div', { class: 'wheel-box', hidden: !wheelOpen }, wheel);
    fold.onclick = () => { wheelOpen = !wheelOpen; fold.classList.toggle('open', wheelOpen); wheelBox.hidden = !wheelOpen; if (wheelOpen) drawWheel(); };
    if (wheelOpen) drawWheel();
    this.el.append(fold, wheelBox, ...sliders, this.row(h('span', { class: 'row-label' }, 'RGBA'), hex, picker));
  }
}

// ───────────────────────── Swatches ─────────────────────────

const g = (id: string, name: string, stops: GradientStop[]): Swatch => ({ id, name, paint: { type: 'linear', x1: 0, y1: 0, x2: 100, y2: 0, stops } });
export const DEFAULT_SWATCHES: Swatch[] = [
  ...['#ffffff', '#e6e6e6', '#b3b3b3', '#808080', '#4d4d4d', '#262626', '#000000'].map((c, i) => ({ id: `d${i}`, name: c, paint: { type: 'solid', color: c, alpha: 1 } as Paint })),
  ...['#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#00c7be', '#30b0ff', '#4c8dff', '#5856d6', '#af52de', '#ff2d55', '#a2845e'].map((c, i) => ({ id: `c${i}`, name: c, paint: { type: 'solid', color: c, alpha: 1 } as Paint })),
  // Roblox UI palette
  ...[['#00a2ff', 'Roblox blue'], ['#02b757', 'Roblox green'], ['#e2231a', 'Roblox red'], ['#f5cd30', 'Gold'], ['#232527', 'UI dark'], ['#393b3d', 'UI panel'], ['#bdbebe', 'UI light']].map(([c, n], i) => ({ id: `r${i}`, name: n, paint: { type: 'solid', color: c, alpha: 1 } as Paint })),
  g('g0', 'White → black', [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }]),
  g('g1', 'Fade', [{ offset: 0, color: '#ffffff', alpha: 1 }, { offset: 1, color: '#ffffff', alpha: 0 }]),
  g('g2', 'Sunset', [{ offset: 0, color: '#ff9500', alpha: 1 }, { offset: 1, color: '#ff2d55', alpha: 1 }]),
  g('g3', 'Ocean', [{ offset: 0, color: '#00c7be', alpha: 1 }, { offset: 1, color: '#4c8dff', alpha: 1 }]),
  g('g4', 'Gold bevel', [{ offset: 0, color: '#fff2b0', alpha: 1 }, { offset: 0.5, color: '#f5cd30', alpha: 1 }, { offset: 1, color: '#a8740a', alpha: 1 }]),
];

/** Swatches: click to paint the active Fill/Stroke; + saves the current paint; right-click removes. Stored in the document. */
export class SwatchesPanel extends Panel {
  constructor(ed: Editor) { super(ed, 'swatches'); this.rebuild(); }
  private list(): Swatch[] { return this.ed.store.doc.swatches ?? DEFAULT_SWATCHES; }
  private save(list: Swatch[], label: string) { this.ed.store.doc.swatches = list; this.ed.store.emit('change'); this.commit(label); this.rebuild(); }
  build() {
    const ed = this.ed;
    const grid = h('div', { class: 'swatch-grid' });
    grid.append(h('button', { class: 'sw none', title: 'None', onclick: () => setPaint(ed, { type: 'none' }, 'None') }));
    for (const sw of this.list()) {
      const b = h('button', { class: 'sw', title: sw.name, style: { background: paintPreview(sw.paint) } });
      b.onclick = () => applySwatch(ed, sw.paint);
      b.oncontextmenu = (e) => { e.preventDefault(); askYesNo('Delete swatch', `Delete swatch “${sw.name}”?`, 'Delete', () => this.save(this.list().filter((x) => x.id !== sw.id), 'Delete swatch')); };
      grid.append(b);
    }
    this.el.append(h('div', { class: 'row' }, fillStrokeWidget(ed, 'small'), h('span', { class: 'spacer' }),
      this.btn('+ New', () => { const p = getPaint(ed); if (p.type === 'none') return; this.save([...this.list(), { id: uid('s'), name: p.type === 'solid' ? p.color : `${p.type} gradient`, paint: JSON.parse(JSON.stringify(p)) }], 'New swatch'); }, '', 'Add the active fill/stroke as a swatch'),
      this.btn('Reset', () => askYesNo('Reset swatches', 'Restore the default swatches?', 'Reset', () => { delete ed.store.doc.swatches; ed.store.emit('change'); this.commit('Reset swatches'); this.rebuild(); }))),
      grid, this.hint('Click: apply to the active Fill/Stroke · Right-click: delete'));
  }
}

/** Gradient swatches are fitted to each object's bounds when applied. */
export function applySwatch(ed: Editor, paint: Paint) {
  if (paint.type !== 'linear' && paint.type !== 'radial') { setPaint(ed, paint, 'Apply swatch'); return; }
  const targets = styleTargets(ed);
  const fit = (b: { x: number; y: number; w: number; h: number }): Paint => paint.type === 'linear'
    ? { ...paint, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2 }
    : { ...paint, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2 };
  if (!targets.length) { setPaint(ed, fit({ x: 0, y: 0, w: 100, h: 100 }), 'Apply swatch'); return; }
  for (const id of targets) ed.store.update(id, { style: { [ed.paintTarget]: fit(localBounds(ed.store, id) ?? { x: 0, y: 0, w: 100, h: 100 }) } }, true);
  ed.store.emit('change');
  ed.store.commit('Apply swatch');
}

// ───────────────────────── Gradient ─────────────────────────

/** Gradient panel: type, angle/radius, a stop bar with draggable stops (Illustrator-style), reverse. */
export class GradientPanel extends Panel {
  selected = 0;
  onEditStop: (i: number) => void = () => {};
  constructor(ed: Editor) { super(ed, 'gradient'); this.rebuild(); }
  private grad() { const p = getPaint(this.ed); return p.type === 'linear' || p.type === 'radial' ? p : null; }
  private set(p: Paint, f: boolean) { setPaint(this.ed, p, f ? 'Gradient' : false); }
  build() {
    const ed = this.ed;
    const p = getPaint(ed);
    const bounds = () => { const id = styleTargets(ed)[0]; return (id && localBounds(ed.store, id)) || { x: 0, y: 0, w: 100, h: 100 }; };
    const make = (type: 'linear' | 'radial'): Paint => {
      const g0 = this.grad();
      const base = p.type === 'solid' ? p : { color: '#ffffff', alpha: 1 };
      const stops = g0?.stops ?? [{ offset: 0, color: base.color, alpha: base.alpha }, { offset: 1, color: '#000000', alpha: 1 }];
      const b = bounds();
      return type === 'linear' ? { type, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops } : { type, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops };
    };
    this.el.append(this.row(fillStrokeWidget(ed, 'small', () => this.schedule()),
      this.select('Type', [['none', 'None / solid'], ['linear', 'Linear'], ['radial', 'Radial']], () => (p.type === 'linear' || p.type === 'radial' ? p.type : 'none'), (v) => {
        if (v === 'none') { const g0 = this.grad(); this.set(g0 ? { type: 'solid', color: g0.stops[0].color, alpha: g0.stops[0].alpha } : p, true); }
        else this.set(make(v), true);
        this.schedule();
      })));
    const g0 = this.grad();
    if (!g0) { this.el.append(this.hint('Choose Linear or Radial, or drag across an object with the Gradient tool (G).')); return; }
    this.selected = Math.min(this.selected, g0.stops.length - 1);
    // Stop bar
    const bar = h('div', { class: 'grad-bar' });
    const track = h('div', { class: 'grad-track' });
    const stopsEl = h('div', { class: 'grad-stops' });
    const draw = () => {
      const gg = this.grad(); if (!gg) return;
      track.style.background = `${paintPreview({ ...gg, type: 'linear' } as Paint)}, repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0/8px 8px`;
      stopsEl.replaceChildren(...gg.stops.map((st, i) => {
        const m = h('div', { class: `grad-stop${i === this.selected ? ' sel' : ''}`, style: { left: `${st.offset * 100}%` }, title: `${Math.round(st.offset * 100)}% — drag; drag down to remove; double-click: color` }, h('i', { style: { background: st.color } }));
        m.onpointerdown = (e) => {
          e.stopPropagation(); m.setPointerCapture(e.pointerId);
          this.selected = i; this.onEditStop(i); draw();
          const rect = stopsEl.getBoundingClientRect();
          m.onpointermove = (ev) => {
            const cur = this.grad(); if (!cur) return;
            const off = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
            const away = ev.clientY - rect.bottom > 30 && cur.stops.length > 2;
            m.style.opacity = away ? '0.3' : '1';
            this.set({ ...cur, stops: cur.stops.map((x, j) => (j === i ? { ...x, offset: off } : x)) } as Paint, false);
            m.style.left = `${off * 100}%`;
          };
          m.onpointerup = (ev) => {
            m.onpointermove = null;
            const cur = this.grad(); if (!cur) return;
            const away = ev.clientY - rect.bottom > 30 && cur.stops.length > 2;
            if (away) { this.set({ ...cur, stops: cur.stops.filter((_, j) => j !== i) } as Paint, true); this.selected = 0; }
            else this.commit('Move gradient stop');
            this.schedule();
          };
        };
        m.ondblclick = () => { const inp = h('input', { type: 'color', value: st.color }); inp.oninput = () => { const cur = this.grad()!; this.set({ ...cur, stops: cur.stops.map((x, j) => (j === i ? { ...x, color: inp.value } : x)) } as Paint, false); }; inp.onchange = () => this.commit('Stop color'); inp.click(); };
        return m;
      }));
    };
    track.onpointerdown = (e) => {
      // Click on the bar adds a stop with the color at that point.
      const cur = this.grad(); if (!cur) return;
      const rect = track.getBoundingClientRect(), off = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const sorted = [...cur.stops].sort((a, b) => a.offset - b.offset);
      const after = sorted.find((x) => x.offset >= off) ?? sorted[sorted.length - 1];
      const stops = [...cur.stops, { ...after, offset: off }];
      this.selected = stops.length - 1;
      this.set({ ...cur, stops } as Paint, true);
      this.onEditStop(this.selected);
      this.schedule();
    };
    draw();
    this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { draw(); return ''; } });
    bar.append(track, stopsEl);
    const st = () => this.grad()?.stops[this.selected];
    const stopColor = h('input', { type: 'color', value: st()?.color ?? '#000000' });
    const setStop = (patch: Partial<GradientStop>, f: boolean) => { const cur = this.grad(); if (!cur) return; this.set({ ...cur, stops: cur.stops.map((x, j) => (j === this.selected ? { ...x, ...patch } : x)) } as Paint, f); };
    stopColor.oninput = () => setStop({ color: stopColor.value }, false);
    stopColor.onchange = () => this.commit('Stop color');
    this.bindings.push({ el: stopColor, get: () => st()?.color ?? '#000000' });
    this.el.append(bar,
      this.row(h('span', { class: 'row-label' }, 'Stop'), stopColor,
        this.num('α', () => Math.round((st()?.alpha ?? 1) * 100), (v, f) => setStop({ alpha: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Stop opacity' }),
        this.num('@', () => Math.round((st()?.offset ?? 0) * 100), (v, f) => setStop({ offset: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Stop location' })));
    if (g0.type === 'linear') {
      const angle = () => { const gg = this.grad() as Extract<Paint, { type: 'linear' }>; return Math.round((-Math.atan2(gg.y2 - gg.y1, gg.x2 - gg.x1)) / DEG); };
      this.el.append(this.slider('Angle', angle, (v, f) => {
        const gg = this.grad() as Extract<Paint, { type: 'linear' }>;
        const b = bounds(), c = { x: b.x + b.w / 2, y: b.y + b.h / 2 }, a = -v * DEG;
        const len = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2;
        this.set({ ...gg, x1: c.x - Math.cos(a) * len, y1: c.y - Math.sin(a) * len, x2: c.x + Math.cos(a) * len, y2: c.y + Math.sin(a) * len }, f);
      }, -180, 180, 1, '°'));
    } else this.el.append(this.slider('Radius', () => Math.round((this.grad() as Extract<Paint, { type: 'radial' }>).r), (v, f) => this.set({ ...(this.grad() as Extract<Paint, { type: 'radial' }>), r: Math.max(0.1, v) }, f), 1, 1000));
    this.el.append(this.row(
      this.btn('Reverse', () => { const cur = this.grad()!; this.set({ ...cur, stops: cur.stops.map((x) => ({ ...x, offset: 1 - x.offset })).reverse() } as Paint, true); this.schedule(); }),
      this.btn('Fit to object', () => { const cur = this.grad()!; const m = make(cur.type); this.set({ ...m, stops: cur.stops } as Paint, true); }),
    ), this.hint('Click the bar to add a stop · drag a stop down to remove it · Gradient tool (G) edits it on the canvas'));
  }
}

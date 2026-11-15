import type { Editor } from '../../core/editor';
import { uid } from '../../core/model/factory';
import type { GradientStop, Paint, Swatch } from '../../core/model/types';
import { localBounds } from '../../core/geometry/compute';
import { hexToRgb, paintPreview, rgbToHex } from '../../core/renderer/paint';
import { DEG } from '../../core/math/matrix';
import { h } from '../dom';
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

/** Color panel (F6): HSB or RGB sliders with live gradients, hex, alpha and None. Edits the active Fill/Stroke. */
export class ColorPanel extends Panel {
  private mode: 'hsb' | 'rgb' = 'hsb';
  /** Keep hue/sat while the color is gray/black so the sliders don't jump. */
  private hsb: [number, number, number] = [210, 70, 100];
  private stopIndex: number | null = null;
  constructor(ed: Editor) { super(ed, 'color'); this.rebuild(); }

  /** Which color this panel edits: a solid paint, or the selected stop of a gradient. */
  private current(): { color: string; alpha: number } | null {
    const p = getPaint(this.ed);
    if (p.type === 'solid') return { color: p.color, alpha: p.alpha };
    if (p.type === 'linear' || p.type === 'radial') { const st = p.stops[Math.min(this.stopIndex ?? 0, p.stops.length - 1)]; return st ? { color: st.color, alpha: st.alpha } : null; }
    return null;
  }
  setColor(color: string, alpha: number, final: boolean) {
    const p = getPaint(this.ed);
    if (p.type === 'linear' || p.type === 'radial') {
      const i = Math.min(this.stopIndex ?? 0, p.stops.length - 1);
      setPaint(this.ed, { ...p, stops: p.stops.map((s, j) => (j === i ? { ...s, color, alpha } : s)) } as Paint, final ? 'Gradient stop color' : false);
    } else setPaint(this.ed, { type: 'solid', color, alpha }, final ? 'Color' : false);
  }
  editStop(i: number) { this.stopIndex = i; this.rebuild(); }

  build() {
    const ed = this.ed;
    const cur = this.current();
    if (cur) { const [hh, s, v] = rgbToHsb(...hexToRgb(cur.color)); if (s > 0.5 && v > 0.5) this.hsb[0] = hh; if (v > 0.5) this.hsb[1] = s; this.hsb[2] = v; }
    const head = h('div', { class: 'row color-head' }, fillStrokeWidget(ed, 'small', () => this.schedule()),
      h('div', { class: 'col' },
        this.select('', [['hsb', 'HSB'], ['rgb', 'RGB']], () => this.mode, (v) => { this.mode = v; this.rebuild(); }, false),
        this.row(h('button', { class: 'btn', title: 'None', onclick: () => setPaint(ed, { type: 'none' }, 'None') }, '⊘ None'),
          h('button', { class: 'btn', title: 'Black', onclick: () => this.setColor('#000000', 1, true) }, '■'),
          h('button', { class: 'btn light-sw', title: 'White', onclick: () => this.setColor('#ffffff', 1, true) }, '□'))));
    this.el.append(head);
    if (!cur) { this.el.append(this.hint(getPaint(ed).type === 'none' ? 'None — pick a color or a swatch to paint.' : 'Select a gradient stop in the Gradient panel to edit its color.')); }
    const c = cur ?? { color: '#000000', alpha: 1 };
    const sliders: HTMLElement[] = [];
    const bar = (label: string, max: number, get: () => number, set: (v: number, f: boolean) => void, bg: () => string) => {
      const row = this.slider(label, get, set, 0, max);
      const range = row.querySelector('input[type=range]') as HTMLInputElement;
      range.classList.add('color-range');
      const paint = () => { range.style.background = bg(); };
      paint();
      this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { paint(); return ''; } });
      sliders.push(row);
    };
    const rgb = () => hexToRgb(this.current()?.color ?? c.color);
    if (this.mode === 'hsb') {
      const apply = (f: boolean) => { const [r, g, b] = hsbToRgb(...this.hsb); this.setColor(rgbToHex(r, g, b), this.current()?.alpha ?? 1, f); };
      const hx = (hh: number, s: number, v: number) => rgbToHex(...hsbToRgb(hh, s, v));
      bar('H', 360, () => Math.round(this.hsb[0]), (v, f) => { this.hsb[0] = v; apply(f); }, () => `linear-gradient(90deg,${[0, 60, 120, 180, 240, 300, 360].map((d) => hx(d, this.hsb[1], this.hsb[2])).join(',')})`);
      bar('S', 100, () => Math.round(this.hsb[1]), (v, f) => { this.hsb[1] = v; apply(f); }, () => `linear-gradient(90deg,${hx(this.hsb[0], 0, this.hsb[2])},${hx(this.hsb[0], 100, this.hsb[2])})`);
      bar('B', 100, () => Math.round(this.hsb[2]), (v, f) => { this.hsb[2] = v; apply(f); }, () => `linear-gradient(90deg,#000,${hx(this.hsb[0], this.hsb[1], 100)})`);
    } else {
      const ch = (i: number) => (v: number, f: boolean) => { const cc = rgb(); cc[i] = v; this.setColor(rgbToHex(cc[0], cc[1], cc[2]), this.current()?.alpha ?? 1, f); };
      const grad = (i: number) => () => { const a = rgb(), b = rgb(); a[i] = 0; b[i] = 255; return `linear-gradient(90deg,${rgbToHex(a[0], a[1], a[2])},${rgbToHex(b[0], b[1], b[2])})`; };
      bar('R', 255, () => rgb()[0], ch(0), grad(0));
      bar('G', 255, () => rgb()[1], ch(1), grad(1));
      bar('B', 255, () => rgb()[2], ch(2), grad(2));
    }
    bar('A', 100, () => Math.round((this.current()?.alpha ?? 1) * 100), (v, f) => this.setColor(this.current()?.color ?? c.color, v / 100, f), () => `linear-gradient(90deg,transparent,${this.current()?.color ?? c.color}), repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0/8px 8px`);
    const hex = h('input', { type: 'text', class: 'hex', value: c.color.toUpperCase() });
    hex.addEventListener('keydown', (e) => e.stopPropagation());
    hex.addEventListener('change', () => { const v = hex.value.trim().replace(/^#?/, '#'); if (/^#[0-9a-f]{6}$/i.test(v)) this.setColor(v.toLowerCase(), this.current()?.alpha ?? 1, true); });
    this.bindings.push({ el: hex, get: () => (this.current()?.color ?? '').toUpperCase() });
    const picker = h('input', { type: 'color', value: c.color, title: 'System color picker' });
    picker.oninput = () => this.setColor(picker.value, this.current()?.alpha ?? 1, false);
    picker.onchange = () => this.commit('Color');
    this.bindings.push({ el: picker, get: () => this.current()?.color ?? '#000000' });
    // Spectrum strip (click to pick), like Illustrator's color ramp.
    const ramp = h('canvas', { class: 'ramp', width: 236, height: 28 });
    const rc = ramp.getContext('2d')!;
    for (let x = 0; x < 236; x++) {
      const g = rc.createLinearGradient(0, 0, 0, 28);
      const [r, gg, b] = hsbToRgb((x / 236) * 360, 100, 100);
      g.addColorStop(0, '#fff'); g.addColorStop(0.5, rgbToHex(r, gg, b)); g.addColorStop(1, '#000');
      rc.fillStyle = g; rc.fillRect(x, 0, 1, 28);
    }
    const pickRamp = (e: PointerEvent, f: boolean) => {
      const b = ramp.getBoundingClientRect();
      const x = Math.max(0, Math.min(235, Math.round(((e.clientX - b.left) / b.width) * 236))), y = Math.max(0, Math.min(27, Math.round(((e.clientY - b.top) / b.height) * 28)));
      const d = rc.getImageData(x, y, 1, 1).data;
      this.setColor(rgbToHex(d[0], d[1], d[2]), this.current()?.alpha ?? 1, f);
    };
    ramp.onpointerdown = (e) => { ramp.setPointerCapture(e.pointerId); pickRamp(e, false); ramp.onpointermove = (ev) => pickRamp(ev, false); };
    ramp.onpointerup = (e) => { ramp.onpointermove = null; pickRamp(e, true); };
    this.el.append(...sliders, this.row(h('span', { class: 'row-label' }, '#'), hex, picker), ramp);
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
      b.oncontextmenu = (e) => { e.preventDefault(); if (confirm(`Delete swatch “${sw.name}”?`)) this.save(this.list().filter((x) => x.id !== sw.id), 'Delete swatch'); };
      grid.append(b);
    }
    this.el.append(h('div', { class: 'row' }, fillStrokeWidget(ed, 'small'), h('span', { class: 'spacer' }),
      this.btn('+ New', () => { const p = getPaint(ed); if (p.type === 'none') return; this.save([...this.list(), { id: uid('s'), name: p.type === 'solid' ? p.color : `${p.type} gradient`, paint: JSON.parse(JSON.stringify(p)) }], 'New swatch'); }, '', 'Add the active fill/stroke as a swatch'),
      this.btn('Reset', () => { if (confirm('Restore the default swatches?')) { delete ed.store.doc.swatches; ed.store.emit('change'); this.commit('Reset swatches'); this.rebuild(); } })),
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

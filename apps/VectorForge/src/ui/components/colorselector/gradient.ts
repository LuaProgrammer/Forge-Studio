// Gradient mode of the color selector: type, rotation, invert, presets, the stop bar and the list of stops (each a
// ColorInput and a NumberBox: the same components as everywhere else). The canvas handles (Gradient tool) and this
// list share the selected stop through `ed.gradStop`.
import type { GradientStop, Paint } from '../../../core/model/types';
import { hexToRgb, paintPreview, rgbToHex } from '../../../core/renderer/paint';
import { deg360 } from '../../../core/units';
import { h, svgIcon, toast } from '../../dom';
import { ICONS, type IconName } from '../../icons';
import { desaturateStops, evenStops, invertStops, MAX_STOPS, reverseStops, simplifyStops } from '../../../core/paint/gradops';
import { pickScreenGradient } from '../screenpicker';
import { PREFS, setPrefs } from '../../prefs';
import { contextMenu } from '../../ctxmenu';
import { ColorInput } from '../colorinput';
import { Dropdown } from '../dropdown';
import { NumberBox } from '../numbox';
import { colorHost, type Box, type PaintHost } from '../painthost';

type Grad = Extract<Paint, { type: 'linear' | 'radial' }>;
const DEG = Math.PI / 180;

const S = (offset: number, color: string, alpha = 1): GradientStop => ({ offset, color, alpha });
export const GRADIENT_PRESETS: { name: string; stops: GradientStop[] }[] = [
  { name: 'Black to white', stops: [S(0, '#000000'), S(1, '#ffffff')] },
  { name: 'White fade', stops: [S(0, '#ffffff'), S(1, '#ffffff', 0)] },
  { name: 'Black fade', stops: [S(0, '#000000'), S(1, '#000000', 0)] },
  { name: 'Sunset', stops: [S(0, '#ff5f6d'), S(0.5, '#ffa25c'), S(1, '#ffc371')] },
  { name: 'Ocean', stops: [S(0, '#2193b0'), S(1, '#6dd5ed')] },
  { name: 'Neon', stops: [S(0, '#f72585'), S(0.5, '#7209b7'), S(1, '#4cc9f0')] },
  { name: 'Mint', stops: [S(0, '#00b09b'), S(1, '#96c93d')] },
  { name: 'Fire', stops: [S(0, '#f12711'), S(1, '#f5af19')] },
  { name: 'Gold', stops: [S(0, '#7a5a12'), S(0.35, '#f6e27a'), S(0.6, '#d4a017'), S(1, '#fff3b0')] },
  { name: 'Silver', stops: [S(0, '#6e6e6e'), S(0.45, '#f2f2f2'), S(0.7, '#a6a6a6'), S(1, '#e8e8e8')] },
  { name: 'Rainbow', stops: [S(0, '#ff0000'), S(0.17, '#ff9900'), S(0.33, '#ffee00'), S(0.5, '#33dd33'), S(0.67, '#2299ff'), S(0.83, '#6633ff'), S(1, '#cc22cc')] },
];

/** The color (and opacity) of a gradient at `t`. */
export function colorAt(stops: GradientStop[], t: number): { color: string; alpha: number } {
  const s = [...stops].sort((a, b) => a.offset - b.offset);
  if (!s.length) return { color: '#000000', alpha: 1 };
  if (t <= s[0].offset) return { color: s[0].color, alpha: s[0].alpha };
  for (let i = 1; i < s.length; i++) if (t <= s[i].offset) {
    const a = s[i - 1], b = s[i], k = (t - a.offset) / ((b.offset - a.offset) || 1);
    const A = hexToRgb(a.color), B = hexToRgb(b.color);
    return { color: rgbToHex(A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k), alpha: a.alpha + (b.alpha - a.alpha) * k };
  }
  const l = s[s.length - 1];
  return { color: l.color, alpha: l.alpha };
}

/** A gradient laid across bounds (left to right, or centered for radial). */
export function fitGradient(type: 'linear' | 'radial', stops: GradientStop[], b: Box, keep?: Grad): Grad {
  const op = keep?.opacity;
  return type === 'linear'
    ? { type, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops, ...(op !== undefined ? { opacity: op } : {}) }
    : { type, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops, ...(op !== undefined ? { opacity: op } : {}) };
}

export class GradientBody {
  readonly el: HTMLDivElement;
  private host: PaintHost;
  private local = 0;
  private bar: HTMLElement; private marks: HTMLElement; private list: HTMLElement; private presetRow: HTMLElement;
  private type: Dropdown; private rot: NumberBox;
  private rows: { key: string; off: NumberBox; col: ColorInput; el: HTMLElement }[] = [];
  private rowsKey = '';

  constructor(host: PaintHost) {
    this.host = host;
    this.type = new Dropdown({ options: [{ value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }], value: this.g()?.type ?? 'linear', cls: 'cg-type', title: 'Gradient type', onChange: (v) => this.setType(v as 'linear' | 'radial') });
    this.rot = new NumberBox({ icon: 'rotateT', title: 'Gradient rotation', suffix: '°', prop: 'rotation', step: 1, decimals: 1, cls: 'cg-rot', get: () => this.angle(), set: (v, f) => this.setAngle(v, f), disabled: () => this.g()?.type !== 'linear' });
    const inv = h('button', { class: 'icon-btn', title: 'Invert (reverse the stops)', onclick: () => this.invert() }, svgIcon(ICONS.swap, 15));
    this.bar = h('div', { class: 'cg-bar', title: 'Click to add a stop' });
    this.marks = h('div', { class: 'cg-marks' });
    this.presetRow = h('div', { class: 'cg-presets' });
    this.list = h('div', { class: 'cg-list' });
    this.list.style.maxHeight = `${PREFS.colorStopsHeight ?? 136}px`;
    const add = h('button', { class: 'icon-btn small', title: 'Add a stop', onclick: () => this.addStop() }, svgIcon(ICONS.plus, 14));
    // SurfacePaint's gradient tools: grab a gradient off the screen, then tidy it.
    const tool = (ic: IconName, title: string, f: (s: GradientStop[]) => GradientStop[]) => h('button', { class: 'icon-btn small', title, onclick: () => { const g = this.g(); if (g) this.set({ ...g, stops: f(g.stops) } as Grad, true); } }, svgIcon(ICONS[ic], 14));
    const precision = new NumberBox({ title: 'Stops: how many the picked gradient gets at most (fewer when the colors allow)', get: () => PREFS.gradPickStops ?? 8, set: (v) => setPrefs({ gradPickStops: Math.max(2, Math.min(MAX_STOPS, Math.round(v))) }), min: 2, max: MAX_STOPS, step: 1, decimals: 0, cls: 'cg-prec', prop: null });
    const pick = h('button', { class: 'btn small primary cg-pick', title: 'Pick gradient: drag a line over any colors on the screen (any monitor, other apps too), or click points along a path and double-click / Enter. Esc or right-click cancels.' }, svgIcon(ICONS.eyedropper, 14), h('span', {}, 'Pick'));
    pick.onclick = async () => {
      pick.classList.add('on');
      try {
        const stops = await pickScreenGradient(PREFS.gradPickStops ?? 8);
        if (!stops?.length) return;
        const g = this.g();
        if (g) { this.sel = 0; this.set({ ...g, stops } as Grad, true); }
        else this.host.set(fitGradient('linear', stops, this.bounds()), true);
        toast(`Picked a gradient of ${stops.length} stops`);
      } finally { pick.classList.remove('on'); }
    };
    const tools = h('div', { class: 'cg-tools' }, pick, precision.el, h('span', { class: 'spacer' }),
      tool('distH', 'Even: space the stops out evenly', evenStops),
      tool('desaturate', 'Desaturate: every stop to its gray', desaturateStops),
      tool('invertColors', 'Invert colors: every stop to its opposite color', invertStops),
      tool('simplify', 'Simplify: drop the stops the gradient can do without', (st) => simplifyStops(st)));
    this.el = h('div', { class: 'cg' },
      h('div', { class: 'cg-top' }, this.type.el, this.rot.el, inv),
      h('div', { class: 'cg-strip' }, this.marks, this.bar),
      tools,
      this.presetRow,
      h('div', { class: 'cs-head' }, h('span', {}, 'Stops'), add),
      this.list);
    this.bar.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; const r = this.bar.getBoundingClientRect(); this.addStop(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))); });
    this.fillPresets();
    this.sync();
  }

  private g(): Grad | null { const p = this.host.get(); return p.type === 'linear' || p.type === 'radial' ? p : null; }
  private set(p: Grad, f: boolean) { this.host.set(p, f); this.sync(); }
  private get sel() { const ed = this.host.ed; return Math.min(ed ? ed.gradStop : this.local, (this.g()?.stops.length ?? 1) - 1); }
  private set sel(i: number) { const ed = this.host.ed; if (ed) { ed.gradStop = i; ed.requestRender(); } else this.local = i; }
  private bounds(): Box { return this.host.bounds?.() ?? { x: 0, y: 0, w: 100, h: 100 }; }

  private setType(t: 'linear' | 'radial') { const g = this.g(); if (!g || g.type === t) return; this.set(fitGradient(t, g.stops, this.bounds(), g), true); }
  private angle() { const g = this.g(); return g?.type === 'linear' ? Math.round(deg360(Math.atan2(g.y2 - g.y1, g.x2 - g.x1) / DEG) * 10) / 10 : 0; }
  private setAngle(v: number, f: boolean) {
    const g = this.g(); if (g?.type !== 'linear') return;
    const b = this.bounds(), c = { x: (g.x1 + g.x2) / 2, y: (g.y1 + g.y2) / 2 }, a = v * DEG;
    const len = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2;
    this.set({ ...g, x1: c.x - Math.cos(a) * len, y1: c.y - Math.sin(a) * len, x2: c.x + Math.cos(a) * len, y2: c.y + Math.sin(a) * len }, f);
  }
  private invert() { const g = this.g(); if (!g) return; this.set({ ...g, stops: reverseStops(g.stops) } as Grad, true); this.sel = g.stops.length - 1 - this.sel; }
  private addStop(at?: number) {
    const g = this.g(); if (!g) return;
    let t = at;
    if (t === undefined) {
      const s = [...g.stops].sort((a, b) => a.offset - b.offset), cur = g.stops[this.sel], k = s.indexOf(cur);
      const nx = s[k + 1] ?? s[k - 1];
      t = nx ? (cur.offset + nx.offset) / 2 : 0.5;
    }
    const c = colorAt(g.stops, t);
    const stops = [...g.stops, { offset: t, color: c.color, alpha: c.alpha }];
    this.sel = stops.length - 1;
    this.set({ ...g, stops } as Grad, true);
  }
  private removeStop(i: number) { const g = this.g(); if (!g || g.stops.length <= 2) { toast('A gradient needs at least two stops'); return; } this.sel = Math.max(0, i - 1); this.set({ ...g, stops: g.stops.filter((_, j) => j !== i) } as Grad, true); }
  private setStop(i: number, patch: Partial<GradientStop>, f: boolean) { const g = this.g(); if (!g) return; this.set({ ...g, stops: g.stops.map((s, j) => (j === i ? { ...s, ...patch } : s)) } as Grad, f); }

  private fillPresets() {
    const mine = PREFS.gradientPresets ?? [];
    const chip = (p: { name: string; stops: GradientStop[] }, own: boolean) => {
      const b = h('button', { class: 'cg-chip', title: `${p.name}${own ? ' — right-click to remove' : ''}` });
      b.style.background = `${paintPreview({ type: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: p.stops })}, repeating-conic-gradient(#888 0 25%, #bbb 0 50%) 0 0/6px 6px`;
      b.onclick = () => { const g = this.g(); if (g) this.set({ ...g, stops: JSON.parse(JSON.stringify(p.stops)) } as Grad, true); };
      if (own) b.oncontextmenu = (e) => { e.preventDefault(); contextMenu(e.clientX, e.clientY, [{ label: `Remove “${p.name}”`, icon: 'trash', run: () => { setPrefs({ gradientPresets: (PREFS.gradientPresets ?? []).filter((x) => x !== p) }); this.fillPresets(); } }]); };
      return b;
    };
    const save = h('button', { class: 'cg-chip cg-save', title: 'Save this gradient as a preset' }, svgIcon(ICONS.plus, 12));
    save.onclick = () => { const g = this.g(); if (!g) return; setPrefs({ gradientPresets: [...(PREFS.gradientPresets ?? []), { name: `My gradient ${(PREFS.gradientPresets?.length ?? 0) + 1}`, stops: JSON.parse(JSON.stringify(g.stops)) }] }); this.fillPresets(); toast('Gradient saved to the presets'); };
    this.presetRow.replaceChildren(...GRADIENT_PRESETS.map((p) => chip(p, false)), ...mine.map((p) => chip(p, true)), save);
  }

  private drawMarks(g: Grad) {
    this.bar.style.background = `${paintPreview({ ...g, type: 'linear' } as Paint)}, repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0/8px 8px`;
    if (this.marks.childElementCount !== g.stops.length) this.marks.replaceChildren(...g.stops.map((_, i) => this.mark(i)));
    g.stops.forEach((s, i) => {
      const m = this.marks.children[i] as HTMLElement;
      m.style.left = `${s.offset * 100}%`;
      (m.firstElementChild as HTMLElement).style.background = `linear-gradient(${s.color}, ${s.color}), repeating-conic-gradient(#808080 0 25%, #c0c0c0 0 50%) 0 0/6px 6px`;
      (m.firstElementChild as HTMLElement).style.setProperty('--a', String(s.alpha));
      m.classList.toggle('sel', i === this.sel);
      m.title = `${Math.round(s.offset * 100)}% — drag to move, drag down to remove`;
    });
  }
  private mark(i: number) {
    const m = h('div', { class: 'cg-mark' }, h('i'));
    m.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation();
      this.sel = i; this.sync();
      m.setPointerCapture(e.pointerId);
      const r = this.marks.getBoundingClientRect();
      let moved = false;
      let raf = 0, lastEv: PointerEvent | null = null;
      const mv = (ev: PointerEvent) => { lastEv = ev; if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (lastEv) step(lastEv); }); };
      const step = (ev: PointerEvent) => {
        const g = this.g(); if (!g) return;
        moved = true;
        const away = ev.clientY - r.bottom > 34 && g.stops.length > 2;
        m.classList.toggle('away', away);
        this.setStop(i, { offset: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) }, false);
      };
      const up = (ev: PointerEvent) => {
        cancelAnimationFrame(raf); if (lastEv) step(lastEv);
        m.removeEventListener('pointermove', mv); m.removeEventListener('pointerup', up);
        const g = this.g(); if (!g || !moved) return;
        if (ev.clientY - r.bottom > 34 && g.stops.length > 2) this.removeStop(i); else this.host.set(g, true);
      };
      m.addEventListener('pointermove', mv); m.addEventListener('pointerup', up);
    });
    return m;
  }

  /** One row per stop, in offset order: location, color box, remove. */
  private buildRows(g: Grad) {
    const order = g.stops.map((s, i) => ({ s, i })).sort((a, b) => a.s.offset - b.s.offset).map((x) => x.i);
    const key = order.join(',');
    if (this.rows.length === g.stops.length && (key === this.rowsKey || this.list.contains(document.activeElement))) return;
    this.rowsKey = key;
    this.rows = order.map((i) => {
      const off = new NumberBox({ get: () => Math.round((this.g()?.stops[i]?.offset ?? 0) * 100), set: (v, f) => this.setStop(i, { offset: Math.min(100, Math.max(0, v)) / 100 }, f), min: 0, max: 100, suffix: '%', decimals: 0, title: 'Stop location', prop: null, cls: 'cg-off' });
      const col = new ColorInput({
        host: colorHost('Stop', () => this.g()?.stops[i] ?? { color: '#000000', alpha: 1 }, (color, alpha, f) => this.setStop(i, { color, alpha }, f), { ed: this.host.ed }),
        cls: 'cg-col', onOpen: () => { this.sel = i; this.sync(); },
      });
      const rm = h('button', { class: 'icon-btn small', title: 'Remove this stop', onclick: (e: Event) => { e.stopPropagation(); this.removeStop(i); } }, svgIcon(ICONS.minus, 14));
      const el = h('div', { class: 'cg-row' }, off.el, col.el, rm);
      el.addEventListener('pointerdown', () => { if (this.sel !== i) { this.sel = i; this.sync(); } });
      return { key: String(i), off, col, el };
    });
    this.list.replaceChildren(...this.rows.map((r) => r.el));
  }

  sync() {
    const g = this.g();
    this.el.classList.toggle('empty', !g);
    if (!g) return;
    this.type.value = g.type;
    this.rot.sync();
    this.rot.el.hidden = g.type !== 'linear';
    this.drawMarks(g);
    this.buildRows(g);
    for (const r of this.rows) { r.el.classList.toggle('sel', +r.key === this.sel); r.off.sync(); r.col.sync(); }
  }
}

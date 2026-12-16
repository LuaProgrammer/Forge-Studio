// Gradient mode of the color selector: type (every kind: linear, radial, conic, reflected, diamond, mesh, freeform,
// aurora, diffusion, repeating, stacked, hard-stop, duotone, grainy), the kind's own settings, rotation, invert,
// and the list of color points. The stops themselves (bar, tools, smoothness, presets, list, the large window) are the
// suite's editor, @forge/controls/gradient. The canvas handles (Gradient tool) and the lists share the selected stop
// through `ed.gradStop`.
import type { GradientStop, MeshPaint, Paint } from '@forge/drawing/model/types';
import { GRADIENT_KINDS, isPointKind, kindOf, type GradKind, type GradLayer, type GradPoint } from '@forge/drawing/paint/gradx';
import { colorAtPoint, convertGradient } from '@forge/drawing/paint/gradconvert';
import { createMesh, meshColorAt } from '@forge/drawing/paint/mesh';
import { paintPreview } from '@forge/drawing/renderer/paint';
import { deg360 } from '@forge/drawing/units';
import { h, svgIcon, toast } from '../../dom';
import { ICONS } from '../../icons';
import { reverseStops } from '@forge/drawing/paint/gradops';
import { setGradientApp, stopsCss, StopsEditor } from '@forge/controls/gradient';
import { pickScreenColor, pickScreenGradient } from '../screenpicker';
import { PREFS, setPrefs } from '../../prefs';
import { ColorInput } from '../colorinput';
import { Dropdown } from '@forge/controls/dropdown';
import { NumberBox } from '@forge/controls/numbox';
import { colorHost, type Box, type PaintHost } from '../painthost';
import { documentGradients, gradientInBox, gradientKey, type DocGradient } from '../../../core/paint/docgradients';
import { localBounds } from '@forge/drawing/geometry/compute';

type Grad = Extract<Paint, { type: 'linear' | 'radial' }>;
const DEG = Math.PI / 180;

setGradientApp({
  memory: () => ({ presets: PREFS.gradientPresets, pickStops: PREFS.gradPickStops }),
  remember: (m) => setPrefs({ ...(m.presets ? { gradientPresets: m.presets } : {}), ...(m.pickStops ? { gradPickStops: m.pickStops } : {}) }),
  pickGradient: pickScreenGradient, eyedropper: () => pickScreenColor(), say: toast,
});

/** A gradient laid across bounds (left to right, or centered for radial). */
export function fitGradient(type: 'linear' | 'radial', stops: GradientStop[], b: Box, keep?: Grad): Grad {
  const rest = { ...(keep?.opacity !== undefined ? { opacity: keep.opacity } : {}), ...(keep?.smooth ? { smooth: keep.smooth } : {}) };
  return type === 'linear'
    ? { type, x1: b.x, y1: b.y + b.h / 2, x2: b.x + b.w, y2: b.y + b.h / 2, stops, ...rest }
    : { type, cx: b.x + b.w / 2, cy: b.y + b.h / 2, fx: b.x + b.w / 2, fy: b.y + b.h / 2, r: Math.max(b.w, b.h) / 2, stops, ...rest };
}

type AnyGrad = Grad | MeshPaint;
const POINTY = (g: AnyGrad | null): g is Extract<Grad, { type: 'linear' }> => !!g && g.type === 'linear' && isPointKind(g);
/** Kinds whose line can be turned by the Rotation box (around the start for conic and diamond). */
const TURNS = new Set(['linear', 'reflected', 'repeating', 'hardstop', 'duotone', 'grainy', 'conic', 'diamond', 'stacked']);

export class GradientBody {
  readonly el: HTMLDivElement;
  private host: PaintHost;
  private local = 0;
  private localLayer = 0;
  private list: HTMLElement; private head: HTMLElement; private stops: StopsEditor;
  private opts: HTMLElement; private optsKey = '';
  private optSync: (() => void)[] = [];
  private type: Dropdown; private rot: NumberBox; private inv: HTMLElement;
  /** Inkscape's gradient list: every gradient the document uses, to pick one for this fill. */
  private docDd: Dropdown; private docRow: HTMLElement; private docList = new Map<string, DocGradient>();
  private rows: { key: string; rad: NumberBox | null; col: ColorInput; el: HTMLElement }[] = [];
  private rowsKey = '';

  constructor(host: PaintHost) {
    this.host = host;
    this.type = new Dropdown({ options: GRADIENT_KINDS.map((k) => ({ value: k.id, label: k.name, note: k.hint })), value: this.kind() ?? 'linear', editable: false, cls: 'cg-type', title: 'Gradient type', onChange: (v) => this.setType(v as GradKind | 'radial' | 'mesh') });
    this.docDd = new Dropdown({ options: [], value: '', editable: false, icon: 'gradient', cls: 'cg-doc-dd', listCls: 'cg-doc-list', title: 'Gradients used in this document: pick one to use it here', onChange: (v) => this.pickDoc(v) });
    this.docRow = h('div', { class: 'cg-doc' }, this.docDd.el);
    // The list is read from the document as it opens (not on every change: dragging a stop would rescan it each frame).
    this.docDd.el.addEventListener('pointerdown', () => this.refreshDoc(), true);
    this.docDd.input.addEventListener('focus', () => this.refreshDoc());
    this.rot = new NumberBox({ icon: 'rotateT', title: 'Gradient rotation', suffix: '°', prop: 'rotation', step: 1, decimals: 1, cls: 'cg-rot', get: () => this.angle(), set: (v, f) => this.setAngle(v, f), disabled: () => !TURNS.has(this.kind() ?? '') });
    this.inv = h('button', { class: 'icon-btn', title: 'Invert (reverse the stops)', onclick: () => this.invert() }, svgIcon(ICONS.swap, 15));
    this.list = h('div', { class: 'cg-list' });
    this.list.style.maxHeight = `${PREFS.colorStopsHeight ?? 136}px`;
    this.opts = h('div', { class: 'cg-opts' });
    const add = h('button', { class: 'icon-btn small', title: 'Add a color point', onclick: () => this.addPoint() }, svgIcon(ICONS.plus, 14));
    this.head = h('div', { class: 'cs-head' }, h('span', {}, 'Color points'), add);
    const ease = () => { const g = this.g(); return g?.type === 'linear' ? this.line(g) : g; };
    this.stops = new StopsEditor({
      title: 'Fill', noReverse: true, listHeight: () => PREFS.colorStopsHeight ?? 136,
      get: () => { const g = this.g(); return g && !POINTY(g) ? this.st(g) : null; },
      set: (stops, f) => { const g = this.g(); if (g) this.set(this.ws(g, stops), f); },
      sel: { get: () => this.sel, set: (i) => { this.sel = i; } },
      smooth: {
        get: () => { const g = this.g(); return !g || (g.type === 'linear' && (g.kind === 'hardstop' || g.kind === 'duotone')) ? null : ease()?.smooth ?? 0; },
        set: (v, f) => {
          const g = this.g(); if (!g) return;
          const smooth = v > 0 ? v : undefined;
          if (g.type === 'linear' && g.kind === 'stacked' && this.layer > 0) this.set({ ...g, layers: g.layers!.map((L, i) => (i === this.layer - 1 ? { ...L, smooth } : L)) }, f);
          else this.set({ ...g, smooth } as Paint, f);
        },
      },
      css: (stops) => { const g = this.g(); return g?.type === 'linear' && (g.kind === 'hardstop' || g.kind === 'duotone') ? paintPreview({ type: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops, kind: g.kind, mid: g.mid, sharp: g.sharp }) : stopsCss(stops, ease()?.smooth ?? 0); },
      colorBox: (o) => new ColorInput({ host: colorHost('Stop', o.get, (color, alpha, f) => o.set({ color, alpha }, f), { ed: this.host.ed }), cls: 'cg-col', onOpen: o.onOpen }),
    });
    this.el = h('div', { class: 'cg' },
      this.docRow,
      h('div', { class: 'cg-top' }, this.type.el, this.rot.el, this.inv),
      this.opts,
      this.stops.el,
      this.head,
      this.list);
    this.refreshDoc();
    this.sync();
  }

  /** Read the document's gradients into the list (the one this paint is, if any, shown as picked). */
  private refreshDoc() {
    const ed = this.host.ed;
    this.docRow.hidden = !ed;
    if (!ed) return;
    const all = documentGradients(ed.store.doc, (id) => localBounds(ed.store, id));
    this.docList = new Map(all.map((g, i) => [`g${i}`, g]));
    const opts = all.length
      ? [{ value: '', label: `Gradients in document (${all.length})`, disabled: true }, ...all.map((g, i) => ({ value: `g${i}`, label: g.from && g.uses === 1 ? `Gradient ${i + 1} · ${g.from}` : `Gradient ${i + 1}`, note: g.uses > 1 ? `×${g.uses}` : undefined, swatch: paintPreview(g.paint) }))]
      : [{ value: '', label: 'No gradients in this document yet', disabled: true }];
    this.docDd.setOptions(opts);
    this.syncDoc();
  }
  private syncDoc() {
    const p = this.paint(), key = p ? gradientKey(p) : '';
    const hit = key ? [...this.docList].find(([, g]) => g.key === key) : undefined;
    this.docDd.value = hit ? hit[0] : '';
  }
  /** Use a gradient of the document here, laid across this object. */
  private pickDoc(id: string) {
    const g = this.docList.get(id); if (!g) return;
    this.sel = 0; this.layer = 0;
    const opacity = this.paint()?.opacity;
    const p = gradientInBox(g, this.bounds());
    this.set(opacity !== undefined && !('opacity' in p && p.opacity !== undefined) ? ({ ...p, opacity } as Paint) : p, true);
  }

  private paint(): AnyGrad | null { const p = this.host.get(); return p.type === 'linear' || p.type === 'radial' || p.type === 'mesh' ? p : null; }
  private g(): Grad | null { const p = this.host.get(); return p.type === 'linear' || p.type === 'radial' ? p : null; }
  private kind() { const p = this.paint(); return p ? kindOf(p) : null; }
  private set(p: Paint, f: boolean) { this.host.set(p, f); this.sync(); }
  private get sel() { const ed = this.host.ed, g = this.g(); return Math.max(0, Math.min(ed ? ed.gradStop : this.local, (g ? (POINTY(g) ? (g.pts?.length ?? 1) : this.st(g).length) : 1) - 1)); }
  private set sel(i: number) { const ed = this.host.ed; if (ed) { ed.gradStop = i; ed.requestRender(); } else this.local = i; }
  /** Stacked: the layer being edited (0 the base). */
  private get layer() { const g = this.g(); const n = g?.type === 'linear' && g.kind === 'stacked' ? g.layers?.length ?? 0 : 0; return Math.max(0, Math.min(this.host.ed ? this.host.ed.gradLayer : this.localLayer, n)); }
  private set layer(i: number) { if (this.host.ed) { this.host.ed.gradLayer = i; this.host.ed.gradStop = 0; this.host.ed.requestRender(); } else { this.localLayer = i; this.local = 0; } }
  private bounds(): Box { return this.host.bounds?.() ?? { x: 0, y: 0, w: 100, h: 100 }; }
  /** The stops being edited (the active layer's in a stacked gradient). */
  private st(g: Grad): GradientStop[] { return g.type === 'linear' && g.kind === 'stacked' && this.layer > 0 ? g.layers?.[this.layer - 1]?.stops ?? g.stops : g.stops; }
  private ws(g: Grad, stops: GradientStop[]): Grad {
    if (g.type === 'linear' && g.kind === 'stacked' && this.layer > 0 && g.layers?.[this.layer - 1]) return { ...g, layers: g.layers.map((L, i) => (i === this.layer - 1 ? { ...L, stops } : L)) };
    return { ...g, stops } as Grad;
  }
  /** The line the Rotation box turns (the active layer's in a stacked gradient). */
  private line(g: Extract<Grad, { type: 'linear' }>) { return g.kind === 'stacked' && this.layer > 0 && g.layers?.[this.layer - 1] ? g.layers[this.layer - 1] : g; }

  private setType(t: GradKind | 'radial' | 'mesh') {
    const p = this.paint(); if (!p || kindOf(p) === t) return;
    this.sel = 0; this.layer = 0;
    this.set(convertGradient(p, t, this.bounds()), true);
  }
  private angle() { const g = this.g(); if (g?.type !== 'linear') return 0; const L = this.line(g); return Math.round(deg360(Math.atan2(L.y2 - L.y1, L.x2 - L.x1) / DEG) * 10) / 10; }
  private setAngle(v: number, f: boolean) {
    const g = this.g(); if (g?.type !== 'linear') return;
    const L = this.line(g), a = v * DEG;
    let n: { x1: number; y1: number; x2: number; y2: number };
    if (g.kind === 'conic' || g.kind === 'diamond' || g.kind === 'reflected' || g.kind === 'repeating') {
      // Around the start (the center), same length.
      const len = Math.hypot(L.x2 - L.x1, L.y2 - L.y1);
      n = { x1: L.x1, y1: L.y1, x2: L.x1 + Math.cos(a) * len, y2: L.y1 + Math.sin(a) * len };
    } else {
      const b = this.bounds(), c = { x: (L.x1 + L.x2) / 2, y: (L.y1 + L.y2) / 2 };
      const len = (Math.abs(Math.cos(a)) * b.w + Math.abs(Math.sin(a)) * b.h) / 2;
      n = { x1: c.x - Math.cos(a) * len, y1: c.y - Math.sin(a) * len, x2: c.x + Math.cos(a) * len, y2: c.y + Math.sin(a) * len };
    }
    if (g.kind === 'stacked' && this.layer > 0) this.set({ ...g, layers: g.layers!.map((x, i) => (i === this.layer - 1 ? { ...x, ...n } : x)) }, f);
    else this.set({ ...g, ...n }, f);
  }
  private invert() {
    const g = this.g(); if (!g) return;
    if (POINTY(g)) { const pts = g.pts ?? []; this.set({ ...g, pts: pts.map((q, i) => ({ ...q, color: pts[pts.length - 1 - i].color, alpha: pts[pts.length - 1 - i].alpha })) }, true); return; }
    this.set(this.ws(g, reverseStops(this.st(g))), true); this.sel = this.st(g).length - 1 - this.sel;
  }
  /** A new color point in the middle of the object, in the color already there. */
  private addPoint() {
    const g = this.g(); if (!POINTY(g)) return;
    const b = this.bounds(), pts = g.pts ?? [];
    const k = pts.length, a = k * 2.4, at = { x: b.x + b.w / 2 + Math.cos(a) * b.w * 0.18, y: b.y + b.h / 2 + Math.sin(a) * b.h * 0.18 };
    const c = colorAtPoint(g, at.x, at.y, b);
    const R = Math.max(b.w, b.h) * 0.35;
    this.sel = pts.length;
    this.set({ ...g, pts: [...pts, { ...at, color: c.color, alpha: Math.max(0.2, c.alpha), ...(g.kind !== 'freeform' ? { r: R } : {}) }] }, true);
  }
  private removePoint(i: number) {
    const g = this.g(); if (!g) return;
    if (POINTY(g)) { const pts = g.pts ?? []; if (pts.length <= 1) { toast('Keep at least one color point'); return; } this.sel = Math.max(0, i - 1); this.set({ ...g, pts: pts.filter((_, j) => j !== i) }, true); return; }
  }
  private setPoint(i: number, patch: Partial<GradPoint>, f: boolean) { const g = this.g(); if (!POINTY(g)) return; this.set({ ...g, pts: (g.pts ?? []).map((q, j) => (j === i ? { ...q, ...patch } : q)) }, f); }

  /** One row per color point: its color, its reach, remove. */
  private buildRows(g: Grad) {
    if (!POINTY(g)) { this.rows = []; this.rowsKey = ''; this.list.replaceChildren(); return; }
    const withR = g.kind !== 'freeform', n = g.pts?.length ?? 0, key = `${withR ? 'pr' : 'p'}|${n}`;
    if (this.rows.length === n && (key === this.rowsKey || this.list.contains(document.activeElement))) return;
    this.rowsKey = key;
    const at = (i: number) => { const gg = this.g(); return (POINTY(gg) ? gg.pts?.[i] : undefined) ?? { x: 0, y: 0, color: '#000000', alpha: 1, r: 0 }; };
    this.rows = Array.from({ length: n }, (_, i) => {
      const rad = withR ? new NumberBox({ integer: true, get: () => Math.round(at(i).r ?? 0), set: (v, f) => this.setPoint(i, { r: Math.max(1, v) }, f), min: 1, suffix: 'px', decimals: 0, title: 'How far this color reaches', prop: null, cls: 'cg-off' }) : null;
      const col = new ColorInput({ host: colorHost(`Point ${i + 1}`, () => at(i), (color, alpha, f) => this.setPoint(i, { color, alpha }, f), { ed: this.host.ed }), cls: 'cg-col', onOpen: () => { this.sel = i; this.sync(); } });
      const rm = h('button', { class: 'icon-btn small', title: 'Remove this point', onclick: (e: Event) => { e.stopPropagation(); this.removePoint(i); } }, svgIcon(ICONS.minus, 14));
      const el = h('div', { class: 'cg-row pt' }, rad?.el ?? h('span', { class: 'cg-n' }, String(i + 1)), col.el, rm);
      el.addEventListener('pointerdown', () => { if (this.sel !== i) { this.sel = i; this.sync(); } });
      return { key: String(i), rad, col, el };
    });
    this.list.replaceChildren(...this.rows.map((r) => r.el));
  }

  /** The settings of the kind (a row or two under the type), rebuilt when the kind changes. */
  private buildOpts(p: AnyGrad) {
    const kind = kindOf(p) ?? 'linear';
    const key = `${kind}|${p.type === 'linear' ? p.layers?.length ?? 0 : 0}|${this.layer}`;
    if (key === this.optsKey) { this.optSync.forEach((f) => f()); return; }
    this.optsKey = key; this.optSync = [];
    const num = (label: string, get: () => number, set: (v: number, f: boolean) => void, o: { min?: number; max?: number; step?: number; suffix?: string; title?: string; decimals?: number } = {}) => {
      const nb = new NumberBox({ label, get, set, prop: null, decimals: o.decimals ?? 0, ...o });
      this.optSync.push(() => nb.sync());
      return nb.el;
    };
    const lin = () => { const g = this.g(); return g?.type === 'linear' ? g : null; };
    const put = (patch: Partial<Extract<Grad, { type: 'linear' }>>, f: boolean) => { const g = lin(); if (g) this.set({ ...g, ...patch }, f); };
    const check = (label: string, get: () => boolean, set: (v: boolean) => void, title = '') => {
      const i = h('input', { type: 'checkbox' }) as HTMLInputElement; i.checked = get(); i.onchange = () => set(i.checked);
      this.optSync.push(() => { i.checked = get(); });
      return h('label', { class: 'check', title }, i, h('span', {}, label));
    };
    const els: HTMLElement[] = [];
    switch (kind) {
      case 'repeating': els.push(check('Mirror (back and forth)', () => !!lin()?.mirror, (v) => put({ mirror: v }, true), 'Every other period runs backward, so the repeats join smoothly')); break;
      case 'duotone': els.push(
        num('Middle', () => Math.round((lin()?.mid ?? 0.5) * 100), (v, f) => put({ mid: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: 'Where the two colors meet along the line' }),
        num('Sharpness', () => Math.round((lin()?.sharp ?? 0.3) * 100), (v, f) => put({ sharp: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%', title: '0: a long soft blend · 100: a hard edge' })); break;
      case 'grainy': els.push(
        num('Grain', () => Math.round((lin()?.grain ?? 0.18) * 100), (v, f) => put({ grain: Math.max(0, Math.min(100, v)) / 100 }, f), { min: 0, max: 100, suffix: '%' }),
        h('button', { class: 'btn small', title: 'Another grain pattern', onclick: () => put({ seed: 1 + Math.floor(Math.random() * 9999) }, true) }, 'Shuffle')); break;
      case 'diamond': els.push(num('Shape', () => Math.round((lin()?.ratio ?? 1) * 100), (v, f) => put({ ratio: Math.max(5, Math.min(1000, v)) / 100 }, f), { min: 5, max: 1000, suffix: '%', title: 'Width of the diamond across the line (100: square); also the side handle on the canvas' })); break;
      case 'freeform': els.push(num('Falloff', () => Math.round((lin()?.spread ?? 2.2) * 10) / 10, (v, f) => put({ spread: Math.max(0.5, Math.min(8, v)) }, f), { min: 0.5, max: 8, step: 0.1, decimals: 1, title: 'Low: colors spread far and blend broadly · high: each color holds around its point' })); break;
      case 'aurora': els.push(
        h('span', { class: 'cg-lab' }, 'Sky'),
        (() => { const ci = new ColorInput({ host: colorHost('Sky', () => { const g = lin(); return g?.stops[0] ?? { color: '#06101f', alpha: 1 }; }, (color, alpha, f) => { const g = lin(); if (g) this.set({ ...g, stops: [{ offset: 0, color, alpha }, { offset: 1, color, alpha }] }, f); }, { ed: this.host.ed }), cls: 'cg-col' }); this.optSync.push(() => ci.sync()); return ci.el; })(),
        num('Waves', () => Math.round((lin()?.spread ?? 1) * 100), (v, f) => put({ spread: Math.max(0, Math.min(300, v)) / 100 }, f), { min: 0, max: 300, suffix: '%', title: 'How much the curtains wave' }),
        h('button', { class: 'btn small', title: 'Other waves', onclick: () => put({ seed: 1 + Math.floor(Math.random() * 999) }, true) }, 'Shuffle')); break;
      case 'stacked': {
        const g = lin(), n = g?.layers?.length ?? 0;
        const tab = (i: number) => { const b = h('button', { class: `btn small cg-ltab${i === this.layer ? ' on' : ''}`, title: i ? `Layer ${i}` : 'The base gradient', onclick: () => { this.layer = i; this.optsKey = ''; this.rowsKey = ''; this.sync(); } }, i ? String(i) : 'Base'); return b; };
        els.push(h('span', { class: 'cg-lab' }, 'Layers'), ...Array.from({ length: n + 1 }, (_, i) => tab(i)),
          h('button', { class: 'icon-btn small', title: 'Add a layer on top', onclick: () => { const gg = lin(); if (!gg) return; const b = this.bounds(), L: GradLayer = { x1: b.x + b.w / 2, y1: b.y, x2: b.x + b.w / 2, y2: b.y + b.h, stops: [{ offset: 0, color: '#ffffff', alpha: 0.6 }, { offset: 1, color: '#ffffff', alpha: 0 }] }; this.set({ ...gg, layers: [...(gg.layers ?? []), L] }, true); this.layer = (gg.layers?.length ?? 0) + 1; this.optsKey = ''; this.sync(); } }, svgIcon(ICONS.plus, 13)),
          ...(this.layer > 0 ? [
            h('button', { class: 'icon-btn small', title: 'Remove this layer', onclick: () => { const gg = lin(); if (!gg?.layers) return; const k = this.layer - 1; this.layer = 0; this.set({ ...gg, layers: gg.layers.filter((_, i) => i !== k) }, true); this.optsKey = ''; this.sync(); } }, svgIcon(ICONS.minus, 13)),
            num('Opacity', () => Math.round((lin()?.layers?.[this.layer - 1]?.opacity ?? 1) * 100), (v, f) => { const gg = lin(); if (!gg?.layers) return; const k = this.layer - 1; this.set({ ...gg, layers: gg.layers.map((L, i) => (i === k ? { ...L, opacity: Math.max(0, Math.min(100, v)) / 100 } : L)) }, f); }, { min: 0, max: 100, suffix: '%' }),
          ] : []));
        break;
      }
      case 'mesh': {
        const m = () => (this.paint()?.type === 'mesh' ? this.paint() as MeshPaint : null);
        const grid = (rows: number, cols: number) => {
          const cur = m(); if (!cur) return;
          rows = Math.max(1, Math.min(32, Math.round(rows))); cols = Math.max(1, Math.min(32, Math.round(cols)));
          if (rows === cur.rows && cols === cur.cols) return;
          const out = createMesh(rows, cols, cur.colors[0]);
          out.pts.forEach((q, k) => { const c = meshColorAt(cur, q[0], q[1]); out.colors[k] = c.color; out.alphas[k] = c.alpha; });
          this.set(cur.opacity !== undefined ? { ...out, opacity: cur.opacity } : out, true);
        };
        els.push(
          num('Rows', () => (m()?.rows ?? 1) + 1, (v, f) => { if (f) grid(v - 1, m()?.cols ?? 1); }, { min: 2, max: 33, title: 'Mesh lines across' }),
          num('Columns', () => (m()?.cols ?? 1) + 1, (v, f) => { if (f) grid(m()?.rows ?? 1, v - 1); }, { min: 2, max: 33, title: 'Mesh lines down' }),
          h('p', { class: 'hint cg-note' }, 'On the canvas: drag the points, click inside to add a row and column, Alt+click a point to remove its lines; picked points take the color of any swatch.'));
        break;
      }
      default: break;
    }
    if (POINTY(p) && kind !== 'aurora') els.push(h('p', { class: 'hint cg-note' }, 'On the canvas: drag the points, double-click inside to add one, drag a point’s ring to change its reach, Delete removes the picked one.'));
    this.opts.replaceChildren(...els);
    this.opts.hidden = !els.length;
  }

  sync() {
    const p = this.paint(), g = this.g();
    this.el.classList.toggle('empty', !p);
    if (!p) return;
    const kind = kindOf(p) ?? 'linear', pointy = POINTY(p), mesh = p.type === 'mesh';
    this.type.value = kind;
    this.syncDoc();
    this.rot.sync();
    this.rot.el.hidden = !TURNS.has(kind);
    this.inv.hidden = mesh;
    this.buildOpts(p);
    this.stops.el.hidden = pointy || mesh;
    this.head.hidden = this.list.hidden = !pointy;
    this.stops.heading = kind === 'stacked' ? (this.layer ? `Layer ${this.layer} stops` : 'Base stops') : 'Stops';
    this.el.dataset.kind = kind;
    if (!g) return;
    if (!pointy) this.stops.sync();
    this.buildRows(g);
    for (const r of this.rows) { r.el.classList.toggle('picked', +r.key === this.sel); r.rad?.sync(); r.col.sync(); }
  }
}

// Halftone panel (Extensions › Pixelate › Color Halftone…): Illustrator's / Photoshop's color halftone as a live
// effect, in its own panel like Inkscape's effect dialogs, grown into a small halftone studio: looks (presets), inks
// and paper, dot shape, tone, screen, and Expand to turn the dots into real vector paths. Mono by default; only the
// color sets the dots (a half-transparent part keeps the whole effect).
//  • Live preview on (the default): every change shows on the selection at once (and is one undo step when done).
//  • Live preview off: the settings wait here; Apply puts them on the selection.
import type { Editor } from '../../core/editor';
import type { PathData, VNode } from '@forge/drawing/model/types';
import { HALFTONE_ANGLES, HALFTONE_DEFAULT, HALFTONE_PRESETS, halftonePaths, halftonePaper, type Halftone, type HalftoneMode, type HalftoneShape } from '@forge/drawing/paint/halftone';
import { createNode } from '@forge/drawing/model/factory';
import { inkGeometry } from '@forge/drawing/geometry/compute';
import { clonePath } from '@forge/drawing/geometry/path';
import { indexInParent } from '@forge/drawing/commands';
import { invert } from '@forge/drawing/math/matrix';
import { renderRaster } from '../../io/png-export';
import { colorHost } from '../components/painthost';
import { h, toast } from '../dom';
import { PREFS, setPrefs } from '../prefs';
import { activeStyle, Panel } from '../widgets';

type Draft = Halftone;
/** The look whose settings the draft has (all of them), or '' (Custom) once any of them is changed. */
function lookOf(d: Draft): string {
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  return HALFTONE_PRESETS.find((p) => Object.entries(p.ht).every(([k, v]) => same((d as unknown as Record<string, unknown>)[k], v) || (v === 0 && (d as unknown as Record<string, unknown>)[k] === undefined) || (v === false && (d as unknown as Record<string, unknown>)[k] === undefined)))?.id ?? '';
}
const CHANNELS: Record<HalftoneMode, string[]> = { cmyk: ['Cyan', 'Magenta', 'Yellow', 'Black'], rgb: ['Red', 'Green', 'Blue'], mono: ['Dots'], color: ['Dots'] };
const SHAPES: [HalftoneShape, string][] = [['round', 'Round'], ['square', 'Square'], ['diamond', 'Diamond'], ['ellipse', 'Ellipse'], ['line', 'Line'], ['cross', 'Cross'], ['triangle', 'Triangle'], ['hexagon', 'Hexagon'], ['ring', 'Ring'], ['star', 'Star']];

export class HalftonePanel extends Panel {
  /** The settings being edited (staged while live preview is off). */
  private draft: Draft | null = null;
  private forIds = '';
  constructor(ed: Editor) { super(ed, 'halftone'); this.rebuild(); }

  private live() { return PREFS.halftoneLive !== false; }
  private current(): (Halftone & { on: boolean }) | undefined { return activeStyle(this.ed).halftone; }

  /** Put halftone settings (or none) on every selected object. */
  private put(ht: (Halftone & { on: boolean }) | undefined, final: boolean) {
    const s = this.ed.store;
    for (const id of this.ids) { const n = s.get(id) as VNode; s.update(id, { style: { ...n.style, halftone: ht } }, true); }
    s.emit('change');
    if (final) s.commit(ht?.on ? 'Color halftone' : 'Remove halftone');
    this.ed.requestRender();
  }
  /** A setting changed: into the draft, and onto the selection when previewing live. */
  private change(p: Partial<Draft>, final: boolean, redraw = false) {
    this.draft = { ...this.draft!, ...p };
    if (this.live()) this.put({ ...this.draft, on: true }, final);
    if (redraw) this.schedule();
  }

  /**
   * Expand: the halftone of each selected object becomes a group of vector paths (one compound path per ink, or per
   * color in Color dots), placed over the object, with the paper as a rectangle under them. The original is kept
   * hidden underneath, so Undo or showing it again gets it back.
   */
  private expand() {
    const ed = this.ed, s = ed.store, d = this.draft!;
    const ids = this.ids;
    if (!ids.length) return;
    const made: string[] = [];
    let dots = 0;
    for (const id of ids) {
      const n = s.get(id)!;
      // Render the object without its halftone, at a size where a dot spans a few pixels at least.
      const keep = n.style.halftone;
      s.update(id, { style: { ...n.style, halftone: undefined } }, true);
      const scale = Math.max(1, Math.min(4, 6 / Math.max(0.5, d.radius)));
      let r: ReturnType<typeof renderRaster> = null;
      try { r = renderRaster(ed, { ids: [id], scale, bleed: false, background: false }); } catch (e) { toast(String((e as Error).message ?? e), 'error'); }
      s.update(id, { style: { ...s.get(id)!.style, halftone: keep } }, true);
      if (!r) continue;
      const inks = halftonePaths(r.pixels, r.width, r.height, d, d.radius * scale);
      const o = r.origin;
      const toPage = (x: number, y: number) => ({ x: o.x + x / scale, y: o.y + y / scale });
      const parent = n.parent;
      const q = invert(parent ? s.worldMatrix(parent) : [1, 0, 0, 1, 0, 0]);
      const local = (p: { x: number; y: number }) => ({ x: q[0] * p.x + q[2] * p.y + q[4], y: q[1] * p.x + q[3] * p.y + q[5] });
      const g = createNode({ type: 'group', name: `Halftone of ${n.name}` });
      s.insert(g, parent, indexInParent(s, id) + 1);
      if (d.paper !== false) {
        // The paper: the object's shape would need a boolean; its box is what the live effect shows under the dots.
        const a = local({ x: o.x, y: o.y }), b = local({ x: o.x + r.width / scale, y: o.y + r.height / scale });
        const paper = createNode({ type: 'rect', name: 'Paper', w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) });
        paper.transform = { ...paper.transform, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) };
        paper.style = { ...paper.style, fill: { type: 'solid', color: halftonePaper(d), alpha: 1 }, stroke: { type: 'none' } };
        s.insert(paper, g.id);
      }
      for (const ink of inks) {
        const data: PathData = ink.subs.map((sp) => ({ closed: true, nodes: sp.nodes.map((a) => { const p = local(toPage(a.x, a.y)), i = local(toPage(a.ix, a.iy)), oo = local(toPage(a.ox, a.oy)); return { x: p.x, y: p.y, ix: i.x, iy: i.y, ox: oo.x, oy: oo.y }; }) }));
        dots += data.length;
        const p = createNode({ type: 'path', name: d.mode === 'color' ? ink.color : `${ink.color} dots`, d: data });
        const blend = d.paper === false || d.mode === 'color' ? 'normal' : d.mode === 'rgb' ? 'screen' : 'multiply';
        p.style = { ...p.style, fill: { type: 'solid', color: ink.color, alpha: 1 }, stroke: { type: 'none' }, fillRule: 'nonzero', blendMode: blend as typeof p.style.blendMode };
        s.insert(p, g.id);
      }
      // Clip to the object's own outline (hard-edged, like the live effect) when it has one.
      const outline = inkGeometry(s, id);
      if (outline?.length && n.type !== 'group' && n.type !== 'image') {
        const clip = createNode({ type: 'path', name: 'Clip', d: clonePath(outline) });
        clip.transform = { ...n.transform };
        s.insert(clip, g.id);
        s.update(g.id, { clip: 'clip' } as Partial<VNode>, true);
      }
      s.update(id, { visible: false } as Partial<VNode>, true);
      made.push(g.id);
    }
    if (!made.length) return;
    s.emit('structure'); s.emit('change');
    s.setSelection(made);
    s.commit('Expand halftone');
    ed.requestRender();
    toast(`Expanded to ${dots.toLocaleString()} vector dots (the original is hidden underneath)`);
  }

  build() {
    const ids = this.ids;
    if (!ids.length) { this.el.append(this.hint('Select objects to turn them into halftone dots.')); this.draft = null; return; }
    const key = ids.join();
    const cur = this.current();
    if (key !== this.forIds || !this.draft) { this.forIds = key; this.draft = { ...HALFTONE_DEFAULT, ...(cur ?? {}) }; }
    const d = () => this.draft!;
    const on = !!cur?.on;
    const live = this.check('Live preview', () => this.live(), (v) => {
      setPrefs({ halftoneLive: v });
      if (v) this.put({ ...d(), on: true }, true);
      this.schedule();
    }, 'Show every change on the selection at once (off: change the settings, then Apply)');
    const names = CHANNELS[d().mode];
    const mode = d().mode;
    this.el.append(
      h('div', { class: 'row ht-top' }, live, h('span', { class: 'ht-state' }, on ? 'On' : 'Off')),
      this.select('Look', [['', 'Custom'], ...HALFTONE_PRESETS.map((p) => [p.id, p.name] as [string, string])], () => lookOf(d()), (v) => { const p = HALFTONE_PRESETS.find((x) => x.id === v); if (p) this.change({ ...p.ht }, true, true); }),
    );
    this.sub('Inks',
      this.select('Inks', [['mono', 'Mono (one ink)'], ['color', 'Color dots (pop art)'], ['cmyk', 'CMYK (print)'], ['rgb', 'RGB (light)']], () => mode, (v) => this.change({ mode: v, angles: HALFTONE_ANGLES[v] }, true, true)),
      mode === 'mono' ? this.row(
        h('span', { class: 'plabel ht-lab' }, 'Ink'), this.color(colorHost('Ink', () => ({ color: d().inkColor ?? '#000000', alpha: 1 }), (c, _a, f) => this.change({ inkColor: c }, f), { ed: this.ed }), { noOpacity: true }),
      ) : null,
      this.check(`Paper (${mode === 'rgb' ? 'black' : 'white'} unless picked) under the dots`, () => d().paper !== false, (v) => this.change({ paper: v }, true, true), 'Off: only the dots, on transparency'),
      d().paper !== false ? this.row(
        h('span', { class: 'plabel ht-lab' }, 'Paper'), this.color(colorHost('Paper', () => ({ color: halftonePaper(d()), alpha: 1 }), (c, _a, f) => this.change({ paperColor: c }, f), { ed: this.ed }), { noOpacity: true }),
        d().paperColor ? this.btn('Reset', () => this.change({ paperColor: undefined }, true, true), 'small') : null,
      ) : null,
    );
    this.sub('Dots',
      this.select('Shape', SHAPES, () => d().shape ?? 'round', (v) => this.change({ shape: v }, true, true)),
      d().shape === 'ellipse' ? this.slider('Aspect', () => d().aspect ?? 1.6, (v, f) => this.change({ aspect: v }, f), 0.2, 5, 0.1) : null,
      this.slider('Max. radius', () => d().radius, (v, f) => this.change({ radius: Math.max(1, v) }, f), 1, 64, 0.5, 'px'),
      this.slider('Spacing', () => (d().spacing ?? 1) * 100, (v, f) => this.change({ spacing: v / 100 }, f), 50, 300, 5, '%', { integer: true, title: 'Distance between dots, as a share of the largest dot (100 %: they just touch at full ink)' }),
      this.slider('Dot rotation', () => d().dotRotation ?? 0, (v, f) => this.change({ dotRotation: v }, f), -180, 180, 1, '°', { title: 'Turn every dot on top of its screen angle' }),
    );
    this.sub('Tone',
      this.slider('Brightness', () => d().brightness ?? 0, (v, f) => this.change({ brightness: v }, f), -100, 100, 1, '', { integer: true }),
      this.slider('Contrast', () => d().contrast ?? 0, (v, f) => this.change({ contrast: v }, f), -100, 100, 1, '', { integer: true }),
      this.slider('Gamma', () => d().gamma ?? 1, (v, f) => this.change({ gamma: v }, f), 0.2, 5, 0.05),
      this.slider('Dot gain', () => d().gain ?? 0, (v, f) => this.change({ gain: v }, f), -50, 100, 1, '%', { title: 'Every dot grows (or shrinks) like ink spreading on paper', integer: true }),
      this.slider('Smallest dot', () => d().minDot ?? 0, (v, f) => this.change({ minDot: v }, f), 0, 60, 1, '%', { integer: true, title: 'Lighter than this gets no dot: clean highlights' }),
      this.check('Invert (dots in the light parts)', () => !!d().invert, (v) => this.change({ invert: v }, true)),
      this.row(this.btn('Reset tone', () => this.change({ brightness: 0, contrast: 0, gamma: 1, gain: 0, minDot: 0, invert: false }, true, true))),
    );
    this.sub('Screen',
      this.select('Screen', [['am', 'Grid (AM, sized dots)'], ['fm', 'Stochastic (FM, scattered dots)']], () => d().screen ?? 'am', (v) => this.change({ screen: v }, true, true)),
      this.slider('Jitter', () => d().jitter ?? 0, (v, f) => this.change({ jitter: v }, f), 0, 100, 1, '%', { title: 'Shake every dot off the grid (seeded: the same every time)', integer: true }),
      (d().jitter || d().screen === 'fm') ? this.row(this.num('Seed', () => d().seed ?? 7, (v, f) => this.change({ seed: Math.round(v) }, f), { min: 1, max: 99999, prop: null, width: 80, integer: true }), this.btn('Shuffle', () => this.change({ seed: 1 + Math.floor(Math.random() * 99999) }, true, true), 'small')) : null,
      h('div', { class: 'plabel' }, 'Screen angles'),
      h('div', { class: 'ht-angles' }, ...names.map((nm, i) => this.num(nm, () => d().angles[i] ?? HALFTONE_ANGLES[mode][i], (v, f) => { const a = [...d().angles]; a[i] = ((v % 360) + 360) % 360; this.change({ angles: a }, f); }, { suffix: '°', title: `${nm} screen angle`, prop: null, min: -360, max: 360 }))),
      this.row(this.btn('Default angles', () => this.change({ angles: HALFTONE_ANGLES[mode] }, true, true))),
    );
    this.el.append(
      this.row(
        !this.live() || !on ? this.btn(on ? 'Apply' : 'Apply halftone', () => { this.put({ ...d(), on: true }, true); this.schedule(); }, 'primary') : null,
        on ? this.btn('Remove', () => { this.put(undefined, true); this.schedule(); }) : null,
        this.btn('Expand to paths', () => this.expand(), '', 'Turn the dots into real vector paths (one per ink), the original hidden underneath'),
      ),
      this.hint('Only the color sets the dots: half-transparent parts keep the whole effect. The dots are clipped to the object’s shape (Expand clips them with the object’s outline).'),
    );
  }
}

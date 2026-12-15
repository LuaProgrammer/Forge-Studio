// Path Effects panel (Inkscape, Ctrl+&): the selected path's live effects, top to bottom in the order they run.
// + adds one; each has an eye, up / down, delete and its settings. Apply bakes them (Object to Path).
import type { Editor } from '../../core/editor';
import type { VNode } from '@forge/drawing/model/types';
import { ADDABLE, defaultEffect, EFFECTS, FILL_TO_STROKE, psPoints, STROKE_TO_FILL, withPoints, type Cap, type EffectKind, type EllipseMethod, type Interp, type KochPreset, type MirrorAxis, type PathEffect, type RulerBorder, type RulerSide } from '@forge/drawing/geometry/effects';
import { bakeNode } from '@forge/drawing/commands';
import { localBounds } from '@forge/drawing/geometry/compute';
import type { MetaballQuality, MetaballStyle } from '@forge/drawing/geometry/metaball';
import { uid } from '@forge/drawing/model/factory';
import { openGallery } from '../components/gallery';
import { EFFECT_GROUPS, effectGroup, effectThumb, ownEffect } from '../fxthumbs';
import { h, svgIcon } from '../dom';
import { ICONS } from '../icons';
import { Panel } from '../widgets';
import { sortDrag } from '@forge/controls/dragflow';

const CAN = new Set(['path', 'rect', 'ellipse', 'star', 'offset', 'boolean', 'text', 'group']);
/** What a group can take: Metaball makes it one shape, then the shape effects can follow it. */
const isGroup = (n: VNode) => n.type === 'group';
const GROUP_AFTER = new Set<EffectKind>(['bend', 'roughen']);

export class EffectsPanel extends Panel {
  /** The effects and width-point counts the cards were built for: a change elsewhere (the Width tool adding a point,
   *  undo) rebuilds them. */
  private built = '';
  constructor(ed: Editor) { super(ed, 'effects'); this.rebuild(); }

  private shape() { const n = this.node(); return n ? (n.effects ?? []).map((e) => `${e.id}:${e.kind === 'powerstroke' ? psPoints(e).length : ''}`).join(',') : ''; }
  override refresh() { if (this.shape() !== this.built) { this.schedule(); return; } super.refresh(); }

  private node(): VNode | null {
    const s = this.ed.store;
    if (s.selection.length !== 1) return null;
    const n = s.get(s.selection[0]);
    return n && CAN.has(n.type) ? n : null;
  }
  private set(list: PathEffect[], label: string | false, extra: Partial<VNode> = {}) {
    const s = this.ed.store, n = this.node();
    if (!n) return;
    s.update(n.id, { effects: list.length ? list : undefined, ...extra } as Partial<VNode>);
    if (label) { s.commit(label); this.schedule(); }
  }

  /**
   * Stroke effects turn the stroke into a fill (Inkscape does the same); Hatches does too when the shape has no fill;
   * line effects (dashes, sketch) on a shape with no stroke turn its fill into the stroke. Removing it turns it back.
   */
  private add(kind: EffectKind) {
    const n = this.node()!;
    const e = defaultEffect(kind, uid('fx'), n.style.strokeWidth);
    let extra: Partial<VNode> = {};
    const fx = n.effects ?? [], hasStroke = n.style.stroke.type !== 'none', hasFill = n.style.fill.type !== 'none';
    const toFill = STROKE_TO_FILL.has(kind) || (kind === 'hatches' && !hasFill);
    if (kind === 'hatches' && hasFill && hasStroke && !fx.some((x) => x.swapped || x.fillSwapped || x.restore)) {
      // Hatches are drawn in the stroke's color; the shape's own fill comes back when the effect is removed.
      e.restore = { fill: n.style.fill, stroke: n.style.stroke };
      extra = { style: { ...n.style, fill: n.style.stroke, stroke: { type: 'none' } } };
    } else if (toFill && hasStroke && !fx.some((x) => x.swapped || x.fillSwapped || x.restore)) {
      e.swapped = true;
      if (e.width !== undefined) e.width = Math.max(6, n.style.strokeWidth * 3);
      extra = { style: { ...n.style, fill: n.style.stroke, stroke: { type: 'none' } } };
    } else if (FILL_TO_STROKE.has(kind) && !hasStroke && hasFill && !fx.some((x) => x.swapped || x.fillSwapped || x.restore)) {
      e.fillSwapped = true;
      extra = { style: { ...n.style, stroke: n.style.fill, fill: { type: 'none' }, strokeWidth: n.style.strokeWidth > 0 ? n.style.strokeWidth : 1 } };
    }
    if (kind === 'pattern') e.source = this.candidates(n)[0]?.id;
    if (kind === 'metaball') {
      // A blend about a tenth of the art's smaller side: shapes that nearly touch melt, ones far apart stay apart.
      const b = localBounds(this.ed.store, n.id);
      if (b) e.blend = Math.max(4, Math.round(Math.min(b.w, b.h) / 10));
    }
    this.set([...(n.effects ?? []), e], `Add ${EFFECTS.find((x) => x[0] === kind)![1]}`, extra);
  }
  private remove(e: PathEffect) {
    const n = this.node()!;
    const extra: Partial<VNode> = e.restore ? { style: { ...n.style, fill: e.restore.fill, stroke: e.restore.stroke } }
      : e.swapped ? { style: { ...n.style, stroke: n.style.fill, fill: { type: 'none' } } }
      : e.fillSwapped ? { style: { ...n.style, fill: n.style.stroke, stroke: { type: 'none' } } } : {};
    this.set((n.effects ?? []).filter((x) => x !== e), 'Remove path effect', extra);
  }
  private candidates(n: VNode) {
    const s = this.ed.store;
    return Object.values(s.doc.nodes).filter((x) => x.id !== n.id && CAN.has(x.type) && x.type !== 'group' && x.parent !== null);
  }

  /** Power Stroke: width, smoothing, caps, and its width points (dragged on canvas with the Width tool). */
  private powerStroke(e: PathEffect, cur: (e: PathEffect) => PathEffect, upd: (e: PathEffect, p: Partial<PathEffect>, f: boolean) => void,
    num: (label: string, k: keyof PathEffect, o?: { min?: number; max?: number; step?: number; suffix?: string; k?: number }) => HTMLElement): HTMLElement[] {
    const caps: [Cap, string][] = [['zero', 'Zero width'], ['butt', 'Butt'], ['round', 'Round'], ['square', 'Square'], ['peak', 'Peak']];
    const interps: [Interp, string][] = [['smooth', 'Smooth (Catmull-Rom)'], ['ease', 'Ease'], ['linear', 'Linear']];
    const pts = () => [...psPoints(cur(e))].sort((a, b) => a.t - b.t);
    const setPts = (p: { t: number; w: number }[], f: boolean) => upd(e, { ...withPoints(cur(e)), points: p, id: e.id }, f);
    const rows: HTMLElement[] = [
      this.row(num('Width', 'width', { min: 0, suffix: 'px' }), num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })),
      this.select<Interp>('Widths ease', interps, () => (cur(e).points ? cur(e).interp ?? 'smooth' : 'ease'), (v) => upd(e, { ...withPoints(cur(e)), interp: v }, true)),
      this.row(this.select<Cap>('Start', caps, () => (cur(e).points ? cur(e).capStart ?? 'zero' : 'butt'), (v) => upd(e, { ...withPoints(cur(e)), capStart: v }, true), false),
        this.select<Cap>('End', caps, () => (cur(e).points ? cur(e).capEnd ?? 'zero' : 'butt'), (v) => upd(e, { ...withPoints(cur(e)), capEnd: v }, true), false)),
    ];
    const list = pts();
    list.forEach((_p, i) => {
      const field = (label: string, k: 't' | 'w', max: number) => this.num(label, () => Math.round((pts()[i]?.[k] ?? 0) * 1000) / 10, (v, f) => {
        const next = pts();
        if (!next[i]) return;
        next[i] = { ...next[i], [k]: Math.max(0, Math.min(max, v)) / 100 };
        setPts(next, f);
      }, { min: 0, max, suffix: '%', width: 56 });
      const del = h('button', { class: 'icon-btn small', title: 'Remove this width point', onclick: () => { const next = pts(); next.splice(i, 1); setPts(next, true); } }, svgIcon(ICONS.trash, 12));
      rows.push(h('div', { class: 'row fx-knot' }, h('span', { class: 'fx-knot-n' }, String(i + 1)), field('At', 't', 100), field('Width', 'w', 4000), del));
    });
    const addPt = this.btn('Add point', () => {
      // In the middle of the widest gap, at the width there.
      const p = pts(), edges = [0, ...p.map((x) => x.t), 1];
      let best = 0;
      for (let i = 1; i < edges.length; i++) if (edges[i] - edges[i - 1] > edges[best + 1] - edges[best]) best = i - 1;
      const t = (edges[best] + edges[best + 1]) / 2, near = p.length ? p.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)).w : 1;
      setPts([...p, { t, w: near }].sort((a, b) => a.t - b.t), true);
    }, 'small', 'A new width point in the longest stretch without one');
    const onCanvas = this.btn('Edit on canvas', () => this.ed.setTool('width'), 'small', 'Drag the width points on the path with the Width tool (Shift+W)');
    rows.push(this.row(addPt, onCanvas));
    return rows;
  }

  build() {
    this.built = this.shape();
    const n = this.node();
    if (!n) { this.el.append(h('p', { class: 'hint fx-empty' }, 'Select one path or shape to add effects to it, or a group to melt its shapes together (Metaball).')); return; }
    const list = n.effects ?? [];
    /** The effect as it is now (the cards are built once; fields read the live values). */
    const cur = (e: PathEffect) => this.node()?.effects?.find((x) => x.id === e.id) ?? e;
    const upd = (e: PathEffect, p: Partial<PathEffect>, f: boolean) => { const cur = (this.node()?.effects ?? []).map((x) => (x.id === e.id ? { ...x, ...p } : x)); this.set(cur, f ? 'Path effect' : false); };
    const add = h('button', { class: 'btn small primary fx-add', title: 'Add a path effect' }, svgIcon(ICONS.plus, 11), 'Add effect');
    add.onclick = () => openGallery(add, {
      title: 'Add path effect', key: 'pathEffects', groups: EFFECT_GROUPS,
      // A group takes Metaball first (it makes the group one shape); after that, the effects that reshape an outline
      // (the ones that trade fill and stroke would change the group's own paint, which a metaball group doesn't use).
      items: ADDABLE.filter(([k]) => !isGroup(n) || (list.some((x) => x.kind === 'metaball') ? GROUP_AFTER.has(k) : k === 'metaball')).map(([k, name, desc]) => ({ id: k, name, desc: ownEffect(k) ? `${desc} (VectorForge)` : desc, group: effectGroup(k), thumb: () => effectThumb(k), tag: ownEffect(k) ? 'VF' : undefined })),
      onPick: (k) => this.add(k as EffectKind),
    });
    const cards = list.map((e, i) => {
      const name = EFFECTS.find((x) => x[0] === e.kind)![1];
      const btn = (icon: keyof typeof ICONS, title: string, fn: () => void, off = false) => { const b = h('button', { class: 'icon-btn small', title, onclick: fn }, svgIcon(ICONS[icon], 12)); b.disabled = off; return b; };
      const move = (d: number) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(i + d, 0, x); this.set(l, 'Reorder path effects'); };
      const num = (label: string, k: keyof PathEffect, o: { min?: number; max?: number; step?: number; suffix?: string; k?: number; integer?: boolean } = {}) =>
        this.num(label, () => ((cur(e)[k] as number) ?? 0) * (o.k ?? 1), (v, f) => upd(e, { [k]: Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, v)) / (o.k ?? 1) } as Partial<PathEffect>, f), { min: o.min, max: o.max, step: o.step, suffix: o.suffix, integer: o.integer });
      const rows: (HTMLElement | null)[] = [];
      const chk = (label: string, k: keyof PathEffect, title?: string) => this.check(label, () => !!cur(e)[k], (v) => upd(e, { [k]: v } as Partial<PathEffect>, true), title);
      if (e.kind === 'powerstroke') rows.push(...this.powerStroke(e, cur, upd, num));
      if (e.kind === 'taper') rows.push(this.row(num('Width', 'width', { min: 0, suffix: 'px' }), num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(num('Start', 'start', { min: 0, max: 50, k: 100, suffix: '%' }), num('End', 'end', { min: 0, max: 50, k: 100, suffix: '%' })));
      if (e.kind === 'roughen') rows.push(this.row(num('Amount', 'amp', { min: 0, suffix: 'px' }), num('Detail', 'seg', { min: 1, suffix: 'px' }), num('Seed', 'seed', { integer: true, min: 1, step: 1 })));
      if (e.kind === 'bend') rows.push(this.row(num('Amount', 'amount', { min: -100, max: 100, suffix: '%' }), this.check('Vertical', () => !!e.vertical, (v) => upd(e, { vertical: v }, true))));
      if (e.kind === 'dashed') rows.push(this.row(num('Dashes', 'count', { integer: true, min: 1, max: 200, step: 1 }), num('Hole', 'hole', { min: -99, max: 99, k: 100, suffix: '%' })),
        this.row(chk('Per segment', 'perSegment', 'Dashes fit each segment between two nodes (else the whole subpath)'), chk('Half ends', 'halfEnds', 'Each run starts and ends with half a dash, so corners get a whole one')),
        this.row(chk('Equalize', 'equalize', 'Every segment gets dashes about as long as the shortest segment\'s')));
      if (e.kind === 'hatches') rows.push(this.row(num('Angle', 'angle', { suffix: '°' }), num('Spacing', 'spacing', { min: 0.5, suffix: 'px' })),
        this.row(num('Random', 'random', { min: 0, max: 95, suffix: '%' }), num('Growth', 'growth', { min: -50, max: 50, suffix: '%' })),
        this.row(num('Thick ↓', 'front', { min: 0, suffix: 'px' }), num('Thick ↑', 'back', { min: 0, suffix: 'px' })),
        this.row(num('Turns', 'turn', { min: 0, suffix: 'px' }), num('Bend', 'amount', { suffix: 'px' })),
        this.row(num('Rough turns', 'turnRandom', { min: 0, max: 100, k: 100, suffix: '%' }), num('Seed', 'seed', { integer: true, min: 1, step: 1 })));
      if (e.kind === 'sketch') rows.push(this.row(num('Strokes', 'strokes', { integer: true, min: 1, max: 20, step: 1 }), num('Seed', 'seed', { integer: true, min: 1, step: 1 })),
        this.row(num('Length', 'length', { min: 5, suffix: 'px' }), num('Vary', 'lengthRandom', { min: 0, max: 95, k: 100, suffix: '%' })),
        this.row(num('Overlap', 'overlap', { min: 0, max: 90, k: 100, suffix: '%' }), num('Offset', 'offset', { min: 0, suffix: 'px' })),
        this.row(num('Tremble', 'tremble', { min: 0, suffix: 'px' }), num('Detail', 'detail', { min: 0.01, max: 25, step: 0.1 })),
        this.row(num('Lines', 'lines', { integer: true, min: 0, max: 200, step: 1 }), num('Line length', 'lineLength', { min: 0, suffix: 'px' })));
      if (e.kind === 'drape') rows.push(this.row(num('Slack', 'slack', { min: 0, max: 500, suffix: '%' }), num('Gravity', 'gravity', { suffix: '°' })),
        this.row(num('Stiffness', 'stiffness', { min: 0, max: 100, k: 100, suffix: '%' }), chk('Ends only', 'endsOnly', 'Hang the whole path from its two ends instead of from every node')));
      if (e.kind === 'inkpool') rows.push(this.row(num('Width', 'width', { min: 0, suffix: 'px' }), num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(num('Straight', 'thin', { min: 0, max: 400, k: 100, suffix: '%' }), num('Bends', 'pool', { min: 0, max: 800, k: 100, suffix: '%' })),
        this.row(num('Reach', 'reach', { min: 0, suffix: 'px' }), num('Spread', 'spread', { min: 0.5, suffix: 'px' })),
        this.row(num('Nib', 'nib', { min: 0, max: 100, k: 100, suffix: '%' }), num('Nib angle', 'nibAngle', { suffix: '°' })),
        this.row(num('Ends', 'ends', { min: 0, max: 50, suffix: '%' })));
      if (e.kind === 'braid') rows.push(this.row(num('Strands', 'strands', { integer: true, min: 2, max: 8, step: 1 }), this.select<'plait' | 'twist'>('Weave', [['plait', 'Plait'], ['twist', 'Twist']], () => (cur(e).plait ?? true ? 'plait' : 'twist'), (v) => upd(e, { plait: v === 'plait' }, true), false)),
        this.row(num('Width', 'braidWidth', { min: 0, suffix: 'px' }), num('Strand', 'strand', { min: 0.1, suffix: 'px' })),
        this.row(num('Twist', 'twist', { min: 4, suffix: 'px' }), num('Gap', 'gap', { min: 0, suffix: 'px' })),
        this.row(num('Smooth', 'smooth', { min: 0, max: 100, k: 100, suffix: '%' })));
      if (e.kind === 'metaball') rows.push(this.row(num('Blend', 'blend', { min: 0, suffix: 'px' }),
        this.select<MetaballStyle>('Melt', [['liquid', 'Liquid'], ['round', 'Round']], () => cur(e).melt ?? 'liquid', (v) => upd(e, { melt: v }, true), false)),
        this.row(this.select<MetaballQuality>('Detail', [['draft', 'Draft (fastest)'], ['normal', 'Normal'], ['fine', 'Fine']], () => cur(e).quality ?? 'normal', (v) => upd(e, { quality: v }, true), false)),
        h('p', { class: 'hint' }, isGroup(n) ? 'Shapes closer than the blend melt together. Double-click the group to move its shapes; they stay live.' : 'The parts of this path closer than the blend melt together.'));
      // A picked object's outline: the stitch for Stitch Sub-Paths, the generator for Von Koch.
      const sourcePick = (label: string, none: string) => this.select(label, [['', none], ...this.candidates(n).map((c) => [c.id, c.name] as [string, string])], () => cur(e).source ?? '', (v) => upd(e, { source: v || undefined }, true));
      const needs = (k: number, what: string) => h('p', { class: 'hint' }, `Uses the first ${k} ${what} of the path.`);
      if (e.kind === 'stitch') rows.push(sourcePick('Stitch', 'Straight line'),
        this.row(num('Stitches', 'count', { integer: true, min: 2, max: 500, step: 1 }), num('Width', 'scale', { min: 0, step: 0.1, k: 100, suffix: '%' })),
        this.row(num('Start edge', 'startEdge', { min: 0, max: 100, k: 100, suffix: '%' }), num('Start spacing', 'startSpacing', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(num('End edge', 'endEdge', { min: 0, max: 100, k: 100, suffix: '%' }), num('End spacing', 'endSpacing', { min: 0, max: 100, k: 100, suffix: '%' })),
        this.row(chk('Width by length', 'relative', 'Scale the stitch\'s width with its length'), num('Seed', 'seed', { integer: true, min: 1, step: 1 })),
        h('p', { class: 'hint' }, 'Stitches run between the subpaths: select two paths and Combine them (Ctrl+K) first.'));
      if (e.kind === 'interpolate') rows.push(this.row(num('Steps', 'steps', { integer: true, min: 2, max: 500, step: 1 })),
        h('p', { class: 'hint' }, 'Blends the first subpath into the second: Combine (Ctrl+K) the two shapes first.'));
      if (e.kind === 'rotatecopies') rows.push(this.row(num('Copies', 'copies', { integer: true, min: 1, max: 360, step: 1 }), num('Angle', 'rotAngle', { suffix: '°' })),
        this.row(num('Origin X', 'ox', { suffix: 'px' }), num('Origin Y', 'oy', { suffix: 'px' })),
        this.row(chk('Mirror copies', 'mirrorCopies', 'Every other copy is a mirror image'), chk('Fuse', 'fuse', 'Melt the copies into one shape')),
        cur(e).mirrorCopies ? this.row(num('Start angle', 'startAngle', { suffix: '°' })) : null);
      if (e.kind === 'mirror') rows.push(this.row(this.select<MirrorAxis>('Line', [['vertical', 'Vertical'], ['horizontal', 'Horizontal'], ['free', 'Free angle']], () => cur(e).axis ?? 'vertical', (v) => upd(e, { axis: v }, true), false),
        cur(e).axis === 'free' ? num('Angle', 'angle', { suffix: '°' }) : num('Offset', 'axisOffset', { suffix: 'px' })),
        cur(e).axis === 'free' ? this.row(num('Offset', 'axisOffset', { suffix: 'px' })) : null,
        this.row(chk('Fuse paths', 'fuse', 'Fuse the original and its mirror image into one shape'), cur(e).fuse ? chk('Other side', 'opposite', 'Keep the part on the other side of the line') : chk('Mirror only', 'discard', 'Keep only the mirror image')));
      if (e.kind === 'knot') rows.push(this.row(num('Gap', 'gap', { min: 0, suffix: 'px' })),
        this.row(chk('Gaps in both', 'both', 'Both strands get a gap where they cross'), chk('Swap', 'swap', 'Swap which strand passes over')));
      if (e.kind === 'vonkoch') rows.push(this.row(num('Generations', 'generations', { integer: true, min: 0, max: 8, step: 1 }), chk('Draw all', 'drawAll', 'Draw every generation, not only the last')),
        sourcePick('Generator', 'Built-in'),
        cur(e).source ? h('p', { class: 'hint' }, 'Each straight segment of the generator is one copy; its box\'s horizontal midline is the reference.')
          : this.select<KochPreset>('Shape', [['koch', 'Koch curve'], ['cantor', 'Cantor dust'], ['levy', 'Lévy C curve'], ['sierpinski', 'Sierpinski'], ['tree', 'Tree']], () => cur(e).preset ?? 'koch', (v) => upd(e, { preset: v }, true)));
      if (e.kind === 'extrude') rows.push(this.row(num('X', 'dx', { suffix: 'px' }), num('Y', 'dy', { suffix: 'px' })));
      if (e.kind === 'bspline') rows.push(this.row(num('Weight', 'weight', { min: 0, max: 50, k: 100, suffix: '%' })));
      if (e.kind === 'simplify') rows.push(this.row(num('Threshold', 'threshold', { min: 0, step: 0.5 }), num('Repeat', 'repeats', { integer: true, min: 1, max: 10, step: 1 })));
      if (e.kind === 'ruler') rows.push(this.row(num('Distance', 'markDistance', { min: 0.5, suffix: 'px' }), num('Major every', 'majorSteps', { integer: true, min: 1, step: 1 })),
        this.row(num('Major', 'major', { min: 0, suffix: 'px' }), num('Minor', 'minor', { min: 0, suffix: 'px' })),
        this.row(num('Offset', 'markOffset', { suffix: 'px' }), num('Shift', 'shift', { integer: true, min: 0, step: 1 })),
        this.row(this.select<RulerSide>('Side', [['right', 'Right'], ['left', 'Left'], ['both', 'Both']], () => cur(e).side ?? 'right', (v) => upd(e, { side: v }, true), false), num('Angle', 'markAngle', { min: -180, max: 180, suffix: '°' })),
        this.select<RulerBorder>('Border marks', [['none', 'None'], ['start', 'Start'], ['end', 'End'], ['both', 'Both']], () => cur(e).border ?? 'both', (v) => upd(e, { border: v }, true)));
      if (e.kind === 'grid') rows.push(this.row(num('Size X', 'nx', { integer: true, min: 1, max: 500, step: 1 }), num('Size Y', 'ny', { integer: true, min: 1, max: 500, step: 1 })), needs(3, 'nodes (a corner in the middle)'));
      if (e.kind === 'handles') rows.push(this.row(chk('Nodes', 'showNodes'), chk('Handles', 'showHandles')), this.row(chk('Path', 'showPath'), num('Size', 'nodeSize', { min: 0.1, suffix: 'px' })));
      if (e.kind === 'gears') rows.push(this.row(num('Teeth', 'teeth', { integer: true, min: 3, max: 400, step: 1 }), num('Phi', 'phi', { min: 1, max: 60, suffix: '°' })),
        this.row(num('Min radius', 'minRadius', { min: 0.1, suffix: 'px' })),
        h('p', { class: 'hint' }, 'Node 2 is the first gear\'s center, node 3 sets its size, and every node after that is the center of the next gear.'));
      if (e.kind === 'circle3') rows.push(needs(3, 'nodes'));
      if (e.kind === 'circleradius') rows.push(h('p', { class: 'hint' }, 'The first node is the center; the last one is on the circle.'));
      if (e.kind === 'ellipse5') rows.push(needs(5, 'nodes'));
      if (e.kind === 'pts2ellipse') rows.push(this.select<EllipseMethod>('Method', [['auto', 'Auto ellipse'], ['circle', 'Force circle'], ['steiner', 'Steiner ellipse'], ['inellipse', 'Steiner inellipse']], () => cur(e).method ?? 'auto', (v) => upd(e, { method: v }, true)),
        this.row(chk('Source path', 'keepSource', 'Draw the original path too')));
      if (e.kind === 'envelope') rows.push(this.row(this.btn('Edit mesh', () => this.ed.setTool('envelope'), '', 'Reshape the mesh with the Envelope Warp tool')));
      if (e.kind === 'perspective') rows.push(this.row(this.btn('Edit corners', () => this.ed.setTool('perspective'), '', 'Drag the corners with the Perspective Warp tool')));
      if (e.kind === 'pattern') {
        const cands = this.candidates(n);
        rows.push(this.select('Pattern', [['', 'Pick an object…'], ...cands.map((c) => [c.id, c.name] as [string, string])], () => e.source ?? '', (v) => upd(e, { source: v || undefined }, true)),
          this.row(num('Height', 'scale', { min: 0.01, step: 0.1, k: 100, suffix: '%' }), num('Offset', 'normal', { suffix: 'px' })),
          this.row(this.check('Repeated', () => !!e.repeat, (v) => upd(e, { repeat: v }, true)), e.repeat ? num('Spacing', 'spacing', { suffix: 'px' }) : null as unknown as HTMLElement));
      }
      return h('div', { class: `fx-card${e.on ? '' : ' off'}` },
        h('div', { class: 'fx-head', title: list.length > 1 ? 'Drag to reorder' : undefined },
          h('button', { class: 'icon-btn small', title: e.on ? 'Turn off' : 'Turn on', onclick: () => upd(e, { on: !e.on }, true) }, svgIcon(ICONS[e.on ? 'eye' : 'eyeOff'], 13)),
          h('i', { class: 'fx-badge', title: 'A path effect' }, 'fx'), h('b', {}, name), h('span', { style: { flex: '1' } }),
          btn('chevronDown', 'Move up', () => move(-1), i === 0), btn('chevronDown', 'Move down', () => move(1), i === list.length - 1), btn('trash', 'Remove', () => this.remove(e))),
        ...rows.filter((x): x is HTMLElement => !!x));
    });
    // Drag a card by its heading: the others make room where it lands.
    cards.forEach((c, i) => c.querySelector<HTMLElement>('.fx-head')!.addEventListener('pointerdown', (ev) => {
      if ((ev.target as HTMLElement).closest('button, input') || cards.length < 2) return;
      ev.preventDefault();
      sortDrag(ev, {
        el: c, items: cards, maxHeight: 34, later: true, scroll: this.el.closest('.dock-body'),
        card: { title: EFFECTS.find((x) => x[0] === list[i].kind)![1], icon: svgIcon(ICONS.grip, 14), note: 'Path effect' },
        drop: (to) => { const l = [...list]; const [x] = l.splice(i, 1); l.splice(to, 0, x); this.set(l, 'Reorder path effects'); },
      });
    }));
    // The first "move" chevron points up.
    for (const c of cards) (c.querySelectorAll('.fx-head .icon-btn')[1] as HTMLElement | undefined)?.classList.add('fx-up');
    this.el.append(h('div', { class: 'row' }, add, list.length ? this.btn('Apply', () => { if (bakeNode(this.ed.store, n.id)) { this.ed.store.commit('Apply path effects'); this.schedule(); } }, '', 'Bake the effects into the outline (Object to Path)') : null as unknown as HTMLElement),
      ...(cards.length ? cards : [h('p', { class: 'hint' }, 'No effects yet. They stay live: the Node tool still edits the original path.')]));
  }
}

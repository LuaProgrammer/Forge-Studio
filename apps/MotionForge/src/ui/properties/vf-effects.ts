// Properties for what MotionForge shares with VectorForge: the effects of one fill or stroke, a shape's path effects,
// the color halftone's settings and the fills drawn by VectorForge's code (patterns, pictures, mesh and special
// gradients). Names, settings and ranges follow VectorForge's panels.
import { commit } from '../../core/history';
import { extras, type PaintKind } from '../../core/model/paints';
import { Assets } from '../../core/model/project';
import { getProp } from '../../core/model/interp';
import { css, hex2rgba, rgba2hex } from '../../core/color';
import { deep, h, uid } from '../../core/util';
import { ADDABLE, EFFECTS, FILL_TO_STROKE, STROKE_TO_FILL, defaultEffect, psPoints, withPoints, type EffectKind, type PathEffect } from '../../vforge/core/geometry/effects';
import { GRADIENT_KINDS } from '../../vforge/core/paint/gradx';
import { HALFTONE_ANGLES, HALFTONE_DEFAULT, HALFTONE_PRESETS } from '../../vforge/core/paint/halftone';
import { PAINT_FX, defaultPaintFx, paintFxName, type PaintFx, type PaintFxKind } from '../../vforge/core/paint/paintfx';
import { WARP_STYLES } from '../../vforge/core/paint/fxshapes';
import { View } from '../../view/viewport';
import { pickColor } from '../components/color-popup';
import { dd } from '../components/dropdown-field';
import { numInput } from '../components/number-input';
import { icon } from '../icons';
import { Props } from './panel';
import { UI } from '../ui';

const redraw = () => View.request();
/** A change that adds, removes or reorders something: one undo step, and the panel is built again. */
const rebuilt = (label: string) => { commit(label); UI.refreshAll(); View.request(); };
const mini = (ic: string, title: string, run: () => void) => { const b = h('div', { class: 'ibtn', title, html: icon(ic, 12) }); b.onclick = run; return b; };
const note = (text: string) => h('div', { class: 'unit', style: 'padding:2px 0 4px 40px;line-height:1.4' }, text);
/** A line of settings (each setting is a label, its box and its unit). */
const row = (...kids: any[]) => h('div', { class: 'modrow' }, kids.flat(2).filter(Boolean));

/* ---------- one setting of an effect ---------- */
interface Num { label: string; key: string; min?: number; max?: number; step?: number; unit?: string; def?: number; int?: boolean; /** Shown = stored × k. */ k?: number; title?: string }
type Edit = (patch: Record<string, unknown>, done: boolean) => void;
function number(get: () => any, put: Edit, o: Num) {
  const k = o.k ?? 1;
  const input = numInput({
    value: Math.round(((get()[o.key] ?? o.def ?? 0) as number) * k * 1000) / 1000, min: o.min, max: o.max, step: o.step ?? 1, int: o.int, dec: o.int ? 0 : 2, width: 52, title: o.title ?? o.label,
    live: (v) => put({ [o.key]: v / k }, false), onChange: (v) => put({ [o.key]: v / k }, true),
  });
  return [h('span', { class: 'unit', title: o.title ?? o.label }, o.label), input, o.unit ? h('span', { class: 'unit' }, o.unit) : null];
}
function check(get: () => any, put: Edit, key: string, label: string, title = '', def = false) {
  const box = h('input', { type: 'checkbox', checked: !!(get()[key] ?? def) });
  box.onchange = () => put({ [key]: box.checked }, true);
  return h('label', { class: 'chkl', title }, box, label);
}
function choice(get: () => any, put: Edit, key: string, options: [string, string][], def: string, title: string) {
  return dd(options, get()[key] ?? def, (v) => put({ [key]: v }, true), { title });
}
function swatch(value: string, alpha: number, set: (hex: string, alpha: number, done: boolean) => void, title: string) {
  let now = hex2rgba(value, alpha);
  const s = h('div', { class: 'cswatch', title }, h('i', { style: `background:${css(now)}` }));
  s.onclick = () => pickColor(now, (c) => { now = c; (s.firstChild as HTMLElement).style.background = css(c); set(rgba2hex(c).slice(0, 7), c[3], false); }, () => set(rgba2hex(now).slice(0, 7), now[3], true));
  return s;
}

/* ================= the effects of one fill or stroke ================= */
const paintList = (L: any, kind: PaintKind, id?: number): PaintFx[] => (id ? extras(L, kind).find((x) => x.id === id)?.fx : L[kind === 'fill' ? 'fillFx' : 'strokeFx']) ?? [];
function setPaintList(L: any, kind: PaintKind, id: number | undefined, list: PaintFx[]) {
  const at: any = id ? extras(L, kind).find((x) => x.id === id) : L, key = id ? 'fx' : kind === 'fill' ? 'fillFx' : 'strokeFx';
  if (!at) return;
  if (list.length) at[key] = list; else delete at[key];
}
/** Effects that only change how the letters are painted, so they work on live text. */
const TEXT_FX = new Set<PaintFxKind>(['blur', 'shadow', 'glow']);

function paintFxFields(get: () => PaintFx, put: Edit): any[] {
  const n = (o: Num) => number(get, put, o), f = get();
  switch (f.kind) {
    case 'offset': return [row(n({ label: 'Distance', key: 'distance', step: 0.5, unit: 'px', def: 6, title: 'How far out (negative: in)' }))];
    case 'transform': return [row(n({ label: 'X', key: 'dx', unit: 'px', def: 0 }), n({ label: 'Y', key: 'dy', unit: 'px', def: 0 })), row(n({ label: 'Scale', key: 'scale', min: 1, unit: '%', def: 100 }), n({ label: 'Rotate', key: 'rotate', unit: '°', def: 0 }))];
    case 'roughen': return [row(n({ label: 'Amount', key: 'amp', min: 0, step: 0.5, unit: 'px', def: 3 }), n({ label: 'Detail', key: 'seg', min: 1, unit: 'px', def: 6 }), n({ label: 'Seed', key: 'seed', min: 0, int: true, def: 1 }))];
    case 'bend': return [row(n({ label: 'Amount', key: 'amount', min: -100, max: 100, unit: '%', def: 30 }), check(get, put, 'vertical', 'Vertical', 'Bend up and down instead of sideways'))];
    case 'blur': return [row(n({ label: 'Radius', key: 'radius', min: 0, step: 0.5, unit: 'px', def: 4 }))];
    case 'pucker': return [row(n({ label: 'Amount', key: 'amount', min: -200, max: 200, unit: '%', def: 30, title: 'Pucker (minus) or Bloat (plus)' }))];
    case 'zigzag': return [row(n({ label: 'Size', key: 'size', step: 0.5, unit: 'px', def: 6 }), n({ label: 'Ridges', key: 'ridges', min: 0, max: 100, int: true, def: 4 }), check(get, put, 'smooth', 'Smooth', 'Waves instead of points'))];
    case 'twist': return [row(n({ label: 'Angle', key: 'angle', min: -3600, max: 3600, unit: '°', def: 45 }))];
    case 'tweak': return [row(n({ label: 'H', key: 'h', min: 0, max: 100, step: 0.5, unit: '%', def: 5 }), n({ label: 'V', key: 'v', min: 0, max: 100, step: 0.5, unit: '%', def: 5 }), n({ label: 'Seed', key: 'seed', min: 0, int: true, def: 1 }))];
    case 'roundCorners': return [row(n({ label: 'Radius', key: 'radius', min: 0, step: 0.5, unit: 'px', def: 10 }))];
    case 'warp': return [row(choice(get, put, 'style', WARP_STYLES, 'arc', 'Warp style'), n({ label: 'Bend', key: 'amount', min: -100, max: 100, unit: '%', def: 50 })),
      row(n({ label: 'H', key: 'dh', min: -100, max: 100, unit: '%', def: 0 }), n({ label: 'V', key: 'dv', min: -100, max: 100, unit: '%', def: 0 }), check(get, put, 'vertical', 'Vertical'))];
    case 'shadow': case 'glow': {
      const shadow = f.kind === 'shadow';
      const color = swatch(f.color ?? (shadow ? '#000000' : '#ffd84a'), f.alpha ?? (shadow ? 0.5 : 0.8), (hex, alpha, done) => put({ color: hex, alpha }, done), 'Color and opacity');
      return [shadow ? row(n({ label: 'X', key: 'dx', unit: 'px', def: 6 }), n({ label: 'Y', key: 'dy', unit: 'px', def: 6 })) : null,
        row(n({ label: 'Blur', key: 'radius', min: 0, step: 0.5, unit: 'px', def: shadow ? 6 : 10 }), color)];
    }
  }
}

/** The header, the list and the “+ Effect” box of one fill's or stroke's effects. */
export function paintFxRows(Ls: any[], kind: PaintKind, id?: number): any[] {
  const L = Ls[0], word = kind === 'fill' ? 'fill' : 'stroke';
  const text = Ls.some((l) => l.type === 'text');
  const sig = (l: any) => JSON.stringify(paintList(l, kind, id).map(({ id: _id, ...x }) => x));
  const same = Ls.every((l) => sig(l) === sig(L));
  const list = paintList(L, kind, id);
  const each = (change: (list: PaintFx[]) => PaintFx[]) => { for (const l of Ls) setPaintList(l, kind, id, change(deep(paintList(l, kind, id)))); };
  const kinds = PAINT_FX.filter(([k]) => !text || TEXT_FX.has(k));
  const add = dd([['', '+ Effect…'], ...kinds.map(([k, name]) => [k, name])], '', (v) => {
    if (!v) return;
    each((l) => [...l, defaultPaintFx(v as PaintFxKind, uid('fx'))]);
    rebuilt(`Add ${paintFxName(v as PaintFxKind)}`);
  }, { title: `An effect on this ${word} only (as in VectorForge)`, style: 'width:104px;height:20px;font-size:11px' });
  const out: any[] = [h('div', { class: 'prow vfx-add' }, h('span'), h('div', { class: 'pl' }, 'Effects'), h('div', { class: 'pv' }, add))];
  if (!same) return [...out, note(`The selected layers have different ${word} effects — select one layer to edit them.`)];
  list.forEach((f, i) => {
    const get = () => paintList(L, kind, id)[i] ?? f;
    const put: Edit = (patch, done) => {
      for (const l of Ls) { const next = [...paintList(l, kind, id)]; if (next[i]) { next[i] = { ...next[i], ...patch } as PaintFx; setPaintList(l, kind, id, next); } }
      if (done) commit(paintFxName(f.kind)); redraw();
    };
    const move = (d: number) => { if (i + d < 0 || i + d >= list.length) return; each((l) => { [l[i], l[i + d]] = [l[i + d], l[i]]; return l; }); rebuilt('Reorder effects'); };
    out.push(h('div', { class: 'fxhead' + (f.on ? '' : ' off'), title: PAINT_FX.find((x) => x[0] === f.kind)?.[2] }, h('span', null, paintFxName(f.kind)), h('span', { style: 'flex:1' }),
      mini(f.on ? 'eye' : 'eyeOff', f.on ? 'Turn off' : 'Turn on', () => { each((l) => { l[i].on = !f.on; return l; }); rebuilt('Toggle effect'); }),
      mini('mfChevronUp', 'Apply it earlier', () => move(-1)), mini('chevronDown', 'Apply it later', () => move(1)),
      mini('x', 'Remove', () => { each((l) => l.filter((_x, j) => j !== i)); rebuilt(`Remove ${paintFxName(f.kind)}`); })),
      ...paintFxFields(get, put).filter(Boolean));
  });
  return out;
}

/* ================= path effects ================= */
const effectName = (k: EffectKind) => EFFECTS.find((x) => x[0] === k)![1];
const CAPS: [string, string][] = [['zero', 'Zero width'], ['butt', 'Butt'], ['round', 'Round'], ['square', 'Square'], ['peak', 'Peak']];

function pathFxFields(get: () => PathEffect, put: Edit, repaint: () => void): any[] {
  const n = (o: Num) => number(get, put, o), c = (key: string, label: string, title = '', def = false) => check(get, put, key, label, title, def), e = get();
  const pct = (label: string, key: string, max = 100, min = 0): Num => ({ label, key, min, max, k: 100, unit: '%' });
  switch (e.kind) {
    case 'powerstroke': {
      const points = () => [...psPoints(get())].sort((a, b) => a.t - b.t);
      const setPoints = (p: { t: number; w: number }[], done: boolean) => put({ points: p, interp: get().interp ?? withPoints(get()).interp }, done);
      const knots = points().map((_p, i) => {
        const field = (label: string, key: 't' | 'w', max: number) => [h('span', { class: 'unit' }, label), numInput({
          value: Math.round(points()[i][key] * 1000) / 10, min: 0, max, width: 52,
          live: (v) => { const next = points(); next[i] = { ...next[i], [key]: v / 100 }; setPoints(next, false); },
          onChange: (v) => { const next = points(); next[i] = { ...next[i], [key]: v / 100 }; setPoints(next, true); },
        }), h('span', { class: 'unit' }, '%')];
        return row(field('At', 't', 100), field('Width', 'w', 4000), mini('x', 'Remove this width point', () => { const next = points(); next.splice(i, 1); setPoints(next, true); repaint(); }));
      });
      return [row(n({ label: 'Width', key: 'width', min: 0, unit: 'px' }), n(pct('Smooth', 'smooth'))),
        row(choice(get, put, 'interp', [['smooth', 'Smooth (Catmull-Rom)'], ['ease', 'Ease'], ['linear', 'Linear']], e.points ? 'smooth' : 'ease', 'How the widths ease between points')),
        Props.prow('Start cap', [choice(get, put, 'capStart', CAPS, e.points ? 'zero' : 'butt', 'Start cap')]), Props.prow('End cap', [choice(get, put, 'capEnd', CAPS, e.points ? 'zero' : 'butt', 'End cap')]),
        ...knots];
    }
    case 'taper': return [row(n({ label: 'Width', key: 'width', min: 0, unit: 'px' }), n(pct('Smooth', 'smooth'))), row(n(pct('Start', 'start', 50)), n(pct('End', 'end', 50)))];
    case 'roughen': return [row(n({ label: 'Amount', key: 'amp', min: 0, unit: 'px' }), n({ label: 'Detail', key: 'seg', min: 1, unit: 'px' }), n({ label: 'Seed', key: 'seed', min: 1, int: true }))];
    case 'bend': return [row(n({ label: 'Amount', key: 'amount', min: -100, max: 100, unit: '%' }), c('vertical', 'Vertical'))];
    case 'dashed': return [row(n({ label: 'Dashes', key: 'count', min: 1, max: 200, int: true }), n(pct('Hole', 'hole', 99, -99))),
      row(c('perSegment', 'Per segment', 'Dashes fit each segment between two nodes', true), c('halfEnds', 'Half ends', 'Each run starts and ends with half a dash', true), c('equalize', 'Equalize', 'Dashes of about the same length everywhere'))];
    case 'hatches': return [row(n({ label: 'Angle', key: 'angle', unit: '°' }), n({ label: 'Spacing', key: 'spacing', min: 0.5, unit: 'px' })),
      row(n({ label: 'Random', key: 'random', min: 0, max: 95, unit: '%' }), n({ label: 'Growth', key: 'growth', min: -50, max: 50, unit: '%' })),
      row(n({ label: 'Thick ↓', key: 'front', min: 0, unit: 'px' }), n({ label: 'Thick ↑', key: 'back', min: 0, unit: 'px' })),
      row(n({ label: 'Turns', key: 'turn', min: 0, unit: 'px' }), n({ label: 'Bend', key: 'amount', unit: 'px' })),
      row(n(pct('Rough turns', 'turnRandom')), n({ label: 'Seed', key: 'seed', min: 1, int: true }))];
    case 'sketch': return [row(n({ label: 'Strokes', key: 'strokes', min: 1, max: 20, int: true }), n({ label: 'Seed', key: 'seed', min: 1, int: true })),
      row(n({ label: 'Length', key: 'length', min: 5, unit: 'px' }), n(pct('Vary', 'lengthRandom', 95))), row(n(pct('Overlap', 'overlap', 90)), n({ label: 'Offset', key: 'offset', min: 0, unit: 'px' })),
      row(n({ label: 'Tremble', key: 'tremble', min: 0, unit: 'px' }), n({ label: 'Detail', key: 'detail', min: 0.01, max: 25, step: 0.1 })),
      row(n({ label: 'Lines', key: 'lines', min: 0, max: 200, int: true }), n({ label: 'Line length', key: 'lineLength', min: 0, unit: 'px' }))];
    case 'drape': return [row(n({ label: 'Slack', key: 'slack', min: 0, max: 500, unit: '%' }), n({ label: 'Gravity', key: 'gravity', unit: '°' })), row(n(pct('Stiffness', 'stiffness')), c('endsOnly', 'Ends only', 'Hang the whole path from its two ends'))];
    case 'inkpool': return [row(n({ label: 'Width', key: 'width', min: 0, unit: 'px' }), n(pct('Smooth', 'smooth'))), row(n(pct('Straight', 'thin', 400)), n(pct('Bends', 'pool', 800))),
      row(n({ label: 'Reach', key: 'reach', min: 0, unit: 'px' }), n({ label: 'Spread', key: 'spread', min: 0.5, unit: 'px' })), row(n(pct('Nib', 'nib')), n({ label: 'Nib angle', key: 'nibAngle', unit: '°' })), row(n({ label: 'Ends', key: 'ends', min: 0, max: 50, unit: '%' }))];
    case 'braid': {
      const weave = dd([['plait', 'Plait'], ['twist', 'Twist']], e.plait ?? true ? 'plait' : 'twist', (v) => put({ plait: v === 'plait' }, true), { title: 'Weave' });
      return [row(n({ label: 'Strands', key: 'strands', min: 2, max: 8, int: true }), weave), row(n({ label: 'Width', key: 'braidWidth', min: 0, unit: 'px' }), n({ label: 'Strand', key: 'strand', min: 0.1, unit: 'px' })),
        row(n({ label: 'Twist', key: 'twist', min: 4, unit: 'px' }), n({ label: 'Gap', key: 'gap', min: 0, unit: 'px' })), row(n(pct('Smooth', 'smooth')))];
    }
    case 'pattern': return [row(n({ label: 'Height', key: 'scale', min: 0.01, step: 0.1, k: 100, unit: '%' }), n({ label: 'Offset', key: 'normal', unit: 'px' })), row(c('repeat', 'Repeated'), n({ label: 'Spacing', key: 'spacing', unit: 'px' }))];
    case 'envelope': case 'perspective': return [note('Its shape comes from VectorForge: turn it on, off or remove it here, and reshape it there.')];
  }
}

/** VectorForge's swaps: effects that draw filled outlines take the stroke's color, line effects take the fill's. */
function addPathEffect(L: any, kind: EffectKind) {
  const fill = getProp(L, 'fill'), stroke = getProp(L, 'stroke'), width = getProp(L, 'strokeWidth');
  const e: any = defaultEffect(kind, uid('fx'), width.v);
  const list: any[] = L.pathFx ?? [], swapped = list.some((x) => x.swapped || x.fillSwapped || x.restore);
  const hasStroke = stroke.v.type !== 'none', hasFill = fill.v.type !== 'none', none = { ...deep(fill.v), type: 'none' };
  if (!swapped && kind === 'hatches' && hasFill && hasStroke) { e.restore = { fill: deep(fill.v), stroke: deep(stroke.v) }; fill.v = deep(stroke.v); stroke.v = none; }
  else if (!swapped && (STROKE_TO_FILL.has(kind) || (kind === 'hatches' && !hasFill)) && hasStroke) { e.swapped = true; fill.v = deep(stroke.v); stroke.v = none; }
  else if (!swapped && FILL_TO_STROKE.has(kind) && !hasStroke && hasFill) { e.fillSwapped = true; stroke.v = deep(fill.v); fill.v = none; if (!(width.v > 0)) width.v = 1; }
  L.pathFx = [...list, e];
}
function removePathEffect(L: any, i: number) {
  const e = L.pathFx?.[i];
  if (!e) return;
  const fill = getProp(L, 'fill'), stroke = getProp(L, 'stroke');
  if (e.restore) { fill.v = deep(e.restore.fill); stroke.v = deep(e.restore.stroke); }
  else if (e.swapped) { stroke.v = deep(fill.v); fill.v = { ...deep(fill.v), type: 'none' }; }
  else if (e.fillSwapped) { fill.v = deep(stroke.v); stroke.v = { ...deep(stroke.v), type: 'none' }; }
  L.pathFx.splice(i, 1);
  if (!L.pathFx.length) delete L.pathFx;
}

export function pathFxSection(L: any) {
  const list: PathEffect[] = L.pathFx ?? [];
  // Pattern Along Path needs another object's outline, which only a VectorForge drawing brings along.
  const add = dd([['', '+ Add…'], ...ADDABLE.filter(([k]) => k !== 'pattern').map(([k, name]) => [k, name])], '', (v) => {
    if (!v) return;
    addPathEffect(L, v as EffectKind);
    rebuilt(`Add ${effectName(v as EffectKind)}`);
  }, { title: 'Add a path effect (as in VectorForge)', style: 'width:120px;height:20px;font-size:11px' });
  add.onclick = (e) => e.stopPropagation();
  const kids: any[] = [];
  list.forEach((e, i) => {
    const get = () => L.pathFx?.[i] ?? e;
    const put: Edit = (patch, done) => { if (L.pathFx?.[i]) L.pathFx[i] = { ...L.pathFx[i], ...patch }; if (done) commit(effectName(e.kind)); redraw(); };
    const move = (d: number) => { const l = [...L.pathFx]; if (!l[i + d]) return; [l[i], l[i + d]] = [l[i + d], l[i]]; L.pathFx = l; rebuilt('Reorder path effects'); };
    kids.push(h('div', { class: 'fxhead' + (e.on ? '' : ' off') }, h('span', null, effectName(e.kind)), h('span', { style: 'flex:1' }),
      mini(e.on ? 'eye' : 'eyeOff', e.on ? 'Turn off' : 'Turn on', () => { put({ on: !e.on }, false); rebuilt('Toggle path effect'); }),
      mini('mfChevronUp', 'Apply it earlier', () => move(-1)), mini('chevronDown', 'Apply it later', () => move(1)),
      mini('x', 'Remove', () => { removePathEffect(L, i); rebuilt('Remove path effect'); })),
      ...pathFxFields(get, put, () => Props.build()));
  });
  if (!kids.length) kids.push(note('Roughen, Bend, Power Stroke, Dashes, Hatches, Sketch and more. They stay live: node editing still changes the original outline.'));
  return Props.section('Path effects', 'pathfx', kids, h('span', { class: 'act' }, add));
}

/* ================= color halftone ================= */
export function halftoneRows(Ls: any[]): any[] {
  const get = () => ({ ...HALFTONE_DEFAULT, ...(Ls[0].halftone ?? {}) });
  const put: Edit = (patch, done) => { for (const l of Ls) l.halftone = { ...(l.halftone ?? {}), ...patch }; if (done) commit('Color halftone'); redraw(); };
  const ht = get();
  const preset = dd([['', 'Looks…'], ...HALFTONE_PRESETS.map((p) => [p.id, p.name])], '', (v) => {
    const p = HALFTONE_PRESETS.find((x) => x.id === v);
    if (!p) return;
    const { radius: _radius, ...look } = p.ht;
    put(deep(look), false); rebuilt('Halftone look');
  }, { title: 'Ready-made looks', style: 'width:120px' });
  const mode = dd([['mono', 'Mono'], ['cmyk', 'CMYK'], ['rgb', 'RGB'], ['color', 'Color dots']], ht.mode, (v) => { put({ mode: v, angles: [...(HALFTONE_ANGLES as any)[v]] }, false); rebuilt('Halftone colors'); }, { title: 'Inks' });
  const shape = choice(get, put, 'shape', ['round', 'square', 'diamond', 'ellipse', 'line', 'cross', 'triangle', 'hexagon', 'ring', 'star'].map((s) => [s, s[0].toUpperCase() + s.slice(1)]), 'round', 'Dot shape');
  const angle = numInput({ value: ht.angles[0] ?? 45, width: 52, title: 'Screen angle (the first ink’s)', live: (v) => put({ angles: [v, ...get().angles.slice(1)] }, false), onChange: (v) => put({ angles: [v, ...get().angles.slice(1)] }, true) });
  const color = (key: 'inkColor' | 'paperColor', def: string, title: string) => swatch(ht[key] ?? def, 1, (hex, _a, done) => put({ [key]: hex }, done), title);
  return [Props.prow('Look', [preset]), Props.prow('Inks', [mode, shape]),
    Props.prow('Angle', [angle, h('span', { class: 'unit' }, '°'), check(get, put, 'paper', 'Paper', 'Draw the paper under the dots', true)]),
    ht.mode === 'mono' ? Props.prow('Colors', [color('inkColor', '#000000', 'Ink'), color('paperColor', '#ffffff', 'Paper')]) : null].filter(Boolean);
}

/* ================= VectorForge's own fills ================= */
export function vfPaintName(vf: any): string {
  if (vf.type === 'pattern') return 'Pattern';
  if (vf.type === 'image') return 'Picture';
  if (vf.type === 'mesh') return 'Mesh gradient';
  return `${GRADIENT_KINDS.find((k) => k.id === vf.kind)?.name ?? 'Special'} gradient`;
}
const ADJUST: [string, string, number, number][] = [['exposure', 'Exposure', -100, 100], ['contrast', 'Contrast', -100, 100], ['highlights', 'Highlights', -100, 100], ['shadows', 'Shadows', -100, 100], ['saturation', 'Saturation', -100, 100], ['temperature', 'Temperature', -100, 100], ['tint', 'Tint', -100, 100], ['hue', 'Hue', -180, 180], ['blur', 'Blur', 0, 100], ['grayscale', 'Grayscale', 0, 100], ['sepia', 'Sepia', 0, 100], ['invert', 'Invert', 0, 100], ['posterize', 'Posterize', 0, 32], ['pixelate', 'Pixelate', 0, 100], ['vignette', 'Vignette', 0, 100]];

/** The settings of a pattern, picture, mesh or special gradient. `put` stores a changed VectorForge paint. */
export function vfPaintBody(paint: any, put: (vf: any, done: boolean) => void): any[] {
  let vf = deep(paint.vf);
  const get = () => vf;
  const edit: Edit = (patch, done) => { vf = { ...vf, ...patch }; put(deep(vf), done); };
  const n = (o: Num) => number(get, edit, o);
  const opacity = row(n({ label: 'Opacity', key: 'opacity', min: 0, max: 100, k: 100, unit: '%', def: 1 }));
  if (vf.type === 'pattern') {
    return [row(h('span', { class: 'unit' }, vf.name)), row(n({ label: 'Scale', key: 'scale', min: 1, unit: '%', def: 100 }), n({ label: 'Rotate', key: 'rotation', unit: '°', def: 0 })),
      row(n({ label: 'Gap X', key: 'spacingX', unit: '%', def: 0 }), n({ label: 'Gap Y', key: 'spacingY', unit: '%', def: 0 })), row(choice(get, edit, 'tile', [['grid', 'Grid'], ['brick', 'Brick'], ['column', 'Column']], 'grid', 'Tiling')), opacity];
  }
  if (vf.type === 'image') {
    const asset = Assets[vf.asset];
    const fx = () => vf.fx ?? {};
    const putFx: Edit = (patch, done) => edit({ fx: { ...fx(), ...patch } }, done);
    return [row(asset ? h('div', { class: 'ptthumb', title: asset.name, style: `background-image:url(${asset.data})` }) : h('span', { class: 'unit' }, 'The picture is missing'),
      choice(get, edit, 'mode', [['fill', 'Fill'], ['fit', 'Fit'], ['crop', 'Crop'], ['tile', 'Tile']], 'fill', 'How the picture lies in the shape')), opacity,
    // Picture adjustments (VectorForge's), one per line.
    ...ADJUST.map(([key, label, min, max]) => Props.prow(label, [number(fx, putFx, { label, key, min, max, def: 0 })[1]]))];
  }
  const colorAt = (value: string, alpha: number, set: (hex: string, a: number) => void) => swatch(value, alpha, (hex, a, done) => { set(hex, a); put(deep(vf), done); }, 'Color');
  if (vf.type === 'mesh') return [row(vf.colors.map((c: string, i: number) => colorAt(c, vf.alphas?.[i] ?? 1, (hex, a) => { vf.colors[i] = hex; vf.alphas[i] = a; }))), opacity];
  const pointKind = ['freeform', 'diffusion', 'aurora'].includes(vf.kind) && vf.pts?.length;
  const stops = (pointKind ? vf.pts : vf.stops).map((s: any) => colorAt(s.color, s.alpha ?? 1, (hex, a) => { s.color = hex; s.alpha = a; }));
  return [row(h('span', { class: 'unit' }, pointKind ? 'Points' : 'Colors'), stops),
    vf.kind === 'aurora' ? row(h('span', { class: 'unit' }, 'Sky'), colorAt(vf.stops[0].color, vf.stops[0].alpha ?? 1, (hex, a) => { vf.stops[0].color = hex; vf.stops[0].alpha = a; })) : null, opacity].filter(Boolean);
}

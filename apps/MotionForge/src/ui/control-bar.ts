// The control bar under the menus (VectorForge's): what is selected, then the active tool's own actions and settings.
// It replaced the floating tool bars. It rebuilds when what it shows changes, and otherwise just updates its values.
import { SYSTEM_UI, FontList } from '../io/fonts';
import { TextEdit } from '../tools/text-edit';
import { pointText } from '../tools/text-width';
import { fontField } from './components/font-field';
import { setValue } from '../anim/keyframes';
import { runCmd } from '../app/commands';
import { Docs } from '../core/documents';
import { moveAmongSiblings } from '../core/groups';
import { commit } from '../core/history';
import { BOX_SHAPES, roundable } from '../core/geometry/live-shapes';
import { evalLayer } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { KIND_PROPS, PD, SHAPE_KINDS, ARC_TYPES } from '../core/model/schema';
import { anchorWorld, selectLayer } from '../core/layer-ops';
import { $, deep, h } from '../core/util';
import { cornerCount, cornerRadius, layerWorld } from '../render/geometry';
import { S, selLayer, selLayers, topSelLayers } from '../state/app-state';
import { Prefs, savePrefs } from '../state/prefs';
import { Builder } from '../tools/shape-builder';
import { Tools } from '../tools/canvas-tools';
import { NodeBar } from '../tools/node-bar';
import { pickShapeKind } from '../tools/tool-list';
import { setCornerRadius } from '../view/corner-widgets';
import { View } from '../view/viewport';
import { SheetSplit } from '../sheet/sheet-split';
import { dd } from './components/dropdown-field';
import { NumberBox, type NumberBoxOptions } from './components/numbox';
import { icon } from './icons';
import { LetterStyle } from './text-style';
import { UI } from './ui';

export type BarGroups = (Node | string | null | undefined)[][];

/** The pieces tools build their part of the bar from. Values registered here follow the selection without a rebuild. */
export const bar = {
  /** A square icon button; `on` marks a toggle that is on. */
  act(ic: string, title: string, run: () => void, o: { on?: boolean; disabled?: boolean } = {}) {
    const b = h('button', { class: 'cb-act' + (o.on ? ' on' : ''), title, 'aria-label': title.split(/ \(|:/)[0], html: icon(ic, 16), disabled: !!o.disabled }) as HTMLButtonElement;
    b.onclick = () => { run(); ControlBar.refresh(); };
    return b;
  },
  btn(label: string, title: string, run: () => void, o: { on?: boolean; disabled?: boolean; primary?: boolean } = {}) {
    const b = h('button', { class: `btn sm cb-btn${o.on ? ' on' : ''}${o.primary ? ' primary' : ''}`, title, disabled: !!o.disabled }, label) as HTMLButtonElement;
    b.onclick = () => { run(); ControlBar.refresh(); };
    return b;
  },
  word: (text: string, title = '') => h('span', { class: 'cb-word', title }, text),
  /** The shared number box, kept up to date. */
  num(o: NumberBoxOptions) {
    const box = new NumberBox({ width: 76, decimals: 1, ...o });
    ControlBar.updaters.push(() => box.sync());
    return box.el;
  },
};

const round2 = (v: number) => Math.round(v * 100) / 100;
const editable = () => topSelLayers().filter((l) => !l.locked);
const done = (label: string) => { commit(label); UI.refreshAll(); View.request(); };

/** Move each selected layer so its anchor lands on `to(anchor)` (composition space), then let `also` change more. */
function place(to: (aw: number[]) => number[], also?: (L: any, ev: any) => void) {
  const items = editable().map((L) => ({ L, ev: evalLayer(L, S.t), aw: anchorWorld(L) }));
  for (const { L, ev, aw } of items) {
    const w = to(aw), d = View.toParentDelta(L, [w[0] - aw[0], w[1] - aw[1]]);
    setValue(L, 'position', [round2(ev.position[0] + d[0]), round2(ev.position[1] + d[1])]);
    also?.(L, ev);
  }
}
const middle = () => { const b = View.groupBox(); return b ? [b.x + b.w / 2, b.y + b.h / 2] : [0, 0]; };
function rotate90(deg: number) {
  const [cx, cy] = middle(), r = deg * Math.PI / 180, c = Math.round(Math.cos(r)), s = Math.round(Math.sin(r));
  place((a) => [cx + (a[0] - cx) * c - (a[1] - cy) * s, cy + (a[0] - cx) * s + (a[1] - cy) * c], (L, ev) => setValue(L, 'rotation', round2(ev.rotation + deg)));
  done('Rotate 90°');
}
function flip(axis: 0 | 1) {
  const m = middle();
  // A mirrored object turns the other way: M·R(θ) = R(−θ)·M.
  place((a) => (axis ? [a[0], 2 * m[1] - a[1]] : [2 * m[0] - a[0], a[1]]), (L, ev) => {
    setValue(L, 'scale', axis ? [ev.scale[0], -ev.scale[1]] : [-ev.scale[0], ev.scale[1]]);
    if (ev.rotation) setValue(L, 'rotation', round2(-ev.rotation));
  });
  done(axis ? 'Flip vertical' : 'Flip horizontal');
}
/** All the way to the front (-1) or the back (1) among its siblings, keeping the selection's own order. */
function stack(d: -1 | 1) {
  const ls = d < 0 ? [...topSelLayers()].reverse() : [...topSelLayers()];
  let moved = false;
  for (const L of ls) for (let n = 0; n < 4000 && moveAmongSiblings(L, d); n++) moved = true;
  if (moved) done(d < 0 ? 'Bring to front' : 'Send to back');
}

const KIND_NAME: Record<string, string> = { text: 'Text', path: 'Path', image: 'Image', null: 'Group', particles: 'Particles', model: '3D Model' };
const kindName = (L: any) => (L.type === 'shape' ? SHAPE_KINDS[L.kind] ?? 'Shape' : KIND_NAME[L.type] ?? 'Layer');

const SHAPE_TOOL = () => S.tool === 'shape';

export const ControlBar = {
  sig: '', raf: 0,
  updaters: [] as (() => void)[],
  link: false,

  /** Follow what changed (rebuild or just update), on the next frame. */
  refresh() { if (this.raf) return; this.raf = requestAnimationFrame(() => { this.raf = 0; this.run(); }); },
  /** Build again even if the selection and tool look the same (a toggle or a choice changed). */
  rebuild() { this.sig = ''; this.refresh(); },
  run() {
    if (!$('#cb')) return;
    const sig = this.signature();
    if (sig !== this.sig) { this.sig = sig; this.build(); }
    else for (const f of this.updaters) { try { f(); } catch (e) { console.error(e); } }
  },
  signature(): string {
    if (Docs.home) return 'home';
    if (S.mode === 'sheet') return 'sheet';
    const tool = (Tools as any)[S.tool];
    return [S.tool, S.shapeKind, S.sel, selLayers().map((l) => `${l.id}:${l.type}:${l.kind ?? ''}:${l.warpOn ? l.warpMode ?? 'p' : ''}:${l.arcType ?? ''}:${l.type === 'text' ? `${l.font},${l.weight},${l.italic ? 1 : 0},${l.align},${l.boxWidth ? 1 : 0}` : ''}:${l.locked ? 'L' : ''}`).join(),
      S.nodeEdit, TextEdit.ta ? 'typing' : '', S.tool === 'node' ? [...S.selVerts].join() : '', S.pen ? 'pen' : '', tool?.barSig?.() ?? '', S.tool === 'builder' ? Builder.barSig() : ''].join('|');
  },
  build() {
    const host = $('#cb'); host.innerHTML = ''; this.updaters = [];
    if (Docs.home) return;
    if (S.mode === 'sheet') { host.append(h('span', { class: 'cb-label' }, 'Sprite sheet'), h('span', { class: 'cb-sep' }), SheetSplit.switcher()); return; }
    const Ls = selLayers(), L = selLayer();
    const label = S.tool === 'node' ? 'Nodes' : Ls.length === 1 && L ? kindName(L) : Ls.length ? `${Ls.length} Layers` : 'No Selection';
    host.append(h('span', { class: 'cb-label' }, label));
    const groups: BarGroups = [];
    const tool = (Tools as any)[S.tool];
    if (S.tool === 'select') groups.push(...selectControls(), ...textControls(false));
    else if (S.tool === 'text') groups.push(...(Ls.length && Ls.every((l) => l.type === 'text') ? textControls(true) : [[bar.word('Click for point text · drag for a text box (lines wrap) · click a text to edit it')]]));
    else if (S.tool === 'node') groups.push(...nodeControls());
    else if (SHAPE_TOOL()) groups.push(...shapeControls(), toolOptions());
    else if (S.tool === 'builder') groups.push(...Builder.bar());
    else if (tool?.bar) groups.push(...tool.bar());
    else if (S.tool === 'zoom' || S.tool === 'hand') groups.push([bar.btn('Fit', 'Zoom to fit (5)', () => View.fit()), bar.btn('100%', 'Actual pixels (1)', () => View.actual())]);
    for (const g of groups) {
      const els = g.filter(Boolean) as (Node | string)[];
      if (els.length) host.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, ...els));
    }
    if (S.tool === 'select' && !Ls.length) {
      host.append(h('span', { class: 'cb-sep' }),
        h('button', { class: 'btn sm cb-btn', title: 'Name, size, frame rate, length and background', onclick: () => runCmd('comp.settings') }, 'Composition settings'),
        h('button', { class: 'btn sm cb-btn', onclick: () => runCmd('edit.prefs') }, 'Preferences'));
    }
    for (const f of this.updaters) { try { f(); } catch (e) { console.error(e); } }
  },
  init() {
    // The wheel scrolls the bar sideways when it doesn't fit (a number box being edited steps instead).
    $('#cb').addEventListener('wheel', (e: WheelEvent) => {
      const el = e.currentTarget as HTMLElement;
      if (e.defaultPrevented || el.scrollWidth <= el.clientWidth) return;
      el.scrollLeft += e.deltaY || e.deltaX; e.preventDefault();
    }, { passive: false });
    this.refresh();
  },
};

/** Select: all / none, rotate 90°, flip, stacking order, then X / Y / W / H and rotation (VectorForge's order). */
function selectControls(): BarGroups {
  const Ls = selLayers(), out: BarGroups = [[
    bar.act('selectAll', 'Select all layers', () => runCmd('layer.selectAll')),
    bar.act('deselect', 'Deselect', () => { selectLayer(null); UI.refreshAll(); View.request(); }),
  ]];
  if (!Ls.length) return out;
  const off = !editable().length;
  out.push([
    bar.act('rotCCW', 'Rotate 90° counter-clockwise', () => rotate90(-90), { disabled: off }), bar.act('rotCW', 'Rotate 90° clockwise', () => rotate90(90), { disabled: off }),
    bar.act('flipH', 'Flip horizontal', () => flip(0), { disabled: off }), bar.act('flipV', 'Flip vertical', () => flip(1), { disabled: off }),
  ], [
    bar.act('raiseTop', 'Bring to front', () => stack(-1)), bar.act('raise', 'Bring forward', () => runCmd('layer.up')),
    bar.act('lower', 'Send backward', () => runCmd('layer.down')), bar.act('lowerBottom', 'Send to back', () => stack(1)),
  ]);
  if (!off && View.groupBox()) out.push(xform());
  return out;
}

function xform(): (Node | null)[] {
  const box = () => View.groupBox() ?? { x: 0, y: 0, w: 0, h: 0 };
  const move = (axis: 0 | 1, v: number, final: boolean) => {
    const b = box(), d = v - (axis ? b.y : b.x);
    place((a) => (axis ? [a[0], a[1] + d] : [a[0] + d, a[1]])); UI.live(); if (final) commit('Move');
  };
  const size = (axis: 0 | 1, v: number, final: boolean) => {
    const b = box(), cur = axis ? b.h : b.w;
    if (cur > 1e-6 && v > 0) {
      const f = v / cur, fx = !axis || ControlBar.link ? f : 1, fy = axis || ControlBar.link ? f : 1;
      place((a) => [b.x + (a[0] - b.x) * fx, b.y + (a[1] - b.y) * fy], (L, ev) => setValue(L, 'scale', [round2(ev.scale[0] * fx), round2(ev.scale[1] * fy)]));
      UI.live();
    }
    if (final) commit('Resize');
  };
  const link = h('button', { class: 'cb-act' + (ControlBar.link ? ' on' : ''), title: 'Constrain width and height proportions', html: icon(ControlBar.link ? 'link' : 'unlink', 14) }) as HTMLButtonElement;
  link.onclick = () => { ControlBar.link = !ControlBar.link; link.classList.toggle('on', ControlBar.link); link.innerHTML = icon(ControlBar.link ? 'link' : 'unlink', 14); };
  const out: (Node | null)[] = [
    bar.num({ label: 'X', title: 'X of the selection’s left edge', get: () => box().x, set: (v, f) => move(0, v, f) }),
    bar.num({ label: 'Y', title: 'Y of the selection’s top edge', get: () => box().y, set: (v, f) => move(1, v, f) }),
    bar.num({ label: 'W', title: 'Width', min: 0.1, get: () => box().w, set: (v, f) => size(0, v, f) }),
    link,
    bar.num({ label: 'H', title: 'Height', min: 0.1, get: () => box().h, set: (v, f) => size(1, v, f) }),
  ];
  const Ls = selLayers(), L = Ls[0];
  if (Ls.length === 1) {
    const rot = () => evalProp(L, 'rotation', S.t) as number;
    out.push(bar.num({ icon: 'rotateT', title: 'Rotation (full turns count: 450° is one turn and 90°)', suffix: '°', width: 90, get: rot, set: (v, f) => { setValue(L, 'rotation', round2(v)); UI.live(); if (f) commit('Rotate'); } }));
    // Past a full turn, say it in turns too (Illustrator-clear rotation data).
    const turns = bar.word('');
    ControlBar.updaters.push(() => { const r = rot(), n = Math.trunc(r / 360); turns.textContent = n ? `${n}× ${r - n * 360 >= 0 ? '+' : '−'}${Math.round(Math.abs(r - n * 360) * 10) / 10}°` : ''; turns.style.display = n ? '' : 'none'; });
    out.push(turns);
  }
  return out;
}

/** The selected text's font and settings: all of them with the Type tool, the essentials with the Select tool. */
function textControls(full: boolean): BarGroups {
  const Ls = selLayers(), L = selLayer();
  if (!L || !Ls.length || !Ls.every((l) => l.type === 'text' && !l.locked)) return [];
  const one = <T>(f: (l: any) => T): T | null => (new Set(Ls.map(f)).size > 1 ? null : f(L));
  const done = (label: string) => { commit(label); UI.refreshProps(); TextEdit.position(); View.request(); ControlBar.refresh(); };
  const all = (label: string, f: (l: any) => void) => { for (const l of Ls) f(l); done(label); };
  const fam = fontField({ get: () => one((l) => l.font || SYSTEM_UI), set: (v) => all('Font', (l) => { l.font = v; FontList.fitWeight(l); }), width: 168 });
  ControlBar.updaters.push(() => fam.sync());
  const weights: [string, string][] = FontList.weightChoices(Ls).map(([w, name]) => [String(w), name]);
  const weight = dd(weights, String(L.weight || 700), (v: string) => all('Font weight', (l) => { l.weight = +v; }), { title: 'Font weight', style: 'width:104px' }) as unknown as Node;
  const size = bar.num({ label: 'Size', title: 'Font size', min: 1, suffix: 'px', width: 92, get: () => evalProp(L, 'fontSize', S.t), set: (v, f) => { for (const l of Ls) setValue(l, 'fontSize', Math.max(1, v)); UI.live(); TextEdit.position(); if (f) commit('Font size'); } });
  const first: Node[] = [fam.el, weight, size];
  const letters = LetterStyle.controls(Ls, 'cb-act');
  ControlBar.updaters.push(letters.sync);
  // While typing, the letter styles are there whichever tool started it.
  if (!full) return TextEdit.ta ? [first, letters.els] : [first];
  const align = L.align || 'center';
  return [
    first,
    letters.els,
    (['left', 'center', 'right'] as const).map((a) => bar.act(a === 'left' ? 'alignL' : a === 'center' ? 'alignHC' : 'alignR', `Align ${a}`, () => all('Align', (l) => { l.align = a; }), { on: align === a })),
    [bar.num({ label: '↔', title: 'Tracking', width: 70, step: 0.5, get: () => evalProp(L, 'tracking', S.t), set: (v, f) => { for (const l of Ls) setValue(l, 'tracking', v); UI.live(); TextEdit.position(); if (f) commit('Tracking'); } })],
    L.boxWidth && Ls.length === 1 ? [bar.btn('Point text', 'Stop wrapping: lines break only where you press Enter', () => { pointText(L); UI.live(); View.request(); ControlBar.rebuild(); })] : [],
  ];
}

/** Node tool (Inkscape's node toolbar, as VectorForge lays it out). */
function nodeControls(): BarGroups {
  const L = selLayer();
  if (!L) return [];
  // A live shape's own settings, and the way to get its nodes.
  if (L.type === 'shape') return [...shapeControls(), [bar.act('toPath', 'Object to Path', () => runCmd('layer.toPath'))]];
  if (L.type !== 'path') return [];
  return NodeBar.groups(L);
}

/** The selected live shape's settings (any shape tool, as in VectorForge). */
function shapeControls(): BarGroups {
  const L = selLayer();
  if (selLayers().length !== 1 || !L || L.type !== 'shape' || L.locked) return [];
  const names = (KIND_PROPS[L.kind] || []).filter((n) => n !== 'cornerR');
  const out: BarGroups = [];
  const val = (n: string) => evalProp(L, n, S.t);
  const put = (n: string, v: any, final: boolean, label = PD[n].label) => { setValue(L, n, v); UI.live(); if (final) commit(label); };
  const settings: Node[] = [];
  const corners = roundable(L.kind) || L.kind === 'rect';
  for (const n of names) {
    const d = PD[n];
    if (n === 'size') {
      out.push((['W', 'H'] as const).map((t, i) => bar.num({ label: t, title: i ? 'Height' : 'Width', min: 0, get: () => val('size')[i], set: (v, f) => { const s = deep(val('size')); s[i] = Math.max(0, v); put('size', s, f, 'Size'); } })));
      continue;
    }
    if (d.type !== 'num' || (corners && n === 'radius')) continue;
    settings.push(bar.word(d.label), bar.num({ title: d.tip || d.label, min: d.min ?? undefined, max: d.max ?? undefined, integer: !!d.int, suffix: d.unit, step: d.step, width: 66, get: () => val(n), set: (v, f) => put(n, v, f) }));
  }
  if (settings.length) out.push(settings);
  if (L.kind === 'ellipse') out.push([
    dd(Object.entries(ARC_TYPES), L.arcType || 'slice', (v: string) => { L.arcType = v; commit('Arc type'); UI.live(); ControlBar.rebuild(); View.request(); }, { title: 'How a pie or arc closes', style: 'width:112px' }) as unknown as Node,
    bar.btn('Whole', 'A whole ellipse again (arc start and end at 0°)', () => { put('arcStart', 0, false); put('arcEnd', 0, true, 'Whole ellipse'); }),
  ]);
  if (corners && (L.kind === 'rect' || BOX_SHAPES[L.kind])) out.push(cornerControls(L));
  return out;
}

/** All corners at once, each corner of a rectangle, and Not rounded (VectorForge's rectangle bar). */
function cornerControls(L: any): Node[] {
  const all = (v: number, f: boolean) => { setValue(L, 'radius', Math.max(0, v)); if ((evalProp(L, 'cornerR', S.t) || []).length) setValue(L, 'cornerR', []); UI.live(); if (f) commit('Corner radius'); };
  const out: Node[] = [bar.num({ icon: 'roundrect', title: 'Corner radius (all corners)', min: 0, width: 72, get: () => evalProp(L, 'radius', S.t), set: all })];
  if (L.kind === 'rect' && cornerCount(L, evalLayer(L, S.t)) === 4) {
    const names = ['Top left', 'Top right', 'Bottom right', 'Bottom left'];
    names.forEach((t, i) => out.push(bar.num({ icon: 'cornerTL', iconRotate: i * 90, title: `${t} corner radius`, min: 0, width: 62, get: () => cornerRadius(L, evalLayer(L, S.t), i), set: (v, f) => { setCornerRadius(L, i, v, false); UI.live(); if (f) commit('Corner radius'); } })));
  }
  out.push(bar.act('sharpCorners', 'Not rounded: make every corner sharp', () => { all(0, true); }));
  return out;
}

/** What the next shape gets (VectorForge's "Tool:" options). */
function toolOptions(): (Node | null)[] {
  if (S.shapeKind === 'polygon') return [bar.word('Polygon:'), bar.word('Sides'), bar.num({ title: 'Sides of the next polygon (↑ / ↓ while drawing)', integer: true, min: 3, max: 64, reset: 5, width: 60, get: () => S.polySides, set: (v) => { S.polySides = v; View.request(); } })];
  if (S.shapeKind === 'star') return [bar.word('Star:'), bar.word('Points'), bar.num({ title: 'Points of the next star (↑ / ↓ while drawing)', integer: true, min: 3, max: 64, reset: 5, width: 60, get: () => S.starPoints, set: (v) => { S.starPoints = v; View.request(); } })];
  if (['rect', 'ellipse', 'spiral'].includes(S.shapeKind)) return [];
  const kinds = Object.entries(SHAPE_KINDS).filter(([k]) => !['rect', 'ellipse', 'polygon', 'star', 'spiral'].includes(k)) as [string, string][];
  return [bar.word('Shape:'), dd(kinds, S.shapeKind, (k: string) => pickShapeKind(k), { title: 'The shape to draw', style: 'width:150px' }) as unknown as Node];
}

/** Pencil smoothness (shared with Preferences). */
export function pencilOptions(): Node[] {
  return [bar.word('Pencil:'), bar.word('Smoothness'), bar.num({ title: 'How much the freehand line is smoothed', integer: true, min: 0, max: 100, suffix: '%', reset: 50, width: 80, get: () => Prefs.pencilSmoothness ?? 50, set: (v, f) => { Prefs.pencilSmoothness = v; if (f) savePrefs(); } })];
}

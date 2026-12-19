import { GRID_TYPES, fullGrid, type GridType } from '@forge/drawing/grid';
import type { DocGrid } from '@forge/drawing/model/types';
import { docGrid, patchGrid } from '../core/docgrid';
import { presetGrid, setActivePlane, toggleGrid } from '../core/tools/perspgrid-tool';
import { planeName, setGrid } from '../core/perspgrid';
import { shapeFields, shapePicker } from './shapefields';
import { selectedShapes } from '../core/tools/shapes-tool';
import { GRADIENT_KINDS, isPointKind, kindOf, type GradKind } from '@forge/drawing/paint/gradx';
import { convertGradient } from '@forge/drawing/paint/gradconvert';
import { slotName, slotPaint, slotPatch } from '../core/paint/paintslot';
import { deg360 } from '@forge/drawing/units';
import { TOOL_OPTION_DEFAULTS as D, type Editor, type ToolId } from '../core/editor';
import type { Paint, StarNode, VNode } from '@forge/drawing/model/types';
import type { DirectTool, NodeAction } from '../core/tools/direct-tool';
import type { ArtboardTool } from '../core/tools/artboard-tool';
import type { SpiralTool } from '../core/tools/draw-tools';
import { liveSpiral } from '@forge/drawing/geometry/spiral';
import { allArtboards, artboardById, renameArtboard, setArtboardRect } from '../core/artboards';
import { Dropdown } from '@forge/controls/dropdown';
import type { Store } from '@forge/drawing/model/store';
import { localBounds, selectionBounds, worldBounds } from '@forge/drawing/geometry/compute';
import { topLevelSelection, translateWorld } from '@forge/drawing/commands';
import { invert, multiply, scale } from '@forge/drawing/math/matrix';
import { scaleNodes, type ScaleRules } from '../core/scale';
import { ANGLE_STEPS, SNAP_DEFAULTS, type SnapSettings } from '../core/snapping/snapper';
import { h, svgIcon } from './dom';
import { NumberBox } from '@forge/controls/numbox';
import { colorHost } from './components/painthost';
import { ICONS, type IconName } from './icons';
import { TOOL_META } from './toolbox';
import { TWEAK_MODES } from '../core/tools/ink-tools';
import type { MeshTool } from '../core/tools/mesh-tool';
import { gradientStopAction, type EyedropperTool, type GradStopAction, type MeasureTool } from '../core/tools/util-tools';
import { clearMeasures, setMeasureGuides } from '../core/measures';
import type { WidthTool } from '../core/tools/width-tool';
import type { BlendTool } from '../core/tools/blend-tool';
import { BUILDER_DEFAULTS, type BuilderOptions, type ShapeBuilderTool } from '../core/tools/shape-builder';
import type { SymmetryTool } from '../core/tools/symmetry-tool';
import type { SymmetryMode } from '../core/symmetry';
import { WIDTH_PRESETS } from '@forge/drawing/geometry/width';
import { expandBlend, makeBlend, rebuildBlend, releaseBlend } from '../core/blend';
import type { IntertwineTool } from '../core/tools/intertwine-tool';
import { releaseIntertwine, selectedIntertwine } from '../core/intertwine';
import { LIQUIFY_NAMES, type LiquifyKind, type LiquifyTool } from '../core/tools/liquify';
import { pickScreenColor } from './components/screenpicker';
import { WARP_STYLES, type EnvelopeWarpTool, type WarpStyle } from '../core/tools/envelope-warp';
import type { PerspectiveWarpTool } from '../core/tools/perspective-warp';
import { PREFS, onPrefs, setPrefs } from './prefs';
import { Panel, r2 } from './widgets';


/** Width/height of the selection as the control bar and Properties show them (local size for one object). */
export function selectionSize(s: Store, ids: string[], axis: 'w' | 'h') {
  if (ids.length === 1) {
    const n = s.get(ids[0])!, b = localBounds(s, n.id);
    return b ? (axis === 'w' ? b.w * Math.abs(n.transform.scaleX) : b.h * Math.abs(n.transform.scaleY)) : 0;
  }
  const b = selectionBounds(s, ids);
  return b ? (axis === 'w' ? b.w : b.h) : 0;
}
/** Resize the selection to a width or height, keeping its top-left corner (and proportions when linked). */
export function resizeSelection(s: Store, ids: string[], axis: 'w' | 'h', v: number, linked: boolean, rules: ScaleRules = { stroke: false, corners: false }) {
  if (v <= 0) return;
  const before = selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 }, ratio = v / (selectionSize(s, ids, axis) || 1);
  const rx = axis === 'w' || linked ? ratio : 1, ry = axis === 'h' || linked ? ratio : 1;
  const single = ids.length === 1;
  for (const id of ids) {
    const b0 = worldBounds(s, id), W = s.worldMatrix(id);
    // Along the object's own axes, so a turned object isn't skewed.
    scaleNodes(s, [id], multiply(W, multiply(scale(rx, ry), invert(W))), rules);
    const b1 = worldBounds(s, id);
    if (b0 && b1) translateWorld(s, id, (single ? before.x : before.x + (b0.x - before.x) * rx) - b1.x, (single ? before.y : before.y + (b0.y - before.y) * ry) - b1.y);
  }
  s.emit('change');
}

/** The Commands bar's two resize toggles. */
export const scaleRules = (ed: Editor): ScaleRules => ({ stroke: ed.options.scaleStroke, corners: ed.options.scaleCorners });

/** Load the saved snapping options into the editor. */
export function loadSnapPrefs(ed: Editor) { ed.snapper.settings = { ...SNAP_DEFAULTS, ...(PREFS.snap ?? {}) }; }
export function saveSnap(ed: Editor) { setPrefs({ snap: { ...ed.snapper.settings } }); }

/**
 * Control bar (Illustrator's strip under the menus): Inkscape's snapping magnet first, then what's selected,
 * fill and stroke swatches, stroke weight, opacity, the active shape's own settings and X / Y / W / H. With nothing
 * selected it shows the active tool's options and Document Setup / Preferences, like Illustrator.
 */
export class ControlBar extends Panel {
  onOpenPanel: (id: string) => void = () => {};
  onDocSetup: () => void = () => {};
  onPrefs: () => void = () => {};
  private linked = false;
  private pop: HTMLElement | null = null;

  constructor(ed: Editor) {
    super(ed, 'controlbar');
    ed.hooks.toolOptionsChanged = () => this.schedule();
    const sb = ed.tools.get('builder') as ShapeBuilderTool | undefined;
    if (sb) {
      Object.assign(sb.opts, PREFS.builder ?? {}); sb.onChange = () => this.schedule();
      // Preferences › Editing › Shape Builder changes the same stored options.
      onPrefs((c) => { if (c.builder) { Object.assign(sb.opts, c.builder); this.schedule(); } });
    }
    document.addEventListener('pointerdown', (e) => { if (this.pop && !this.pop.contains(e.target as Node) && !(e.target as HTMLElement).closest('.cb-pop-btn')) this.closePop(); }, true);
    this.rebuild();
  }

  /** The app's commands (set by the app), so the tool controls can run menu actions. */
  keys: { run(id: string): void; label(id: string): string; actions: Map<string, { label: string; enabled?: () => boolean }> } | null = null;

  /**
   * Inkscape's tool controls bar: every tool shows its own actions and settings here. Fill, stroke and opacity live
   * in the fill & stroke editor under the tools, the Properties panel and the contextual task bar, not here.
   */
  build() {
    const ed = this.ed, s = ed.store, ids = topLevelSelection(s);
    const tool = ed.tool?.id as ToolId | undefined;
    const label = tool === 'direct' ? 'Nodes' : ids.length === 1 ? kindName(s.get(ids[0])!) : ids.length ? `${ids.length} Objects` : 'No Selection';
    this.el.append(h('span', { class: 'cb-label' }, label));
    const single = ids.length === 1 ? s.get(ids[0])! : null;
    const groups: HTMLElement[][] = [];
    switch (tool) {
      case 'select': groups.push(...this.selectControls(ids, single)); break;
      case 'direct': groups.push(...this.nodeControls()); break;
      case 'rect': case 'roundrect': groups.push(...this.rectControls(single)); break;
      case 'star': case 'polygon': groups.push(...this.starControls(single)); break;
      case 'shapes': groups.push(this.shapeControls()); break;
      case 'gradient': groups.push(this.gradientControls()); break;
      case 'artboard': groups.push(...this.artboardControls()); break;
      default: break;
    }
    const opts = tool === 'direct' ? [] : this.toolOptions(tool);
    if (opts.length) groups.push(opts);
    for (const g of groups.filter((x) => x.length)) this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, ...g));
    if (!ids.length && tool === 'select') {
      this.el.append(h('span', { class: 'cb-sep' }),
        h('button', { class: 'btn small cb-btn', onclick: () => this.onDocSetup() }, 'Document Setup'),
        h('button', { class: 'btn small cb-btn', onclick: () => this.onPrefs() }, 'Preferences'));
    }
  }

  // ───────────── tool controls ─────────────
  /** A square action button; `on` marks a toggle that is on. */
  private act(icon: IconName, title: string, run: () => void, o: { on?: boolean; disabled?: boolean } = {}) {
    const b = h('button', { class: `icon-btn cb-act${o.on ? ' active' : ''}${o.disabled ? ' disabled' : ''}`, title }, svgIcon(ICONS[icon], 16));
    b.onclick = () => { if (!b.classList.contains('disabled')) run(); };
    return b;
  }
  /** A menu command as a button (its label and shortcut in the tooltip). */
  private cmd(id: string, icon: IconName, label?: string) {
    const k = this.keys, a = k?.actions.get(id);
    const key = k?.label(id);
    return this.act(icon, `${label ?? a?.label ?? id}${key ? ` (${key})` : ''}`, () => { k?.run(id); this.schedule(); }, { disabled: !!a?.enabled && !a.enabled() });
  }
  private xform(ids: string[], single: VNode | null) {
    const s = this.ed.store;
    const wb = () => selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
    const move = (axis: 'x' | 'y', v: number, f: boolean) => { const b = wb(), d = v - (axis === 'x' ? b.x : b.y); for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0); s.emit('change'); if (f) s.commit('Move'); };
    const link = h('button', { class: `icon-btn small cb-link${this.linked ? ' active' : ''}`, title: 'Constrain width and height proportions' }, svgIcon(this.linked ? ICONS.link : ICONS.unlink, 14));
    link.onclick = () => { this.linked = !this.linked; link.classList.toggle('active', this.linked); link.replaceChildren(svgIcon(this.linked ? ICONS.link : ICONS.unlink, 14)); };
    const size = (axis: 'w' | 'h') => this.unum(axis === 'w' ? 'W' : 'H', () => selectionSize(s, ids, axis), (v, f) => { resizeSelection(s, ids, axis, v, this.linked, scaleRules(this.ed)); if (f) s.commit('Resize'); }, { min: 0.01, prop: axis });
    return [this.unum('X', () => wb().x, (v, f) => move('x', v, f), { prop: 'x' }), this.unum('Y', () => wb().y, (v, f) => move('y', v, f), { prop: 'y' }),
      size('w'), link, size('h'), this.unitSelect(),
      ...(single ? [this.num('', () => r2(deg360(single.transform.rotation)), (v, f) => { s.update(single.id, { transform: { rotation: deg360(v) } }); if (f) s.commit('Rotate'); }, { suffix: '°', title: 'Rotation (0–360°)', icon: 'rotateT', prop: 'rotation', width: 84 })] : [])];
  }

  /** Selector (Inkscape's): select all / none, rotate 90°, flip, z-order, then X / Y / W / H and rotation. */
  private selectControls(ids: string[], single: VNode | null): HTMLElement[][] {
    const out: HTMLElement[][] = [[this.cmd('select.all', 'selectAll'), this.cmd('select.none', 'deselect')]];
    if (!ids.length) return out;
    out.push([this.cmd('object.rot90CCW', 'rotCCW', 'Rotate 90° counter-clockwise'), this.cmd('object.rot90CW', 'rotCW', 'Rotate 90° clockwise'), this.cmd('object.flipH', 'flipH'), this.cmd('object.flipV', 'flipV')]);
    out.push([this.cmd('object.top', 'raiseTop', 'Raise to top'), this.cmd('object.raise', 'raise', 'Raise one step'), this.cmd('object.lower', 'lower', 'Lower one step'), this.cmd('object.bottom', 'lowerBottom', 'Lower to bottom')]);
    out.push(this.xform(ids, single));
    return out;
  }

  /** Node tool (Inkscape's node toolbar): insert / delete, join / break, segments, node types, X / Y, toggles. */
  private nodeControls(): HTMLElement[][] {
    const ed = this.ed, t = ed.tools.get('direct') as DirectTool | undefined;
    if (!t) return [];
    const run = (k: NodeAction) => () => { t.nodeAction(k); this.refresh(); };
    const n = t.sel.size;
    const o = ed.options;
    const xy = (axis: 'x' | 'y') => this.unum(axis.toUpperCase(), () => t.nodeCenter()?.[axis] ?? 0, (v, f) => t.moveNodesTo(axis, v, f), { prop: null, title: `${axis.toUpperCase()} of the selected nodes (their middle)` });
    const xyEls = [xy('x'), xy('y')];
    for (const el of xyEls) el.classList.toggle('disabled', !n);
    return [
      [this.act('nodeInsert', 'Insert new nodes into the selected segments (Ins); old and new stay selected, so press again for more', run('insert'), { disabled: n < 2 }),
        this.act('nodeDelete', 'Delete the selected nodes (Del)', run('delete'), { disabled: !n })],
      [this.act('nodeJoin', 'Join selected nodes (Shift+J): two end nodes become one; neighboring nodes merge into one', run('join'), { disabled: n < 2 }),
        this.act('nodeBreak', 'Break the path at the selected nodes (Shift+B)', run('break'), { disabled: !n })],
      [this.act('nodeJoinSeg', 'Join the selected end nodes with a new segment (Alt+J)', run('joinSeg'), { disabled: n !== 2 }),
        this.act('nodeDelSeg', 'Delete the segment between two selected nodes (Alt+B)', run('delSeg'), { disabled: n < 2 })],
      [this.act('nodeCusp', 'Make the selected nodes corners (Shift+C)', run('cusp'), { disabled: !n }),
        this.act('nodeSmooth', 'Make the selected nodes smooth (Shift+S)', run('smooth'), { disabled: !n }),
        this.act('nodeSymmetric', 'Make the selected nodes symmetric (Shift+Y)', run('symmetric'), { disabled: !n }),
        this.act('nodeAuto', 'Make the selected nodes auto-smooth (Shift+A)', run('auto'), { disabled: !n })],
      [this.act('segLine', 'Make the selected segments straight lines (Shift+L)', run('line'), { disabled: n < 2 }),
        this.act('segCurve', 'Make the selected segments curves (Shift+U)', run('curve'), { disabled: n < 2 })],
      [this.cmd('path.toPath', 'toPath', 'Object to Path'), this.cmd('path.strokeToPath', 'strokeToPath', 'Stroke to Path')],
      xyEls,
      [this.act('nodeXfHandles', 'Show transform handles around the selected nodes', () => { o.nodeHandles = !o.nodeHandles; ed.requestRender(); this.schedule(); }, { on: o.nodeHandles }),
        this.act('nodeBezier', 'Show the Bézier handles of the selected nodes', () => { o.nodeShowHandles = !o.nodeShowHandles; ed.requestRender(); this.schedule(); }, { on: o.nodeShowHandles })],
    ];
  }
  /** Node selection changed: the buttons and X / Y follow it. */
  nodeSelectionChanged() { if (this.ed.tool?.id === 'direct') this.schedule(); }

  /** Rectangle tools (Inkscape's): the selected rectangle's W / H and corner radii, and Not rounded. */
  private rectControls(single: VNode | null): HTMLElement[][] {
    const s = this.ed.store;
    if (single?.type !== 'rect') return [];
    const r = () => (s.get(single.id) as Extract<VNode, { type: 'rect' }>);
    const setR = (i: number | null, v: number, f: boolean) => { const rad = [...r().radius] as [number, number, number, number]; if (i === null) rad.fill(Math.max(0, v)); else rad[i] = Math.max(0, v); s.update(single.id, { radius: rad } as Partial<VNode>); if (f) s.commit('Corners'); };
    const corner = (i: number, t: string) => this.num('', () => r().radius[i], (v, f) => setR(i, v, f), { min: 0, title: `${t} corner radius`, icon: 'cornerTL', iconRotate: i * 90, prop: (['radiusTL', 'radiusTR', 'radiusBR', 'radiusBL'] as const)[i], width: 62 });
    return [
      [this.unum('W', () => r().w * Math.abs(r().transform.scaleX), (v, f) => { resizeSelection(s, [single.id], 'w', v, false, scaleRules(this.ed)); if (f) s.commit('Resize'); }, { min: 0.01, prop: 'w' }),
        this.unum('H', () => r().h * Math.abs(r().transform.scaleY), (v, f) => { resizeSelection(s, [single.id], 'h', v, false, scaleRules(this.ed)); if (f) s.commit('Resize'); }, { min: 0.01, prop: 'h' })],
      [this.num('', () => r().radius[0], (v, f) => setR(null, v, f), { min: 0, title: 'Corner radius (all corners)', icon: 'roundrect', prop: 'radius', width: 70 }),
        corner(0, 'Top left'), corner(1, 'Top right'), corner(2, 'Bottom right'), corner(3, 'Bottom left'),
        this.act('sharpCorners', 'Not rounded: make every corner sharp', () => setR(null, 0, true))],
    ];
  }

  /** Shapes tool: the shape picker and its settings (of the selected live shapes, else of the next one drawn). */
  private shapeControls(): HTMLElement[] {
    const ed = this.ed, ids = () => selectedShapes(ed);
    return [shapePicker(ed, ids, () => this.schedule()), ...shapeFields(this, ed, ids, true)];
  }

  /** Star and polygon tools: the selected shape's points / sides and corner rounding. */
  private starControls(single: VNode | null): HTMLElement[][] {
    const s = this.ed.store;
    if (single?.type !== 'star') return [];
    return [[
      this.num('', () => (s.get(single.id) as StarNode).points, (v, f) => { s.update(single.id, { points: Math.max(3, Math.round(v)) } as Partial<VNode>); if (f) s.commit('Points'); }, { min: 3, max: 200, title: (single as StarNode).star ? 'Points' : 'Sides', icon: (single as StarNode).star ? 'star' : 'polygon', prop: 'points', width: 60, integer: true }),
      this.num('', () => (s.get(single.id) as StarNode).corner, (v, f) => { s.update(single.id, { corner: Math.max(0, v) } as Partial<VNode>); if (f) s.commit('Corners'); }, { min: 0, title: 'Corner radius', icon: 'roundrect', prop: 'radius', width: 70 }),
    ]];
  }

  /** Artboard tool: the picked artboard's name, X / Y / W / H, New, Duplicate, Delete, Move artwork, Fit. */
  private artboardControls(): HTMLElement[][] {
    const ed = this.ed, s = ed.store, t = ed.tools.get('artboard') as ArtboardTool | undefined;
    if (!t) return [];
    if (!allArtboards(s.doc).length) return [[h('span', { class: 'cb-hint' }, 'No artboards: drag on the canvas to make one'), this.act('plus', 'New artboard (the size of the page that was)', () => t.addNew())]];
    const ab = () => artboardById(s.doc, t.picked) ?? allArtboards(s.doc)[0];
    const name = h('input', { type: 'text', class: 'cb-abname', value: ab().name, spellcheck: 'false', title: 'Artboard name' });
    name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); };
    name.onchange = () => { renameArtboard(s, ab().id, name.value.trim() || ab().name); s.commit('Rename artboard'); };
    const set = (k: 'x' | 'y' | 'w' | 'h', v: number, f: boolean) => {
      const a = ab(), r = { x: a.x, y: a.y, w: a.w, h: a.h, [k]: k === 'w' || k === 'h' ? Math.max(1, v) : v };
      const shift = setArtboardRect(s, a.id, r, t.moveArt && (k === 'x' || k === 'y'));
      if (shift.x || shift.y) { ed.viewport.panX += shift.x * ed.viewport.zoom; ed.viewport.panY += shift.y * ed.viewport.zoom; }
      ed.requestRender();
      if (f) s.commit('Artboard');
    };
    const all = allArtboards(s.doc);
    const pick = new Dropdown({ options: all.map((a, i) => ({ value: a.id, label: `${String(i + 1).padStart(2, '0')} - ${a.name}` })), value: ab().id, editable: false, cls: 'cb-abpick', title: 'Pick an artboard', onChange: (v) => { t.picked = v; const a = ab(); ed.viewport.fit(a); ed.store.emit('view'); this.schedule(); ed.requestRender(); } });
    return [
      [pick.el, name],
      [this.unum('X', () => ab().x, (v, f) => set('x', v, f), { prop: null }), this.unum('Y', () => ab().y, (v, f) => set('y', v, f), { prop: null }),
        this.unum('W', () => ab().w, (v, f) => set('w', v, f), { min: 1, prop: null }), this.unum('H', () => ab().h, (v, f) => set('h', v, f), { min: 1, prop: null }), this.unitSelect()],
      [this.act('plus', 'New artboard (the picked one’s size, beside the others)', () => t.addNew()),
        this.act('duplicate', 'Duplicate the artboard and its artwork (Ctrl+D)', () => t.duplicate()),
        this.act('trash', 'Delete the artboard (Del); delete them all and the canvas has no page', () => t.remove()),
        this.act('zoomPage', 'Fit the artboard in the window', () => { ed.viewport.fit(ab()); ed.store.emit('view'); ed.requestRender(); })],
      [this.check('Move artwork', () => t.moveArt, (v) => { t.moveArt = v; }, 'Artwork on an artboard moves (and is copied) with it')],
    ];
  }

  /** Gradient tool: make the selection's gradient linear or radial, or turn it around. */
  private gradientControls(): HTMLElement[] {
    const ed = this.ed, s = ed.store, which = () => ed.paintTarget;
    // The picked fill / stroke row (Appearance), else the main one.
    const pOf = (id: string): Paint | undefined => { const st = s.get(id)?.style; return st ? slotPaint(st, which(), ed.paintIndex) : undefined; };
    const put = (id: string, p: Paint) => s.update(id, { style: slotPatch(s.get(id)!.style, which(), ed.paintIndex, p) }, true);
    const isGrad = (p?: Paint) => p?.type === 'linear' || p?.type === 'radial' || (p?.type === 'mesh' && which() === 'fill');
    const targets = () => topLevelSelection(s).filter((id) => isGrad(pOf(id)));
    const first = (() => { const id = targets()[0]; return id ? pOf(id)! : null; })();
    const kind = first ? kindOf(first) : null;
    const convert = (to: string) => {
      for (const id of targets()) {
        const n = s.get(id)!, b = localBounds(s, id) ?? { x: 0, y: 0, w: 1, h: 1 };
        if (to === 'mesh' && (which() !== 'fill' || ed.paintIndex >= 0)) continue;
        put(id, convertGradient(pOf(id) ?? n.style[which()], to as GradKind | 'radial' | 'mesh', b));
      }
      ed.gradStop = 0; ed.gradLayer = 0;
      s.emit('change'); s.commit('Gradient type'); this.schedule();
    };
    const none = !targets().length;
    const typeSel = this.select('Type', GRADIENT_KINDS.filter((k) => k.id !== 'mesh' || (which() === 'fill' && ed.paintIndex < 0)).map((k) => [k.id, k.name] as [string, string]), () => kind ?? 'linear', (v) => convert(v), false, 128);
    if (none) typeSel.classList.add('disabled');
    if (first?.type === 'mesh') {
      // The mesh's own controls (the Mesh tool's, which this tool took over).
      const mt = ed.tools.get('mesh') as MeshTool | undefined, m = mt?.mesh();
      const pc = mt?.pointColor();
      return [typeSel,
        ...(mt && m ? [
          this.num('Rows', () => (mt.mesh()?.rows ?? 1) + 1, (v, f) => { if (f) mt.setGrid(v - 1, mt.mesh()?.cols ?? 1); }, { min: 2, max: 33, title: 'Mesh lines across', width: 76, integer: true }),
          this.num('Columns', () => (mt.mesh()?.cols ?? 1) + 1, (v, f) => { if (f) mt.setGrid(mt.mesh()?.rows ?? 1, v - 1); }, { min: 2, max: 33, title: 'Mesh lines down', width: 96, integer: true }),
          pc ? h('span', { class: 'cb-word' }, `Point${mt.picked.size > 1 ? `s (${mt.picked.size})` : ''}:`) : h('span', { class: 'cb-hint' }, 'Pick points to color them'),
          ...(pc ? [this.color(colorHost('Mesh point', () => mt.pointColor() ?? pc, (c, a, f) => mt.setPointColor(c, a, f), { ed }), { cls: 'cb-ci' })] : []),
          h('button', { class: 'btn small cb-btn', title: 'Back to a plain fill', onclick: () => mt.release() }, 'Remove mesh'),
          h('span', { class: 'cb-hint' }, 'Click inside: new row and column · drag points · Alt+click / Del: remove a line'),
        ] : [])];
    }
    if (first && isPointKind(first)) {
      const pts = first.pts ?? [], i = Math.min(ed.gradStop, pts.length - 1), q = pts[i];
      const setPt = (c: string, a: number, f: boolean) => { for (const id of targets()) { const g = pOf(id); if (g?.type === 'linear' && g.pts?.[i]) put(id, { ...g, pts: g.pts.map((x, j) => (j === i ? { ...x, color: c, alpha: a } : x)) }); } s.emit('change'); if (f) s.commit('Color point'); };
      return [typeSel,
        ...(q ? [h('span', { class: 'cb-word' }, `Point ${i + 1}:`), this.color(colorHost('Color point', () => { const g = targets()[0] ? pOf(targets()[0]) : null; return g?.type === 'linear' && g.pts?.[i] ? g.pts[i] : q; }, setPt, { ed }), { cls: 'cb-ci' })] : []),
        h('span', { class: 'cb-hint' }, 'Drag points · double-click inside: add a point · drag the ring: reach · Del: remove · swatches color the picked point'),
      ];
    }
    const n = (() => { const id = targets()[0]; const g = id ? pOf(id) : null; return g && (g.type === 'linear' || g.type === 'radial') ? g.stops.length : 0; })();
    const run = (a: GradStopAction) => () => { gradientStopAction(ed, a); this.schedule(); };
    return [
      h('span', { class: 'cb-word', title: 'The paint the gradient tool edits: click a row under Appearance (Properties) to pick another fill or stroke' }, `${slotName(which(), ed.paintIndex)}:`),
      typeSel,
      h('span', { class: 'cb-sep' }),
      this.act('plus', 'Add a stop in the widest gap', run('add'), { disabled: none }),
      this.act('minus', 'Remove the picked stop (Del)', run('remove'), { disabled: none || n <= 2 }),
      this.act('stopLeft', 'Move the picked stop’s color one place left', run('left'), { disabled: none }),
      this.act('stopRight', 'Move the picked stop’s color one place right', run('right'), { disabled: none }),
      this.act('reverse', 'Reverse the gradient’s direction', run('reverse'), { disabled: none }),
      this.act('distH', 'Distribute: spread the stops evenly along the line', run('distribute'), { disabled: none || n < 3 }),
      this.act('harmonize', 'Harmonize: blend the in-between stops’ colors evenly from the first to the last', run('harmonize'), { disabled: none || n < 3 }),
      h('span', { class: 'cb-hint' }, kind === 'diamond' ? 'Drag the side handle for its width · the ends set center and size' : kind === 'stacked' ? 'Grab another layer’s dashed line to edit that layer' : 'Drag across a shape to set a gradient · drag the line to move it · everything snaps (Alt: free)'),
    ];
  }


  // ───────────── snapping magnet ─────────────
  /** The snapping controls changed state (the copy on the Commands bar redraws). */
  onSnap: () => void = () => {};
  /** The magnet (snapping on / off) and its options drop-down, for the Commands bar. */
  snapControl() {
    const st = this.ed.snapper.settings;
    const mag = h('button', { class: `cb-magnet${st.enabled ? ' on' : ''}`, title: `Snapping ${st.enabled ? 'on' : 'off'} (%)` }, svgIcon(ICONS.magnet, 16));
    mag.onclick = () => { st.enabled = !st.enabled; saveSnap(this.ed); this.rebuild(); this.onSnap(); };
    const more = h('button', { class: 'cb-snapdrop cb-pop-btn', title: 'Snapping options' }, svgIcon(ICONS.chevronDown, 12));
    more.onclick = () => (this.pop?.classList.contains('snap-pop') ? this.closePop() : this.snapPopover(more));
    return h('div', { class: 'cb-split cb-snap' }, mag, more);
  }

  private snapPopover(anchor: HTMLElement) {
    const ed = this.ed, st = ed.snapper.settings;
    const row = (k: keyof SnapSettings, icon: IconName, label: string, hint: string) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = !!st[k];
      cb.onchange = () => { (st as unknown as Record<string, boolean>)[k] = cb.checked; saveSnap(ed); ed.requestRender(); };
      return h('label', { class: 'snap-row', title: hint }, cb, svgIcon(ICONS[icon], 16), h('span', {}, label));
    };
    const doc = () => ed.store.doc;
    const put = (p: Partial<DocGrid>) => { patchGrid(doc(), p); ed.store.emit('change'); ed.requestRender(); };
    const grid = new NumberBox({ title: 'Size of a grid cell (px)', get: () => docGrid(doc()).spacing, set: (v) => put({ spacing: Math.max(0.1, v || 10) }), min: 0.1, suffix: 'px', cls: 'snap-num', prop: null, width: 86, reset: () => fullGrid({}, PREFS.grid).spacing }).el;
    const gtype = new Dropdown({ options: GRID_TYPES.map(([value, label]) => ({ value, label })), value: docGrid(doc()).type, cls: 'snap-gtype', title: 'Kind of grid (its colors and the rest are in Properties with nothing selected)', listWidth: 200, onChange: (v) => put({ type: v as GridType }) }).el;
    const gshow = h('input', { type: 'checkbox', title: 'Show the grid (#)' });
    gshow.checked = !!doc().grid?.show;
    gshow.onchange = () => put({ show: gshow.checked });
    const tol = new NumberBox({ integer: true, title: 'Snap distance (screen px)', get: () => st.threshold, set: (v) => { st.threshold = Math.max(1, Math.min(30, v || 6)); saveSnap(ed); }, min: 1, max: 30, cls: 'snap-num', prop: null, width: 70, reset: SNAP_DEFAULTS.threshold }).el;
    const angle = h('select', { class: 'snap-gtype', title: 'Angle between construction guides' }, ...ANGLE_STEPS.map((a) => h('option', { value: String(a) }, `${a}°`)));
    angle.value = String(st.angleStep);
    angle.onchange = () => { st.angleStep = Number(angle.value) || 15; saveSnap(ed); };
    const master = h('input', { type: 'checkbox' });
    master.checked = st.enabled;
    master.onchange = () => { st.enabled = master.checked; saveSnap(ed); this.rebuild(); this.onSnap(); };
    const body = h('div', { class: 'cb-pop snap-pop' },
      h('label', { class: 'snap-row master' }, master, svgIcon(ICONS.magnet, 16), h('b', {}, 'Snapping')),
      h('div', { class: 'snap-head' }, 'Smart guides'),
      row('smart', 'snapSmart', 'Alignment guides', 'Edges and centers of other objects'),
      row('spacing', 'snapSpacing', 'Spacing guides', 'Equal gaps between neighbors, and gap labels'),
      h('div', { class: 'snap-head' }, 'Nodes'),
      row('point', 'snapNodes', 'Cusp nodes', 'Corners and sharp nodes, of what you move and of everything else'),
      row('smooth', 'snapSmooth', 'Smooth nodes', 'Nodes where the curve runs through smoothly'),
      row('midpoints', 'snapMid', 'Line midpoints', 'The middle of straight segments'),
      row('paths', 'snapPath', 'Paths', 'Anywhere along another object’s outline'),
      row('intersections', 'snapIntersection', 'Path intersections', 'Where two outlines cross'),
      h('div', { class: 'snap-head' }, 'Bounding boxes'),
      row('bboxCorners', 'snapBBox', 'Corners', 'Corners of the bounding boxes'),
      row('bboxMidpoints', 'snapBBoxMid', 'Edge midpoints', 'The middle of each side of the bounding boxes'),
      row('centers', 'snapCenter', 'Object centers', 'The centers of the bounding boxes'),
      row('shapeCenters', 'snapShapeCenter', 'Shape & rotation centers', 'The true center of ellipses, stars, polygons, spirals, rings and gears, and each object’s rotation center (◎)'),
      h('div', { class: 'snap-head' }, 'Page & guides'),
      row('guides', 'guides', 'Ruler guides', 'Guides dragged from the rulers (also shows them)'),
      row('artboard', 'snapArtboard', 'Artboard', 'Edges, corners and center of the artboard'),
      h('div', { class: 'snap-line' }, row('grid', 'snapGrid', 'Grid', 'Snap to the grid while it shows'), grid),
      h('div', { class: 'snap-line snap-sub' }, gtype, h('label', { class: 'check' }, gshow, h('span', {}, 'Show'))),
      row('pixel', 'snapPixel', 'Pixel', 'Whole pixels when nothing else snaps'),
      h('div', { class: 'snap-head' }, 'Handles & dragged points'),
      row('handles', 'snapHandles', 'Handles', 'Gradient ends, mesh points, Bézier handles, warp points and other on-canvas handles snap like nodes'),
      h('div', { class: 'snap-line' }, row('angles', 'snapAngle', 'Construction guides', 'A dragged point lands on rays at fixed angles through the point it leaves from , and slides along them to edges and guides'), angle),
      row('perpendicular', 'snapPerp', 'Perpendicular & tangent', 'A line from its start lands square to a path, or just grazing a curve'),
      row('stops', 'snapStops', 'Gradient stops', 'Stops snap to the other stops, the quarters of the line and halfway between two stops'),
      row('pivot', 'rotateT', 'Rotation center', 'The ◎ rotation center snaps to the box’s corners, edge midpoints and center and to the objects’ nodes, and glides along their outlines and the box’s edges'),
      row('measures', 'snapMeasure', 'Measurements', 'Ends, middles and lines of kept measurements'),
      h('div', { class: 'snap-line' }, h('span', { class: 'snap-tol' }, 'Snap distance'), tol, h('span', { class: 'hint' }, 'px')),
      h('p', { class: 'hint' }, 'Hold Alt while dragging to ignore snapping.'));
    this.openPop(anchor, body);
  }

  private openPop(anchor: HTMLElement, body: HTMLElement) {
    this.closePop();
    const r = anchor.getBoundingClientRect();
    body.style.left = `${Math.max(4, Math.min(r.left - 6, window.innerWidth - (body.classList.contains('snap-pop') ? 250 : 280)))}px`;
    body.style.top = `${r.bottom + 4}px`;
    body.addEventListener('keydown', (e) => e.stopPropagation());
    document.body.append(body);
    this.pop = body;
  }
  private closePop() { this.pop?.remove(); this.pop = null; }

  private toolOptions(tool?: ToolId): HTMLElement[] {
    const o = this.ed.options, upd = () => this.ed.hooks.toolOptionsChanged?.();
    const name = tool ? h('span', { class: 'cb-word' }, `${TOOL_META[tool].name}:`) : null;
    const wrap = (els: HTMLElement[]) => (els.length && name ? [name, ...els] : els);
    switch (tool) {
      case 'pencil': return wrap([this.slider('Smoothness', () => o.pencilSmooth, (v) => { o.pencilSmooth = v; }, 0, 100, 1, '%', { integer: true })]);
      case 'polygon': return wrap([this.num('Sides', () => o.polygonSides, (v) => { o.polygonSides = Math.max(3, Math.round(v)); upd(); }, { min: 3, title: 'Sides (↑/↓ while drawing)', reset: D.polygonSides, integer: true })]);
      case 'star': return wrap([this.num('Points', () => o.starPoints, (v) => { o.starPoints = Math.max(3, Math.round(v)); upd(); }, { min: 3, reset: D.starPoints, integer: true }), this.num('Inner', () => Math.round(o.starRatio * 100), (v) => { o.starRatio = Math.max(0.01, Math.min(1, v / 100)); }, { min: 1, max: 100, suffix: '%', title: 'Inner radius', reset: D.starRatio * 100 })]);
      case 'roundrect': return wrap([this.num('Radius', () => o.roundRadius, (v) => { o.roundRadius = Math.max(0, v); }, { min: 0, suffix: 'px', reset: D.roundRadius })]);
      case 'spiral': {
        // Inkscape's spiral settings: for new spirals, and live on the selected ones.
        const st = this.ed.tools.get('spiral') as SpiralTool | undefined, ss = this.ed.store;
        const sel = () => { const id = st?.spirals()[0]; return id ? liveSpiral(ss.get(id)) : null; };
        const field = (key: 'revo' | 'exp' | 't0', opt: 'spiralTurns' | 'spiralDivergence' | 'spiralInner') => ({
          get: () => (sel()?.[key] ?? o[opt]),
          set: (v: number, f: boolean) => { o[opt] = v; st?.setParams({ [key]: v }, f); },
        });
        const turns = field('revo', 'spiralTurns'), div = field('exp', 'spiralDivergence'), inner = field('t0', 'spiralInner');
        return wrap([
          this.num('Turns', () => Math.round(turns.get() * 1000) / 1000, (v, f) => turns.set(Math.max(0.05, Math.min(1024, v)), f), { min: 0.05, max: 1024, step: 0.25, reset: D.spiralTurns, title: 'Number of revolutions', width: 92 }),
          this.num('Divergence', () => Math.round(div.get() * 1000) / 1000, (v, f) => div.set(Math.max(0.01, Math.min(1000, v)), f), { min: 0.01, max: 1000, step: 0.1, reset: D.spiralDivergence, title: 'How much denser or sparser the outer turns are (1 = even)', width: 118 }),
          this.num('Inner radius', () => Math.round(inner.get() * 1000) / 1000, (v, f) => inner.set(Math.max(0, Math.min(0.9, v)), f), { min: 0, max: 0.9, step: 0.05, reset: D.spiralInner, title: 'Radius of the innermost turn (relative to the spiral size)', width: 124 }),
          h('button', { class: 'btn small cb-btn', title: 'Back to the default settings', onclick: () => { turns.set(D.spiralTurns, false); div.set(D.spiralDivergence, false); inner.set(D.spiralInner, true); this.schedule(); } }, 'Defaults'),
          h('span', { class: 'cb-hint' }, sel() ? 'Outer handle: roll / unroll (Shift: turn + scale) · inner handle: inner radius (Alt: divergence)' : 'Drag from the center'),
        ]);
      }
      case 'eraser': return wrap([this.num('Size', () => Math.round(o.eraserSize), (v) => { o.eraserSize = Math.max(1, v); }, { min: 1, suffix: 'px', title: 'Eraser size ([ / ])', reset: D.eraserSize, integer: true })]);
      case 'arc': return wrap([this.check('Closed', () => o.arcClosed, (v) => { o.arcClosed = v; }), this.check('Concave', () => o.arcConcave, (v) => { o.arcConcave = v; })]);
      case 'bucket': return wrap([
        this.select('Fill', [['auto', 'Objects, then grid cells'], ['objects', 'Objects only'], ['cells', 'Grid cells']], () => o.bucketArea, (v) => { o.bucketArea = v as 'auto'; this.ed.requestRender(); }, false),
        this.select('Close gaps', [['0', 'None'], ['2', '2 px'], ['5', '5 px'], ['10', '10 px'], ['25', '25 px']], () => String(o.bucketGaps), (v) => { o.bucketGaps = +v; this.ed.requestRender(); }, false),
        this.num('Grow', () => o.bucketGrow, (v) => { o.bucketGrow = v; }, { step: 0.5, suffix: 'px', title: 'Grow (or with a minus, shrink) the new shape' }),
        this.check('Clean up', () => o.bucketClean, (v) => { o.bucketClean = v; }, 'Run Path › Clean Up Path on the new shape: stacked nodes, spikes, nodes on straight lines and slivers are taken out')]);
      case 'tweak': return wrap([
        this.select('Mode', TWEAK_MODES.map(([k, l]) => [k, l] as [string, string]), () => o.tweakMode, (v) => { o.tweakMode = v as typeof o.tweakMode; }, false),
        this.num('Width', () => Math.round(o.tweakWidth), (v) => { o.tweakWidth = Math.max(4, v); }, { min: 4, suffix: 'px', title: 'Brush radius on screen ([ / ])', reset: D.tweakWidth, integer: true }),
        this.num('Force', () => o.tweakForce, (v) => { o.tweakForce = Math.max(1, Math.min(100, v)); }, { min: 1, max: 100, suffix: '%', reset: D.tweakForce, integer: true })]);
      case 'spray': return wrap([
        this.select('Mode', [['copy', 'Copies'], ['clone', 'Clones'], ['union', 'Single path']], () => o.sprayMode, (v) => { o.sprayMode = v as typeof o.sprayMode; }, false),
        this.num('Width', () => Math.round(o.sprayWidth), (v) => { o.sprayWidth = Math.max(4, v); }, { min: 4, suffix: 'px', title: 'Brush radius on screen ([ / ])', reset: D.sprayWidth, integer: true }),
        this.num('Amount', () => o.sprayAmount, (v) => { o.sprayAmount = Math.max(1, Math.round(v)); }, { min: 1, title: 'Copies per burst', reset: D.sprayAmount, integer: true }),
        this.num('Rotation', () => o.sprayRotate, (v) => { o.sprayRotate = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: 'Random rotation', integer: true }),
        this.num('Scale', () => o.sprayScale, (v) => { o.sprayScale = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: 'Random size variation', integer: true }),
        this.num('Scatter', () => o.sprayScatter, (v) => { o.sprayScatter = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: '0 % puts everything on the pointer', reset: D.sprayScatter, integer: true })]);
      case 'calligraphy': return wrap([
        this.num('Width', () => Math.round(o.calliWidth), (v) => { o.calliWidth = Math.max(1, v); }, { min: 1, suffix: 'px', title: 'Nib width on screen ([ / ])', reset: D.calliWidth, integer: true }),
        this.num('Thinning', () => o.calliThinning, (v) => { o.calliThinning = Math.max(-100, Math.min(100, v)); }, { min: -100, max: 100, title: 'Fast strokes get thinner (minus: thicker)', reset: D.calliThinning, integer: true }),
        this.num('Angle', () => deg360(o.calliAngle), (v) => { o.calliAngle = deg360(v); }, { suffix: '°', title: 'Nib angle', reset: D.calliAngle }),
        this.num('Fixation', () => o.calliFixation, (v) => { o.calliFixation = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: '100: the nib keeps its angle · 0: always across the stroke', reset: D.calliFixation, integer: true }),
        this.num('Caps', () => o.calliCaps, (v) => { o.calliCaps = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'Round the ends', integer: true }),
        this.num('Mass', () => o.calliMass, (v) => { o.calliMass = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'The pen lags behind and smooths the line', reset: D.calliMass, integer: true }),
        this.num('Tremor', () => o.calliTremor, (v) => { o.calliTremor = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'A shaky hand', integer: true })]);
      case 'liquify': {
        const lt = this.ed.tools.get('liquify') as LiquifyTool | undefined;
        if (!lt) return [];
        const t = lt.kind, els: HTMLElement[] = [
          this.select('Mode', (Object.keys(LIQUIFY_NAMES) as LiquifyKind[]).map((k) => [k, LIQUIFY_NAMES[k]] as [LiquifyKind, string]), () => lt.kind, (v) => { lt.kind = v as LiquifyKind; this.ed.hooks.toolOptionsChanged?.(); this.ed.status(lt.hint); }, false, 112),
          this.num('W', () => Math.round(o.liqWidth), (v) => { o.liqWidth = Math.max(2, v); }, { min: 2, title: 'Brush width (document units; Alt+drag on the canvas, [ / ])', reset: D.liqWidth, width: 74, integer: true }),
          this.num('H', () => Math.round(o.liqHeight), (v) => { o.liqHeight = Math.max(2, v); }, { min: 2, title: 'Brush height', reset: D.liqHeight, width: 74, integer: true }),
          this.num('Angle', () => o.liqAngle, (v) => { o.liqAngle = deg360(v); }, { suffix: '°', title: 'Brush angle', width: 82 }),
          this.num('Intensity', () => o.liqIntensity, (v) => { o.liqIntensity = Math.max(1, Math.min(100, v)); }, { min: 1, max: 100, suffix: '%', reset: D.liqIntensity, width: 108, integer: true }),
          this.num('Detail', () => o.liqDetail, (v) => { o.liqDetail = Math.max(1, Math.min(10, Math.round(v))); }, { min: 1, max: 10, title: 'How many anchors the brush adds', reset: D.liqDetail, width: 80, integer: true }),
        ];
        if (t !== 'wrinkle') els.push(this.num('Simplify', () => o.liqSimplify, (v) => { o.liqSimplify = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'Remove flat anchors afterwards (0: off)', reset: D.liqSimplify, width: 96, integer: true }));
        if (t === 'twirl') els.push(this.num('Rate', () => o.liqRate, (v) => { o.liqRate = Math.max(-180, Math.min(180, v)); }, { min: -180, max: 180, suffix: '°', title: 'How fast it turns (minus: the other way)', reset: D.liqRate, width: 86 }));
        if (t === 'wrinkle') els.push(
          this.num('Complexity', () => o.liqComplexity, (v) => { o.liqComplexity = Math.max(0, Math.min(15, v)); }, { min: 0, max: 15, reset: D.liqComplexity, width: 108, integer: true }),
          this.num('Horizontal', () => o.liqHorizontal, (v) => { o.liqHorizontal = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', width: 108, integer: true }),
          this.num('Vertical', () => o.liqVertical, (v) => { o.liqVertical = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', reset: D.liqVertical, width: 100, integer: true }));
        return wrap(els);
      }
      case 'pathEraser': return wrap([this.num('Width', () => o.pathEraserSize, (v) => { o.pathEraserSize = Math.max(1, Math.min(100, v)); }, { min: 1, max: 100, suffix: 'px', title: 'Eraser width on screen ([ / ])', reset: D.pathEraserSize, integer: true })]);
      case 'mesh': {
        const mt = this.ed.tools.get('mesh') as MeshTool | undefined, m = mt?.mesh();
        if (!mt || !m) return wrap([h('span', { class: 'cb-hint' }, 'Click inside a filled object to give it a mesh gradient')]);
        const pc = mt.pointColor();
        return wrap([
          this.num('Rows', () => (mt.mesh()?.rows ?? 1) + 1, (v, f) => { if (f) mt.setGrid(v - 1, mt.mesh()?.cols ?? 1); }, { min: 2, max: 33, title: 'Mesh lines across', width: 76, integer: true }),
          this.num('Columns', () => (mt.mesh()?.cols ?? 1) + 1, (v, f) => { if (f) mt.setGrid(mt.mesh()?.rows ?? 1, v - 1); }, { min: 2, max: 33, title: 'Mesh lines down', width: 96, integer: true }),
          pc ? h('span', { class: 'cb-word' }, `Point${mt.picked.size > 1 ? `s (${mt.picked.size})` : ''}:`) : h('span', { class: 'cb-hint' }, 'Pick points to color them'),
          ...(pc ? [this.color(colorHost('Mesh point', () => mt.pointColor() ?? pc, (c, a, f) => mt.setPointColor(c, a, f), { ed: this.ed }), { cls: 'cb-ci' })] : []),
          h('button', { class: 'btn small cb-btn', title: 'Back to a plain fill', onclick: () => mt.release() }, 'Remove mesh'),
        ]);
      }
      case 'width': {
        const wt = this.ed.tools.get('width') as WidthTool | undefined;
        if (!wt) return [];
        return wrap([
          this.select('Profile', Object.entries(WIDTH_PRESETS).map(([k, v]) => [k, v.label] as [string, string]), () => '', (v) => wt.applyPreset(v), false, 150),
          h('span', { class: 'cb-hint' }, 'Drag on a stroke to add a width point · drag its handles · Alt: slide · Delete: remove'),
        ]);
      }
      case 'builder': {
        // Inkscape's Shape Builder bar (mode, ✓ / ✗) with VectorCraft's options.
        const bt = this.ed.tools.get('builder') as ShapeBuilderTool | undefined;
        if (!bt) return [];
        const o = bt.opts;
        const save = () => setPrefs({ builder: { ...o } });
        const set = <K extends keyof BuilderOptions>(k: K, v: BuilderOptions[K], rebuild = false) => {
          o[k] = v; save();
          if (k === 'canvasOpacity' && bt.active) this.ed.sceneOpacity = (v as number) / 100;
          if (rebuild && bt.active && !bt.rebuild()) this.ed.status('Shape Builder: this applies to the next build (apply or cancel this one first)');
          this.ed.requestRender(); this.schedule();
        };
        const els: (HTMLElement | null)[] = [
          h('div', { class: 'seg cb-seg', title: 'What a drag does (Alt does the other)' },
            this.act('union', 'Merge: drag across pieces to join them (Alt: remove)', () => set('mode', 'add'), { on: o.mode === 'add' }),
            this.act('trash', 'Remove: drag across pieces to delete them (Alt: merge)', () => set('mode', 'remove'), { on: o.mode === 'remove' })),
          this.act('undo', 'Step back in this build (Ctrl+Z)', () => bt.undo(), { disabled: !bt.active }),
          this.act('redo', 'Step forward again (Ctrl+Shift+Z)', () => bt.redo(), { disabled: !bt.active }),
          h('button', { class: 'btn small primary cb-btn', title: 'Make the shapes (Enter, or switch to another tool)', disabled: !bt.active, onclick: () => bt.apply() }, svgIcon(ICONS.check, 12), 'Apply'),
          h('button', { class: 'btn small cb-btn', title: 'Throw this build away (Esc)', disabled: !bt.active, onclick: () => bt.cancel() }, svgIcon(ICONS.close, 12), 'Cancel'),
          h('span', { class: 'cb-sep' }),
          this.num('Canvas', () => o.canvasOpacity, (v) => set('canvasOpacity', Math.max(0, Math.min(100, Math.round(v)))), { min: 0, max: 100, suffix: '%', title: 'How strong the rest of the canvas shows while building', width: 92, reset: BUILDER_DEFAULTS.canvasOpacity, integer: true }),
          this.num('Gaps', () => o.gap, (v, f) => { if (f) set('gap', Math.max(0, Math.min(200, v)), true); }, { min: 0, max: 200, suffix: 'px', title: 'Close gaps up to this size, so the areas the shapes almost enclose become pieces (0: only closed areas)', width: 86, reset: 0 }),
          this.check('Chips', () => o.cursorSwatches, (v) => set('cursorSwatches', v), 'Show the current fill (what the included pieces become) and its neighbours by the pointer (← / → pick another swatch)'),
          this.check('Straight line', () => o.straight, (v) => set('straight', v), 'A drag touches what the straight line from its start crosses'),
          this.check('Outlines', () => o.outlines, (v) => set('outlines', v, true), 'Lines (strokes without a fill) and text take part as outlines'),
          this.check('Keep originals', () => o.keepOriginals, (v) => set('keepOriginals', v), 'Leave the selected objects as they are; the built shapes go on top'),
          this.check('Keep untouched', () => o.keepUntouched, (v) => set('keepUntouched', v), 'Also build the pieces you never touched (off: only the blue pieces are built). Also in Preferences › Editing'),
          this.check('Group', () => o.group, (v) => set('group', v), 'Put the built shapes into one group'),
          this.check('Clean up', () => o.clean, (v) => set('clean', v), 'Run Path › Clean Up Path on the built shapes: stacked nodes, spikes, nodes on straight lines and slivers are taken out'),
          h('span', { class: 'cb-hint' }, bt.active ? 'Shift: remove instead · Del: piece' : 'Select overlapping objects first'),
        ];
        return wrap(els.filter((x): x is HTMLElement => !!x));
      }
      case 'blend': {
        const bt = this.ed.tools.get('blend') as BlendTool | undefined;
        if (!bt) return [];
        const g = bt.selectedBlend(), s = this.ed.store;
        return wrap([
          this.num('Steps', () => g?.blend?.steps ?? bt.steps, (v, f) => { bt.setSteps(v); if (f) bt.commitSteps(); }, { min: 1, max: 256, step: 1, decimals: 0, title: 'Shapes between the two ends', width: 84, integer: true }),
          g ? h('button', { class: 'btn small cb-btn', title: 'Rebuild the steps from the ends (after editing them)', onclick: () => { rebuildBlend(s, g.id); s.emit('change'); s.commit('Update blend'); } }, 'Update') : null,
          g ? h('button', { class: 'btn small cb-btn', title: 'Keep only the two ends', onclick: () => { releaseBlend(s, g.id); s.commit('Release blend'); } }, 'Release') : null,
          g ? h('button', { class: 'btn small cb-btn', title: 'Make the steps ordinary paths (no longer a blend)', onclick: () => { expandBlend(s, g.id); s.commit('Expand blend'); this.ed.hooks.toolOptionsChanged?.(); } }, 'Expand') : null,
          s.selection.length === 2 && !g ? h('button', { class: 'btn small primary cb-btn', title: 'Blend the two selected objects', onclick: () => { if (makeBlend(s, bt.steps)) s.commit('Blend'); this.ed.hooks.toolOptionsChanged?.(); } }, 'Blend selection') : null,
          h('span', { class: 'cb-hint' }, bt.first ? 'Now click the second object' : 'Click one object, then another'),
        ].filter((x): x is HTMLElement => !!x));
      }
      case 'intertwine': {
        const it = this.ed.tools.get('intertwine') as IntertwineTool | undefined, s = this.ed.store, gid = selectedIntertwine(s);
        if (!it) return [];
        return wrap([
          h('button', { class: 'btn small primary cb-btn', title: 'Back to the previous tool (Esc or Enter)', onclick: () => it.done() }, 'Done'),
          gid ? h('button', { class: 'btn small cb-btn', title: 'Give the objects back as they were: no more weaving', onclick: () => { it.done(); releaseIntertwine(s, gid); s.commit('Release Intertwine'); this.ed.hooks.toolOptionsChanged?.(); } }, 'Release') : null,
          h('span', { class: 'cb-hint' }, gid ? 'Click an overlap: swap · drag a loop (Shift: box) around overlaps · right-click where 3+ overlap' : 'Select an Intertwine group (Object › Intertwine › Make)'),
        ].filter((x): x is HTMLElement => !!x));
      }
      case 'symmetry': {
        const st = this.ed.tools.get('symmetry') as SymmetryTool | undefined, sym = this.ed.symmetry;
        const redraw = () => { this.ed.requestRender(); this.ed.hooks.toolOptionsChanged?.(); };
        return wrap([
          this.select('Mode', [['off', 'Off'], ['vertical', 'Mirror left–right'], ['horizontal', 'Mirror top–bottom'], ['both', 'Mirror both ways'], ['radial', 'Radial']], () => sym.mode, (v) => { sym.mode = v as SymmetryMode; redraw(); }, false, 172),
          sym.mode === 'radial' ? this.num('Copies', () => sym.count, (v) => { sym.count = Math.max(2, Math.min(64, Math.round(v))); redraw(); }, { min: 2, max: 64, step: 1, decimals: 0, width: 88, integer: true }) : null,
          sym.mode === 'radial' ? this.check('Kaleidoscope', () => sym.kaleido, (v) => { sym.kaleido = v; redraw(); }, 'Each wedge mirrored too') : null,
          sym.mode !== 'off' ? this.num('Angle', () => sym.angle, (v) => { sym.angle = v; redraw(); }, { suffix: '°', min: -360, max: 360, title: 'The mirror line\'s turn', width: 82 }) : null,
          sym.mode !== 'off' ? h('button', { class: 'btn small cb-btn', title: 'Put the center back in the middle of the page', onclick: () => st?.center() }, 'Page center') : null,
          h('span', { class: 'cb-hint' }, sym.mode === 'off' ? 'Pick a symmetry, then draw with any drawing tool' : 'Click: the center · drag: turn the line · then draw'),
        ].filter((x): x is HTMLElement => !!x));
      }
      case 'eyedropper': {
        const et = this.ed.tools.get('eyedropper') as EyedropperTool | undefined;
        if (!et) return [];
        const sw = h('span', { class: 'cb-swatch', title: et.last ? `Last picked: ${et.last.slice(1).toUpperCase()}` : 'Nothing picked yet' });
        if (et.last) sw.style.background = et.last;
        const pick = (to: 'fill' | 'stroke') => async () => { const c = await pickScreenColor(); if (c) et.applyColor(c, to); };
        return wrap([
          this.select('Click takes', [['color', 'The color'], ['look', 'The whole look']], () => et.mode, (v) => { et.mode = v as 'color' | 'look'; this.ed.hooks.toolOptionsChanged?.(); }, false, 140),
          h('button', { class: 'btn small primary cb-btn', title: 'Pick a color from anywhere on the screen (any monitor, other apps too) for the fill · Esc cancels', onclick: pick('fill') }, svgIcon(ICONS.eyedropper, 14), h('span', {}, 'Pick from screen')),
          h('button', { class: 'btn small cb-btn', title: 'Pick a color from anywhere on the screen for the stroke', onclick: pick('stroke') }, 'Stroke'),
          sw,
          h('span', { class: 'cb-hint' }, 'Click: fill · Shift: stroke · Ctrl: whole look'),
        ]);
      }
      case 'measure': {
        const mt = this.ed.tools.get('measure') as MeasureTool | undefined;
        if (!mt) return [];
        const n = this.ed.store.doc.measures?.length ?? 0;
        return wrap([
          this.check('Keep', () => o.measureKeep, (v) => { o.measureKeep = v; upd(); }, 'Keep every measurement as a measurement layer (Layers › Measurements): drag it, delete it, snap to it. Off: Enter keeps the one shown'),
          this.check('Inspect paths', () => o.measureInspect, (v) => { o.measureInspect = v; upd(); }, 'Hover a path to read it: open or closed, nodes, segment and path length, area'),
          this.check('Keep Δx/Δy legs', () => o.measureLegs, (v) => { o.measureLegs = v; upd(); }, 'Also keep the horizontal and vertical legs: three lines, a right triangle, all snappable'),
          this.check('As guides', () => o.measureGuides, (v) => { o.measureGuides = v; upd(); }, 'New measurements are guide lines: they run across the canvas, and drawing snaps anywhere along them and where they cross (trace a shape over them)'),
          this.act('guides', 'Make every measurement a guide line (again: turn them back)', () => { const all = (this.ed.store.doc.measures ?? []).every((m) => m.guide); setMeasureGuides(this.ed, null, !all); upd(); }, { disabled: !n }),
          this.check('Crossings', () => o.measureSegments, (v) => { o.measureSegments = v; this.ed.requestRender(); }, 'Mark where the measurement crosses outlines and label each piece'),
          this.act('measureLine', 'Keep the measurement shown (Enter)', () => mt.keepCurrent(), { disabled: o.measureKeep }),
          this.act('trash', `Delete all ${n} measurement${n === 1 ? '' : 's'}`, () => { clearMeasures(this.ed); upd(); }, { disabled: !n }),
          h('span', { class: 'cb-hint' }, 'Snaps to nodes, edges, guides and construction guides · Shift: 15° · Alt: free'),
        ]);
      }
      case 'envelope': {
        const wt = this.ed.tools.get('envelope') as EnvelopeWarpTool | undefined;
        if (!wt) return [];
        if (!wt.grid) return wrap([h('span', { class: 'cb-hint' }, 'Select objects to warp')]);
        const curved = () => wt.style !== 'custom';
        return wrap([
          this.select('Style', WARP_STYLES, () => wt.style, (v) => wt.setStyle(v as WarpStyle), false, 150),
          this.num('Bend', () => wt.bend, (v) => wt.setStyle(curved() ? wt.style : 'arc', Math.max(-100, Math.min(100, v))), { min: -100, max: 100, suffix: '%', title: 'How far the style bends (negative bends the other way)', reset: 50, width: 96 }),
          this.select('Direction', [['h', 'Horizontal'], ['v', 'Vertical']], () => (wt.vertical ? 'v' : 'h'), (v) => wt.setStyle(curved() ? wt.style : 'arc', wt.bend, v === 'v'), false, 165),
          h('button', { class: 'btn small cb-btn', title: 'Back to a flat grid', onclick: () => wt.reset() }, 'Reset'),
          h('button', { class: 'btn small cb-btn', title: 'Remove the warp (the objects go back to their own shape)', disabled: !wt.warped(), onclick: () => wt.release() }, 'Release'),
          h('button', { class: 'btn small cb-btn', title: 'Bake the warp into paths (text becomes outlines)', disabled: !wt.warped(), onclick: () => wt.expand() }, 'Expand'),
        ]);
      }
      case 'perspective': {
        const pt = this.ed.tools.get('perspective') as PerspectiveWarpTool | undefined;
        if (!pt) return [];
        if (!pt.grid) return wrap([h('span', { class: 'cb-hint' }, 'Select objects to warp')]);
        return wrap([
          h('button', { class: 'btn small cb-btn', title: 'Put the four corners back on the box', onclick: () => pt.reset() }, 'Reset'),
          h('button', { class: 'btn small cb-btn', title: 'Remove the warp (the objects go back to their own shape)', disabled: !pt.warped(), onclick: () => pt.release() }, 'Release'),
          h('button', { class: 'btn small cb-btn', title: 'Bake the warp into paths (text becomes outlines)', disabled: !pt.warped(), onclick: () => pt.expand() }, 'Expand'),
          h('span', { class: 'cb-hint' }, 'Drag corners or sides · Shift: one axis · drag inside to slide · double-click a corner to reset it'),
        ]);
      }
      case 'perspgrid': {
        const s = this.ed.store, g = s.doc.perspective;
        if (!g) return wrap([h('span', { class: 'cb-hint' }, 'Showing the grid…')]);
        const seg = h('div', { class: 'seg' }, ...([1, 2, 3] as const).map((m) => h('button', { class: `btn small${g.mode === m ? ' active' : ''}`, title: `${m}-point perspective (starts the grid over on the page; objects on it follow)`, onclick: () => presetGrid(this.ed, m) }, `${m}-point`)));
        const planes = h('div', { class: 'seg' }, ...([['L', '1'], ['F', '2'], ['R', '3'], [null, '4']] as const).map(([p, k]) => h('button', { class: `btn small${g.active === p ? ' active' : ''}`, title: `${p ? planeName(g, p) : 'No plane (draw flat)'} (${k})`, onclick: () => setActivePlane(this.ed, p) }, p ? planeName(g, p) : 'None')));
        return wrap([seg, planes,
          this.num('', () => g.cell, (v, f) => { setGrid(s, { cell: Math.max(1, v) }); this.ed.requestRender(); if (f) s.commit('Grid cell size'); }, { min: 1, suffix: 'px', title: 'Grid cell size', icon: 'snapGrid', width: 80 }),
          h('button', { class: `btn small cb-btn${g.locked ? ' active' : ''}`, title: 'Lock the grid (its handles can’t be dragged)', onclick: () => { s.doc.perspective = { ...g, locked: !g.locked }; s.commit(g.locked ? 'Unlock perspective grid' : 'Lock perspective grid'); this.ed.hooks.toolOptionsChanged?.(); } }, g.locked ? 'Locked' : 'Lock'),
          h('button', { class: 'btn small cb-btn', title: 'Hide the grid (Ctrl+Shift+I); objects on it stay in perspective', onclick: () => toggleGrid(this.ed, false) }, 'Hide grid'),
          h('span', { class: 'cb-hint' }, 'Point at a handle to see what it does · click an object to put it on the plane · Shift+click: take it off'),
        ]);
      }
      default: return [];
    }
  }
}

function kindName(n: VNode) {
  const names: Record<string, string> = { path: 'Path', rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star', image: 'Image', text: 'Type', group: 'Group', layer: 'Layer', boolean: 'Compound Shape', radial: 'Radial Array', clone: 'Clone' };
  if (n.type === 'star' && !n.star) return 'Polygon';
  return names[n.type] ?? n.type;
}

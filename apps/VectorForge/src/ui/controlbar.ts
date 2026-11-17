import { deg360 } from '../core/units';
import type { Editor, ToolId } from '../core/editor';
import type { Paint, StarNode, VNode } from '../core/model/types';
import type { Store } from '../core/model/store';
import { localBounds, selectionBounds, worldBounds } from '../core/geometry/compute';
import { topLevelSelection, translateWorld } from '../core/commands';
import { paintPreview } from '../core/renderer/paint';
import { SNAP_DEFAULTS, type SnapSettings } from '../core/snapping/snapper';
import { h, svgIcon } from './dom';
import { evalMath } from './mathfield';
import { ICONS, type IconName } from './icons';
import { TOOL_META } from './toolbox';
import { TWEAK_MODES } from '../core/tools/ink-tools';
import { DEFAULT_SWATCHES } from './panels/color';
import { PREFS, setPrefs } from './prefs';
import { activeStyle, getPaint, Panel, r2, setPaint, setStyle } from './widgets';

const WEIGHTS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 48, 64, 100];
const OPACITIES = [0, 10, 20, 25, 30, 40, 50, 60, 70, 75, 80, 90, 100];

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
export function resizeSelection(s: Store, ids: string[], axis: 'w' | 'h', v: number, linked: boolean) {
  if (v <= 0) return;
  const before = selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 }, ratio = v / (selectionSize(s, ids, axis) || 1);
  const rx = axis === 'w' || linked ? ratio : 1, ry = axis === 'h' || linked ? ratio : 1;
  const single = ids.length === 1;
  for (const id of ids) {
    const n = s.get(id)!, b0 = worldBounds(s, id);
    if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'image') s.update(id, { w: n.w * rx, h: n.h * ry, transform: { pivotX: n.transform.pivotX * rx, pivotY: n.transform.pivotY * ry } } as Partial<VNode>, true);
    else s.update(id, { transform: { scaleX: n.transform.scaleX * rx, scaleY: n.transform.scaleY * ry } }, true);
    const b1 = worldBounds(s, id);
    if (b0 && b1) translateWorld(s, id, (single ? before.x : before.x + (b0.x - before.x) * rx) - b1.x, (single ? before.y : before.y + (b0.y - before.y) * ry) - b1.y);
  }
  s.emit('change');
}

/** Load the saved snapping options into the editor. */
export function loadSnapPrefs(ed: Editor) { ed.snapper.settings = { ...SNAP_DEFAULTS, ...(PREFS.snap ?? {}) }; }
function saveSnap(ed: Editor) { setPrefs({ snap: { ...ed.snapper.settings } }); }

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
    document.addEventListener('pointerdown', (e) => { if (this.pop && !this.pop.contains(e.target as Node) && !(e.target as HTMLElement).closest('.cb-pop-btn')) this.closePop(); }, true);
    this.rebuild();
  }

  build() {
    const ed = this.ed, s = ed.store, ids = topLevelSelection(s);
    const tool = ed.tool?.id as ToolId | undefined;
    // Snapping sits at the far right, like Inkscape's commands bar (CSS order).
    this.el.append(this.snapButton());
    const label = ids.length === 1 ? kindName(s.get(ids[0])!) : ids.length ? `${ids.length} Objects` : 'No Selection';
    this.el.append(h('span', { class: 'cb-label' }, label));
    // Fill / stroke / weight / opacity (the selection, or the style for new objects)
    this.el.append(this.swatch('fill'), this.swatch('stroke'),
      h('span', { class: 'cb-word', title: 'Stroke weight' }, 'Stroke:'),
      this.combo(() => activeStyle(ed).strokeWidth, (v, f) => setStyle(ed, { strokeWidth: Math.max(0, v) }, f ? 'Stroke weight' : false), WEIGHTS, { suffix: 'px', step: 1, min: 0, title: 'Stroke weight', width: 80 }),
      h('span', { class: 'cb-word' }, 'Opacity:'),
      this.combo(() => Math.round(activeStyle(ed).opacity * 100), (v, f) => setStyle(ed, { opacity: Math.max(0, Math.min(100, v)) / 100 }, f ? 'Opacity' : false), OPACITIES, { suffix: '%', step: 1, min: 0, max: 100, title: 'Opacity', width: 72 }));
    if (!ids.length) {
      const opts = this.toolOptions(tool);
      if (opts.length) this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, ...opts));
      this.el.append(h('span', { class: 'cb-sep' }),
        h('button', { class: 'btn small cb-btn', onclick: () => this.onDocSetup() }, 'Document Setup'),
        h('button', { class: 'btn small cb-btn', onclick: () => this.onPrefs() }, 'Preferences'));
      return;
    }
    const single = ids.length === 1 ? s.get(ids[0])! : null;
    if (single?.type === 'rect') this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, this.num('', () => (s.get(single.id) as Extract<VNode, { type: 'rect' }>).radius[0], (v, f) => { s.update(single.id, { radius: [v, v, v, v] } as Partial<VNode>); if (f) s.commit('Corners'); }, { min: 0, title: 'Corner radius (all corners)', icon: 'roundrect' })));
    if (single?.type === 'star') this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' },
      this.num('', () => (s.get(single.id) as StarNode).points, (v, f) => { s.update(single.id, { points: Math.max(3, Math.round(v)) } as Partial<VNode>); if (f) s.commit('Points'); }, { min: 3, title: (single as StarNode).star ? 'Points' : 'Sides', icon: (single as StarNode).star ? 'star' : 'polygon' }),
      this.num('', () => (s.get(single.id) as StarNode).corner, (v, f) => { s.update(single.id, { corner: Math.max(0, v) } as Partial<VNode>); if (f) s.commit('Corners'); }, { min: 0, title: 'Corner radius', icon: 'roundrect' })));
    // Transform: X, Y, W (link) H, rotation
    const wb = () => selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
    const move = (axis: 'x' | 'y', v: number, f: boolean) => { const b = wb(), d = v - (axis === 'x' ? b.x : b.y); for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0); s.emit('change'); if (f) s.commit('Move'); };
    const link = h('button', { class: `icon-btn small cb-link${this.linked ? ' active' : ''}`, title: 'Constrain width and height proportions' }, svgIcon(this.linked ? ICONS.link : ICONS.unlink, 14));
    link.onclick = () => { this.linked = !this.linked; link.classList.toggle('active', this.linked); link.replaceChildren(svgIcon(this.linked ? ICONS.link : ICONS.unlink, 14)); };
    const size = (axis: 'w' | 'h') => this.unum(axis === 'w' ? 'W:' : 'H:', () => selectionSize(s, ids, axis), (v, f) => { resizeSelection(s, ids, axis, v, this.linked); if (f) s.commit('Resize'); }, { min: 0.01 });
    this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group cb-xf' },
      this.unum('X:', () => wb().x, (v, f) => move('x', v, f)), this.unum('Y:', () => wb().y, (v, f) => move('y', v, f)),
      size('w'), link, size('h'), this.unitSelect(),
      single ? this.num('', () => r2(deg360(-single.transform.rotation)), (v, f) => { s.update(single.id, { transform: { rotation: -deg360(v) } }); if (f) s.commit('Rotate'); }, { suffix: '°', title: 'Rotation (0–360°)', icon: 'rotateT' }) : null as unknown as HTMLElement));
    const opts = this.toolOptions(tool);
    if (opts.length) this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, ...opts));
  }

  // ───────────── snapping magnet ─────────────
  private snapButton() {
    const st = this.ed.snapper.settings;
    const mag = h('button', { class: `cb-magnet${st.enabled ? ' on' : ''}`, title: `Snapping ${st.enabled ? 'on' : 'off'} (%)` }, svgIcon(ICONS.magnet, 16));
    mag.onclick = () => { st.enabled = !st.enabled; saveSnap(this.ed); this.rebuild(); };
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
    const dg = () => (doc().grid ??= { type: 'rect', spacing: st.gridSize || 10, show: false });
    const grid = h('input', { type: 'number', min: '1', step: '1', value: String(dg().spacing), class: 'snap-num', title: 'Grid spacing (px)' });
    grid.onkeydown = (e) => e.stopPropagation();
    grid.onchange = () => { dg().spacing = Math.max(1, (evalMath(grid.value) ?? 0) || 10); ed.store.emit('change'); ed.requestRender(); };
    const gtype = h('select', { class: 'snap-gtype', title: 'Grid type' }, h('option', { value: 'rect' }, 'Rectangular'), h('option', { value: 'iso' }, 'Isometric'));
    gtype.value = dg().type;
    gtype.onchange = () => { dg().type = gtype.value as 'rect' | 'iso'; ed.store.emit('change'); ed.requestRender(); };
    const gshow = h('input', { type: 'checkbox', title: 'Show the grid (#)' });
    gshow.checked = dg().show;
    gshow.onchange = () => { dg().show = gshow.checked; ed.store.emit('change'); ed.requestRender(); };
    const tol = h('input', { type: 'number', min: '1', max: '30', step: '1', value: String(st.threshold), class: 'snap-num', title: 'Snap distance (screen px)' });
    tol.onkeydown = (e) => e.stopPropagation();
    tol.onchange = () => { st.threshold = Math.max(1, Math.min(30, (evalMath(tol.value) ?? 0) || 6)); saveSnap(ed); };
    const master = h('input', { type: 'checkbox' });
    master.checked = st.enabled;
    master.onchange = () => { st.enabled = master.checked; saveSnap(ed); this.rebuild(); };
    const body = h('div', { class: 'cb-pop snap-pop' },
      h('label', { class: 'snap-row master' }, master, svgIcon(ICONS.magnet, 16), h('b', {}, 'Snapping')),
      h('div', { class: 'snap-head' }, 'Smart guides'),
      row('smart', 'snapSmart', 'Alignment guides', 'Edges and centers of other objects'),
      row('spacing', 'snapSpacing', 'Spacing guides', 'Equal gaps between neighbors, and gap labels'),
      h('div', { class: 'snap-head' }, 'Snap to'),
      row('point', 'snapNodes', 'Point', 'Anchor points and corners of other objects'),
      row('guides', 'guides', 'Ruler guides', 'Guides dragged from the rulers (also shows them)'),
      row('artboard', 'snapArtboard', 'Artboard', 'Edges and center of the artboard'),
      h('div', { class: 'snap-line' }, row('grid', 'snapGrid', 'Grid', 'Snap to the document grid'), grid),
      h('div', { class: 'snap-line snap-sub' }, gtype, h('label', { class: 'check' }, gshow, h('span', {}, 'Show'))),
      row('pixel', 'snapPixel', 'Pixel', 'Whole pixels when nothing else snaps'),
      h('div', { class: 'snap-line' }, h('span', { class: 'snap-tol' }, 'Snap distance'), tol, h('span', { class: 'hint' }, 'px')),
      h('p', { class: 'hint' }, 'Hold Alt while dragging to ignore snapping.'));
    this.openPop(anchor, body);
  }

  // ───────────── swatches ─────────────
  private swatch(which: 'fill' | 'stroke') {
    const ed = this.ed, s = ed.store;
    const b = h('button', { class: `cb-swatch ${which}`, title: `${which === 'fill' ? 'Fill' : 'Stroke'} — click: swatches · double-click: Color panel` });
    const paint = () => { const p = getPaint(ed, which); b.style.setProperty('--sw', p.type === 'none' ? 'transparent' : paintPreview(p)); b.classList.toggle('none', p.type === 'none'); b.classList.toggle('active', ed.paintTarget === which); };
    paint();
    this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { paint(); return ''; } });
    const drop = h('button', { class: 'cb-drop cb-pop-btn', title: `${which === 'fill' ? 'Fill' : 'Stroke'} swatches` }, svgIcon(ICONS.chevronDown, 9));
    const open = () => { ed.paintTarget = which; s.emit('change'); this.swatchPopover(drop, which); };
    b.onclick = open; drop.onclick = open;
    b.ondblclick = () => { this.closePop(); const p = getPaint(ed, which); this.onOpenPanel(p.type === 'linear' || p.type === 'radial' ? 'gradient' : 'color'); };
    return h('div', { class: 'cb-split' }, b, drop);
  }

  private swatchPopover(anchor: HTMLElement, which: 'fill' | 'stroke') {
    const ed = this.ed;
    const list = ed.store.doc.swatches ?? DEFAULT_SWATCHES;
    const set = (p: Paint, label: string) => { setPaint(ed, p, label, which); };
    const none = h('button', { class: 'sw none', title: 'None', onclick: () => set({ type: 'none' }, 'None') });
    const grid = h('div', { class: 'swatch-grid' }, none, ...list.map((sw) => {
      const b = h('button', { class: 'sw', title: sw.name, onclick: () => set(sw.paint, which === 'fill' ? 'Fill' : 'Stroke') });
      b.style.background = sw.paint.type === 'none' ? '' : paintPreview(sw.paint);
      return b;
    }));
    const other = h('input', { type: 'color' });
    const cur = getPaint(ed, which);
    other.value = cur.type === 'solid' ? cur.color : '#000000';
    other.oninput = () => setPaint(ed, { type: 'solid', color: other.value, alpha: 1 }, false, which);
    other.onchange = () => ed.store.commit(which === 'fill' ? 'Fill' : 'Stroke');
    const body = h('div', { class: 'cb-pop sw-pop' }, h('div', { class: 'snap-head' }, which === 'fill' ? 'Fill' : 'Stroke'), grid,
      h('div', { class: 'row' }, h('label', { class: 'check' }, other, h('span', {}, 'Other color…')), h('span', { class: 'spacer' }),
        h('button', { class: 'btn small', onclick: () => { this.closePop(); this.onOpenPanel('color'); } }, 'Color panel')));
    this.openPop(anchor, body);
  }

  // ───────────── number + presets ─────────────
  private combo(get: () => number, set: (v: number, final: boolean) => void, presets: number[], o: { suffix: string; step: number; min?: number; max?: number; title: string; width: number }) {
    const field = this.num('', get, set, { suffix: o.suffix, step: o.step, min: o.min, max: o.max, title: o.title });
    field.style.width = `${o.width}px`;
    const input = field.querySelector('input')!;
    const spin = h('div', { class: 'cb-spin' },
      h('button', { title: 'Up', onclick: () => { const v = Math.min(o.max ?? 1e9, (evalMath(input.value) ?? 0) + o.step); input.value = String(v); set(v, true); } }, '▴'),
      h('button', { title: 'Down', onclick: () => { const v = Math.max(o.min ?? -1e9, (evalMath(input.value) ?? 0) - o.step); input.value = String(v); set(v, true); } }, '▾'));
    const drop = h('button', { class: 'cb-drop cb-pop-btn', title: `${o.title} presets` }, svgIcon(ICONS.chevronDown, 9));
    drop.onclick = () => {
      if (this.pop?.dataset.for === o.title) { this.closePop(); return; }
      const body = h('div', { class: 'cb-pop cb-list' }, ...presets.map((v) => h('button', { class: 'menu-item', onclick: () => { set(v, true); this.closePop(); this.refresh(); } }, h('span', {}, `${v} ${o.suffix}`))));
      body.dataset.for = o.title;
      this.openPop(drop, body);
    };
    return h('div', { class: 'cb-combo' }, spin, field, drop);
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
      case 'pencil': return wrap([this.slider('Smoothness', () => o.pencilSmooth, (v) => { o.pencilSmooth = v; }, 0, 100, 1, '%')]);
      case 'polygon': return wrap([this.num('Sides', () => o.polygonSides, (v) => { o.polygonSides = Math.max(3, Math.round(v)); upd(); }, { min: 3, title: 'Sides (↑/↓ while drawing)' })]);
      case 'star': return wrap([this.num('Points', () => o.starPoints, (v) => { o.starPoints = Math.max(3, Math.round(v)); upd(); }, { min: 3 }), this.num('Inner', () => Math.round(o.starRatio * 100), (v) => { o.starRatio = Math.max(0.01, Math.min(1, v / 100)); }, { min: 1, max: 100, suffix: '%', title: 'Inner radius' })]);
      case 'roundrect': return wrap([this.num('Radius', () => o.roundRadius, (v) => { o.roundRadius = Math.max(0, v); }, { min: 0, suffix: 'px' })]);
      case 'spiral': return wrap([this.num('Turns', () => o.spiralTurns, (v) => { o.spiralTurns = Math.max(0.25, v); }, { min: 0.25, step: 0.25 }), this.num('Decay', () => o.spiralDecay, (v) => { o.spiralDecay = Math.max(5, Math.min(100, v)); }, { min: 5, max: 100, suffix: '%' })]);
      case 'eraser': return wrap([this.num('Size', () => Math.round(o.eraserSize), (v) => { o.eraserSize = Math.max(1, v); }, { min: 1, suffix: 'px', title: 'Eraser size ([ / ])' })]);
      case 'arc': return wrap([this.check('Closed', () => o.arcClosed, (v) => { o.arcClosed = v; }), this.check('Concave', () => o.arcConcave, (v) => { o.arcConcave = v; })]);
      case 'bucket': return wrap([
        this.num('Threshold', () => o.bucketThreshold, (v) => { o.bucketThreshold = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: 'How different a color may be and still be filled' }),
        this.num('Grow', () => o.bucketGrow, (v) => { o.bucketGrow = v; }, { step: 0.5, suffix: 'px', title: 'Grow (or with a minus, shrink) the fill' }),
        this.select('Close gaps', [['0', 'None'], ['1', 'Small'], ['2', 'Medium'], ['4', 'Large']], () => String(o.bucketGaps), (v) => { o.bucketGaps = +v; }, false)]);
      case 'tweak': return wrap([
        this.select('Mode', TWEAK_MODES.map(([k, l]) => [k, l] as [string, string]), () => o.tweakMode, (v) => { o.tweakMode = v as typeof o.tweakMode; }, false),
        this.num('Width', () => Math.round(o.tweakWidth), (v) => { o.tweakWidth = Math.max(4, v); }, { min: 4, suffix: 'px', title: 'Brush radius on screen ([ / ])' }),
        this.num('Force', () => o.tweakForce, (v) => { o.tweakForce = Math.max(1, Math.min(100, v)); }, { min: 1, max: 100, suffix: '%' })]);
      case 'spray': return wrap([
        this.select('Mode', [['copy', 'Copies'], ['clone', 'Clones'], ['union', 'Single path']], () => o.sprayMode, (v) => { o.sprayMode = v as typeof o.sprayMode; }, false),
        this.num('Width', () => Math.round(o.sprayWidth), (v) => { o.sprayWidth = Math.max(4, v); }, { min: 4, suffix: 'px', title: 'Brush radius on screen ([ / ])' }),
        this.num('Amount', () => o.sprayAmount, (v) => { o.sprayAmount = Math.max(1, Math.round(v)); }, { min: 1, title: 'Copies per burst' }),
        this.num('Rotation', () => o.sprayRotate, (v) => { o.sprayRotate = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: 'Random rotation' }),
        this.num('Scale', () => o.sprayScale, (v) => { o.sprayScale = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: 'Random size variation' }),
        this.num('Scatter', () => o.sprayScatter, (v) => { o.sprayScatter = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, suffix: '%', title: '0 % puts everything on the pointer' })]);
      case 'calligraphy': return wrap([
        this.num('Width', () => Math.round(o.calliWidth), (v) => { o.calliWidth = Math.max(1, v); }, { min: 1, suffix: 'px', title: 'Nib width on screen ([ / ])' }),
        this.num('Thinning', () => o.calliThinning, (v) => { o.calliThinning = Math.max(-100, Math.min(100, v)); }, { min: -100, max: 100, title: 'Fast strokes get thinner (minus: thicker)' }),
        this.num('Angle', () => deg360(o.calliAngle), (v) => { o.calliAngle = deg360(v); }, { suffix: '°', title: 'Nib angle' }),
        this.num('Fixation', () => o.calliFixation, (v) => { o.calliFixation = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: '100: the nib keeps its angle · 0: always across the stroke' }),
        this.num('Caps', () => o.calliCaps, (v) => { o.calliCaps = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'Round the ends' }),
        this.num('Mass', () => o.calliMass, (v) => { o.calliMass = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'The pen lags behind and smooths the line' }),
        this.num('Tremor', () => o.calliTremor, (v) => { o.calliTremor = Math.max(0, Math.min(100, v)); }, { min: 0, max: 100, title: 'A shaky hand' })]);
      case 'direct': return [h('span', { class: 'cb-hint' }, 'Shift+C cusp · Shift+S smooth · Shift+L lines · Shift+U curves · Shift+J join · Shift+B break')];
      default: return [];
    }
  }
}

function kindName(n: VNode) {
  const names: Record<string, string> = { path: 'Path', rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star', image: 'Image', text: 'Type', group: 'Group', layer: 'Layer', boolean: 'Compound Shape', radial: 'Radial Array', clone: 'Clone' };
  if (n.type === 'star' && !n.star) return 'Polygon';
  return names[n.type] ?? n.type;
}

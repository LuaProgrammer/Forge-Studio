import type { Editor, ToolId } from '../core/editor';
import type { StarNode, VNode } from '../core/model/types';
import { localBounds, selectionBounds } from '../core/geometry/compute';
import { align, topLevelSelection, translateWorld, type AlignMode } from '../core/commands';
import { paintPreview } from '../core/renderer/paint';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { TOOL_META } from './toolbox';
import { activeStyle, getPaint, Panel, setPaint, setStyle } from './widgets';

/**
 * Control bar (Illustrator's strip under the menus): the active tool's options, then quick fields for the
 * selection — fill, stroke, weight, opacity, position/size, rotation and align.
 */
export class ControlBar extends Panel {
  onOpenPanel: (id: string) => void = () => {};
  constructor(ed: Editor) {
    super(ed, 'controlbar');
    ed.hooks.toolOptionsChanged = () => this.schedule();
    this.rebuild();
  }
  build() {
    const ed = this.ed, s = ed.store, ids = topLevelSelection(s);
    const tool = ed.tool?.id as ToolId | undefined;
    const label = ids.length === 1 ? kindName(s.get(ids[0])!) : ids.length ? `${ids.length} objects` : tool ? TOOL_META[tool].name : '';
    this.el.append(h('span', { class: 'cb-label' }, label));
    const opts = this.toolOptions(tool);
    if (opts.length) this.el.append(h('div', { class: 'cb-group' }, ...opts), h('span', { class: 'cb-sep' }));
    // Paint quick fields (selection, or style for new objects)
    const sw = (which: 'fill' | 'stroke') => {
      const b = h('button', { class: `cb-swatch ${which}${ed.paintTarget === which ? ' active' : ''}`, title: `${which === 'fill' ? 'Fill' : 'Stroke'} — click: edit in Color/Gradient · double-click: pick` });
      const paint = () => { const p = getPaint(ed, which); b.style.setProperty('--sw', p.type === 'none' ? 'transparent' : paintPreview(p)); b.classList.toggle('none', p.type === 'none'); };
      paint();
      this.bindings.push({ el: Object.assign(document.createElement('input'), { type: 'hidden' }), get: () => { paint(); return ''; } });
      b.onclick = () => { ed.paintTarget = which; s.emit('change'); const p = getPaint(ed, which); this.onOpenPanel(p.type === 'linear' || p.type === 'radial' ? 'gradient' : 'color'); };
      b.ondblclick = () => {
        const inp = h('input', { type: 'color' }); const p = getPaint(ed, which);
        inp.value = p.type === 'solid' ? p.color : '#000000';
        inp.oninput = () => setPaint(ed, { type: 'solid', color: inp.value, alpha: 1 }, false, which);
        inp.onchange = () => s.commit(which === 'fill' ? 'Fill' : 'Stroke');
        inp.click();
      };
      return h('div', { class: 'cb-item' }, h('span', { class: 'cb-sub' }, which === 'fill' ? 'Fill' : 'Stroke'), b);
    };
    this.el.append(h('div', { class: 'cb-group' }, sw('fill'), sw('stroke'),
      this.num('', () => activeStyle(ed).strokeWidth, (v, f) => setStyle(ed, { strokeWidth: Math.max(0, v) }, f ? 'Stroke weight' : false), { min: 0, step: 0.5, suffix: 'px', title: 'Stroke weight' }),
      this.num('', () => Math.round(activeStyle(ed).opacity * 100), (v, f) => setStyle(ed, { opacity: Math.max(0, Math.min(100, v)) / 100 }, f ? 'Opacity' : false), { min: 0, max: 100, suffix: '%', title: 'Opacity', icon: 'outline' })));
    if (!ids.length) return;
    // Transform quick fields
    const wb = () => selectionBounds(s, ids) ?? { x: 0, y: 0, w: 0, h: 0 };
    const move = (axis: 'x' | 'y', v: number, f: boolean) => { const b = wb(), d = v - (axis === 'x' ? b.x : b.y); for (const id of ids) translateWorld(s, id, axis === 'x' ? d : 0, axis === 'y' ? d : 0); s.emit('change'); if (f) s.commit('Move'); };
    const single = ids.length === 1 ? s.get(ids[0])! : null;
    const size = (axis: 'w' | 'h') => { if (single) { const b = localBounds(s, single.id); return b ? (axis === 'w' ? b.w * Math.abs(single.transform.scaleX) : b.h * Math.abs(single.transform.scaleY)) : 0; } return axis === 'w' ? wb().w : wb().h; };
    this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' },
      this.num('X', () => wb().x, (v, f) => move('x', v, f)), this.num('Y', () => wb().y, (v, f) => move('y', v, f)),
      h('span', { class: 'cb-ro', title: 'Size — edit in Properties/Transform' }, `W ${Math.round(size('w') * 100) / 100}  H ${Math.round(size('h') * 100) / 100}`),
      single ? this.num('∠', () => -single.transform.rotation, (v, f) => { s.update(single.id, { transform: { rotation: -v } }); if (f) s.commit('Rotate'); }, { suffix: '°', title: 'Rotation' }) : null as unknown as HTMLElement,
    ));
    if (single?.type === 'rect') this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, this.num('◜', () => (s.get(single.id) as Extract<VNode, { type: 'rect' }>).radius[0], (v, f) => { s.update(single.id, { radius: [v, v, v, v] } as Partial<VNode>); if (f) s.commit('Corners'); }, { min: 0, title: 'Corner radius (all corners)' })));
    if (single?.type === 'star') this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' },
      this.num('#', () => (s.get(single.id) as StarNode).points, (v, f) => { s.update(single.id, { points: Math.max(3, Math.round(v)) } as Partial<VNode>); if (f) s.commit('Points'); }, { min: 3, title: (single as StarNode).star ? 'Points' : 'Sides' }),
      this.num('◜', () => (s.get(single.id) as StarNode).corner, (v, f) => { s.update(single.id, { corner: Math.max(0, v) } as Partial<VNode>); if (f) s.commit('Corners'); }, { min: 0, title: 'Corner radius' })));
    const a = (m: AlignMode, ic: IconName, t: string) => h('button', { class: 'icon-btn', title: t, onclick: () => align(s, m) }, svgIcon(ICONS[ic]));
    this.el.append(h('span', { class: 'cb-sep' }), h('div', { class: 'cb-group' }, a('left', 'alignL', 'Align left'), a('hcenter', 'alignHC', 'Align horizontal center'), a('right', 'alignR', 'Align right'), a('top', 'alignT', 'Align top'), a('vcenter', 'alignVC', 'Align vertical center'), a('bottom', 'alignB', 'Align bottom')));
  }

  private toolOptions(tool?: ToolId): HTMLElement[] {
    const o = this.ed.options, upd = () => this.ed.hooks.toolOptionsChanged?.();
    switch (tool) {
      case 'pencil': return [this.slider('Smoothness', () => o.pencilSmooth, (v) => { o.pencilSmooth = v; }, 0, 100, 1, '%')];
      case 'polygon': return [this.num('Sides', () => o.polygonSides, (v) => { o.polygonSides = Math.max(3, Math.round(v)); upd(); }, { min: 3, title: 'Sides (↑/↓ while drawing)' })];
      case 'star': return [this.num('Points', () => o.starPoints, (v) => { o.starPoints = Math.max(3, Math.round(v)); upd(); }, { min: 3 }), this.num('Inner', () => Math.round(o.starRatio * 100), (v) => { o.starRatio = Math.max(0.01, Math.min(1, v / 100)); }, { min: 1, max: 100, suffix: '%', title: 'Inner radius' })];
      case 'roundrect': return [this.num('Radius', () => o.roundRadius, (v) => { o.roundRadius = Math.max(0, v); }, { min: 0, suffix: 'px' })];
      case 'spiral': return [this.num('Turns', () => o.spiralTurns, (v) => { o.spiralTurns = Math.max(0.25, v); }, { min: 0.25, step: 0.25 }), this.num('Decay', () => o.spiralDecay, (v) => { o.spiralDecay = Math.max(5, Math.min(100, v)); }, { min: 5, max: 100, suffix: '%' })];
      case 'eraser': return [this.num('Size', () => Math.round(o.eraserSize), (v) => { o.eraserSize = Math.max(1, v); }, { min: 1, suffix: 'px', title: 'Eraser size ([ / ])' })];
      case 'arc': return [this.check('Closed', () => o.arcClosed, (v) => { o.arcClosed = v; }), this.check('Concave', () => o.arcConcave, (v) => { o.arcConcave = v; })];
      case 'direct': return [h('span', { class: 'cb-hint' }, 'Shift+C cusp · Shift+S smooth · Shift+L lines · Shift+U curves · Shift+J join · Shift+B break')];
      default: return [];
    }
  }
}

function kindName(n: VNode) {
  const names: Record<string, string> = { path: 'Path', rect: 'Rectangle', ellipse: 'Ellipse', star: 'Star', image: 'Image', text: 'Type', group: 'Group', layer: 'Layer', boolean: 'Compound Shape', radial: 'Radial Array' };
  if (n.type === 'star' && !n.star) return 'Polygon';
  return names[n.type] ?? n.type;
}

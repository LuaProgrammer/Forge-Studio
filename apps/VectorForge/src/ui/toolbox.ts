import type { Editor, ToolId } from '../core/editor';
import { createRadial, topLevelSelection } from '../core/commands';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { keysFor, type Keymap } from './keymap';
import { attachToolCard } from './toolcards';
import { fillStrokeWidget, getPaint, setPaint } from './widgets';

export interface ToolMeta { id: ToolId; name: string; icon: IconName }
export const TOOL_META: Record<ToolId, ToolMeta> = {
  select: { id: 'select', name: 'Selection', icon: 'select' },
  direct: { id: 'direct', name: 'Node (Direct Selection)', icon: 'direct' },
  lasso: { id: 'lasso', name: 'Lasso', icon: 'lasso' },
  pen: { id: 'pen', name: 'Pen', icon: 'pen' },
  addAnchor: { id: 'addAnchor', name: 'Add Anchor Point', icon: 'addAnchor' },
  deleteAnchor: { id: 'deleteAnchor', name: 'Delete Anchor Point', icon: 'deleteAnchor' },
  convertAnchor: { id: 'convertAnchor', name: 'Anchor Point', icon: 'convertAnchor' },
  curvature: { id: 'curvature', name: 'Curvature', icon: 'curvature' },
  pencil: { id: 'pencil', name: 'Pencil', icon: 'pencil' },
  line: { id: 'line', name: 'Line Segment', icon: 'line' },
  arc: { id: 'arc', name: 'Arc', icon: 'arc' },
  spiral: { id: 'spiral', name: 'Spiral', icon: 'spiral' },
  rect: { id: 'rect', name: 'Rectangle', icon: 'rect' },
  roundrect: { id: 'roundrect', name: 'Rounded Rectangle', icon: 'roundrect' },
  ellipse: { id: 'ellipse', name: 'Ellipse', icon: 'ellipse' },
  polygon: { id: 'polygon', name: 'Polygon', icon: 'polygon' },
  star: { id: 'star', name: 'Star', icon: 'star' },
  text: { id: 'text', name: 'Type', icon: 'text' },
  rotate: { id: 'rotate', name: 'Rotate', icon: 'rotateT' },
  reflect: { id: 'reflect', name: 'Reflect', icon: 'reflect' },
  scale: { id: 'scale', name: 'Scale', icon: 'scaleT' },
  shear: { id: 'shear', name: 'Shear', icon: 'shear' },
  eraser: { id: 'eraser', name: 'Eraser', icon: 'eraser' },
  scissors: { id: 'scissors', name: 'Scissors', icon: 'scissors' },
  knife: { id: 'knife', name: 'Knife', icon: 'knife' },
  builder: { id: 'builder', name: 'Shape Builder', icon: 'builder' },
  radial: { id: 'radial', name: 'Radial Menu', icon: 'radial' },
  gradient: { id: 'gradient', name: 'Gradient', icon: 'gradientT' },
  eyedropper: { id: 'eyedropper', name: 'Eyedropper', icon: 'eyedropper' },
  measure: { id: 'measure', name: 'Measure', icon: 'measure' },
  hand: { id: 'hand', name: 'Hand', icon: 'hand' },
  zoom: { id: 'zoom', name: 'Zoom', icon: 'zoomT' },
};

/** Tool groups (Illustrator flyouts), top to bottom. */
export const TOOL_GROUPS: ToolId[][] = [
  ['select'], ['direct', 'lasso'],
  ['pen', 'addAnchor', 'deleteAnchor', 'convertAnchor', 'curvature'], ['pencil'],
  ['line', 'arc', 'spiral'], ['rect', 'roundrect', 'ellipse', 'polygon', 'star'], ['text'],
  ['rotate', 'reflect'], ['scale', 'shear'], ['eraser', 'scissors', 'knife'],
  ['builder', 'radial'], ['gradient'], ['eyedropper', 'measure'], ['hand', 'zoom'],
];

/**
 * Tools panel, Illustrator-style: one tool per group visible, a small triangle marks groups with more.
 * Hold the button (or right-click) for the flyout; Alt+click cycles through the group. Fill/Stroke widget below.
 */
export class Toolbox {
  readonly el: HTMLDivElement;
  private current = new Map<number, ToolId>();
  private buttons = new Map<number, HTMLButtonElement>();
  private flyout: HTMLElement | null = null;

  /** Called when the double-arrow switches between one and two columns (the workspace remembers it). */
  onColumns: (two: boolean) => void = () => {};
  private two = false;
  setColumns(two: boolean) { this.two = two; this.el.classList.toggle('two', two); }

  constructor(private ed: Editor, private keys: Keymap) {
    this.el = h('div', { class: 'toolbox' });
    TOOL_GROUPS.forEach((g, i) => this.current.set(i, g[0]));
    this.render();
    ed.store.on('tool', (id) => this.onTool(id as ToolId));
    document.addEventListener('pointerdown', (e) => { if (this.flyout && !this.flyout.contains(e.target as Node)) this.closeFlyout(); });
  }


  render() {
    const toggle = h('button', { class: 'tb-collapse', title: 'One or two columns' }, svgIcon(ICONS.chevrons, 12));
    toggle.onclick = () => { this.setColumns(!this.two); this.onColumns(this.two); };
    const grid = h('div', { class: 'tb-grid' });
    TOOL_GROUPS.forEach((g, gi) => {
      const b = h('button', { class: `tool-btn${g.length > 1 ? ' has-more' : ''}` });
      this.buttons.set(gi, b);
      attachToolCard(b);
      this.paintButton(gi);
      let timer = 0;
      b.onpointerdown = (e) => {
        if (e.button !== 0) return;
        timer = window.setTimeout(() => { timer = 0; this.openFlyout(gi, b); }, 320);
      };
      b.onpointerup = (e) => {
        if (!timer) return;
        clearTimeout(timer); timer = 0;
        if (e.altKey && g.length > 1) { const i = g.indexOf(this.current.get(gi)!); this.current.set(gi, g[(i + 1) % g.length]); }
        this.pick(this.current.get(gi)!);
      };
      b.oncontextmenu = (e) => { e.preventDefault(); if (g.length > 1) this.openFlyout(gi, b); };
      grid.append(b);
    });
    const paintBtns = h('div', { class: 'tb-paintmodes' },
      h('button', { class: 'pm', title: 'Color', onclick: () => { const p = getPaint(this.ed); setPaint(this.ed, p.type === 'solid' ? p : { type: 'solid', color: p.type === 'none' ? '#ffffff' : p.stops[0].color, alpha: 1 }, 'Color'); } }, h('i', { class: 'pm-color' })),
      h('button', { class: 'pm', title: 'Gradient', onclick: () => { const p = getPaint(this.ed); if (p.type !== 'linear' && p.type !== 'radial') setPaint(this.ed, { type: 'linear', x1: 0, y1: 50, x2: 100, y2: 50, stops: [{ offset: 0, color: p.type === 'solid' ? p.color : '#ffffff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] }, 'Gradient'); } }, h('i', { class: 'pm-grad' })),
      h('button', { class: 'pm', title: 'None', onclick: () => setPaint(this.ed, { type: 'none' }, 'None') }, h('i', { class: 'pm-none' })),
    );
    this.el.replaceChildren(toggle, grid, h('div', { class: 'tb-sep' }), fillStrokeWidget(this.ed, 'big'), paintBtns);
  }

  private paintButton(gi: number) {
    const id = this.current.get(gi)!, b = this.buttons.get(gi)!;
    b.replaceChildren(svgIcon(ICONS[TOOL_META[id].icon], 20));
    b.removeAttribute('title');
    b.dataset.tool = id;
    b.dataset.name = TOOL_META[id].name;
    b.dataset.icon = TOOL_META[id].icon;
    b.dataset.keys = keysFor(`tool.${id}`).join(' ');
    b.classList.toggle('active', this.ed.tool?.id === id);
  }

  pick(id: ToolId) {
    // The radial button wraps a selection in a radial array; with nothing selected it's the drawing tool.
    if (id === 'radial' && topLevelSelection(this.ed.store).length) { createRadial(this.ed.store); return; }
    this.ed.setTool(id);
  }

  private onTool(id: ToolId) {
    const gi = TOOL_GROUPS.findIndex((g) => g.includes(id));
    if (gi >= 0) this.current.set(gi, id);
    for (const k of this.buttons.keys()) this.paintButton(k);
  }

  private openFlyout(gi: number, b: HTMLElement) {
    this.closeFlyout();
    const r = b.getBoundingClientRect();
    const fly = h('div', { class: 'flyout', style: { left: `${r.right + 4}px`, top: `${r.top}px` } }, ...TOOL_GROUPS[gi].map((id) => {
      const k = this.keys.label(`tool.${id}`);
      const it = h('button', { class: `fly-item${this.ed.tool?.id === id ? ' active' : ''}` }, svgIcon(ICONS[TOOL_META[id].icon], 16), h('span', {}, TOOL_META[id].name), k ? h('kbd', {}, k) : null);
      it.onclick = () => { this.current.set(gi, id); this.pick(id); this.paintButton(gi); this.closeFlyout(); };
      return it;
    }));
    document.body.append(fly);
    this.flyout = fly;
  }
  private closeFlyout() { this.flyout?.remove(); this.flyout = null; }
}

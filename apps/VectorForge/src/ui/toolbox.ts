import type { Editor, ToolId } from '../core/editor';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { keysFor, type Keymap } from './keymap';
import { attachToolCard } from './toolcards';
import { PREFS, setPrefs as PREFS_SET } from './prefs';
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
  bucket: { id: 'bucket', name: 'Paint Bucket', icon: 'bucket' },
  tweak: { id: 'tweak', name: 'Tweak', icon: 'tweak' },
  spray: { id: 'spray', name: 'Spray', icon: 'spray' },
  calligraphy: { id: 'calligraphy', name: 'Calligraphy', icon: 'calligraphy' },
  gradient: { id: 'gradient', name: 'Gradient', icon: 'gradientT' },
  eyedropper: { id: 'eyedropper', name: 'Eyedropper', icon: 'eyedropper' },
  measure: { id: 'measure', name: 'Measure', icon: 'measure' },
  hand: { id: 'hand', name: 'Hand', icon: 'hand' },
  zoom: { id: 'zoom', name: 'Zoom', icon: 'zoomT' },
};

/** Tool groups (Illustrator flyouts), top to bottom. */
export const TOOL_GROUPS: ToolId[][] = [
  ['select'], ['direct', 'lasso'],
  ['pen', 'addAnchor', 'deleteAnchor', 'convertAnchor', 'curvature'], ['pencil', 'calligraphy'],
  ['line', 'arc', 'spiral'], ['rect', 'roundrect', 'ellipse', 'polygon', 'star'], ['text'],
  ['rotate', 'reflect'], ['scale', 'shear'], ['eraser', 'scissors', 'knife'],
  ['tweak', 'spray'], ['builder'], ['gradient', 'bucket'], ['eyedropper', 'measure'], ['hand', 'zoom'],
];

/** The user's arrangement (Preferences: `toolLayout`), with unknown ids dropped and any missing tool appended. */
export function toolGroups(): ToolId[][] {
  const saved = PREFS.toolLayout;
  if (!saved?.length) return TOOL_GROUPS.map((g) => [...g]);
  const known = new Set(TOOL_GROUPS.flat());
  const seen = new Set<ToolId>();
  const out = saved.map((g) => g.filter((id): id is ToolId => known.has(id as ToolId) && !seen.has(id as ToolId) && (seen.add(id as ToolId), true))).filter((g) => g.length);
  for (const id of TOOL_GROUPS.flat()) if (!seen.has(id)) out.push([id]);
  return out;
}

/**
 * Tools panel, Illustrator-style: one tool per group visible, a small triangle marks groups with more.
 * Hold the button (or right-click) for the flyout; Alt+click cycles through the group. Fill/Stroke widget below.
 * Arrange it freely: drag a tool between others to move it, onto another tool to group them, and drag a tool out of
 * a flyout onto the panel to give it its own button. Window › Reset Tools Panel undoes it all.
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
    this.render();
    ed.store.on('tool', (id) => this.onTool(id as ToolId));
    document.addEventListener('pointerdown', (e) => { if (this.flyout && !this.flyout.contains(e.target as Node)) this.closeFlyout(); });
  }


  private groups: ToolId[][] = [];
  private save() { PREFS_SET({ toolLayout: this.groups.map((g) => [...g]) }); this.render(); }
  resetLayout() { PREFS_SET({ toolLayout: undefined }); this.render(); }

  /** Drag a tool (from the panel or a flyout): between buttons = move, onto a button = join its group. */
  private dragTool(e: PointerEvent, id: ToolId, from: HTMLElement, click: () => void) {
    if (e.button !== 0) return false;
    const x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null, mark: HTMLElement | null = null;
    const grid = this.el.querySelector('.tb-grid') as HTMLElement;
    const target = (x: number, y: number): { kind: 'join'; gi: number; el: HTMLElement } | { kind: 'at'; index: number } | null => {
      const el = document.elementFromPoint(x, y) as HTMLElement | null;
      const btn = el?.closest('.tool-btn') as HTMLElement | null;
      const gr = grid.getBoundingClientRect();
      if (btn && grid.contains(btn)) {
        const r = btn.getBoundingClientRect(), gi = +btn.dataset.gi!;
        // The middle of a button joins its group; its top or bottom edge goes before / after it.
        if (y > r.top + r.height * 0.28 && y < r.bottom - r.height * 0.28) return { kind: 'join', gi, el: btn };
        return { kind: 'at', index: y < r.top + r.height / 2 ? gi : gi + 1 };
      }
      if (x >= gr.left - 20 && x <= gr.right + 20 && y >= gr.top - 10 && y <= gr.bottom + 30) {
        const btns = [...grid.querySelectorAll<HTMLElement>('.tool-btn')];
        return { kind: 'at', index: btns.filter((b) => b.getBoundingClientRect().top + b.offsetHeight / 2 < y).length };
      }
      return null;
    };
    const mv = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 6) return;
        ghost = h('div', { class: 'drag-ghost' }, svgIcon(ICONS[TOOL_META[id].icon], 16), TOOL_META[id].name);
        document.body.append(ghost);
        this.el.classList.add('arranging');
      }
      ghost.style.left = `${ev.clientX + 12}px`; ghost.style.top = `${ev.clientY + 8}px`;
      mark?.classList.remove('join-hot', 'drop-before', 'drop-after');
      const t = target(ev.clientX, ev.clientY);
      const btns = [...grid.querySelectorAll<HTMLElement>('.tool-btn')];
      if (t?.kind === 'join') { mark = t.el; mark.classList.add('join-hot'); }
      else if (t?.kind === 'at') { mark = btns[t.index] ?? btns[btns.length - 1] ?? null; mark?.classList.add(btns[t.index] ? 'drop-before' : 'drop-after'); }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv, true);
      window.removeEventListener('pointerup', up, true);
      mark?.classList.remove('join-hot', 'drop-before', 'drop-after');
      this.el.classList.remove('arranging');
      if (!ghost) { click(); return; }
      ghost.remove();
      this.closeFlyout();
      const t = target(ev.clientX, ev.clientY);
      if (!t) return;
      const src = this.groups.findIndex((g) => g.includes(id));
      if (t.kind === 'join') {
        if (t.gi === src) return;
        const dest = this.groups[t.gi];
        this.groups[src] = this.groups[src].filter((x) => x !== id);
        dest.push(id);
        this.current.clear();
      } else {
        const alone = this.groups[src].length === 1;
        if (alone && (t.index === src || t.index === src + 1)) return;
        this.groups[src] = this.groups[src].filter((x) => x !== id);
        this.groups.splice(t.index, 0, [id]);
        this.current.clear();
      }
      this.groups = this.groups.filter((g) => g.length);
      this.save();
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', up, true);
    void from;
    return true;
  }

  render() {
    this.groups = toolGroups();
    this.groups.forEach((g, i) => { if (!this.current.has(i) || !g.includes(this.current.get(i)!)) this.current.set(i, g.includes(this.ed.tool?.id as ToolId) ? (this.ed.tool!.id as ToolId) : g[0]); });
    for (const k of [...this.current.keys()]) if (k >= this.groups.length) this.current.delete(k);
    this.buttons.clear();
    const toggle = h('button', { class: 'tb-collapse', title: 'One or two columns' }, svgIcon(ICONS.chevrons, 12));
    toggle.onclick = () => { this.setColumns(!this.two); this.onColumns(this.two); };
    const grid = h('div', { class: 'tb-grid' });
    this.groups.forEach((g, gi) => {
      const b = h('button', { class: `tool-btn${g.length > 1 ? ' has-more' : ''}` });
      b.dataset.gi = String(gi);
      this.buttons.set(gi, b);
      attachToolCard(b);
      this.paintButton(gi);
      let timer = 0, alt = false;
      b.onpointerdown = (e) => {
        if (e.button !== 0) return;
        alt = e.altKey;
        timer = window.setTimeout(() => { timer = 0; this.openFlyout(gi, b); }, 320);
        // Dragging moves the tool; a plain click picks it.
        this.dragTool(e, this.current.get(gi)!, b, () => {
          if (!timer) return;
          clearTimeout(timer); timer = 0;
          if (alt && g.length > 1) { const i = g.indexOf(this.current.get(gi)!); this.current.set(gi, g[(i + 1) % g.length]); }
          this.pick(this.current.get(gi)!);
        });
        const cancel = () => { clearTimeout(timer); timer = 0; window.removeEventListener('pointermove', far, true); };
        const far = (ev: PointerEvent) => { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 6) cancel(); };
        window.addEventListener('pointermove', far, true);
        window.addEventListener('pointerup', () => window.removeEventListener('pointermove', far, true), { once: true, capture: true });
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

  pick(id: ToolId) { this.ed.setTool(id); }

  private onTool(id: ToolId) {
    const gi = this.groups.findIndex((g) => g.includes(id));
    if (gi >= 0) this.current.set(gi, id);
    for (const k of this.buttons.keys()) this.paintButton(k);
  }

  private openFlyout(gi: number, b: HTMLElement) {
    this.closeFlyout();
    const r = b.getBoundingClientRect();
    const fly = h('div', { class: 'flyout', style: { left: `${r.right + 4}px`, top: `${r.top}px` } }, ...this.groups[gi].map((id) => {
      const k = this.keys.label(`tool.${id}`);
      const it = h('button', { class: `fly-item${this.ed.tool?.id === id ? ' active' : ''}`, title: 'Click to use · drag onto the tools panel to give it its own button' }, svgIcon(ICONS[TOOL_META[id].icon], 16), h('span', {}, TOOL_META[id].name), k ? h('kbd', {}, k) : null);
      it.onpointerdown = (e) => { e.stopPropagation(); this.dragTool(e, id, it, () => { this.current.set(gi, id); this.pick(id); this.paintButton(gi); this.closeFlyout(); }); };
      return it;
    }), h('div', { class: 'fly-hint' }, 'Drag a tool onto the panel to separate it'));
    document.body.append(fly);
    this.flyout = fly;
  }
  private closeFlyout() { this.flyout?.remove(); this.flyout = null; }
}

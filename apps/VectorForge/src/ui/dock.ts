import { h, svgIcon } from './dom';
import { ICONS } from './icons';
import { PREFS, setPrefs, type DockState } from './prefs';

export interface PanelDef { id: string; title: string; el: HTMLElement }

export const DEFAULT_DOCK: DockState = {
  width: 272,
  groups: [
    { tabs: ['properties', 'layers'], active: 'properties', height: 46 },
    { tabs: ['color', 'swatches', 'gradient'], active: 'color', height: 22 },
    { tabs: ['stroke', 'transparency'], active: 'stroke', collapsed: true },
    { tabs: ['transform', 'align', 'pathfinder'], active: 'pathfinder', height: 32 },
  ],
};

/**
 * The panel dock on the right, Illustrator-style: stacked groups of tabbed panels. Click a tab to bring it to the
 * front, double-click the tab strip to collapse a group, drag a tab onto another group's strip to move it, drag the
 * bar between groups to resize. Window menu opens any panel. The layout is remembered.
 */
export class Dock {
  readonly el: HTMLElement;
  private panels = new Map<string, PanelDef>();
  private state: DockState;

  constructor(defs: PanelDef[]) {
    for (const d of defs) this.panels.set(d.id, d);
    this.state = sanitize(PREFS.dock ?? DEFAULT_DOCK, [...this.panels.keys()]);
    this.el = h('aside', { class: 'dock' });
    this.render();
  }

  private save() { setPrefs({ dock: JSON.parse(JSON.stringify(this.state)) }); }

  isOpen(id: string) { return this.state.groups.some((g) => g.tabs.includes(id)); }

  /** Bring a panel forward (opening it in the last group if closed). */
  open(id: string) {
    if (!this.panels.has(id)) return;
    let g = this.state.groups.find((x) => x.tabs.includes(id));
    if (!g) { g = this.state.groups[this.state.groups.length - 1] ?? { tabs: [], active: id }; if (!this.state.groups.includes(g)) this.state.groups.push(g); g.tabs.push(id); }
    g.active = id; g.collapsed = false;
    this.save(); this.render();
  }
  toggle(id: string) { if (this.isOpen(id)) this.close(id); else this.open(id); }
  close(id: string) {
    for (const g of this.state.groups) { const i = g.tabs.indexOf(id); if (i >= 0) { g.tabs.splice(i, 1); if (g.active === id) g.active = g.tabs[0]; } }
    this.state.groups = this.state.groups.filter((g) => g.tabs.length);
    this.save(); this.render();
  }
  reset() { this.state = JSON.parse(JSON.stringify(DEFAULT_DOCK)); this.save(); this.render(); }

  render() {
    this.el.style.width = `${this.state.width}px`;
    const rz = h('div', { class: 'dock-resize', title: 'Drag to resize the panels' });
    rz.onpointerdown = (e) => {
      rz.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = this.state.width;
      rz.onpointermove = (ev) => { this.state.width = Math.max(220, Math.min(520, w0 - (ev.clientX - x0))); this.el.style.width = `${this.state.width}px`; };
      rz.onpointerup = () => { rz.onpointermove = null; this.save(); };
    };
    const groups = this.state.groups.map((g, gi) => {
      const strip = h('div', { class: 'dock-tabs' });
      for (const id of g.tabs) {
        const p = this.panels.get(id)!;
        const t = h('button', { class: `dock-tab${g.active === id && !g.collapsed ? ' active' : ''}`, draggable: 'true' }, p.title,
          h('span', { class: 'x', title: 'Close panel', onclick: (e: Event) => { e.stopPropagation(); this.close(id); } }, svgIcon(ICONS.close, 10)));
        t.onclick = () => { g.active = id; g.collapsed = false; this.save(); this.render(); };
        t.ondragstart = (e) => { e.dataTransfer!.setData('application/x-vf-panel', id); };
        strip.append(t);
      }
      strip.ondblclick = (e) => { if ((e.target as HTMLElement).closest('.dock-tab') && !g.collapsed) return; g.collapsed = !g.collapsed; this.save(); this.render(); };
      strip.ondragover = (e) => { if (e.dataTransfer?.types.includes('application/x-vf-panel')) { e.preventDefault(); strip.classList.add('drop'); } };
      strip.ondragleave = () => strip.classList.remove('drop');
      strip.ondrop = (e) => {
        const id = e.dataTransfer?.getData('application/x-vf-panel'); strip.classList.remove('drop');
        if (!id) return;
        for (const og of this.state.groups) { const i = og.tabs.indexOf(id); if (i >= 0) { og.tabs.splice(i, 1); if (og.active === id) og.active = og.tabs[0]; } }
        g.tabs.push(id); g.active = id; g.collapsed = false;
        this.state.groups = this.state.groups.filter((x) => x.tabs.length);
        this.save(); this.render();
      };
      const fold = h('button', { class: 'dock-fold', title: g.collapsed ? 'Expand' : 'Collapse' }, g.collapsed ? '▸' : '▾');
      fold.onclick = () => { g.collapsed = !g.collapsed; this.save(); this.render(); };
      const body = h('div', { class: 'dock-body' });
      if (!g.collapsed && g.active) body.append(this.panels.get(g.active)!.el);
      const grp = h('section', { class: `dock-group${g.collapsed ? ' collapsed' : ''}` }, h('header', {}, strip, fold), body);
      if (!g.collapsed) grp.style.flex = `${g.height ?? 25} 1 0`;
      const out: HTMLElement[] = [grp];
      // Resizer under each open group (except the last open one)
      if (!g.collapsed && gi < this.state.groups.length - 1) {
        const bar = h('div', { class: 'dock-split' });
        bar.onpointerdown = (e) => {
          const next = this.state.groups.slice(gi + 1).find((x) => !x.collapsed);
          if (!next) return;
          bar.setPointerCapture(e.pointerId);
          const total = this.el.querySelector('.dock-groups')!.clientHeight || 1;
          const y0 = e.clientY, a0 = g.height ?? 25, b0 = next.height ?? 25;
          const sum = this.state.groups.filter((x) => !x.collapsed).reduce((s, x) => s + (x.height ?? 25), 0);
          bar.onpointermove = (ev) => {
            const d = ((ev.clientY - y0) / total) * sum;
            g.height = Math.max(6, a0 + d); next.height = Math.max(6, b0 - d);
            const els = this.el.querySelectorAll<HTMLElement>('.dock-group');
            els[gi].style.flex = `${g.height} 1 0`;
            els[this.state.groups.indexOf(next)].style.flex = `${next.height} 1 0`;
          };
          bar.onpointerup = () => { bar.onpointermove = null; this.save(); };
        };
        out.push(bar);
      }
      return out;
    }).flat();
    this.el.replaceChildren(rz, h('div', { class: 'dock-groups' }, ...groups));
  }
}

function sanitize(s: DockState, known: string[]): DockState {
  const seen = new Set<string>();
  const groups = s.groups.map((g) => ({ ...g, tabs: g.tabs.filter((t) => known.includes(t) && !seen.has(t) && (seen.add(t), true)) })).filter((g) => g.tabs.length);
  for (const g of groups) if (!g.tabs.includes(g.active)) g.active = g.tabs[0];
  return { width: s.width || DEFAULT_DOCK.width, groups: groups.length ? groups : JSON.parse(JSON.stringify(DEFAULT_DOCK.groups)) };
}

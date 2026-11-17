import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { modal } from './dialogs';
import { PREFS, setPrefs } from './prefs';

export interface PanelDef { id: string; title: string; icon: IconName; el: HTMLElement }

interface Group { tabs: string[]; active: string; collapsed?: boolean; height?: number }
interface Floating { tabs: string[]; active: string; x: number; y: number; w: number; h: number; collapsed?: boolean }
interface Column { width: number; groups: Group[] }
/** Where every panel lives: two docks, the quick-access icon strip (with its open pop-outs) and floating windows. */
export interface Layout {
  left: Column;
  right: Column;
  strip: string[];
  open: string[];
  floats: Floating[];
  controlBar: boolean;
  taskBar: boolean;
  toolsTwoColumns: boolean;
}
export interface WorkspacePrefs { current: string; layouts: Record<string, Layout>; custom: string[] }

const ESSENTIALS: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [{ tabs: ['properties', 'layers'], active: 'properties' }] },
  strip: ['fillstroke', 'transformalign', 'pathfinder'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
const CLASSIC: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [
    { tabs: ['fillstroke'], active: 'fillstroke', height: 55 },
    { tabs: ['layers'], active: 'layers', height: 45 },
  ] },
  strip: ['properties', 'transformalign', 'pathfinder'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
export const BUILTIN_WORKSPACES: Record<string, Layout> = { Essentials: ESSENTIALS, 'Essentials Classic': CLASSIC };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
type Spot = { kind: 'group'; g: Group } | { kind: 'gap'; side: 'left' | 'right'; at: number } | { kind: 'strip'; at: number } | { kind: 'float'; f: Floating } | { kind: 'loose'; x: number; y: number };

/**
 * Panels, Illustrator-style: docked in tab groups on either side, iconized on the quick-access strip (click an icon to
 * pop the panel out; it stays open until you close it) or floating. Drag any tab or strip icon to move it: onto a tab
 * strip to join that group, between groups for a new group, onto the strip to iconize, anywhere else to float.
 * Every panel menu (≡) has Float / Dock / Pin to sidebar / Close. The arrangement is the current workspace.
 */
export class PanelHost {
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  readonly strip: HTMLElement;
  readonly layer: HTMLElement;
  private panels = new Map<string, PanelDef>();
  layout: Layout;
  onLayout: (l: Layout) => void = () => {};
  private menuEl: HTMLElement | null = null;

  constructor(defs: PanelDef[]) {
    for (const d of defs) this.panels.set(d.id, d);
    const ws = workspacePrefs();
    this.layout = this.sanitize(ws.layouts[ws.current] ?? BUILTIN_WORKSPACES[ws.current] ?? ESSENTIALS);
    this.left = h('aside', { class: 'dock left' });
    this.right = h('aside', { class: 'dock right' });
    this.strip = h('div', { class: 'qstrip' });
    this.layer = h('div', { class: 'float-layer' });
    document.addEventListener('pointerdown', (e) => { if (this.menuEl && !this.menuEl.contains(e.target as Node)) this.closeMenu(); }, true);
    window.addEventListener('resize', () => this.placeFlyouts());
    this.render();
  }

  get current() { return workspacePrefs().current; }

  // ───────────── queries ─────────────
  private allGroups(): Group[] { return [...this.layout.left.groups, ...this.layout.right.groups]; }
  where(id: string): 'dock' | 'strip' | 'float' | null {
    if (this.allGroups().some((g) => g.tabs.includes(id))) return 'dock';
    if (this.layout.strip.includes(id)) return 'strip';
    if (this.layout.floats.some((f) => f.tabs.includes(id))) return 'float';
    return null;
  }
  /** Is the panel showing (docked & active, popped out, or floating & active)? */
  isOpen(id: string) {
    const w = this.where(id);
    if (w === 'strip') return this.layout.open.includes(id);
    return w !== null;
  }

  // ───────────── commands ─────────────
  /** Bring a panel forward wherever it lives; a closed panel opens floating. */
  open(id: string) {
    if (!this.panels.has(id)) return;
    const L = this.layout;
    const g = this.allGroups().find((x) => x.tabs.includes(id));
    if (g) { g.active = id; g.collapsed = false; }
    else if (L.strip.includes(id)) { if (!L.open.includes(id)) L.open.push(id); }
    else {
      const f = L.floats.find((x) => x.tabs.includes(id));
      if (f) { f.active = id; f.collapsed = false; L.floats = [...L.floats.filter((x) => x !== f), f]; }
      else this.floatAt(id, window.innerWidth - L.right.width - 330 - L.floats.length * 24, 110 + L.floats.length * 24);
    }
    this.commit();
  }
  toggle(id: string) { if (this.isOpen(id)) this.close(id); else this.open(id); }
  /** Close: a pop-out folds back into its icon; any other panel goes away (Window menu brings it back). */
  close(id: string) {
    const L = this.layout;
    if (L.strip.includes(id) && L.open.includes(id)) L.open = L.open.filter((x) => x !== id);
    else this.detach(id);
    this.commit();
  }
  float(id: string) { const r = this.panels.get(id)!.el.getBoundingClientRect(); this.floatAt(id, Math.max(60, r.left - 20 || 300), Math.max(80, r.top - 20 || 120)); this.commit(); }
  pinToStrip(id: string, at = this.layout.strip.length) { this.detach(id); this.layout.strip.splice(Math.min(at, this.layout.strip.length), 0, id); this.layout.open = this.layout.open.filter((x) => x !== id); this.commit(); }
  dock(id: string, side: 'left' | 'right') { this.detach(id); this.layout[side].groups.push({ tabs: [id], active: id }); this.commit(); }

  private floatAt(id: string, x: number, y: number) {
    this.detach(id);
    this.layout.floats.push({ tabs: [id], active: id, x: Math.round(x), y: Math.round(y), w: 260, h: 340 });
  }

  /** Take a panel out of wherever it is (empty groups are pruned later). */
  private detach(id: string) {
    const L = this.layout;
    const out = (o: { tabs: string[]; active: string }) => { const i = o.tabs.indexOf(id); if (i >= 0) { o.tabs.splice(i, 1); if (o.active === id) o.active = o.tabs[Math.max(0, i - 1)] ?? ''; } };
    for (const g of this.allGroups()) out(g);
    for (const f of L.floats) out(f);
    L.strip = L.strip.filter((x) => x !== id);
    L.open = L.open.filter((x) => x !== id);
  }

  private prune() {
    const L = this.layout;
    L.left.groups = L.left.groups.filter((g) => g.tabs.length);
    L.right.groups = L.right.groups.filter((g) => g.tabs.length);
    L.floats = L.floats.filter((f) => f.tabs.length);
  }

  private commit() {
    this.prune();
    const ws = workspacePrefs();
    ws.layouts[ws.current] = clone(this.layout);
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    this.render();
    this.onLayout(this.layout);
  }

  /** Change a layout flag (control bar, task bar, tool columns) and remember it in the workspace. */
  setFlag(k: 'controlBar' | 'taskBar' | 'toolsTwoColumns', v: boolean) { this.layout[k] = v; this.commit(); }

  // ───────────── workspaces ─────────────
  workspaces(): string[] { return [...Object.keys(BUILTIN_WORKSPACES), ...workspacePrefs().custom]; }
  switchWorkspace(name: string) {
    const ws = workspacePrefs();
    if (!this.workspaces().includes(name)) return;
    ws.current = name;
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    this.layout = this.sanitize(ws.layouts[name] ?? BUILTIN_WORKSPACES[name] ?? ESSENTIALS);
    this.render();
    this.onLayout(this.layout);
  }
  /** Back to the workspace as it was saved (built-ins: as shipped). */
  resetWorkspace(name = this.current) {
    const ws = workspacePrefs();
    const base = BUILTIN_WORKSPACES[name] ?? ws.layouts[`__saved:${name}`];
    if (!base) return;
    ws.layouts[name] = clone(base);
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    if (name === this.current) { this.layout = this.sanitize(base); this.render(); this.onLayout(this.layout); }
  }
  saveAs(name: string) {
    const ws = workspacePrefs();
    name = name.trim();
    if (!name || BUILTIN_WORKSPACES[name]) return false;
    if (!ws.custom.includes(name)) ws.custom.push(name);
    ws.layouts[name] = clone(this.layout);
    ws.layouts[`__saved:${name}`] = clone(this.layout);
    ws.current = name;
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    return true;
  }
  deleteWorkspace(name: string) {
    const ws = workspacePrefs();
    ws.custom = ws.custom.filter((x) => x !== name);
    delete ws.layouts[name]; delete ws.layouts[`__saved:${name}`];
    if (ws.current === name) ws.current = 'Essentials';
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    if (this.current === 'Essentials') this.switchWorkspace('Essentials');
  }
  renameWorkspace(from: string, to: string) {
    const ws = workspacePrefs();
    to = to.trim();
    if (!to || BUILTIN_WORKSPACES[to] || ws.custom.includes(to) || !ws.custom.includes(from)) return false;
    ws.custom = ws.custom.map((x) => (x === from ? to : x));
    for (const k of [from, `__saved:${from}`]) if (ws.layouts[k]) { ws.layouts[k.replace(from, to)] = ws.layouts[k]; delete ws.layouts[k]; }
    if (ws.current === from) ws.current = to;
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    return true;
  }

  /** The workspace switcher (menu bar, right side). */
  switcher(): HTMLElement {
    const b = h('button', { class: 'ws-switch', title: 'Switch workspace' });
    const paint = () => b.replaceChildren(svgIcon(ICONS.workspace, 14), h('span', {}, this.current), svgIcon(ICONS.chevronDown, 10));
    paint();
    this.onLayoutListeners.push(paint);
    b.onclick = (e) => {
      e.stopPropagation();
      const r = b.getBoundingClientRect();
      this.showMenu(r.right - 220, r.bottom + 2, [
        ...this.workspaces().map((n) => ({ label: n, check: n === this.current, run: () => this.switchWorkspace(n) })),
        null,
        { label: `Reset ${this.current}`, run: () => this.resetWorkspace() },
        { label: 'New Workspace…', run: () => this.newWorkspaceDialog() },
        { label: 'Manage Workspaces…', run: () => this.manageDialog() },
      ]);
    };
    return b;
  }
  private onLayoutListeners: (() => void)[] = [];

  newWorkspaceDialog() {
    const inp = h('input', { type: 'text', value: `${this.current} copy` });
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') ok(); };
    const ok = () => { if (this.saveAs(inp.value)) { close(); this.render(); this.onLayout(this.layout); } else inp.focus(); };
    const close = modal('New Workspace', h('div', { class: 'form' }, h('p', { class: 'hint' }, 'Saves the panels as they are now: docks, the icon strip and its open panels, floating panels, the control bar and the task bar.'),
      h('div', { class: 'prow' }, h('label', {}, 'Name'), inp), h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: ok }, 'OK'))));
    setTimeout(() => inp.select(), 30);
  }

  manageDialog() {
    const list = h('div', { class: 'ws-list' });
    const fill = () => list.replaceChildren(...this.workspaces().map((n) => {
      const builtin = !!BUILTIN_WORKSPACES[n];
      const name = h('input', { type: 'text', value: n, disabled: builtin });
      name.onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter') name.blur(); };
      name.onchange = () => { if (!this.renameWorkspace(n, name.value)) name.value = n; fill(); this.onLayout(this.layout); };
      return h('div', { class: 'ws-row' }, name, builtin ? h('span', { class: 'hint' }, 'built-in') : h('button', { class: 'icon-btn small', title: 'Delete workspace', onclick: () => { this.deleteWorkspace(n); fill(); this.onLayout(this.layout); } }, svgIcon(ICONS.trash, 14)));
    }));
    fill();
    modal('Manage Workspaces', h('div', { class: 'form' }, list, h('div', { class: 'row end' }, h('button', { class: 'btn', onclick: () => this.newWorkspaceDialog() }, 'New Workspace…'))));
  }

  // ───────────── rendering ─────────────
  render() {
    const L = this.layout;
    this.renderDock('left', this.left);
    this.renderDock('right', this.right);
    // Strip
    this.strip.replaceChildren(...L.strip.map((id) => {
      const p = this.panels.get(id)!;
      const b = h('button', { class: `qs-btn${L.open.includes(id) ? ' on' : ''}`, title: p.title }, svgIcon(ICONS[p.icon], 18));
      b.dataset.panel = id;
      b.onpointerdown = (e) => this.dragFrom(e, id, () => { if (L.open.includes(id)) L.open = L.open.filter((x) => x !== id); else L.open.push(id); this.commit(); });
      b.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, id); };
      return b;
    }));
    this.strip.hidden = !L.strip.length;
    // Pop-outs and floating panels share the overlay layer.
    const pops = L.strip.filter((id) => L.open.includes(id)).map((id) => {
      const body = h('div', { class: 'dock-body' }, this.panels.get(id)!.el);
      const head = h('header', { class: 'fp-head' }, this.tabStrip([id], id, { pop: true }), this.headBtns(id, () => { L.open = L.open.filter((x) => x !== id); this.commit(); }));
      const w = h('div', { class: 'pop-panel' }, head, body);
      w.dataset.panel = id;
      return w;
    });
    const floats = L.floats.map((f) => {
      const body = h('div', { class: 'dock-body' });
      if (!f.collapsed) body.append(this.panels.get(f.active)!.el);
      const tabs = this.tabStrip(f.tabs, f.active, { float: f });
      const head = h('header', { class: 'fp-head' }, tabs, this.headBtns(f.active, () => { for (const id of [...f.tabs]) this.detach(id); this.commit(); }));
      const box = h('div', { class: `float-panel${f.collapsed ? ' collapsed' : ''}`, style: { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: f.collapsed ? 'auto' : `${f.h}px` } }, head, body);
      box.onpointerdown = () => { if (L.floats[L.floats.length - 1] !== f) { L.floats = [...L.floats.filter((x) => x !== f), f]; box.parentElement?.append(box); } };
      head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('button')) { f.collapsed = !f.collapsed; this.commit(); } };
      head.onpointerdown = (e) => { if ((e.target as HTMLElement).closest('button')) return; this.moveFloat(e, f, box); };
      const rz = h('div', { class: 'fp-resize', title: 'Resize' });
      rz.onpointerdown = (e) => {
        e.stopPropagation(); rz.setPointerCapture(e.pointerId);
        const x0 = e.clientX, y0 = e.clientY, w0 = f.w, h0 = f.h;
        rz.onpointermove = (ev) => { f.w = Math.max(200, w0 + ev.clientX - x0); f.h = Math.max(120, h0 + ev.clientY - y0); box.style.width = `${f.w}px`; box.style.height = `${f.h}px`; };
        rz.onpointerup = () => { rz.onpointermove = null; this.commit(); };
      };
      if (!f.collapsed) box.append(rz);
      return box;
    });
    this.layer.replaceChildren(...pops, ...floats);
    requestAnimationFrame(() => this.placeFlyouts());
    for (const fn of this.onLayoutListeners) fn();
  }

  /** Pop-outs sit just left of the strip, each level with its icon (pushed down when they would overlap). */
  private placeFlyouts() {
    const sr = this.strip.getBoundingClientRect();
    let floor = 0;
    this.layer.querySelectorAll<HTMLElement>('.pop-panel').forEach((w) => {
      const icon = this.strip.querySelector<HTMLElement>(`[data-panel="${w.dataset.panel}"]`);
      const top = Math.max(floor, icon ? icon.getBoundingClientRect().top : sr.top);
      w.style.right = `${window.innerWidth - sr.left + 2}px`;
      const maxTop = Math.max(sr.top, window.innerHeight - 40 - w.offsetHeight);
      w.style.top = `${Math.min(top, maxTop)}px`;
      floor = Math.min(top, maxTop) + w.offsetHeight + 4;
    });
  }

  private headBtns(id: string, close: () => void) {
    const m = h('button', { class: 'dock-menu', title: 'Panel menu' }, svgIcon(ICONS.menu, 12));
    m.onclick = (e) => { e.stopPropagation(); const r = m.getBoundingClientRect(); this.panelMenu(r.right - 200, r.bottom + 2, id); };
    const x = h('button', { class: 'dock-menu', title: 'Close' }, svgIcon(ICONS.close, 10));
    x.onclick = (e) => { e.stopPropagation(); close(); };
    return h('div', { class: 'head-btns' }, m, x);
  }

  private tabStrip(tabs: string[], active: string, ctx: { group?: Group; float?: Floating; pop?: boolean }) {
    const strip = h('div', { class: 'dock-tabs' });
    if (ctx.group) (strip as HTMLElement & { _spot?: Spot })._spot = { kind: 'group', g: ctx.group };
    if (ctx.float) (strip as HTMLElement & { _spot?: Spot })._spot = { kind: 'float', f: ctx.float };
    for (const id of tabs) {
      const p = this.panels.get(id)!;
      const t = h('button', { class: `dock-tab${id === active && !(ctx.group?.collapsed || ctx.float?.collapsed) ? ' active' : ''}` }, p.title);
      t.onpointerdown = (e) => this.dragFrom(e, id, () => {
        const o = ctx.group ?? ctx.float;
        if (o) { o.active = id; o.collapsed = false; this.commit(); }
      });
      t.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, id); };
      strip.append(t);
    }
    return strip;
  }

  private renderDock(side: 'left' | 'right', el: HTMLElement) {
    const col = this.layout[side];
    el.style.width = col.groups.length ? `${col.width}px` : '';
    el.classList.toggle('empty', !col.groups.length);
    const rz = h('div', { class: 'dock-resize', title: 'Drag to resize' });
    rz.onpointerdown = (e) => {
      rz.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = col.width, k = side === 'right' ? -1 : 1;
      rz.onpointermove = (ev) => { col.width = Math.max(200, Math.min(560, w0 + k * (ev.clientX - x0))); el.style.width = `${col.width}px`; this.placeFlyouts(); };
      rz.onpointerup = () => { rz.onpointermove = null; this.commit(); };
    };
    const gap = (at: number) => { const g = h('div', { class: 'dock-gap' }); (g as HTMLElement & { _spot?: Spot })._spot = { kind: 'gap', side, at }; return g; };
    const kids: HTMLElement[] = [gap(0)];
    col.groups.forEach((g, gi) => {
      const body = h('div', { class: 'dock-body' });
      if (!g.collapsed && g.active) body.append(this.panels.get(g.active)!.el);
      const head = h('header', {}, this.tabStrip(g.tabs, g.active, { group: g }), this.headBtns(g.active, () => { for (const id of [...g.tabs]) this.detach(id); this.commit(); }));
      head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('.dock-tab, button')) { g.collapsed = !g.collapsed; this.commit(); } };
      const grp = h('section', { class: `dock-group${g.collapsed ? ' collapsed' : ''}` }, head, body);
      if (!g.collapsed) grp.style.flex = `${g.height ?? 25} 1 0`;
      kids.push(grp);
      const next = col.groups.slice(gi + 1).find((x) => !x.collapsed);
      if (!g.collapsed && next) {
        const bar = h('div', { class: 'dock-split' });
        bar.onpointerdown = (e) => {
          bar.setPointerCapture(e.pointerId);
          const total = el.querySelector('.dock-groups')!.clientHeight || 1;
          const y0 = e.clientY, a0 = g.height ?? 25, b0 = next.height ?? 25;
          const sum = col.groups.filter((x) => !x.collapsed).reduce((s, x) => s + (x.height ?? 25), 0);
          const ge = grp, ne = () => el.querySelectorAll<HTMLElement>('.dock-group')[col.groups.indexOf(next)];
          bar.onpointermove = (ev) => {
            const d = ((ev.clientY - y0) / total) * sum;
            g.height = Math.max(6, a0 + d); next.height = Math.max(6, b0 - d);
            ge.style.flex = `${g.height} 1 0`; ne().style.flex = `${next.height} 1 0`;
          };
          bar.onpointerup = () => { bar.onpointermove = null; this.commit(); };
        };
        kids.push(bar);
      }
      kids.push(gap(gi + 1));
    });
    const groups = h('div', { class: 'dock-groups' }, ...kids);
    (groups as HTMLElement & { _spot?: Spot })._spot = { kind: 'gap', side, at: col.groups.length };
    el.replaceChildren(rz, groups);
  }

  private moveFloat(e: PointerEvent, f: Floating, box: HTMLElement) {
    const x0 = e.clientX, y0 = e.clientY, fx = f.x, fy = f.y;
    const mv = (ev: PointerEvent) => {
      f.x = Math.max(-f.w + 60, Math.min(window.innerWidth - 60, fx + ev.clientX - x0));
      f.y = Math.max(0, Math.min(window.innerHeight - 30, fy + ev.clientY - y0));
      box.style.left = `${f.x}px`; box.style.top = `${f.y}px`;
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); this.commit(); };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  // ───────────── drag and drop ─────────────
  private dragFrom(e: PointerEvent, id: string, click: () => void) {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null, hot: HTMLElement | null = null;
    const app = document.body;
    const spotAt = (x: number, y: number): { spot: Spot; el: HTMLElement | null } => {
      let el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (el?.closest('.qstrip')) {
        const btns = [...this.strip.querySelectorAll<HTMLElement>('.qs-btn')];
        const at = btns.filter((b) => b.getBoundingClientRect().top + b.offsetHeight / 2 < y).length;
        return { spot: { kind: 'strip', at }, el: this.strip };
      }
      while (el && !(el as HTMLElement & { _spot?: Spot })._spot) el = el.parentElement;
      if (el) return { spot: (el as HTMLElement & { _spot: Spot })._spot, el };
      return { spot: { kind: 'loose', x: x - 30, y: y - 12 }, el: null };
    };
    const mv = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        ghost = h('div', { class: 'drag-ghost' }, svgIcon(ICONS[this.panels.get(id)!.icon], 14), this.panels.get(id)!.title);
        document.body.append(ghost);
        app.classList.add('panel-dragging');
        this.closeMenu();
      }
      ghost.style.left = `${ev.clientX + 10}px`; ghost.style.top = `${ev.clientY + 8}px`;
      const { el } = spotAt(ev.clientX, ev.clientY);
      if (el !== hot) { hot?.classList.remove('drop-hot'); el?.classList.add('drop-hot'); hot = el; }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      hot?.classList.remove('drop-hot');
      if (!ghost) { click(); return; }
      ghost.remove();
      app.classList.remove('panel-dragging');
      this.drop(id, spotAt(ev.clientX, ev.clientY).spot);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  private drop(id: string, spot: Spot) {
    const L = this.layout;
    switch (spot.kind) {
      case 'group': if (spot.g.tabs.length === 1 && spot.g.tabs[0] === id) return; this.detach(id); spot.g.tabs.push(id); spot.g.active = id; spot.g.collapsed = false; break;
      case 'float': if (spot.f.tabs.length === 1 && spot.f.tabs[0] === id) return; this.detach(id); spot.f.tabs.push(id); spot.f.active = id; spot.f.collapsed = false; break;
      case 'gap': {
        const col = L[spot.side];
        const marker: Group = { tabs: [id], active: id };
        col.groups.splice(spot.at, 0, marker);
        this.detach(id);
        marker.tabs = [id]; marker.active = id;
        break;
      }
      case 'strip': {
        const before = L.strip.slice(0, spot.at).filter((x) => x !== id).length;
        this.detach(id);
        L.strip.splice(before, 0, id);
        break;
      }
      case 'loose': {
        // Dragging a floating panel's only tab just moves the window.
        const f = L.floats.find((x) => x.tabs.length === 1 && x.tabs[0] === id);
        if (f) { f.x = Math.round(spot.x); f.y = Math.round(spot.y); break; }
        this.floatAt(id, spot.x, spot.y);
        break;
      }
    }
    this.commit();
  }

  // ───────────── menus ─────────────
  panelMenu(x: number, y: number, id: string) {
    const w = this.where(id);
    const L = this.layout;
    const g = this.allGroups().find((q) => q.tabs.includes(id));
    this.showMenu(x, y, [
      { label: 'Float', disabled: w === 'float', run: () => this.float(id) },
      { label: 'Dock right', disabled: !!L.right.groups.find((q) => q.tabs.length === 1 && q.tabs[0] === id), run: () => this.dock(id, 'right') },
      { label: 'Dock left', disabled: !!L.left.groups.find((q) => q.tabs.length === 1 && q.tabs[0] === id), run: () => this.dock(id, 'left') },
      { label: 'Pin to sidebar', disabled: w === 'strip', run: () => this.pinToStrip(id) },
      ...(g && g.tabs.length > 1 ? [{ label: 'Pin tab group to sidebar', run: () => { for (const t of [...g.tabs]) this.pinToStrip(t); } }] : []),
      null,
      { label: `Close ${this.panels.get(id)!.title}`, run: () => this.close(id) },
    ]);
  }

  showMenu(x: number, y: number, items: ({ label: string; run: () => void; check?: boolean; disabled?: boolean } | null)[]) {
    this.closeMenu();
    const m = h('div', { class: 'ctx-menu' }, ...items.map((it) => it === null ? h('div', { class: 'menu-sep' }) :
      h('button', { class: `menu-item${it.check ? ' checked checkable' : ''}${it.disabled ? ' disabled' : ''}`, onclick: () => { this.closeMenu(); if (!it.disabled) it.run(); } }, h('span', {}, it.label))));
    document.body.append(m);
    const r = m.getBoundingClientRect();
    m.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
    m.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
    this.menuEl = m;
  }
  closeMenu() { this.menuEl?.remove(); this.menuEl = null; }

  private sanitize(src: Layout): Layout {
    const l = clone({ ...ESSENTIALS, ...src });
    const known = new Set(this.panels.keys());
    const seen = new Set<string>();
    const keep = (id: string) => known.has(id) && !seen.has(id) && (seen.add(id), true);
    for (const side of ['left', 'right'] as const) {
      l[side] = { width: l[side]?.width || 260, groups: (l[side]?.groups ?? []).map((g) => ({ ...g, tabs: g.tabs.filter(keep) })).filter((g) => g.tabs.length) };
      for (const g of l[side].groups) if (!g.tabs.includes(g.active)) g.active = g.tabs[0];
    }
    l.floats = (l.floats ?? []).map((f) => ({ ...f, tabs: f.tabs.filter(keep) })).filter((f) => f.tabs.length);
    for (const f of l.floats) if (!f.tabs.includes(f.active)) f.active = f.tabs[0];
    l.strip = (l.strip ?? []).filter(keep);
    l.open = (l.open ?? []).filter((id) => l.strip.includes(id));
    return l;
  }
}

/** Bumped when the panel set changes; layouts saved for an older set fall back to the built-ins. */
const LAYOUT_VERSION = 2;
export function workspacePrefs(): WorkspacePrefs {
  const w = PREFS.workspace && (PREFS.workspace as { v?: number }).v === LAYOUT_VERSION ? PREFS.workspace : null;
  return w ? { current: w.current ?? 'Essentials', layouts: { ...(w.layouts ?? {}) }, custom: [...(w.custom ?? [])] } : { current: 'Essentials', layouts: {}, custom: [] };
}

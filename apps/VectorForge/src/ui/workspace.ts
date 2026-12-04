import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { modal } from './dialogs';
import { PREFS, setPrefs } from './prefs';
import { Compass, compassDirs, type CompassDir } from './compass';
import { liftFromStrip, placeOnStrip, STRIP_GAP, STRIP_SEP, tidyStrip, type StripTo } from './stripflow';

/** Does this window remember the size it was resized to? (On unless turned off in its ≡ menu.) */
const rememberSize = (key: string) => !(PREFS.winSizeOff ?? []).includes(key);

export interface PanelDef { id: string; title: string; icon: IconName; el: HTMLElement; /** Windows: the name their size is remembered by. */ key?: string }

interface Group { tabs: string[]; active: string; collapsed?: boolean; height?: number }
interface Floating { tabs: string[]; active: string; x: number; y: number; w: number; h: number; collapsed?: boolean }
interface Column { width: number; groups: Group[]; /** Folded to a column of icons (Illustrator's collapsed panels). */ collapsed?: boolean }
/** Where every panel lives: two docks, the quick-access icon strip (with its open pop-outs) and floating windows. */
export interface Layout {
  left: Column;
  right: Column;
  /** More columns beside the left / right dock, toward the canvas (up to 3 columns a side in all). */
  leftCols?: Column[];
  rightCols?: Column[];
  /** Panels popped out of a dock column folded to icons. */
  colOpen?: string[];
  /** Docks above and below the canvas: groups side by side; `width` is the dock's height there. */
  top?: Column;
  bottom?: Column;
  /** Tools panel: docked left (default) or right, or floating at toolsPos. */
  toolsAt?: 'left' | 'right' | 'float';
  toolsPos?: { x: number; y: number };
  /**
   * Where the docked Tools panel sits in the row: 0 window's left edge, 1 between the left dock and the canvas,
   * 2 between the canvas and the panel strip, 3 between the strip and the right dock, 4 window's right edge.
   */
  toolsSlot?: ToolsSlot;
  /** Tools panel columns: 1 collapsed, 2 expanded, 3 extended. */
  toolsColumns?: 1 | 2 | 3;
  /** Control bar: under the menu bar (default), at the bottom, or floating at controlPos. */
  controlAt?: 'top' | 'bottom' | 'float';
  controlPos?: { x: number; y: number };
  /** Commands bar: its own movable bar, top (default), bottom or floating. */
  commandsAt?: 'top' | 'bottom' | 'float';
  commandsPos?: { x: number; y: number };
  /** The panel strip's icons; '-' separates groups, '_' is an empty block (see stripflow.ts). */
  strip: string[];
  open: string[];
  /** Panel strip: where it sits in the row (same slots as the Tools panel; default 2) or floating at stripPos. */
  stripSlot?: ToolsSlot;
  stripAt?: 'dock' | 'float';
  stripPos?: { x: number; y: number };
  /** Icons only, icons with names (stripW wide), or every panel shown in stacked groups (stripXW wide). */
  stripMode?: 'icons' | 'names' | 'expanded';
  stripPrev?: 'icons' | 'names';
  stripW?: number;
  stripXW?: number;
  /** Top and bottom bars (commands, tool controls, swatches): where the swatch bar is, and their order. */
  swatchAt?: 'top' | 'bottom' | 'float';
  swatchPos?: { x: number; y: number };
  barsOrder?: BarKey[];
  floats: Floating[];
  controlBar: boolean;
  taskBar: boolean;
  /** Inkscape's swatch bar at the bottom. */
  swatchBar?: boolean;
  /** Inkscape's commands bar (the top bar's first row). */
  commandBar?: boolean;
  toolsTwoColumns: boolean;
}
export type ToolsSlot = 0 | 1 | 2 | 3 | 4;
export type BarKey = 'commands' | 'control' | 'swatch';
export interface WorkspacePrefs { current: string; layouts: Record<string, Layout>; custom: string[] }

const ESSENTIALS: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [{ tabs: ['properties', 'layers'], active: 'properties' }] },
  strip: ['fillstroke', '-', 'transformalign', 'pathfinder', '-', 'library'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
const CLASSIC: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [
    { tabs: ['fillstroke'], active: 'fillstroke', height: 55 },
    { tabs: ['layers'], active: 'layers', height: 45 },
  ] },
  strip: ['properties', '-', 'transformalign', 'pathfinder', '-', 'library'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
export const BUILTIN_WORKSPACES: Record<string, Layout> = { Essentials: ESSENTIALS, 'Essentials Classic': CLASSIC };

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
export type Side = 'left' | 'right' | 'top' | 'bottom';
const SIDES: Side[] = ['left', 'right', 'top', 'bottom'];
type Spot = { kind: 'group'; g: Group } | { kind: 'gap'; side: Side; at: number; col?: number } | { kind: 'newcol'; side: 'left' | 'right'; at: number } | { kind: 'edgecol'; side: 'left' | 'right' } | { kind: 'strip'; g: number; before: string | null; newGroup?: boolean } | { kind: 'stripAt'; to: StripTo } | { kind: 'float'; f: Floating } | { kind: 'loose'; x: number; y: number };

/**
 * Panels, Illustrator-style: docked in tab groups on either side, iconized on the quick-access strip (click an icon to
 * pop the panel out; it stays open until you close it) or floating. Drag any tab or strip icon to move it: onto a tab
 * strip to join that group, between groups for a new group, onto the strip to iconize, anywhere else to float.
 * Every panel menu (≡) has Float / Dock / Pin to sidebar / Close. The arrangement is the current workspace.
 */
export class PanelHost {
  readonly left: HTMLElement;
  readonly right: HTMLElement;
  readonly top: HTMLElement;
  readonly bottom: HTMLElement;
  readonly strip: HTMLElement;
  readonly layer: HTMLElement;
  private panels = new Map<string, PanelDef>();
  layout: Layout;
  onLayout: (l: Layout) => void = () => {};
  private menuEl: HTMLElement | null = null;
  private floatEls = new Map<Floating, HTMLElement>();
  /** Window panels (what used to be dialogs): made on the fly, gone when closed. Their close callbacks. */
  private transient = new Map<string, () => void>();

  constructor(defs: PanelDef[]) {
    for (const d of defs) this.panels.set(d.id, d);
    const ws = workspacePrefs();
    this.layout = this.sanitize(ws.layouts[ws.current] ?? BUILTIN_WORKSPACES[ws.current] ?? ESSENTIALS);
    this.left = h('aside', { class: 'dock left' });
    this.right = h('aside', { class: 'dock right' });
    this.top = h('aside', { class: 'dock top' });
    this.bottom = h('aside', { class: 'dock bottom' });
    this.strip = h('div', { class: 'qstrip' });
    this.layer = h('div', { class: 'float-layer' });
    document.addEventListener('pointerdown', (e) => { if (this.menuEl && !this.menuEl.contains(e.target as Node)) this.closeMenu(); }, true);
    window.addEventListener('resize', () => this.placeFlyouts());
    this.render();
  }

  get current() { return workspacePrefs().current; }

  // ───────────── queries ─────────────
  private col(side: Side): Column { return (this.layout[side] ??= { width: side === 'top' || side === 'bottom' ? 200 : 260, groups: [] }); }
  /** Every column of a side: the one at the window's edge first, then those toward the canvas. */
  cols(side: Side): Column[] {
    if (side === 'top' || side === 'bottom') return [this.col(side)];
    const L = this.layout, k = side === 'left' ? 'leftCols' : 'rightCols';
    return [this.col(side), ...(L[k] ??= [])];
  }
  private extraCols(side: 'left' | 'right') { const L = this.layout; return (L[side === 'left' ? 'leftCols' : 'rightCols'] ??= []); }
  private allGroups(): Group[] { return SIDES.flatMap((sd) => this.cols(sd).flatMap((c) => c.groups)); }
  /** Fold every column of a side to icons, or open them all again. */
  setSideCollapsed(side: 'left' | 'right', on: boolean) { for (const c of this.cols(side)) c.collapsed = on; if (!on) this.layout.colOpen = []; this.commit(); }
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
  /**
   * Bring a panel forward wherever it lives; a closed panel opens floating. A panel is only ever open once: asking
   * for one that is already showing makes it blink instead.
   */
  open(id: string) {
    if (!this.panels.has(id)) return;
    const L = this.layout;
    const wasShown = this.isShown(id);
    const g = this.allGroups().find((x) => x.tabs.includes(id));
    if (g) {
      g.active = id; g.collapsed = false;
      // In a column folded to icons: pop it out beside its icon.
      const c = (['left', 'right'] as const).flatMap((sd) => this.cols(sd)).find((x) => x.groups.includes(g));
      if (c?.collapsed && !(L.colOpen ?? []).includes(id)) L.colOpen = [...(L.colOpen ?? []), id];
    }
    else if (L.strip.includes(id)) { if (!L.open.includes(id)) L.open.push(id); }
    else {
      const f = L.floats.find((x) => x.tabs.includes(id));
      if (f) { f.active = id; f.collapsed = false; L.floats = [...L.floats.filter((x) => x !== f), f]; }
      else this.floatAt(id, window.innerWidth - L.right.width - 330 - L.floats.length * 24, 110 + L.floats.length * 24);
    }
    this.commit();
    if (wasShown) this.blink(id);
  }
  /** Is the panel's content on screen right now? */
  isShown(id: string) { const el = this.panels.get(id)?.el; return !!el?.isConnected && el.getClientRects().length > 0; }
  /** Flash a panel's frame (and its icon) to show where it already is. */
  blink(id: string) {
    const el = this.panels.get(id)?.el;
    const frame = el?.closest<HTMLElement>('.dock-group, .pop-panel, .float-panel, .qs-grp');
    const icons = [...document.querySelectorAll<HTMLElement>(`.qs-btn[data-panel="${CSS.escape(id)}"]`)];
    for (const t of [frame, ...icons]) {
      if (!t) continue;
      t.classList.remove('vf-blink');
      void t.offsetWidth; // restart the animation
      t.classList.add('vf-blink');
      t.addEventListener('animationend', () => t.classList.remove('vf-blink'), { once: true });
    }
    if (frame?.classList.contains('float-panel')) frame.parentElement?.append(frame);
  }
  toggle(id: string) { if (this.isOpen(id)) this.close(id); else this.open(id); }
  /** Close: a pop-out folds back into its icon; any other panel goes away (Window menu brings it back). */
  close(id: string) {
    if (this.transient.has(id)) { const done = this.transient.get(id)!; this.removeWindow(id); done(); return; }
    const L = this.layout;
    if (L.strip.includes(id) && L.open.includes(id)) L.open = L.open.filter((x) => x !== id);
    else this.detach(id);
    this.commit();
  }
  float(id: string) { const r = this.panels.get(id)!.el.getBoundingClientRect(); this.floatAt(id, Math.max(60, r.left - 20 || 300), Math.max(80, r.top - 20 || 120)); this.commit(); }
  pinToStrip(id: string, at = this.layout.strip.length) { this.detach(id); this.layout.strip.splice(Math.min(at, this.layout.strip.length), 0, id); this.layout.open = this.layout.open.filter((x) => x !== id); this.commit(); }
  /** A whole tab group goes onto the strip as its own group. */
  pinGroupToStrip(ids: string[]) { for (const id of ids) this.detach(id); this.layout.strip.push('-', ...ids); this.commit(); }
  /** The strip's groups (split at the '-' separators). */
  stripGroups(strip = this.layout.strip): string[][] { const out: string[][] = [[]]; for (const id of strip) if (id === '-') out.push([]); else out[out.length - 1].push(id); return out; }
  private static joinGroups(gs: string[][]) { return gs.filter((g) => g.length).flatMap((g, i) => (i ? ['-', ...g] : g)); }
  /** Strip placement, mode and widths. */
  setStrip(p: Partial<Pick<Layout, 'stripSlot' | 'stripAt' | 'stripPos' | 'stripMode' | 'stripPrev' | 'stripW' | 'stripXW'>>) { Object.assign(this.layout, p); this.commit(); }
  /** Is the strip to the right of the canvas (its pop-outs and resize edge face left)? */
  stripOnRight() {
    const L = this.layout;
    if (L.stripAt === 'float') { const r = this.strip.getBoundingClientRect(); return r.left + r.width / 2 > window.innerWidth / 2; }
    return (L.stripSlot ?? 2) >= 2;
  }
  dock(id: string, side: Side) { this.detach(id); this.col(side).groups.push({ tabs: [id], active: id }); this.col(side).collapsed = false; this.commit(); }

  /**
   * A window as a panel (every dialog is one): it opens floating near the middle, sized to what it holds, and can be
   * docked, grouped or folded like any panel. Closing it (its ×, or the code) runs `onClose` once; it isn't kept in
   * saved workspaces.
   */
  addWindow(def: PanelDef, onClose: () => void, size?: { w: number; h: number }, o: { dock?: boolean } = {}) {
    this.panels.set(def.id, def);
    this.transient.set(def.id, onClose);
    if (o.dock === false) this.noDock.add(def.id);
    const L = this.layout, n = this.transient.size - 1;
    // A window opens at the size it was last resized to (its ≡ menu › Remember size, on by default), else its own.
    const key = def.key ?? def.title;
    const dflt = { w: size?.w ?? 420, h: size?.h ?? 340 };
    this.winInfo.set(def.id, { key, def: dflt });
    const saved = rememberSize(key) ? PREFS.winSizes?.[key] : undefined;
    const want = saved ?? dflt;
    const w = Math.round(Math.min(window.innerWidth - 40, Math.max(260, want.w)));
    const hh = Math.round(Math.min(window.innerHeight - 80, Math.max(120, want.h)));
    this.detach(def.id);
    L.floats.push({ tabs: [def.id], active: def.id, x: Math.round((window.innerWidth - w) / 2 + n * 24), y: Math.round(Math.max(60, (window.innerHeight - hh) / 2.4) + n * 24), w, h: hh });
    this.commit();
  }
  /** Take a window panel away (without running its close callback). */
  removeWindow(id: string) {
    if (!this.transient.has(id)) return;
    this.transient.delete(id);
    this.noDock.delete(id);
    this.winInfo.delete(id);
    this.detach(id);
    this.panels.get(id)?.el.remove();
    this.panels.delete(id);
    this.commit();
  }
  isWindow(id: string) { return this.transient.has(id); }
  /** Windows that only float (New Document, questions): moved and resized, never docked, grouped or pinned. */
  private noDock = new Set<string>();
  canDock(id: string) { return !this.noDock.has(id); }
  /** Each open window's remembered-size name and its own default size. */
  private winInfo = new Map<string, { key: string; def: { w: number; h: number } }>();
  /** A floating window was resized: keep its size (when its Remember size is on). */
  private noteWindowSize(f: Floating) {
    const info = this.winInfo.get(f.active);
    if (!info || f.tabs.length !== 1 || !rememberSize(info.key)) return;
    setPrefs({ winSizes: { ...(PREFS.winSizes ?? {}), [info.key]: { w: Math.round(f.w), h: Math.round(f.h) } } });
  }
  /** Close a whole group (its ×): window panels close properly (their close callbacks run). */
  private closeAll(ids: string[]) {
    const wins = ids.filter((id) => this.transient.has(id));
    for (const id of ids) if (!this.transient.has(id)) this.detach(id);
    this.commit();
    for (const id of wins) this.close(id);
  }
  /** Open windows stay open (floating) across a workspace switch or reset. */
  private keepWindows() {
    let n = 0;
    for (const id of this.transient.keys()) if (!this.where(id)) { this.layout.floats.push({ tabs: [id], active: id, x: 200 + n * 24, y: 120 + n * 24, w: 420, h: 360 }); n++; }
  }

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
    L.colOpen = (L.colOpen ?? []).filter((x) => x !== id);
  }

  private prune() {
    const L = this.layout;
    for (const sd of SIDES) for (const c of this.cols(sd)) c.groups = c.groups.filter((g) => g.tabs.length);
    // An empty extra column goes away; an empty edge column takes the next one's place.
    for (const sd of ['left', 'right'] as const) {
      const ex = this.extraCols(sd);
      const keep = ex.filter((c) => c.groups.length);
      const main = this.col(sd);
      if (!main.groups.length && keep.length) { const n = keep.shift()!; main.groups = n.groups; main.width = n.width; main.collapsed = n.collapsed; }
      ex.splice(0, ex.length, ...keep);
    }
    const inCollapsed = new Set((['left', 'right'] as const).flatMap((sd) => this.cols(sd).filter((c) => c.collapsed).flatMap((c) => c.groups.flatMap((g) => g.tabs))));
    L.colOpen = (L.colOpen ?? []).filter((id) => inCollapsed.has(id));
    L.floats = L.floats.filter((f) => f.tabs.length);
    L.strip = tidyStrip(L.strip);
  }

  private commit() {
    this.prune();
    const ws = workspacePrefs();
    ws.layouts[ws.current] = this.sanitizeSaved(clone(this.layout));
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    this.render();
    this.onLayout(this.layout);
  }

  /** Change a layout flag (control bar, task bar, tool columns) and remember it in the workspace. */
  setFlag(k: 'controlBar' | 'taskBar' | 'toolsTwoColumns' | 'swatchBar' | 'commandBar', v: boolean) { this.layout[k] = v; this.commit(); }
  /** Tools panel place and columns. */
  setTools(p: Partial<Pick<Layout, 'toolsAt' | 'toolsPos' | 'toolsSlot' | 'toolsColumns'>>) { Object.assign(this.layout, p); this.commit(); }
  /** Tools panel columns (older workspaces only knew one or two). */
  toolsColumns(): 1 | 2 | 3 { return this.layout.toolsColumns ?? (this.layout.toolsTwoColumns ? 2 : 1); }
  /** Where the docked Tools panel sits (older workspaces: left or right edge). */
  toolsSlot(): ToolsSlot { return this.layout.toolsSlot ?? (this.layout.toolsAt === 'right' ? 4 : 0); }

  // ───────────── workspaces ─────────────
  workspaces(): string[] { return [...Object.keys(BUILTIN_WORKSPACES), ...workspacePrefs().custom]; }
  switchWorkspace(name: string) {
    const ws = workspacePrefs();
    if (!this.workspaces().includes(name)) return;
    ws.current = name;
    setPrefs({ workspace: { ...ws, v: LAYOUT_VERSION } as WorkspacePrefs });
    this.layout = this.sanitize(ws.layouts[name] ?? BUILTIN_WORKSPACES[name] ?? ESSENTIALS);
    this.keepWindows();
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
    if (name === this.current) { this.layout = this.sanitize(base); this.keepWindows(); this.render(); this.onLayout(this.layout); }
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
  private popWatch: ResizeObserver | null | undefined;
  private popQueued = false;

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
    for (const sd of SIDES) if (sd === 'left' || sd === 'right') this.renderSide(sd, this[sd]); else this.renderDock(sd, this[sd]);
    this.renderStrip();
    // Pop-outs (not while the strip shows every panel) and floating panels share the overlay layer.
    const stripPops = L.stripMode === 'expanded' ? [] : L.strip.filter((id) => id !== '-' && L.open.includes(id));
    const pops = [...stripPops, ...(L.colOpen ?? [])].map((id) => {
      const fromCol = !stripPops.includes(id);
      const body = h('div', { class: 'dock-body' }, this.panels.get(id)!.el);
      const head = h('header', { class: 'fp-head' }, this.tabStrip([id], id, { pop: true }), this.headBtns(id, () => { if (fromCol) L.colOpen = (L.colOpen ?? []).filter((x) => x !== id); else L.open = L.open.filter((x) => x !== id); this.commit(); }));
      const w = h('div', { class: 'pop-panel' }, head, body);
      w.dataset.panel = id;
      return w;
    });
    this.floatEls.clear();
    const floats = L.floats.map((f) => {
      const body = h('div', { class: 'dock-body' });
      if (!f.collapsed) body.append(this.panels.get(f.active)!.el);
      const tabs = this.tabStrip(f.tabs, f.active, { float: f });
      const head = h('header', { class: 'fp-head' }, tabs, this.headBtns(f.active, () => { this.closeAll([...f.tabs]); }));
      const solo = f.tabs.some((id) => !this.canDock(id));
      const box = h('div', { class: `float-panel${f.collapsed ? ' collapsed' : ''}${solo ? ' solo' : ''}`, style: { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: f.collapsed ? 'auto' : `${f.h}px` } }, head, body);
      if (solo) {
        delete (tabs as HTMLElement & { _spot?: Spot })._spot;
        tabs.querySelectorAll<HTMLElement>('.dock-tab').forEach((t) => { t.onpointerdown = (e) => { if (e.button === 0) this.moveFloat(e, f, box); }; t.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, f.active); }; });
      }
      this.floatEls.set(f, box);
      box.onpointerdown = () => { if (L.floats[L.floats.length - 1] !== f) { L.floats = [...L.floats.filter((x) => x !== f), f]; box.parentElement?.append(box); } };
      head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('button')) { f.collapsed = !f.collapsed; this.commit(); } };
      head.onpointerdown = (e) => { if ((e.target as HTMLElement).closest('button')) return; this.moveFloat(e, f, box); };
      // Resized like a Windows window: from any edge or corner (no grip). A collapsed panel only gets wider.
      for (const dir of f.collapsed ? ['e', 'w'] : ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']) {
        const rz = h('div', { class: `fp-edge fp-${dir}` });
        rz.onpointerdown = (e) => {
          if (e.button !== 0) return;
          e.preventDefault(); e.stopPropagation(); rz.setPointerCapture(e.pointerId);
          const x0 = e.clientX, y0 = e.clientY, r0 = { x: f.x, y: f.y, w: f.w, h: f.h };
          const MW = 200, MH = 120;
          rz.onpointermove = (ev) => {
            const dx = ev.clientX - x0, dy = ev.clientY - y0;
            if (dir.includes('e')) f.w = Math.max(MW, r0.w + dx);
            if (dir.includes('s')) f.h = Math.max(MH, r0.h + dy);
            if (dir.includes('w')) { f.w = Math.max(MW, r0.w - dx); f.x = r0.x + r0.w - f.w; }
            if (dir.includes('n')) { f.h = Math.max(MH, r0.h - dy); f.y = Math.max(0, r0.y + r0.h - f.h); f.h = r0.y + r0.h - f.y; }
            Object.assign(box.style, { left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, ...(f.collapsed ? {} : { height: `${f.h}px` }) });
          };
          rz.onpointerup = () => { rz.onpointermove = null; this.noteWindowSize(f); this.commit(); };
        };
        box.append(rz);
      }
      return box;
    });
    this.layer.replaceChildren(...pops, ...floats);
    // A pop-out whose content grows or shrinks (a section opened or folded) makes room for the others again.
    this.popWatch ??= typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => { if (!this.popQueued) { this.popQueued = true; requestAnimationFrame(() => { this.popQueued = false; this.placeFlyouts(); }); } }) : null;
    this.popWatch?.disconnect();
    for (const p of pops) { const c = this.panels.get(p.dataset.panel ?? '')?.el; if (c) this.popWatch?.observe(c); }
    requestAnimationFrame(() => this.placeFlyouts());
    for (const fn of this.onLayoutListeners) fn();
  }

  /**
   * The panel strip (Illustrator's collapsed panels): a column of icon buttons in groups, optionally with names
   * (drag its inner edge wider), or every panel shown in stacked tab groups (the arrow at its top).
   */
  private renderStrip() {
    const L = this.layout, mode = L.stripMode ?? 'icons', onRight = this.stripOnRight();
    const st = this.strip;
    st.dataset.mode = mode;
    st.classList.toggle('on-left', !onRight);
    st.style.width = mode === 'icons' ? '' : `${mode === 'names' ? L.stripW ?? 136 : L.stripXW ?? 272}px`;
    const arrow = h('button', { class: 'qs-arrow', title: mode === 'expanded' ? 'Collapse panels to icons' : 'Expand panels' }, svgIcon(ICONS.chevrons, 11));
    // » points the way the panels fold: toward the strip's own edge when expanded, away from it otherwise.
    arrow.classList.toggle('flip', (mode === 'expanded') !== onRight);
    arrow.onclick = () => this.setStrip(mode === 'expanded' ? { stripMode: L.stripPrev ?? 'icons' } : { stripMode: 'expanded', stripPrev: mode });
    // Empty groups (the last panel of the strip closed) are skipped: an empty one used to throw and leave every
    // panel and pop-out unrendered.
    // Each block keeps its place in the flat list (what a drag rearranges).
    let idx = 0;
    const rows = this.stripGroups().map((ids) => { const at = idx; idx += ids.length + 1; return { ids, at }; });
    const shown = mode === 'expanded' ? rows.map((r) => ({ ids: r.ids.filter((x) => x !== STRIP_GAP), at: r.at })) : rows;
    const groups = shown.filter((r) => r.ids.length).map(({ ids, at }, gi) => {
      const g = h('div', { class: 'qs-grp' });
      g.dataset.g = String(gi);
      if (mode === 'expanded') {
        const active = ids.find((id) => L.open.includes(id)) ?? ids[0];
        const tabs = h('div', { class: 'dock-tabs' }, ...ids.map((id) => {
          const t = h('button', { class: `dock-tab${id === active ? ' active' : ''}` }, this.panels.get(id)!.title);
          t.dataset.panel = id;
          t.onpointerdown = (e) => this.dragFrom(e, id, () => { L.open = [...L.open.filter((x) => !ids.includes(x)), id]; this.commit(); });
          t.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, id); };
          return t;
        }));
        const head = h('header', {}, tabs, this.headBtns(active, () => { this.closeAll([...ids]); }));
        g.append(head, h('div', { class: 'dock-body' }, this.panels.get(active)!.el));
        return g;
      }
      ids.forEach((id, n) => {
        if (id === STRIP_GAP) {
          const gap = h('i', { class: 'qs-gap' });
          gap.dataset.idx = String(at + n);
          gap.oncontextmenu = (e) => { e.preventDefault(); this.showMenu(e.clientX, e.clientY, [{ label: 'Remove empty block', run: () => { L.strip.splice(at + n, 1); this.commit(); } }, { label: 'Remove every empty block', run: () => { L.strip = L.strip.filter((x) => x !== STRIP_GAP); this.commit(); } }]); };
          g.append(gap);
          return;
        }
        const p = this.panels.get(id)!;
        const b = h('button', { class: `qs-btn${L.open.includes(id) ? ' on' : ''}`, title: p.title }, svgIcon(ICONS[p.icon], 18), mode === 'names' ? h('span', { class: 'qs-name' }, p.title) : null);
        b.dataset.panel = id;
        b.dataset.idx = String(at + n);
        b.onpointerdown = (e) => this.dragFrom(e, id, () => { if (L.open.includes(id)) L.open = L.open.filter((x) => x !== id); else L.open.push(id); this.commit(); });
        b.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, id); };
        g.append(b);
      });
      return g;
    });
    // The inner edge (facing the canvas): drag it wider for names, narrower for icons only.
    const rz = h('div', { class: 'qs-rz', title: mode === 'expanded' ? 'Drag to resize' : 'Drag wider to show the panel names' });
    rz.onpointerdown = (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); rz.setPointerCapture(e.pointerId);
      const x0 = e.clientX, w0 = st.offsetWidth, k = onRight ? -1 : 1;
      let m = mode, w = w0;
      rz.onpointermove = (ev) => {
        w = w0 + k * (ev.clientX - x0);
        if (mode === 'expanded') { w = Math.max(200, Math.min(560, w)); st.style.width = `${w}px`; }
        else {
          m = w < 72 ? 'icons' : 'names';
          w = Math.max(96, Math.min(260, w));
          if (m !== st.dataset.mode) { st.dataset.mode = m; st.querySelectorAll('.qs-btn').forEach((b) => { b.querySelector('.qs-name')?.remove(); if (m === 'names') b.append(h('span', { class: 'qs-name' }, b.getAttribute('title') ?? '')); }); }
          st.style.width = m === 'icons' ? '' : `${w}px`;
        }
        this.placeFlyouts();
      };
      rz.onpointerup = () => {
        rz.onpointermove = null;
        if (mode === 'expanded') this.setStrip({ stripXW: Math.round(w) });
        else this.setStrip(m === 'icons' ? { stripMode: 'icons' } : { stripMode: 'names', stripW: Math.round(w) });
      };
    };
    st.replaceChildren(h('div', { class: 'qs-head' }, arrow), h('div', { class: 'qs-body' }, ...groups), rz);
    const empty = !L.strip.length;
    st.hidden = empty;
    const wrap = st.closest<HTMLElement>('.bar-wrap');
    if (wrap) wrap.hidden = empty;
  }

  /** Where a panel dragged over the strip lands: into a group (before an icon) or as a new group between them. */
  private stripSpot(y: number): Spot {
    const gs = [...this.strip.querySelectorAll<HTMLElement>('.qs-grp')];
    const expanded = this.layout.stripMode === 'expanded';
    for (let gi = 0; gi < gs.length; gi++) {
      const r = gs[gi].getBoundingClientRect();
      if (y < r.top || y > r.bottom) continue;
      if (expanded) {
        const head = gs[gi].querySelector('header')!.getBoundingClientRect();
        if (y <= head.bottom) return { kind: 'strip', g: gi, before: null };
        return { kind: 'strip', g: y < r.top + (r.height / 2) ? gi : gi + 1, before: null, newGroup: true };
      }
      const btns = [...gs[gi].querySelectorAll<HTMLElement>('.qs-btn')];
      // The thin margins above the first and below the last icon start a new group there.
      if (btns.length && y < btns[0].getBoundingClientRect().top) return { kind: 'strip', g: gi, before: null, newGroup: true };
      if (btns.length && y > btns[btns.length - 1].getBoundingClientRect().bottom) return { kind: 'strip', g: gi + 1, before: null, newGroup: true };
      const next = btns.find((b) => { const br = b.getBoundingClientRect(); return br.top + br.height / 2 > y; });
      return { kind: 'strip', g: gi, before: next?.dataset.panel ?? null };
    }
    // Below the last group (or an empty strip): a new group at the end.
    return { kind: 'strip', g: gs.length, before: null, newGroup: true };
  }

  /** Where on the icon strip a pointer at `y` would put a button (the Commands bar's way: blocks and insertion marks). */
  private stripTarget(y: number, id: string): StripTo {
    const blocks = [...this.strip.querySelectorAll<HTMLElement>('.qs-btn, .qs-gap')].map((el) => ({ el, i: Number(el.dataset.idx), r: el.getBoundingClientRect() }));
    for (const b of blocks) {
      if (y < b.r.top || y > b.r.bottom) continue;
      if (b.el.classList.contains('qs-gap') || b.el.dataset.panel === id) return { kind: 'gap', idx: b.i };
      return { kind: 'side', idx: b.i, after: y > b.r.top + b.r.height / 2 };
    }
    const below = blocks.find((b) => b.r.top > y);
    const above = [...blocks].reverse().find((b) => b.r.bottom < y);
    // Between two blocks (or groups): beside the nearer one.
    if (below && (!above || below.r.top - y < y - above.r.bottom)) return { kind: 'side', idx: below.i, after: false };
    if (below && above) return { kind: 'side', idx: above.i, after: true };
    // The empty part under the last block: that many empty blocks, then the button.
    const step = above ? above.r.height + 2 : 30;
    return { kind: 'end', blocks: above ? Math.max(0, Math.floor((y - above.r.bottom) / step)) : 0 };
  }

  private marks: { slot: HTMLElement; side: HTMLElement } | null = null;
  private hideStripMarks() { this.marks?.slot.remove(); this.marks?.side.remove(); this.marks = null; }
  /** A box on the empty block a button would fill, or a line where it would go in between. Never the whole strip. */
  private markStrip(spot: Spot | null) {
    if (!spot || (spot.kind !== 'stripAt' && spot.kind !== 'strip')) { this.hideStripMarks(); return; }
    this.marks ??= { slot: document.body.appendChild(h('div', { class: 'qs-slot' })), side: document.body.appendChild(h('div', { class: 'qs-side' })) };
    const { slot, side } = this.marks;
    const body = (this.strip.querySelector('.qs-body') ?? this.strip).getBoundingClientRect();
    const box = (el: HTMLElement, x: number, y: number, w: number, hh: number) => { el.hidden = false; Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${hh}px` }); };
    const line = (y: number) => { slot.hidden = true; box(side, body.left + 3, y - 1.5, Math.max(8, body.width - 6), 3); };
    const block = (r: { left: number; top: number; width: number; height: number }) => { side.hidden = true; box(slot, r.left, r.top, r.width, r.height); };
    if (spot.kind === 'strip') {
      // Expanded: into a group's tabs, or a line where a new group would start.
      const gs = [...this.strip.querySelectorAll<HTMLElement>('.qs-grp')];
      if (!spot.newGroup && gs[spot.g]) block(gs[spot.g].querySelector('header')!.getBoundingClientRect());
      else line(gs[spot.g] ? gs[spot.g].getBoundingClientRect().top : gs.length ? gs[gs.length - 1].getBoundingClientRect().bottom - 2 : body.top + 2);
      return;
    }
    const at = (i: number) => this.strip.querySelector<HTMLElement>(`.qs-btn[data-idx="${i}"], .qs-gap[data-idx="${i}"]`)?.getBoundingClientRect();
    const to = spot.to;
    if (to.kind === 'gap') { const r = at(to.idx); if (r) block(r); }
    else if (to.kind === 'side') { const r = at(to.idx); if (r) line(to.after ? r.bottom + 1 : r.top - 1); }
    else {
      const all = this.strip.querySelectorAll<HTMLElement>('.qs-btn, .qs-gap');
      const last = all[all.length - 1]?.getBoundingClientRect();
      const w = last?.width ?? 30, hh = last?.height ?? 28;
      block({ left: last?.left ?? body.left + (body.width - w) / 2, top: (last ? last.bottom + 2 : body.top + 4) + to.blocks * (hh + 2), width: w, height: hh });
    }
  }

  // ───────────── showing drop places only up close ─────────────
  /** While something is dragged, the empty docks, new-column strips and a hidden panel strip appear near the pointer. */
  private nearTargets(x: number, y: number) {
    const NEAR = 64;
    const main = document.querySelector('.main')?.getBoundingClientRect(), center = document.querySelector('.center')?.getBoundingClientRect();
    if (!main || !center) return;
    // Over the panel strip itself the drag is about the strip: nothing beside it offers a new column.
    const sr = this.strip.getBoundingClientRect();
    // (An empty strip that has just appeared stays: only the docks' own targets go.)
    if (sr.width && x >= sr.left && x <= sr.right && y >= sr.top && y <= sr.bottom) { for (const sd of SIDES) this[sd].classList.remove('near'); return; }
    const inRows = y > main.top - 8 && y < main.bottom + 8;
    for (const sd of ['left', 'right'] as const) {
      const el = this[sd], r = el.getBoundingClientRect();
      // The dock's edge toward the canvas (an empty dock is just that line).
      const edge = sd === 'left' ? r.right : r.left;
      el.classList.toggle('near', inRows && Math.abs(x - edge) < NEAR);
    }
    for (const sd of ['top', 'bottom'] as const) {
      const r = this[sd].getBoundingClientRect();
      const edge = sd === 'top' ? r.bottom : r.top;
      this[sd].classList.toggle('near', x > center.left && x < center.right && Math.abs(y - edge) < NEAR);
    }
    // A hidden (empty) panel strip: near where it would sit.
    const onRight = this.stripOnRight();
    const dock = (onRight ? this.right : this.left).getBoundingClientRect();
    const edge = onRight ? dock.left : dock.right;
    document.body.classList.toggle('strip-near', !this.layout.strip.length && inRows && Math.abs(x - edge) < NEAR);
  }
  private clearNear() {
    for (const sd of SIDES) this[sd].classList.remove('near');
    document.body.classList.remove('strip-near');
  }

  /**
   * Pop-outs sit beside the strip (or a column folded to icons), each level with its icon. Pop-outs of one host never
   * overlap: they stack downward, and when they don't all fit the tallest ones are made shorter (their content
   * scrolls) so each keeps its own space.
   */
  private placeFlyouts() {
    const GAP = 4;
    const byHost = new Map<HTMLElement, { w: HTMLElement; icon: HTMLElement | null }[]>();
    this.layer.querySelectorAll<HTMLElement>('.pop-panel').forEach((w) => {
      // Beside its icon: on the strip, or in a dock column folded to icons.
      const sel = `.qs-btn[data-panel="${CSS.escape(w.dataset.panel ?? '')}"]`;
      const icon = this.strip.querySelector<HTMLElement>(sel) ?? document.querySelector<HTMLElement>(`.dock-col.iconic ${sel}`);
      const host = (icon?.closest('.dock-col') as HTMLElement | null) ?? this.strip;
      if (!byHost.has(host)) byHost.set(host, []);
      byHost.get(host)!.push({ w, icon });
    });
    for (const [host, list] of byHost) {
      const sr = host.getBoundingClientRect();
      const onRight = host === this.strip ? this.stripOnRight() : sr.left + sr.width / 2 > window.innerWidth / 2;
      const want = list.map(({ icon }) => (icon ? icon.getBoundingClientRect().top : sr.top));
      const order = list.map((_, i) => i).sort((a, b) => want[a] - want[b]);
      const mainB = document.querySelector('.main')?.getBoundingClientRect().bottom ?? window.innerHeight - 40;
      const areaTop = Math.max(0, sr.top), areaBottom = Math.max(areaTop + 120, Math.min(window.innerHeight - 8, mainB) - 2);
      // Natural heights (CSS cap only), then share the room: short pop-outs keep their height, tall ones split the rest.
      for (const { w } of list) w.style.maxHeight = '';
      const nat = list.map(({ w }) => w.offsetHeight);
      const room = areaBottom - areaTop - GAP * (list.length - 1);
      let cap = Infinity;
      if (nat.reduce((s, v) => s + v, 0) > room) {
        const sorted = [...nat].sort((a, b) => a - b);
        let left = room;
        for (let i = 0; i < sorted.length; i++) {
          const share = left / (sorted.length - i);
          if (sorted[i] <= share) { left -= sorted[i]; continue; }
          cap = Math.max(60, Math.floor(share));
          break;
        }
      }
      const hts = nat.map((v) => Math.min(v, cap));
      list.forEach(({ w }, i) => { if (cap !== Infinity) w.style.maxHeight = `${hts[i]}px`; });
      // Top-down: level with the icon, below the one above; then bottom-up: inside the window.
      const tops: number[] = [];
      let floor = areaTop;
      for (const i of order) { tops[i] = Math.max(floor, want[i]); floor = tops[i] + hts[i] + GAP; }
      let limit = areaBottom;
      for (const i of [...order].reverse()) { tops[i] = Math.max(areaTop, Math.min(tops[i], limit - hts[i])); limit = tops[i] - GAP; }
      list.forEach(({ w }, i) => {
        if (onRight) { w.style.left = ''; w.style.right = `${window.innerWidth - sr.left + 2}px`; }
        else { w.style.right = ''; w.style.left = `${sr.right + 2}px`; }
        w.style.top = `${tops[i]}px`;
      });
    }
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
    // Too many tabs for the width: the strip scrolls sideways (wheel, or dragging a panel near its ends), and the
    // active tab is kept in view.
    strip.addEventListener('wheel', (e) => { if (strip.scrollWidth <= strip.clientWidth) return; e.preventDefault(); strip.scrollLeft += (e.deltaY || e.deltaX); }, { passive: false });
    // ‹ › at the ends while the tabs overflow: back and forward a tab's width at a time (held: they keep going).
    const nav = (dir: -1 | 1) => {
      const b = h('button', { class: `dock-tabs-nav ${dir < 0 ? 'prev' : 'next'}`, title: dir < 0 ? 'Earlier tabs' : 'More tabs', tabindex: '-1' }, svgIcon(ICONS.caret, 9));
      b.onpointerdown = (e) => {
        e.preventDefault(); e.stopPropagation();
        const go = () => strip.scrollBy({ left: dir * 90, behavior: 'smooth' });
        go();
        let t = window.setTimeout(function again() { go(); t = window.setTimeout(again, 160); }, 380);
        const stop = () => { clearTimeout(t); window.removeEventListener('pointerup', stop); };
        window.addEventListener('pointerup', stop);
      };
      return b;
    };
    const prev = nav(-1), next = nav(1);
    const ends = () => {
      const over = strip.scrollWidth > strip.clientWidth + 1;
      strip.classList.toggle('overflow', over);
      prev.classList.toggle('off', !over || strip.scrollLeft <= 1);
      next.classList.toggle('off', !over || strip.scrollLeft >= strip.scrollWidth - strip.clientWidth - 1);
    };
    strip.addEventListener('scroll', ends, { passive: true });
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(ends).observe(strip);
    // Keep the active tab in view, clear of the ‹ › arrows that sit over the strip's ends.
    requestAnimationFrame(() => {
      ends();
      const tab = strip.querySelector<HTMLElement>('.dock-tab.active');
      if (!tab || strip.scrollWidth <= strip.clientWidth) return;
      const sr = strip.getBoundingClientRect(), tr = tab.getBoundingClientRect(), pad = 20;
      const left = tr.left - sr.left + strip.scrollLeft, right = left + tr.width;
      if (right > strip.scrollLeft + strip.clientWidth - pad) strip.scrollLeft = right - strip.clientWidth + pad;
      else if (left < strip.scrollLeft + pad) strip.scrollLeft = Math.max(0, left - pad);
      ends();
    });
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
    strip.prepend(prev); strip.append(next);
    return strip;
  }

  /**
   * A left or right dock: up to three columns side by side (Illustrator). Each has a thin bar on top whose « folds it to
   * a column of icons (click an icon to pop its panel out) and » opens it again; each is resized from its canvas edge.
   * While a panel is dragged, a slot appears beside the columns to start a new one.
   */
  private renderSide(side: 'left' | 'right', el: HTMLElement) {
    const cols = this.cols(side);
    el.style.width = el.style.height = '';
    const empty = !cols.some((c) => c.groups.length);
    el.classList.toggle('empty', empty);
    const colEls = cols.map((c, ci) => {
      const ce = h('div', { class: `dock-col${c.collapsed ? ' iconic' : ''}` });
      if (empty) { this.renderDock(side, ce, c, ci); return ce; }
      if (c.collapsed) this.renderIconCol(side, ce, c);
      else this.renderDock(side, ce, c, ci);
      const fold = h('button', { class: 'dock-fold', title: c.collapsed ? 'Expand panels' : 'Collapse panels to icons' }, svgIcon(ICONS.chevrons, 10));
      // » points the way the column will move: outward when folding, inward when opening.
      fold.classList.toggle('flip', (side === 'right') === !c.collapsed);
      fold.onclick = () => { c.collapsed = !c.collapsed; if (!c.collapsed) this.layout.colOpen = (this.layout.colOpen ?? []).filter((id) => !c.groups.some((g) => g.tabs.includes(id))); this.commit(); };
      fold.oncontextmenu = (e) => { e.preventDefault(); this.showMenu(e.clientX, e.clientY, [{ label: 'Collapse all columns to icons', run: () => this.setSideCollapsed(side, true) }, { label: 'Expand all columns', run: () => this.setSideCollapsed(side, false) }]); };
      ce.prepend(h('div', { class: 'dock-colhead' }, fold));
      return ce;
    });
    // Columns toward the canvas: on the right side they come first in the row.
    const ordered = side === 'right' ? [...colEls].reverse() : colEls;
    const slot = (at: number) => { const g = h('div', { class: 'dock-newcol', title: 'New column' }); (g as HTMLElement & { _spot?: Spot })._spot = { kind: 'newcol', side, at }; return g; };
    const kids: HTMLElement[] = [...ordered];
    if (!empty && cols.length < 3) { if (side === 'right') kids.unshift(slot(cols.length)); else kids.push(slot(cols.length)); }
    el.replaceChildren(...kids);
  }

  /** A dock column folded to icons, grouped like its tab groups. */
  private renderIconCol(side: Side, ce: HTMLElement, c: Column) {
    const L = this.layout;
    const groups = c.groups.map((g) => {
      const ge = h('div', { class: 'qs-grp' });
      for (const id of g.tabs) {
        const p = this.panels.get(id)!;
        const open = (L.colOpen ?? []).includes(id);
        const b = h('button', { class: `qs-btn${open ? ' on' : ''}`, title: p.title }, svgIcon(ICONS[p.icon], 18));
        b.dataset.panel = id;
        b.onpointerdown = (e) => this.dragFrom(e, id, () => { L.colOpen = open ? (L.colOpen ?? []).filter((x) => x !== id) : [...(L.colOpen ?? []), id]; this.commit(); });
        b.oncontextmenu = (e) => { e.preventDefault(); this.panelMenu(e.clientX, e.clientY, id); };
        ge.append(b);
      }
      (ge as HTMLElement & { _spot?: Spot })._spot = { kind: 'group', g };
      return ge;
    });
    const body = h('div', { class: 'dock-groups qs-body' }, ...groups);
    (body as HTMLElement & { _spot?: Spot })._spot = { kind: 'gap', side, at: c.groups.length, col: this.cols(side).indexOf(c) };
    ce.replaceChildren(body);
  }

  private renderDock(side: Side, el: HTMLElement, col = this.col(side), colIdx = 0) {
    const row = side === 'top' || side === 'bottom';
    const dim = row ? 'height' : 'width';
    el.style.width = el.style.height = '';
    if (col.groups.length) el.style[dim] = `${col.width}px`;
    el.classList.toggle('empty', !col.groups.length);
    const rz = h('div', { class: 'dock-resize', title: 'Drag to resize' });
    rz.onpointerdown = (e) => {
      rz.setPointerCapture(e.pointerId);
      const p0 = row ? e.clientY : e.clientX, w0 = col.width, k = side === 'right' || side === 'bottom' ? -1 : 1;
      const [lo, hi] = row ? [90, 600] : [200, 560];
      rz.onpointermove = (ev) => { col.width = Math.max(lo, Math.min(hi, w0 + k * ((row ? ev.clientY : ev.clientX) - p0))); el.style[dim] = `${col.width}px`; this.placeFlyouts(); };
      rz.onpointerup = () => { rz.onpointermove = null; this.commit(); };
    };
    const gap = (at: number) => { const g = h('div', { class: 'dock-gap' }); (g as HTMLElement & { _spot?: Spot })._spot = { kind: 'gap', side, at, col: colIdx }; return g; };
    const kids: HTMLElement[] = [gap(0)];
    col.groups.forEach((g, gi) => {
      const body = h('div', { class: 'dock-body' });
      if (!g.collapsed && g.active) body.append(this.panels.get(g.active)!.el);
      const head = h('header', {}, this.tabStrip(g.tabs, g.active, { group: g }), this.headBtns(g.active, () => { this.closeAll([...g.tabs]); }));
      head.ondblclick = (e) => { if (!(e.target as HTMLElement).closest('.dock-tab, button')) { g.collapsed = !g.collapsed; this.commit(); } };
      const grp = h('section', { class: `dock-group${g.collapsed ? ' collapsed' : ''}` }, head, body);
      if (!g.collapsed) grp.style.flex = `${g.height ?? 25} 1 0`;
      kids.push(grp);
      const next = col.groups.slice(gi + 1).find((x) => !x.collapsed);
      if (!g.collapsed && next) {
        const bar = h('div', { class: 'dock-split' });
        bar.onpointerdown = (e) => {
          bar.setPointerCapture(e.pointerId);
          const gr = el.querySelector('.dock-groups')!, total = (row ? gr.clientWidth : gr.clientHeight) || 1;
          const y0 = row ? e.clientX : e.clientY, a0 = g.height ?? 25, b0 = next.height ?? 25;
          const sum = col.groups.filter((x) => !x.collapsed).reduce((s, x) => s + (x.height ?? 25), 0);
          const ge = grp, ne = () => el.querySelectorAll<HTMLElement>('.dock-group')[col.groups.indexOf(next)];
          bar.onpointermove = (ev) => {
            const d = (((row ? ev.clientX : ev.clientY) - y0) / total) * sum;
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
    (groups as HTMLElement & { _spot?: Spot })._spot = { kind: 'gap', side, at: col.groups.length, col: colIdx };
    el.replaceChildren(rz, groups);
  }

  /**
   * Move a floating panel. Its edges snap (8 px) to the window, the docks and other floating panels; panels touching it
   * when the drag starts are stuck to it and move along (hold Alt to pull it away from them).
   */
  private moveFloat(e: PointerEvent, f: Floating, box: HTMLElement) {
    const L = this.layout, SNAP = 14, x0 = e.clientX, y0 = e.clientY;
    const rect = (q: Floating) => { const el = this.floatEls.get(q); return { x: q.x, y: q.y, w: q.w, h: el?.offsetHeight ?? q.h }; };
    const touching = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>) => {
      const ox = a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2, oy = a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2;
      const sideX = Math.abs(a.x + a.w - b.x) <= 2 || Math.abs(b.x + b.w - a.x) <= 2, sideY = Math.abs(a.y + a.h - b.y) <= 2 || Math.abs(b.y + b.h - a.y) <= 2;
      return (sideX && oy) || (sideY && ox);
    };
    const group = new Set<Floating>([f]);
    if (!e.altKey) for (let grew = true; grew;) { grew = false; for (const q of L.floats) if (!group.has(q) && [...group].some((g) => touching(rect(g), rect(q)))) { group.add(q); grew = true; } }
    const start = new Map([...group].map((q) => [q, { x: q.x, y: q.y }]));
    // Group bounds relative to f, so the whole group snaps.
    const rs = [...group].map(rect);
    const gb = { x: Math.min(...rs.map((r) => r.x)) - f.x, y: Math.min(...rs.map((r) => r.y)) - f.y, r: Math.max(...rs.map((r) => r.x + r.w)) - f.x, b: Math.max(...rs.map((r) => r.y + r.h)) - f.y };
    const xs: number[] = [0, window.innerWidth], ys: number[] = [0, window.innerHeight];
    for (const el of [this.left, this.right, this.top, this.bottom]) if (!el.classList.contains('empty')) { const r = el.getBoundingClientRect(); xs.push(r.left, r.right); ys.push(r.top, r.bottom); }
    const main = document.querySelector('.main')?.getBoundingClientRect();
    if (main) ys.push(main.top, main.bottom);
    const others = L.floats.filter((q) => !group.has(q)).map(rect);
    for (const r of others) { xs.push(r.x, r.x + r.w); ys.push(r.y, r.y + r.h); }
    const snap1 = (v: number, edges: number[], lines: number[]) => {
      let best = 0, d = SNAP + 1;
      for (const ed of edges) for (const ln of lines) if (Math.abs(v + ed - ln) < d) { d = Math.abs(v + ed - ln); best = ln - (v + ed); }
      return d <= SNAP ? best : 0;
    };
    const mv = (ev: PointerEvent) => {
      let nx = start.get(f)!.x + ev.clientX - x0, ny = start.get(f)!.y + ev.clientY - y0;
      if (!ev.shiftKey) { nx += snap1(nx, [gb.x, gb.r], xs); ny += snap1(ny, [gb.y, gb.b], ys); }
      // Pointer at an edge of the work area (and Shift not held): it will dock there on release.
      dockTo = !ev.shiftKey && group.size === 1 && dockable ? this.edgeAt(ev.clientX, ev.clientY, 28) : null;
      this.showEdge(dockTo);
      nx = Math.max(-gb.r + 60, Math.min(window.innerWidth - 60 - gb.x, nx));
      ny = Math.max(-gb.y, Math.min(window.innerHeight - 30 - gb.y, ny));
      const dx = nx - start.get(f)!.x, dy = ny - start.get(f)!.y;
      for (const q of group) {
        q.x = Math.round(start.get(q)!.x + dx); q.y = Math.round(start.get(q)!.y + dy);
        const el = this.floatEls.get(q);
        if (el) { el.style.left = `${q.x}px`; el.style.top = `${q.y}px`; }
      }
    };
    let dockTo: Side | null = null;
    // Single floating panels get the snap compass too: hover an option and let go to dock there (not windows that
    // only float).
    const compass = new Compass();
    const sideOf: Record<string, Side> = { l: 'left', r: 'right', t: 'top', b: 'bottom' };
    const dockable = f.tabs.every((id) => this.canDock(id));
    if (group.size === 1 && dockable) compass.show(document.querySelector('.main')!.getBoundingClientRect(), ['l', 'r']);
    const mv0 = mv;
    // Over the panel strip: its insertion mark and a card asking to attach; letting go there attaches the panel.
    let attach: Spot | null = null, card: HTMLElement | null = null;
    const overStrip = (ev: PointerEvent): Spot | null => {
      if (group.size !== 1 || !dockable || ev.shiftKey) return null;
      const r = this.strip.getBoundingClientRect();
      if (!r.width || ev.clientX < r.left - 4 || ev.clientX > r.right + 4 || ev.clientY < r.top || ev.clientY > r.bottom) return null;
      return this.layout.stripMode === 'expanded' ? this.stripSpot(ev.clientY) : { kind: 'stripAt', to: this.stripTarget(ev.clientY, f.active) };
    };
    const mv2 = (ev: PointerEvent) => {
      mv0(ev);
      if (group.size === 1 && dockable) this.nearTargets(ev.clientX, ev.clientY);
      attach = overStrip(ev);
      this.markStrip(attach);
      compass.near(ev.clientX, ev.clientY);
      const d = compass.hover(ev.clientX, ev.clientY);
      if (d && sideOf[d]) { dockTo = sideOf[d]; this.showEdge(dockTo); }
      if (attach) {
        dockTo = null; this.showEdge(null);
        if (!card) {
          const p = this.panels.get(f.active)!;
          card = document.body.appendChild(h('div', { class: 'drag-ghost attach-ask' }, h('span', { class: 'dg-ic' }, svgIcon(ICONS[p.icon], 16)), h('span', { class: 'dg-t' }, h('b', {}, p.title), h('small', {}, 'Attach to the panel strip? Let go to attach'))));
          card.style.left = card.style.top = '0px';
        }
        const onRight = this.stripOnRight(), sr = this.strip.getBoundingClientRect();
        card.style.transform = `translate(${Math.round(onRight ? sr.left - card.offsetWidth - 8 : sr.right + 8)}px, ${Math.round(ev.clientY - 20)}px)`;
      } else { card?.remove(); card = null; }
    };
    window.removeEventListener('pointermove', mv);
    const up = () => {
      window.removeEventListener('pointermove', mv2); window.removeEventListener('pointerup', up);
      compass.hide();
      this.showEdge(null);
      this.hideStripMarks(); this.clearNear(); card?.remove();
      if (attach) {
        // The panel's tabs go on the strip where the mark showed (the first there, the rest after it).
        const [first, ...rest] = [f.active, ...f.tabs.filter((t) => t !== f.active)];
        for (const t of rest) this.detach(t);
        this.drop(first, attach);
        if (rest.length) { this.layout.strip.splice(this.layout.strip.indexOf(first) + 1, 0, ...rest); this.commit(); }
        return;
      }
      if (dockTo) { L.floats = L.floats.filter((q) => q !== f); this.col(dockTo).groups.push({ tabs: [...f.tabs], active: f.active }); }
      this.commit();
    };
    window.addEventListener('pointermove', mv2);
    window.addEventListener('pointerup', up);
    void box;
  }

  // ───────────── docking at the window's edges ─────────────
  /** Near an edge of the work area (left / right of the window, top / bottom of the canvas): dock there. */
  private edgeAt(x: number, y: number, reach = 40): Side | null {
    const main = document.querySelector('.main')?.getBoundingClientRect(), center = document.querySelector('.center')?.getBoundingClientRect();
    if (!main) return null;
    if (y < main.top || y > main.bottom) return null;
    if (x < main.left + reach) return 'left';
    if (x > main.right - reach) return 'right';
    if (center && x > center.left && x < center.right) {
      if (y < center.top + reach) return 'top';
      if (y > center.bottom - reach) return 'bottom';
    }
    return null;
  }
  /**
   * The window's very left or right edge (the outer 16 px), where a dropped panel starts a new column of icons, if that
   * side has room for another column.
   */
  private farEdge(x: number, y: number): 'left' | 'right' | null {
    const main = document.querySelector('.main')?.getBoundingClientRect();
    if (!main || y < main.top || y > main.bottom) return null;
    const side = x < main.left + 16 ? 'left' : x > main.right - 16 ? 'right' : null;
    if (!side) return null;
    return this.cols(side).filter((c) => c.groups.length).length < 3 ? side : null;
  }
  private edgeHint: HTMLElement | null = null;
  /** The highlight showing where a panel will dock. */
  private showEdge(side: Side | null, edgeCol: 'left' | 'right' | null = null) {
    if (!side && !edgeCol) { this.edgeHint?.remove(); this.edgeHint = null; return; }
    const main = document.querySelector('.main')!.getBoundingClientRect(), center = document.querySelector('.center')!.getBoundingClientRect();
    if (edgeCol) {
      // A new column of icons at the window's edge: a slim highlight where it will be.
      this.edgeHint ??= document.body.appendChild(h('div', { class: 'dock-edge-hint' }));
      Object.assign(this.edgeHint.style, { left: `${edgeCol === 'left' ? main.left : main.right - 36}px`, top: `${main.top}px`, width: '36px', height: `${main.height}px` });
      return;
    }
    if (!side) return;
    const dock = this[side].getBoundingClientRect(), has = !this[side].classList.contains('empty');
    const r = side === 'left' ? { l: has ? dock.left : main.left, t: main.top, w: has ? dock.width : 220, h: main.height }
      : side === 'right' ? { l: has ? dock.left : main.right - 220, t: main.top, w: has ? dock.width : 220, h: main.height }
      : side === 'top' ? { l: center.left, t: center.top, w: center.width, h: has ? dock.height : 140 }
      : { l: center.left, t: has ? dock.top : center.bottom - 140, w: center.width, h: has ? dock.height : 140 };
    this.edgeHint ??= document.body.appendChild(h('div', { class: 'dock-edge-hint' }));
    Object.assign(this.edgeHint.style, { left: `${r.l}px`, top: `${r.t}px`, width: `${r.w}px`, height: `${r.h}px` });
  }

  // ───────────── drag and drop ─────────────
  private dragFrom(e: PointerEvent, id: string, click: () => void) {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY;
    let ghost: HTMLElement | null = null, hot: HTMLElement | null = null;
    const app = document.body;
    const compass = new Compass();
    const from = SIDES.find((sd) => this.col(sd).groups.some((g) => g.tabs.includes(id))) ?? null;
    const src = (e.currentTarget as HTMLElement | null) ?? null;
    // A button already on the icon strip is rearranged like one on the Commands bar: it is lifted, an empty block or a
    // line shows where it lands, and letting go away from the strip detaches it.
    const pinned = !!src?.closest('.qs-btn') && this.strip.contains(src) && this.layout.stripMode !== 'expanded';
    let lifted: HTMLElement | null = null, grab = { x: 0, y: 0 };
    const compassSpot = (d: CompassDir | null): Spot | null => {
      if (!d) return null;
      if (d === 'c') return { kind: 'loose', x: window.innerWidth / 2 - 130, y: window.innerHeight / 2 - 170 };
      const side: Side = d === 'l' ? 'left' : d === 'r' ? 'right' : d === 't' ? 'top' : 'bottom';
      return { kind: 'gap', side, at: this.col(side).groups.length };
    };
    const spotAt = (x: number, y: number): { spot: Spot; el: HTMLElement | null } => {
      const viaCompass = compassSpot(compass.hover(x, y));
      if (viaCompass) return { spot: viaCompass, el: null };
      // Right at the window's left or right edge: a new column of icons there (up to three columns a side).
      const far = this.farEdge(x, y);
      if (far) return { spot: { kind: 'edgecol', side: far }, el: null };
      let el = document.elementFromPoint(x, y) as HTMLElement | null;
      if (el?.closest('.qstrip')) return { spot: this.layout.stripMode === 'expanded' ? this.stripSpot(y) : { kind: 'stripAt', to: this.stripTarget(y, id) }, el: null };
      while (el && !(el as HTMLElement & { _spot?: Spot })._spot) el = el.parentElement;
      if (el) return { spot: (el as HTMLElement & { _spot: Spot })._spot, el };
      // Anywhere near an edge of the work area docks there (at the end of that dock).
      const side = this.edgeAt(x, y);
      if (side) return { spot: { kind: 'gap', side, at: this.col(side).groups.length }, el: null };
      return { spot: { kind: 'loose', x: x - 30, y: y - 12 }, el: null };
    };
    // The ghost: a small card that glides after the pointer and says what letting go will do.
    let gx = x0, gy = y0, tx = x0, ty = y0, raf = 0, what: HTMLElement | null = null;
    const glide = () => {
      raf = 0;
      if (!ghost) return;
      gx += (tx - gx) * 0.35; gy += (ty - gy) * 0.35;
      ghost.style.transform = `translate(${Math.round(gx + 14)}px, ${Math.round(gy + 10)}px)`;
      if (Math.abs(tx - gx) > 0.5 || Math.abs(ty - gy) > 0.5) raf = requestAnimationFrame(glide);
    };
    const say = (spot: Spot) => {
      const name = (g: { tabs: string[] }) => this.panels.get(g.tabs[0])?.title ?? 'panel';
      return spot.kind === 'group' ? `Group with ${name(spot.g)}` : spot.kind === 'float' ? `Group with ${name(spot.f)}` : spot.kind === 'gap' ? `Dock ${spot.side}` : spot.kind === 'newcol' ? 'New column' : spot.kind === 'edgecol' ? 'New icon column' : spot.kind === 'strip' || spot.kind === 'stripAt' ? (this.layout.strip.includes(id) ? 'Move on the panel strip' : 'Attach to the panel strip? Let go to attach') : pinned ? 'Detach: float here' : 'Float here';
    };
    const mv = (ev: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
        what = h('small', {}, '');
        ghost = h('div', { class: 'drag-ghost' }, h('span', { class: 'dg-ic' }, svgIcon(ICONS[this.panels.get(id)!.icon], 16)), h('span', { class: 'dg-t' }, h('b', {}, this.panels.get(id)!.title), what));
        ghost.style.left = '0px'; ghost.style.top = '0px';
        document.body.append(ghost);
        src?.classList.add('dragging-src');
        app.classList.add('panel-dragging');
        this.closeMenu();
        compass.show(document.querySelector('.main')!.getBoundingClientRect(), compassDirs(from));
        if (pinned && src) {
          const r = src.getBoundingClientRect();
          grab = { x: x0 - r.left, y: y0 - r.top };
          lifted = src.cloneNode(true) as HTMLElement;
          lifted.classList.add('qs-lifted');
          Object.assign(lifted.style, { width: `${r.width}px`, height: `${r.height}px` });
          document.body.append(lifted);
          src.classList.add('qs-from');
        }
      }
      tx = ev.clientX; ty = ev.clientY;
      if (!raf) raf = requestAnimationFrame(glide);
      this.nearTargets(ev.clientX, ev.clientY);
      compass.near(ev.clientX, ev.clientY);
      const { el, spot } = spotAt(ev.clientX, ev.clientY);
      this.markStrip(spot);
      // Over its own strip the button itself is what moves; away from it the card says what letting go does.
      const onStrip = !!lifted && spot.kind === 'stripAt';
      if (lifted) { lifted.hidden = !onStrip; lifted.style.left = `${ev.clientX - grab.x}px`; lifted.style.top = `${ev.clientY - grab.y}px`; ghost.hidden = onStrip; }
      if (el !== hot) { hot?.classList.remove('drop-hot'); el?.classList.add('drop-hot'); hot = el; }
      if (what) what.textContent = say(spot);
      this.showEdge(!el && spot.kind === 'gap' ? spot.side : null, spot.kind === 'edgecol' ? spot.side : null);
      // Over a tab strip that scrolls: near its ends it scrolls that way.
      const strip = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>('.dock-tabs');
      if (strip && strip.scrollWidth > strip.clientWidth) { const r = strip.getBoundingClientRect(); if (ev.clientX < r.left + 24) strip.scrollLeft -= 12; else if (ev.clientX > r.right - 24) strip.scrollLeft += 12; }
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      // Where it lands is read before the highlight goes: a highlighted slot is wider than a plain one.
      const spot = ghost ? spotAt(ev.clientX, ev.clientY).spot : null;
      hot?.classList.remove('drop-hot');
      this.showEdge(null);
      cancelAnimationFrame(raf);
      src?.classList.remove('dragging-src', 'qs-from');
      this.hideStripMarks(); this.clearNear(); lifted?.remove();
      if (!ghost || !spot) { click(); return; }
      ghost.remove();
      app.classList.remove('panel-dragging');
      compass.hide();
      this.drop(id, spot);
    };
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
  }

  private drop(id: string, spot: Spot) {
    const L = this.layout;
    // Taken off the strip: its block stays empty, as on the Commands bar.
    if (spot.kind !== 'strip' && spot.kind !== 'stripAt' && L.strip.includes(id)) { L.strip = liftFromStrip(L.strip, id); L.open = L.open.filter((x) => x !== id); }
    switch (spot.kind) {
      case 'stripAt': {
        const wasOpen = L.open.includes(id), strip = [...L.strip];
        if (!strip.includes(id)) this.detach(id);
        L.strip = placeOnStrip(strip, id, spot.to);
        if (wasOpen && strip.includes(id)) L.open = [...L.open.filter((x) => x !== id), id];
        break;
      }
      case 'group': if (spot.g.tabs.length === 1 && spot.g.tabs[0] === id) return; this.detach(id); spot.g.tabs.push(id); spot.g.active = id; spot.g.collapsed = false; break;
      case 'float': if (spot.f.tabs.length === 1 && spot.f.tabs[0] === id) return; this.detach(id); spot.f.tabs.push(id); spot.f.active = id; spot.f.collapsed = false; break;
      case 'newcol': {
        const ex = this.extraCols(spot.side);
        if (ex.length >= 2) return;
        const marker: Group = { tabs: [id], active: id };
        const nc: Column = { width: 240, groups: [marker] };
        this.detach(id);
        marker.tabs = [id]; marker.active = id;
        ex.push(nc);
        break;
      }
      case 'edgecol': {
        // The new column goes at the window's edge, folded to icons; the columns there move one place in.
        this.detach(id);
        const L2 = this.layout, side = spot.side, old = this.col(side), ex = this.extraCols(side);
        old.groups = old.groups.filter((g) => g.tabs.length);
        if (old.groups.length) { if (ex.filter((c) => c.groups.length).length >= 2) { this.dock(id, side); return; } ex.unshift(old); }
        L2[side] = { width: 240, groups: [{ tabs: [id], active: id }], collapsed: true };
        break;
      }
      case 'gap': {
        const col = this.cols(spot.side)[spot.col ?? 0] ?? this.col(spot.side);
        col.collapsed = col.collapsed && spot.col !== undefined;
        const marker: Group = { tabs: [id], active: id };
        col.groups.splice(spot.at, 0, marker);
        this.detach(id);
        marker.tabs = [id]; marker.active = id;
        break;
      }
      case 'strip': {
        // Work on the groups with the panel taken out (empty groups stay as placeholders so the index holds).
        // (The groups as the expanded strip shows them: ones holding only empty blocks aren't there.)
        const gs = this.stripGroups().filter((g) => g.some((x) => x !== STRIP_GAP)).map((g) => g.filter((x) => x !== id));
        if (spot.newGroup) gs.splice(spot.g, 0, [id]);
        else {
          const g = gs[Math.min(spot.g, gs.length - 1)] ?? (gs[0] = []);
          const i = spot.before ? g.indexOf(spot.before) : -1;
          g.splice(i < 0 ? g.length : i, 0, id);
        }
        const wasOpen = L.open.includes(id);
        this.detach(id);
        L.strip = PanelHost.joinGroups(gs);
        if (wasOpen) L.open.push(id);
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
    if (!this.canDock(id)) { this.showMenu(x, y, [...this.sizeItems(id).slice(1), null, { label: `Close ${this.panels.get(id)!.title}`, run: () => this.close(id) }]); return; }
    const w = this.where(id);
    const g = this.allGroups().find((q) => q.tabs.includes(id));
    this.showMenu(x, y, [
      { label: 'Float', disabled: w === 'float', run: () => this.float(id) },
      ...SIDES.map((sd) => ({ label: `Dock ${sd}`, disabled: !!this.col(sd).groups.find((q) => q.tabs.length === 1 && q.tabs[0] === id), run: () => this.dock(id, sd) })),
      { label: 'Pin to sidebar', disabled: w === 'strip', run: () => this.pinToStrip(id) },
      ...(w === 'strip' ? this.stripItems(id) : []),
      ...(g && g.tabs.length > 1 ? [{ label: 'Pin tab group to sidebar', run: () => this.pinGroupToStrip([...g.tabs]) }] : []),
      ...this.sizeItems(id),
      null,
      { label: `Close ${this.panels.get(id)!.title}`, run: () => this.close(id) },
    ]);
  }

  /**
   * A window's size items: Remember size (on: it opens at the size you last gave it; off: at its own size every
   * time) and Default size (back to its own size now).
   */
  private sizeItems(id: string) {
    const info = this.winInfo.get(id);
    if (!info) return [];
    const on = rememberSize(info.key);
    const fit = () => {
      const f = this.layout.floats.find((x) => x.tabs.includes(id));
      if (!f) return;
      f.w = Math.round(Math.min(window.innerWidth - 40, Math.max(260, info.def.w)));
      f.h = Math.round(Math.min(window.innerHeight - 80, Math.max(120, info.def.h)));
      this.commit();
    };
    return [null, {
      label: 'Remember size', check: on, run: () => {
        const off = new Set(PREFS.winSizeOff ?? []);
        if (on) off.add(info.key); else off.delete(info.key);
        const sizes = { ...(PREFS.winSizes ?? {}) };
        if (on) delete sizes[info.key];
        else { const f = this.layout.floats.find((x) => x.tabs.includes(id)); if (f && f.tabs.length === 1) sizes[info.key] = { w: Math.round(f.w), h: Math.round(f.h) }; }
        setPrefs({ winSizeOff: off.size ? [...off] : undefined, winSizes: Object.keys(sizes).length ? sizes : undefined });
      },
    }, { label: 'Default size', run: () => { const sizes = { ...(PREFS.winSizes ?? {}) }; delete sizes[info.key]; setPrefs({ winSizes: Object.keys(sizes).length ? sizes : undefined }); fit(); } }];
  }

  /** A strip button's own menu entries: separators around it and empty blocks (the Commands bar's). */
  private stripItems(id: string): { label: string; run: () => void; disabled?: boolean }[] {
    const L = this.layout, i = L.strip.indexOf(id);
    if (i < 0) return [];
    return [
      i > 0 && L.strip[i - 1] === STRIP_SEP
        ? { label: 'Remove separator above', run: () => { L.strip.splice(i - 1, 1); this.commit(); } }
        : { label: 'Add separator above', disabled: i === 0, run: () => { L.strip.splice(i, 0, STRIP_SEP); this.commit(); } },
      { label: 'Add empty block above', run: () => { L.strip.splice(i, 0, STRIP_GAP); this.commit(); } },
      ...(L.strip.includes(STRIP_GAP) ? [{ label: 'Remove every empty block', run: () => { L.strip = L.strip.filter((x) => x !== STRIP_GAP); this.commit(); } }] : []),
    ];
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

  /** A layout to save: window panels left out. */
  private sanitizeSaved(l: Layout): Layout {
    if (!this.transient.size) return l;
    const t = this.transient, keep = (o: { tabs: string[]; active: string }) => { o.tabs = o.tabs.filter((id) => !t.has(id)); if (t.has(o.active)) o.active = o.tabs[0] ?? ''; };
    for (const sd of SIDES) for (const c of [l[sd], ...(sd === 'left' ? l.leftCols ?? [] : sd === 'right' ? l.rightCols ?? [] : [])]) if (c) { c.groups.forEach(keep); c.groups = c.groups.filter((g) => g.tabs.length); }
    l.floats.forEach(keep); l.floats = l.floats.filter((f) => f.tabs.length);
    l.strip = l.strip.filter((id) => !t.has(id)); l.open = l.open.filter((id) => !t.has(id));
    return l;
  }

  private sanitize(src: Layout): Layout {
    const l = clone({ ...ESSENTIALS, ...src });
    const known = new Set(this.panels.keys());
    const seen = new Set<string>();
    const keep = (id: string) => known.has(id) && !seen.has(id) && (seen.add(id), true);
    for (const side of SIDES) {
      l[side] = { width: l[side]?.width || (side === 'top' || side === 'bottom' ? 200 : 260), groups: (l[side]?.groups ?? []).map((g) => ({ ...g, tabs: g.tabs.filter(keep) })).filter((g) => g.tabs.length) };
      for (const g of l[side]!.groups) if (!g.tabs.includes(g.active)) g.active = g.tabs[0];
    }
    for (const k of ['leftCols', 'rightCols'] as const) {
      l[k] = (l[k] ?? []).slice(0, 2).map((c) => ({ ...c, width: c.width || 240, groups: (c.groups ?? []).map((g) => ({ ...g, tabs: g.tabs.filter(keep) })).filter((g) => g.tabs.length) })).filter((c) => c.groups.length);
      for (const c of l[k]!) for (const g of c.groups) if (!g.tabs.includes(g.active)) g.active = g.tabs[0];
    }
    l.colOpen = (l.colOpen ?? []).filter((id) => seen.has(id));
    l.floats = (l.floats ?? []).map((f) => ({ ...f, tabs: f.tabs.filter(keep) })).filter((f) => f.tabs.length);
    for (const f of l.floats) if (!f.tabs.includes(f.active)) f.active = f.tabs[0];
    l.strip = tidyStrip((l.strip ?? []).filter((id) => id === STRIP_SEP || id === STRIP_GAP || keep(id)));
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

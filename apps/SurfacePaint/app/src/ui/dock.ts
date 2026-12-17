// SurfacePaint's panels: the suite's docking (@forge/controls/workspace) with this app's workspaces. Each of its four
// modes (Texture Painting, UV Editing, Material Lab, Material Graph) has its own panels, workspaces and arrangement, so
// going from one to another leaves the others as they were. `.main` also holds the Tools panel, and the bar docks above
// and below it the tool bar (ui/app.ts).
import { PanelHost, type Layout as BaseLayout, type PanelDef as BaseDef, type ToolsSlot, type WorkspacePrefs } from '@forge/controls/workspace';
import { bus } from '../util';
import { requestRender } from '../core/core';
import { modal } from './widgets';

export type DockApp = 'main' | 'uv' | 'lab' | 'graph';
export interface PanelDef extends BaseDef { /** The modes it belongs to; default Texture Painting. */ apps?: DockApp[] }
/** Where every panel is, plus the Tools panel and the tool bar. */
export interface Layout extends BaseLayout {
  toolsAt?: 'left' | 'right' | 'float'; toolsPos?: { x: number; y: number }; toolsSlot?: ToolsSlot; toolsColumns?: 1 | 2 | 3;
  controlAt?: 'top' | 'bottom' | 'float'; controlPos?: { x: number; y: number }; controlBar?: boolean;
}

// ---------------------------------------------------------------- the workspaces that come with it
const g = (tabs: string[], height = 25, collapsed = false) => ({ tabs, active: tabs[0], height, ...(collapsed ? { collapsed } : {}) });
const col = (width: number, ...groups: ReturnType<typeof g>[]) => ({ width, groups });
const lay = (o: Partial<Layout>): Layout => ({ left: col(320), right: col(350), strip: [], open: [], floats: [], ...o });
const PAINT_REST = ['display', 'history', 'log'];
/** Texture set list, layers (with the texture set's settings), and the properties of whatever is selected. */
const painting = () => [g(['texsetlist'], 13), g(['layers', 'texset'], 30), g(['properties'], 57)];
const BUILTINS: Record<DockApp, Record<string, Layout>> = {
  main: {
    // Substance Painter 9/10: assets on the left; texture set list, layers, properties on the right
    'Substance default': lay({ left: col(320, g(['shelf'])), right: col(350, ...painting()), strip: PAINT_REST }),
    // Substance Painter 7/8: assets along the bottom
    'Substance classic': lay({ right: col(350, ...painting()), bottom: col(220, g(['shelf'])), strip: PAINT_REST }),
    'Properties on the left': lay({ left: col(310, g(['properties'])), right: col(350, g(['texsetlist'], 22), g(['layers', 'texset'], 78)), bottom: col(200, g(['shelf'])), strip: PAINT_REST }),
    // two sections on the right, everything else behind a tab or an icon
    Compact: lay({ right: col(310, g(['layers', 'texsetlist', 'texset'], 50), g(['properties'], 50)), strip: ['shelf', ...PAINT_REST] }),
    // as much viewport as possible: every panel is an icon that pops out
    'Big viewport': lay({ strip: ['layers', 'properties', 'texsetlist', 'texset', 'shelf', ...PAINT_REST] }),
  },
  uv: { 'UV Editing': lay({ left: col(280, g(['uvinfo'])), right: col(340, g(['texsetlist'], 22), g(['uvtools'], 78)), strip: ['display', 'log'] }) },
  lab: {
    'Material Lab': lay({ left: col(320, g(['shelf'])), right: col(340, g(['mllayers'], 34), g(['mlprops'], 46), g(['mlparams'], 24, true)) }),
    'Lab, assets below': lay({ right: col(340, g(['mllayers'], 34), g(['mlprops'], 46), g(['mlparams'], 24, true)), bottom: col(200, g(['shelf'])) }),
  },
  graph: {
    'Material Graph': lay({ left: col(290, g(['nodes', 'shelf'])), right: col(340, g(['mlprops'], 66), g(['mlparams'], 34, true)) }),
    'Big graph': lay({ right: col(320, g(['mlprops'], 66), g(['mlparams'], 34, true)), strip: ['nodes', 'shelf'] }),
  },
};

// ---------------------------------------------------------------- what is kept
/** Arrangements by mode. (`sp.dock*` and `sp.workspaces` were the docks before 0.7.) */
const KEY = 'sp.frame';
type Kept = Partial<Record<DockApp, WorkspacePrefs<Layout>>>;
let kept: Kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') as Kept; } catch { return {}; } })();
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* */ } };
/** Workspaces you named before 0.7 come along. */
function fromBefore() {
  if (kept.main) return;
  let old: Record<string, any> = {}; try { old = JSON.parse(localStorage.getItem('sp.workspaces') || '{}'); } catch { return; }
  const names = Object.keys(old).filter((n) => !BUILTINS.main[n]); if (!names.length) return;
  const groups = (c: any) => (c?.groups || []).map((q: any) => ({ tabs: q.tabs, active: q.active, height: Math.max(6, Math.round((q.size || 1) * 100)) }));
  const side = (c: any) => ({ width: Math.max(200, Math.min(560, c?.w || 320)), groups: groups(c) });
  const layouts: Record<string, Layout> = {};
  for (const n of names) {
    const o = old[n]; if (!o?.right) continue;
    const L = lay({ left: side(o.left), right: side(o.right), leftCols: o.left2?.groups?.length ? [side(o.left2)] : [], rightCols: o.right2?.groups?.length ? [side(o.right2)] : [],
      bottom: { width: o.bottom?.h || 200, groups: groups(o.bottom) }, strip: o.bar || [], floats: (o.floats || []).map((f: any) => ({ tabs: f.tabs, active: f.active, x: f.x, y: f.y, w: f.w, h: f.h })) });
    layouts[n] = L; layouts[`__saved:${n}`] = JSON.parse(JSON.stringify(L));
  }
  kept.main = { current: 'Substance default', layouts, custom: names.filter((n) => layouts[n]) };
}

/** Before 0.15 there were two panels, Tool properties (`properties`) and Properties (`layerprops`). Now there is one: it takes the
 *  place of the first, with the room of both when they were in one column. */
function oneProperties(L: Layout) {
  const OLD = 'layerprops', NEW = 'properties';
  const cols = [L.left, ...(L.leftCols ?? []), L.right, ...(L.rightCols ?? []), L.top, L.bottom].filter((c): c is NonNullable<typeof c> => !!c?.groups);
  const boxes = [...cols.flatMap((c) => c.groups), ...(L.floats ?? [])], lists = [L.strip ?? [], L.open ?? [], L.colOpen ?? []];
  if (![...boxes.map((b) => b.tabs), ...lists].some((t) => t.includes(OLD))) return;
  const out = (id: string) => { for (const b of boxes) { b.tabs = b.tabs.filter((x) => x !== id); if (b.active === id) b.active = b.tabs[0] ?? ''; } for (const t of lists) while (t.includes(id)) t.splice(t.indexOf(id), 1); };
  // only an icon, while the other one is in the open: then that one's place is the better one
  if (!boxes.some((b) => b.tabs.includes(NEW)) && boxes.some((b) => b.tabs.includes(OLD))) {
    out(NEW); for (const b of boxes) { b.tabs = b.tabs.map((x) => (x === OLD ? NEW : x)); if (b.active === OLD) b.active = NEW; } for (const t of lists) while (t.includes(OLD)) t.splice(t.indexOf(OLD), 1);
    return;
  }
  for (const c of cols) { const was = c.groups.find((q) => q.tabs.length === 1 && q.tabs[0] === OLD), to = c.groups.find((q) => q.tabs.includes(NEW)); if (was && to) to.height = (to.height ?? 25) + (was.height ?? 25); }
  if (!boxes.some((b) => b.tabs.includes(NEW)) && !lists[0].includes(NEW)) for (const t of lists) { const i = t.indexOf(OLD); if (i >= 0) t[i] = NEW; }
  out(OLD);
  for (const c of cols) c.groups = c.groups.filter((q) => q.tabs.length);
  if (L.floats) L.floats = L.floats.filter((f) => f.tabs.length);
}

// ---------------------------------------------------------------- setup
let app: DockApp = 'main';
let defs = new Map<string, PanelDef>();
export let host: PanelHost<Layout>;
export function initDock(list: PanelDef[]) {
  defs = new Map(list.map((d) => [d.id, { fill: true, ...d }])); fromBefore();
  for (const L of Object.values(kept.main?.layouts ?? {})) { try { oneProperties(L); } catch { /* a layout this can't read is tidied by the host */ } }
  host = new PanelHost<Layout>([...defs.values()], {
    get builtins() { return BUILTINS[app]; },
    allow: (id) => (defs.get(id)?.apps ?? ['main']).includes(app),
    load: () => kept[app], save: (w) => { kept[app] = w; keep(); },
    comeHome: true, dockSize: { side: 320, row: 210 }, floatSize: () => ({ w: 330, h: 420 }),
    modal: (title, body) => { let close = () => {}; void modal(title, body, [], { width: 380, onOpen: (_r, c) => { close = () => c(null); } }); return () => close(); },
  });
  host.onRender(() => { bus.emit('dock'); bus.emit('workspace'); });
  // the viewport follows whatever the panels leave it
  const vp = document.querySelector('.viewport'); let was = '';
  const room = () => { const r = vp?.getBoundingClientRect(); const k = r ? [r.left, r.top, r.width, r.height].join() : ''; if (k === was) return; was = k; requestRender(); bus.emit('viewrects'); };
  if (vp) new ResizeObserver(room).observe(vp);
  host.onRender(() => requestAnimationFrame(room));
  return host;
}
/** Go to a mode's own panels (or back to the painter's). */
export function setDockApp(a: DockApp) { if (a === app || !host) return; app = a; host.reload(); }
export const dockApp = () => app;

// ---------------------------------------------------------------- what the rest of the app asks
const here = (id: string) => !!host && (defs.get(id)?.apps ?? ['main']).includes(app);
export const workspaceNames = () => host.workspaces();
export const isBuiltinWorkspace = (n: string) => !!BUILTINS[app][n];
export const currentWorkspace = () => host?.current ?? '';
export const applyWorkspace = (name: string) => host.switchWorkspace(name);
export const resetWorkspace = () => host.resetWorkspace();
export const saveWorkspaceAs = () => host.newWorkspaceDialog();
export const manageWorkspaces = () => host.manageDialog();
export const isVisible = (id: string) => here(id) && host.isShown(id);
export const isOpen = (id: string) => here(id) && host.where(id) !== null;
export const showPanel = (id: string) => host.open(id, true);
export const closePanel = (id: string) => host.close(id);
export const togglePanel = (id: string) => host.toggle(id);
export const panelList = () => host.list().map((p) => ({ id: p.id, title: p.title, open: host.isOpen(p.id), inBar: host.where(p.id) === 'strip' }));
/** Fold a panel's section to its title, or open it. */
export const foldPanel = (id: string, on: boolean) => { if (here(id)) host.fold(id, on); };

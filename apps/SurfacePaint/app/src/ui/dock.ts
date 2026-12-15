// Docking, Substance style. Every panel can be dragged by its tab into another panel (as a tab), above or
// below it, to the left / right / bottom edge of the viewport, onto the side bar, or out as a floating window.
// Layouts are saved, and whole layouts can be stored as named workspaces.
import { bus, h, clamp } from '../util';
import { icon } from './icons';
import { requestRender } from '../core/core';
import { DragCard, DropSlot, dragSession, placeAt, type SlotSize } from '@forge/controls/dragflow';

/** `app`: a panel of one workspace only (Material Graph's Nodes library): it is in that workspace's layout and
 *  nowhere else. */
export interface PanelDef { id: string; title: string; icon: string; el: HTMLElement; titleEl?: HTMLElement; app?: 'graph' | 'uv' }
interface Group { tabs: string[]; active: string; size: number }
interface Float { tabs: string[]; active: string; x: number; y: number; w: number; h: number }
/** left / right: the outer columns; left2 / right2: a second column beside each, next to the viewport (made by
 *  dropping a panel on the viewport's side while that side already has a column). */
type Area = 'left' | 'left2' | 'right2' | 'right' | 'bottom';
const AREAS: Area[] = ['left', 'left2', 'right2', 'right', 'bottom'];
type Col = { w: number; groups: Group[] };
export interface Layout { left: Col; right: Col; left2?: Col; right2?: Col; bottom: { h: number; groups: Group[] }; floats: Float[]; bar: string[] }
const col = (a: Area): Col => ((L as any)[a] ||= { w: 300, groups: [] });

const panels = new Map<string, PanelDef>();
let L: Layout;
let areaEls: Record<Area, HTMLElement>; let splitEls: Record<Area, HTMLElement>; let barEl: HTMLElement; let flyEl: HTMLElement; let floatLayer: HTMLElement; let centerEl: HTMLElement;
let flyOpen: string | null = null;
let current = 'Substance default';
/** Which layout is up: the app's, or Material Graph's own (its Nodes library, and Assets; no painting panels). Each
 *  is kept apart, so going in and out of Material Graph leaves your layout as it was. */
let app: 'main' | 'graph' | 'uv' = 'main';
const KEY = () => (app === 'graph' ? 'sp.dock.graph' : app === 'uv' ? 'sp.dock.uv' : 'sp.dock');
/** UV Editing: its status on the left, the texture set list and its tools on the right. */
const UV_LAYOUT = (): Layout => ({ left: { w: 280, groups: [g(['uvinfo'])] }, right: { w: 340, groups: [g(['texsetlist'], 0.22), g(['uvtools'], 0.78)] }, bottom: { h: 200, groups: [] }, floats: [], bar: ['display', 'log'] });
/** Panels of the main layout UV Editing keeps. */
const UV_SHARED = new Set(['texsetlist', 'display', 'log']);
const GRAPH_LAYOUT = (): Layout => ({ left: { w: 300, groups: [g(['nodes', 'shelf'])] }, right: { w: 300, groups: [] }, bottom: { h: 200, groups: [] }, floats: [], bar: [] });

// ---------------------------------------------------------------- built-in workspaces
const g = (tabs: string[], size = 1): Group => ({ tabs, active: tabs[0], size });
export const WORKSPACES: Record<string, () => Layout> = {
  // Substance Painter 9/10: assets on the left; texture set list, layers + texture set settings, properties on the right
  'Substance default': () => ({
    left: { w: 330, groups: [g(['shelf'])] },
    right: { w: 380, groups: [g(['texsetlist'], 0.25), g(['layers', 'texset'], 0.45), g(['layerprops'], 0.4), g(['properties'], 0.6)] },
    bottom: { h: 210, groups: [] }, floats: [], bar: ['display', 'history', 'log'],
  }),
  // Substance Painter 7/8: assets along the bottom
  'Substance classic': () => ({
    left: { w: 300, groups: [] },
    right: { w: 380, groups: [g(['texsetlist'], 0.25), g(['layers', 'texset'], 0.45), g(['layerprops'], 0.4), g(['properties'], 0.6)] },
    bottom: { h: 220, groups: [g(['shelf'])] }, floats: [], bar: ['display', 'history', 'log'],
  }),
  // what SurfacePaint 0.3 used: properties on the left
  'Properties on the left': () => ({
    left: { w: 300, groups: [g(['properties'])] },
    right: { w: 360, groups: [g(['texsetlist'], 0.2), g(['layers'], 0.6), g(['layerprops'], 0.45), g(['texset'], 0.45)] },
    bottom: { h: 190, groups: [g(['shelf'])] }, floats: [], bar: ['display', 'history', 'log'],
  }),
  // as much viewport as possible: everything on one column, the rest in the side bar
  'Big viewport': () => ({
    left: { w: 300, groups: [] },
    right: { w: 360, groups: [g(['layers', 'texset'], 0.5), g(['layerprops'], 0.4), g(['properties'], 0.6)] },
    bottom: { h: 200, groups: [] }, floats: [], bar: ['shelf', 'texsetlist', 'display', 'history', 'log'],
  }),
};
const ALL_IDS = () => [...panels.keys()];

// ---------------------------------------------------------------- persistence
function save() { try { localStorage.setItem(KEY(), JSON.stringify({ L, current })); } catch { /* */ } }
function load(): Layout | null {
  try { const d = JSON.parse(localStorage.getItem(KEY()) || 'null'); if (d?.L?.right) { if (app === 'main') current = d.current || current; return d.L; } } catch { /* */ }
  return null;
}
/** Switch to Material Graph's layout (or back to the app's). */
export function setDockApp(a: 'main' | 'graph' | 'uv') {
  if (a === app || !L) return; save(); app = a; flyOpen = null;
  L = sanitize(load() || (a === 'graph' ? GRAPH_LAYOUT() : a === 'uv' ? UV_LAYOUT() : WORKSPACES['Substance default']()));
  if (a === 'graph' && !locate('nodes')) { L.left.groups.unshift(g(['nodes'])); }
  render();
}
export const dockApp = () => app;
export function savedWorkspaces(): Record<string, Layout> { try { return JSON.parse(localStorage.getItem('sp.workspaces') || '{}'); } catch { return {}; } }
export function saveWorkspace(name: string) { const all = savedWorkspaces(); all[name] = JSON.parse(JSON.stringify(L)); try { localStorage.setItem('sp.workspaces', JSON.stringify(all)); } catch { /* */ } current = name; save(); bus.emit('workspace'); }
export function deleteWorkspace(name: string) { const all = savedWorkspaces(); delete all[name]; try { localStorage.setItem('sp.workspaces', JSON.stringify(all)); } catch { /* */ } bus.emit('workspace'); }
export function applyWorkspace(name: string) {
  const saved = savedWorkspaces()[name];
  const lay = saved ? JSON.parse(JSON.stringify(saved)) : WORKSPACES[name]?.();
  if (!lay) return;
  L = sanitize(lay); current = name; flyOpen = null; render(); bus.emit('workspace');
}
export const currentWorkspace = () => current;

/** New panel → the panel it starts above in older saved layouts. */
const NEW_PANEL_NEAR: Record<string, string> = { layerprops: 'properties' };
/** Drop unknown ids, empty groups, and put panels that are nowhere into the side bar (except ones closed on purpose). */
function sanitize(x: Layout): Layout {
  // a workspace's own panels are only in its layout; Material Graph keeps the Assets and its Nodes, nothing else
  const known = new Set(ALL_IDS().filter((id) => (app === 'graph' ? panels.get(id)!.app === 'graph' || id === 'shelf' : app === 'uv' ? panels.get(id)!.app === 'uv' || UV_SHARED.has(id) : !panels.get(id)!.app))); const seen = new Set<string>();
  const fix = (gr: Group[]) => gr.map((q) => { q.tabs = q.tabs.filter((t) => known.has(t) && !seen.has(t) && (seen.add(t), true)); if (!q.tabs.includes(q.active)) q.active = q.tabs[0]; q.size = q.size > 0 ? q.size : 1; return q; }).filter((q) => q.tabs.length);
  x.left2 ||= { w: 300, groups: [] }; x.right2 ||= { w: 300, groups: [] };
  x.left.groups = fix(x.left.groups || []); x.right.groups = fix(x.right.groups || []); x.left2.groups = fix(x.left2.groups || []); x.right2.groups = fix(x.right2.groups || []); x.bottom.groups = fix(x.bottom.groups || []);
  x.floats = (x.floats || []).map((f) => { f.tabs = f.tabs.filter((t) => known.has(t) && !seen.has(t) && (seen.add(t), true)); if (!f.tabs.includes(f.active)) f.active = f.tabs[0]; return f; }).filter((f) => f.tabs.length);
  x.bar = (x.bar || []).filter((t) => known.has(t) && !seen.has(t) && (seen.add(t), true));
  (x as any).closed = ((x as any).closed || []).filter((t: string) => known.has(t) && !seen.has(t));
  // panels added in an update go next to their neighbor in layouts saved before them (not into the side bar)
  for (const [id, by] of Object.entries(NEW_PANEL_NEAR)) {
    if (!known.has(id) || seen.has(id) || (x as any).closed.includes(id)) continue;
    for (const gr of [x.left.groups, x.right.groups, x.left2.groups, x.right2.groups, x.bottom.groups]) {
      const k = gr.findIndex((q) => q.tabs.includes(by)); if (k < 0) continue;
      gr.splice(k, 0, { tabs: [id], active: id, size: gr[k].size * 0.7 }); seen.add(id); break;
    }
  }
  for (const id of known) if (!seen.has(id) && !(x as any).closed.includes(id)) x.bar.push(id);
  if (app === 'graph') x.bar = x.bar.filter((id) => id !== 'shelf');   // Assets stays a tab beside Nodes, not in the side bar
  return x;
}

// ---------------------------------------------------------------- setup
export function initDock(o: { areas: Record<Area, HTMLElement>; splits: Record<Area, HTMLElement>; bar: HTMLElement; center: HTMLElement; root: HTMLElement }, defs: PanelDef[]) {
  for (const d of defs) panels.set(d.id, d);
  areaEls = o.areas; splitEls = o.splits; barEl = o.bar; centerEl = o.center;
  flyEl = h('section.dflyout', { hidden: true }); o.root.appendChild(flyEl);
  floatLayer = h('div.dfloats'); o.root.appendChild(floatLayer);
  L = sanitize(load() || WORKSPACES['Substance default']());
  setupAreaSplitters(o.root);
  document.addEventListener('pointerdown', (e) => { if (flyOpen && !flyEl.contains(e.target as Node) && !barEl.contains(e.target as Node) && !(e.target as HTMLElement).closest('.menu')) { flyOpen = null; renderFly(); } }, true);
  render();
}
/** Where a panel is now. */
function locate(id: string): { kind: 'group'; area: Area; gi: number } | { kind: 'float'; fi: number } | { kind: 'bar' } | null {
  for (const a of AREAS) { const gi = (a === 'bottom' ? L.bottom : col(a)).groups.findIndex((q) => q.tabs.includes(id)); if (gi >= 0) return { kind: 'group', area: a, gi }; }
  const fi = L.floats.findIndex((f) => f.tabs.includes(id)); if (fi >= 0) return { kind: 'float', fi };
  if (L.bar.includes(id)) return { kind: 'bar' };
  return null;
}
function detach(id: string) {
  for (const a of AREAS) for (const q of (a === 'bottom' ? L.bottom : col(a)).groups) { const i = q.tabs.indexOf(id); if (i >= 0) { q.tabs.splice(i, 1); if (q.active === id) q.active = q.tabs[Math.max(0, i - 1)]; } }
  for (const f of L.floats) { const i = f.tabs.indexOf(id); if (i >= 0) { f.tabs.splice(i, 1); if (f.active === id) f.active = f.tabs[Math.max(0, i - 1)]; } }
  L.bar = L.bar.filter((x) => x !== id); (L as any).closed = ((L as any).closed || []).filter((x: string) => x !== id);
  for (const a of AREAS) (a === 'bottom' ? L.bottom : col(a)).groups = (a === 'bottom' ? L.bottom : col(a)).groups.filter((q) => q.tabs.length);
  L.floats = L.floats.filter((f) => f.tabs.length);
  if (flyOpen === id) flyOpen = null;
}
export function isVisible(id: string) { const l = locate(id); return !!l && l.kind !== 'bar' ? true : flyOpen === id; }
export function isOpen(id: string) { return !!locate(id); }
/** Show a panel: bring its tab forward, open it from the side bar, or dock a closed one on the right. */
export function showPanel(id: string) {
  const l = locate(id);
  if (!l) { L.right.groups.push(g([id], 0.5)); }
  else if (l.kind === 'group') L[l.area].groups[l.gi].active = id;
  else if (l.kind === 'float') L.floats[l.fi].active = id;
  else { flyOpen = id; }
  render();
}
export function togglePanel(id: string) {
  const l = locate(id);
  if (!l) return showPanel(id);
  if (l.kind === 'bar') { flyOpen = flyOpen === id ? null : id; renderFly(); renderBar(); return; }
  closePanel(id);
}
export function closePanel(id: string) { detach(id); (L as any).closed = [...((L as any).closed || []), id]; render(); }
export function panelList() { return [...panels.values()].map((p) => ({ id: p.id, title: p.title, open: !!locate(p.id) && locate(p.id)!.kind !== 'bar', inBar: locate(p.id)?.kind === 'bar' })); }

// ---------------------------------------------------------------- render
function render() {
  for (const a of AREAS) renderArea(a);
  renderFloats(); renderBar(); renderFly(); save();
  requestAnimationFrame(() => { requestRender(); bus.emit('viewrects'); });
  bus.emit('dock');
}
function tabEl(id: string, grp: { tabs: string[]; active: string }, where: 'group' | 'float' | 'fly') {
  const p = panels.get(id)!;
  const t = h('div.dtab' + (grp.active === id ? '.on' : ''), { role: 'tab', 'aria-selected': String(grp.active === id), title: 'Drag to move this panel' },
    p.titleEl || h('span.dtab-t', { text: p.title }));
  if (p.titleEl) p.titleEl.classList.add('dtab-t');
  const x = h('button.dtab-x', { type: 'button', title: 'Close (reopen it from the Window menu)', 'aria-label': 'Close ' + p.title, html: icon('close', 11) });
  x.addEventListener('pointerdown', (e) => e.stopPropagation());
  x.addEventListener('click', (e) => { e.stopPropagation(); closePanel(id); });
  t.appendChild(x);
  t.addEventListener('pointerdown', (e) => { if (e.button !== 0) return; startTabDrag(e, id, () => { grp.active = id; render(); }); });
  void where;
  return t;
}
function groupEl(grp: Group, area: Area, gi: number) {
  const el = h('div.dgroup', { style: { flex: `${grp.size} 1 0` }, 'data-area': area, 'data-gi': gi });
  const head = h('div.dhead', {}, ...grp.tabs.map((id) => tabEl(id, grp, 'group')), h('div.grow'),
    // Substance-style header buttons: float the panel out as its own window, tuck it into the side bar, close it
    h('button.dh-btn', { type: 'button', title: 'Float this panel in its own window', html: icon('float', 12), onclick: (e: MouseEvent) => { const r = (e.currentTarget as HTMLElement).closest('.dgroup')!.getBoundingClientRect(); drop(grp.active, { kind: 'float', x: Math.max(0, Math.min(innerWidth - 340, r.left + 40)), y: Math.max(0, r.top + 30) } as any); } }),
    h('button.dh-btn', { type: 'button', title: 'Move to the side bar', html: icon('chevron', 12), onclick: () => { const tabs = [...grp.tabs]; for (const id of tabs) { detach(id); L.bar.push(id); } render(); } }),
    h('button.dh-btn', { type: 'button', title: 'Close (reopen it from the Window menu)', html: icon('close', 11), onclick: () => closePanel(grp.active) }));
  const body = h('div.dbody'); const p = panels.get(grp.active); if (p) body.appendChild(p.el);
  el.append(head, body);
  return el;
}
function renderArea(a: Area) {
  const box = areaEls[a]; box.innerHTML = '';
  const grs = (a === 'bottom' ? L.bottom : col(a)).groups;
  // flex-grow values that add up to less than 1 only share out that fraction of the space (a lone group at 0.6 filled 60%
  // of the column, leaving the rest black): keep the proportions but make them add up to 1
  const tot = grs.reduce((t, q) => t + (q.size > 0 ? q.size : 1), 0); if (tot > 0) for (const q of grs) q.size = (q.size > 0 ? q.size : 1) / tot;
  box.hidden = !grs.length; splitEls[a].hidden = !grs.length;
  if (a === 'bottom') box.style.height = L.bottom.h + 'px'; else box.style.width = col(a).w + 'px';
  grs.forEach((q, i) => {
    if (i) box.appendChild(innerSplit(a, i));
    box.appendChild(groupEl(q, a, i));
  });
}
/** Splitter between two groups of the same area: moves size between them. */
function innerSplit(a: Area, i: number) {
  const sp = h('div.dsplit' + (a === 'bottom' ? '.v' : '.h'));
  sp.addEventListener('pointerdown', (e) => {
    e.preventDefault(); sp.setPointerCapture(e.pointerId); sp.classList.add('active');
    const box = areaEls[a]; const els = box.querySelectorAll<HTMLElement>(':scope > .dgroup');
    const A = (a === 'bottom' ? L.bottom : col(a)).groups[i - 1], B = (a === 'bottom' ? L.bottom : col(a)).groups[i]; const ra = els[i - 1].getBoundingClientRect(), rb = els[i].getBoundingClientRect();
    const horiz = a === 'bottom'; const pa = horiz ? ra.width : ra.height, pb = horiz ? rb.width : rb.height; const tot = A.size + B.size; const start = horiz ? e.clientX : e.clientY;
    const mv = (ev: PointerEvent) => {
      const d = (horiz ? ev.clientX : ev.clientY) - start; const na = clamp(pa + d, 60, pa + pb - 60);
      A.size = (tot * na) / (pa + pb); B.size = tot - A.size;
      els[i - 1].style.flex = `${A.size} 1 0`; els[i].style.flex = `${B.size} 1 0`; requestRender(); bus.emit('viewrects');
    };
    const up = () => { sp.removeEventListener('pointermove', mv); sp.removeEventListener('pointerup', up); sp.classList.remove('active'); save(); };
    sp.addEventListener('pointermove', mv); sp.addEventListener('pointerup', up);
  });
  return sp;
}
function setupAreaSplitters(root: HTMLElement) {
  for (const a of AREAS) {
    const sp = splitEls[a];
    sp.addEventListener('pointerdown', (e) => {
      e.preventDefault(); sp.setPointerCapture(e.pointerId); sp.classList.add('active');
      const start = a === 'bottom' ? e.clientY : e.clientX; const v0 = a === 'bottom' ? L.bottom.h : col(a).w;
      const mv = (ev: PointerEvent) => {
        const p = a === 'bottom' ? ev.clientY : ev.clientX; const d = a === 'left' || a === 'left2' ? p - start : start - p;
        const v = clamp(v0 + d, a === 'bottom' ? 90 : 220, a === 'bottom' ? innerHeight * 0.6 : innerWidth * 0.45);
        if (a === 'bottom') { L.bottom.h = v; areaEls.bottom.style.height = v + 'px'; } else { col(a).w = v; areaEls[a].style.width = v + 'px'; }
        requestRender(); bus.emit('viewrects');
      };
      const up = () => { sp.removeEventListener('pointermove', mv); sp.removeEventListener('pointerup', up); sp.classList.remove('active'); save(); };
      sp.addEventListener('pointermove', mv); sp.addEventListener('pointerup', up);
    });
  }
  void root;
}
function renderFloats() {
  floatLayer.innerHTML = '';
  L.floats.forEach((f, fi) => {
    const head = h('div.dhead.fhead', {}, ...f.tabs.map((id) => tabEl(id, f, 'float')), h('div.grow'));
    const body = h('div.dbody'); const p = panels.get(f.active); if (p) body.appendChild(p.el);
    f.x = clamp(f.x, 0, innerWidth - 80); f.y = clamp(f.y, 0, innerHeight - 40);
    const win = h('div.dfloat', { style: { left: f.x + 'px', top: f.y + 'px', width: f.w + 'px', height: f.h + 'px' }, 'data-fi': fi }, head, body);
    // drag the empty part of the title bar to move the window
    head.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.dtab') || e.button !== 0) return;
      e.preventDefault(); head.setPointerCapture(e.pointerId); const sx = e.clientX - f.x, sy = e.clientY - f.y;
      const mv = (ev: PointerEvent) => { f.x = ev.clientX - sx; f.y = ev.clientY - sy; win.style.left = f.x + 'px'; win.style.top = f.y + 'px'; };
      const up = () => { head.removeEventListener('pointermove', mv); head.removeEventListener('pointerup', up); save(); };
      head.addEventListener('pointermove', mv); head.addEventListener('pointerup', up);
    });
    new ResizeObserver(() => { if (!win.isConnected) return; f.w = win.offsetWidth; f.h = win.offsetHeight; save(); }).observe(win);
    floatLayer.appendChild(win);
  });
}
function renderBar() {
  barEl.querySelectorAll('.ib.dock').forEach((b) => b.remove());
  const first = barEl.firstChild;
  for (const id of L.bar) {
    const p = panels.get(id)!;
    const b = h('button.ib.dock', { type: 'button', title: p.title + ' (drag it along the bar, or out to dock it)', 'aria-label': p.title, 'aria-pressed': String(flyOpen === id), html: icon(p.icon, 18) });
    b.addEventListener('pointerdown', (e) => { if (e.button === 0) startTabDrag(e, id, () => {}); });
    b.addEventListener('click', () => { flyOpen = flyOpen === id ? null : id; renderFly(); renderBar(); });
    barEl.insertBefore(b, first);
  }
}
function renderFly() {
  flyEl.innerHTML = ''; flyEl.hidden = !flyOpen;
  if (!flyOpen) return;
  const id = flyOpen; const p = panels.get(id)!; const pseudo = { tabs: [id], active: id };
  const r = barEl.getBoundingClientRect();
  flyEl.style.right = innerWidth - r.left + 'px'; flyEl.style.top = r.top + 'px'; flyEl.style.height = r.height + 'px';
  flyEl.append(h('div.dhead', {}, tabEl(id, pseudo, 'fly'), h('div.grow'),
    h('button.dh-btn', { type: 'button', title: 'Dock it on the right', html: icon('split', 13), onclick: () => { detach(id); L.right.groups.push(g([id], 0.5)); render(); } })), h('div.dbody', {}, p.el));
  if (id === 'display') bus.emit('display-panel');
}

// ---------------------------------------------------------------- dragging tabs
// Like Substance: over a tab strip the tabs make room for it, near an end of a docked panel the panels move apart, over a
// panel's middle it joins as a tab, over the side bar the buttons make room. Over the 3D view a compass offers its sides;
// anywhere else there it floats. The room that opens (lit) is where it goes.
type Target = { kind: 'tab'; area: Area | 'float'; gi: number; index?: number } | { kind: 'split'; area: Area; gi: number; after: boolean } | { kind: 'edge'; area: Area } | { kind: 'bar'; index?: number } | { kind: 'float'; x: number; y: number };
type Dir = 'c' | 't' | 'b' | 'l' | 'r';
let compass: HTMLElement | null = null;
function makeCompass() {
  const btn = (d: Dir, ic: string, title: string) => h('div.dc-b.dc-' + d, { 'data-dir': d, title, html: ic });
  const pane = (cls: string) => `<span class="dc-pane ${cls}"></span>`;
  return h('div.dcompass', {},
    btn('t', pane('t'), 'Dock above'), btn('l', pane('l'), 'Dock on the left'), btn('c', pane('c'), 'Join as a tab'), btn('r', pane('r'), 'Dock on the right'), btn('b', pane('b'), 'Dock below'));
}
/** The compass over one container: which arrows it offers, where it sits. */
function showCompass(r: DOMRect, dirs: Dir[], centreTitle: string) {
  if (!compass) return;
  compass.hidden = false;
  compass.style.left = r.left + r.width / 2 + 'px'; compass.style.top = r.top + r.height / 2 + 'px';
  compass.querySelectorAll<HTMLElement>('.dc-b').forEach((b) => { b.hidden = !dirs.includes(b.dataset.dir as Dir); if (b.dataset.dir === 'c') b.title = centreTitle; });
}
function compassDir(x: number, y: number): Dir | null {
  if (!compass || compass.hidden) return null;
  for (const b of compass.querySelectorAll<HTMLElement>('.dc-b')) { if (b.hidden) continue; const r = b.getBoundingClientRect(); if (inside(r, x, y)) return b.dataset.dir as Dir; }
  return null;
}
const groupsOf = (a: Area) => (a === 'bottom' ? L.bottom : col(a)).groups;
/** The tab strip under the pointer, with the group it belongs to. */
function headAt(x: number, y: number): { head: HTMLElement; area: Area | 'float'; gi: number } | null {
  for (const hd of document.querySelectorAll<HTMLElement>('.dfloat > .dhead, .darea > .dgroup > .dhead')) {
    const r = hd.getBoundingClientRect(); if (!inside(r, x, y)) continue;
    const fw = hd.closest<HTMLElement>('.dfloat'); if (fw) return { head: hd, area: 'float', gi: +fw.dataset.fi! };
    const gr = hd.closest<HTMLElement>('.dgroup')!; return { head: hd, area: gr.dataset.area as Area, gi: +gr.dataset.gi! };
  }
  return null;
}
interface Aim { t: Target | null; slot?: DropSlot; box?: Element; ref?: Element | null; size?: SlotSize; light?: HTMLElement | null }
function startTabDrag(e: PointerEvent, id: string, click: () => void) {
  const tgt = e.currentTarget as HTMLElement; const onBar = tgt.classList.contains('ib');
  const tabs = new DropSlot('tab'), icons = new DropSlot(), tall = new DropSlot('panel', 'height'), wide = new DropSlot('panel', 'width'); const slots = [tabs, icons, tall, wide];
  let card: DragCard | null = null; let hint: HTMLElement | null = null; let aim: Aim = { t: null }; let lit: HTMLElement | null = null; let tabW = 90;
  const alone = (grp: { tabs: string[] } | undefined) => !!grp && grp.tabs.length === 1 && grp.tabs[0] === id;
  const next = (ref: Element | null, s: DropSlot) => (ref === s.el ? ref.nextElementSibling : ref);
  /** Among a strip's tabs (`x` null: after the last). */
  const among = (head: HTMLElement, area: Area | 'float', gi: number, x: number | null, light: HTMLElement | null = null): Aim => {
    if (alone(area === 'float' ? L.floats[gi] : groupsOf(area)[gi])) return { t: null };
    const list = [...head.querySelectorAll<HTMLElement>(':scope > .dtab:not(.drag-away)')]; const k = x === null ? list.length : placeAt(list, x, 0, 'x');
    return { t: { kind: 'tab', area, gi, index: k }, slot: tabs, box: head, ref: next(list[k] ?? head.querySelector(':scope > .grow'), tabs), size: { width: tabW }, light };
  };
  const look = (x: number, y: number): Aim => {
    const hd = headAt(x, y);
    if (hd) { if (compass) compass.hidden = true; return among(hd.head, hd.area, hd.gi, x); }
    const b = barEl.getBoundingClientRect();
    if (x >= b.left - 4 && x <= b.right && y >= b.top && y <= b.bottom) {
      if (compass) compass.hidden = true;
      const list = [...barEl.querySelectorAll<HTMLElement>(':scope > .ib.dock:not(.drag-away)')]; const k = placeAt(list, x, y, 'y');
      return { t: { kind: 'bar', index: k }, slot: icons, box: barEl, ref: next(list[k] ?? list[list.length - 1]?.nextElementSibling ?? barEl.firstElementChild, icons), size: { width: 30, height: 30 } };
    }
    const t = hitTest(x, y, id);
    if (t?.kind === 'split') {
      const box = areaEls[t.area], els = box.querySelectorAll<HTMLElement>(':scope > .dgroup'); const at = t.gi + (t.after ? 1 : 0); const row = t.area === 'bottom';
      const own = groupsOf(t.area).findIndex(alone); if (own >= 0 && (at === own || at === own + 1)) return { t: null };
      const room = Math.round(clamp((row ? box.clientWidth : box.clientHeight) * 0.28, 56, 180));
      return { t, slot: row ? wide : tall, box, ref: els[at] ?? null, size: row ? { width: room } : { height: room } };
    }
    if (t?.kind === 'tab') {
      const el = t.area === 'float' ? floatLayer.querySelector<HTMLElement>(`.dfloat[data-fi="${t.gi}"]`) : areaEls[t.area].querySelector<HTMLElement>(`:scope > .dgroup[data-gi="${t.gi}"]`);
      if (el) return among(el.querySelector<HTMLElement>(':scope > .dhead')!, t.area, t.gi, null, el);
    }
    return { t };
  };
  const SIDE: Record<Area, string> = { left: 'left', left2: 'left', right: 'right', right2: 'right', bottom: 'at the bottom' };
  const say = (t: Target | null) => {
    if (!t) return 'Stays here';
    if (t.kind === 'bar') return 'On the side bar'; if (t.kind === 'float') return 'Float here'; if (t.kind === 'split' || t.kind === 'edge') return 'Dock ' + SIDE[t.area];
    const grp = t.area === 'float' ? L.floats[t.gi] : groupsOf(t.area)[t.gi]; const mate = grp?.tabs.find((x) => x !== id); return grp?.tabs.includes(id) ? 'Move here' : 'Join ' + (mate ? panels.get(mate)?.title ?? '' : '');
  };
  const tidy = () => { lit?.classList.remove('drop-in'); hint?.remove(); compass?.remove(); compass = null; tgt.classList.remove('dsrc'); tgt.closest('.dgroup')?.classList.remove('dsrc'); document.body.classList.remove('dock-dragging'); };
  dragSession(e, {
    threshold: 6, click: () => click(),
    start: (ev) => {
      card = new DragCard({ title: panels.get(id)!.title, icon: h('span', { html: icon(panels.get(id)!.icon, 16) }) }, ev.clientX, ev.clientY);
      hint = h('div.dhint', { hidden: '' }); compass = makeCompass(); compass.hidden = true;
      document.body.append(hint, compass); document.body.classList.add('dock-dragging');
      const f = [...AREAS.flatMap((a) => groupsOf(a)), ...L.floats].find((q) => q.tabs.includes(id));
      // its tab or button leaves a room behind; a panel that is all its group has only fades
      if (onBar) icons.take([tgt], { width: 30, height: 30 });
      else { tabW = tgt.offsetWidth; if (f && !alone(f)) tabs.take([tgt], { width: tabW }); else (tgt.closest('.dgroup') ?? tgt).classList.add('dsrc'); }
      if (onBar) { const p = document.querySelector<HTMLElement>('.darea .dtab'); if (p) tabW = p.offsetWidth; }
    },
    move: (x, y) => {
      card!.move(x, y);
      if (!slots.some((s) => s.has(x, y)) || !aim.t) aim = look(x, y);
      for (const s of slots) if (s !== aim.slot) s.close();
      if (aim.slot) aim.slot.put(aim.box!, aim.ref ?? null, aim.size!);
      const l = aim.light ?? null; if (l !== lit) { lit?.classList.remove('drop-in'); l?.classList.add('drop-in'); lit = l; }
      const rc = aim.slot ? null : targetRect(aim.t);
      if (rc) { const was = hint!.hidden; hint!.hidden = false; if (was) hint!.style.transition = 'none'; Object.assign(hint!.style, { left: rc.left + 'px', top: rc.top + 'px', width: rc.width + 'px', height: rc.height + 'px' }); if (was) { void hint!.offsetWidth; hint!.style.transition = ''; } } else hint!.hidden = true;
      compass?.querySelectorAll('.dc-b').forEach((b) => b.classList.toggle('on', !!aim.t && (b as HTMLElement).dataset.dir === lastDir));
      card!.say(say(aim.t));
    },
    drop: () => {
      tidy(); card!.remove(aim.slot?.el);
      if (!aim.t) { for (const s of slots) s.cancel(); return; }
      for (const s of slots) s.end();
      drop(id, aim.t);
    },
    cancel: () => { tidy(); card!.remove(); for (const s of slots) s.cancel(); },
  });
}
let lastDir: Dir | null = null;
function hitTest(x: number, y: number, id: string): Target | null {
  lastDir = null;
  // a floating window (on top) is joined by its title bar (headAt); over its contents nothing happens
  const fl = [...floatLayer.querySelectorAll<HTMLElement>('.dfloat')].reverse();
  for (const w of fl) {
    const r = w.getBoundingClientRect(); if (!inside(r, x, y)) continue;
    if (compass) compass.hidden = true;
    return null;
  }
  for (const el of document.querySelectorAll<HTMLElement>('.darea > .dgroup')) {
    const r = el.getBoundingClientRect(); if (!inside(r, x, y)) continue;
    const area = el.dataset.area as Area, gi = +el.dataset.gi!;
    const grp = groupsOf(area)[gi]; const only = grp.tabs.length === 1 && grp.tabs[0] === id;
    if (compass) compass.hidden = true;
    if (only) return null;
    const f = area === 'bottom' ? (x - r.left) / r.width : (y - r.top) / r.height;
    return f < 0.28 ? { kind: 'split', area, gi, after: false } : f > 0.72 ? { kind: 'split', area, gi, after: true } : { kind: 'tab', area, gi };
  }
  const c = centerEl.getBoundingClientRect();
  if (inside(c, x, y)) {
    showCompass(c, ['c', 'l', 'r', 'b'], 'Float it in its own window');
    const d = compassDir(x, y); lastDir = d;
    // a side that already has a column gets a second one beside it (next to the viewport)
    if (d === 'l') return { kind: 'edge', area: L.left.groups.length ? 'left2' : 'left' };
    if (d === 'r') return { kind: 'edge', area: L.right.groups.length ? 'right2' : 'right' };
    if (d === 'b') return { kind: 'edge', area: 'bottom' };
    if (d === 'c') return { kind: 'float', x: c.left + c.width / 2 - 160, y: c.top + c.height / 2 - 210 };
    return { kind: 'float', x: x - 40, y: y - 12 };
  }
  if (compass) compass.hidden = true;
  for (const a of AREAS) { const r = areaEls[a].getBoundingClientRect(); if (areaEls[a].hidden || !inside(r, x, y)) continue;
    // on the bar between two panels (or below them all): the gap there
    const els = [...areaEls[a].querySelectorAll<HTMLElement>(':scope > .dgroup')]; if (!els.length) return { kind: 'edge', area: a };
    const k = placeAt(els, x, y, a === 'bottom' ? 'x' : 'y'); return k < els.length ? { kind: 'split', area: a, gi: k, after: false } : { kind: 'split', area: a, gi: k - 1, after: true }; }
  return { kind: 'float', x: x - 40, y: y - 12 };
}
const inside = (r: DOMRect, x: number, y: number) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
function targetRect(t: Target | null): DOMRect | null {
  if (!t) return null;
  if (t.kind === 'bar') return barEl.getBoundingClientRect();
  if (t.kind === 'float') return new DOMRect(t.x, t.y, 320, 420);
  if (t.kind === 'edge') {
    const c = centerEl.getBoundingClientRect(); const W = 260;
    if (t.area === 'left' || t.area === 'left2') return new DOMRect(c.left, c.top, W, c.height);
    if (t.area === 'right' || t.area === 'right2') return new DOMRect(c.right - W, c.top, W, c.height);
    return new DOMRect(c.left, c.bottom - 180, c.width, 180);
  }
  const el = t.area === 'float' ? floatLayer.querySelector<HTMLElement>(`.dfloat[data-fi="${t.gi}"]`) : areaEls[t.area].querySelector<HTMLElement>(`:scope > .dgroup[data-gi="${t.gi}"]`);
  if (!el) return null; const r = el.getBoundingClientRect();
  if (t.kind === 'tab') return r;
  if (t.area === 'bottom') return t.after ? new DOMRect(r.right - r.width / 2, r.top, r.width / 2, r.height) : new DOMRect(r.left, r.top, r.width / 2, r.height);
  return t.after ? new DOMRect(r.left, r.bottom - r.height / 2, r.width, r.height / 2) : new DOMRect(r.left, r.top, r.width, r.height / 2);
}
function drop(id: string, t: Target) {
  // resolve the destination before detaching (indices shift when an emptied group disappears)
  const ref = t.kind === 'tab' ? (t.area === 'float' ? L.floats[t.gi] : (t.area === 'bottom' ? L.bottom : col(t.area)).groups[t.gi]) : t.kind === 'split' ? (t.area === 'bottom' ? L.bottom : col(t.area)).groups[t.gi] : null;
  if (t.kind === 'tab' && ref && ref.tabs.length === 1 && ref.tabs[0] === id) { render(); return; }   // its own lone tab
  detach(id);
  if (t.kind === 'bar') L.bar.splice(t.index ?? L.bar.length, 0, id);
  else if (t.kind === 'float') L.floats.push({ tabs: [id], active: id, x: t.x, y: t.y, w: 320, h: 420 });
  else if (t.kind === 'edge') (t.area === 'bottom' ? L.bottom : col(t.area)).groups.push(g([id], t.area === 'bottom' ? 1 : 0.6));
  else if (t.kind === 'tab' && ref) { ref.tabs.splice(t.index == null ? ref.tabs.length : Math.min(t.index, ref.tabs.length), 0, id); ref.active = id; if (!L.floats.includes(ref as Float) && !AREAS.some((a) => (a === 'bottom' ? L.bottom : col(a)).groups.includes(ref as Group))) L.right.groups.push(g([id])); }
  else if (t.kind === 'split' && ref) {
    const gs = (t.area === 'bottom' ? L.bottom : col(t.area)).groups; let i = gs.indexOf(ref as Group); if (i < 0) i = gs.length - 1;
    gs.splice(i + (t.after ? 1 : 0), 0, g([id], (ref as Group).size || 0.5));
  }
  render();
}

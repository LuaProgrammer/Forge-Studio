// Tool column and toolbar editor, ported from VectorForge (src/ui/toolbox.ts).
//
//   ┌──────────┐
//   │ » (cols) │  1, 2 or 3 columns: click to cycle, right-click to choose.
//   │ ▣ ▣◢ ▣   │  A button can hold several tools: the one used last is shown, the others wait behind the small
//   │──────────│  arrow in its corner. Hold the button (or right-click) to open them.
//   │   •••    │  All Tools: every tool; the ones on the column in the theme color, the others in light gray.
//   └──────────┘
// While All Tools is open, drag to arrange: between buttons moves a tool, onto another tool joins their button, onto
// All Tools takes it off the column; from All Tools onto the column puts it back.
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { $, h } from '@forge/motion/core/util';
import { KeyMap } from '../app/keymap';
import { Prefs, setPrefs } from '../state/prefs';
import { TOOLS, TOOL_BY_ID, TOOL_GROUPS, activateTool, currentTool, otherShape, pickShapeKind, toolIcon } from '../tools/tool-list';
import { Tip } from './components/tips';
import { contextMenu } from './ctxmenu';
import { icon, shapeIcon } from './icons';
import { TOOL_TIPS } from './tool-tips';
import { DragCard, DropSlot, dragSession, placeAt, restRect, reach } from '@forge/controls/dragflow';

type Columns = 1 | 2 | 3;
const COLUMN_NAMES: Record<Columns, string> = { 1: 'Collapsed (1 column)', 2: 'Expanded (2 columns)', 3: 'Extended (3 columns)' };
/** How long a button is held before its other tools open (ms). */
const HOLD_MS = 250;

type Drop = { kind: 'join'; gi: number; el: HTMLElement } | { kind: 'at'; index: number; el: HTMLElement | null; after: boolean } | { kind: 'remove' } | null;

/** The user's buttons, unknown ids dropped. Tools neither on the column nor taken off it get a button at the end. */
export function toolGroups(): string[][] {
  const hidden = new Set<string>((Prefs.toolHidden ?? []).filter((id: string) => TOOL_BY_ID[id]));
  const saved: string[][] = Prefs.toolLayout?.length ? Prefs.toolLayout : TOOL_GROUPS;
  const seen = new Set<string>();
  const out = saved.map((g) => g.filter((id) => TOOL_BY_ID[id] && !hidden.has(id) && !seen.has(id) && !!seen.add(id))).filter((g) => g.length);
  for (const t of TOOLS) if (!seen.has(t.id) && !hidden.has(t.id)) out.push([t.id]);
  return out;
}

const keysOf = (id: string) => KeyMap.label('tool.' + id);

let groups: string[][] = [];
let grid: HTMLElement | null = null, colsBtn: HTMLButtonElement, allBtn: HTMLButtonElement;
let flyout: HTMLElement | null = null, shapeList: HTMLElement | null = null, drawer: HTMLElement | null = null;

const host = () => $('#toolbar') as HTMLElement;
const columns = (): Columns => ([1, 2, 3].includes(Prefs.toolCols) ? Prefs.toolCols : 1) as Columns;

function setColumns(n: Columns) { setPrefs({ toolCols: n }); renderToolbox(); }
function columnsMenu(x: number, y: number) {
  contextMenu(x, y, [{ head: 'Tools panel' }, ...([1, 2, 3] as Columns[]).map((n) => ({ label: COLUMN_NAMES[n], check: columns() === n, run: () => setColumns(n) })), null,
    { label: 'All Tools…', icon: 'more', run: () => openDrawer() },
    { label: 'Reset Tools Panel', icon: 'undo', run: () => resetLayout() }]);
}

function build() {
  const el = host();
  el.classList.add('toolbox');
  colsBtn = h('button', { class: 'tx-cols', html: icon('chevrons', 11), onclick: () => setColumns(((columns() % 3) + 1) as Columns), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); columnsMenu(e.clientX, e.clientY); } }) as HTMLButtonElement;
  grid = h('div', { class: 'tb-grid' });
  allBtn = h('button', { class: 'tx-all', title: 'All Tools — open to add, remove and arrange tools', html: icon('more', 16), onclick: () => (drawer ? closeDrawer() : openDrawer()) }) as HTMLButtonElement;
  el.replaceChildren(colsBtn, grid, h('div', { class: 'tx-sep' }), allBtn);
  el.oncontextmenu = (e) => { if (e.target === el || e.target === grid) { e.preventDefault(); columnsMenu(e.clientX, e.clientY); } };
  document.addEventListener('pointerdown', (e) => {
    const t = e.target as Node;
    if (flyout && !flyout.contains(t)) closeFlyout();
    if (shapeList && !shapeList.contains(t)) closeShapeList();
    if (drawer && !drawer.contains(t) && !el.contains(t) && !flyout?.contains(t)) closeDrawer();
  }, true);
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (flyout || shapeList || drawer)) { e.stopImmediatePropagation(); closeToolbox(); } }, true);
}

/** Draw the column for the tool in use (UI.toolbar() calls this). */
export function renderToolbox() {
  if (!grid) build();
  const n = columns(), cur = currentTool();
  host().dataset.cols = String(n);
  colsBtn.title = `${COLUMN_NAMES[n]} — click for the next; right-click to choose`;
  groups = toolGroups();
  // The tool used last is the one its button shows.
  const gi = groups.findIndex((g) => g.includes(cur));
  if (gi >= 0 && groups[gi][0] !== cur) {
    groups[gi] = [cur, ...groups[gi].filter((x) => x !== cur)];
    setPrefs({ toolLayout: groups.map((g) => [...g]) });
  }
  grid!.replaceChildren(...groups.map((g, i) => button(g, i, cur)));
  if (drawer) fillDrawer();
}

function button(g: string[], gi: number, cur: string): HTMLElement {
  const id = g[0];
  const b = h('button', { class: `tool tool-btn${g.length > 1 ? ' has-more' : ''}${g.includes(cur) ? ' on' : ''}`, 'data-gi': String(gi), 'data-tool': id, 'aria-label': TOOL_BY_ID[id].name, html: icon(toolIcon(id), 20) + (g.length > 1 ? '<i class="tx-arrow"></i>' : '') });
  Tip.attach(b, () => {
    const tip = TOOL_TIPS[id] ?? { t: TOOL_BY_ID[id].name };
    return { ...tip, k: keysOf(id), ic: toolIcon(id), ...(id === 'shape' ? { t: 'More shapes · ' + SHAPE_KINDS[otherShape()] } : {}) };
  });
  const cycle = () => { groups[gi] = [...g.slice(1), g[0]]; setPrefs({ toolLayout: groups.map((x) => [...x]) }); activateTool(groups[gi][0]); renderToolbox(); };
  // "More shapes" clicked while it is already the tool opens the list of shapes.
  const click = (alt: boolean) => { if (alt && g.length > 1) cycle(); else if (id === 'shape' && currentTool() === 'shape') openShapeList(b); else activateTool(id); };
  b.onpointerdown = (e) => {
    if (e.button !== 0) return;
    // Tools can only be rearranged while All Tools is open; otherwise the button just selects.
    if (drawer) { dragTool(e, id, () => click(e.altKey)); return; }
    release(() => click(e.altKey), g.length < 2 ? undefined : () => openFlyout(gi, b));
  };
  b.oncontextmenu = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (g.length > 1) openFlyout(gi, b); else if (id === 'shape') openShapeList(b); else columnsMenu(e.clientX, e.clientY);
  };
  return b;
}

/**
 * A press that selects: a plain click runs `click`. With `open`, keeping the button down opens the flyout and the
 * pointer can slide onto a tool in it — letting go over one selects it (over nothing, it stays open to pick from).
 */
function release(click: () => void, open?: () => void) {
  let opened = false, hot: HTMLElement | null = null;
  const timer = open ? window.setTimeout(() => { opened = true; open(); }, HOLD_MS) : 0;
  const over = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.tx-fly-item') ?? null;
  const mv = (ev: PointerEvent) => {
    if (!opened) return;
    const it = over(ev.clientX, ev.clientY);
    if (it !== hot) { hot?.classList.remove('hot'); hot = it; hot?.classList.add('hot'); }
  };
  const up = (ev: PointerEvent) => {
    clearTimeout(timer);
    window.removeEventListener('pointermove', mv, true);
    window.removeEventListener('pointerup', up, true);
    if (!opened) { click(); return; }
    const it = over(ev.clientX, ev.clientY) ?? hot;
    hot?.classList.remove('hot');
    if (it?.dataset.tool) pickFromFlyout(it.dataset.tool);
  };
  window.addEventListener('pointermove', mv, true);
  window.addEventListener('pointerup', up, true);
}

function pickFromFlyout(id: string) {
  const anchor = flyout?.dataset.gi;
  closeFlyout();
  activateTool(id);
  const b = grid!.querySelector<HTMLElement>(`.tool-btn[data-gi="${anchor}"]`);
  if (id === 'shape' && b) openShapeList(b);
}

// ───────────── drag to arrange ─────────────
/** Where a dragged tool would land: between buttons, onto one (join) or onto All Tools (take it off). */
function target(x: number, y: number): Drop {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (el?.closest('.tx-drawer, .tx-all')) return { kind: 'remove' };
  const gr = grid!.getBoundingClientRect();
  const far = reach(14, 90);
  if (x < gr.left - far || x > gr.right + far || y < gr.top - far || y > gr.bottom + far) return null;
  // The button being dragged is out of the way; the others are judged by where they rest, not where they slide.
  const all = [...grid!.querySelectorAll<HTMLElement>('.tool-btn')], btns = all.filter((b) => !b.classList.contains('drag-away'));
  const on = btns.find((b) => { const r = restRect(b); return (columns() === 1 || (x >= r.left && x <= r.right)) && y >= r.top && y <= r.bottom; });
  if (on) {
    const r = restRect(on), fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
    if ((columns() === 1 || (fx > 0.25 && fx < 0.75)) && fy > 0.25 && fy < 0.75) return { kind: 'join', gi: +on.dataset.gi!, el: on };
  }
  const next = btns[placeAt(btns, x, y, columns() === 1 ? 'y' : 'grid')] ?? null;
  return { kind: 'at', index: next ? +next.dataset.gi! : all.length, el: next, after: false };
}

/** Drag a tool from the column, a button's flyout or All Tools. `click` runs when it wasn't dragged. */
function dragTool(e: PointerEvent, id: string, click: () => void, fromDrawer = false) {
  const slot = new DropSlot();
  let card: DragCard | null = null, to: Drop = null, soon = -1, since = 0, joined: HTMLElement | null = null;
  const gi = groups.findIndex((g) => g.includes(id)), btn = grid!.querySelector<HTMLElement>(`.tool-btn[data-gi="${gi}"]`);
  // A button with only this tool comes along; one that holds others stays.
  const own = btn && groups[gi]?.length === 1 ? btn : null;
  const light = (el: HTMLElement | null) => { if (el === joined) return; joined?.classList.remove('drop-in'); el?.classList.add('drop-in'); joined = el; };
  const tidy = () => { light(null); drawer?.classList.remove('drop-hot'); host().classList.remove('arranging'); };
  dragSession(e, {
    threshold: 6, click: () => click(), scroll: () => [grid!.parentElement],
    start: (ev) => {
      Tip.hide();
      card = new DragCard({ title: TOOL_BY_ID[id].name, icon: h('span', { html: icon(toolIcon(id), 16) }) }, ev.clientX, ev.clientY);
      host().classList.add('arranging');
      closeFlyout();
      if (own) { slot.take([own], { width: own.offsetWidth, height: own.offsetHeight }); to = { kind: 'at', index: gi + 1, el: own.nextElementSibling as HTMLElement | null, after: false }; }
    },
    move: (x, y) => {
      card!.move(x, y);
      if (!(slot.has(x, y) && to?.kind === 'at')) {
      // The buttons move aside once the pointer stays at an edge for a moment, so one you head for to join doesn't dodge.
      const t = target(x, y), at = t?.kind === 'at' ? t.index : -1;
      if (at !== soon) { soon = at; since = performance.now(); }
      if (at < 0 || performance.now() - since > 70) to = t;
    }
      const one = grid!.querySelector<HTMLElement>('.tool-btn:not(.drag-away)');
      if (to?.kind === 'at') slot.put(to.el?.parentElement ?? one?.parentElement ?? grid!, to.el ?? null, { width: one?.offsetWidth ?? 30, height: one?.offsetHeight ?? 30 });
      else if (to?.kind === 'join') slot.quiet(true);   // the buttons stay put while it is over one of them
      else slot.close();
      light(to?.kind === 'join' ? to.el : null);
      drawer?.classList.toggle('drop-hot', to?.kind === 'remove' && !fromDrawer);
      card!.say(to?.kind === 'join' ? `Share a button with ${groups[to.gi].filter((x) => x !== id).map((x) => TOOL_BY_ID[x].name)[0] ?? 'it'}` : to?.kind === 'remove' && !fromDrawer ? 'Take it off the Tools panel' : '');
    },
    drop: (ev) => {
      if (!(to?.kind === 'at' && slot.has(ev.clientX, ev.clientY))) to = target(ev.clientX, ev.clientY);
      tidy(); card!.remove(slot.open ? slot.el : null);
      if (!to || (fromDrawer && to.kind === 'remove')) { slot.cancel(); return; }
      slot.end();
      place(id, to);
    },
    cancel: () => { tidy(); card!.remove(); slot.cancel(); },
  });
}

/** Put a tool where it was dropped. */
function place(id: string, t: Drop) {
  if (!t) return;
  const hidden = new Set<string>(Prefs.toolHidden ?? []);
  const src = groups.findIndex((g) => g.includes(id));
  if (t.kind === 'remove') {
    if (src < 0 || groups.flat().length <= 1) return;
    groups[src] = groups[src].filter((x) => x !== id);
    hidden.add(id);
  } else if (t.kind === 'join') {
    if (t.gi === src) return;
    const dest = groups[t.gi];
    if (src >= 0) groups[src] = groups[src].filter((x) => x !== id);
    dest.push(id);
    hidden.delete(id);
  } else {
    if (src >= 0) {
      if (groups[src].length === 1 && (t.index === src || t.index === src + 1)) return;
      groups[src] = groups[src].filter((x) => x !== id);
    }
    // Removing the tool from its old button may leave that button empty: insert first, then drop empties.
    groups.splice(t.index, 0, [id]);
    hidden.delete(id);
  }
  groups = groups.filter((g) => g.length);
  setPrefs({ toolHidden: [...hidden], toolLayout: groups.map((g) => [...g]) });
  renderToolbox();
}

export function resetLayout() { setPrefs({ toolLayout: null, toolHidden: [] }); renderToolbox(); }

// ───────────── a button's other tools ─────────────
function openFlyout(gi: number, b: HTMLElement) {
  closeFlyout(); closeShapeList(); Tip.hide();
  const cur = currentTool();
  const fly = h('div', { class: 'tx-fly', 'data-gi': String(gi) }, ...groups[gi].map((id) => {
    const k = keysOf(id);
    const it = h('button', { class: `tx-fly-item${cur === id ? ' on' : ''}`, 'data-tool': id, html: icon(toolIcon(id), 16) }, h('span', {}, TOOL_BY_ID[id].name), k ? h('kbd', {}, k) : null);
    it.onpointerdown = (e) => {
      e.stopPropagation();
      if (e.button !== 0) return;
      if (drawer) dragTool(e, id, () => pickFromFlyout(id)); else release(() => pickFromFlyout(id));
    };
    return it;
  }), h('div', { class: 'tx-hint' }, drawer ? 'Drag a tool out to give it its own button' : 'Slide onto a tool and let go to pick it'));
  document.body.append(fly);
  flyout = fly;
  beside(fly, b);
}
function closeFlyout() { flyout?.remove(); flyout = null; }

/** Every shape kind, in three columns. */
function openShapeList(b: HTMLElement) {
  closeFlyout(); closeShapeList(); Tip.hide();
  const all = Object.entries(SHAPE_KINDS) as [string, string][], col = Math.ceil(all.length / 3);
  const item = ([k, name]: [string, string]) => h('button', { class: `tx-fly-item${currentTool() !== 'select' && otherShape() === k ? ' on' : ''}`, 'data-shape': k, onclick: () => { closeShapeList(); pickShapeKind(k); }, html: icon(shapeIcon(k), 16) }, h('span', {}, name));
  const list = h('div', { class: 'tx-fly tx-shapes' }, ...[0, 1, 2].map((i) => h('div', {}, ...all.slice(i * col, (i + 1) * col).map(item))));
  document.body.append(list);
  shapeList = list;
  beside(list, b);
}
function closeShapeList() { shapeList?.remove(); shapeList = null; }

function beside(pop: HTMLElement, b: HTMLElement) {
  const r = b.getBoundingClientRect(), p = pop.getBoundingClientRect();
  pop.style.left = `${r.right + 4}px`;
  pop.style.top = `${Math.max(4, Math.min(r.top, window.innerHeight - p.height - 4))}px`;
}

// ───────────── All Tools ─────────────
function openDrawer() {
  closeFlyout(); closeShapeList(); closeDrawer(); Tip.hide();
  drawer = h('div', { class: 'tx-drawer' });
  fillDrawer();
  document.body.append(drawer);
  placeDrawer();
  host().classList.add('editing');
  allBtn.classList.add('on');
}
/** Where you left it, else beside the tool column. */
function placeDrawer() {
  const d = drawer!, dr = d.getBoundingClientRect(), pos = Prefs.allToolsPos;
  const clampX = (x: number) => Math.max(4, Math.min(window.innerWidth - dr.width - 4, x)), clampY = (y: number) => Math.max(4, Math.min(window.innerHeight - dr.height - 4, y));
  const r = host().getBoundingClientRect();
  d.style.left = `${clampX(pos ? pos.x : r.right + 6)}px`;
  d.style.top = `${clampY(pos ? pos.y : r.top)}px`;
}
/** Drag the All Tools window by its title. Let go near the column and it goes back beside it. */
function dragDrawer(e: PointerEvent) {
  const d = drawer;
  if (!d || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
  e.preventDefault();
  const r0 = d.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
  const near = () => { const a = d.getBoundingClientRect(), b = host().getBoundingClientRect(), M = 40; return a.left < b.right + M && a.right > b.left - M && a.top < b.bottom + M && a.bottom > b.top - M; };
  const mv = (ev: PointerEvent) => {
    d.style.left = `${Math.max(4, Math.min(window.innerWidth - r0.width - 4, r0.left + ev.clientX - x0))}px`;
    d.style.top = `${Math.max(4, Math.min(window.innerHeight - 30, r0.top + ev.clientY - y0))}px`;
    d.classList.toggle('dock-near', near());
  };
  const up = () => {
    window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true);
    d.classList.remove('dock-near');
    if (near()) { setPrefs({ allToolsPos: null }); placeDrawer(); }
    else setPrefs({ allToolsPos: { x: Math.round(parseFloat(d.style.left)), y: Math.round(parseFloat(d.style.top)) } });
  };
  window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
}
function fillDrawer() {
  const d = drawer;
  if (!d) return;
  const cur = currentTool();
  const items = TOOLS.map(({ id, name }) => {
    const on = groups.some((g) => g.includes(id));
    const it = h('button', { class: `tx-tool${on ? ' on' : ''}${cur === id ? ' active' : ''}`, 'data-tool': id, title: on ? `${name} — on the column (drag onto All Tools to take it off)` : `${name} — click or drag onto the column to add it`, html: icon(toolIcon(id), 18) }, h('span', {}, name));
    it.onpointerdown = (e) => { if (e.button === 0) dragTool(e, id, () => (on ? activateTool(id) : place(id, { kind: 'at', index: groups.length, el: null, after: true })), true); };
    return it;
  });
  const head = h('div', { class: 'tx-drawer-head', title: 'Drag to move. Let go near the tool column to put it back beside it.' }, h('span', {}, 'All Tools'), h('button', { class: 'btn sm', onclick: () => resetLayout() }, 'Reset'));
  head.onpointerdown = (e) => dragDrawer(e);
  d.replaceChildren(head, h('div', { class: 'tx-drawer-grid' }, ...items),
    h('div', { class: 'tx-hint' }, 'Highlighted tools are on the column. Drag a tool onto the column to add it, or from the column onto here to take it off.'));
}
function closeDrawer() {
  if (!drawer) return;
  drawer.remove(); drawer = null;
  host().classList.remove('editing'); allBtn.classList.remove('on');
}
/** Close every pop-up of the tool column (leaving for Home or Sheet mode). */
export function closeToolbox() { closeFlyout(); closeShapeList(); closeDrawer(); }

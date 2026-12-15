// Tools panel — Illustrator's toolbar, more flexible.
//
//   ┌──────────┐  2 px padding on both sides, square buttons, the same gap between every column and row.
//   │ » (cols) │  Collapsed (1 column), Expanded (2) or Extended (3): click to cycle, right-click to choose.
//   │ ▣ ▣ ▣    │  A button can hold several tools: the one used last is shown, the others wait behind the small
//   │ ▣ ▣◢ ▣   │  arrow in its corner. Hold the button for 0.25 s (or right-click) to open them.
//   │──────────│
//   │ fill/str │  Illustrator's fill & stroke: swap top right, default black & white bottom left.
//   │   •••    │  All Tools: every tool; the ones on the panel in the theme color, the others in light gray.
//   └──────────┘
// Arrange by dragging: a tool between others moves it, onto another tool joins their button, onto All Tools takes it
// off the panel; from All Tools onto the panel puts it back. The panel itself moves with its grip (workspace).
import { displayKey } from './keyname';
import type { Editor, ToolId } from '../core/editor';
import { h, svgIcon } from './dom';
import { ICONS, type IconName } from './icons';
import { keysFor, type Keymap } from './keymap';
import { attachToolCard } from './toolcards';
import { PREFS, setPrefs } from './prefs';
import { fillStrokeWidget } from './widgets';
import { contextMenu } from './ctxmenu';
import { DragCard, DropSlot, dragSession, placeAt, restRect } from '@forge/controls/dragflow';

export interface ToolMeta { id: ToolId; name: string; icon: IconName }
export const TOOL_META: Record<ToolId, ToolMeta> = {
  select: { id: 'select', name: 'Selection', icon: 'select' },
  direct: { id: 'direct', name: 'Node (Direct Selection)', icon: 'direct' },
  lasso: { id: 'lasso', name: 'Lasso', icon: 'lasso' },
  pen: { id: 'pen', name: 'Pen', icon: 'pen' },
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
  shapes: { id: 'shapes', name: 'Shapes', icon: 'shapes' },
  text: { id: 'text', name: 'Type', icon: 'text' },
  eraser: { id: 'eraser', name: 'Eraser', icon: 'eraser' },
  scissors: { id: 'scissors', name: 'Scissors', icon: 'scissors' },
  knife: { id: 'knife', name: 'Knife', icon: 'knife' },
  builder: { id: 'builder', name: 'Shape Builder', icon: 'builder' },
  bucket: { id: 'bucket', name: 'Paint Bucket', icon: 'bucket' },
  tweak: { id: 'tweak', name: 'Tweak', icon: 'tweak' },
  spray: { id: 'spray', name: 'Spray', icon: 'spray' },
  calligraphy: { id: 'calligraphy', name: 'Calligraphy', icon: 'calligraphy' },
  gradient: { id: 'gradient', name: 'Gradient', icon: 'gradientT' },
  pattern: { id: 'pattern', name: 'Pattern (on canvas)', icon: 'pattern' },
  eyedropper: { id: 'eyedropper', name: 'Eyedropper', icon: 'eyedropper' },
  measure: { id: 'measure', name: 'Measure', icon: 'measure' },
  hand: { id: 'hand', name: 'Hand', icon: 'hand' },
  mesh: { id: 'mesh', name: 'Mesh', icon: 'mesh' },
  envelope: { id: 'envelope', name: 'Envelope Warp', icon: 'envelope' },
  perspective: { id: 'perspective', name: 'Perspective Warp', icon: 'perspective' },
  perspgrid: { id: 'perspgrid', name: 'Perspective Grid', icon: 'perspGrid' },
  liquify: { id: 'liquify', name: 'Liquify', icon: 'warp' },
  width: { id: 'width', name: 'Width', icon: 'width' },
  blend: { id: 'blend', name: 'Blend', icon: 'blend' },
  symmetry: { id: 'symmetry', name: 'Symmetry', icon: 'symmetry' },
  intertwine: { id: 'intertwine', name: 'Intertwine', icon: 'intertwine' },
  pathEraser: { id: 'pathEraser', name: 'Path Eraser', icon: 'pathEraser' },
  zoom: { id: 'zoom', name: 'Zoom', icon: 'zoomT' },
  artboard: { id: 'artboard', name: 'Artboard', icon: 'artboard' },
};

/** Default buttons, top to bottom; the first tool of each is the one shown. */
export const TOOL_GROUPS: ToolId[][] = [
  ['select'], ['direct', 'lasso'],
  ['pen', 'curvature'], ['pencil', 'calligraphy'],
  ['line', 'arc', 'spiral'], ['rect', 'roundrect', 'ellipse', 'polygon', 'star', 'shapes'], ['text'],
  ['eraser', 'pathEraser', 'scissors', 'knife'], ['width'], ['liquify', 'envelope', 'perspective'], ['perspgrid'],
  ['tweak', 'spray'], ['builder'], ['blend', 'symmetry'], ['gradient', 'bucket'], ['eyedropper', 'measure'], ['artboard'], ['hand', 'zoom'],
];

/** Collapsed, Expanded, Extended. */
export type ToolColumns = 1 | 2 | 3;
export const COLUMN_NAMES: Record<ToolColumns, string> = { 1: 'Collapsed (1 column)', 2: 'Expanded (2 columns)', 3: 'Extended (3 columns)' };
/** How long a button is held before its other tools open (seconds × 1000). */
const HOLD_MS = 250;

/**
 * The user's buttons (`toolLayout`), unknown ids dropped. Tools that are neither on the panel nor taken off it
 * (`toolHidden`) — e.g. new in this version — get their own button at the end.
 */
/** Tools that no longer get a button (their work moved elsewhere): the Mesh tool's is in the Gradient tool. */
export const RETIRED_TOOLS = new Set<ToolId>(['mesh']);
export function toolGroups(): ToolId[][] {
  const known = new Set((Object.keys(TOOL_META) as ToolId[]).filter((id) => !RETIRED_TOOLS.has(id)));
  const hidden = new Set((PREFS.toolHidden ?? []).filter((id) => known.has(id as ToolId)));
  const saved = PREFS.toolLayout?.length ? PREFS.toolLayout : TOOL_GROUPS;
  const seen = new Set<string>();
  const out = saved.map((g) => g.filter((id): id is ToolId => known.has(id as ToolId) && !hidden.has(id) && !seen.has(id) && !!seen.add(id))).filter((g) => g.length);
  for (const id of TOOL_GROUPS.flat()) if (!seen.has(id) && !hidden.has(id)) out.push([id]);
  return out;
}

type Drop = { kind: 'join'; gi: number; el: HTMLElement } | { kind: 'at'; index: number; el: HTMLElement | null; after: boolean } | { kind: 'remove' } | null;

export class Toolbox {
  readonly el: HTMLDivElement;
  private grid: HTMLDivElement;
  private colsBtn: HTMLButtonElement;
  private groups: ToolId[][] = [];
  private cols: ToolColumns = 1;
  private flyout: HTMLElement | null = null;
  private drawer: HTMLElement | null = null;

  /** The column choice changed (the workspace remembers it). */
  onColumns: (cols: ToolColumns) => void = () => {};

  constructor(private ed: Editor, private keys: Keymap) {
    this.colsBtn = h('button', { class: 'tx-cols' }, svgIcon(ICONS.chevrons, 11));
    this.colsBtn.onclick = () => this.changeColumns((this.cols % 3 + 1) as ToolColumns);
    this.colsBtn.oncontextmenu = (e) => { e.preventDefault(); this.columnsMenu(e.clientX, e.clientY); };
    this.grid = h('div', { class: 'tb-grid' });
    const more = h('button', { class: 'tx-all', title: 'All Tools — open to add, remove and arrange tools' }, svgIcon(ICONS.more, 16));
    more.onclick = () => (this.drawer ? this.closeDrawer() : this.openDrawer(more));
    this.el = h('div', { class: 'toolbox' }, this.colsBtn, this.grid, h('div', { class: 'tx-sep' }), h('div', { class: 'tx-paint' }, fillStrokeWidget(ed, 'big')), more);
    this.el.oncontextmenu = (e) => { if (e.target === this.el || e.target === this.grid) { e.preventDefault(); this.columnsMenu(e.clientX, e.clientY); } };
    this.setColumns(1);
    this.render();
    ed.store.on('tool', (id) => this.onTool(id as ToolId));
    document.addEventListener('pointerdown', (e) => {
      const t = e.target as Node;
      if (this.flyout && !this.flyout.contains(t)) this.closeFlyout();
      if (this.drawer && !this.drawer.contains(t) && !this.el.contains(t)) this.closeDrawer();
    }, true);
    window.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (this.flyout || this.drawer)) { this.closeFlyout(); this.closeDrawer(); } });
  }

  // ───────────── columns ─────────────
  get columns() { return this.cols; }
  setColumns(n: ToolColumns) {
    this.cols = n;
    this.el.dataset.cols = String(n);
    this.colsBtn.title = `${COLUMN_NAMES[n]} — click for ${COLUMN_NAMES[(n % 3 + 1) as ToolColumns].split(' (')[0].toLowerCase()}; right-click to choose`;
  }
  private changeColumns(n: ToolColumns) { this.setColumns(n); this.onColumns(n); }
  private columnsMenu(x: number, y: number) {
    contextMenu(x, y, [{ head: 'Tools panel' }, ...([1, 2, 3] as ToolColumns[]).map((n) => ({ label: COLUMN_NAMES[n], check: this.cols === n, run: () => this.changeColumns(n) })), null,
      { label: 'All Tools…', icon: 'more' as const, run: () => this.openDrawer(this.el.querySelector('.tx-all') as HTMLElement) },
      { label: 'Reset Tools Panel', icon: 'undo' as const, run: () => this.resetLayout() }]);
  }

  // ───────────── layout ─────────────
  private save() { setPrefs({ toolLayout: this.groups.map((g) => [...g]) }); this.render(); }
  resetLayout() { setPrefs({ toolLayout: undefined, toolHidden: undefined }); this.render(); this.refreshDrawer(); }
  private onPanel(id: ToolId) { return this.groups.some((g) => g.includes(id)); }

  render() {
    this.groups = toolGroups();
    this.grid.replaceChildren(...this.groups.map((g, gi) => this.button(g, gi)));
  }

  private button(g: ToolId[], gi: number): HTMLButtonElement {
    const id = g[0], meta = TOOL_META[id];
    const b = h('button', { class: `tool-btn${g.length > 1 ? ' has-more' : ''}${this.ed.tool?.id && g.includes(this.ed.tool.id as ToolId) ? ' active' : ''}` },
      svgIcon(ICONS[meta.icon], 20), g.length > 1 ? h('i', { class: 'tx-arrow' }) : null);
    Object.assign(b.dataset, { gi: String(gi), tool: id, name: meta.name, icon: meta.icon, keys: keysFor(`tool.${id}`).map(displayKey).join(' ') });
    attachToolCard(b);
    b.onpointerdown = (e) => {
      if (e.button !== 0) return;
      // Tools can only be rearranged while All Tools is open; otherwise the button just selects.
      if (this.drawer) {
        this.dragTool(e, id, () => {}, () => { if (e.altKey && g.length > 1) { this.groups[gi] = [...g.slice(1), g[0]]; this.ed.setTool(this.groups[gi][0]); this.save(); } else this.pick(id); });
        return;
      }
      if (g.length < 2) { this.release(e, () => this.pick(id)); return; }
      // Hold 0.25 s for the other tools, then slide onto one and let go (Illustrator): nothing is dragged.
      this.release(e, () => { if (e.altKey) { this.groups[gi] = [...g.slice(1), g[0]]; this.ed.setTool(this.groups[gi][0]); this.save(); } else this.pick(id); }, {
        holdMs: HOLD_MS, open: () => this.openFlyout(gi, b),
      });
    };
    b.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); if (g.length > 1) this.openFlyout(gi, b); else this.columnsMenu(e.clientX, e.clientY); };
    return b;
  }

  pick(id: ToolId) { this.ed.setTool(id); }

  /**
   * A press that selects: a plain click runs `click`. With `hold`, keeping the button down opens the flyout and the
   * pointer can slide onto a tool in it — letting go over one selects it (over nothing, it stays open to pick from).
   */
  private release(_e: PointerEvent, click: () => void, hold?: { holdMs: number; open: () => void }) {
    let opened = false, hot: HTMLElement | null = null;
    const timer = hold ? window.setTimeout(() => { opened = true; hold.open(); }, hold.holdMs) : 0;
    const over = (x: number, y: number) => (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('.fly-item') ?? null;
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
      if (it?.dataset.tool) { this.closeFlyout(); this.pick(it.dataset.tool as ToolId); }
    };
    window.addEventListener('pointermove', mv, true);
    window.addEventListener('pointerup', up, true);
  }

  /** The tool used last is the one its button shows (it moves to the front of its button). */
  private onTool(id: ToolId) {
    const gi = this.groups.findIndex((g) => g.includes(id));
    if (gi >= 0 && this.groups[gi][0] !== id) {
      // Only that button changes; the order is stored quietly (nothing else needs to redraw for it).
      this.groups[gi] = [id, ...this.groups[gi].filter((x) => x !== id)];
      setPrefs({ toolLayout: this.groups.map((g) => [...g]) }, true);
      this.grid.querySelector(`.tool-btn[data-gi="${gi}"]`)?.replaceWith(this.button(this.groups[gi], gi));
    }
    for (const b of this.grid.querySelectorAll<HTMLElement>('.tool-btn')) b.classList.toggle('active', this.groups[+b.dataset.gi!]?.includes(id) ?? false);
    this.refreshDrawer();
  }

  // ───────────── drag to arrange ─────────────
  /** Where a dragged tool would land: between buttons, onto one (join) or onto All Tools (take it off). */
  private target(x: number, y: number): Drop {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (el?.closest('.tx-drawer, .tx-all')) return { kind: 'remove' };
    const gr = this.grid.getBoundingClientRect();
    if (x < gr.left - 24 || x > gr.right + 24 || y < gr.top - 12 || y > gr.bottom + 24) return null;
    // The button being dragged is out of the way; the others are judged by where they rest, not where they slide.
    const all = [...this.grid.querySelectorAll<HTMLElement>('.tool-btn')], btns = all.filter((b) => !b.classList.contains('drag-away'));
    const on = btns.find((b) => { const r = restRect(b); return (this.cols === 1 || (x >= r.left && x <= r.right)) && y >= r.top && y <= r.bottom; });
    if (on) {
      const r = restRect(on), fx = (x - r.left) / r.width, fy = (y - r.top) / r.height;
      if ((this.cols === 1 || (fx > 0.25 && fx < 0.75)) && fy > 0.25 && fy < 0.75) return { kind: 'join', gi: +on.dataset.gi!, el: on };
    }
    const next = btns[placeAt(btns, x, y, this.cols === 1 ? 'y' : 'grid')] ?? null;
    return { kind: 'at', index: next ? +next.dataset.gi! : all.length, el: next, after: false };
  }

  /** Drag a tool from the panel, a button's flyout or All Tools. `click` runs when it wasn't dragged. */
  private dragTool(e: PointerEvent, id: ToolId, started: () => void, click: () => void, fromDrawer = false) {
    const slot = new DropSlot();
    let card: DragCard | null = null, to: Drop = null, soon = -1, since = 0, joined: HTMLElement | null = null;
    const gi = this.groups.findIndex((g) => g.includes(id)), btn = this.grid.querySelector<HTMLElement>(`.tool-btn[data-gi="${gi}"]`);
    // A button with only this tool comes along; one that holds others stays.
    const own = btn && this.groups[gi]?.length === 1 ? btn : null;
    const light = (el: HTMLElement | null) => { if (el === joined) return; joined?.classList.remove('drop-in'); el?.classList.add('drop-in'); joined = el; };
    const tidy = () => { light(null); this.drawer?.classList.remove('drop-hot'); this.el.classList.remove('arranging'); };
    dragSession(e, {
      threshold: 6, click: () => click(), scroll: () => [this.grid.parentElement],
      start: (ev) => {
        started();
        card = new DragCard({ title: TOOL_META[id].name, icon: svgIcon(ICONS[TOOL_META[id].icon], 16) }, ev.clientX, ev.clientY);
        this.el.classList.add('arranging');
        this.closeFlyout();
        if (own) { slot.take([own], { width: own.offsetWidth, height: own.offsetHeight }); to = { kind: 'at', index: gi + 1, el: own.nextElementSibling as HTMLElement | null, after: false }; }
      },
      move: (x, y) => {
        card!.move(x, y);
        if (!(slot.has(x, y) && to?.kind === 'at')) {
        // The buttons move aside once the pointer stays at an edge for a moment, so one you head for to join doesn't dodge.
        const t = this.target(x, y), at = t?.kind === 'at' ? t.index : -1;
        if (at !== soon) { soon = at; since = performance.now(); }
        if (at < 0 || performance.now() - since > 70) to = t;
      }
        const one = this.grid.querySelector<HTMLElement>('.tool-btn:not(.drag-away)');
        if (to?.kind === 'at') slot.put(to.el?.parentElement ?? one?.parentElement ?? this.grid, to.el ?? null, { width: one?.offsetWidth ?? 30, height: one?.offsetHeight ?? 30 });
        else if (to?.kind === 'join') slot.quiet(true);   // the buttons stay put while it is over one of them
        else slot.close();
        light(to?.kind === 'join' ? to.el : null);
        this.drawer?.classList.toggle('drop-hot', to?.kind === 'remove' && !fromDrawer);
        card!.say(to?.kind === 'join' ? `Share a button with ${this.groups[to.gi].filter((x) => x !== id).map((x) => TOOL_META[x].name)[0] ?? 'it'}` : to?.kind === 'remove' && !fromDrawer ? 'Take it off the Tools panel' : '');
      },
      drop: (ev) => {
        if (!(to?.kind === 'at' && slot.has(ev.clientX, ev.clientY))) to = this.target(ev.clientX, ev.clientY);
        tidy(); card!.remove(slot.open ? slot.el : null);
        if (!to || (fromDrawer && to.kind === 'remove')) { slot.cancel(); return; }
        slot.end();
        this.place(id, to);
      },
      cancel: () => { tidy(); card!.remove(); slot.cancel(); },
    });
  }

  /** Put a tool where it was dropped. */
  private place(id: ToolId, t: Drop) {
    if (!t) return;
    const hidden = new Set(PREFS.toolHidden ?? []);
    const src = this.groups.findIndex((g) => g.includes(id));
    if (t.kind === 'remove') {
      if (src < 0) return;
      if (this.groups.flat().length <= 1) return;
      this.groups[src] = this.groups[src].filter((x) => x !== id);
      hidden.add(id);
    } else if (t.kind === 'join') {
      if (t.gi === src) return;
      const dest = this.groups[t.gi];
      if (src >= 0) this.groups[src] = this.groups[src].filter((x) => x !== id);
      dest.push(id);
      hidden.delete(id);
    } else {
      if (src >= 0) {
        if (this.groups[src].length === 1 && (t.index === src || t.index === src + 1)) return;
        this.groups[src] = this.groups[src].filter((x) => x !== id);
      }
      // Removing the tool from its old button may leave that button empty: insert first, then drop empties.
      this.groups.splice(t.index, 0, [id]);
      hidden.delete(id);
    }
    this.groups = this.groups.filter((g) => g.length);
    setPrefs({ toolHidden: hidden.size ? [...hidden] : undefined });
    this.save();
    this.refreshDrawer();
  }

  // ───────────── a button's other tools ─────────────
  private openFlyout(gi: number, b: HTMLElement) {
    this.closeFlyout();
    const r = b.getBoundingClientRect(), right = r.left > window.innerWidth / 2;
    const fly = h('div', { class: 'flyout' }, ...this.groups[gi].map((id) => {
      const k = this.keys.label(`tool.${id}`);
      const it = h('button', { class: `fly-item${this.ed.tool?.id === id ? ' active' : ''}` }, svgIcon(ICONS[TOOL_META[id].icon], 16), h('span', {}, TOOL_META[id].name), k ? h('kbd', {}, k) : null);
      it.dataset.tool = id;
      it.onpointerdown = (e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        if (this.drawer) this.dragTool(e, id, () => {}, () => { this.closeFlyout(); this.pick(id); });
        else this.release(e, () => { this.closeFlyout(); this.pick(id); });
      };
      return it;
    }), h('div', { class: 'fly-hint' }, this.drawer ? 'Drag a tool out to give it its own button' : 'Slide onto a tool and let go to pick it'));
    document.body.append(fly);
    const fr = fly.getBoundingClientRect();
    fly.style.left = `${right ? r.left - fr.width - 4 : r.right + 4}px`;
    fly.style.top = `${Math.min(r.top, window.innerHeight - fr.height - 4)}px`;
    this.flyout = fly;
  }
  private closeFlyout() { this.flyout?.remove(); this.flyout = null; }

  // ───────────── All Tools ─────────────
  private openDrawer(anchor: HTMLElement) {
    this.closeFlyout();
    this.closeDrawer();
    const d = h('div', { class: 'tx-drawer' });
    this.drawer = d;
    this.fillDrawer();
    document.body.append(d);
    this.placeDrawer();
    this.el.classList.add('editing');
    anchor.classList.add('on');
  }
  /** Where you left it (Preferences remember it), else beside the whole panel on the side with room. */
  private placeDrawer() {
    const d = this.drawer!, dr = d.getBoundingClientRect(), pos = PREFS.allToolsPos;
    const clampX = (x: number) => Math.max(4, Math.min(window.innerWidth - dr.width - 4, x)), clampY = (y: number) => Math.max(4, Math.min(window.innerHeight - dr.height - 4, y));
    if (pos) { d.style.left = `${clampX(pos.x)}px`; d.style.top = `${clampY(pos.y)}px`; return; }
    const r = this.el.getBoundingClientRect(), right = r.left > window.innerWidth / 2;
    d.style.left = `${clampX(right ? r.left - dr.width - 6 : r.right + 6)}px`;
    d.style.top = `${clampY(r.top)}px`;
  }
  /** Drag the All Tools window by its title. Let go near the Tools panel and it goes back beside it (and forgets the spot). */
  private dragDrawer(e: PointerEvent) {
    const d = this.drawer;
    if (!d || e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const r0 = d.getBoundingClientRect(), x0 = e.clientX, y0 = e.clientY;
    const near = () => {
      const a = d.getBoundingClientRect(), b = this.el.getBoundingClientRect(), M = 40;
      return a.left < b.right + M && a.right > b.left - M && a.top < b.bottom + M && a.bottom > b.top - M;
    };
    const mv = (ev: PointerEvent) => {
      d.style.left = `${Math.max(4, Math.min(window.innerWidth - r0.width - 4, r0.left + ev.clientX - x0))}px`;
      d.style.top = `${Math.max(4, Math.min(window.innerHeight - 30, r0.top + ev.clientY - y0))}px`;
      d.classList.toggle('dock-near', near());
    };
    const up = () => {
      window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true);
      d.classList.remove('dock-near');
      if (near()) { setPrefs({ allToolsPos: undefined }, true); this.placeDrawer(); }
      else setPrefs({ allToolsPos: { x: Math.round(parseFloat(d.style.left)), y: Math.round(parseFloat(d.style.top)) } }, true);
    };
    window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true);
  }
  private fillDrawer() {
    const d = this.drawer;
    if (!d) return;
    const items = (Object.keys(TOOL_META) as ToolId[]).filter((id) => !RETIRED_TOOLS.has(id)).map((id) => {
      const on = this.onPanel(id), m = TOOL_META[id];
      const it = h('button', { class: `tx-tool${on ? ' on' : ''}${this.ed.tool?.id === id ? ' active' : ''}`, title: on ? `${m.name} — on the panel (drag onto All Tools to take it off)` : `${m.name} — click or drag onto the panel to add it` }, svgIcon(ICONS[m.icon], 18), h('span', {}, m.name));
      it.dataset.tool = id;
      it.onpointerdown = (e) => { if (e.button === 0) this.dragTool(e, id, () => {}, () => (on ? this.pick(id) : this.place(id, { kind: 'at', index: this.groups.length, el: null, after: true })), true); };
      return it;
    });
    const head = h('div', { class: 'tx-drawer-head', title: 'Drag to move. Let go near the Tools panel to put it back beside it.' }, h('span', {}, 'All Tools'), h('button', { class: 'btn small', onclick: () => this.resetLayout() }, 'Reset'));
    head.onpointerdown = (e) => this.dragDrawer(e);
    d.replaceChildren(head,
      h('div', { class: 'tx-drawer-grid' }, ...items),
      h('div', { class: 'fly-hint' }, 'Highlighted tools are on the panel. Drag a tool onto the panel to add it, or from the panel onto here to take it off.'));
  }
  private refreshDrawer() { if (this.drawer) this.fillDrawer(); }
  private closeDrawer() { this.drawer?.remove(); this.drawer = null; this.el.classList.remove('editing'); this.el.querySelector('.tx-all')?.classList.remove('on'); }
}

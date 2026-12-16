// MotionForge's panels in the docking system (ui/workspace.ts, from VectorForge). Animate and Sheet each keep their
// own arrangement. Every panel docks on any side; the tool column, the panel strip and the tool bar (row 2) move too.
import type { Shell } from './shell';
import { barZone, movableBar, placeBar, stripZone, toolsZone } from '@forge/controls/barmove';
import type { ToolsSlot } from '@forge/controls/workspace';
import { PanelHost, type Layout } from '../ui/workspace';
import { EaseUI } from '../ui/easing/ease-panel';
import { Prefs, setPrefs } from '../state/prefs';
import { Graph } from '../ui/timeline/graph';
import { Timeline } from '../ui/timeline/timeline';
import { propsPanel } from '../ui/properties/panel';
import { S } from '../state/app-state';

const column = (width: number, ...groups: string[][]) => ({ width, groups: groups.map((tabs) => ({ tabs, active: tabs[0] })) });
const WORKSPACES: Record<'animate' | 'sheet', Layout> = {
  animate: { left: column(260), right: column(300, ['properties', 'easing', 'library']), bottom: column(255, ['timeline']), strip: [], open: [], floats: [] },
  sheet: { left: column(260), right: column(320, ['sheet']), bottom: column(190), strip: [], open: [], floats: [] },
};

export let panels: PanelHost;

export function buildPanels(shell: Shell) {
  panels = new PanelHost([
    { id: 'properties', title: 'Properties', icon: 'properties', el: shell.panels.properties },
    { id: 'easing', title: 'Easing', icon: 'mfWiggle', el: shell.panels.easing },
    { id: 'library', title: 'Library', icon: 'library', el: shell.panels.library },
    { id: 'sheet', title: 'Sprite sheet', icon: 'tileGrid', el: shell.panels.sheet },
    { id: 'timeline', title: 'Timeline', icon: 'mfFilm', el: shell.panels.timeline, wide: true },
  ], WORKSPACES);
  // tools · left dock · canvas column (top dock, canvas, bottom dock) · panel strip · right dock — as in VectorForge,
  // so the timeline starts under the canvas only and the side panels keep the window's full height.
  const { main, barsTop, barsBottom } = shell, row = () => ({ main, left: panels.left, strip: stripWrap });
  const toolsWrap = movableBar('tools', shell.toolbar, (at, pos, slot) => panels.set(at === 'float' ? { toolsAt: 'float', toolsPos: pos } : { toolsAt: (slot ?? 0) <= 1 ? 'left' : 'right', toolsSlot: (slot ?? 0) as ToolsSlot }), (x, y) => toolsZone(row(), x, y));
  const stripWrap: HTMLElement = movableBar('strip', panels.strip, (at, pos, slot) => panels.setStrip(at === 'float' ? { stripAt: 'float', stripPos: pos } : { stripAt: 'dock', stripSlot: (slot ?? 2) as ToolsSlot }), (x, y) => stripZone(row(), x, y));
  const controlWrap: HTMLElement = movableBar('control', shell.options, (at, pos) => panels.set({ controlAt: at === 'bottom' || at === 'float' ? at : 'top', controlPos: pos }), (_x, y) => barZone(main, { top: barsTop, bottom: barsBottom }, controlWrap, y));
  const place = (l: Layout) => {
    const ts = l.toolsSlot ?? 0, ss = l.stripSlot ?? 2, at = l.controlAt ?? 'top';
    placeBar(toolsWrap, l.toolsAt === 'float' ? 'float' : 'left', l.toolsPos); toolsWrap.dataset.slot = String(ts); if (l.toolsAt !== 'float') toolsWrap.dataset.at = ts <= 1 ? 'left' : 'right';
    placeBar(stripWrap, l.stripAt === 'float' ? 'float' : 'left', l.stripPos); stripWrap.dataset.slot = String(ss); if (l.stripAt !== 'float') stripWrap.dataset.at = ss <= 1 ? 'left' : 'right';
    stripWrap.hidden = !l.strip.length;
    placeBar(controlWrap, at, l.controlPos); (at === 'bottom' ? barsBottom : barsTop).append(controlWrap);
  };
  main.prepend(toolsWrap);
  shell.center.prepend(panels.top);
  shell.main.insertBefore(panels.left, shell.center);
  shell.main.append(stripWrap, panels.right);
  shell.center.append(panels.bottom);
  document.body.append(panels.layer);
  // Showing a panel again: let it draw itself at its new size.
  panels.onRender(() => requestAnimationFrame(() => EaseUI.refresh()));
  panels.onLayout = place;
  panels.render(); place(panels.layout);
  propsPanel.open = () => { if (!panels.isShown('properties')) panels.open('properties', true); };
  panels.switchWorkspace('animate'); // the app always starts in Animate; a saved "sheet" layout isn't it
  // The Library panel is newer than some saved arrangements: it joins them once, beside Easing or Properties.
  if (!Prefs.libraryPanel) { setPrefs({ libraryPanel: true }); panels.join('library', ['easing', 'properties']); }
}

/** A composition was started (new, opened, or the app itself): the timeline shows, as layers and not as graphs. */
export function startView() {
  Graph.on = false; Graph.view = null; Graph.held = false;
  if (panels.current === 'animate') panels.open('timeline', true);
  Timeline.bar(); Timeline.draw();
}

/** The Window menu's entries: show or hide each panel, and put them back where they started. */
export function panelCommands(): Record<string, { label: string; group: string; run: () => void; checked?: () => boolean; enabled?: () => boolean }> {
  const out: Record<string, { label: string; group: string; run: () => void; checked?: () => boolean; enabled?: () => boolean }> = {};
  for (const [id, label] of [['properties', 'Properties'], ['easing', 'Easing'], ['library', 'Library'], ['sheet', 'Sprite sheet'], ['timeline', 'Timeline']]) {
    // The Sprite sheet panel belongs to Sheet mode, the others to Animate.
    out[`window.${id}`] = { label, group: 'Window', run: () => { const el = panels.list().find((p) => p.id === id)!.el; if (panels.isOpen(id) && !el.offsetParent) panels.open(id); else panels.toggle(id); }, checked: () => panels.isOpen(id), enabled: () => (id === 'sheet') === (S.mode === 'sheet') };
  }
  out['window.reset'] = { label: 'Reset panel layout', group: 'Window', run: () => panels.resetWorkspace() };
  return out;
}

// MotionForge's panels in the docking system (ui/workspace.ts, from VectorForge). Animate and Sheet each keep their
// own arrangement. The timeline docks above or below the canvas; the others left or right.
import type { Shell } from './shell';
import { PanelHost, type Layout } from '../ui/workspace';
import { EaseUI } from '../ui/easing/ease-panel';
import { S } from '../state/app-state';

const column = (width: number, ...groups: string[][]) => ({ width, groups: groups.map((tabs) => ({ tabs, active: tabs[0] })) });
const WORKSPACES: Record<'animate' | 'sheet', Layout> = {
  animate: { left: column(260), right: column(300, ['properties', 'easing']), bottom: column(255, ['timeline']), strip: [], open: [], floats: [] },
  sheet: { left: column(260), right: column(320, ['sheet']), bottom: column(190, ['framestrip']), strip: [], open: [], floats: [] },
};

export let panels: PanelHost;

export function buildPanels(shell: Shell) {
  panels = new PanelHost([
    { id: 'properties', title: 'Properties', icon: 'properties', el: shell.panels.properties },
    { id: 'easing', title: 'Easing', icon: 'mfWiggle', el: shell.panels.easing },
    { id: 'sheet', title: 'Sprite sheet', icon: 'tileGrid', el: shell.panels.sheet },
    { id: 'framestrip', title: 'Frame strip', icon: 'mfFrameStrip', el: shell.panels.framestrip, axis: 'row' },
    { id: 'timeline', title: 'Timeline', icon: 'mfFilm', el: shell.panels.timeline, axis: 'row' },
  ], WORKSPACES);
  // tools · left dock · canvas column (top dock, canvas, bottom dock) · panel strip · right dock — as in VectorForge,
  // so the timeline sits under the canvas only and the side panels keep the window's full height.
  shell.center.prepend(panels.top);
  shell.main.insertBefore(panels.left, shell.center);
  shell.main.append(stripWrap(panels.strip), panels.right);
  shell.center.append(panels.bottom);
  document.body.append(panels.layer);
  // Showing a panel again: let it draw itself at its new size.
  panels.onRender(() => requestAnimationFrame(() => EaseUI.refresh()));
  panels.render();
  panels.switchWorkspace('animate'); // the app always starts in Animate; a saved "sheet" layout isn't it
}

function stripWrap(strip: HTMLElement) {
  const wrap = document.createElement('div');
  wrap.className = 'bar-wrap strip';
  wrap.append(strip);
  return wrap;
}

/** The Window menu's entries: show or hide each panel, and put them back where they started. */
export function panelCommands(): Record<string, { label: string; group: string; run: () => void; checked?: () => boolean; enabled?: () => boolean }> {
  const out: Record<string, { label: string; group: string; run: () => void; checked?: () => boolean; enabled?: () => boolean }> = {};
  for (const [id, label] of [['properties', 'Properties'], ['easing', 'Easing'], ['sheet', 'Sprite sheet'], ['framestrip', 'Frame strip'], ['timeline', 'Timeline']]) {
    // The Sheet panels (Sprite sheet, Frame strip) belong to Sheet mode, the others to Animate.
    out[`window.${id}`] = { label, group: 'Window', run: () => panels.toggle(id), checked: () => panels.isOpen(id), enabled: () => (id === 'sheet' || id === 'framestrip') === (S.mode === 'sheet') };
  }
  out['window.reset'] = { label: 'Reset panel layout', group: 'Window', run: () => panels.resetWorkspace() };
  return out;
}

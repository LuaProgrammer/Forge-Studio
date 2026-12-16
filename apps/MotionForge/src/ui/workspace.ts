// MotionForge's panels: the suite's docking (@forge/controls/workspace). Every panel docks on any side.
import { PanelHost as Host, type Layout as Base, type PanelDef, type WorkspacePrefs } from '@forge/controls/workspace';
import type { ToolsSlot } from '@forge/controls/workspace';
import { PREFS, setPrefs } from './ui-prefs';

/** An arrangement of panels, with where the tool column and the tool bar (row 2) are. */
export interface Layout extends Base {
  toolsAt?: 'left' | 'right' | 'float'; toolsSlot?: ToolsSlot; toolsPos?: { x: number; y: number };
  controlAt?: 'top' | 'bottom' | 'float'; controlPos?: { x: number; y: number };
}
export type { WorkspacePrefs };
/** Bumped when the panel set changes; layouts saved for an older set fall back to the built-ins. */
const LAYOUT_VERSION = 2;

export class PanelHost extends Host<Layout> {
  constructor(defs: PanelDef[], builtins: Record<string, Layout>) {
    super(defs, {
      builtins, comeHome: true, park: true, dockSize: { side: 300, row: 255 },
      floatSize: (id) => (defs.find((d) => d.id === id)?.wide ? { w: 760, h: 260 } : { w: 300, h: 420 }),
      load: () => (PREFS.workspace && (PREFS.workspace as { v?: number }).v === LAYOUT_VERSION ? PREFS.workspace as unknown as WorkspacePrefs<Layout> : null),
      save: (w) => setPrefs({ workspace: { ...w, v: LAYOUT_VERSION } as WorkspacePrefs<Layout> }),
    });
  }
}

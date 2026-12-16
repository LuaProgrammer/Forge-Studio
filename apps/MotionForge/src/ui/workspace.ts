// MotionForge's panels: the suite's docking (@forge/controls/workspace). Side panels stay at the sides, the timeline above or below.
import { PanelHost as Host, type Layout, type PanelDef, type WorkspacePrefs } from '@forge/controls/workspace';
import { PREFS, setPrefs } from './ui-prefs';

export type { Layout, WorkspacePrefs };
/** Bumped when the panel set changes; layouts saved for an older set fall back to the built-ins. */
const LAYOUT_VERSION = 2;

export class PanelHost extends Host {
  constructor(defs: PanelDef[], builtins: Record<string, Layout>) {
    super(defs, {
      builtins, byAxis: true, comeHome: true, park: true, dockSize: { side: 300, row: 255 },
      floatSize: (id) => (defs.find((d) => d.id === id)?.axis === 'row' ? { w: 760, h: 260 } : { w: 300, h: 420 }),
      load: () => (PREFS.workspace && (PREFS.workspace as { v?: number }).v === LAYOUT_VERSION ? PREFS.workspace : null),
      save: (w) => setPrefs({ workspace: { ...w, v: LAYOUT_VERSION } as WorkspacePrefs }),
    });
  }
}

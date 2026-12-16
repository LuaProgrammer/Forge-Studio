// VectorForge's panels: the suite's docking (@forge/controls/workspace) with this app's workspaces, its Tools panel and bars.
import { PanelHost as Host, type Layout as BaseLayout, type PanelDef, type ToolsSlot, type WorkspacePrefs as BasePrefs } from '@forge/controls/workspace';
import { modal } from './dialogs';
import { PREFS, setPrefs } from './prefs';

export type { ToolsSlot };
/** Where every panel lives, plus where the Tools panel and the bars are. */
export interface Layout extends BaseLayout {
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
  /** Top and bottom bars (commands, tool controls, swatches): where the swatch bar is, and their order. */
  swatchAt?: 'top' | 'bottom' | 'float';
  swatchPos?: { x: number; y: number };
  barsOrder?: BarKey[];
  controlBar: boolean;
  taskBar: boolean;
  /** Inkscape's swatch bar at the bottom. */
  swatchBar?: boolean;
  /** Inkscape's commands bar (the top bar's first row). */
  commandBar?: boolean;
  toolsTwoColumns: boolean;
}
export type BarKey = 'commands' | 'control' | 'swatch';
export type WorkspacePrefs = BasePrefs<Layout>;

const ESSENTIALS: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [{ tabs: ['properties', 'layers'], active: 'properties' }] },
  strip: ['fillstroke', 'transformalign', 'pathfinder', 'library'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
const CLASSIC: Layout = {
  left: { width: 240, groups: [] },
  right: { width: 272, groups: [
    { tabs: ['fillstroke'], active: 'fillstroke', height: 55 },
    { tabs: ['layers'], active: 'layers', height: 45 },
  ] },
  strip: ['properties', 'transformalign', 'pathfinder', 'library'],
  open: [], floats: [], controlBar: true, taskBar: true, toolsTwoColumns: false,
};
export const BUILTIN_WORKSPACES: Record<string, Layout> = { Essentials: ESSENTIALS, 'Essentials Classic': CLASSIC };

/** Bumped when the panel set changes; layouts saved for an older set fall back to the built-ins. */
const LAYOUT_VERSION = 2;

export class PanelHost extends Host<Layout> {
  constructor(defs: PanelDef[]) {
    super(defs, {
      builtins: BUILTIN_WORKSPACES, defaults: ESSENTIALS,
      load: () => (PREFS.workspace && (PREFS.workspace as { v?: number }).v === LAYOUT_VERSION ? PREFS.workspace : null),
      save: (w) => setPrefs({ workspace: { ...w, v: LAYOUT_VERSION } as WorkspacePrefs }),
      sizes: { get: () => PREFS, set: setPrefs },
      modal,
    });
  }
  /** Change a layout flag (control bar, task bar, tool columns) and remember it in the workspace. */
  setFlag(k: 'controlBar' | 'taskBar' | 'toolsTwoColumns' | 'swatchBar' | 'commandBar', v: boolean) { this.set({ [k]: v }); }
  /** Tools panel place and columns. */
  setTools(p: Partial<Pick<Layout, 'toolsAt' | 'toolsPos' | 'toolsSlot' | 'toolsColumns'>>) { this.set(p); }
  /** Tools panel columns (older workspaces only knew one or two). */
  toolsColumns(): 1 | 2 | 3 { return this.layout.toolsColumns ?? (this.layout.toolsTwoColumns ? 2 : 1); }
  /** Where the docked Tools panel sits (older workspaces: left or right edge). */
  toolsSlot(): ToolsSlot { return this.layout.toolsSlot ?? (this.layout.toolsAt === 'right' ? 4 : 0); }
}

// VectorForge's tools on the suite's Tools panel (@forge/controls/toolbox).
import { displayKey } from './keyname';
import type { Editor, ToolId } from '../core/editor';
import type { IconName } from './icons';
import { keysFor, type Keymap } from './keymap';
import { attachToolCard } from './toolcards';
import { PREFS, setPrefs } from './prefs';
import { fillStrokeWidget } from './widgets';
import { contextMenu } from './ctxmenu';
import { h } from './dom';
import { ToolPanel, toolGroups as groupsOf } from '@forge/controls/toolbox';

export { COLUMN_NAMES, type ToolColumns } from '@forge/controls/toolbox';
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

/** Tools that no longer get a button (their work moved elsewhere): the Mesh tool's is in the Gradient tool. */
export const RETIRED_TOOLS = new Set<ToolId>(['mesh']);
const get = () => PREFS;
export const toolGroups = () => groupsOf<ToolId>({ tools: TOOL_META, retired: RETIRED_TOOLS, groups: TOOL_GROUPS, get });

export class Toolbox extends ToolPanel<ToolId> {
  constructor(ed: Editor, keys: Keymap) {
    super({
      tools: TOOL_META, retired: RETIRED_TOOLS, groups: TOOL_GROUPS, get,
      current: () => (ed.tool?.id as ToolId | undefined) ?? null,
      pick: (id) => ed.setTool(id),
      set: (p, quiet) => setPrefs(p as Partial<typeof PREFS>, quiet),
      keys: (id) => keys.label(`tool.${id}`),
      dress: (b, id) => { b.dataset.keys = keysFor(`tool.${id}`).map(displayKey).join(' '); attachToolCard(b); },
      foot: [h('div', { class: 'tx-paint' }, fillStrokeWidget(ed, 'big'))],
      menu: (x, y, items) => contextMenu(x, y, items as Parameters<typeof contextMenu>[2]),
    });
    ed.store.on('tool', (id) => this.onTool(id as ToolId));
  }
}

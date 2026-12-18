// Every tool of the tool column: its name, icon and default keys (VectorForge's Inkscape keys where it has the same
// tool). The toolbar, the keymap and the toolbar editor all read this list.
import { setTool } from '../core/layer-ops';
import { SHAPE_KINDS } from '@forge/motion/core/model/schema';
import { S } from '../state/app-state';
import { shapeIcon } from '../ui/icons';

export interface ToolMeta { id: string; name: string; icon: string; keys: string[] }

export const TOOLS: ToolMeta[] = [
  { id: 'select', name: 'Select', icon: 'select', keys: ['S', 'F1'] },
  { id: 'node', name: 'Node editor', icon: 'node', keys: ['N', 'F2'] },
  { id: 'anchor', name: 'Anchor point', icon: 'anchort', keys: ['Y'] },
  { id: 'pen', name: 'Pen', icon: 'pen', keys: ['B', 'Shift+F6'] },
  { id: 'pencil', name: 'Pencil', icon: 'pencil', keys: ['P', 'F6'] },
  { id: 'line', name: 'Line / arrow', icon: 'line', keys: ['\\'] },
  { id: 'rect', name: 'Rectangle', icon: 'rect', keys: ['R', 'F4'] },
  { id: 'ellipse', name: 'Ellipse', icon: 'ellipse', keys: ['E', 'F5'] },
  { id: 'polygon', name: 'Polygon', icon: 'polygon', keys: [] },
  { id: 'star', name: 'Star', icon: 'star', keys: ['*'] },
  { id: 'spiral', name: 'Spiral', icon: 'spiral', keys: ['I'] },
  { id: 'shape', name: 'More shapes', icon: 'shapes', keys: ['U'] },
  { id: 'text', name: 'Text', icon: 'text', keys: ['T', 'F8'] },
  { id: 'gradient', name: 'Gradient', icon: 'gradt', keys: ['G', 'Ctrl+F1'] },
  { id: 'scissors', name: 'Scissors', icon: 'scissors', keys: ['C'] },
  { id: 'builder', name: 'Shape builder', icon: 'builder', keys: ['X'] },
  { id: 'warp', name: 'Perspective warp', icon: 'warpt', keys: ['W'] },
  { id: 'envelope', name: 'Envelope warp', icon: 'envt', keys: [] },
  { id: 'motion', name: 'Motion path', icon: 'motion', keys: ['Shift+G'] },
  { id: 'zoom', name: 'Zoom', icon: 'zoomt', keys: ['Z', 'F3'] },
  { id: 'hand', name: 'Hand', icon: 'hand', keys: ['H'] },
];
export const TOOL_BY_ID: Record<string, ToolMeta> = Object.fromEntries(TOOLS.map((t) => [t.id, t]));

/** Default buttons, top to bottom (grouped as in VectorForge); the first tool of each is the one shown. */
export const TOOL_GROUPS: string[][] = [
  ['select'], ['node'], ['anchor'],
  ['pen'], ['pencil'], ['line'], ['rect', 'ellipse', 'polygon', 'star', 'spiral', 'shape'], ['text'],
  ['scissors'], ['warp', 'envelope'], ['builder'], ['gradient'], ['motion'], ['zoom', 'hand'],
];

/** The shapes that are tools of their own; every other shape kind is drawn with "More shapes". */
const OWN_SHAPES = new Set(['rect', 'ellipse', 'polygon', 'star', 'spiral']);
let otherKind = 'triangle';
export const otherShape = () => otherKind;

/** The tool in use, as a toolbar id. */
export function currentTool(): string {
  if (S.tool !== 'shape') return S.tool;
  if (OWN_SHAPES.has(S.shapeKind)) return S.shapeKind;
  otherKind = S.shapeKind;
  return 'shape';
}

export function activateTool(id: string) {
  if (OWN_SHAPES.has(id)) { S.shapeKind = id; setTool('shape'); return; }
  if (id === 'shape') { if (OWN_SHAPES.has(S.shapeKind)) S.shapeKind = otherKind; setTool('shape'); return; }
  setTool(id);
}

/** Draw a given shape kind (from the shape list). */
export function pickShapeKind(kind: string) {
  if (!SHAPE_KINDS[kind]) return;
  S.shapeKind = kind;
  if (!OWN_SHAPES.has(kind)) otherKind = kind;
  setTool('shape');
}

/** The icon of a tool's button ("More shapes" shows the shape it would draw). */
export const toolIcon = (id: string) => (id === 'shape' ? shapeIcon(otherKind) : TOOL_BY_ID[id].icon);

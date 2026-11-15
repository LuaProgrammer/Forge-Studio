import type { Transform } from '../math/matrix';

/** A Bézier anchor. Handles are absolute local coordinates; a retracted handle equals the anchor. */
export interface Anchor {
  x: number; y: number;
  ix: number; iy: number; // incoming handle
  ox: number; oy: number; // outgoing handle
  smooth?: boolean;
}
export interface SubPath { closed: boolean; nodes: Anchor[] }
export type PathData = SubPath[];

export interface GradientStop { offset: number; color: string; alpha: number }
export type Paint =
  | { type: 'none' }
  | { type: 'solid'; color: string; alpha: number }
  | { type: 'linear'; x1: number; y1: number; x2: number; y2: number; stops: GradientStop[] }
  | { type: 'radial'; cx: number; cy: number; r: number; fx: number; fy: number; stops: GradientStop[] };

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

export interface Style {
  fill: Paint;
  stroke: Paint;
  strokeWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  miterLimit: number;
  dash: number[];
  fillRule: CanvasFillRule;
  opacity: number;
  blendMode: BlendMode;
  blur: number;
}

export interface NineSlice { enabled: boolean; left: number; top: number; right: number; bottom: number }

export type BooleanOp = 'union' | 'subtract' | 'intersect' | 'exclude';

export interface RadialParams {
  mode: 'clone' | 'wedge';
  count: number;
  radius: number;      // clone placement radius
  startAngle: number;  // degrees, 0 = up (12 o'clock)
  sweep: number;       // degrees
  innerRadius: number; // wedge mode
  outerRadius: number; // wedge mode
  gap: number;         // px gap between wedges (parallel edges)
  autoRotate: boolean;
}

interface Base {
  id: string;
  name: string;
  parent: string | null;
  visible: boolean;
  locked: boolean;
  transform: Transform;
  style: Style;
  rev: number;
  slice?: NineSlice;
  exportScales?: number[];
}

export interface LayerNode extends Base { type: 'layer'; children: string[]; expanded?: boolean }
export interface GroupNode extends Base { type: 'group'; children: string[]; expanded?: boolean }
export interface PathNode extends Base { type: 'path'; d: PathData }
export interface RectNode extends Base { type: 'rect'; w: number; h: number; radius: [number, number, number, number] }
export interface EllipseNode extends Base { type: 'ellipse'; w: number; h: number }
export interface ImageNode extends Base { type: 'image'; w: number; h: number; asset: string; smoothing: boolean }
export interface TextNode extends Base {
  type: 'text'; text: string; fontSize: number; fontFamily: string; fontWeight: number; fontStyle: 'normal' | 'italic';
  align: 'start' | 'middle' | 'end'; lineHeight: number; letterSpacing: number;
}
export interface BooleanNode extends Base { type: 'boolean'; op: BooleanOp; children: string[]; expanded?: boolean }
export interface RadialNode extends Base { type: 'radial'; params: RadialParams; children: string[]; expanded?: boolean }

export type VNode = LayerNode | GroupNode | PathNode | RectNode | EllipseNode | ImageNode | TextNode | BooleanNode | RadialNode;
export type NodeType = VNode['type'];
export type ContainerNode = LayerNode | GroupNode | BooleanNode | RadialNode;

export interface Guide { id: string; axis: 'x' | 'y'; pos: number }

export interface VDocument {
  format: 'vectorforge';
  version: 1;
  name: string;
  width: number;
  height: number;
  background: { color: string; alpha: number };
  nodes: Record<string, VNode>;
  root: string[];
  guides: Guide[];
  assets: Record<string, string>; // assetId → data URL (immutable, excluded from history snapshots)
}

export const isContainer = (n: VNode | undefined): n is ContainerNode =>
  !!n && (n.type === 'layer' || n.type === 'group' || n.type === 'boolean' || n.type === 'radial');

/** Nodes whose own outline is a vector shape (used by booleans, snapping, node editing). */
export const isShape = (n: VNode) => n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'boolean' || (n.type === 'radial' && n.params.mode === 'wedge');

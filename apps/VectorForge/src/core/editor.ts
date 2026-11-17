import type { Mat, Rect, Vec } from './math/matrix';
import type { Unit } from './units';
import type { Widget } from './tools/corner-widgets';
import { Store } from './model/store';
import { Viewport } from './viewport';
import { Renderer } from './renderer/renderer';
import { Snapper, type SnapDistance, type SnapLine } from './snapping/snapper';
import { worldBounds, selectionBounds } from './geometry/compute';
import type { Style, VNode } from './model/types';
import { defaultStyle, none, solid } from './model/factory';

export type ToolId =
  | 'select' | 'direct' | 'lasso'
  | 'pen' | 'addAnchor' | 'deleteAnchor' | 'convertAnchor' | 'curvature'
  | 'pencil' | 'line' | 'arc' | 'spiral'
  | 'rect' | 'roundrect' | 'ellipse' | 'polygon' | 'star'
  | 'text'
  | 'rotate' | 'reflect' | 'scale' | 'shear'
  | 'scissors' | 'knife' | 'eraser'
  | 'builder' | 'radial'
  | 'bucket' | 'tweak' | 'spray' | 'calligraphy'
  | 'gradient' | 'eyedropper' | 'measure'
  | 'hand' | 'zoom';

/** Options shown in the control bar for the drawing/editing tools. */
export interface ToolOptions {
  pencilSmooth: number;   // 0..100
  polygonSides: number;
  starPoints: number;
  starRatio: number;      // inner/outer
  roundRadius: number;
  spiralTurns: number;
  spiralDecay: number;    // 0..100 (%)
  eraserSize: number;
  arcConcave: boolean;
  arcClosed: boolean;
  /** Inkscape: arrow-key nudge distance (px) */
  nudge: number;
  bucketThreshold: number; bucketGrow: number; bucketGaps: number;
  tweakMode: import('./tools/ink-tools').TweakMode; tweakWidth: number; tweakForce: number;
  sprayMode: 'copy' | 'clone' | 'union'; sprayWidth: number; sprayAmount: number; sprayRotate: number; sprayScale: number; sprayScatter: number;
  calliWidth: number; calliThinning: number; calliAngle: number; calliFixation: number; calliCaps: number; calliMass: number; calliTremor: number;
}

export interface PointerInfo {
  screen: Vec;
  world: Vec;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  button: number;
  clicks: number;
  native: PointerEvent | MouseEvent;
}

export interface Tool {
  id: ToolId;
  cursor: string;
  hint: string;
  activate?(): void;
  deactivate?(): void;
  down?(e: PointerInfo): void;
  move?(e: PointerInfo, dragging: boolean): void;
  up?(e: PointerInfo): void;
  dblclick?(e: PointerInfo): void;
  key?(e: KeyboardEvent): boolean;
  /** Draw in device pixels (ctx has identity transform, dpr already applied by caller via `editor.dpr`). */
  overlay?(ctx: CanvasRenderingContext2D): void;
  /** True while a gesture is in progress (blocks undo, etc.). */
  busy?(): boolean;
}

export interface Overlay { lines: SnapLine[]; distances: SnapDistance[]; marquee: Rect | null; touch?: Vec[] | null }

/** Shared editor context handed to tools and UI. */
export class Editor {
  readonly viewport = new Viewport();
  readonly renderer: Renderer;
  readonly snapper: Snapper;
  readonly tools = new Map<ToolId, Tool>();
  tool!: Tool;
  hoverId: string | null = null;
  overlay: Overlay = { lines: [], distances: [], marquee: null };
  dpr = 1;
  /** Multi-selection pivot (world). Reset when the selection changes. */
  selectionPivot: Vec | null = null;
  outlineMode = false;
  /** Unit shown in transform fields and rulers (Inkscape's unit menu). */
  unit: Unit = 'px';
  /** Canvas cue settings (Preferences › Editing). */
  cues = { handleSize: 1, centerSize: 1, cue: 'box' as 'box' | 'outline' | 'both' };
  /** The last transform applied to a selection, in world space (Inkscape's Duplicate and Transform repeats it). */
  lastTransform: Mat | null = null;
  /** Style for newly drawn objects (the Fill/Stroke widget when nothing is selected). */
  currentStyle: Style = defaultStyle({ fill: solid('#ffffff'), stroke: solid('#000000'), strokeWidth: 1 });
  /** Which of Fill/Stroke the swatches and color panels edit (Illustrator's front swatch). */
  paintTarget: 'fill' | 'stroke' = 'fill';
  options: ToolOptions = { pencilSmooth: 50, polygonSides: 6, starPoints: 5, starRatio: 0.5, roundRadius: 12, spiralTurns: 3, spiralDecay: 80, eraserSize: 12, arcConcave: false, arcClosed: false, nudge: 2,
    bucketThreshold: 15, bucketGrow: 0, bucketGaps: 0,
    tweakMode: 'move', tweakWidth: 40, tweakForce: 30,
    sprayMode: 'copy', sprayWidth: 60, sprayAmount: 3, sprayRotate: 0, sprayScale: 0, sprayScatter: 80,
    calliWidth: 14, calliThinning: 10, calliAngle: 30, calliFixation: 90, calliCaps: 0, calliMass: 2, calliTremor: 0 };
  /** Last tool used in each toolbox group (flyouts remember it). */
  previousTool: ToolId = 'select';
  showPixelGrid = true;
  private hitCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private renderQueued = false;
  onRender: () => void = () => {};
  editText: (id: string, isNew: boolean) => void = () => {};
  /** UI hooks the tools can call (dialogs live in the UI layer). */
  hooks: {
    cornerOptions?: (targets: Widget[]) => void;
    numericTransform?: (kind: 'rotate' | 'reflect' | 'scale' | 'shear', origin: Vec) => void;
    toolOptionsChanged?: () => void;
    askSize?: (title: string, done: (w: number, h: number) => void) => void;
  } = {};
  setCursor: (c: string) => void = () => {};

  constructor(readonly store: Store) {
    this.renderer = new Renderer(store, () => this.requestRender());
    this.snapper = new Snapper(store);
    this.hitCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d')! : document.createElement('canvas').getContext('2d')!;
    store.on('change', () => this.requestRender());
    store.on('selection', () => { this.selectionPivot = null; this.requestRender(); });
  }

  register(tool: Tool) { this.tools.set(tool.id, tool); }

  /** A copy of the current style for a new object (closed shapes get a fill, open paths a stroke). */
  newStyle(open = false): Style {
    const st: Style = JSON.parse(JSON.stringify(this.currentStyle));
    if (open && st.stroke.type === 'none') { st.stroke = st.fill.type !== 'none' ? st.fill : solid('#000000'); st.strokeWidth = Math.max(1, st.strokeWidth); st.fill = none(); }
    if (open) st.fill = none();
    return st;
  }

  setTool(id: ToolId) {
    const next = this.tools.get(id);
    if (!next || next === this.tool) return;
    if (this.tool) this.previousTool = this.tool.id;
    this.tool?.deactivate?.();
    this.tool = next;
    this.overlay = { lines: [], distances: [], marquee: null };
    next.activate?.();
    this.setCursor(next.cursor);
    this.store.emit('tool', id);
    this.store.emit('status', next.hint);
    this.requestRender();
  }

  requestRender() {
    if (this.renderQueued) return;
    this.renderQueued = true;
    requestAnimationFrame(() => { this.renderQueued = false; this.onRender(); });
  }

  status(msg: string) { this.store.emit('status', msg); }

  /** Atomic hit units: leaves plus booleans/radials (whose children are not individually hittable on canvas). */
  hitLeaf(world: Vec, filter?: (id: string) => boolean): string | null {
    const s = this.store;
    const tol = 4 / this.viewport.zoom;
    const units: string[] = [];
    const walk = (ids: string[], clipped: boolean) => {
      for (const id of ids) {
        const n = s.get(id);
        if (!n || !n.visible || n.locked) continue;
        // A clipped/masked group: only its art (not the clip object), and only inside the clip's box.
        if (n.type === 'group' && n.clip && n.children.length > 1) {
          const cb = worldBounds(s, n.children[n.children.length - 1]);
          if (cb && world.x >= cb.x - tol && world.x <= cb.x + cb.w + tol && world.y >= cb.y - tol && world.y <= cb.y + cb.h + tol) walk(n.children.slice(0, -1), true);
          continue;
        }
        if (n.type === 'layer' || n.type === 'group') walk(n.children, clipped);
        else units.push(id);
      }
    };
    walk(s.doc.root, false);
    for (let i = units.length - 1; i >= 0; i--) {
      const id = units[i];
      if (filter && !filter(id)) continue;
      const b = worldBounds(s, id);
      if (!b || world.x < b.x - tol || world.x > b.x + b.w + tol || world.y < b.y - tol || world.y > b.y + b.h + tol) continue;
      if (this.renderer.hit(this.hitCtx, id, world, tol)) return id;
    }
    return null;
  }

  /** Map a hit leaf to the node that should be selected given the current group scope. */
  selectable(leaf: string, deep = false): string {
    const s = this.store;
    if (deep) return leaf;
    const chain = [leaf, ...s.ancestors(leaf)]; // leaf → root
    if (s.scope) {
      const i = chain.indexOf(s.scope);
      if (i > 0) return chain[i - 1];
      s.scope = null;
    }
    // Topmost ancestor that isn't a layer.
    for (let i = chain.length - 1; i >= 0; i--) if (s.get(chain[i])?.type !== 'layer') return chain[i];
    return leaf;
  }

  hit(world: Vec, deep = false): string | null {
    const leaf = this.hitLeaf(world);
    return leaf ? this.selectable(leaf, deep) : null;
  }

  selectionBounds(): Rect | null { return selectionBounds(this.store); }

  /** Nodes selectable at the current scope (for marquee). */
  selectableNodes(): string[] {
    const s = this.store;
    const out: string[] = [];
    const scopeChildren = s.scope ? s.childrenOf(s.scope) : null;
    if (scopeChildren) return scopeChildren.filter((id) => s.isVisible(id) && !s.isLocked(id));
    // Layers (and sublayers) are not selectable themselves: their contents are.
    const walk = (ids: string[]) => {
      for (const id of ids) {
        const n = s.get(id) as VNode;
        if (!n || !n.visible || n.locked) continue;
        if (n.type === 'layer') walk(n.children);
        else out.push(id);
      }
    };
    walk(s.doc.root);
    return out;
  }
}

import type { Mat, Rect, Vec } from './math/matrix';
import type { Unit } from './units';
import type { Widget } from './tools/corner-widgets';
import { Store } from './model/store';
import { Viewport } from './viewport';
import { Renderer } from './renderer/renderer';
import { Snapper, type SnapDistance, type SnapLine } from './snapping/snapper';
import { worldBounds, selectionBounds, leafWorldBounds, paintOverflow, localBounds, metaballOf } from './geometry/compute';
import { DEFAULT_FIT_BOX, hasGradient, refitStyle, type FitBoxes } from './paint/refit';
import { visualSelectionBounds, visualWorldBounds } from './geometry/visualbounds';
import type { Style, VNode } from './model/types';
import { none, solid, colorsOnly } from './model/factory';

export type ToolId =
  | 'select' | 'direct' | 'lasso'
  | 'pen' | 'curvature'
  | 'pencil' | 'line' | 'arc' | 'spiral'
  | 'rect' | 'roundrect' | 'ellipse' | 'polygon' | 'star' | 'shapes'
  | 'text'
  | 'scissors' | 'knife' | 'eraser'
  | 'builder'
  | 'bucket' | 'tweak' | 'spray' | 'calligraphy'
  | 'gradient' | 'eyedropper' | 'measure'
  | 'hand' | 'zoom' | 'artboard' | 'frame'
  | 'mesh' | 'envelope' | 'perspective' | 'pathEraser' | 'width' | 'blend' | 'symmetry' | 'liquify' | 'pattern' | 'intertwine';

/** Tools that add new objects to the active layer (they refuse to draw while it is locked). */
export const DRAWING_TOOLS = new Set<ToolId>(['frame', 'pen', 'curvature', 'pencil', 'line', 'arc', 'spiral', 'rect', 'roundrect', 'ellipse', 'polygon', 'star', 'shapes', 'text', 'calligraphy', 'bucket']);

/** Options shown in the control bar for the drawing/editing tools. */
export interface ToolOptions {
  pencilSmooth: number;   // 0..100
  polygonSides: number;
  starPoints: number;
  starRatio: number;      // inner/outer
  roundRadius: number;
  spiralTurns: number;
  /** Inkscape's spiral: divergence (1 = even) and inner radius (0…0.9). */
  spiralDivergence: number;
  spiralInner: number;
  eraserSize: number;
  arcConcave: boolean;
  arcClosed: boolean;
  /** Inkscape: arrow-key nudge distance (px) */
  nudge: number;
  /** Node tool: scale / rotate handles around the selected nodes (Inkscape's “Show transformation handles”). */
  nodeHandles: boolean;
  /** Node tool: show Bézier handles of the selected nodes. */
  nodeShowHandles: boolean;
  /** Node tool: a rubber band around nodes picks their corner handles too (so their corners round together). */
  marqueeCorners?: boolean;
  bucketThreshold: number; bucketGrow: number; bucketGaps: number;
  /** Paint Bucket: run Path › Clean Up Path on the new shape (off by default). */
  bucketClean: boolean;
  tweakMode: import('./tools/ink-tools').TweakMode; tweakWidth: number; tweakForce: number;
  sprayMode: 'copy' | 'clone' | 'union'; sprayWidth: number; sprayAmount: number; sprayRotate: number; sprayScale: number; sprayScatter: number;
  calliWidth: number; calliThinning: number; calliAngle: number; calliFixation: number; calliCaps: number; calliMass: number; calliTremor: number;
  /** Liquify brushes (Warp, Twirl, Pucker, Bloat, Wrinkle): size in document units, intensity/amounts in %. */
  liqWidth: number; liqHeight: number; liqAngle: number; liqIntensity: number; liqDetail: number; liqSimplify: number; liqRate: number; liqComplexity: number; liqHorizontal: number; liqVertical: number;
  /** Path Eraser width on screen (px). */
  pathEraserSize: number;
  /** Measure tool: every finished measurement is kept as a measurement (Layers › Measurements). */
  measureKeep: boolean;
  /** Measure tool: hovering a path reads it (Measure & Inspect). */
  measureInspect: boolean;
  /** Measure tool: the pieces between the outlines a measurement crosses get their own lengths (Inkscape). */
  measureSegments: boolean;
  /** Measure tool: also keep the Δx and Δy legs (three lines, a right triangle). */
  measureLegs: boolean;
  /** Measure tool: kept measurements are guide lines (run across the canvas, snap anywhere along and where they cross). */
  measureGuides: boolean;
  /** Shapes tool: the shape it draws, and each shape's settings for new ones. */
  shapeKind: import('./geometry/shapes').ShapeKind;
  shapeParams: Partial<Record<import('./geometry/shapes').ShapeKind, Record<string, number>>>;
  /** Inkscape's Commands bar toggles: scaling an object scales its stroke width / its rounded corners too. */
  scaleStroke: boolean;
  scaleCorners: boolean;
}

/** Default tool settings (the control bar's reset arrows put these back). */
export const TOOL_OPTION_DEFAULTS: ToolOptions = { pencilSmooth: 50, polygonSides: 6, starPoints: 5, starRatio: 0.5, roundRadius: 12, spiralTurns: 3, spiralDivergence: 1, spiralInner: 0, eraserSize: 12, arcConcave: false, arcClosed: false, nudge: 2, nodeHandles: true, nodeShowHandles: true,
    bucketThreshold: 15, bucketGrow: 0, bucketGaps: 0, bucketClean: false,
    tweakMode: 'move', tweakWidth: 40, tweakForce: 30,
    sprayMode: 'copy', sprayWidth: 60, sprayAmount: 3, sprayRotate: 0, sprayScale: 0, sprayScatter: 80,
    calliWidth: 14, calliThinning: 10, calliAngle: 30, calliFixation: 90, calliCaps: 0, calliMass: 2, calliTremor: 0,
    liqWidth: 100, liqHeight: 100, liqAngle: 0, liqIntensity: 50, liqDetail: 2, liqSimplify: 50, liqRate: 40, liqComplexity: 1, liqHorizontal: 0, liqVertical: 100,
    pathEraserSize: 8, measureKeep: true, measureInspect: true, measureSegments: true, measureLegs: false, measureGuides: false, scaleStroke: false, scaleCorners: false, shapeKind: 'arrow', shapeParams: {} };

export interface PointerInfo {
  screen: Vec;
  world: Vec;
  shift: boolean;
  alt: boolean;
  ctrl: boolean;
  button: number;
  clicks: number;
  native: PointerEvent | MouseEvent;
  /**
   * The constrain key (Preferences › Keyboard; Ctrl by default): 15° angle steps, proportional resize, moving along one
   * axis, square shapes.
   */
  constrain?: boolean;
  /** The from-the-center key (Shift by default): scale or draw from the center, and the like. */
  alt2?: boolean;
  /** The snapping-off key (Alt by default) is held. */
  free?: boolean;
  /** Skew both sides (around the middle) rather than only the dragged side (Preferences › Keyboard › Skew). */
  skewBoth?: boolean;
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
  /** The object a multi-step drawing tool (the Pen) is still adding to: its gradients keep following it. */
  building?(): string | null;
  /** The tool handles Undo / Redo itself right now (true = handled), e.g. the Pen stepping back one node. */
  undo?(): boolean;
  redo?(): boolean;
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
  /** Objects the canvas leaves out for now (the Shape Builder draws them as its pieces). */
  sceneSkip: Set<string> | null = null;
  /** How strong the rest of the canvas shows (the Shape Builder fades it), 0…1. */
  sceneOpacity = 1;
  overlay: Overlay = { lines: [], distances: [], marquee: null };
  /** What the Export window will write, shown as dashed boxes on the canvas while it is open. */
  exportArea: Rect[] | null = null;
  /** The Export window that shows `exportArea`: drawn only while it is open and on screen. */
  exportAreaOwner: HTMLElement | null = null;
  dpr = 1;
  /** Multi-selection pivot (world). Reset when the selection changes. */
  selectionPivot: Vec | null = null;
  outlineMode = false;
  /** Unit shown in transform fields and rulers (Inkscape's unit menu). */
  unit: Unit = 'px';
  /** Grab sensitivity in screen px (Preferences › Editing, Inkscape's): how far from an object or path it still picks it. */
  grabPx = 8;
  /** Double-click speed in ms (Preferences › Editing): two clicks closer than this are a double-click. */
  doubleClickMs = 250;
  /** Canvas cue settings (Preferences › Editing). */
  cues = { handleSize: 1, centerSize: 1, cue: 'box' as 'box' | 'outline' | 'both' };
  /** The last transform applied to a selection, in world space (Inkscape's Duplicate and Transform repeats it). */
  lastTransform: Mat | null = null;
  private forNew: Style = colorsOnly({ fill: solid('#ffffff'), stroke: solid('#000000') });
  /**
   * Style for newly drawn objects (the Fill/Stroke widget when nothing is selected). Only its fill and stroke paints
   * are remembered: whatever else is set on it is dropped, so a new object never picks up a blur, an effect, a width…
   */
  get currentStyle(): Style { return this.forNew; }
  set currentStyle(st: Style) { this.forNew = colorsOnly(st, this.keepStrokeWidth); }
  /** New objects keep their stroke width too (a preference; off: 1 px). */
  keepStrokeWidth = false;
  /** Keep last used fill & stroke (the Fill & Stroke widget's lock): giving objects a fill or stroke also makes it
   *  the one new objects start with. Off: new objects take what's set with nothing selected. */
  keepLastUsed = false;
  /** Turns Keep last used on or off and remembers it (set by the app). */
  setKeepLastUsed?: (on: boolean) => void;
  /** The boxes the gradients of `currentStyle` are laid in (a gradient picked with nothing selected: the usual 100 × 100). */
  currentBoxes: FitBoxes = { fill: DEFAULT_FIT_BOX, stroke: DEFAULT_FIT_BOX };
  /** Which of Fill/Stroke the swatches and color panels edit (Illustrator's front swatch). */
  paintTarget: 'fill' | 'stroke' = 'fill';
  /**
   * Which of the fills / strokes the gradient tool edits: −1 the main one, 0, 1… the extra ones over it (picked by
   * clicking its row in Appearance). Back to the main one when the selection or the Fill / Stroke widget changes.
   */
  paintIndex = -1;
  /** Symmetry drawing (the Symmetry tool): mirror line or radial copies of everything drawn. */
  symmetry: import('./symmetry').Symmetry = { mode: 'off', center: null, angle: 0, count: 6, kaleido: false };
  /** The pattern the Pattern handles edit (set by a fill / stroke pop-up's "Edit on canvas"). */
  patternEdit: import('./tools/pattern-tool').PatternEditTarget | null = null;
  /** The gradient stop being edited: shared by the color selector's stop list and the gradient handles on the canvas. */
  gradStop = 0;
  /** Stacked gradients: the layer being edited (0: the base). */
  gradLayer = 0;
  options: ToolOptions = { ...TOOL_OPTION_DEFAULTS };
  /** Last tool used in each toolbox group (flyouts remember it). */
  previousTool: ToolId = 'select';
  showPixelGrid = true;
  private hitCtx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
  private renderQueued = false;
  onRender: () => void = () => {};
  /** Bumped when the drawing changes without a document edit (an image or font finished loading): kept pictures of the scene redraw. */
  sceneEpoch = 0;
  editText: (id: string, isNew: boolean) => void = () => {};
  /** UI hooks the tools can call (dialogs live in the UI layer). */
  hooks: {
    cornerOptions?: (targets: Widget[]) => void;
    /** A paint is about to be set on the selection: a tool can take it instead (the Mesh tool colors its picked points). */
    paintOverride?: (p: import('./model/types').Paint, which: 'fill' | 'stroke', commit: string | false) => boolean;
    toolOptionsChanged?: () => void;
    /** The Node tool's selected nodes changed. */
    nodeSelection?: () => void;
    askSize?: (title: string, done: (w: number, h: number) => void) => void;
    /** Objects dragged off the canvas: true when the spot takes them (the Libraries panel); the move is undone. */
    panelDrop?: (clientX: number, clientY: number) => boolean;
    /** Objects being dragged: a panel under the pointer can light up. */
    panelDragOver?: (clientX: number, clientY: number) => void;
  } = {};
  /** Extra canvas overlays from panels (Clean Up Path's preview marks), drawn over the tool's own each frame. */
  readonly overlays = new Set<(ctx: CanvasRenderingContext2D) => void>();
  /** Called as the pointer moves over the canvas (page point and screen point), with null when it leaves. */
  readonly cursorWatchers = new Set<(at: { world: { x: number; y: number }; clientX: number; clientY: number } | null) => void>();
  setCursor: (c: string) => void = () => {};

  constructor(readonly store: Store) {
    this.renderer = new Renderer(store, () => { this.sceneEpoch++; this.requestRender(); });
    if (typeof document !== 'undefined' && document.fonts) document.fonts.addEventListener('loadingdone', () => { this.sceneEpoch++; this.requestRender(); });
    this.snapper = new Snapper(store);
    this.hitCtx = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1).getContext('2d')! : document.createElement('canvas').getContext('2d')!;
    store.on('change', () => this.requestRender());
    // A new object's gradients are laid across its bounds when it is done (and as it is drawn, see fitFresh).
    store.beforeCommit.push(() => {
      const keep = this.tool?.building?.() ?? null;
      for (const n of Object.values(store.doc.nodes)) {
        if (!n.style?.fitBox) continue;
        this.fitFresh(n.id);
        // Done: the gradients are the object's own from now on (a Pen path keeps following until it is finished).
        if (n.id !== keep && store.get(n.id)?.style.fitBox) store.update(n.id, { style: { fitBox: undefined } }, true);
      }
    });
    // Figma: what a drawing tool makes over a frame goes into it (the innermost frame under its middle), so it keeps to
    // the frame's constraints. Only new objects that sit straight in a layer, and not while one is still being drawn.
    store.beforeCommit.push((_label, isNew) => {
      if (!this.tool || !DRAWING_TOOLS.has(this.tool.id) || this.tool.id === 'frame') return;
      const keep = this.tool.building?.() ?? null;
      const frames = Object.values(store.doc.nodes).filter((n) => n.type === 'group' && n.frame && store.isVisible(n.id) && !store.isLocked(n.id));
      if (!frames.length) return;
      for (const id of store.newSinceCommit()) {
        const n = store.get(id);
        if (!n || id === keep || !isNew(id) || n.type === 'layer' || store.get(n.parent ?? '')?.type !== 'layer') continue;
        if (n.type === 'group' && n.frame) continue;
        const b = worldBounds(store, id);
        if (!b) continue;
        const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        let best: string | null = null, area = Infinity;
        for (const f of frames) {
          const fb = worldBounds(store, f.id);
          if (fb && c.x >= fb.x && c.x <= fb.x + fb.w && c.y >= fb.y && c.y <= fb.y + fb.h && fb.w * fb.h < area) { area = fb.w * fb.h; best = f.id; }
        }
        if (best) store.move(id, best);
      }
    });
    let selKey = '';
    store.on('selection', () => {
      this.selectionPivot = null; this.requestRender();
      // Another selection: the gradient tool goes back to the main fill / stroke.
      const k = store.selection.join(',');
      if (k !== selKey) { selKey = k; this.paintIndex = -1; }
    });
  }

  register(tool: Tool) { this.tools.set(tool.id, tool); }

  /** A copy of the current style for a new object (closed shapes get a fill, open paths a stroke). */
  newStyle(open = false): Style {
    const st: Style = JSON.parse(JSON.stringify(this.currentStyle));
    // Gradients follow the new object: fitted to its bounds as it is drawn and when it is done (installFreshFit).
    if (hasGradient(st)) st.fitBox = { fill: { ...(this.currentBoxes.fill ?? DEFAULT_FIT_BOX) }, stroke: { ...(this.currentBoxes.stroke ?? DEFAULT_FIT_BOX) } };
    if (open && st.stroke.type === 'none') { st.stroke = st.fill.type !== 'none' ? st.fill : solid('#000000'); st.strokeWidth = Math.max(1, st.strokeWidth); st.fill = none(); }
    if (open) st.fill = none();
    return st;
  }

  /**
   * A new object made with a gradient (see `Style.fitBox`): lay it across the object's bounds as they are now.
   * Safe to call as the object is drawn (each call starts from where the last one left it). Returns whether it moved.
   */
  fitFresh(id: string): boolean {
    const s = this.store, n = s.get(id);
    if (!n?.style.fitBox) return false;
    const b = localBounds(s, id);
    if (!b || !(b.w > 0 || b.h > 0)) return false;
    const st = refitStyle(n.style, n.style.fitBox, b);
    s.update(id, { style: { ...st, fitBox: { fill: b, stroke: b } } }, true);
    return true;
  }

  setTool(id: ToolId) {
    const next = this.tools.get(id);
    if (!next || next === this.tool) return;
    if (this.tool) this.previousTool = this.tool.id;
    this.tool?.deactivate?.();
    this.tool = next;
    this.overlay = { lines: [], distances: [], marquee: null };
    this.snapper.hint = null;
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

  /**
   * Hit index (VectorCraft keeps a spatial index for hit testing): every atomic hit unit (leaves plus booleans and
   * radials) in paint order with its world bounds, filed in a uniform grid. Rebuilt only when the document's version
   * changes, and then only the bounds of what changed are measured again (`leafWorldBounds` keeps the rest).
   */
  private hitIdx: { ver: number; doc: unknown; scope: string | null; ids: string[]; boxes: Float64Array; clips: (Rect | null)[]; x0: number; y0: number; cell: number; cols: number; rows: number; grid: Map<number, number[]> } | null = null;
  /** How far an object paints past its outline (world units), kept until its style or place changes. */
  private reachCache = new Map<string, { st: unknown; m: unknown; g: unknown; r: number }>();
  private reach(id: string): number {
    const s = this.store, n = s.get(id)!, m = s.worldMatrix(id), g = n.type === 'radial' ? s.version : n.rev;
    const c = this.reachCache.get(id);
    if (c && c.st === n.style && c.m === m && c.g === g) return c.r;
    const r = paintOverflow(s, [id]);
    if (this.reachCache.size > 50000) this.reachCache.clear();
    this.reachCache.set(id, { st: n.style, m, g, r });
    return r;
  }
  private hitIndex() {
    const s = this.store;
    if (this.hitIdx && this.hitIdx.ver === s.version && this.hitIdx.doc === s.doc && this.hitIdx.scope === s.scope) return this.hitIdx;
    const ids: string[] = [], clips: (Rect | null)[] = [];
    const walk = (list: string[], clip: Rect | null) => {
      for (const id of list) {
        const n = s.get(id);
        if (!n || !n.visible || n.locked) continue;
        // A clipped/masked group: only its art (not the clip object), and only inside the clip's box.
        if (n.type === 'group' && n.clip && n.children.length > 1) {
          const cb = worldBounds(s, n.children[n.children.length - 1]);
          if (cb) walk(n.children.slice(0, -1), clip ? rectAnd(clip, cb) : cb);
          continue;
        }
        // A metaball group is one shape (picked by its blended outline) until you enter it.
        if (metaballOf(n) && !(s.scope && (s.scope === id || s.isAncestor(id, s.scope)))) { ids.push(id); clips.push(clip); continue; }
        // A frame: its box is hit like a shape (under its children), and when it clips, so do they.
        if (n.type === 'group' && n.frame) {
          ids.push(id); clips.push(clip);
          const fb = n.frame.clip ? worldBounds(s, id) : null;
          walk(n.children, fb ? (clip ? rectAnd(clip, fb) : fb) : clip);
          continue;
        }
        if (n.type === 'layer' || n.type === 'group') walk(n.children, clip);
        else { ids.push(id); clips.push(clip); }
      }
    };
    walk(s.doc.root, null);
    const boxes = new Float64Array(ids.length * 4).fill(NaN);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    ids.forEach((id, i) => {
      const b0 = leafWorldBounds(s, id);
      if (!b0) return;
      // Filed by what it paints: a thick stroke reaches past the outline, and is picked there too.
      const r = this.reach(id), b = r ? { x: b0.x - r, y: b0.y - r, w: b0.w + 2 * r, h: b0.h + 2 * r } : b0;
      boxes.set([b.x, b.y, b.x + b.w, b.y + b.h], i * 4);
      x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h);
    });
    // About 4 objects a cell on average, at most 256 × 256 cells.
    const span = Math.max(1, x1 - x0, y1 - y0), cell = isFinite(span) ? Math.max(span / 256, Math.sqrt(((x1 - x0 || 1) * (y1 - y0 || 1)) / Math.max(1, ids.length / 4))) : 1;
    const cols = isFinite(x0) ? Math.ceil((x1 - x0) / cell) + 1 : 1, rows = isFinite(y0) ? Math.ceil((y1 - y0) / cell) + 1 : 1;
    const grid = new Map<number, number[]>();
    for (let i = 0; i < ids.length; i++) {
      if (Number.isNaN(boxes[i * 4])) continue;
      const cx0 = Math.floor((boxes[i * 4] - x0) / cell), cy0 = Math.floor((boxes[i * 4 + 1] - y0) / cell), cx1 = Math.floor((boxes[i * 4 + 2] - x0) / cell), cy1 = Math.floor((boxes[i * 4 + 3] - y0) / cell);
      for (let cy = cy0; cy <= cy1; cy++) for (let cx = cx0; cx <= cx1; cx++) { const k = cy * cols + cx; const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); }
    }
    this.hitIdx = { ver: s.version, doc: s.doc, scope: s.scope, ids, boxes, clips, x0: isFinite(x0) ? x0 : 0, y0: isFinite(y0) ? y0 : 0, cell, cols, rows, grid };
    return this.hitIdx;
  }

  /** Atomic hit units: leaves plus booleans/radials (whose children are not individually hittable on canvas). */
  hitLeaf(world: Vec, filter?: (id: string) => boolean): string | null {
    return this.hitLeaves(world, filter, true)[0] ?? null;
  }
  /**
   * Every object under a point, topmost first, as it would be selected (groups as wholes unless `deep`). Hidden and
   * locked objects are left out. Alt+wheel steps through this stack (Inkscape's select under).
   */
  hitStack(world: Vec, deep = false): string[] {
    const out: string[] = [];
    for (const leaf of this.hitLeaves(world)) {
      const id = this.selectable(leaf, deep);
      if (!out.includes(id) && this.store.isVisible(id) && !this.store.isLocked(id)) out.push(id);
    }
    return out;
  }
  /** The group an object sits in (null: it sits straight in a layer, the top level). */
  levelOf(id: string): string | null {
    const p = this.store.get(id)?.parent;
    return p && this.store.get(p)?.type !== 'layer' ? p : null;
  }
  /**
   * The objects under a point at one level, topmost first: the direct children of `group` (null: the top level,
   * where a group counts as a whole and layers are see-through). Hidden and locked ones are left out.
   */
  levelStack(world: Vec, group: string | null): string[] {
    const s = this.store, out: string[] = [];
    // An unfilled shape counts as under the pointer anywhere inside its outline (not just on its stroke).
    for (const leaf of this.hitLeaves(world, undefined, false, true)) {
      const chain = [leaf, ...s.ancestors(leaf)];
      let id: string | undefined;
      if (group) id = chain.find((c) => s.get(c)?.parent === group);
      else for (let i = chain.length - 1; i >= 0; i--) if (s.get(chain[i])?.type !== 'layer') { id = chain[i]; break; }
      if (id && !out.includes(id) && s.isVisible(id) && !s.isLocked(id)) out.push(id);
    }
    return out;
  }
  /**
   * Alt+wheel's step (Inkscape's select under, by levels): from the selected object to the one below (dir 1) or
   * above (-1) it at the pointer, among its own siblings, so a group is picked as a whole. Past the last one inside a
   * group it leaves the group (the next object outside it, or the group itself when there is none); `enter` goes
   * into a selected group instead. Returns the pick, its position and how many share its level.
   */
  stepUnder(world: Vec, dir: 1 | -1, enter = false): { id: string; i: number; n: number; edge: boolean } | null {
    const s = this.store, cur = s.selection[s.selection.length - 1];
    if (enter && cur && ['group', 'boolean'].includes(s.get(cur)?.type ?? '')) {
      const inner = this.levelStack(world, cur);
      if (inner.length) { const i = dir > 0 ? 0 : inner.length - 1; return { id: inner[i], i, n: inner.length, edge: false }; }
    }
    let level = cur ? this.levelOf(cur) : null;
    let stack = this.levelStack(world, level);
    let i = cur ? stack.indexOf(cur) : -1;
    // Nothing selected here: start at the top of the top level.
    if (i < 0) { stack = this.levelStack(world, null); return stack.length ? { id: stack[0], i: 0, n: stack.length, edge: false } : null; }
    let j = i + dir;
    // Past the end inside a group: leave it (to its own level), as many levels as it takes.
    while ((j < 0 || j >= stack.length) && level) {
      const g = level;
      level = this.levelOf(g);
      stack = this.levelStack(world, level);
      const gi = stack.indexOf(g);
      if (gi < 0) break;
      j = gi + dir;
      if (j < 0 || j >= stack.length) return { id: g, i: gi, n: stack.length, edge: false };
    }
    if (j < 0 || j >= stack.length) return { id: stack[i] ?? cur, i, n: stack.length, edge: true };
    return { id: stack[j], i: j, n: stack.length, edge: false };
  }
  /**
   * The rows of one level of the Layers panel, top row first: the children of `group`, or (null) everything that
   * sits straight in a layer, every layer in order (a group is one row). Hidden and locked ones are left out.
   */
  levelRows(group: string | null): string[] {
    const s = this.store, out: string[] = [];
    const ok = (id: string) => s.isVisible(id) && !s.isLocked(id);
    if (group) { for (const id of [...s.childrenOf(group)].reverse()) if (ok(id)) out.push(id); return out; }
    const walk = (ids: string[]) => {
      for (const id of [...ids].reverse()) {
        const n = s.get(id);
        if (!n) continue;
        if (n.type === 'layer') { if (n.visible && !n.locked) walk(n.children); }
        else if (ok(id)) out.push(id);
      }
    };
    walk(s.doc.root);
    return out;
  }
  /**
   * Alt+wheel by the Layers panel (the default): from the selected row to the one below (dir 1) or above (−1) at the
   * same level, a group being one row. Past the last row inside a group it steps out of the group (to the next row
   * beside it, or the group itself when there is none); `enter` goes into a selected group instead.
   */
  stepRows(dir: 1 | -1, enter = false): { id: string; i: number; n: number; edge: boolean } | null {
    const s = this.store, cur = s.selection[s.selection.length - 1];
    if (enter && cur && ['group', 'boolean'].includes(s.get(cur)?.type ?? '')) {
      const inner = this.levelRows(cur);
      if (inner.length) { const i = dir > 0 ? 0 : inner.length - 1; return { id: inner[i], i, n: inner.length, edge: false }; }
    }
    let level = cur ? this.levelOf(cur) : null;
    let rows = this.levelRows(level);
    const i = cur ? rows.indexOf(cur) : -1;
    if (i < 0) { rows = this.levelRows(level); if (!rows.length) rows = this.levelRows(null); if (!rows.length) return null; const k = dir > 0 ? 0 : rows.length - 1; return { id: rows[k], i: k, n: rows.length, edge: false }; }
    let j = i + dir;
    while ((j < 0 || j >= rows.length) && level) {
      const g = level;
      level = this.levelOf(g);
      rows = this.levelRows(level);
      const gi = rows.indexOf(g);
      if (gi < 0) break;
      j = gi + dir;
      if (j < 0 || j >= rows.length) return { id: g, i: gi, n: rows.length, edge: false };
    }
    if (j < 0 || j >= rows.length) return { id: cur, i, n: rows.length, edge: true };
    return { id: rows[j], i: j, n: rows.length, edge: false };
  }
  /** Briefly highlighted object (Alt+wheel's pick), drawn by the canvas until `until` (ms). */
  flash: { id: string; until: number } | null = null;
  private hitLeaves(world: Vec, filter?: (id: string) => boolean, first = false, area = false): string[] {
    const found: string[] = [];
    const tol = this.grabPx / this.viewport.zoom, ix = this.hitIndex();
    // Candidates from the cells round the point (± tolerance), topmost first.
    const seen = new Set<number>();
    const ax = Math.floor((world.x - tol - ix.x0) / ix.cell), bx = Math.floor((world.x + tol - ix.x0) / ix.cell);
    const ay = Math.floor((world.y - tol - ix.y0) / ix.cell), by = Math.floor((world.y + tol - ix.y0) / ix.cell);
    for (let cy = Math.max(0, ay); cy <= Math.min(ix.rows - 1, by); cy++) for (let cx = Math.max(0, ax); cx <= Math.min(ix.cols - 1, bx); cx++) for (const i of ix.grid.get(cy * ix.cols + cx) ?? []) seen.add(i);
    const cands = [...seen].sort((a, b) => b - a);
    for (const i of cands) {
      const id = ix.ids[i], o = i * 4;
      if (world.x < ix.boxes[o] - tol || world.x > ix.boxes[o + 2] + tol || world.y < ix.boxes[o + 1] - tol || world.y > ix.boxes[o + 3] + tol) continue;
      const c = ix.clips[i];
      if (c && (world.x < c.x - tol || world.x > c.x + c.w + tol || world.y < c.y - tol || world.y > c.y + c.h + tol)) continue;
      if (filter && !filter(id)) continue;
      if (this.renderer.hit(this.hitCtx, id, world, tol, area)) { found.push(id); if (first) break; }
    }
    return found;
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
    // Topmost ancestor that isn't a layer. A frame straight in a layer is like a page (Figma): what's in it is picked
    // with one click (the object right inside it), and the frame itself by its empty area or its name.
    for (let i = chain.length - 1; i >= 0; i--) {
      const c = s.get(chain[i]);
      if (c?.type === 'layer') continue;
      if (c?.type === 'group' && c.frame && i > 0) return chain[i - 1];
      return chain[i];
    }
    return leaf;
  }

  /** Frames straight in a layer (Figma's top-level frames, shown with their names above them). */
  topFrames(): string[] {
    const s = this.store, out: string[] = [];
    for (const L of s.doc.root) for (const c of s.childrenOf(L)) { const n = s.get(c); if (n?.type === 'group' && n.frame && s.isVisible(c) && !s.isLocked(c)) out.push(c); }
    return out;
  }
  /** The top-level frame whose name label (above its top-left corner) is under a screen point. */
  frameLabelAt(screen: Vec): string | null {
    const s = this.store;
    for (const id of [...this.topFrames()].reverse()) {
      const m = s.worldMatrix(id), p = this.viewport.toScreen({ x: m[4], y: m[5] }), n = s.get(id)!;
      const w = Math.min(220, 8 + n.name.length * 6.5 + 70);
      if (screen.x >= p.x && screen.x <= p.x + w && screen.y >= p.y - 18 && screen.y <= p.y - 1) return id;
    }
    return null;
  }

  hit(world: Vec, deep = false): string | null {
    const leaf = this.hitLeaf(world);
    return leaf ? this.selectable(leaf, deep) : null;
  }

  selectionBounds(): Rect | null { return this.boxOfAll(this.store.selection); }
  /**
   * Inkscape's bounding box preference: the visual box (round what an object paints, its stroke included; the
   * default) or the geometric box (round its outline). The selection box, its handles, the dashed boxes, rubber-band
   * selection and snapping a moved selection use it.
   */
  visualBBox = true;
  boxOf(id: string): Rect | null { return this.visualBBox ? visualWorldBounds(this.store, id) : worldBounds(this.store, id); }
  boxOfAll(ids: string[]): Rect | null { return this.visualBBox ? visualSelectionBounds(this.store, ids) : selectionBounds(this.store, ids); }

  /** Nodes selectable at the current scope (for marquee). */
  /**
   * A press with the current tool would add an object to a locked layer: the message to show, else null. Drawing
   * tools don't draw there at all (the Type tool still edits existing text in other layers).
   */
  lockedDrawing(world?: Vec): string | null {
    if (!this.tool || !DRAWING_TOOLS.has(this.tool.id)) return null;
    const name = this.store.targetLocked();
    if (!name) return null;
    if (this.tool.id === 'text' && world && this.hitLeaf(world, (id) => this.store.get(id)?.type === 'text')) return null;
    return `“${name}” is locked: unlock it (or pick another layer) to draw on it`;
  }

  selectableNodes(): string[] {
    const s = this.store;
    const out: string[] = [];
    const scopeChildren = s.scope ? s.childrenOf(s.scope) : null;
    if (scopeChildren) return scopeChildren.filter((id) => s.isVisible(id) && !s.isLocked(id));
    // Layers are not selectable themselves: their contents are.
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

const rectAnd = (a: Rect, b: Rect): Rect => { const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y); return { x, y, w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x), h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y) }; };

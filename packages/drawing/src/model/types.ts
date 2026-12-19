import type { Transform, Vec } from '../math/matrix';

/** A Bézier anchor. Handles are absolute local coordinates; a retracted handle equals the anchor. */
export interface Anchor {
  x: number; y: number;
  ix: number; iy: number; // incoming handle
  ox: number; oy: number; // outgoing handle
  smooth?: boolean;
  /** Live corner (Illustrator-style): radius in local units, applied non-destructively. */
  r?: number;
  /** Corner shape for `r`. */
  cs?: CornerStyle;
}
/** Built-in corner styles, or `custom:<id>` for a corner profile made from a pasted SVG (Custom Corners window). */
export type CornerStyle = 'round' | 'inverted' | 'chamfer' | `custom:${string}`;
/** A custom corner: its outline in a unit tile, from the top edge (≈1,0) to the left edge (≈0,1); the outer corner is 0,0. */
export interface CustomCorner { name: string; pts: [number, number][] }
export interface SubPath { closed: boolean; nodes: Anchor[] }
export type PathData = SubPath[];

/** One width point of a variable-width stroke: where along the path (0…1) and how wide there (× the stroke width). */
export interface WidthPoint { t: number; w: number }
export interface GradientStop { offset: number; color: string; alpha: number; /** Linked to a global color (core/globalcolors.ts), at this tint. */ ref?: string; tint?: number }
export type Paint =
  | { type: 'none' }
  /** `cmyk` keeps exact print values (0–100) when the color was set in CMYK; `color` is its screen preview. */
  | { type: 'solid'; color: string; alpha: number; cmyk?: [number, number, number, number]; /** Linked to a global color (core/globalcolors.ts): `color` follows it, at `tint` (0–1, 1 = the color itself). */ ref?: string; tint?: number }
  | {
    type: 'linear'; x1: number; y1: number; x2: number; y2: number; stops: GradientStop[]; opacity?: number;
    /** Smoothness, 0…1: the colors ease into and out of each stop (paint/gradops.ts). */
    smooth?: number;
    /** More kinds, drawn by core/paint/gradx.ts (unset or 'linear': a plain linear gradient), and their settings. */
    kind?: import('../paint/gradx').GradKind;
    pts?: import('../paint/gradx').GradPoint[]; layers?: import('../paint/gradx').GradLayer[];
    grain?: number; mid?: number; sharp?: number; ratio?: number; spread?: number; seed?: number; mirror?: boolean;
  }
  | { type: 'radial'; cx: number; cy: number; r: number; fx: number; fy: number; stops: GradientStop[]; opacity?: number; smooth?: number }
  | PatternPaint
  | ImagePaint
  | MeshPaint;

/**
 * A mesh gradient (Illustrator's Mesh tool): (rows + 1) × (cols + 1) points over the object's local bounds, row by row,
 * in 0…1 of the bounds, each with a color; the colors blend smoothly between them (see core/paint/mesh.ts).
 */
export interface MeshPaint {
  type: 'mesh';
  rows: number; cols: number;
  pts: [number, number][];
  colors: string[];
  alphas: number[];
  opacity?: number;
}

/**
 * A tiled pattern fill. `svg` is a whole, self-contained SVG document (a preset, or a copy of objects taken from the
 * canvas: deleting those objects later changes nothing). `w`/`h` is one tile in document units at 100 %.
 */
export interface PatternPaint {
  type: 'pattern';
  svg: string; w: number; h: number;
  /** Shown in the color input and the selector (preset name, or the copied object's name). */
  name: string;
  /** Presets keep their recipe so their two colors can be changed later. */
  preset?: { id: string; fg: string; bg: string };
  /** Made from the document's own pattern with this id (Object › Pattern › Objects to Pattern): updated with it. */
  ref?: string;
  /** Grid, or every other row (brick) / column shifted by half a tile. */
  tile: 'grid' | 'brick' | 'column';
  /** Percent of the tile's own size. */
  scale: number;
  /** Gaps between tiles, in percent of the tile size. */
  spacingX: number; spacingY: number;
  /** Where the first tile starts inside the object's bounds: 0…8, row by row (0 top left, 4 center, 8 bottom right). */
  align: number;
  opacity?: number;
  /** Height scale in percent, when it differs from `scale` (stretched tiles; the on-canvas pattern editor's corner). */
  scaleY?: number;
  /** The tiles moved from where `align` puts them, in the object's own units. */
  dx?: number; dy?: number;
  /** Tiles turned around the first tile's corner, in degrees. */
  rotation?: number;
}

/** Image adjustments, all 0 by default (see core/renderer/imagefx.ts for the ranges). */
export interface ImageFx {
  exposure: number; contrast: number; saturation: number; temperature: number; tint: number; highlights: number; shadows: number;
  hue: number; blur: number; grayscale: number; sepia: number; posterize: number; pixelate: number; invert: number; vignette: number;
}

/** An image fill: the picture (kept in `doc.assets` like placed images), cropped, adjusted and laid into the bounds. */
export interface ImagePaint {
  type: 'image';
  asset: string;
  /** Small preview (data URL, ≤ 64 px) so swatches and the color input can show it without the document. */
  thumb?: string;
  name?: string;
  /** Fill: cover the bounds · Fit: whole picture inside · Crop: the crop stretched over the bounds · Tile: repeat. */
  mode: 'fill' | 'fit' | 'crop' | 'tile';
  /** Crop rectangle in 0…1 of the picture. */
  crop: { x: number; y: number; w: number; h: number };
  fx: Partial<ImageFx>;
  /** Tile size in percent of the picture's pixel size (Tile mode). */
  scale: number;
  opacity?: number;
}

export type BlendMode = 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn' | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';

/** One more stroke paint (Figma's multiple strokes): drawn over the main stroke, with the same weight and settings. */
export interface StrokePaint {
  paint: Paint; hidden?: boolean;
  /** Its own effects (Appearance: Offset Path, Transform…). */
  fx?: import('../paint/paintfx').PaintFx[];
  /** An extra stroke's own settings (unset: the object's stroke settings). */
  width?: number; align?: 'center' | 'inside' | 'outside'; cap?: CanvasLineCap; join?: CanvasLineJoin; miter?: number;
  /** Drawn under the fill (Stroke order). */
  under?: boolean;
}
/** One more fill (Figma's multiple fills): drawn over the main fill, in the same shape. */
export type FillPaint = StrokePaint;

export interface Style {
  fill: Paint;
  /** More fills (Figma's): painted in order over `fill`; hidden ones are kept but not drawn. */
  fills?: FillPaint[];
  /** The main fill's and the main stroke's own effects (Appearance). */
  fillFx?: import('../paint/paintfx').PaintFx[];
  strokeFx?: import('../paint/paintfx').PaintFx[];
  stroke: Paint;
  /**
   * More strokes (Figma's): painted in order over `stroke`, each with its own paint, sharing the stroke's weight,
   * alignment, dashes, caps and joins. Hidden ones are kept but not drawn.
   */
  strokes?: StrokePaint[];
  strokeWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  miterLimit: number;
  dash: number[];
  fillRule: CanvasFillRule;
  opacity: number;
  blendMode: BlendMode;
  blur: number;
  /** Vertical blur when it differs from the horizontal one (Inkscape's directional blur). */
  blurY?: number;
  /** Inkscape's markers on the stroke's start, middle nodes and end; `markerScale` × the stroke width sizes them. */
  markerStart?: import('../geometry/markers').MarkerKind;
  markerMid?: import('../geometry/markers').MarkerKind;
  markerEnd?: import('../geometry/markers').MarkerKind;
  markerScale?: number;
  /** Each marker's own turn (°) and offset (px, along the line outward and across it). */
  markerAdjust?: import('../geometry/markers').MarkerAdjust;
  /** Where the stroke sits on a closed outline: centered (SVG), inside or outside (Illustrator). Open paths stay centered. */
  strokeAlign?: 'center' | 'inside' | 'outside';
  /** Stroke order (SVG paint-order, Inkscape's Fill and Stroke › Stroke style › Order): see model/paintorder.ts. */
  paintOrder?: import('./paintorder').PaintOrder;
  /** Variable width (the Width tool, Illustrator's): points along the path (t 0…1 of its length) with the stroke's width there as a multiple of `strokeWidth`. */
  widthProfile?: WidthPoint[];
  /** Effect › Pixelate › Color Halftone (a raster effect drawn over the object's own pixels). */
  halftone?: import('../paint/halftone').Halftone & { on: boolean };
  /**
   * Only on a style handed to a new object (the Rectangle tool, Shape Builder…): the boxes its gradients were laid
   * in. When the object is done (or as it is drawn) its gradients are fitted to its own bounds and this is removed.
   */
  fitBox?: import('../paint/refit').FitBoxes;
}

/** Does the style paint any fill (its main one or a visible extra one)? */
export const hasFill = (st: Style) => st.fill.type !== 'none' || !!st.fills?.some((x) => !x.hidden && x.paint.type !== 'none');
/** The widest stroke width (an extra stroke may have its own), for bounds and hit testing. */
export const widestStroke = (st: Style) => Math.max(st.strokeWidth, ...(st.strokes ?? []).filter((x) => !x.hidden && x.paint.type !== 'none').map((x) => (x.width ?? st.strokeWidth) * (x.align === 'outside' ? 2 : 1)));
/** Does the style paint any stroke (its main one or a visible extra one)? */
export const hasStroke = (st: Style) => st.stroke.type !== 'none' || !!st.strokes?.some((x) => !x.hidden && x.paint.type !== 'none');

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
  /** Data extensions keep on the object (vf.data / vf.setData), by key: saved with the document, copied with the object. */
  data?: Record<string, unknown>;
  /** Color tag (Layers panel), any CSS color. */
  tag?: string;
  /** Path Effects, applied in order to the node's outline (paths and shapes). */
  effects?: import('../geometry/effects').PathEffect[];
  /** Made by a blend's steps (rebuilt from its ends), or a Symmetry copy of another object. */
  generated?: 'blend' | 'radial' | 'solid3d';
  /**
   * In an Intertwine group (core/intertwine.ts): the areas this object is drawn over the others in, by tier
   * (`weave[0]` = tier 1…), as rings in the group's own space. Dropped when the object leaves the group.
   */
  weave?: Vec[][][];
  /** On a Perspective Grid plane (core/perspgrid.ts): its rectangle on the plane, and its own box when last placed. */
  persp?: PerspAttach;
}
/** The Perspective Grid's planes: the left wall, the floor, the right wall (1-point: front wall, floor, side wall). */
export type PersPlane = 'L' | 'F' | 'R';
export interface PerspAttach { plane: PersPlane; x: number; y: number; w: number; h: number; flat: { x: number; y: number; w: number; h: number } }
/** View › Perspective Grid (Illustrator's): 1, 2 or 3 vanishing points, a horizon, the ground point the planes meet at. */
export interface PerspGrid {
  mode: 1 | 2 | 3;
  show: boolean;
  /** The plane new shapes are drawn on (null: none, drawn flat). */
  active: PersPlane | null;
  horizon: number;
  /** Vanishing points on the horizon (x); 1-point uses `vl` only. */
  vl: number; vr: number;
  /** 2-point: the center of vision on the horizon (x), between the vanishing points: how the walls turn. */
  cv?: number;
  /** 3-point: the vertical vanishing point. */
  vv?: Vec;
  /** 1-point: viewing distance (px): how fast the depth shortens. */
  focal?: number;
  origin: Vec;
  /** Grid cell size (plane units, about px near the origin). */
  cell: number;
  /** How far the planes reach: along the left and right directions, and up. */
  ext: { L: number; R: number; H: number };
  /** Grid locked: its handles can't be dragged. */
  locked?: boolean;
}

export interface LayerNode extends Base { type: 'layer'; children: string[]; expanded?: boolean }
/** A group; with `clip` its last (topmost) child clips or masks the others (Inkscape's Object › Clip / Mask). */
export interface GroupNode extends Base {
  type: 'group'; children: string[]; expanded?: boolean; clip?: 'clip' | 'mask';
  /** An Intertwine group (Object › Intertwine): its members pass over and under each other where their `weave` says. */
  intertwine?: boolean;
  /** A blend (Illustrator's Object › Blend): `a` and `b` are its two ends, the children between them are made from them. */
  blend?: { steps: number; a: string; b: string };
  /** A live radial menu (Extensions › Roblox › Radial Menu…): its children are rebuilt from this recipe. */
  radialMenu?: import('../radialmenu').RadialMenuSpec;
  /** A live 3D solid (Effect › 3D and Materials): its children are the shaded faces, rebuilt from this recipe. */
  solid3d?: import('../solid3d').Solid3DState;
  /**
   * A linked copy of a Library item (core/liblink.ts): its children are the item's objects, centered on the group's
   * origin, and are replaced when the item is updated (`ver` is the item version they came from).
   */
  libLink?: { item: string; ver: number; name?: string };
}
export interface PathNode extends Base { type: 'path'; d: PathData; /** Inkscape's spiral recipe (core/geometry/spiral.ts): editable with its handles while `sig` matches `d`. */ spiral?: import('../geometry/spiral').LiveSpiral;
  /** A live basic shape's recipe (core/geometry/shapes.ts): its settings stay editable while `sig` matches `d`. */
  shape?: import('../geometry/shapes').LiveShape }
export interface RectNode extends Base { type: 'rect'; w: number; h: number; radius: [number, number, number, number]; cornerStyle?: CornerStyle; /** Per-corner styles (tl, tr, br, bl); `cornerStyle` is the fallback. */ cornerStyles?: [CornerStyle, CornerStyle, CornerStyle, CornerStyle] }
/** Live polygon / star (Illustrator live shape). Centered on the local origin. */
export interface StarNode extends Base { type: 'star'; points: number; outer: number; inner: number; star: boolean; corner: number; cornerStyle?: CornerStyle }
/** Ellipse; with `start`/`end` (degrees, clockwise from 3 o'clock) it is an arc: a slice (pie), open arc or chord. */
export interface EllipseNode extends Base { type: 'ellipse'; w: number; h: number; start?: number; end?: number; arc?: 'slice' | 'arc' | 'chord' }
export interface ImageNode extends Base { type: 'image'; w: number; h: number; asset: string; smoothing: boolean }
export interface TextNode extends Base {
  type: 'text'; text: string; fontSize: number; fontFamily: string; fontWeight: number; fontStyle: 'normal' | 'italic';
  align: 'start' | 'middle' | 'end'; lineHeight: number; letterSpacing: number;
  /** Path › Text Along a Path: the text runs along another object's outline (see core/geometry/textpath.ts). */
  onPath?: TextOnPath;
  /** Rich text: letters with a style of their own (character offsets into `text`, end exclusive). */
  runs?: TextRun[];
  /**
   * A text box (Inkscape's flowed text, Illustrator's area type): lines wrap at this width (document units, in the
   * text's own space). Unset: point text, lines break only where Enter was pressed.
   */
  boxWidth?: number;
  /**
   * Text inside a shape (Inkscape's flowed text into a frame, SVG 2's shape-inside): the lines fill the inside of
   * another object (`ref`: a shape, path or group), kept `padding` away from its edge (see core/geometry/textshape.ts).
   */
  inShape?: { ref: string; padding: number };
  /** OpenType features set on the text (tag → value: 'liga' 0, 'ss01' 1, 'onum' 1…); shaped by HarfBuzz (core/geometry/typeset.ts). */
  ot?: Record<string, number>;
  /** Variable-font axes (tag → value: 'wght' 650, 'wdth' 85…). */
  axes?: Record<string, number>;
  /** Case: changed letters (upper / lower / title) or small capitals (small: lowercase as small caps, allsmall: all). */
  caps?: 'upper' | 'lower' | 'title' | 'small' | 'allsmall';
  /** False: the font's kerning is off. */
  kerning?: false;
  /** Extra space after each space (document units). */
  wordSpacing?: number;
}
/** A stretch of letters with its own color, bold, italic or underline (unset = the text's own). */
export interface TextRun { s: number; e: number; color?: string; bold?: boolean; italic?: boolean; under?: boolean }
/** How letters sit on the path (Illustrator's Type on a Path effects; Rainbow is the usual). */
export type TextPathEffect = 'rainbow' | 'skew' | 'ribbon' | 'stair' | 'gravity';
export interface TextOnPath {
  /** The path (or shape) the text follows. */
  ref: string;
  /** Start and end brackets, percent of the path's length (Inkscape's startOffset is `start`). */
  start: number; end: number;
  /** Run the other way, on the other side (Inkscape's side="right"). */
  flip: boolean;
  /** Lift the text off the path (document units; negative sinks it). */
  baseline: number;
  /** Stretch the letter spacing so the text fills the space between the brackets. */
  fit: boolean;
  effect: TextPathEffect;
}
export interface BooleanNode extends Base { type: 'boolean'; op: BooleanOp; children: string[]; expanded?: boolean }
export interface RadialNode extends Base { type: 'radial'; params: RadialParams; children: string[]; expanded?: boolean }

/**
 * Inkscape's Dynamic Offset (source = its own outline `d`) and Linked Offset (source = another object, `d` keeps the
 * last known outline as a fallback): the shape grown or shrunk by `distance`, recomputed live.
 */
export interface OffsetNode extends Base { type: 'offset'; d: PathData; distance: number; source?: string }
/** Inkscape's clone (Alt+D): draws its original (`ref`) in its own place; the original's shape and style follow live. */
/** A clone; `mirror` (a page-space matrix) marks a Symmetry copy: it stays that transform of its original. */
/** The properties a clone can keep for itself instead of replicating from its original (see core/cloneown.ts). */
export type CloneProp = 'fill' | 'stroke' | 'blur' | 'opacity';
export interface CloneNode extends Base {
  type: 'clone'; ref: string; mirror?: [number, number, number, number, number, number];
  /** Properties excluded from the replication: the clone draws its own value of these (Inkscape's Clone Original, by property). */
  own?: CloneProp[];
}
export type VNode = LayerNode | GroupNode | PathNode | RectNode | StarNode | EllipseNode | ImageNode | TextNode | BooleanNode | RadialNode | OffsetNode | CloneNode;
export type NodeType = VNode['type'];
export type ContainerNode = LayerNode | GroupNode | BooleanNode | RadialNode;

/** The document grid (grid.ts has its kinds, math and drawing). Anything left out takes the app's default. */
export interface DocGrid {
  type: import('../grid').GridType; show: boolean;
  /** The length of a cell's side, px. */
  spacing: number;
  /** The other side of the cell, for the kinds that have one (the same as `spacing` when left out). */
  spacingY?: number;
  /** Every `major`th line is a major one (0 or 1: none). */
  major?: number;
  /** Colors (hex), strengths (0…1) and thickness (screen px) of the minor and major lines. */
  color?: string; alpha?: number; width?: number;
  majorColor?: string; majorAlpha?: number; majorWidth?: number;
  /** Lines, dots where they cross, or both. */
  marks?: 'lines' | 'dots' | 'both';
  /** The two line directions of the slanted and custom grids, degrees. */
  angle?: number; angle2?: number;
  /** Where the grid starts (from the page's corner, or from its middle for rings and spirals) and its turn, degrees. */
  x?: number; y?: number; rotation?: number;
  /** Lines from the middle out (rings and spirals). */
  spokes?: number;
  /** Uneven grid: the column widths and row heights, repeated. */
  cols?: number[]; rows?: number[];
  /** Fine-center grid: how many cells from the middle are fine, and how many parts each is cut into. */
  nest?: number; cut?: number;
  /** Golden ratio: draw its spiral, from this corner. */
  spiral?: boolean; corner?: 'tl' | 'tr' | 'bl' | 'br';
  /** Drawn over the page only instead of the whole canvas. */
  pageOnly?: boolean;
  /** Drawn over the objects instead of under them (under is the default). */
  above?: boolean;
}

export interface Guide { id: string; axis: 'x' | 'y'; pos: number; locked?: boolean }

/**
 * A kept measurement (the Measure tool's, listed in the Layers panel under Measurements): a dimension line from `a`
 * to `b` in page coordinates, drawn over the art with its length. It is never printed or exported, but it can be
 * dragged, locked, hidden, deleted, and things snap to it.
 */
export interface Measure {
  id: string; name: string; a: { x: number; y: number }; b: { x: number; y: number }; locked?: boolean; hidden?: boolean; color?: string;
  /** A guide line: it runs on past both ends across the canvas, and things snap anywhere along it and where it crosses. */
  guide?: boolean;
}

/** A saved state: the document (without its pictures or snapshots) as JSON, a thumbnail and when. */
export interface Snapshot { id: string; name: string; date: number; data: string; thumb: string }

export interface Artboard { id: string; name: string; x: number; y: number; w: number; h: number }

/** A pattern made from objects: its tile as SVG, and a copy of the objects (Pattern to Objects puts them back). */
export interface DocPattern { id: string; name: string; svg: string; w: number; h: number; src?: import('../placement').NodeBundle }

export interface VDocument {
  /** Stable id of this document (the start page's recents follow it across saves and renames). */
  uid?: string;
  /** Where this document was saved or opened from (a path in the exe), for Save. */
  filePath?: string;
  /** File › Snapshots: saved states of this document (kept out of undo). */
  snapshots?: Snapshot[];
  format: 'vectorforge';
  version: 1;
  name: string;
  width: number;
  height: number;
  background: { color: string; alpha: number };
  /** This document's own transparency checks (two colors), over the preference. */
  checker?: [string, string];
  /** This document's own canvas around the page (over the preference): the theme's gray, checks or a color. */
  desk?: { mode: 'theme' | 'checker' | 'color'; color: string };
  /** This document's own checks for the canvas around the page, and how big a check is there and on the page (screen px). */
  deskChecker?: [string, string]; deskCheckSize?: number; checkSize?: number;
  nodes: Record<string, VNode>;
  root: string[];
  guides: Guide[];
  /** The document's own patterns (Object › Pattern › Objects to Pattern), listed with the presets. */
  patterns?: DocPattern[];
  /** Kept measurements (Measure tool), drawn over the art and never exported. */
  measures?: Measure[];
  /** Inkscape's ruler-corner lock: no guide can be moved or removed. */
  guidesLocked?: boolean;
  /**
   * More artboards (Illustrator) beside the page, which is always artboard 1 at (0, 0) with the document's width and
   * height. Each has its own place and size in document units; they share the document's background.
   */
  artboards?: Artboard[];
  /** Every artboard was deleted: no page is drawn or exported (the canvas is open), and the next artboard made becomes the page. */
  noPage?: boolean;
  /** The page's own name as an artboard (default “Artboard 1”). */
  pageName?: string;
  /** Display unit of this document (Inkscape's document units). */
  unit?: import('../units').Unit;
  /** Illustrator's bleed around the page (px): drawn as a red box, kept out of the page itself. */
  bleed?: { top: number; right: number; bottom: number; left: number };
  /** Color mode: CMYK opens the Color panel in CMYK. */
  colorMode?: 'rgb' | 'cmyk';
  /** Raster resolution (ppi) used as the default for exports: 96 screen, 150 medium, 300 high. */
  ppi?: number;
  /** Inkscape's seamless pattern: the page is shown tiled around itself, so edges can be matched. */
  seamless?: boolean;
  /** Custom corner profiles this document uses (so it opens the same anywhere). */
  customCorners?: Record<string, CustomCorner>;
  /** Markers made from objects that this document uses or keeps for use. */
  customMarkers?: Record<string, import('../geometry/markers').CustomMarker>;
  /** The document grid (View › Grid), drawn over the page and used by Snap to Grid. */
  grid?: DocGrid;
  assets: Record<string, string>; // assetId → data URL (immutable, excluded from history snapshots)
  swatches?: Swatch[];
  /** View › Perspective Grid. */
  perspective?: PerspGrid;
  /** Inkscape's symbols: masters kept outside the layer tree (parent null, not in `root`); placed as clones. */
  symbols?: { id: string; name: string; key?: string }[];
}

export interface Swatch { id: string; name: string; paint: Paint; /** A global color: paints linked to it (`ref`) change when it does. */ global?: boolean }

export const isContainer = (n: VNode | undefined): n is ContainerNode =>
  !!n && (n.type === 'layer' || n.type === 'group' || n.type === 'boolean' || n.type === 'radial');

/** Nodes whose own outline is a vector shape (used by booleans, snapping, node editing). */
export const isShape = (n: VNode) => n.type === 'path' || n.type === 'rect' || n.type === 'star' || n.type === 'ellipse' || n.type === 'boolean' || (n.type === 'radial' && n.params.mode === 'wedge');

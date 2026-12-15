// X — the Shape Builder (Inkscape 1.3's Shape Builder, with VectorCraft's and Illustrator's extras).
//
// The selected objects are cut into every region where they overlap (and the areas they enclose); the originals are
// hidden and the rest of the canvas fades while you build. Then:
//   • drag (or click) across pieces to include them: they merge into one piece and show blue; applying fills the
//     included pieces with the current fill (← / → step it through the document's swatches, "Chips" shows them by
//     the pointer);
//   • Shift (or the Remove mode button) switches between including and removing the pieces a drag touches; removed
//     pieces disappear (Ctrl+Z brings them back); "Straight line" makes a drag touch what the line from its start
//     crosses;
//   • untouched pieces show grayed out and see-through with dashed outlines (Inkscape), except pieces over a picture:
//     they show the picture itself, 50 % see-through and cut to the piece. The pieces a drag picks turn blue (red when removing).
//     Applying builds only the blue (included) pieces and leaves the untouched ones out, like Inkscape; the "Keep
//     untouched pieces" preference builds them too, each with its own look. Pieces over a picture (included or not)
//     come out as clipped copies of it;
//   • Delete removes the piece under the pointer; Ctrl+Z / Ctrl+Shift+Z step back and forth inside the build;
//   • Enter, the ✓ button or switching to another tool applies; Esc cancels (a drag first, then the build).
// Pictures take part too: pieces over a picture come out as clip groups holding a copy of the picture (Inkscape), so a
// picture can be cut into shapes. Strokes without a fill and text join as outlines (option); small gaps between
// shapes can be closed so the areas they almost enclose become pieces.
import { held } from '../bindings';
import { apply, invert, matrixToTransform, multiply, type Mat, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Store } from '@forge/drawing/model/store';
import { createNode, uid } from '@forge/drawing/model/factory';
import type { ImageNode, Paint, Style, TextNode, VNode } from '@forge/drawing/model/types';
import { engine, type RingSet } from '@forge/drawing/geometry/boolean';
import { localBounds, nodeGeometry, regionOf } from '@forge/drawing/geometry/compute';
import { DEFAULT_FIT_BOX } from '@forge/drawing/paint/refit';
import { flattenPath, polygonArea, transformPath } from '@forge/drawing/geometry/path';
import { worldCurves } from '@forge/drawing/geometry/curve-keep';
import { strokeOutline } from '../geometry/stroke';
import { textOutlines } from '@forge/drawing/geometry/textoutline';
import { byPaintOrder, centerPivot, indexInParent, normalizePathOrigin, ringsToFittedPath, topLevelSelection } from '@forge/drawing/commands';
import { COLORS } from './draw';
import { cleanPathData } from '../geometry/cleanup';

export function pointInRings(p: Vec, rings: RingSet): boolean {
  let inside = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Split a normalized ring set into connected components (each exterior with its holes). */
export function splitComponents(rings: RingSet): RingSet[] {
  // How deep each ring sits (how many others hold its first point); a box check first skips most of the tests.
  const boxes = rings.map((r) => boxOf([r]));
  const inside = (p: Vec, j: number) => { const b = boxes[j]; return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && pointInRings(p, [rings[j]]); };
  const depth = rings.map((r, i) => rings.reduce((d, _o, j) => (j !== i && inside(r[0], j) ? d + 1 : d), 0));
  const exteriors = rings.map((_, i) => i).filter((i) => depth[i] % 2 === 0);
  const comps = exteriors.map((i) => [rings[i]]);
  rings.forEach((r, i) => {
    if (depth[i] % 2 === 0) return;
    // Hole → smallest exterior containing it at depth-1.
    let best = -1, area = Infinity;
    exteriors.forEach((e, k) => {
      if (depth[e] === depth[i] - 1 && inside(r[0], e)) { const a = Math.abs(polygonArea(rings[e])); if (a < area) { area = a; best = k; } }
    });
    if (best >= 0) comps[best].push(r);
  });
  return comps;
}

/** A point well inside a ring set (the middle of the widest inside span of a few horizontal scan lines). */
export function interiorPoint(rings: RingSet): Vec | null {
  let y0 = Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y; }
  if (!(y1 > y0)) return null;
  let best: Vec | null = null, bestW = 0;
  for (const t of [0.5, 0.31, 0.69, 0.17, 0.83, 0.07, 0.93]) {
    const y = y0 + (y1 - y0) * t, xs: number[] = [];
    for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i], b = r[j];
      if ((a.y > y) !== (b.y > y)) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) if (xs[i + 1] - xs[i] > bestW) { bestW = xs[i + 1] - xs[i]; best = { x: (xs[i] + xs[i + 1]) / 2, y }; }
    if (best && bestW > (y1 - y0) * 0.2) break;
  }
  return best;
}

// ───────────── hit tests ─────────────
interface Box { x0: number; y0: number; x1: number; y1: number }
function boxOf(rings: RingSet): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return { x0, y0, x1, y1 };
}
const cross = (a: Vec, b: Vec, c: Vec) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
function segmentsCross(a: Vec, b: Vec, c: Vec, d: Vec) {
  const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
/** Does the segment a→b touch the region (an end inside, or crossing an edge)? */
export function segmentTouches(a: Vec, b: Vec, rings: RingSet, bx: Box): boolean {
  if (Math.max(a.x, b.x) < bx.x0 || Math.min(a.x, b.x) > bx.x1 || Math.max(a.y, b.y) < bx.y0 || Math.min(a.y, b.y) > bx.y1) return false;
  if (pointInRings(a, rings) || pointInRings(b, rings)) return true;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (segmentsCross(a, b, r[j], r[i])) return true;
  return false;
}
/** Does the rectangle touch the region? */
export function rectTouches(q: Box, rings: RingSet, bx: Box): boolean {
  if (bx.x1 < q.x0 || bx.x0 > q.x1 || bx.y1 < q.y0 || bx.y0 > q.y1) return false;
  for (const r of rings) for (const p of r) if (p.x >= q.x0 && p.x <= q.x1 && p.y >= q.y0 && p.y <= q.y1) return true;
  const c = [{ x: q.x0, y: q.y0 }, { x: q.x1, y: q.y0 }, { x: q.x1, y: q.y1 }, { x: q.x0, y: q.y1 }];
  if (c.some((p) => pointInRings(p, rings))) return true;
  for (let i = 0; i < 4; i++) for (const r of rings) for (let k = 0, j = r.length - 1; k < r.length; j = k++) if (segmentsCross(c[i], c[(i + 1) % 4], r[j], r[k])) return true;
  return false;
}

// ───────────── options ─────────────
export interface BuilderOptions {
  /** Inkscape's mode button: what a plain drag does (Shift does the other). */
  mode: 'add' | 'remove';
  /** Keep the selected objects (Inkscape's "Replace" off): the built shapes go on top. */
  keepOriginals: boolean;
  /**
   * Keep the pieces you never touched when applying (default off). Off (Inkscape): once at least one piece has been
   * included, only the included pieces become shapes and the untouched ones are left out. A build that only removed
   * pieces keeps the rest either way (there would be nothing left otherwise).
   */
  keepUntouched: boolean;
  /** How strong the rest of the canvas shows while building, 0…100 % (Inkscape fades it to 50 %). */
  canvasOpacity: number;
  /** A drag touches what the straight line from its start crosses (VectorCraft's Selection Straight Line). */
  straight: boolean;
  /** Close gaps up to this many px when finding the areas the shapes enclose (0: only fully closed areas). */
  gap: number;
  /** The current fill and its neighbours show as chips above the pointer (← / → step through the swatches). */
  cursorSwatches: boolean;
  /** Strokes without a fill and text join the build as outlines. */
  outlines: boolean;
  /** Put the built shapes into one group. */
  group: boolean;
  /** Run Path › Clean Up Path on the built shapes (stacked nodes, spikes, slivers…; off by default). */
  clean: boolean;
}
export const BUILDER_DEFAULTS: BuilderOptions = { mode: 'add', keepOriginals: false, keepUntouched: false, canvasOpacity: 50, straight: false, gap: 0, cursorSwatches: false, outlines: true, group: false, clean: false };

// ───────────── the build ─────────────
/** Something taking part: where it is (page space) and how its pieces look. */
export interface Source {
  /** The object (for hiding, removing and drawing its look). */
  id: string;
  /** Everything to remove when applying (a clip group's own id, for instance). */
  owner: string;
  region: RingSet;
  /** The look of pieces made from it (an outline's fill is its stroke's paint). */
  style: Style;
  kind: 'shape' | 'outline' | 'image';
}
/** One piece: what it covers, whose look it has, and what happened to it. */
export interface Piece {
  rings: RingSet;
  box: Box;
  /** Source whose look it takes (-1: none). */
  src: number;
  /** The picture under it (a source index, -1: none): it comes out as a clipped copy of that picture. */
  img: number;
  /** Several regions merged, a click kept it as is, or it was removed. */
  merged: boolean;
  removed: boolean;
  /** Its own fill (from the swatches). */
  fill?: Paint;
}

/** How strong a picture shows inside its pieces while building: see-through like the gray pieces and the faded canvas (Inkscape: 50 %). */
const PICTURE_PIECE_ALPHA = 0.5;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
/** A piece not built on yet: its color turned gray (by its lightness) and see-through, like Inkscape shows them. */
const grayCss = (p: Paint | undefined): string => {
  const m = /rgba\((\d+),(\d+),(\d+),([\d.]+)\)/.exec(paintCss(p ?? { type: 'solid', color: '#9a9a9a', alpha: 1 }));
  const l = m ? Math.round(0.3 * +m[1] + 0.59 * +m[2] + 0.11 * +m[3]) : 154;
  // Kept in a middle band so the pieces read on a light page and on a dark desk.
  const g = Math.round(110 + (l / 255) * 100);
  return `rgba(${g},${g},${g},.5)`;
};
const paintCss = (p: Paint | undefined): string => {
  if (!p || p.type === 'none') return 'rgba(0,0,0,0)';
  const hex = (c: string, a = 1) => { const h = c.replace('#', ''); const v = parseInt(h.slice(0, 6), 16); return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${a})`; };
  if (p.type === 'solid') return hex(p.color, p.alpha ?? 1);
  if (p.type === 'linear' || p.type === 'radial') { const s = p.stops[Math.floor(p.stops.length / 2)]; return s ? hex(s.color, s.alpha ?? 1) : '#888'; }
  if (p.type === 'mesh') return hex(p.colors[0] ?? '#888888');
  return 'rgba(136,136,136,1)';
};

/**
 * What takes part in a build (the Shape Builder's selection, the Paint Bucket's objects around the click): each
 * object's region in page space and the look its pieces take. Groups are opened; a clipped picture is the picture cut
 * to its clip; strokes without a fill and text count as their outlines when `outlines` is on.
 */
export function collectSources(s: Store, ids: string[], outlines: boolean): Source[] {
  const out: Source[] = [];
  const tol = 0.15;
  const add = (id: string, owner: string) => {
    const n = s.get(id) as VNode | undefined;
    if (!n || !n.visible || n.locked) return;
    const P = s.parentWorld(id), W = s.worldMatrix(id);
    if (n.type === 'group' || n.type === 'layer') {
      if (n.type === 'group' && n.clip === 'clip') {
        // A clipped picture (a piece of an earlier build): the picture, cut to its clip.
        const kids = n.children, clipId = kids[kids.length - 1], content = kids.slice(0, -1).map((c) => s.get(c)).filter(Boolean) as VNode[];
        if (content.length === 1 && content[0].type === 'image') {
          const clipR = regionOf(s, clipId, s.parentWorld(clipId), tol), imgR = regionOf(s, content[0].id, s.parentWorld(content[0].id), tol);
          const region = engine().boolean('intersect', imgR, 1, clipR, 1);
          if (region.length) out.push({ id: content[0].id, owner: id, region, style: clone(content[0].style), kind: 'image' });
          return;
        }
        const region = regionOf(s, clipId, s.parentWorld(clipId), tol);
        const look = content.reverse().find((c) => c.type !== 'group');
        if (region.length) out.push({ id, owner: id, region, style: clone((look ?? n).style), kind: 'shape' });
        return;
      }
      for (const c of n.children) add(c, c);
      return;
    }
    if (n.type === 'image') { out.push({ id, owner, region: regionOf(s, id, P, tol), style: clone(n.style), kind: 'image' }); return; }
    const st = n.style, stroked = st.stroke.type !== 'none' && st.strokeWidth > 0;
    if (n.type === 'text') {
      if (!outlines) return;
      const d = textOutlines(n as TextNode);
      const region = engine().normalize(flattenPath(d, tol, W).filter((r) => r.pts.length >= 3).map((r) => r.pts), 0);
      if (region.length) out.push({ id, owner, region, style: { ...clone(st), stroke: { type: 'none' } }, kind: 'outline' });
      return;
    }
    if (st.fill.type === 'none') {
      // A line or an unfilled outline: its stroke, as a shape with the stroke's paint.
      if (!outlines || !stroked) return;
      const d = nodeGeometry(s, id);
      if (!d) return;
      const k = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
      const local = strokeOutline(d, st, Math.min(0.1 / k, st.strokeWidth / 40));
      const region = engine().normalize(local.map((r) => r.map((p) => apply(W, p))), 0);
      const style: Style = { ...clone(st), fill: clone(st.stroke), stroke: { type: 'none' }, dash: [], markerStart: undefined, markerMid: undefined, markerEnd: undefined };
      if (region.length) out.push({ id, owner, region, style, kind: 'outline' });
      return;
    }
    const region = regionOf(s, id, P, tol);
    if (region.length) out.push({ id, owner, region, style: clone(st), kind: 'shape' });
  };
  for (const id of ids) add(id, id);
  return out;
}


export class ShapeBuilderTool implements Tool {
  id = 'builder' as const;
  cursor = 'crosshair';
  hint = 'Shape Builder: drag across pieces to merge · Shift: remove instead · Enter or ✓ applies · Esc cancels';
  readonly opts: BuilderOptions = { ...BUILDER_DEFAULTS };
  sources: Source[] = [];
  pieces: Piece[] = [];
  private undoStack: Piece[][] = [];
  private redoStack: Piece[][] = [];
  private hover = -1;
  private pointer: Vec | null = null;
  /** The gesture in progress. */
  private task: { remove: boolean; start: Vec; at: Vec; startPiece: number; touched: Set<number>; straight: boolean; last: Vec; moved: boolean } | null = null;
  private applying = false;
  private cancelled = false;
  private swatchIndex = -1;
  /** Device-space outlines of the pieces for the current view (see overlay). */
  private paths = new WeakMap<RingSet, Path2D>();
  private pathKey = '';
  /** Shift is down (merging and removing swap; the pointer's highlight turns red for removing). */
  private shiftHeld = false;
  private onKeys = (e: KeyboardEvent) => { const on = held('build.remove', e); if (on !== this.shiftHeld) { this.shiftHeld = on; this.ed.requestRender(); } };
  /** Called when the build starts / ends / changes (the control bar shows the buttons). */
  onChange: (() => void) | null = null;

  constructor(private ed: Editor) {}

  get active() { return this.sources.length > 0; }
  get hasChanges() { return this.undoStack.length > 0; }

  activate() {
    this.cancelled = false;
    if (typeof window !== 'undefined') { window.addEventListener('keydown', this.onKeys, true); window.addEventListener('keyup', this.onKeys, true); }
    this.build();
    this.onChange?.();
  }

  deactivate() {
    if (typeof window !== 'undefined') { window.removeEventListener('keydown', this.onKeys, true); window.removeEventListener('keyup', this.onKeys, true); }
    // Inkscape: leaving the tool applies what was built (Esc cancels instead).
    if (!this.applying && !this.cancelled && this.hasChanges) this.commit();
    this.reset();
    this.onChange?.();
  }

  private reset() {
    this.sources = []; this.pieces = []; this.undoStack = []; this.redoStack = []; this.hover = -1; this.task = null;
    this.ed.sceneSkip = null; this.ed.sceneOpacity = 1;
    this.ed.store.emit('change');
    this.ed.requestRender();
  }

  /** Read the selection again (after an option that changes the pieces, like the gap or outlines). */
  rebuild() {
    if (this.hasChanges) return false;
    this.build();
    this.onChange?.();
    return true;
  }

  // ───── collecting the sources ─────
  private collect(): Source[] { return collectSources(this.ed.store, byPaintOrder(this.ed.store, topLevelSelection(this.ed.store)), this.opts.outlines); }

  private build() {
    const ed = this.ed;
    this.reset();
    const sources = this.collect();
    if (!sources.length) {
      ed.status(ed.store.selection.length ? 'Shape Builder: the selection has no shapes, pictures, lines or text to build with' : 'Shape Builder: select the objects to build with first');
      return;
    }
    this.sources = sources;
    const e = engine(), shapes = sources.map((x) => x.region);
    // Every region where the shapes overlap, each with the topmost source over it.
    let frags: { rings: RingSet; top: number }[] = [];
    if (e.planarRegions) frags = e.planarRegions(shapes, 0.05);
    else {
      let all: RingSet = [];
      shapes.forEach((S, si) => {
        const next: { rings: RingSet; top: number }[] = [];
        for (const f of frags) {
          const inter = e.boolean('intersect', f.rings, 1, S, 1), diff = e.boolean('subtract', f.rings, 1, S, 1);
          if (inter.length) next.push({ rings: inter, top: si });
          if (diff.length) next.push({ rings: diff, top: f.top });
        }
        const rest = e.boolean('subtract', S, 1, all, 1);
        if (rest.length) next.push({ rings: rest, top: si });
        all = e.boolean('union', all, 1, S, 1);
        frags = next;
      });
      frags = frags.flatMap((f) => (e.splitComponents ?? splitComponents)(f.rings).map((rings) => ({ ...f, rings })));
    }
    frags = frags.filter((f) => Math.abs(f.rings.reduce((a, r) => a + polygonArea(r), 0)) > 0.05);
    // The areas the shapes enclose (Illustrator's regions between paths), with small gaps closed first.
    const g = Math.max(0, this.opts.gap);
    if (e.enclosedRegions) {
      // The Rust engine does it in one go (wasm-geometry `enclosed_regions`).
      for (const part of e.enclosedRegions(shapes, g, Math.max(0.5, g))) frags.push({ rings: part, top: this.nearestSource(part) });
    } else {
      let union: RingSet = [];
      for (const S of shapes) union = e.boolean('union', union, 1, S, 1);
      const closed = g > 0 ? e.offset(e.offset(union, 1, g / 2), 1, -g / 2) : union;
      for (const comp of splitComponents(closed)) for (const hole of comp.slice(1)) {
        let rings = e.normalize([hole], 1);
        if (g > 0) rings = e.boolean('subtract', rings, 1, union, 1);
        for (const part of splitComponents(rings)) {
          if (Math.abs(part.reduce((a, r) => a + polygonArea(r), 0)) <= Math.max(0.5, g)) continue;
          frags.push({ rings: part, top: this.nearestSource(part) });
        }
      }
    }
    // Pictures come first for the look (Inkscape): a piece over a picture is a piece of that picture.
    const images = sources.map((x, i) => (x.kind === 'image' ? i : -1)).filter((i) => i >= 0);
    this.pieces = frags.map((f) => {
      let img = -1;
      if (images.length) {
        const p = interiorPoint(f.rings);
        if (p) for (const i of images) if (pointInRings(p, sources[i].region)) img = i;
      }
      return { rings: f.rings, box: boxOf(f.rings), src: f.top, img, merged: false, removed: false };
    });
    // The originals are drawn as pieces now; the rest of the canvas fades.
    ed.sceneSkip = new Set(sources.map((x) => x.owner).concat(sources.map((x) => x.id)));
    ed.sceneOpacity = Math.max(0, Math.min(100, this.opts.canvasOpacity)) / 100;
    ed.status(`Shape Builder: ${this.pieces.length} pieces · drag to include · Shift: remove instead · the fill box is what the included pieces become · Enter applies · Esc cancels`);
    // The fill and stroke boxes now show the current style (what included pieces become), not the objects.
    ed.store.emit('change');
    ed.requestRender();
  }

  /** The source nearest to a region (an enclosed area takes the look of what surrounds it). */
  private nearestSource(rings: RingSet) {
    const p = rings[0]?.[0];
    if (!p) return -1;
    let best = -1, bd = Infinity;
    this.sources.forEach((src, i) => {
      // Sources whose box is already farther than the best edge can't be nearer.
      const b = boxOf(src.region), bx = Math.max(b.x0 - p.x, 0, p.x - b.x1), by = Math.max(b.y0 - p.y, 0, p.y - b.y1);
      if (Math.hypot(bx, by) > bd) return;
      for (const r of src.region) for (let k = 0, j = r.length - 1; k < r.length; j = k++) {
        const a = r[j], b = r[k], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
        const d = Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
        if (d <= bd) { bd = d; best = i; }
      }
    });
    return best;
  }

  // ───── gestures ─────
  pieceAt(p: Vec) {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const pc = this.pieces[i], b = pc.box;
      if (!pc.removed && p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 && pointInRings(p, pc.rings)) return i;
    }
    return -1;
  }
  private removing(shift: boolean) { return (this.opts.mode === 'remove') !== shift; }

  down(e: PointerInfo) {
    if (!this.pieces.length || e.button !== 0) return;
    const start = this.pieceAt(e.world);
    this.task = { remove: this.removing(held('build.remove', e)), start: e.world, at: e.world, last: e.world, startPiece: start, touched: new Set(start >= 0 ? [start] : []), straight: this.opts.straight, moved: false };
    this.ed.requestRender();
  }

  move(e: PointerInfo, dragging: boolean) {
    this.pointer = e.world;
    this.shiftHeld = held('build.remove', e);
    const i = this.pieceAt(e.world);
    if (i !== this.hover) this.hover = i;
    const t = this.task;
    if (t && dragging) {
      t.at = e.world;
      if (Math.hypot(e.screen.x - this.ed.viewport.toScreen(t.start).x, e.screen.y - this.ed.viewport.toScreen(t.start).y) > 3) t.moved = true;
      if (t.straight) {
        t.touched = new Set(this.pieces.map((pc, k) => (!pc.removed && segmentTouches(t.start, t.at, pc.rings, pc.box) ? k : -1)).filter((k) => k >= 0));
      } else {
        // Along the pointer's path (fast moves don't skip pieces).
        this.pieces.forEach((pc, k) => { if (!pc.removed && !t.touched.has(k) && segmentTouches(t.last, t.at, pc.rings, pc.box)) t.touched.add(k); });
        t.last = t.at;
      }
    }
    this.ed.requestRender();
  }

  up() {
    const t = this.task;
    this.task = null;
    if (!t) return;
    // Removing only touches pieces still there; a click on a removed piece brings it back.
    let touched = [...t.touched].filter((k) => k >= 0 && k < this.pieces.length);
    if (!touched.length) { this.ed.requestRender(); return; }
    const restoreOnly = !t.moved && touched.length === 1 && this.pieces[touched[0]].removed;
    this.snapshot();
    const next = this.pieces.slice();
    if (restoreOnly) { next[touched[0]] = { ...next[touched[0]], removed: false }; }
    else if (t.remove) {
      touched = touched.filter((k) => !next[k].removed);
      for (const k of touched) next[k] = { ...next[k], removed: true };
    } else {
      // Merge (a click keeps one piece as it is, and brings it back if it was removed).
      const list = touched.map((k) => next[k]);
      const e = engine();
      let rings: RingSet = [];
      for (const p of list) rings = e.boolean('union', rings, 1, p.rings, 1);
      const look = t.startPiece >= 0 && touched.includes(t.startPiece) ? next[t.startPiece] : list[list.length - 1];
      const img = look.img >= 0 ? look.img : list.find((p) => p.img >= 0)?.img ?? -1;
      const merged: Piece = { rings, box: boxOf(rings), src: look.src, img, merged: true, removed: false };
      const set = new Set(touched);
      const keep = next.filter((_, k) => !set.has(k));
      // The merged piece takes the place of the highest one it covers (so it hits first).
      keep.splice(Math.min(keep.length, Math.max(...touched) - touched.filter((k) => k < Math.max(...touched)).length), 0, merged);
      this.pieces = keep;
      this.afterChange();
      return;
    }
    this.pieces = next;
    this.afterChange();
  }

  private snapshot() { this.undoStack.push(this.pieces); this.redoStack = []; }
  private afterChange() {
    this.hover = this.pointer ? this.pieceAt(this.pointer) : -1;
    const left = this.pieces.filter((p) => !p.removed).length;
    this.ed.status(`Shape Builder: ${left} piece${left === 1 ? '' : 's'}${this.pieces.length - left ? ` (${this.pieces.length - left} removed)` : ''} · Enter applies · Ctrl+Z steps back`);
    this.ed.requestRender();
    this.onChange?.();
  }

  undo() {
    if (!this.active) return false;
    const prev = this.undoStack.pop();
    if (prev) { this.redoStack.push(this.pieces); this.pieces = prev; this.afterChange(); }
    else this.ed.status('Shape Builder: nothing to undo in this build (Esc cancels it)');
    return true;
  }
  redo() {
    if (!this.active) return false;
    const nx = this.redoStack.pop();
    if (nx) { this.undoStack.push(this.pieces); this.pieces = nx; this.afterChange(); }
    return true;
  }
  busy() { return !!this.task; }

  /** Delete the piece under the pointer. */
  private removeHovered() {
    if (this.hover < 0) return;
    this.snapshot();
    const next = this.pieces.slice();
    next[this.hover] = { ...next[this.hover], removed: true };
    this.pieces = next;
    this.afterChange();
  }

  /** ← / → with Fill from swatches: the current fill steps through the document's color swatches. */
  private stepSwatch(dir: 1 | -1) {
    const list = (this.ed.store.doc.swatches ?? []).filter((w) => w.paint.type === 'solid');
    if (!list.length) { this.ed.status('Shape Builder: the document has no color swatches'); return; }
    const cur = this.ed.currentStyle.fill;
    let i = this.swatchIndex >= 0 && this.swatchIndex < list.length && JSON.stringify(list[this.swatchIndex].paint) === JSON.stringify(cur) ? this.swatchIndex
      : list.findIndex((w) => cur.type === 'solid' && w.paint.type === 'solid' && w.paint.color.toLowerCase() === cur.color.toLowerCase());
    i = i < 0 ? (dir > 0 ? 0 : list.length - 1) : (i + dir + list.length) % list.length;
    this.swatchIndex = i;
    this.ed.currentStyle = { ...this.ed.currentStyle, fill: clone(list[i].paint) };
    this.ed.status(`Shape Builder: fill ${list[i].name}`);
    this.ed.hooks.toolOptionsChanged?.();
    this.ed.requestRender();
  }

  key(e: KeyboardEvent) {
    if (e.key === 'Enter') { if (this.task) { this.up(); } else this.apply(); return true; }
    if (e.key === 'Escape') { if (this.task) { this.task = null; this.ed.requestRender(); } else this.cancel(); return true; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.active) { this.removeHovered(); return true; }
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) { this.stepSwatch(e.key === 'ArrowRight' ? 1 : -1); return true; }
    if (e.key === 'Shift') { this.ed.requestRender(); return false; }
    return false;
  }

  /** Throw the build away (Esc, ✗). */
  cancel() {
    this.cancelled = true;
    this.reset();
    this.ed.setTool('select');
  }

  /** Make the pieces (Enter, ✓, or leaving the tool). */
  apply() {
    this.applying = true;
    try { this.commit(); } finally { this.applying = false; }
    this.ed.setTool('select');
  }

  private commit() {
    const ed = this.ed, s = ed.store;
    if (!this.pieces.length || !this.sources.length) return;
    const topSrc = this.sources[this.sources.length - 1].owner;
    const parent = s.get(topSrc)?.parent ?? s.insertionParent();
    let index = s.get(topSrc) ? indexInParent(s, topSrc) + 1 : s.childrenOf(parent).length;
    const P = s.worldMatrix(parent), toLocal = invert(P);
    const created: string[] = [];
    // Inkscape: once something was included, only the included pieces are built; the untouched ones are left out
    // (the "Keep untouched pieces" preference brings them along).
    const leaveOut = !this.opts.keepUntouched && this.pieces.some((p) => p.merged && !p.removed);
    let leftOut = 0;
    // The pieces keep the source shapes' own curves.
    const curves = worldCurves(s, this.sources.map((x) => x.id).filter((id) => s.get(id)));
    for (const pc of this.pieces) {
      if (pc.removed) continue;
      if (leaveOut && !pc.merged) { leftOut++; continue; }
      const pathOf = (r: RingSet) => transformPath(ringsToFittedPath(r, curves), toLocal);
      const src = this.sources[pc.src];
      let rings = pc.rings;
      if (pc.img >= 0) {
        // A piece over a picture, merged or not: a clip group with a copy of the picture, clipped to the piece (Inkscape).
        // A merged piece reaching past the picture's edge: the picture covers what it covers, the rest is a plain shape.
        const img = s.get(this.sources[pc.img].id) as ImageNode | undefined;
        const over = this.sources[pc.img].region, big = (r: RingSet) => Math.abs(r.reduce((a, q) => a + polygonArea(q), 0)) > 0.05;
        const inside = pc.merged ? engine().boolean('intersect', pc.rings, 1, over, 1) : pc.rings;
        const d = img && big(inside) ? pathOf(inside) : [];
        if (img && d.length) {
          const g = createNode({ type: 'group', name: `${img.name} piece` }) as Extract<VNode, { type: 'group' }>;
          g.clip = 'clip';
          s.insert(g, parent, index++);
          const copy = { ...clone(img), id: uid('n'), parent: null, transform: matrixToTransform(multiply(toLocal, s.worldMatrix(img.id)), img.transform.pivotX, img.transform.pivotY) } as ImageNode;
          s.insert(copy, g.id);
          const clip = createNode({ type: 'path', name: 'Clip', d: this.opts.clean ? cleanPathData(d).d : d });
          s.insert(clip, g.id);
          normalizePathOrigin(s, clip.id);
          created.push(g.id);
          if (!pc.merged) continue;
          rings = engine().boolean('subtract', pc.rings, 1, over, 1);
          if (!big(rings)) continue;
        }
      }
      const d0 = pathOf(rings), d = this.opts.clean ? cleanPathData(d0).d : d0;
      if (!d.length) continue;
      const style: Style = src && src.kind !== 'image' ? clone(src.style) : clone(ed.currentStyle);
      // Gradients are laid in the box they came from (the source shape's, or the current style's); the new piece
      // fits them to its own bounds when it is done (Editor.fitFresh), so none stays at the old size.
      const srcBox = src && src.kind !== 'image' ? localBounds(s, src.id) ?? DEFAULT_FIT_BOX : null;
      style.fitBox = srcBox ? { fill: srcBox, stroke: srcBox } : { ...(ed.currentBoxes ?? {}) };
      // Included pieces come out in the current fill; untouched ones (when kept) keep their own.
      if (pc.merged) { style.fill = clone(ed.currentStyle.fill); style.fitBox = { ...style.fitBox, fill: ed.currentBoxes?.fill ?? DEFAULT_FIT_BOX }; }
      style.fillRule = 'evenodd';
      const node = createNode({ type: 'path', name: 'Shape', d, style });
      s.insert(node, parent, index++);
      normalizePathOrigin(s, node.id);
      created.push(node.id);
    }
    if (!this.opts.keepOriginals) {
      const gone = new Set<string>();
      for (const src of this.sources) {
        if (gone.has(src.owner) || !s.get(src.owner)) continue;
        const up = s.get(src.owner)!.parent;
        s.remove(src.owner); gone.add(src.owner);
        // Groups left empty go too.
        let p = up;
        while (p) { const n = s.get(p); if (!n || n.type !== 'group' || n.children.length) break; const pp = n.parent; s.remove(p); p = pp; }
      }
    }
    let result = created;
    if (this.opts.group && created.length > 1) {
      const g = createNode({ type: 'group', name: 'Built shape' });
      s.insert(g, parent, s.childrenOf(parent).indexOf(created[0]));
      for (const id of created) s.move(id, g.id);
      centerPivot(s, g.id);
      result = [g.id];
    }
    s.emit('structure');
    s.setSelection(result.filter((id) => s.get(id)));
    s.commit('Shape Builder');
    this.undoStack = [];
    this.reset();
    if (leftOut) ed.status(`Shape Builder: ${created.length} shape${created.length === 1 ? '' : 's'} built · ${leftOut} untouched piece${leftOut === 1 ? '' : 's'} left out (Preferences › Editing › Shape Builder keeps them)`);
  }

  // ───── drawing ─────
  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr, vp = ed.viewport, s = ed.store;
    if (!this.pieces.length) return;
    const dev: Mat = [vp.zoom * k, 0, 0, vp.zoom * k, vp.panX * k, vp.panY * k];
    // Each piece's outline is built once per view (zoom and pan) and reused frame after frame while hovering.
    const vkey = dev.join();
    if (vkey !== this.pathKey) { this.pathKey = vkey; this.paths = new WeakMap(); }
    const path = (rings: RingSet) => {
      const hit = this.paths.get(rings);
      if (hit) return hit;
      const p = new Path2D();
      this.paths.set(rings, p);
      for (const r of rings) r.forEach((q, j) => { const x = q.x * dev[0] + dev[4], y = q.y * dev[3] + dev[5]; if (j) p.lineTo(x, y); else p.moveTo(x, y); });
      p.closePath();
      return p;
    };
    const drawSource = (i: number) => {
      const src = this.sources[i]; if (!src) return;
      try { ed.renderer.draw(ctx, multiply(dev, s.parentWorld(src.id)), [src.id], { hidden: new Set([src.id]) }); } catch { /* keep going */ }
    };
    const t = this.task, removingNow = t ? t.remove : this.removing(this.shiftHeld);
    const touched = t ? t.touched : new Set(this.hover >= 0 ? [this.hover] : []);
    // Untouched pieces show grayed out and see-through (Inkscape); included ones blue; removed ones not at all.
    // Pieces over a picture show the picture itself, 50 % see-through and cut to the piece (not a gray box), so it is easy to see
    // what each piece clips; an included one gets a light blue wash on top.
    this.pieces.forEach((pc) => {
      if (pc.removed) return;
      const p = path(pc.rings), src = this.sources[pc.src];
      if (pc.img >= 0) {
        ctx.save(); ctx.clip(p, 'evenodd'); ctx.globalAlpha = PICTURE_PIECE_ALPHA; drawSource(pc.img); ctx.restore();
        if (pc.merged) { ctx.fillStyle = 'rgba(45,140,235,.22)'; ctx.fill(p, 'evenodd'); }
        return;
      }
      ctx.fillStyle = pc.merged ? 'rgba(45,140,235,.55)' : grayCss(src && src.kind !== 'image' ? src.style.fill : undefined);
      ctx.fill(p, 'evenodd');
    });
    // Picked pieces turn blue (red when removing); the one under the pointer lighter; dashed outlines on every piece.
    this.pieces.forEach((pc, i) => {
      if (pc.removed) return;
      const p = path(pc.rings), picked = !!t && touched.has(i), hot = !t && touched.has(i);
      // Over a picture the highlight is lighter, so the picture stays readable.
      const soft = pc.img >= 0 ? 0.55 : 1;
      if (picked) { ctx.globalAlpha = soft; ctx.fillStyle = removingNow ? 'rgba(255,79,94,.7)' : 'rgba(45,140,235,.72)'; ctx.fill(p, 'evenodd'); ctx.globalAlpha = 1; }
      else if (hot) { ctx.globalAlpha = soft; ctx.fillStyle = removingNow ? 'rgba(255,79,94,.35)' : 'rgba(45,140,235,.35)'; ctx.fill(p, 'evenodd'); ctx.globalAlpha = 1; }
      const color = pc.merged && !picked && !hot ? '#2d8ceb' : picked || hot ? (removingNow ? COLORS.snap : '#2d8ceb') : 'rgba(235,235,235,.9)';
      // A dark line under the dashes keeps them readable on light and dark art alike.
      ctx.setLineDash([]); ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = (picked || hot ? 2.5 : 2) * k; ctx.stroke(p);
      ctx.setLineDash(pc.merged ? [6 * k, 3 * k] : [4 * k, 3 * k]);
      ctx.strokeStyle = color; ctx.lineWidth = (picked || hot ? 1.5 : 1) * k;
      ctx.stroke(p);
    });
    ctx.setLineDash([]);
    if (t?.straight) {
      const a = vp.toScreen(t.start), b = vp.toScreen(t.at);
      ctx.strokeStyle = t.remove ? COLORS.snap : COLORS.accent; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.moveTo(a.x * k, a.y * k); ctx.lineTo(b.x * k, b.y * k); ctx.stroke();
    }
    // The current fill and its neighbours by the pointer (Fill from swatches).
    if (this.opts.cursorSwatches && this.pointer && !t) {
      const list = (s.doc.swatches ?? []).filter((w) => w.paint.type === 'solid');
      const cur = ed.currentStyle.fill;
      let i = list.findIndex((w) => cur.type === 'solid' && w.paint.type === 'solid' && w.paint.color.toLowerCase() === cur.color.toLowerCase());
      if (this.swatchIndex >= 0 && this.swatchIndex < list.length && JSON.stringify(list[this.swatchIndex].paint) === JSON.stringify(cur)) i = this.swatchIndex;
      const chips = list.length ? [list[(i < 0 ? list.length - 1 : i - 1 + list.length) % list.length].paint, cur, list[(i < 0 ? 0 : i + 1) % list.length].paint] : [cur];
      const q = vp.toScreen(this.pointer), sz = 14 * k, gap = 3 * k;
      const x0 = q.x * k - (chips.length * sz + (chips.length - 1) * gap) / 2, y0 = q.y * k - 30 * k;
      chips.forEach((c, j) => {
        const x = x0 + j * (sz + gap), mid = chips.length === 3 ? j === 1 : true;
        ctx.fillStyle = paintCss(c); ctx.fillRect(x, y0, sz, sz);
        ctx.strokeStyle = mid ? '#ffffff' : 'rgba(0,0,0,.6)'; ctx.lineWidth = (mid ? 2 : 1) * k; ctx.strokeRect(x, y0, sz, sz);
      });
    }
  }
}

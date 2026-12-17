// Inkscape tools: Paint Bucket (U), Tweak (W), Spray (A) and Calligraphy (C). Their settings are in the control bar.
import { toolKey, held } from '../bindings';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Paint, PathData, SubPath, VNode } from '@forge/drawing/model/types';
import { apply, applyVec, invert, multiply, rotate, scale, translate, type Mat, type Vec } from '@forge/drawing/math/matrix';
import { createNode } from '@forge/drawing/model/factory';
import { byPaintOrder, cloneSubtree, indexInParent, normalizePathOrigin, ringsToFittedPath, topLevelSelection, bakeNode } from '@forge/drawing/commands';
import { regionOf, worldBounds } from '@forge/drawing/geometry/compute';
import type { Store } from '@forge/drawing/model/store';
import type { RingSet } from '@forge/drawing/geometry/boolean';
import { collectSources, pointInRings, splitComponents, type Source } from './shape-builder';
import { flattenPath, polygonArea } from '@forge/drawing/geometry/path';
import { CurveSource } from '@forge/drawing/geometry/curve-keep';
import { leafCurves } from '@forge/drawing/geometry/compute';
import { gridCell } from '@forge/drawing/grid';
import { shownGrid } from '../docgrid';
import { cleanPathData } from '../geometry/cleanup';
import { fitRing } from '@forge/drawing/geometry/fit';
import { engine } from '@forge/drawing/geometry/boolean';
import { COLORS } from './draw';

const center = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
/** Smooth falloff: 1 in the middle, 0 at the brush edge. */
const fall = (d: number, r: number) => (d >= r ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * d) / r));

function brushRing(ctx: CanvasRenderingContext2D, ed: Editor, p: Vec | null, r: number, color = COLORS.accent) {
  if (!p) return;
  const k = ed.dpr, q = ed.viewport.toScreen(p);
  ctx.beginPath(); ctx.arc(q.x * k, q.y * k, r * k, 0, Math.PI * 2);
  ctx.strokeStyle = color; ctx.lineWidth = 1.2 * k; ctx.setLineDash([4 * k, 3 * k]); ctx.stroke(); ctx.setLineDash([]);
}

/** World path data → a new path in the active layer. */
function addPath(ed: Editor, d: PathData, name: string, style: VNode['style']): string {
  const s = ed.store, parent = s.insertionParent();
  const inv = invert(s.worldMatrix(parent));
  const local = d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => { const p = apply(inv, a), i = apply(inv, { x: a.ix, y: a.iy }), o = apply(inv, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));
  const n = createNode({ type: 'path', name, d: local, style });
  s.insert(n, parent);
  normalizePathOrigin(s, n.id);
  return n.id;
}

// ───────────────────────── Paint Bucket ─────────────────────────

/** Where the Paint Bucket would fill: the exact area under a point, and the objects that make it. */
export interface BucketRegion { rings: RingSet; sources: Source[]; covering: number[]; /** The grid cell it was cut from, and whether it is that cell, uncut. */ cell?: PathData; whole?: boolean }

/**
 * The exact area around a point, traced the way the Shape Builder cuts its pieces (vector booleans, not pixels):
 *  • inside objects: what is seen there — the topmost object over the point, less the objects above it (an object
 *    nothing covers comes out whole, a duplicate of its shape);
 *  • in an empty spot the objects close around: that enclosed area (small gaps up to `gap` px closed first), less
 *    any object sitting inside it.
 * `null` when the point is in an open area (nothing closes around it).
 */
export function bucketRegion(s: Store, p: Vec, o: { gap: number; outlines: boolean; ids?: string[] }): BucketRegion | null {
  const e = engine();
  // Every visible, unlocked object (groups opened), bottom first; the bucket's own earlier fills too.
  const ids = o.ids ?? s.doc.root.filter((id) => { const L = s.get(id); return !!L && L.visible && !L.locked; }).flatMap((id) => s.childrenOf(id));
  const sources = collectSources(s, ids, o.outlines).filter((x) => x.region.length);
  if (!sources.length) return null;
  const inR = (src: Source) => pointInRings(p, src.region);
  const covering = sources.map((x, i) => (inR(x) ? i : -1)).filter((i) => i >= 0);
  const big = (r: RingSet) => Math.abs(r.reduce((a, q) => a + polygonArea(q), 0)) > 0.05;
  const pick = (r: RingSet) => (e.splitComponents ?? splitComponents)(r).find((c) => pointInRings(p, c)) ?? null;
  if (covering.length) {
    // What you see there: the topmost object over the point, less whatever lies above it. An object nothing covers is
    // copied whole; one partly hidden gives just its visible part (objects under it don't cut it).
    const top = covering[covering.length - 1];
    let rings: RingSet = sources[top].region;
    const box = boxOfRings(rings);
    for (let i = top + 1; i < sources.length; i++) {
      const b = boxOfRings(sources[i].region);
      if (b.x1 < box.x0 || b.x0 > box.x1 || b.y1 < box.y0 || b.y0 > box.y1) continue;
      rings = e.boolean('subtract', rings, 1, sources[i].region, 1);
      if (!rings.length) break;
    }
    const part = rings.length ? pick(rings) : null;
    return part && big(part) ? { rings: part, sources, covering: [top] } : null;
  }
  // An empty spot: the hole of the objects' union that holds it.
  let union: RingSet = [];
  for (const x of sources) union = e.boolean('union', union, 1, x.region, 1);
  const g = Math.max(0, o.gap);
  const closed = g > 0 ? e.offset(e.offset(union, 1, g / 2), 1, -g / 2) : union;
  for (const comp of splitComponents(closed)) {
    for (const hole of comp.slice(1)) {
      if (!pointInRings(p, [hole])) continue;
      let rings = e.normalize([hole], 1);
      // Objects inside the hole (islands) and, with gaps closed, the objects' own edges are taken out.
      rings = e.boolean('subtract', rings, 1, union, 1);
      const part = rings.length ? pick(rings) : null;
      if (part && big(part)) return { rings: part, sources, covering: [] };
    }
  }
  return null;
}
/** Where the bucket would fill one grid cell: the cell, less the objects in it, or the part of it inside the object under the point. */
export function bucketCell(s: Store, p: Vec, cell: PathData, flat: number): BucketRegion | null {
  const e = engine();
  const own = flattenPath(cell, flat).map((r) => r.pts), box = boxOfRings(own);
  const ids = s.doc.root.filter((id) => { const L = s.get(id); return !!L && L.visible && !L.locked; }).flatMap((id) => s.childrenOf(id))
    .filter((id) => { const b = worldBounds(s, id); return !!b && b.x < box.x1 && b.x + b.w > box.x0 && b.y < box.y1 && b.y + b.h > box.y0; });
  const sources = collectSources(s, ids, true).filter((x) => x.region.length);
  const top = sources.reduce((a, x, i) => (pointInRings(p, x.region) ? i : a), -1);
  let rings: RingSet = own;
  if (top >= 0) rings = e.boolean('intersect', own, 1, sources[top].region, 1);
  for (let i = top + 1; i < sources.length && rings.length; i++) rings = e.boolean('subtract', rings, 1, sources[i].region, 1);
  const part = rings.length ? (e.splitComponents ?? splitComponents)(rings).find((c) => pointInRings(p, c)) : null;
  if (!part) return null;
  const size = (r: RingSet) => Math.abs(r.reduce((a, q) => a + polygonArea(q), 0)), full = size(own), got = size(part);
  return got > full * 1e-6 ? { rings: part, sources, covering: top >= 0 ? [top] : [], cell, whole: Math.abs(full - got) < full * 1e-6 } : null;
}

function boxOfRings(rings: RingSet) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const q of r) { if (q.x < x0) x0 = q.x; if (q.y < y0) y0 = q.y; if (q.x > x1) x1 = q.x; if (q.y > y1) y1 = q.y; }
  return { x0, y0, x1, y1 };
}

/**
 * Paint Bucket, rebuilt on the Shape Builder's tracing: a click makes a brand-new shape of exactly the area under the
 * pointer — the piece where objects overlap, or the area they enclose — with the current fill and no stroke. Nothing
 * is rasterized, so the shape follows the objects' own curves at any zoom. The area under the pointer is outlined
 * before clicking. While the grid shows, an empty spot fills the grid cell there, and dragging on over more cells joins
 * them into one shape. Close gaps bridges small openings; Grow widens (or shrinks) the new shape; Clean up tidies its
 * nodes (Path › Clean Up Path).
 */
export class PaintBucketTool implements Tool {
  id = 'bucket' as const;
  cursor = 'crosshair';
  hint = 'Click inside an area (where objects overlap, or an area they enclose): a new shape of exactly that area in the current fill · With the grid on: click a cell, drag over more to join them · settings in the control bar';
  private hover: { key: string; at: Vec; r: BucketRegion | null } | null = null;
  private frame = 0;
  private pending: Vec | null = null;
  constructor(private ed: Editor) {}
  /** The cells dragged over so far (one shape when the button is let go), and the point the drag is at. */
  private painting: { parts: BucketRegion[]; at: Vec } | null = null;
  deactivate() { this.hover = null; this.painting = null; if (this.frame) cancelAnimationFrame(this.frame); this.frame = 0; }
  busy() { return !!this.painting; }

  private opts() { const o = this.ed.options; return { gap: Math.max(0, o.bucketGaps), outlines: true }; }
  private stateKey() { const o = this.ed.options, d = this.ed.store.doc; return `${this.ed.store.version}|${o.bucketGaps}|${o.bucketArea}|${d.grid?.show ? `${JSON.stringify(d.grid)}${this.ed.viewport.zoom}` : ''}`; }
  private regionAt(p: Vec): BucketRegion | null {
    const h = this.hover;
    if (h && h.key === this.stateKey() && (h.r ? pointInRings(p, h.r.rings) : h.at.x === p.x && h.at.y === p.y)) return h.r;
    const r = this.find(p);
    this.hover = { key: this.stateKey(), at: p, r };
    return r;
  }
  private find(p: Vec): BucketRegion | null {
    const ed = this.ed, s = ed.store, area = ed.options.bucketArea;
    const g = area === 'objects' ? null : shownGrid(s.doc, ed.viewport.zoom, ed.snapper.viewPx);
    if (!g) return bucketRegion(s, p, this.opts());
    const cell = () => { const c = gridCell(g, p); return c && bucketCell(s, p, c, 0.02 / ed.viewport.zoom); };
    if (area === 'cells') return cell();
    // On an object it is the object (as without a grid), anywhere else the cell.
    return ed.hit(p, true) ? bucketRegion(s, p, this.opts()) ?? cell() : cell();
  }

  move(e: PointerInfo, dragging: boolean) {
    const d = this.painting;
    if (dragging && d) {
      // Every cell on the way, however fast the pointer goes.
      const L = Math.hypot(e.world.x - d.at.x, e.world.y - d.at.y), n = Math.min(400, Math.ceil((L * this.ed.viewport.zoom) / 3));
      for (let i = 1; i <= n; i++) {
        const p = { x: d.at.x + ((e.world.x - d.at.x) * i) / n, y: d.at.y + ((e.world.y - d.at.y) * i) / n };
        if (d.parts.some((q) => pointInRings(p, q.rings))) continue;
        const r = this.find(p);
        if (r?.cell) d.parts.push(r);
      }
      d.at = e.world;
      this.ed.status(`Paint Bucket: ${d.parts.length} grid cell${d.parts.length > 1 ? 's' : ''}`);
      this.ed.requestRender();
      return;
    }
    this.pending = e.world;
    if (!this.frame) this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      const p = this.pending; if (!p) return;
      const before = this.hover?.r;
      this.regionAt(p);
      if (this.hover?.r !== before) this.ed.requestRender();
    });
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const r = this.regionAt(e.world);
    if (!r) { this.ed.status('Paint Bucket: nothing closes around that spot (try Close gaps, or click inside an object)'); return; }
    if (r.cell) this.painting = { parts: [r], at: e.world };
    else this.fill([r]);
  }
  up() { const d = this.painting; this.painting = null; if (d) this.fill(d.parts); }

  /** Make the shape of these areas (several: joined). */
  private fill(parts: BucketRegion[]) {
    const ed = this.ed, s = ed.store, r = parts[0], grow = ed.options.bucketGrow;
    let d: PathData;
    if (parts.length === 1 && r.whole && !grow) d = r.cell!;
    else {
      let rings = r.rings;
      for (const q of parts.slice(1)) rings = engine().boolean('union', rings, 1, q.rings, 1);
      // Round sides that two cells share don't meet to the last digit: the slivers left between them go.
      if (parts.length > 1) { const size = (q: RingSet) => Math.abs(q.reduce((a, x) => a + polygonArea(x), 0)), min = Math.min(...parts.map((q) => size(q.rings))) * 0.01; rings = rings.filter((q) => size([q]) > min); }
      if (grow) rings = engine().offset(rings, 1, grow);
      if (!rings.length) return;
      // The new shape keeps the curves of the objects (and of round grid cells) where its edges follow them.
      const ids = [...new Set(parts.flatMap((q) => q.sources.map((x) => x.id)))].filter((id) => s.get(id));
      d = ringsToFittedPath(rings, new CurveSource([...ids.flatMap((id) => leafCurves(s, id, s.parentWorld(id))), ...parts.flatMap((q) => (q.cell && q.cell[0].nodes.some((n) => n.ox !== n.x || n.oy !== n.y) ? [q.cell] : []))]));
      if (parts.length > 1) d = dropStraight(d);
    }
    if (!d.length) return;
    const st = ed.newStyle(false);
    st.stroke = { type: 'none' };
    st.fillRule = 'evenodd';
    // Over the topmost object it is cut from (so it shows); in an enclosed area, under the lowest object around it (so
    // their outlines stay on top); a grid cell on empty canvas goes on top like anything new.
    const near = r.covering.length ? r.sources[r.covering[r.covering.length - 1]] : r.cell ? null : r.sources.find((x) => x.region.some((q) => q.length)) ?? null;
    const anchor = near ? (s.get(near.owner) ? near.owner : near.id) : null;
    const parent = anchor ? s.get(anchor)?.parent ?? s.insertionParent() : s.insertionParent();
    const inv = invert(s.worldMatrix(parent));
    const local = d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => { const q = apply(inv, a), i = apply(inv, { x: a.ix, y: a.iy }), o = apply(inv, { x: a.ox, y: a.oy }); return { ...a, x: q.x, y: q.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));
    const n = createNode({ type: 'path', name: r.cell ? 'Grid fill' : 'Bucket fill', d: ed.options.bucketClean ? cleanPathData(local).d : local, style: st });
    const index = anchor && s.get(anchor) ? indexInParent(s, anchor) + (r.covering.length ? 1 : 0) : undefined;
    s.insert(n, parent, index);
    normalizePathOrigin(s, n.id);
    s.setSelection([n.id]);
    s.commit('Paint bucket');
    this.hover = null;
  }

  overlay(ctx: CanvasRenderingContext2D) {
    const parts = this.painting?.parts ?? [];
    const r = this.hover?.key === this.stateKey() ? this.hover.r : null;
    const rings = parts.length ? parts.flatMap((q) => q.rings) : r?.rings;
    if (!rings) return;
    const ed = this.ed, k = ed.dpr, vp = ed.viewport;
    const p = new Path2D();
    for (const ring of rings) ring.forEach((q, j) => { const x = (q.x * vp.zoom + vp.panX) * k, y = (q.y * vp.zoom + vp.panY) * k; if (j) p.lineTo(x, y); else p.moveTo(x, y); if (j === ring.length - 1) p.closePath(); });
    ctx.save();
    ctx.fillStyle = 'rgba(45,140,235,.28)'; ctx.fill(p, 'evenodd');
    ctx.strokeStyle = 'rgba(0,0,0,.45)'; ctx.lineWidth = 2.5 * k; ctx.stroke(p);
    ctx.setLineDash([5 * k, 3 * k]); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.5 * k; ctx.stroke(p);
    ctx.restore();
  }
}


/** Joined cells leave a node at every cell corner along a straight side: those go. */
function dropStraight(d: PathData): PathData {
  const line = (a: SubPath['nodes'][number], b: SubPath['nodes'][number]) => a.ox === a.x && a.oy === a.y && b.ix === b.x && b.iy === b.y;
  return d.map((sp) => {
    const n = sp.nodes.slice();
    for (let i = n.length - 1; i >= 0 && n.length > 3; i--) {
      const a = n[(i + n.length - 1) % n.length], b = n[i], c = n[(i + 1) % n.length], L = Math.hypot(c.x - a.x, c.y - a.y);
      if (line(a, b) && line(b, c) && L > 0 && Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / L < 1e-3) n.splice(i, 1);
    }
    return { ...sp, nodes: n };
  });
}

// ───────────────────────── Tweak ─────────────────────────

export type TweakMode = 'move' | 'inout' | 'scale' | 'rotate' | 'push' | 'shrink' | 'roughen' | 'paint' | 'jitter';
export const TWEAK_MODES: [TweakMode, string, string][] = [
  ['move', 'Move', 'Move objects along with the brush'], ['inout', 'Attract / repel', 'Pull objects toward the brush (Shift: push away)'],
  ['scale', 'Scale', 'Shrink objects (Shift: enlarge)'], ['rotate', 'Rotate', 'Turn objects clockwise (Shift: counterclockwise)'],
  ['push', 'Push', 'Push the parts of paths under the brush'], ['shrink', 'Shrink / grow', 'Thin paths under the brush (Shift: thicken)'],
  ['roughen', 'Roughen', 'Make path outlines rough'], ['paint', 'Paint', 'Paint objects with the current fill color'],
  ['jitter', 'Jitter colors', 'Randomize the colors of objects'],
];

/** Inkscape's Tweak tool: brush over the selected objects to move, scale, turn, reshape or recolor them. */
export class TweakTool implements Tool {
  id = 'tweak' as const;
  cursor = 'crosshair';
  hint = 'Brush over selected objects · mode, width and force in the control bar · Shift reverses · [ / ] width';
  private last: Vec | null = null;
  private at: Vec | null = null;
  private down0 = false;
  constructor(private ed: Editor) {}
  busy() { return this.down0; }
  private radius() { return this.ed.options.tweakWidth / this.ed.viewport.zoom; }
  key(e: KeyboardEvent) {
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) { const o = this.ed.options; o.tweakWidth = Math.max(4, Math.min(400, o.tweakWidth * (up ? 1.2 : 0.83))); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); return true; }
    return false;
  }
  down(e: PointerInfo) {
    if (!topLevelSelection(this.ed.store).length) { this.ed.status('Select the objects to tweak first'); return; }
    this.down0 = true; this.last = e.world;
  }
  move(e: PointerInfo, dragging: boolean) {
    this.at = e.world;
    this.ed.requestRender();
    if (!dragging || !this.down0 || !this.last) return;
    const d = { x: e.world.x - this.last.x, y: e.world.y - this.last.y };
    if (Math.hypot(d.x, d.y) * this.ed.viewport.zoom < 1.5) return;
    this.apply(e.world, d, held('tweak.reverse', e));
    this.last = e.world;
  }
  up() {
    if (!this.down0) return;
    this.down0 = false; this.last = null;
    this.ed.store.commit('Tweak');
  }
  overlay(ctx: CanvasRenderingContext2D) { brushRing(ctx, this.ed, this.at, this.ed.options.tweakWidth); }

  private apply(p: Vec, d: Vec, rev: boolean) {
    const ed = this.ed, s = ed.store, o = ed.options, R = this.radius(), F = o.tweakForce / 100;
    const mode = o.tweakMode;
    const ids = topLevelSelection(s);
    if (mode === 'push' || mode === 'shrink' || mode === 'roughen') {
      for (const id of this.leaves(ids)) this.reshape(id, p, d, R, F, mode, rev);
      s.emit('change');
      return;
    }
    for (const id of ids) {
      const b = worldBounds(s, id);
      if (!b) continue;
      const c = center(b), w = fall(Math.hypot(c.x - p.x, c.y - p.y), R + Math.max(b.w, b.h) / 2) * F;
      if (w <= 0) continue;
      let M: Mat | null = null;
      if (mode === 'move') M = translate(d.x * w, d.y * w);
      else if (mode === 'inout') { const v = { x: p.x - c.x, y: p.y - c.y }, L = Math.hypot(v.x, v.y) || 1, step = Math.min(L, R * 0.08) * w * (rev ? -1 : 1); M = translate((v.x / L) * step, (v.y / L) * step); }
      else if (mode === 'scale') { const f = 1 + (rev ? 1 : -1) * 0.04 * w; M = multiply(translate(c.x, c.y), multiply(scale(f, f), translate(-c.x, -c.y))); }
      else if (mode === 'rotate') M = multiply(translate(c.x, c.y), multiply(rotate((rev ? -1 : 1) * 6 * w), translate(-c.x, -c.y)));
      if (M) s.setWorldMatrix(id, multiply(M, s.worldMatrix(id)));
      if (mode === 'paint' || mode === 'jitter') this.recolor(id, w, mode);
    }
    s.emit('change');
  }

  /** Paths (and shapes, turned into paths the first time) inside the selection. */
  private leaves(ids: string[]): string[] {
    const s = this.ed.store, out: string[] = [];
    const walk = (id: string) => {
      const n = s.get(id);
      if (!n || n.locked) return;
      if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; }
      if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'star') bakeNode(s, id);
      if (s.get(id)?.type === 'path') out.push(id);
    };
    ids.forEach(walk);
    return out;
  }

  private reshape(id: string, p: Vec, d: Vec, R: number, F: number, mode: TweakMode, rev: boolean) {
    const s = this.ed.store, n = s.get(id) as Extract<VNode, { type: 'path' }>;
    const m = s.worldMatrix(id), inv = invert(m);
    let touched = false;
    const dd = n.d.map((sp) => {
      // Rough outward normal per node from its neighbors (for shrink / grow).
      const N = sp.nodes.length;
      return { closed: sp.closed, nodes: sp.nodes.map((a, i) => {
        const wp = apply(m, a), w = fall(Math.hypot(wp.x - p.x, wp.y - p.y), R) * F;
        if (w <= 0) return a;
        touched = true;
        let mv: Vec;
        if (mode === 'push') mv = { x: d.x * w, y: d.y * w };
        else if (mode === 'roughen') { const k = R * 0.12 * w; mv = { x: (Math.random() - 0.5) * k, y: (Math.random() - 0.5) * k }; }
        else {
          const prev = apply(m, sp.nodes[(i - 1 + N) % N]), next = apply(m, sp.nodes[(i + 1) % N]);
          const t = { x: next.x - prev.x, y: next.y - prev.y }, L = Math.hypot(t.x, t.y) || 1;
          const k = R * 0.05 * w * (rev ? 1 : -1);
          mv = { x: (t.y / L) * k, y: (-t.x / L) * k };
        }
        const lv = applyVec(inv, mv);
        return { ...a, x: a.x + lv.x, y: a.y + lv.y, ix: a.ix + lv.x, iy: a.iy + lv.y, ox: a.ox + lv.x, oy: a.oy + lv.y };
      }) };
    });
    if (touched) s.update(id, { d: dd } as Partial<VNode>, true);
  }

  private recolor(id: string, w: number, mode: TweakMode) {
    const s = this.ed.store;
    const target = this.ed.currentStyle.fill;
    const leaves: string[] = [];
    const walk = (x: string) => { const n = s.get(x); if (!n) return; if ('children' in n && n.type !== 'boolean') (n.children as string[]).forEach(walk); else leaves.push(x); };
    walk(id);
    for (const leaf of leaves) {
      const n = s.get(leaf)!;
      const f = (pt: Paint): Paint => {
        if (pt.type !== 'solid') return pt;
        if (mode === 'paint' && target.type === 'solid') return { ...pt, color: mix(pt.color, target.color, Math.min(1, w * 0.25)) };
        if (mode === 'jitter') return { ...pt, color: jitter(pt.color, w * 0.15) };
        return pt;
      };
      s.update(leaf, { style: { ...n.style, fill: f(n.style.fill) } }, true);
    }
  }
}

const hex2 = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const toHex = (r: number[]) => '#' + r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
function mix(a: string, b: string, t: number) { const A = hex2(a), B = hex2(b); return toHex(A.map((v, i) => v + (B[i] - v) * t)); }
function jitter(a: string, amt: number) { return toHex(hex2(a).map((v) => v + (Math.random() - 0.5) * 255 * amt)); }

// ───────────────────────── Spray ─────────────────────────

/** Inkscape's Spray tool: drag to spray copies (or clones, or one merged path) of the selection around the pointer. */
export class SprayTool implements Tool {
  id = 'spray' as const;
  cursor = 'crosshair';
  hint = 'Select objects, then drag to spray them · copies, clones or one path · settings in the control bar · [ / ] width';
  private at: Vec | null = null;
  private src: string[] = [];
  private made: string[] = [];
  private lastP: Vec | null = null;
  constructor(private ed: Editor) {}
  busy() { return this.src.length > 0; }
  key(e: KeyboardEvent) {
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) { const o = this.ed.options; o.sprayWidth = Math.max(4, Math.min(500, o.sprayWidth * (up ? 1.2 : 0.83))); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); return true; }
    return false;
  }
  down(e: PointerInfo) {
    const s = this.ed.store;
    this.src = byPaintOrder(s, topLevelSelection(s));
    if (!this.src.length) { this.ed.status('Select what to spray first'); return; }
    this.made = []; this.lastP = null;
    this.spray(e.world);
  }
  move(e: PointerInfo, dragging: boolean) {
    this.at = e.world;
    this.ed.requestRender();
    if (dragging && this.src.length) this.spray(e.world);
  }
  up() {
    const s = this.ed.store;
    if (!this.src.length) return;
    const src = this.src; this.src = [];
    if (this.ed.options.sprayMode === 'union' && this.made.length) {
      // One path: the sprayed copies merged into the first selected path.
      const all = [src[0], ...this.made];
      let acc = regionOf(s, all[0], s.parentWorld(all[0]));
      for (const id of all.slice(1)) acc = engine().boolean('union', acc, 1, regionOf(s, id, s.parentWorld(id)), 1);
      const base = s.get(src[0])!;
      const d: PathData = acc.map((ring) => fitRing(ring, true, 0.4 / this.ed.viewport.zoom, 60) as SubPath);
      const style = { ...base.style };
      for (const id of this.made) s.remove(id);
      s.remove(src[0]);
      const pid = addPath(this.ed, d, base.name, style);
      s.setSelection([pid]);
      s.commit('Spray');
      return;
    }
    s.setSelection(src);
    s.commit('Spray');
  }
  overlay(ctx: CanvasRenderingContext2D) { brushRing(ctx, this.ed, this.at, this.ed.options.sprayWidth); }

  private spray(p: Vec) {
    const ed = this.ed, s = ed.store, o = ed.options;
    const R = o.sprayWidth / ed.viewport.zoom;
    // Space the bursts by the pointer's travel so a slow drag doesn't pile everything up.
    if (this.lastP && Math.hypot(p.x - this.lastP.x, p.y - this.lastP.y) < R * 0.25) return;
    this.lastP = p;
    for (let n = 0; n < o.sprayAmount; n++) {
      const id = this.src[Math.floor(Math.random() * this.src.length)];
      const b = worldBounds(s, id);
      if (!b) continue;
      // Scatter 100 % = evenly over the brush, 0 % = all on the pointer.
      const a = Math.random() * Math.PI * 2, r = R * Math.sqrt(Math.random()) * (o.sprayScatter / 100);
      const to = { x: p.x + Math.cos(a) * r, y: p.y + Math.sin(a) * r }, c = center(b);
      const rot = (Math.random() - 0.5) * 2 * 180 * (o.sprayRotate / 100);
      const sc = 1 + (Math.random() - 0.5) * 2 * (o.sprayScale / 100);
      const M = multiply(translate(to.x, to.y), multiply(rotate(rot), multiply(scale(sc, sc), translate(-c.x, -c.y))));
      const src = s.get(id)!;
      let nid: string;
      if (o.sprayMode === 'clone') {
        const cl = createNode({ type: 'clone', ref: id, name: `${src.name} (clone)` } as never) as VNode;
        cl.transform = { ...src.transform };
        s.insert(cl, src.parent, indexInParent(s, id) + 1);
        nid = cl.id;
      } else nid = cloneSubtree(s, id, src.parent, indexInParent(s, id) + 1);
      s.setWorldMatrix(nid, multiply(M, s.worldMatrix(id)));
      this.made.push(nid);
    }
    s.emit('change');
  }
}

// ───────────────────────── Calligraphy ─────────────────────────

/**
 * Inkscape's Calligraphy tool: a nib that leaves a filled stroke. Width is in screen pixels; thinning makes fast strokes
 * thinner (negative: thicker); fixation 100 keeps the nib at its angle, 0 keeps it across the stroke; caps round the
 * ends; mass makes the pen lag behind and smooth the line; tremor shakes it.
 */
export class CalligraphyTool implements Tool {
  id = 'calligraphy' as const;
  cursor = 'crosshair';
  hint = 'Drag to draw calligraphic strokes · width, thinning, angle, fixation, caps, mass in the control bar · [ / ] width';
  private pts: { p: Vec; w: number; a: number }[] = [];
  private pen: Vec | null = null;
  private vel: Vec = { x: 0, y: 0 };
  private t = 0;
  private at: Vec | null = null;
  constructor(private ed: Editor) {}
  busy() { return this.pts.length > 0; }
  key(e: KeyboardEvent) {
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) { const o = this.ed.options; o.calliWidth = Math.max(1, Math.min(200, o.calliWidth * (up ? 1.2 : 0.83))); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); return true; }
    return false;
  }
  down(e: PointerInfo) { this.pen = e.world; this.vel = { x: 0, y: 0 }; this.t = performance.now(); this.pts = []; this.add(e.world); }
  move(e: PointerInfo, dragging: boolean) {
    this.at = e.world;
    if (!dragging || !this.pen) { this.ed.requestRender(); return; }
    this.add(e.world);
    this.ed.requestRender();
  }
  private add(target: Vec) {
    const o = this.ed.options, z = this.ed.viewport.zoom;
    const now = performance.now(), dt = Math.max(1, now - this.t); this.t = now;
    // Mass: the pen follows the pointer like a weight on a spring.
    const mass = o.calliMass / 100, k = 1 - mass * 0.92;
    const pen = this.pen!;
    const np = { x: pen.x + (target.x - pen.x) * k, y: pen.y + (target.y - pen.y) * k };
    if (o.calliTremor) { const tr = (o.calliTremor / 100) * (o.calliWidth / z) * 0.4; np.x += (Math.random() - 0.5) * tr; np.y += (Math.random() - 0.5) * tr; }
    this.vel = { x: (np.x - pen.x) / dt, y: (np.y - pen.y) / dt };
    this.pen = np;
    const speed = Math.hypot(this.vel.x, this.vel.y) * z; // screen px per ms
    const width = Math.max(0.02, (o.calliWidth / z) * (1 - (o.calliThinning / 100) * Math.min(1, speed / 3)));
    // Nib angle: fixed (fixation 100) … across the stroke (fixation 0).
    const dir = this.pts.length ? Math.atan2(np.y - this.pts[this.pts.length - 1].p.y, np.x - this.pts[this.pts.length - 1].p.x) : 0;
    const fixed = (-o.calliAngle * Math.PI) / 180, across = dir + Math.PI / 2, f = o.calliFixation / 100;
    const a = Math.atan2(f * Math.sin(fixed) + (1 - f) * Math.sin(across), f * Math.cos(fixed) + (1 - f) * Math.cos(across));
    const last = this.pts[this.pts.length - 1];
    if (last && Math.hypot(np.x - last.p.x, np.y - last.p.y) * z < 1) return;
    this.pts.push({ p: np, w: width, a });
  }
  /** The outline: one side out, the other back, with optional round caps. */
  private outline(): Vec[] {
    const o = this.ed.options, P = this.pts;
    const side = (q: (typeof P)[number], s: number) => ({ x: q.p.x + Math.cos(q.a) * (q.w / 2) * s, y: q.p.y + Math.sin(q.a) * (q.w / 2) * s });
    const L = P.map((q) => side(q, 1)), Rr = P.map((q) => side(q, -1)).reverse();
    // Round caps: from one side of the nib to the other around the end, bulging by Caps %.
    const cap = (q: (typeof P)[number], fwd: Vec, t0: number, t1: number) => {
      const out: Vec[] = [], u = { x: Math.cos(q.a), y: Math.sin(q.a) }, rr = q.w / 2, rnd = o.calliCaps / 100;
      for (let i = 1; i < 8; i++) { const t = t0 + ((t1 - t0) * i) / 8; out.push({ x: q.p.x + u.x * Math.cos(t) * rr + fwd.x * Math.sin(t) * rr * rnd, y: q.p.y + u.y * Math.cos(t) * rr + fwd.y * Math.sin(t) * rr * rnd }); }
      return out;
    };
    const unit = (a: Vec, b: Vec) => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; };
    const first = P[0], lastQ = P[P.length - 1];
    const fEnd = unit(P[P.length - 2].p, lastQ.p), fStart = unit(P[1].p, first.p);
    return [...L, ...(o.calliCaps ? cap(lastQ, fEnd, 0, Math.PI) : []), ...Rr, ...(o.calliCaps ? cap(first, fStart, Math.PI, 0) : [])];
  }
  up() {
    const pts = this.pts;
    if (pts.length < 2) { this.pts = []; this.pen = null; return; }
    const ring = this.outline();
    this.pts = []; this.pen = null;
    const z = this.ed.viewport.zoom;
    const sp = fitRing(ring, true, 0.6 / z, 60);
    const st = this.ed.newStyle(false);
    const ink = this.ed.currentStyle.stroke;
    st.fill = ink.type === 'none' ? { type: 'solid', color: '#000000', alpha: 1 } : ink;
    st.stroke = { type: 'none' };
    st.fillRule = 'nonzero';
    const id = addPath(this.ed, [sp], 'Calligraphy', st);
    this.ed.store.setSelection([id]);
    this.ed.store.commit('Calligraphy');
  }
  overlay(ctx: CanvasRenderingContext2D) {
    const ed = this.ed, k = ed.dpr;
    if (this.pts.length > 1) {
      ctx.beginPath();
      this.outline().forEach((p, i) => { const q = ed.viewport.toScreen(p); i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k); });
      ctx.closePath();
      const ink = ed.currentStyle.stroke;
      ctx.fillStyle = ink.type === 'solid' ? ink.color : '#000';
      ctx.fill();
      return;
    }
    // The nib, so you can see its width and angle.
    if (!this.at) return;
    const o = ed.options, q = ed.viewport.toScreen(this.at), a = (-o.calliAngle * Math.PI) / 180, r = o.calliWidth / 2;
    ctx.beginPath(); ctx.moveTo((q.x - Math.cos(a) * r) * k, (q.y - Math.sin(a) * r) * k); ctx.lineTo((q.x + Math.cos(a) * r) * k, (q.y + Math.sin(a) * r) * k);
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 2 * k; ctx.stroke();
  }
}

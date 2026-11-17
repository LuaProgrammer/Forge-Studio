import { about, apply, invert, multiply, rotate, scale, type Mat, type Transform, type Vec } from '../math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { PathNode } from '../model/types';
import { selectionBounds, nodeGeometry } from '../geometry/compute';
import { autoSmooth, clonePath, nearestOnPath, retract, splitSegment } from '../geometry/path';
import { bakeNode, breakAt, cloneSubtree, editableAnchors, indexInParent, normalizeScale, topLevelSelection } from '../commands';
import { bufferPolyline, cutRegionFrom, transformDestructive } from '../pathfinder';
import { COLORS, fmt, rotationCenter as drawPivot } from './draw';
import type { DirectTool } from './direct-tool';
import { akey } from './direct-tool';
import { pointInRings } from './shape-builder';

// ───────────────────────── Rotate / Reflect / Scale / Shear ─────────────────────────

type TKind = 'rotate' | 'reflect' | 'scale' | 'shear';

/**
 * Illustrator's transform tools: click to set the origin, drag anywhere to transform around it.
 * Alt+click opens the exact-value dialog; holding Alt while releasing a drag transforms a copy.
 * Shift constrains (45° / uniform). Shear and non-uniform scale of rotated objects bake into paths.
 */
export class TransformTool implements Tool {
  cursor = 'crosshair';
  hint: string;
  private origin: Vec | null = null;
  private drag: { start: Vec; w0: Map<string, Mat>; t0: Map<string, Transform>; M: Mat; live: boolean; baked?: boolean } | null = null;
  constructor(private ed: Editor, public id: TKind) {
    const what = { rotate: 'rotate', reflect: 'reflect across an axis through the origin', scale: 'scale', shear: 'shear' }[id];
    this.hint = `Click: set the origin · Drag: ${what} · Shift: constrain · Alt+click: exact values · Alt on release: transform a copy`;
  }
  activate() { this.origin = null; }
  busy() { return !!this.drag; }
  private defaultOrigin(): Vec | null {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (ids.length === 1) { const n = s.get(ids[0])!; return apply(s.worldMatrix(ids[0]), { x: n.transform.pivotX, y: n.transform.pivotY }); }
    const b = selectionBounds(s, ids);
    return this.ed.selectionPivot ?? (b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null);
  }
  get o() { return this.origin ?? this.defaultOrigin(); }
  down(e: PointerInfo) {
    const s = this.ed.store, ids = topLevelSelection(s);
    if (!ids.length) { const hit = this.ed.hit(e.world); if (hit) s.setSelection([hit]); return; }
    if (e.alt && e.clicks >= 1 && !this.drag) { this.origin = e.world; this.ed.hooks.numericTransform?.(this.id, e.world); return; }
    this.drag = { start: e.world, w0: new Map(ids.map((id) => [id, s.worldMatrix(id)])), t0: new Map(ids.map((id) => [id, { ...s.get(id)!.transform }])), M: [1, 0, 0, 1, 0, 0], live: true };
  }
  private matrix(start: Vec, cur: Vec, shift: boolean): { M: Mat; live: boolean; text: string } {
    const o = this.o!;
    switch (this.id) {
      case 'rotate': {
        let a = (Math.atan2(cur.y - o.y, cur.x - o.x) - Math.atan2(start.y - o.y, start.x - o.x)) * 180 / Math.PI;
        if (shift) a = Math.round(a / 45) * 45;
        return { M: about(rotate(a), o), live: true, text: `${fmt(-a)}°` };
      }
      case 'reflect': {
        let a = Math.atan2(cur.y - o.y, cur.x - o.x);
        if (shift) a = Math.round(a / (Math.PI / 4)) * (Math.PI / 4);
        const c = Math.cos(2 * a), sn = Math.sin(2 * a);
        return { M: about([c, sn, sn, -c, 0, 0], o), live: true, text: `axis ${fmt((-a * 180) / Math.PI)}°` };
      }
      case 'scale': {
        const sx0 = start.x - o.x, sy0 = start.y - o.y;
        let fx = Math.abs(sx0) > 1e-6 ? (cur.x - o.x) / sx0 : 1, fy = Math.abs(sy0) > 1e-6 ? (cur.y - o.y) / sy0 : 1;
        if (shift) { const f = Math.abs(fx) > Math.abs(fy) ? fx : fy; fx = fy = f; }
        const uniform = Math.abs(fx - fy) < 1e-9;
        const anyRot = [...this.drag!.t0.values()].some((t) => Math.abs(t.rotation % 90) > 1e-6);
        return { M: about(scale(fx, fy), o), live: uniform || !anyRot, text: `${fmt(fx * 100)}% × ${fmt(fy * 100)}%` };
      }
      case 'shear': {
        const dx = cur.x - start.x, dy = cur.y - start.y;
        const horiz = Math.abs(dx) >= Math.abs(dy);
        const den = horiz ? start.y - o.y : start.x - o.x;
        let k = Math.abs(den) > 1e-6 ? (horiz ? dx : dy) / den : 0;
        if (shift) k = Math.tan(Math.round(Math.atan(k) / (Math.PI / 12)) * (Math.PI / 12));
        const M: Mat = horiz ? [1, 0, k, 1, 0, 0] : [1, k, 0, 1, 0, 0];
        return { M: about(M, o), live: false, text: `${horiz ? 'horizontal' : 'vertical'} ${fmt((Math.atan(k) * 180) / Math.PI)}°` };
      }
    }
  }
  move(e: PointerInfo, dragging: boolean) {
    if (!dragging || !this.drag) { this.ed.requestRender(); return; }
    const s = this.ed.store;
    const { M, live, text } = this.matrix(this.drag.start, e.world, e.shift);
    this.drag.M = M; this.drag.live = live;
    // Always live (Inkscape): skew and uneven scales of rotated objects are applied for real on every move, from the
    // state the gesture started in.
    if (live && !this.drag.baked) for (const [id, w] of this.drag.w0) { s.update(id, { transform: this.drag.t0.get(id)! }, true); s.setWorldMatrix(id, multiply(M, w)); }
    else { s.revert(); this.drag.baked = true; applyWorld(this.ed, [...this.drag.w0.keys()], M, false); }
    s.emit('change');
    this.ed.status(text);
  }
  up(e: PointerInfo) {
    const d = this.drag; this.drag = null;
    if (!d) return;
    const s = this.ed.store;
    if (Math.hypot(e.world.x - d.start.x, e.world.y - d.start.y) * this.ed.viewport.zoom < 3) {
      if (d.baked) s.revert();
      else for (const [id, t] of d.t0) s.update(id, { transform: t }, true);
      this.origin = e.world; this.ed.requestRender(); return;
    }
    if (d.baked) s.revert();
    else for (const [id, t] of d.t0) s.update(id, { transform: t }, true);
    let ids = [...d.w0.keys()];
    if (e.alt) ids = ids.map((id) => cloneSubtree(s, id, s.get(id)!.parent, indexInParent(s, id) + 1));
    applyWorld(this.ed, ids, d.M, d.live);
    this.ed.lastTransform = d.M;
    for (const id of ids) normalizeScale(s, id);
    s.setSelection(ids);
    s.commit(this.id[0].toUpperCase() + this.id.slice(1) + (e.alt ? ' copy' : ''));
  }
  key(e: KeyboardEvent) { if (e.key === 'Escape' && this.drag) { const s = this.ed.store; if (this.drag.baked) s.revert(); else for (const [id, t] of this.drag.t0) s.update(id, { transform: t }, true); this.drag = null; s.emit('change'); return true; } return false; }
  overlay(ctx: CanvasRenderingContext2D) {
    const o = this.o, k = this.ed.dpr, vp = this.ed.viewport;
    if (!o) return;
    const q = vp.toScreen(o);
    drawPivot(ctx, { x: q.x * k, y: q.y * k }, k);
    const d = this.drag;
    if (d && this.id === 'reflect') {
      const a = Math.atan2(d.M[1], d.M[0]) / 2;
      ctx.setLineDash([5 * k, 4 * k]); ctx.strokeStyle = COLORS.snap;
      ctx.beginPath(); ctx.moveTo((q.x - Math.cos(a) * 2000) * k, (q.y - Math.sin(a) * 2000) * k); ctx.lineTo((q.x + Math.cos(a) * 2000) * k, (q.y + Math.sin(a) * 2000) * k); ctx.stroke(); ctx.setLineDash([]);
    }
  }
}

/** Apply a world matrix: skew-free transforms stay live; others bake into paths. */
export function applyWorld(ed: Editor, ids: string[], M: Mat, liveOk: boolean) {
  const s = ed.store;
  const skewFree = Math.abs(M[0] * M[2] + M[1] * M[3]) < 1e-9 && Math.abs(Math.hypot(M[0], M[1]) - Math.hypot(M[2], M[3])) < 1e-9;
  if (liveOk || skewFree) for (const id of ids) s.setWorldMatrix(id, multiply(M, s.worldMatrix(id)));
  else transformDestructive(s, ids, M);
  s.emit('change');
}

/** Matrix for the numeric transform dialog. */
export function numericMatrix(kind: TKind, origin: Vec, v: { angle?: number; sx?: number; sy?: number; axis?: 'h' | 'v' | number; shear?: number; shearAxis?: 'h' | 'v' }): Mat {
  switch (kind) {
    case 'rotate': return about(rotate(-(v.angle ?? 0)), origin);
    case 'scale': return about(scale((v.sx ?? 100) / 100, (v.sy ?? v.sx ?? 100) / 100), origin);
    case 'reflect': {
      const a = v.axis === 'h' ? 0 : v.axis === 'v' ? Math.PI / 2 : ((-(v.axis as number) || 0) * Math.PI) / 180;
      const c = Math.cos(2 * a), sn = Math.sin(2 * a);
      return about([c, sn, sn, -c, 0, 0], origin);
    }
    case 'shear': {
      const k = Math.tan(((v.shear ?? 0) * Math.PI) / 180);
      return about(v.shearAxis === 'v' ? [1, k, 0, 1, 0, 0] : [1, 0, -k, 1, 0, 0], origin);
    }
  }
}

// ───────────────────────── anchor tools ─────────────────────────

/** Path under the cursor (any visible vector shape), with the nearest segment. */
function pathAt(ed: Editor, e: PointerInfo, preferSelected = true) {
  const s = ed.store;
  const cands = preferSelected ? [...s.selection, ...(ed.hitLeaf(e.world) ? [ed.hitLeaf(e.world)!] : [])] : [ed.hitLeaf(e.world)].filter(Boolean) as string[];
  let best: { id: string; sub: number; seg: number; t: number; dist: number } | null = null;
  for (const id of new Set(cands)) {
    const t = s.get(id)?.type;
    if (!(t === 'path' || t === 'rect' || t === 'ellipse' || t === 'star')) continue;
    const g = editableAnchors(s, id); if (!g) continue;
    const m = s.worldMatrix(id), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const near = nearestOnPath(g, apply(invert(m), e.world));
    if (near && near.dist * k * ed.viewport.zoom <= 7 && (!best || near.dist * k < best.dist)) best = { id, sub: near.sub, seg: near.seg, t: near.t, dist: near.dist * k };
  }
  return best;
}
function anchorAt(ed: Editor, e: PointerInfo) {
  const s = ed.store;
  const ids = new Set([...s.selection, ...(ed.hitLeaf(e.world) ? [ed.hitLeaf(e.world)!] : [])]);
  for (const id of ids) {
    const g = editableAnchors(s, id); if (!g) continue;
    const m = s.worldMatrix(id);
    for (let si = 0; si < g.length; si++) for (let i = 0; i < g[si].nodes.length; i++) {
      const p = ed.viewport.toScreen(apply(m, g[si].nodes[i]));
      if (Math.hypot(p.x - e.screen.x, p.y - e.screen.y) <= 7) return { id, sub: si, i };
    }
  }
  return null;
}
const ensurePath = (ed: Editor, id: string) => { if (ed.store.get(id)?.type !== 'path') bakeNode(ed.store, id); return ed.store.get<PathNode>(id)!; };

function drawAnchors(ed: Editor, ctx: CanvasRenderingContext2D) {
  const k = ed.dpr, s = ed.store;
  for (const id of s.selection) {
    const g = editableAnchors(s, id); if (!g) continue;
    const m = s.worldMatrix(id);
    ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k;
    ed.renderer.outline(ctx, id, [ed.viewport.zoom * k, 0, 0, ed.viewport.zoom * k, ed.viewport.panX * k, ed.viewport.panY * k]); ctx.stroke();
    for (const sp of g) for (const a of sp.nodes) { const p = ed.viewport.toScreen(apply(m, a)); ctx.fillStyle = '#fff'; ctx.fillRect(p.x * k - 3 * k, p.y * k - 3 * k, 6 * k, 6 * k); ctx.strokeRect(p.x * k - 3 * k, p.y * k - 3 * k, 6 * k, 6 * k); }
  }
}

export class AddAnchorTool implements Tool {
  id = 'addAnchor' as const; cursor = 'copy'; hint = 'Click a path segment to add an anchor point';
  constructor(private ed: Editor) {}
  down(e: PointerInfo) {
    const hit = pathAt(this.ed, e); if (!hit) return;
    const p = ensurePath(this.ed, hit.id), nd = clonePath(p.d);
    splitSegment(nd[hit.sub], hit.seg, hit.t);
    p.d = nd; this.ed.store.changed(hit.id); this.ed.store.setSelection([hit.id]); this.ed.store.commit('Add anchor');
  }
  overlay(ctx: CanvasRenderingContext2D) { drawAnchors(this.ed, ctx); }
}

export class DeleteAnchorTool implements Tool {
  id = 'deleteAnchor' as const; cursor = 'not-allowed'; hint = 'Click an anchor point to remove it (the path stays joined)';
  constructor(private ed: Editor) {}
  down(e: PointerInfo) {
    const a = anchorAt(this.ed, e); if (!a) return;
    const p = ensurePath(this.ed, a.id), nd = clonePath(p.d);
    nd[a.sub].nodes.splice(a.i, 1);
    p.d = nd.filter((sp) => sp.nodes.length >= 2);
    if (!p.d.length) this.ed.store.remove(a.id); else this.ed.store.changed(a.id);
    this.ed.store.commit('Delete anchor');
  }
  overlay(ctx: CanvasRenderingContext2D) { drawAnchors(this.ed, ctx); }
}

/** Anchor Point tool (Illustrator Shift+C): click = corner, drag from an anchor = pull symmetric handles. */
export class ConvertAnchorTool implements Tool {
  id = 'convertAnchor' as const; cursor = 'default'; hint = 'Click an anchor: make it a corner · Drag from an anchor: pull out smooth handles';
  private drag: { id: string; sub: number; i: number; moved: boolean } | null = null;
  constructor(private ed: Editor) {}
  down(e: PointerInfo) { const a = anchorAt(this.ed, e); if (a) { ensurePath(this.ed, a.id); this.drag = { ...a, moved: false }; } }
  move(e: PointerInfo, dragging: boolean) {
    const d = this.drag; if (!dragging || !d) return;
    const p = this.ed.store.get<PathNode>(d.id)!, a = p.d[d.sub].nodes[d.i];
    const q = apply(invert(this.ed.store.worldMatrix(d.id)), e.world);
    a.ox = q.x; a.oy = q.y; a.ix = 2 * a.x - q.x; a.iy = 2 * a.y - q.y; a.smooth = true; d.moved = true;
    this.ed.store.changed(d.id);
  }
  up() {
    const d = this.drag; this.drag = null; if (!d) return;
    if (!d.moved) { const p = this.ed.store.get<PathNode>(d.id)!; const sp = p.d[d.sub]; const a = sp.nodes[d.i]; if (a.smooth || a.ix !== a.x || a.ox !== a.x) retract(a); else autoSmooth(sp, d.i); this.ed.store.changed(d.id); }
    this.ed.store.commit('Convert anchor');
  }
  overlay(ctx: CanvasRenderingContext2D) { drawAnchors(this.ed, ctx); }
}

/** Lasso: draw around anchor points to select them, then edit with the Node tool. */
export class LassoTool implements Tool {
  id = 'lasso' as const; cursor = 'crosshair'; hint = 'Draw around anchor points to select them (Shift adds)';
  private pts: Vec[] = [];
  constructor(private ed: Editor) {}
  down(e: PointerInfo) { this.pts = [e.world]; }
  move(e: PointerInfo, dragging: boolean) { if (dragging && this.pts.length) { this.pts.push(e.world); this.ed.requestRender(); } }
  up(e: PointerInfo) {
    const poly = this.pts; this.pts = [];
    if (poly.length < 3) return;
    const s = this.ed.store, direct = this.ed.tools.get('direct') as DirectTool;
    const keys = new Set<string>(e.shift ? direct.sel : []);
    const ids = new Set<string>(e.shift ? s.selection : []);
    for (const id of this.ed.selectableNodes().flatMap((x) => [x, ...s.descendants(x)])) {
      const g = editableAnchors(s, id); if (!g) continue;
      const m = s.worldMatrix(id);
      g.forEach((sp, si) => sp.nodes.forEach((a, i) => { if (pointInRings(apply(m, a), [poly])) { keys.add(akey(id, si, i)); ids.add(id); } }));
    }
    s.setSelection([...ids]);
    this.ed.setTool('direct');
    direct.sel = keys;
    this.ed.requestRender();
  }
  overlay(ctx: CanvasRenderingContext2D) {
    if (this.pts.length < 2) return;
    const k = this.ed.dpr;
    ctx.beginPath(); this.pts.forEach((p, i) => { const q = this.ed.viewport.toScreen(p); i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k); });
    ctx.closePath(); ctx.setLineDash([4 * k, 3 * k]); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(76,141,255,.08)'; ctx.fill();
  }
}

// ───────────────────────── Scissors / Knife / Eraser ─────────────────────────

/** Scissors (Illustrator C): click a path to split it there. */
export class ScissorsTool implements Tool {
  id = 'scissors' as const; cursor = 'crosshair'; hint = 'Click a path (on an anchor or a segment) to cut it there';
  constructor(private ed: Editor) {}
  down(e: PointerInfo) {
    const s = this.ed.store;
    const a = anchorAt(this.ed, e);
    if (a) { ensurePath(this.ed, a.id); if (breakAt(s, a.id, a.sub, a.i)) { s.setSelection([a.id]); s.commit('Cut path'); } return; }
    const hit = pathAt(this.ed, e, false); if (!hit) return;
    const p = ensurePath(this.ed, hit.id);
    splitSegment(p.d[hit.sub], hit.seg, hit.t);
    breakAt(s, hit.id, hit.sub, hit.seg + 1);
    s.setSelection([hit.id]);
    s.commit('Cut path');
  }
  overlay(ctx: CanvasRenderingContext2D) { drawAnchors(this.ed, ctx); }
}

abstract class StrokeCutTool implements Tool {
  abstract id: 'knife' | 'eraser';
  cursor = 'crosshair';
  abstract hint: string;
  protected pts: Vec[] = [];
  constructor(protected ed: Editor) {}
  busy() { return this.pts.length > 0; }
  down(e: PointerInfo) { this.pts = [e.world]; }
  move(e: PointerInfo, dragging: boolean) { if (dragging && this.pts.length) { const l = this.pts[this.pts.length - 1]; if (Math.hypot(e.world.x - l.x, e.world.y - l.y) * this.ed.viewport.zoom > 2) { this.pts.push(e.world); this.ed.requestRender(); } } }
  abstract radius(): number;
  up() {
    const pts = this.pts; this.pts = [];
    if (pts.length < 2) return;
    const s = this.ed.store;
    const region = bufferPolyline(pts, this.radius());
    // Selected objects only, or everything unlocked under the stroke when nothing is selected.
    let ids = topLevelSelection(s);
    if (!ids.length) {
      const hits = new Set<string>();
      for (const p of pts) { const h = this.ed.hitLeaf(p); if (h) hits.add(this.ed.selectable(h, true)); }
      ids = [...hits];
    }
    ids = ids.filter((id) => { const t = s.get(id)?.type; return t && t !== 'text' && t !== 'image' && t !== 'layer'; });
    if (!ids.length) return;
    // Groups are cut leaf by leaf.
    const leaves: string[] = [];
    const walk = (id: string) => { const n = s.get(id)!; if (n.type === 'group') n.children.forEach(walk); else leaves.push(id); };
    ids.forEach(walk);
    cutRegionFrom(s, leaves.filter((id) => nodeGeometry(s, id)), region, this.id === 'knife' ? 'Knife' : 'Erase');
  }
  overlay(ctx: CanvasRenderingContext2D) {
    if (this.pts.length < 2) return;
    const k = this.ed.dpr;
    ctx.beginPath(); this.pts.forEach((p, i) => { const q = this.ed.viewport.toScreen(p); i ? ctx.lineTo(q.x * k, q.y * k) : ctx.moveTo(q.x * k, q.y * k); });
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = this.id === 'eraser' ? 'rgba(255,79,94,.45)' : COLORS.snap;
    ctx.lineWidth = Math.max(1, this.radius() * 2 * this.ed.viewport.zoom) * k;
    ctx.stroke(); ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  }
}

export class KnifeTool extends StrokeCutTool {
  id = 'knife' as const;
  hint = 'Drag across shapes to slice them into pieces (selected shapes only, or everything under the cut)';
  radius() { return 0.35 / this.ed.viewport.zoom; }
}
export class EraserTool extends StrokeCutTool {
  id = 'eraser' as const;
  hint = 'Drag to erase from shapes · [ / ] change the size';
  radius() { return this.ed.options.eraserSize / 2 / this.ed.viewport.zoom; }
  key(e: KeyboardEvent) {
    if (e.key === '[' || e.key === ']') { this.ed.options.eraserSize = Math.max(1, Math.min(400, this.ed.options.eraserSize * (e.key === ']' ? 1.25 : 0.8))); this.ed.hooks.toolOptionsChanged?.(); return true; }
    return false;
  }
  override overlay(ctx: CanvasRenderingContext2D) { super.overlay(ctx); }
}


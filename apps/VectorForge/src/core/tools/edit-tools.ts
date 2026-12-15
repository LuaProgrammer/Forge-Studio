import { held, toolKey } from '../bindings';
import { about, apply, invert, multiply, rotate, scale, type Mat, type Vec } from '@forge/drawing/math/matrix';
import type { Editor, PointerInfo, Tool } from '../editor';
import type { PathNode } from '@forge/drawing/model/types';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { nearestOnPath, splitSegment } from '@forge/drawing/geometry/path';
import { bakeNode, breakAt, editableAnchors, topLevelSelection } from '@forge/drawing/commands';
import { bufferPolyline, cutRegionFrom } from '../pathfinder';
import { scaleNodes } from '../scale';
import { COLORS } from './draw';
import type { DirectTool } from './direct-tool';
import { akey } from './direct-tool';
import { pointInRings } from './shape-builder';

// ───────────────────────── exact transforms (Object › Transform, the Transform panel) ─────────────────────────

type TKind = 'rotate' | 'reflect' | 'scale' | 'shear';

export function applyWorld(ed: Editor, ids: string[], M: Mat, liveOk: boolean) {
  const s = ed.store;
  const skewFree = Math.abs(M[0] * M[2] + M[1] * M[3]) < 1e-9 && Math.abs(Math.hypot(M[0], M[1]) - Math.hypot(M[2], M[3])) < 1e-9;
  const rigid = skewFree && Math.abs(Math.hypot(M[0], M[1]) - 1) < 1e-9;
  if (liveOk || rigid) for (const id of ids) s.setWorldMatrix(id, multiply(M, s.worldMatrix(id)));
  else scaleNodes(s, ids, M, { stroke: ed.options.scaleStroke, corners: ed.options.scaleCorners });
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
    const keys = new Set<string>(held('sel.add', e) ? direct.sel : []);
    const ids = new Set<string>(held('sel.add', e) ? s.selection : []);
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
    const up = toolKey('brush.larger', e);
    if (up || toolKey('brush.smaller', e)) { this.ed.options.eraserSize = Math.max(1, Math.min(400, this.ed.options.eraserSize * (up ? 1.25 : 0.8))); this.ed.hooks.toolOptionsChanged?.(); return true; }
    return false;
  }
  override overlay(ctx: CanvasRenderingContext2D) { super.overlay(ctx); }
}


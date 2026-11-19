// Perspective Grid (Illustrator's, two-point): a left wall, a right wall and a floor that go back to two vanishing
// points on the horizon. The grid is kept in the document (`doc.perspective`).
//
// Each plane is a projective map (homography) from flat plane coordinates (u along the ground away from the corner,
// v up, in document units at the corner) to the page. A point u along a wall lands at w = u / (u + d) of the way from
// the corner to its vanishing point, d being the corner's distance to it: one unit near the corner is one unit on the
// page, and things shrink properly as they go back.
//
// The tool: drag the handles (vanishing points move sideways and, dragged up or down, the horizon; the ground handle
// moves the corner; the top handle sets the height), pick the plane with 1 · 2 · 3 (left, floor, right) or the
// control bar, drag on the grid to draw a rectangle on the plane, or drag a selected object onto the grid to put it
// there (its outline is mapped onto the plane).
import type { Editor, PointerInfo, Tool } from '../editor';
import type { Anchor, PathData, VNode } from '../model/types';
import { apply, invert, type Vec } from '../math/matrix';
import { createNode } from '../model/factory';
import { bakeNode, normalizePathOrigin, topLevelSelection } from '../commands';
import { nodeGeometry, selectionBounds } from '../geometry/compute';
import { splitSegment } from '../geometry/path';
import { COLORS } from './draw';

import type { PerspectiveGrid, PerspectivePlane as Plane } from '../model/types';
export type { PerspectiveGrid, Plane };

/** A grid that fits a page of this size: horizon at 40 %, vanishing points just outside the page. */
export function defaultGrid(w: number, h: number): PerspectiveGrid {
  return { visible: true, horizon: h * 0.4, left: -w * 0.35, right: w * 1.35, originX: w / 2, ground: h * 0.85, height: h * 0.35, cell: Math.max(4, Math.round(Math.min(w, h) / 16)), extent: Math.max(w, h) * 1.2, plane: 'left' };
}

type H3 = number[]; // 3 × 3, row major
const mul = (m: H3, x: number, y: number): Vec => { const w = m[6] * x + m[7] * y + m[8]; return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w }; };
/** Homography taking the four `src` points to `dst` (Gaussian elimination on the 8 × 8 system). */
export function homography(src: Vec[], dst: Vec[]): H3 {
  const A: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i], { x: X, y: Y } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y, X]);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y, Y]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c] || 1e-12;
    for (let k = c; k < 9; k++) A[c][k] /= d;
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c]; for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k]; }
  }
  return [A[0][8], A[1][8], A[2][8], A[3][8], A[4][8], A[5][8], A[6][8], A[7][8], 1];
}
export function invert3(m: H3): H3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C || 1e-12;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, -(a * f - c * d) / det, C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

/** Where wall coordinate u (ground distance from the corner) lands, as a fraction toward the vanishing point. */
const wallW = (u: number, d: number) => u / (u + d);
function lineX(a: Vec, b: Vec, c: Vec, d: Vec): Vec {
  const den = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x) || 1e-12;
  const t = ((a.x - c.x) * (c.y - d.y) - (a.y - c.y) * (c.x - d.x)) / den;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

/** The plane's map: plane (u, v) → page, and its inverse. */
export function planeMap(g: PerspectiveGrid, plane: Plane): { to: (u: number, v: number) => Vec; from: (p: Vec) => Vec } {
  const B = { x: g.originX, y: g.ground }, VL = { x: g.left, y: g.horizon }, VR = { x: g.right, y: g.horizon };
  const dL = Math.max(1, Math.hypot(VL.x - B.x, VL.y - B.y)), dR = Math.max(1, Math.hypot(VR.x - B.x, VR.y - B.y));
  const along = (V: Vec, d: number, u: number, v: number): Vec => {
    const w = wallW(u, d), top = { x: B.x, y: B.y - g.height };
    const gx = B.x + (V.x - B.x) * w, gy = B.y + (V.y - B.y) * w, ty = top.y + (V.y - top.y) * w;
    return { x: gx, y: gy + (ty - gy) * (v / (g.height || 1)) };
  };
  let exact: (u: number, v: number) => Vec;
  if (plane === 'left') exact = (u, v) => along(VL, dL, u, v);
  else if (plane === 'right') exact = (u, v) => along(VR, dR, u, v);
  else exact = (a, b) => lineX(VR, along(VL, dL, a, 0), VL, along(VR, dR, b, 0));
  // The map is projective: fit the homography through four points and use it both ways.
  const S = g.extent, src = [{ x: 0, y: 0 }, { x: S, y: 0 }, { x: S, y: S }, { x: 0, y: S }];
  const Hm = homography(src, src.map((p) => exact(p.x, p.y))), Hi = invert3(Hm);
  return { to: (u, v) => mul(Hm, u, v), from: (p) => mul(Hi, p.x, p.y) };
}

/** Map world path data onto a plane: the flat drawing's (x, y) become plane coordinates from `at` (bottom left). */
export function mapOntoPlane(g: PerspectiveGrid, plane: Plane, d: PathData, flat: { x: number; y: number; w: number; h: number }, at: Vec): PathData {
  const P = planeMap(g, plane);
  // Plane coordinates of a flat point: x runs away from the corner (to the left on the left wall), y goes up.
  const uv = (p: Vec): [number, number] => {
    const dx = p.x - flat.x, dy = flat.y + flat.h - p.y;
    if (plane === 'left') return [at.x + (flat.w - dx), at.y + dy];
    if (plane === 'right') return [at.x + dx, at.y + dy];
    return [at.x + dy, at.y + dx];
  };
  const m = (p: Vec) => { const [u, v] = uv(p); return P.to(u, v); };
  // Subdivide first: a curve's handles only follow the plane approximately.
  return d.map((sp) => {
    const c = { closed: sp.closed, nodes: sp.nodes.map((a) => ({ ...a })) };
    const segs = sp.closed ? c.nodes.length : c.nodes.length - 1;
    for (let i = segs - 1; i >= 0; i--) { splitSegment(c, i, 0.5); }
    return { closed: c.closed, nodes: c.nodes.map((a): Anchor => { const p = m(a), i = m({ x: a.ix, y: a.iy }), o = m({ x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) };
  });
}

type Handle = 'left' | 'right' | 'ground' | 'height' | 'extentL' | 'extentR';

export class PerspectiveTool implements Tool {
  id = 'perspective' as const;
  cursor = 'crosshair';
  hint = '1 · 2 · 3: left wall, floor, right wall · drag the handles to shape the grid · drag on the grid: rectangle on the plane · drag a selected object onto the grid to put it there';
  private drag: { kind: 'handle'; h: Handle; g0: PerspectiveGrid; start: Vec } | { kind: 'rect'; a: Vec; b: Vec } | { kind: 'place'; start: Vec; at: Vec } | null = null;
  constructor(private ed: Editor) {}
  busy() { return !!this.drag; }

  grid(): PerspectiveGrid {
    const d = this.ed.store.doc;
    if (!d.perspective) d.perspective = defaultGrid(d.width, d.height);
    return d.perspective;
  }
  setPlane(p: Plane) { this.grid().plane = p; this.ed.store.emit('change'); this.ed.hooks.toolOptionsChanged?.(); this.ed.requestRender(); }
  activate() { this.grid(); this.ed.requestRender(); }

  private handles(): [Handle, Vec][] {
    const g = this.grid(), L = planeMap(g, 'left'), R = planeMap(g, 'right');
    return [['left', { x: g.left, y: g.horizon }], ['right', { x: g.right, y: g.horizon }], ['ground', { x: g.originX, y: g.ground }], ['height', { x: g.originX, y: g.ground - g.height }],
      ['extentL', L.to(g.extent, 0)], ['extentR', R.to(g.extent, 0)]];
  }
  private hitHandle(screen: Vec): Handle | null {
    for (const [h, p] of this.handles()) { const q = this.ed.viewport.toScreen(p); if (Math.hypot(q.x - screen.x, q.y - screen.y) <= 8) return h; }
    return null;
  }
  /** Plane coordinates of a page point on the active plane (null when it is beyond the horizon). */
  private onPlane(w: Vec): Vec | null {
    const g = this.grid();
    if (g.plane === 'floor' && w.y <= g.horizon) return null;
    const q = planeMap(g, g.plane).from(w);
    return Number.isFinite(q.x) && Number.isFinite(q.y) ? { x: Math.max(0, q.x), y: Math.max(0, q.y) } : null;
  }

  key(e: KeyboardEvent) {
    if (e.ctrlKey || e.altKey || e.metaKey) return false;
    const p: Plane | null = e.key === '1' ? 'left' : e.key === '2' ? 'floor' : e.key === '3' ? 'right' : null;
    if (p) { this.setPlane(p); this.ed.status(`Active plane: ${p === 'floor' ? 'floor' : `${p} wall`}`); return true; }
    return false;
  }

  down(e: PointerInfo) {
    if (e.button !== 0) return;
    const s = this.ed.store, h = this.hitHandle(e.screen);
    if (h) { this.drag = { kind: 'handle', h, g0: { ...this.grid() }, start: e.world }; return; }
    const hit = this.ed.hit(e.world);
    if (hit && topLevelSelection(s).includes(hit)) { this.drag = { kind: 'place', start: e.world, at: e.world }; return; }
    if (this.onPlane(e.world)) { this.drag = { kind: 'rect', a: e.world, b: e.world }; return; }
    if (hit) s.setSelection([hit]);
  }
  move(e: PointerInfo, dragging: boolean) {
    const ed = this.ed, d = this.drag;
    if (!dragging || !d) { ed.setCursor(this.hitHandle(e.screen) ? 'pointer' : 'crosshair'); return; }
    if (d.kind === 'rect') { d.b = e.world; ed.requestRender(); return; }
    if (d.kind === 'place') { d.at = e.world; ed.requestRender(); return; }
    const g = this.grid(), g0 = d.g0, dx = e.world.x - d.start.x, dy = e.world.y - d.start.y;
    switch (d.h) {
      case 'left': g.left = Math.min(g0.left + dx, g.originX - 10); g.horizon = Math.min(g0.horizon + dy, g.ground - 10); break;
      case 'right': g.right = Math.max(g0.right + dx, g.originX + 10); g.horizon = Math.min(g0.horizon + dy, g.ground - 10); break;
      case 'ground': g.originX = Math.max(g.left + 10, Math.min(g.right - 10, g0.originX + dx)); g.ground = Math.max(g.horizon + 10, g0.ground + dy); break;
      case 'height': g.height = Math.max(4, g0.height - dy); break;
      case 'extentL': case 'extentR': { const P = planeMap(g0, d.h === 'extentL' ? 'left' : 'right'), q = P.from(e.world); if (Number.isFinite(q.x)) g.extent = Math.max(g.cell * 2, q.x); break; }
    }
    ed.store.emit('change');
    ed.requestRender();
  }
  up() {
    const d = this.drag; this.drag = null;
    if (!d) return;
    const s = this.ed.store, g = this.grid();
    if (d.kind === 'handle') { s.commit('Perspective grid'); return; }
    if (d.kind === 'rect') {
      const a = this.onPlane(d.a), b = this.onPlane(d.b);
      if (!a || !b || Math.abs(a.x - b.x) < 0.5 || Math.abs(a.y - b.y) < 0.5) { this.ed.requestRender(); return; }
      const P = planeMap(g, g.plane);
      const pts = [P.to(a.x, a.y), P.to(b.x, a.y), P.to(b.x, b.y), P.to(a.x, b.y)];
      const parent = s.insertionParent(), inv = invert(s.worldMatrix(parent));
      const n = createNode({ type: 'path', name: 'Perspective rectangle', d: [{ closed: true, nodes: pts.map((p) => { const q = apply(inv, p); return { x: q.x, y: q.y, ix: q.x, iy: q.y, ox: q.x, oy: q.y }; }) }], style: this.ed.newStyle() });
      s.insert(n, parent); normalizePathOrigin(s, n.id); s.setSelection([n.id]); s.commit('Perspective rectangle');
      return;
    }
    // Put the selection on the plane where it was dropped (its bottom left lands there).
    const at = this.onPlane(d.at);
    const ids = topLevelSelection(s), flat = selectionBounds(s, ids);
    if (!at || !flat) { this.ed.status('Drop it on the grid (below the horizon for the floor)'); this.ed.requestRender(); return; }
    const leaves: string[] = [];
    const walk = (id: string) => { const n = s.get(id); if (!n || s.isLocked(id)) return; if (n.type === 'group' || n.type === 'layer') { n.children.forEach(walk); return; } leaves.push(id); };
    ids.forEach(walk);
    let skipped = 0;
    for (const id of leaves) {
      const n = s.get(id)!;
      if (n.type === 'text' || n.type === 'image' || n.type === 'clone') { skipped++; continue; }
      if (n.type !== 'path') bakeNode(s, id);
      const m = s.worldMatrix(id), geo = nodeGeometry(s, id);
      if (!geo) continue;
      const world = geo.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => { const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) }));
      const mapped = mapOntoPlane(g, g.plane, world, flat, at), inv = invert(m);
      s.update(id, { d: mapped.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map(({ r: _r, cs: _c, ...a }) => { const p = apply(inv, a), i = apply(inv, { x: a.ix, y: a.iy }), o = apply(inv, { x: a.ox, y: a.oy }); return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y }; }) })) } as Partial<VNode>, true);
      normalizePathOrigin(s, id);
    }
    s.emit('change');
    s.commit('Attach to perspective');
    if (skipped) this.ed.status(`${skipped} text, image or clone object${skipped > 1 ? 's' : ''} can't go on the plane (convert to paths first)`);
  }

  overlay(ctx: CanvasRenderingContext2D) {
    drawPerspectiveGrid(this.ed, ctx, this.grid(), true);
    const d = this.drag, ed = this.ed, k = ed.dpr, g = this.grid();
    if (d?.kind === 'rect') {
      const a = this.onPlane(d.a), b = this.onPlane(d.b);
      if (a && b) {
        const P = planeMap(g, g.plane), pts = [P.to(a.x, a.y), P.to(b.x, a.y), P.to(b.x, b.y), P.to(a.x, b.y)].map((p) => ed.viewport.toScreen(p));
        ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p.x * k, p.y * k) : ctx.moveTo(p.x * k, p.y * k))); ctx.closePath();
        ctx.fillStyle = 'rgba(76,141,255,.18)'; ctx.fill(); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = k; ctx.stroke();
      }
    }
    if (d?.kind === 'place') { const q = ed.viewport.toScreen(d.at); ctx.beginPath(); ctx.arc(q.x * k, q.y * k, 5 * k, 0, Math.PI * 2); ctx.strokeStyle = COLORS.accent; ctx.lineWidth = 1.5 * k; ctx.stroke(); }
  }
}

const PLANE_COLORS: Record<Plane, string> = { left: '64,128,255', floor: '64,200,120', right: '255,120,64' };

/** Draw the grid: the three planes' lines (the active one stronger), the horizon and, when editing, the handles. */
export function drawPerspectiveGrid(ed: Editor, ctx: CanvasRenderingContext2D, g: PerspectiveGrid, handles: boolean) {
  const k = ed.dpr, S = (p: Vec) => { const q = ed.viewport.toScreen(p); return [q.x * k, q.y * k] as const; };
  ctx.save();
  ctx.lineWidth = k;
  const line = (a: Vec, b: Vec) => { ctx.moveTo(...S(a)); ctx.lineTo(...S(b)); };
  const n = Math.max(1, Math.min(200, Math.floor(g.extent / g.cell)));
  for (const plane of ['floor', 'left', 'right'] as Plane[]) {
    const P = planeMap(g, plane), on = plane === g.plane;
    ctx.strokeStyle = `rgba(${PLANE_COLORS[plane]},${on ? 0.75 : 0.3})`;
    ctx.beginPath();
    const vMax = plane === 'floor' ? g.extent : g.height, nv = Math.max(1, Math.round(vMax / g.cell));
    for (let i = 0; i <= n; i++) { const u = (i / n) * g.extent; line(P.to(u, 0), P.to(u, vMax)); }
    for (let j = 0; j <= nv; j++) { const v = (j / nv) * vMax; line(P.to(0, v), P.to(g.extent, v)); }
    ctx.stroke();
  }
  // Horizon
  ctx.strokeStyle = 'rgba(255,79,94,.8)'; ctx.setLineDash([6 * k, 4 * k]);
  ctx.beginPath(); const vis = ed.viewport.visibleWorld(); line({ x: vis.x, y: g.horizon }, { x: vis.x + vis.w, y: g.horizon }); ctx.stroke(); ctx.setLineDash([]);
  if (handles) {
    const dot = (p: Vec, r: number, fill: string) => { const [x, y] = S(p); ctx.beginPath(); ctx.arc(x, y, r * k, 0, Math.PI * 2); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = '#ffffff'; ctx.stroke(); };
    const L = planeMap(g, 'left'), R = planeMap(g, 'right');
    dot({ x: g.left, y: g.horizon }, 5.5, 'rgb(64,128,255)'); dot({ x: g.right, y: g.horizon }, 5.5, 'rgb(255,120,64)');
    dot({ x: g.originX, y: g.ground }, 5, COLORS.accent); dot({ x: g.originX, y: g.ground - g.height }, 4, COLORS.accent);
    dot(L.to(g.extent, 0), 3.5, 'rgb(64,128,255)'); dot(R.to(g.extent, 0), 3.5, 'rgb(255,120,64)');
  }
  ctx.restore();
}

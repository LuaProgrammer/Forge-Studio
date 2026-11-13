// Snapping (one switch for everything: the magnet in the top bar, Shift+Tab). Screen coordinates go in and come out
// moved onto the nearest mesh vertex or wireframe edge (3D view) or UV island border / corner (2D view) when one is
// within S.snap.px pixels. Brush starts and line ends, path points and decals all go through snapScreen, so they
// snap the same way; a small marker shows where.
import * as THREE from 'three';
import { S } from '../core/state';
import { view, modelMesh } from '../core/core';
import { M } from '../core/model';
import { raycastAt, worldPerPixel } from './stroke';

export interface Snapped { x: number; y: number; snapped: boolean; kind?: 'vertex' | 'edge' | 'border' | 'corner' }
/** The 2D view's mapping (set by the viewport, which owns it). */
export const snap2D = { rect: () => null as DOMRect | null, toUV: (_x: number, _y: number) => null as { u: number; v: number; z: number } | null, toScreen: (_u: number, _v: number) => null as { x: number; y: number } | null };

// ---------------------------------------------------------------- marker
let dot: HTMLElement | null = null;
function showDot(x: number, y: number, kind: string) {
  if (!dot) { dot = document.createElement('div'); dot.className = 'snapdot'; document.body.appendChild(dot); }
  dot.hidden = false; dot.dataset.kind = kind; dot.style.left = x + 'px'; dot.style.top = y + 'px';
}
export function hideSnapDot() { if (dot) dot.hidden = true; showGuides([]); }

// ---------------------------------------------------------------- path points and alignment guides (vector snapping)
/** Set by the viewport while the Path tool is on: the points other paths (and this one) have, and the index of the
 *  point being dragged in the path being edited (it must not snap to itself). */
export const snapHooks = { points: (): THREE.Vector3[] => [], on: () => false, lines: (): { pts: THREE.Vector3[]; closed: boolean }[] => [] };
let guideSvg: SVGSVGElement | null = null;
function showGuides(lines: [number, number, number, number][]) {
  if (!guideSvg) { if (!lines.length) return; guideSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); guideSvg.setAttribute('class', 'snap-guides'); document.body.appendChild(guideSvg); }
  guideSvg.innerHTML = lines.map(([a, b, c, d]) => `<line x1="${a}" y1="${b}" x2="${c}" y2="${d}"/>`).join('');
}
/** Another path point within reach wins; else the cursor lines up with points across or down (guides). */
function snapToPoints(x: number, y: number): Snapped & { guides?: [number, number, number, number][] } | null {
  if (!snapHooks.on()) return null;
  const r = view.rect3D(); const px = S.snap.px; const pts = snapHooks.points();
  const scr = pts.map((p) => toScreen(p, r)).filter((s) => s[2]);
  let best: [number, number] | null = null, bd = px;
  for (const [sx, sy] of scr) { const d = Math.hypot(sx - x, sy - y); if (d < bd) { bd = d; best = [sx, sy]; } }
  if (best) return { x: best[0], y: best[1], snapped: true, kind: 'vertex' };
  // the slice guide (Path tool › Slice): onto its line
  let lb: [number, number] | null = null, ld = px;
  for (const L of snapHooks.lines()) {
    const S2 = L.pts.map((p) => toScreen(p, r)); const m = S2.length; const last = L.closed ? m : m - 1;
    for (let i = 0; i < last; i++) {
      const a = S2[i], b = S2[(i + 1) % m]; if (!a[2] || !b[2]) continue;
      const dx = b[0] - a[0], dy = b[1] - a[1]; const l2 = dx * dx + dy * dy || 1; const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2));
      const qx = a[0] + dx * t, qy = a[1] + dy * t; const d = Math.hypot(qx - x, qy - y); if (d < ld) { ld = d; lb = [qx, qy]; }
    }
  }
  if (lb) return { x: lb[0], y: lb[1], snapped: true, kind: 'edge' };
  if (!scr.length) return null;
  let gx: number | null = null, gy: number | null = null, dx = px * 0.8, dy = px * 0.8; let ax: [number, number] | null = null, ay: [number, number] | null = null;
  for (const [sx, sy] of scr) {
    if (Math.abs(sx - x) < dx) { dx = Math.abs(sx - x); gx = sx; ax = [sx, sy]; }
    if (Math.abs(sy - y) < dy) { dy = Math.abs(sy - y); gy = sy; ay = [sx, sy]; }
  }
  if (gx == null && gy == null) return null;
  const nx = gx ?? x, ny = gy ?? y; const guides: [number, number, number, number][] = [];
  if (ax) guides.push([ax[0], ax[1], nx, ny]); if (ay) guides.push([ay[0], ay[1], nx, ny]);
  return { x: nx, y: ny, snapped: true, kind: 'guide' as any, guides };
}

const inRect = (r: DOMRect | null, x: number, y: number) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;

/** Snap a screen point (3D or 2D view). Returns it unchanged when snapping is off or nothing is close enough. */
export function snapScreen(x: number, y: number): Snapped {
  if (!S.snap.on || !M.model) { hideSnapDot(); return { x, y, snapped: false }; }
  const r2 = snap2D.rect();
  const in2 = inRect(r2, x, y);
  // path points first (and lining up with them), then the mesh's corners and edges
  const pp = in2 ? null : snapToPoints(x, y);
  const out = pp ?? (in2 ? snapInUV(x, y) : snapIn3D(x, y));
  if (out.snapped) { showDot(out.x, out.y, out.kind!); showGuides((out as any).guides || []); } else hideSnapDot();
  return out;
}

// ---------------------------------------------------------------- 3D: vertices and wireframe edges
const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Vector3(), _ab = new THREE.Vector3();
/** A point on the model (local space) on screen. */
export function localToScreen(p: THREE.Vector3): { x: number; y: number } { const [x, y] = toScreen(p, view.rect3D()); return { x, y }; }
function toScreen(p: THREE.Vector3, r: DOMRect): [number, number, boolean] {
  _v.copy(p).applyMatrix4(modelMesh.matrixWorld).project(view.camera);
  return [r.left + ((_v.x + 1) / 2) * r.width, r.top + ((1 - _v.y) / 2) * r.height, _v.z < 1];
}
function snapIn3D(x: number, y: number): Snapped {
  const hit = raycastAt(x, y); if (!hit) return { x, y, snapped: false };
  const g = M.model!.geometry as any; const bt = g?.boundsTree; if (!bt) return { x, y, snapped: false };
  const r = view.rect3D(); const px = S.snap.px;
  const scale = modelMesh.getWorldScale(_q).x || 1;
  const reach = (worldPerPixel(hit.world) * px * 1.6) / scale;
  const sphere = new THREE.Sphere(hit.local.clone(), reach);
  let bestV = px, bestE = px; let vPt: THREE.Vector3 | null = null, ePt: THREE.Vector3 | null = null;
  bt.shapecast({
    intersectsBounds: (box: THREE.Box3) => sphere.intersectsBox(box),
    intersectsTriangle: (tri: THREE.Triangle) => {
      const pts = [tri.a, tri.b, tri.c];
      if (S.snap.verts) for (const p of pts) {
        if (p.distanceTo(hit.local) > reach) continue;
        const [sx, sy, ok] = toScreen(p, r); const d = Math.hypot(sx - x, sy - y);
        if (ok && d < bestV) { bestV = d; vPt = p.clone(); }
      }
      if (S.snap.edges) for (let k = 0; k < 3; k++) {
        _a.copy(pts[k]); _b.copy(pts[(k + 1) % 3]); _ab.subVectors(_b, _a);
        const t = Math.max(0, Math.min(1, _q.subVectors(hit.local, _a).dot(_ab) / Math.max(1e-12, _ab.lengthSq())));
        const c = _a.clone().addScaledVector(_ab, t); if (c.distanceTo(hit.local) > reach) continue;
        const [sx, sy, ok] = toScreen(c, r); const d = Math.hypot(sx - x, sy - y);
        if (ok && d < bestE) { bestE = d; ePt = c; }
      }
      return false;
    },
  });
  // corners win over edges: they are the points people aim for
  const p = (vPt ?? ePt) as THREE.Vector3 | null; if (!p) return { x, y, snapped: false };
  const [sx, sy] = toScreen(p, r);
  return { x: sx, y: sy, snapped: true, kind: vPt ? 'vertex' : 'edge' };
}

// ---------------------------------------------------------------- 2D: UV island borders and corners
interface UVBorders { segs: Float32Array; n: number; grid: Map<number, number[]>; cell: number; key: unknown }
let borders: UVBorders | null = null;
function uvBorders(): UVBorders | null {
  const md = M.model; if (!md?.uv) return null;
  if (borders && borders.key === md.uv) return borders;
  const U = md.uv as Float32Array; const nf = U.length / 6;
  const q = (v: number) => Math.round(v * 65536);
  const count = new Map<string, number>(); const ek = (a: number, b: number) => { const ka = q(U[a]) + ',' + q(U[a + 1]), kb = q(U[b]) + ',' + q(U[b + 1]); return ka < kb ? ka + '|' + kb : kb + '|' + ka; };
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { const a = f * 6 + k * 2, b = f * 6 + ((k + 1) % 3) * 2; const key = ek(a, b); count.set(key, (count.get(key) || 0) + 1); }
  const list: number[] = [];
  for (let f = 0; f < nf; f++) for (let k = 0; k < 3; k++) { const a = f * 6 + k * 2, b = f * 6 + ((k + 1) % 3) * 2; if (count.get(ek(a, b)) === 1) list.push(U[a], U[a + 1], U[b], U[b + 1]); }
  const segs = new Float32Array(list); const n = segs.length / 4; const cell = 1 / 64; const grid = new Map<number, number[]>();
  const gk = (i: number, j: number) => i * 4096 + j;
  for (let s = 0; s < n; s++) {
    const u0 = Math.min(segs[s * 4], segs[s * 4 + 2]), u1 = Math.max(segs[s * 4], segs[s * 4 + 2]), v0 = Math.min(segs[s * 4 + 1], segs[s * 4 + 3]), v1 = Math.max(segs[s * 4 + 1], segs[s * 4 + 3]);
    for (let i = Math.floor(u0 / cell); i <= Math.floor(u1 / cell); i++) for (let j = Math.floor(v0 / cell); j <= Math.floor(v1 / cell); j++) { const k = gk(i, j); const a = grid.get(k); if (a) a.push(s); else grid.set(k, [s]); }
  }
  borders = { segs, n, grid, cell, key: md.uv };
  return borders;
}
function snapInUV(x: number, y: number): Snapped {
  if (!S.snap.uv) return { x, y, snapped: false };
  const uv = snap2D.toUV(x, y); const B = uvBorders(); if (!uv || !B) return { x, y, snapped: false };
  const reach = S.snap.px / uv.z; const { segs, grid, cell } = B;
  let bestC = reach, bestE = reach; let cu = 0, cv = 0, eu = 0, ev = 0; let corner = false, edge = false;
  const seen = new Set<number>();
  for (let i = Math.floor((uv.u - reach) / cell); i <= Math.floor((uv.u + reach) / cell); i++) for (let j = Math.floor((uv.v - reach) / cell); j <= Math.floor((uv.v + reach) / cell); j++) {
    for (const s of grid.get(i * 4096 + j) || []) {
      if (seen.has(s)) continue; seen.add(s);
      const ax = segs[s * 4], ay = segs[s * 4 + 1], bx = segs[s * 4 + 2], by = segs[s * 4 + 3];
      for (const [px, py] of [[ax, ay], [bx, by]]) { const d = Math.hypot(px - uv.u, py - uv.v); if (d < bestC) { bestC = d; cu = px; cv = py; corner = true; } }
      const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((uv.u - ax) * dx + (uv.v - ay) * dy) / Math.max(1e-12, dx * dx + dy * dy)));
      const ex = ax + dx * t, ey = ay + dy * t; const d = Math.hypot(ex - uv.u, ey - uv.v); if (d < bestE) { bestE = d; eu = ex; ev = ey; edge = true; }
    }
  }
  if (!corner && !edge) return { x, y, snapped: false };
  // a corner when it is (nearly) as close as the nearest border point
  const useCorner = corner && bestC <= bestE + reach * 0.35;
  const s = snap2D.toScreen(useCorner ? cu : eu, useCorner ? cv : ev); if (!s) return { x, y, snapped: false };
  return { x: s.x, y: s.y, snapped: true, kind: useCorner ? 'corner' : 'border' };
}

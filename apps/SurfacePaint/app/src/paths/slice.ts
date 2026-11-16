// Slice paths: a plane through the model (X, Y or Z through its middle, or along the view) cuts the current texture
// set's surface; the cut line shows on the model as a guide the magnet snaps to, and becomes a closed path in one
// click (a tire's center ring), or a set of parallel ones (grooves), or one through a picked spot.
import * as THREE from 'three';
import { S } from '../core/state';
import { TS } from '../layers/sets';
import { M } from '../core/model';
import { view, modelMesh, requestRender } from '../core/core';
import { path, Anchor } from '../painting/stroke';
import { faceHidden } from '../viewport/hideparts';
import { finishPath, selectPath, pathEdit } from './paths';
import { beginGroup, endGroup } from '../core/history';
import { bus } from '../util';

export type SliceAxis = 'x' | 'y' | 'z' | 'view';
/** pos: where the plane sits, as a fraction of the model's size across it (0 = its middle); spacing likewise. */
export const SL = { axis: 'x' as SliceAxis, pos: 0, show: false, count: 2, spacing: 0.08, armed: false, viewN: new THREE.Vector3(0, 0, 1) };

const diag = () => (M.model?.bbox ? M.model.bbox.getSize(new THREE.Vector3()).length() : 1);
function normal(): THREE.Vector3 {
  if (SL.axis === 'view') return SL.viewN.clone();
  return new THREE.Vector3(SL.axis === 'x' ? 1 : 0, SL.axis === 'y' ? 1 : 0, SL.axis === 'z' ? 1 : 0);
}
/** The view's direction in model space (taken when View is picked, so the plane does not follow the camera). */
export function takeView() { SL.viewN.copy(view.camera.getWorldDirection(new THREE.Vector3()).transformDirection(modelMesh.matrixWorld.clone().invert())).normalize(); }
function extentAlong(n: THREE.Vector3) {
  const b = M.model?.bbox; if (!b) return 1; const s = b.getSize(new THREE.Vector3());
  return Math.abs(s.x * n.x) + Math.abs(s.y * n.y) + Math.abs(s.z * n.z);
}
/** The plane's point at a position (fraction of the size across it, 0 = middle). */
function planeAt(pos: number) {
  const n = normal(); const c = M.model?.bbox ? M.model.bbox.getCenter(new THREE.Vector3()) : new THREE.Vector3();
  return { n, p: c.addScaledVector(n, pos * extentAlong(n)) };
}

export interface Loop { pts: THREE.Vector3[]; nrm: THREE.Vector3[]; closed: boolean; len: number }
/** Where a plane cuts the current texture set (hidden parts left out): chained into lines, longest first. */
export function sliceLoops(n: THREE.Vector3, p0: THREE.Vector3): Loop[] {
  const g = M.model?.geometry; if (!g) return [];
  const pos = g.attributes.position as THREE.BufferAttribute; const idx = g.index!; const t = TS.sets[TS.cur];
  const start = t ? t.range.start : 0, count = t ? t.range.count : idx.count / 3;
  const eps = diag() * 1e-6; const q = diag() * 1e-5;
  const key = (v: THREE.Vector3) => `${Math.round(v.x / q)},${Math.round(v.y / q)},${Math.round(v.z / q)}`;
  const segs: { a: THREE.Vector3; b: THREE.Vector3; ka: string; kb: string; n: THREE.Vector3 }[] = [];
  const V = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]; const d = [0, 0, 0];
  for (let f = start; f < start + count; f++) {
    if (faceHidden(f)) continue;
    for (let k = 0; k < 3; k++) { V[k].fromBufferAttribute(pos, idx.getX(f * 3 + k)); d[k] = n.dot(V[k].clone().sub(p0)); if (Math.abs(d[k]) < eps) d[k] = eps; }
    const cut: THREE.Vector3[] = [];
    for (let k = 0; k < 3; k++) { const j = (k + 1) % 3; if ((d[k] > 0) !== (d[j] > 0)) cut.push(V[k].clone().lerp(V[j], d[k] / (d[k] - d[j]))); }
    if (cut.length !== 2) continue;
    const fn = V[1].clone().sub(V[0]).cross(V[2].clone().sub(V[0])).normalize();
    segs.push({ a: cut[0], b: cut[1], ka: key(cut[0]), kb: key(cut[1]), n: fn });
  }
  // chain the pieces end to end
  const at = new Map<string, number[]>();
  segs.forEach((s, i) => { for (const k of [s.ka, s.kb]) { if (!at.has(k)) at.set(k, []); at.get(k)!.push(i); } });
  const used = new Uint8Array(segs.length); const loops: Loop[] = [];
  for (let i0 = 0; i0 < segs.length; i0++) {
    if (used[i0]) continue; used[i0] = 1;
    const pts = [segs[i0].a, segs[i0].b]; const nrm = [segs[i0].n, segs[i0].n];
    const grow = (front: boolean) => {
      for (;;) {
        const endK = key(front ? pts[pts.length - 1] : pts[0]);
        const next = (at.get(endK) || []).find((j) => !used[j]); if (next == null) return;
        used[next] = 1; const s = segs[next]; const p = s.ka === endK ? s.b : s.a;
        if (front) { pts.push(p); nrm.push(s.n); } else { pts.unshift(p); nrm.unshift(s.n); }
      }
    };
    grow(true); grow(false);
    const closed = pts.length > 3 && key(pts[0]) === key(pts[pts.length - 1]);
    if (closed) { pts.pop(); nrm.pop(); }
    let len = 0; for (let i = 1; i < pts.length; i++) len += pts[i].distanceTo(pts[i - 1]); if (closed) len += pts[0].distanceTo(pts[pts.length - 1]);
    if (len > diag() * 0.01) loops.push({ pts, nrm, closed, len });
  }
  return loops.sort((a, b) => b.len - a.len);
}
/** A cut line as path points, evenly spaced along it (smooth, so the curve follows the surface). */
function anchorsOf(L: Loop): Anchor[] {
  const n = Math.max(8, Math.min(120, Math.round(L.len / (diag() * 0.02))));
  const P = L.closed ? [...L.pts, L.pts[0]] : L.pts; const N = L.closed ? [...L.nrm, L.nrm[0]] : L.nrm;
  const cum = [0]; for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + P[i].distanceTo(P[i - 1]));
  const total = cum[cum.length - 1]; const out: Anchor[] = []; let j = 1;
  const m = L.closed ? n : n + 1;
  for (let i = 0; i < m; i++) {
    const s = L.closed ? (i / n) * total : (i / n) * total;
    while (j < cum.length - 1 && cum[j] < s) j++;
    const t = (s - cum[j - 1]) / Math.max(1e-12, cum[j] - cum[j - 1]);
    out.push({ p: P[j - 1].clone().lerp(P[j], Math.max(0, Math.min(1, t))), n: N[j].clone(), sharp: false });
  }
  return out;
}
/** Make one path from a loop (the current path settings decide what it paints). */
function pathFrom(L: Loop) {
  finishPath(); path.anchors.length = 0;
  S.path.closed = L.closed; path.anchors.push(...anchorsOf(L));
  bus.emit('path');   // the live path is created from path.anchors
  const ps = pathEdit.ps; selectPath(null);
  return ps;
}
/** The guide's lines (also what the magnet snaps to). */
let guide: Loop[] = []; let guideKey = '';
export function guideLoops(): Loop[] {
  if (!(S.tool === 'path' && SL.show && M.model)) return [];
  const k = [SL.axis, SL.pos, SL.viewN.toArray().join(), TS.cur, M.model.geometry?.uuid, SL.count, SL.spacing].join('|');
  if (k !== guideKey) {
    guideKey = k; guide = [];
    const { n, p } = planeAt(SL.pos); guide.push(...sliceLoops(n, p));
  }
  return guide;
}
export function refreshGuide() { guideKey = ''; drawGuide(); }
/** Center ring (or the cut at the chosen position): the longest line the plane cuts. */
export function makeSlicePath(): number {
  const { n, p } = planeAt(SL.pos); const loops = sliceLoops(n, p); if (!loops.length) return 0;
  beginGroup(); pathFrom(loops[0]); endGroup('slice path'); return 1;
}
/** The cut, plus `count` parallel ones each side `spacing` apart (grooves): one undo step. */
export function makeSliceRings(): number {
  let made = 0; beginGroup();
  for (let k = -SL.count; k <= SL.count; k++) {
    const { n, p } = planeAt(SL.pos + k * SL.spacing); const loops = sliceLoops(n, p);
    if (loops.length) { pathFrom(loops[0]); made++; }
  }
  endGroup('slice rings'); return made;
}
/** A cut through a spot on the model (the plane keeps its direction): the line that passes nearest to it. */
export function sliceThrough(hit: THREE.Vector3): number {
  const n = normal(); const loops = sliceLoops(n, hit); if (!loops.length) return 0;
  const near = (L: Loop) => Math.min(...L.pts.map((p) => p.distanceToSquared(hit)));
  const best = loops.reduce((a, b) => (near(b) < near(a) ? b : a));
  // the slider follows the spot
  const c = M.model?.bbox ? M.model.bbox.getCenter(new THREE.Vector3()) : new THREE.Vector3(); SL.pos = n.dot(hit.clone().sub(c)) / extentAlong(n);
  beginGroup(); pathFrom(best); endGroup('slice path'); refreshGuide(); return 1;
}

// ---- the guide on the model (depth tested, lifted a hair off the surface)
let lines: THREE.LineSegments | null = null;
export function drawGuide() {
  const loops = guideLoops();
  if (!lines) {
    lines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0x4fd1ff, transparent: true, opacity: 0.9, depthTest: true }));
    lines.renderOrder = 5; lines.frustumCulled = false; modelMesh.add(lines);
  }
  const lift = diag() * 0.0015; const v: number[] = [];
  for (const L of loops) {
    const m = L.pts.length; const last = L.closed ? m : m - 1;
    for (let i = 0; i < last; i++) { const j = (i + 1) % m; const a = L.pts[i].clone().addScaledVector(L.nrm[i], lift), b = L.pts[j].clone().addScaledVector(L.nrm[j], lift); v.push(a.x, a.y, a.z, b.x, b.y, b.z); }
  }
  lines.geometry.dispose(); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); lines.geometry = g;
  lines.visible = v.length > 0; requestRender();
}
for (const ev of ['tool', 'model', 'texset-switch', 'hidden-parts', 'slice']) bus.on(ev, () => { if (ev !== 'tool' && ev !== 'slice') guideKey = ''; drawGuide(); });

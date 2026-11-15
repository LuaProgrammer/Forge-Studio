// UV editor, the workspace's engine: the session, island overlays (status, stretch, density), the transform box, the
// tools' pointer handling (select, move, rotate, scale, seams), keys, and every action. Its panels, tool strip and
// tool bar are in panels.ts (drawn through `uiHooks.render`). Everything the rest of the app calls is in index.ts,
// guarded there, so a failure here closes the editor instead of breaking painting.
import * as THREE from 'three';
import { bus } from '../util';
import { S, toolLock, liveHooks } from '../core/state';
import { M } from '../core/model';
import { RES, requestRender, modelMesh } from '../core/core';
import { oldUVBg } from './state';
import type { Bg2D } from '../core/state';
import { TS } from '../layers/sets';
import { clearHistory } from '../core/history';
import { v2Scene, viewRects, screenToUV, uvToScreen, setViewMode, nav, apply2DBackground, bg2DHooks } from '../viewport/viewport';
import { raycastAt } from '../painting/stroke';
import { smartUnwrap } from '../baking/unwrap';
import { setDockApp } from '../ui/dock';
import { toast } from '../ui/toast';
import { UVE, defaultGaps } from './state';
import { Topo, Island, buildTopo, densities, measure, charts, edgeKey, welded, uvJoined } from './topo';
import * as OP from './ops';
import { commitUV, takeBase, dropBase, hasBase, baseInfo } from './remap';
import { busy } from '../ui/progress';
import { triStretch, meanStretch, arap, circleInit, openingCut, stretchCut, rectify, sharpSeams, partSeams } from './solve';

/** Set by panels.ts: redraws the panels, the tool strip and the tool bar. */
export const uiHooks = { render: () => {} };
const renderPanel = () => { try { uiHooks.render(); } catch (e) { console.error(e); } };

// ---------------------------------------------------------------- session data
let topo: Topo | null = null;
/** UVs drawn by the overlay: the mesh's, or a moved copy while dragging. */
let live: Float32Array | null = null;
let status: { rel: number[]; big: Set<number>; small: Set<number>; stretch: Set<number>; overlap: Set<number>; outside: Set<number>; triSt: Float32Array; triDen: Float32Array; islSt: number[] } | null = null;
let committing = 0;
const keyOf = (I: Island) => I.tris[0];
const range = () => TS.sets[TS.cur]?.range || { start: 0, count: (M.model?.pos.length || 0) / 9 };
const selIslands = () => (topo ? topo.islands.filter((I) => UVE.sel.has(keyOf(I))) : []);
/** The islands an action works on: the selection, or every unlocked island when nothing is selected. */
const targets = () => (topo ? (UVE.sel.size ? selIslands() : topo.islands).filter((I) => !UVE.locked.has(keyOf(I))) : []);

function rebuild() {
  const md = M.model; if (!md) { topo = null; return; }
  const r = range(); topo = buildTopo(md.pos, md.uv, r.start, r.count); live = null;
  const keys = new Set(topo.islands.map(keyOf));
  for (const k of [...UVE.sel]) if (!keys.has(k)) UVE.sel.delete(k);
  for (const k of [...UVE.locked]) if (!keys.has(k)) UVE.locked.delete(k);
  computeStatus();
}

// ---------------------------------------------------------------- status: what is wrong with each island
const BIG = 1.5, SMALL = 1 / 1.5, STRETCH = 1.5;
function computeStatus() {
  const md = M.model; if (!md || !topo) { status = null; return; }
  const P = md.pos, U = md.uv; const { rel, avg } = densities(topo); const r = range();
  const big = new Set<number>(), small = new Set<number>(), stretch = new Set<number>(), outside = new Set<number>();
  const triSt = new Float32Array(r.count), triDen = new Float32Array(r.count); const islSt: number[] = [];
  topo.islands.forEach((I, i) => {
    if (rel[i] > BIG) big.add(i); else if (rel[i] < SMALL) small.add(i);
    if (I.minU < -1e-4 || I.minV < -1e-4 || I.maxU > 1 + 1e-4 || I.maxV > 1 + 1e-4) outside.add(i);
    let sum = 0, all = 0; const dn = I.area3 > 0 ? Math.sqrt(I.areaUV / I.area3) : 0;
    for (const t of I.tris) {
      const st = triStretch(P, U, t, dn); triSt[t - r.start] = st;
      const u = t * 6, p = t * 9; const AU = Math.abs((U[u + 2] - U[u]) * (U[u + 5] - U[u + 1]) - (U[u + 4] - U[u]) * (U[u + 3] - U[u + 1])) / 2;
      const ax = P[p + 3] - P[p], ay = P[p + 4] - P[p + 1], az = P[p + 5] - P[p + 2], bx = P[p + 6] - P[p], by = P[p + 7] - P[p + 1], bz = P[p + 8] - P[p + 2];
      const A3 = Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx) / 2;
      triDen[t - r.start] = A3 > 1e-14 && avg > 0 ? Math.sqrt(AU / A3) / avg : 0;
      if (st > 0) { sum += Math.min(st, 10) * AU; all += AU; }
    }
    islSt.push(all > 0 ? sum / all : 1); if (all > 0 && sum / all > STRETCH) stretch.add(i);
  });
  status = { rel, big, small, stretch, overlap: overlapsOf(U, topo.islands), outside, triSt, triDen, islSt };
}
/** Islands lying on others: a raster of which island covers each texel center. */
function overlapsOf(U: Float32Array, islands: Island[]): Set<number> {
  const N = 512; const who = new Int32Array(N * N).fill(-1); const overlap = new Set<number>();
  islands.forEach((I, i) => {
    for (const t of I.tris) {
      const x0 = U[t * 6] * N, y0 = U[t * 6 + 1] * N, x1 = U[t * 6 + 2] * N, y1 = U[t * 6 + 3] * N, x2 = U[t * 6 + 4] * N, y2 = U[t * 6 + 5] * N;
      const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(area) < 1e-9) continue; const sg = area > 0 ? 1 : -1;
      const mx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), Mx = Math.min(N - 1, Math.ceil(Math.max(x0, x1, x2))), my = Math.max(0, Math.floor(Math.min(y0, y1, y2))), My = Math.min(N - 1, Math.ceil(Math.max(y0, y1, y2)));
      for (let py = my; py <= My; py++) for (let px = mx; px <= Mx; px++) {
        const cx = px + 0.5, cy = py + 0.5;
        if (sg * ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)) <= 1e-7 || sg * ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)) <= 1e-7 || sg * ((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy)) <= 1e-7) continue;
        const o = py * N + px; const w = who[o];
        if (w < 0) who[o] = i; else if (w !== i) { overlap.add(w); overlap.add(i); }
      }
    }
  });
  return overlap;
}

// ---------------------------------------------------------------- overlays: 2D islands, 3D seams and selection
let o2: THREE.Group | null = null; let fill2: THREE.Mesh | null = null; let o3: THREE.Group | null = null;
/** Blue (none) … red (3× and more), the UV check's stretch colors; density blue (¼×) … red (4×). */
const STRETCH_RAMP = [[0.15, 0.35, 1], [0.1, 0.8, 0.9], [0.2, 0.85, 0.3], [1, 0.85, 0.1], [1, 0.15, 0.1]];
const DENSITY_RAMP = [[0.15, 0.35, 1], [0.45, 0.7, 1], [0.85, 0.85, 0.85], [1, 0.6, 0.35], [1, 0.15, 0.1]];
const ramp = (t: number, stops: number[][]) => { t = Math.max(0, Math.min(1, t)) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i; return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * f); };
export const RAMPS = { stretch: STRETCH_RAMP, density: DENSITY_RAMP };
/** The heat color of a triangle of the set (index from the set's start), or null in the status / plain views. */
function heat(i: number): number[] | null {
  if (!status) return null;
  if (UVE.view === 'stretch') { const s = status.triSt[i]; return s < 0 ? [0.4, 0.4, 0.4] : ramp(Math.log(s) / Math.log(3), STRETCH_RAMP); }
  if (UVE.view === 'density') { const d = status.triDen[i]; return d <= 0 ? [0.4, 0.4, 0.4] : ramp((Math.log2(d) + 2) / 4, DENSITY_RAMP); }
  return null;
}
const COL = { ok: [0.32, 0.55, 0.9], sel: [1, 0.55, 0.12], big: [0.95, 0.25, 0.2], small: [0.2, 0.75, 1], stretch: [1, 0.85, 0.15], overlap: [0.9, 0.2, 0.9], locked: [0.5, 0.5, 0.5] };
function islandColor(i: number, I: Island) {
  if (UVE.sel.has(keyOf(I))) return COL.sel;
  if (UVE.locked.has(keyOf(I))) return COL.locked;
  if (!status) return COL.ok;
  if (status.overlap.has(i) || status.outside.has(i)) return COL.overlap;
  if (status.stretch.has(i)) return COL.stretch;
  if (status.big.has(i)) return COL.big;
  if (status.small.has(i)) return COL.small;
  return COL.ok;
}
function disposeObj(o: THREE.Object3D | null) { o?.traverse((x: any) => { x.geometry?.dispose(); x.material?.dispose(); }); o?.parent?.remove(o); }
function draw2D() {
  disposeObj(o2); o2 = null; fill2 = null;
  const md = M.model; if (!UVE.on || !md || !topo) { requestRender(); return; }
  const U = live || md.uv; const pos: number[] = [], col: number[] = [];
  const r0 = range().start; const heatOn = UVE.view === 'stretch' || UVE.view === 'density';
  topo.islands.forEach((I, i) => {
    const ci = UVE.view === 'plain' ? (UVE.sel.has(keyOf(I)) ? COL.sel : UVE.locked.has(keyOf(I)) ? COL.locked : null) : islandColor(i, I);
    const sel = UVE.sel.has(keyOf(I));
    for (const t of I.tris) { const c = heatOn && !sel ? heat(t - r0)! : ci || [0, 0, 0]; for (let k = 0; k < 3; k++) { pos.push(U[t * 6 + k * 2], U[t * 6 + k * 2 + 1], 0); col.push(c[0], c[1], c[2]); } }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  fill2 = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: heatOn ? 0.7 : S.disp.bg2d === 'light' || S.disp.bg2d === 'white' ? 0.6 : 0.38, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  o2 = new THREE.Group(); if (UVE.view !== 'plain' || UVE.sel.size || UVE.locked.size) o2.add(fill2);
  // seams in UV (red)
  const { vid } = welded(md.pos); const sl: number[] = []; const r = range();
  if (UVE.seams.size) for (let t = r.start; t < r.start + r.count; t++) for (let e = 0; e < 3; e++) {
    if (!UVE.seams.has(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)]))) continue;
    const a = t * 3 + e, b = t * 3 + ((e + 1) % 3); sl.push(U[a * 2], U[a * 2 + 1], 0, U[b * 2], U[b * 2 + 1], 0);
  }
  if (sl.length) { const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(sl, 3)); o2.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#ff3b30', depthTest: false, transparent: true }))); }
  o2.renderOrder = 2; o2.traverse((x) => { x.renderOrder = 2; });
  v2Scene().add(o2); requestRender();
}
/** While dragging: move the overlay's corners only. */
function moveOverlay() {
  if (!fill2 || !topo || !live) return; const a = fill2.geometry.getAttribute('position') as THREE.BufferAttribute; let j = 0;
  for (const I of topo.islands) for (const t of I.tris) for (let k = 0; k < 3; k++) { a.setXY(j++, live[t * 6 + k * 2], live[t * 6 + k * 2 + 1]); }
  a.needsUpdate = true; requestRender();
}
function draw3D() {
  disposeObj(o3); o3 = null;
  const md = M.model; if (!UVE.on || !md) { requestRender(); return; }
  o3 = new THREE.Group(); const P = md.pos; const { vid } = welded(P);
  // seams: every marked edge once
  if (UVE.seams.size) {
    const seen = new Set<string>(); const sl: number[] = [];
    for (let t = 0; t < P.length / 9; t++) for (let e = 0; e < 3; e++) {
      const k = edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)]); if (!UVE.seams.has(k) || seen.has(k)) continue; seen.add(k);
      const a = t * 9 + e * 3, b = t * 9 + ((e + 1) % 3) * 3; sl.push(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2]);
    }
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(sl, 3));
    const ls = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#ff3b30', depthTest: true, depthFunc: THREE.LessEqualDepth })); ls.renderOrder = 3; o3.add(ls);
  }
  // the stretch / density view on the model too
  if ((UVE.view === 'stretch' || UVE.view === 'density') && status) {
    const r = range(); const hp: number[] = [], hc: number[] = [];
    for (let t = r.start; t < r.start + r.count; t++) { const c = heat(t - r.start)!; for (let k = 0; k < 3; k++) { hp.push(P[t * 9 + k * 3], P[t * 9 + k * 3 + 1], P[t * 9 + k * 3 + 2]); hc.push(c[0], c[1], c[2]); } }
    const hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3)); hg.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3));
    const hm = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 })); hm.renderOrder = 2; o3.add(hm);
  }
  // selected islands, tinted
  const sel = selIslands();
  if (sel.length) {
    const sp: number[] = []; for (const I of sel) for (const t of I.tris) for (let q = 0; q < 9; q++) sp.push(P[t * 9 + q]);
    const sg = new THREE.BufferGeometry(); sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    const sm = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: '#ff8c1f', transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); sm.renderOrder = 3; o3.add(sm);
  }
  modelMesh.add(o3); requestRender();
}
function redraw() { draw2D(); draw3D(); drawBox(); renderPanel(); }

// ---------------------------------------------------------------- editing: every change goes through here
async function apply(next: Float32Array, sets?: number[]) {
  const md = M.model; if (!md) return;
  if (!hasBase()) { clearHistory(); takeBase(); }
  if (!UVE.original) UVE.original = md.uv.slice();
  committing++;
  try { await commitUV(next, sets); } finally { committing--; }
  rebuild(); redraw(); bus.emit('uvedit');
}
const same = (a: Float32Array, b: Float32Array) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** One undoable edit: `fn` changes a copy of the UVs. */
async function edit(label: string, fn: (uv: Float32Array, T: Topo) => void | boolean | Promise<void | boolean>) {
  const md = M.model; if (!md || !topo || !UVE.on) return;
  const uv = md.uv.slice(); const T = topo;
  await busy(label + '…', async () => {
    try { if ((await fn(uv, T)) === false) return; } catch (e: any) { console.error(e); toast(`${label} failed: ${e?.message || e}`, 'bad'); return; }
    if (same(uv, md.uv)) { toast(`${label}: nothing changed`); return; }
    UVE.undo.push(md.uv.slice()); if (UVE.undo.length > 60) UVE.undo.shift(); UVE.redo = [];
    await apply(uv);
  });
}
async function undo() { const md = M.model; const p = UVE.undo.pop(); if (!md || !p) return; UVE.redo.push(md.uv.slice()); await apply(p); }
async function redo() { const md = M.model; const p = UVE.redo.pop(); if (!md || !p) return; UVE.undo.push(md.uv.slice()); await apply(p); }

// ---------------------------------------------------------------- actions
const packOpts = (around?: OP.Box[]): OP.PackOpts => ({ res: TS.sets[TS.cur]?.res || RES, margin: UVE.margin, padding: UVE.padding, rotate: UVE.rotate, match: UVE.match, around });
const boxOf = (I: Island, uv: Float32Array) => { measure(I, M.model!.pos, uv); return { minU: I.minU, minV: I.minV, maxU: I.maxU, maxV: I.maxV }; };
const lockedBoxes = (T: Topo, uv: Float32Array) => T.islands.filter((I) => UVE.locked.has(keyOf(I))).map((I) => boxOf(I, uv));
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
export type Action = 'rotL' | 'rotR' | 'flipU' | 'flipV' | 'straight' | 'match' | 'pack' | 'stack' | 'unfold' | 'unwrap' | 'auto' | 'fix' | 'rectify' | 'repack' | 'sharp' | 'parts' | 'cuts' | 'clearSeams';
export function act(name: Action): Promise<void> | void {
  const md = M.model!; const P = md.pos;
  const T = () => targets();
  switch (name) {
    case 'rotL': case 'rotR': return edit('Rotate', (uv) => { const isl = T(); if (!isl.length) return false; const c = center(isl, uv); OP.transform(uv, isl, { rot: (name === 'rotL' ? 1 : -1) * Math.PI / 2, px: c[0], py: c[1] }); });
    case 'flipU': case 'flipV': return edit('Flip', (uv) => { const isl = T(); if (!isl.length) return false; OP.flip(uv, P, isl, name === 'flipU' ? 'u' : 'v'); });
    case 'straight': return edit('Straighten', (uv) => { const isl = T(); if (!isl.length) return false; OP.straighten(uv, P, isl); });
    case 'match': return edit('Match density', (uv, t) => { const isl = T(); if (!isl.length) return false; const { avg } = densities(t); OP.matchDensity(uv, P, isl, avg || undefined); });
    case 'pack': return edit('Pack', (uv, t) => { const isl = T(); if (!isl.length) return false; if (!OP.pack(uv, P, isl, packOpts(lockedBoxes(t, uv)))) { toast('Pack: the islands do not fit around the locked ones.', 'bad'); return false; } });
    case 'repack': return edit('Fix overlaps', (uv) => { const n = repackOverlaps(uv); if (n < 0) { toast('No room to move the overlapping islands: try Pack.', 'bad'); return false; } if (!n) { toast('No overlapping islands.'); return false; } toast(`Moved ${plural(n, 'island')} to free space`, 'ok'); });
    case 'stack': return edit('Stack similar', (uv) => {
      const isl = T(); let n = 0; const used = new Set<Island>();
      for (const a of isl) { if (used.has(a)) continue; for (const b of isl) if (b !== a && !used.has(b) && b.tris.length === a.tris.length && Math.abs(b.area3 - a.area3) <= 0.01 * a.area3 && OP.stackOnto(uv, b, a)) { used.add(b); n++; } used.add(a); }
      if (!n) { toast('No islands of the same shape to stack (copies of a part stack: same triangles, same order).'); return false; }
      toast(`Stacked ${plural(n, 'island')} on their copies`, 'ok');
    });
    case 'unfold': return edit('Unfold', (uv) => unfold(uv, T(), true));
    case 'unwrap': return edit('Unwrap', (uv, t) => unfold(uv, T(), false, t));
    case 'fix': return edit('Fix stretch', (uv) => fixStretch(uv));
    case 'rectify': return edit('Straighten to rectangle', (uv) => {
      const isl = T(); if (!isl.length) return false; let ok = 0, bad = 0;
      for (const I of isl) {
        measure(I, P, uv); const dens = I.area3 > 0 && I.areaUV > 0 ? Math.sqrt(I.areaUV / I.area3) : 1; const cx = I.cx, cy = I.cy;
        const cs = charts(P, uv, I.tris, UVE.seams, true);
        for (const c of cs) { const f = rectify(P, uv, c.tris, c.corner, c.nverts); if (!f) { bad++; continue; } place(uv, c.tris, c.corner, f, dens, cx, cy); ok++; }
      }
      if (bad) toast(`${plural(bad, 'island')} could not be straightened (an island with a hole, such as a closed band, needs a seam across it first).`, 'bad', undefined, 8000);
      if (!ok) return false;
      if (makeRoom(uv) < 0) toast('The set was packed again to make room', 'ok');
    });
    case 'auto': return edit('Auto unwrap', async (uv) => {
      const r = range(); const sub = P.slice(r.start * 9, (r.start + r.count) * 9);
      const res = await smartUnwrap(sub, TS.sets[TS.cur]?.res || RES, UVE.margin);
      uv.set(res.uv, r.start * 6);
      toast(`Auto unwrap: ${plural(res.charts, 'island')} (${res.method === 'xatlas' ? 'xatlas' : 'quick projection'})`, 'ok');
    });
    // seams change no UVs: no undo step, just the marks
    case 'sharp': case 'parts': { const r = range(); const keys = name === 'sharp' ? sharpSeams(P, r.start, r.count, UVE.sharpDeg) : partSeams(P, md.part, r.start, r.count); addSeams(keys, name === 'sharp' ? `sharper than ${UVE.sharpDeg}°` : 'between parts'); return; }
    case 'cuts': seamsFromCuts(); return;
    case 'clearSeams': UVE.seams.clear(); S.dirty = true; draw2D(); draw3D(); renderPanel(); return;
  }
}
function addSeams(keys: string[], what: string) {
  let n = 0; for (const k of keys) if (!UVE.seams.has(k)) { UVE.seams.add(k); n++; }
  S.dirty = true; draw2D(); draw3D(); renderPanel(); toast(n ? `Marked ${plural(n, 'seam edge')} ${what}` : `No new seams ${what}`);
}
function center(isl: Island[], uv: Float32Array): [number, number] {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const I of isl) { measure(I, M.model!.pos, uv); x0 = Math.min(x0, I.minU); x1 = Math.max(x1, I.maxU); y0 = Math.min(y0, I.minV); y1 = Math.max(y1, I.maxV); }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
/** Write a flattened chart (model units) into the UVs at `dens` UV units per model unit, centered on (cx, cy). */
function place(uv: Float32Array, tris: number[], corner: Int32Array, f: Float32Array, dens: number, cx: number, cy: number) {
  tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = corner[q * 3 + k]; uv[(t * 3 + k) * 2] = f[v * 2]; uv[(t * 3 + k) * 2 + 1] = f[v * 2 + 1]; } });
  const tmp: Island = { id: 0, tris, area3: 0, areaUV: 0, cx: 0, cy: 0, minU: 0, minV: 0, maxU: 0, maxV: 0 }; measure(tmp, M.model!.pos, uv);
  OP.transform(uv, [tmp], { sx: dens, sy: dens, px: tmp.cx, py: tmp.cy, dx: cx - tmp.cx, dy: cy - tmp.cy });
}
/**
 * Lay triangles flat: LSCM, then ARAP (sizes kept) when on. Closed parts get a seam that opens them first.
 * `dens(c)` = UV units per model unit for a chart. Returns charts laid flat and closed parts opened.
 */
function flatten(uv: Float32Array, tris: number[], keepCuts: boolean, dens: (c: { tris: number[] }) => number) {
  const P = M.model!.pos; let cs = charts(P, uv, tris, UVE.seams, keepCuts); let opened = 0;
  const closed = cs.filter((c) => !c.open);
  if (closed.length) { for (const c of closed) { for (const k of openingCut(P, c.tris)) UVE.seams.add(k); opened++; } cs = charts(P, uv, tris, UVE.seams, keepCuts); }
  let done = 0;
  for (const c of cs) {
    if (!c.open) continue;
    let cx = 0, cy = 0; for (const t of c.tris) for (let k = 0; k < 3; k++) { cx += uv[(t * 3 + k) * 2]; cy += uv[(t * 3 + k) * 2 + 1]; } cx /= c.tris.length * 3; cy /= c.tris.length * 3;
    const d = dens(c);
    // ARAP starts from a quick fold-free layout; without it, LSCM (angles kept)
    const start = circleInit(P, c.tris, c.corner, c.nverts);
    let f = UVE.arap && start ? start : OP.lscm(P, c.tris, c.corner, c.nverts, start);
    if (UVE.arap) f = arap(P, c.tris, c.corner, c.nverts, f);
    place(uv, c.tris, c.corner, f, d, cx, cy); done++;
  }
  if (opened) { S.dirty = true; toast(`${plural(opened, 'closed part')} got a seam to open ${opened === 1 ? 'it' : 'them'}`, 'ok'); }
  return done;
}
/** Unwrap (cut at seams only; the whole set is packed after) or Unfold (relax inside the cuts, same size and place). */
function unfold(uv: Float32Array, isl: Island[], keepCuts: boolean, T?: Topo) {
  const md = M.model!; const P = md.pos; if (!isl.length) return false;
  const avg = topo ? densities(topo).avg : 0; const all3 = (topo?.islands || []).reduce((a, I) => a + I.area3, 0);
  const setDens = avg || 0.7 / Math.sqrt(Math.max(1e-12, all3));
  const old = uv.slice(); const area = (tris: number[], U: Float32Array) => { const t: Island = { id: 0, tris, area3: 0, areaUV: 0, cx: 0, cy: 0, minU: 0, minV: 0, maxU: 0, maxV: 0 }; measure(t, P, U); return t; };
  const done = flatten(uv, isl.flatMap((I) => I.tris), keepCuts, (c) => { if (!keepCuts) return setDens; const a = area(c.tris, old); return a.area3 > 0 && a.areaUV > 1e-14 ? Math.sqrt(a.areaUV / a.area3) : setDens; });
  if (!done) return false;
  if (!keepCuts && T && (!UVE.sel.size || UVE.sel.size === T.islands.length)) { const r = range(); const nt = buildTopo(P, uv, r.start, r.count); OP.pack(uv, P, nt.islands.filter((I) => !UVE.locked.has(keyOf(I))), packOpts(lockedBoxes(nt, uv))); }
  else if (!keepCuts) makeRoom(uv);
}
/**
 * Fix stretch: each stretched island (or each selected one) is laid flat again keeping its size (ARAP); while it is
 * still stretched past the goal, a seam is cut from its worst spot to its border and it is laid flat again (at most
 * `maxCuts` times). Islands that now overlap others are moved to free space.
 */
function fixStretch(uv: Float32Array) {
  const md = M.model!; const P = md.pos; if (!topo || !status) return false;
  const isl = UVE.sel.size ? targets() : topo.islands.filter((I, i) => !UVE.locked.has(keyOf(I)) && status!.islSt[i] > UVE.goal);
  if (!isl.length) { toast(`No island is stretched more than ${UVE.goal.toFixed(2)}×.`); return false; }
  const wasArap = UVE.arap; UVE.arap = true; let cuts = 0, better = 0; const before = isl.map((I) => meanStretch(P, uv, I.tris));
  try {
    isl.forEach((I) => {
      measure(I, P, uv); const dens = I.area3 > 0 && I.areaUV > 0 ? Math.sqrt(I.areaUV / I.area3) : 1;
      for (let round = 0; round <= UVE.maxCuts; round++) {
        flatten(uv, I.tris, true, () => dens);
        if (meanStretch(P, uv, I.tris) <= UVE.goal || round === UVE.maxCuts) break;
        const k = stretchCut(P, uv, I.tris, UVE.seams); if (!k.length) break;
        for (const e of k) UVE.seams.add(e); cuts++;
      }
    });
  } finally { UVE.arap = wasArap; }
  isl.forEach((I, i) => { if (meanStretch(P, uv, I.tris) < before[i] - 0.01) better++; });
  const moved = makeRoom(uv);
  toast(`Fix stretch: ${plural(better, 'island')} improved${cuts ? `, ${plural(cuts, 'new seam')}` : ''}${moved > 0 ? `, ${plural(moved, 'island')} moved to free space` : moved < 0 ? ', the set packed again to make room' : ''}`, better ? 'ok' : '');
  if (cuts) S.dirty = true;
}
/** Overlaps after a fix: move them to free space, or (no room) pack every unlocked island again. −1 = packed again. */
function makeRoom(uv: Float32Array): number {
  const n = repackOverlaps(uv); if (n >= 0) return n;
  const P = M.model!.pos; const r = range(); const t = buildTopo(P, uv, r.start, r.count);
  OP.pack(uv, P, t.islands.filter((I) => !UVE.locked.has(keyOf(I))), packOpts(lockedBoxes(t, uv))); return -1;
}
/** Move overlapping islands (all but the largest of them) to free space at their size. Returns how many moved, −1 = no room. */
function repackOverlaps(uv: Float32Array): number {
  const md = M.model!; const P = md.pos; const r = range(); const t = buildTopo(P, uv, r.start, r.count);
  const ov = overlapsOf(uv, t.islands);
  t.islands.forEach((I, i) => { if (I.minU < -1e-4 || I.minV < -1e-4 || I.maxU > 1 + 1e-4 || I.maxV > 1 + 1e-4) ov.add(i); });
  const cand = [...ov].map((i) => t.islands[i]).filter((I) => !UVE.locked.has(keyOf(I)));
  if (!cand.length) return 0;
  // the largest overlapping island stays where it is (when it is inside the square)
  cand.sort((a, b) => b.areaUV - a.areaUV); const keep = cand[0]; const inside = keep.minU >= 0 && keep.minV >= 0 && keep.maxU <= 1 && keep.maxV <= 1;
  const movers = inside ? cand.slice(1) : cand; if (!movers.length) return 0;
  const set = new Set(movers); const around = t.islands.filter((I) => !set.has(I)).map((I) => boxOf(I, uv));
  return OP.pack(uv, P, movers, { ...packOpts(around), rotate: false, match: false, keepSize: true }) ? movers.length : -1;
}

// ---------------------------------------------------------------- selection helpers
function select(keys: number[], how: 'set' | 'add' | 'toggle' | 'remove') {
  if (how === 'set') UVE.sel = new Set(keys);
  else for (const k of keys) { if (how === 'add') UVE.sel.add(k); else if (how === 'remove') UVE.sel.delete(k); else if (UVE.sel.has(k)) UVE.sel.delete(k); else UVE.sel.add(k); }
  draw2D(); draw3D(); drawBox(); renderPanel();
}
function selectProblem(kind: 'big' | 'small' | 'stretch' | 'overlap', add: boolean) {
  if (!topo || !status) return; const set = kind === 'overlap' ? new Set([...status.overlap, ...status.outside]) : status[kind];
  select([...set].map((i) => keyOf(topo!.islands[i])), add ? 'add' : 'set');
}
function islandAtUV(u: number, v: number): Island | null {
  const md = M.model; if (!md || !topo) return null; const U = md.uv; const r = range();
  for (let t = r.start + r.count - 1; t >= r.start; t--) {
    const x0 = U[t * 6], y0 = U[t * 6 + 1], x1 = U[t * 6 + 2], y1 = U[t * 6 + 3], x2 = U[t * 6 + 4], y2 = U[t * 6 + 5];
    const d = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(d) < 1e-14) continue;
    const a = ((x1 - u) * (y2 - v) - (x2 - u) * (y1 - v)) / d, b = ((x2 - u) * (y0 - v) - (x0 - u) * (y2 - v)) / d, c = 1 - a - b;
    if (a >= 0 && b >= 0 && c >= 0) return topo.islands[topo.islandOf[t - r.start]];
  }
  return null;
}

// ---------------------------------------------------------------- the transform box (SVG over the 2D view)
let svg: SVGSVGElement | null = null;
const NS = 'http://www.w3.org/2000/svg';
function selBox(uv: Float32Array) {
  const isl = selIslands().filter((I) => !UVE.locked.has(keyOf(I))); if (!isl.length) return null;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const I of isl) for (const t of I.tris) for (let k = 0; k < 3; k++) { const x = uv[(t * 3 + k) * 2], y = uv[(t * 3 + k) * 2 + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, x1, y0, y1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
}
let boxRect: { x0: number; y0: number; x1: number; y1: number } | null = null;   // rubber band (screen)
function drawBox() {
  if (!svg) return; svg.innerHTML = '';
  const { r2 } = viewRects(); if (!r2 || !UVE.on || !M.model) return;
  svg.style.clipPath = `inset(${r2.top}px ${innerWidth - r2.right}px ${innerHeight - r2.bottom}px ${r2.left}px)`;
  const add = (tag: string, a: Record<string, any>) => { const e = document.createElementNS(NS, tag); for (const k in a) e.setAttribute(k, String(a[k])); svg!.appendChild(e); return e; };
  if (boxRect) add('rect', { x: Math.min(boxRect.x0, boxRect.x1), y: Math.min(boxRect.y0, boxRect.y1), width: Math.abs(boxRect.x1 - boxRect.x0), height: Math.abs(boxRect.y1 - boxRect.y0), class: 'uve-band' });
  const b = selBox(live || M.model.uv); if (!b) return;
  const pts = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([u, v]) => uvToScreen(u, v)!).filter(Boolean);
  if (pts.length < 4) return;
  add('polygon', { points: pts.map((p) => `${p.x},${p.y}`).join(' '), class: 'uve-box' });
  pts.forEach((p, i) => add('rect', { x: p.x - 5, y: p.y - 5, width: 10, height: 10, class: 'uve-h', 'data-h': 'c' + i }));
  const rot = rotHandle(b); if (rot) { const top = uvToScreen((b.x0 + b.x1) / 2, b.y1)!; add('line', { x1: top.x, y1: top.y, x2: rot.x, y2: rot.y, class: 'uve-box' }); add('circle', { cx: rot.x, cy: rot.y, r: 6, class: 'uve-h rot', 'data-h': 'rot' }); }
}
function rotHandle(b: { x0: number; x1: number; y0: number; y1: number }) {
  const top = uvToScreen((b.x0 + b.x1) / 2, b.y1), c = uvToScreen((b.x0 + b.x1) / 2, (b.y1 + b.y0) / 2); if (!top || !c) return null;
  const dx = top.x - c.x, dy = top.y - c.y, l = Math.hypot(dx, dy) || 1; return { x: top.x + (dx / l) * 26, y: top.y + (dy / l) * 26 };
}
function handleAt(x: number, y: number): string | null {
  if (!svg) return null;
  for (const e of Array.from(svg.querySelectorAll<SVGElement>('[data-h]'))) {
    const r = e.getBoundingClientRect(); if (x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4) return e.getAttribute('data-h');
  }
  return null;
}

// ---------------------------------------------------------------- pointer: the tools in 2D, picking and seams in 3D
type DragKind = 'move' | 'scale' | 'rot' | 'band' | 'seam' | 'seam2' | 'click3d';
let drag: null | { kind: DragKind; id: number; x: number; y: number; u0: number; v0: number; isl: Island[]; px: number; py: number; how?: 'set' | 'add' | 'toggle'; moved: boolean; seamOn?: boolean; seen?: Set<string> } = null;
const inR = (r: DOMRect | null, x: number, y: number) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
const movable = () => selIslands().filter((I) => !UVE.locked.has(keyOf(I)));
function onDown(e: PointerEvent) {
  if (!UVE.on || !M.model || !(e.target instanceof HTMLCanvasElement) || e.button !== 0 || e.altKey || nav.space || nav.mode) return;
  if (e.ctrlKey && e.altKey) return;
  const { r2, r3 } = viewRects();
  const listen = () => { window.addEventListener('pointermove', onMove, true); window.addEventListener('pointerup', onUp, true); };
  if (inR(r2, e.clientX, e.clientY)) {
    e.stopImmediatePropagation(); e.preventDefault();
    const q = screenToUV(e.clientX, e.clientY); if (!q) return; const p = { x: q.u, y: q.v };
    const base = { id: e.pointerId, x: e.clientX, y: e.clientY, u0: p.x, v0: p.y, moved: false };
    const how = e.ctrlKey ? 'toggle' as const : e.shiftKey ? 'add' as const : 'set' as const;
    if (UVE.tool === 'seam') {
      const k = edgeNearUV(e.clientX, e.clientY); if (!k) return;
      const on = !UVE.seams.has(k); toggleSeam(k, on); draw2D();
      drag = { ...base, kind: 'seam2', isl: [], px: 0, py: 0, seamOn: on, seen: new Set([k]) }; listen(); return;
    }
    const hd = handleAt(e.clientX, e.clientY); const b = selBox(M.model.uv);
    if (hd && b) { drag = { ...base, kind: hd === 'rot' ? 'rot' : 'scale', isl: movable(), px: b.cx, py: b.cy }; listen(); return; }
    const I = islandAtUV(p.x, p.y);
    if (I && how === 'toggle') { select([keyOf(I)], 'toggle'); return; }
    if (I && !UVE.sel.has(keyOf(I))) select([keyOf(I)], how);
    // Move / Rotate / Scale work from anywhere once something is selected; Select moves what you press on
    const kind: DragKind | null = UVE.tool === 'rotate' ? 'rot' : UVE.tool === 'scale' ? 'scale' : UVE.tool === 'move' || I ? 'move' : null;
    const bb = selBox(M.model.uv);
    if (kind && bb && (I || UVE.tool !== 'select')) drag = { ...base, kind, isl: movable(), px: bb.cx, py: bb.cy };
    else drag = { ...base, kind: 'band', isl: [], px: 0, py: 0, how };
    listen(); return;
  }
  if (inR(r3, e.clientX, e.clientY)) {
    const hit = raycastAt(e.clientX, e.clientY); if (!hit) return;   // the background still orbits
    e.stopImmediatePropagation(); e.preventDefault();
    if (UVE.tool === 'seam') {
      const k = edgeNear(hit.face, hit.local); if (!k) return;
      const on = !UVE.seams.has(k); toggleSeam(k, on);
      drag = { kind: 'seam', id: e.pointerId, x: e.clientX, y: e.clientY, u0: 0, v0: 0, isl: [], px: 0, py: 0, moved: false, seamOn: on, seen: new Set([k]) };
    } else drag = { kind: 'click3d', id: e.pointerId, x: e.clientX, y: e.clientY, u0: 0, v0: 0, isl: [], px: 0, py: 0, moved: false, how: e.ctrlKey ? 'toggle' : e.shiftKey ? 'add' : 'set' };
    listen();
  }
}
function onMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return; e.stopImmediatePropagation();
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
  const md = M.model; if (!md) return;
  if (drag.kind === 'seam' || drag.kind === 'seam2') {
    let k: string | null = null;
    if (drag.kind === 'seam') { const hit = raycastAt(e.clientX, e.clientY); if (hit) k = edgeNear(hit.face, hit.local); } else k = edgeNearUV(e.clientX, e.clientY);
    if (k && !drag.seen!.has(k)) { drag.seen!.add(k); toggleSeam(k, drag.seamOn!); if (drag.kind === 'seam2') draw2D(); }
    return;
  }
  if (drag.kind === 'click3d') return;
  if (drag.kind === 'band') { boxRect = { x0: drag.x, y0: drag.y, x1: e.clientX, y1: e.clientY }; drawBox(); return; }
  const q = screenToUV(e.clientX, e.clientY); if (!q || !drag.moved || !drag.isl.length) return; const p = { x: q.u, y: q.v };
  live = md.uv.slice();
  if (drag.kind === 'move') {
    let dx = p.x - drag.u0, dy = p.y - drag.v0;
    if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }   // Shift: straight across or up
    OP.transform(live, drag.isl, { dx, dy, px: 0, py: 0 });
  } else if (drag.kind === 'scale') { const f = Math.hypot(p.x - drag.px, p.y - drag.py) / Math.max(1e-9, Math.hypot(drag.u0 - drag.px, drag.v0 - drag.py)); OP.transform(live, drag.isl, { sx: f, sy: f, px: drag.px, py: drag.py }); }
  else { let a = Math.atan2(p.y - drag.py, p.x - drag.px) - Math.atan2(drag.v0 - drag.py, drag.u0 - drag.px); if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12); OP.transform(live, drag.isl, { rot: a, px: drag.px, py: drag.py }); }
  moveOverlay(); drawBox();
}
function onUp(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return; e.stopImmediatePropagation();
  window.removeEventListener('pointermove', onMove, true); window.removeEventListener('pointerup', onUp, true);
  const d = drag; drag = null;
  if (d.kind === 'band') {
    const rb = boxRect; boxRect = null;
    if (!d.moved || !rb) { if (d.how === 'set') select([], 'set'); drawBox(); return; }
    // islands with a corner inside the band
    const md = M.model!; const x0 = Math.min(rb.x0, rb.x1), x1 = Math.max(rb.x0, rb.x1), y0 = Math.min(rb.y0, rb.y1), y1 = Math.max(rb.y0, rb.y1);
    const keys: number[] = [];
    for (const I of topo?.islands || []) { let hit = false; for (const t of I.tris) { for (let k = 0; k < 3 && !hit; k++) { const s = uvToScreen(md.uv[(t * 3 + k) * 2], md.uv[(t * 3 + k) * 2 + 1]); if (s && s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1) hit = true; } if (hit) break; } if (hit) keys.push(keyOf(I)); }
    select(keys, d.how || 'set'); return;
  }
  if (d.kind === 'click3d') {
    if (d.moved) return; const hit = raycastAt(e.clientX, e.clientY); const r = range();
    if (!hit || hit.face < r.start || hit.face >= r.start + r.count || !topo) { if (d.how === 'set') select([], 'set'); return; }
    select([keyOf(topo.islands[topo.islandOf[hit.face - r.start]])], d.how || 'set'); return;
  }
  if (d.kind === 'seam' || d.kind === 'seam2') { draw2D(); renderPanel(); return; }
  if (live && d.moved) { const next = live; live = null; void edit(d.kind === 'move' ? 'Move' : d.kind === 'scale' ? 'Scale' : 'Rotate', (uv) => { uv.set(next); }); }
  else { live = null; draw2D(); drawBox(); }
}
/** The triangle edge nearest a point on it (model space): its seam key. */
function edgeNear(face: number, p: THREE.Vector3): string | null {
  const md = M.model; if (!md) return null; const P = md.pos; const { vid } = welded(P);
  let best = Infinity, bk: string | null = null; const a = new THREE.Vector3(), b = new THREE.Vector3(), line = new THREE.Line3(), q = new THREE.Vector3();
  for (let e = 0; e < 3; e++) {
    a.fromArray(P, face * 9 + e * 3); b.fromArray(P, face * 9 + ((e + 1) % 3) * 3); line.set(a, b); line.closestPointToPoint(p, true, q);
    const d = q.distanceTo(p); if (d < best) { best = d; bk = edgeKey(vid[face * 3 + e], vid[face * 3 + ((e + 1) % 3)]); }
  }
  return bk;
}
/** The UV edge under a screen point in the 2D view (within 10 px): its seam key. */
function edgeNearUV(x: number, y: number): string | null {
  const md = M.model; if (!md || !topo) return null; const U = md.uv; const { vid } = welded(md.pos); const r = range();
  let best = 10, bk: string | null = null;
  for (let t = r.start; t < r.start + r.count; t++) {
    const s = [0, 1, 2].map((k) => uvToScreen(U[(t * 3 + k) * 2], U[(t * 3 + k) * 2 + 1])!);
    if (!s[0] || Math.min(s[0].x, s[1].x, s[2].x) > x + best || Math.max(s[0].x, s[1].x, s[2].x) < x - best || Math.min(s[0].y, s[1].y, s[2].y) > y + best || Math.max(s[0].y, s[1].y, s[2].y) < y - best) continue;
    for (let e = 0; e < 3; e++) {
      const a = s[e], b = s[(e + 1) % 3]; const dx = b.x - a.x, dy = b.y - a.y; const l2 = dx * dx + dy * dy || 1e-9;
      const f = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l2)); const d = Math.hypot(a.x + dx * f - x, a.y + dy * f - y);
      if (d < best) { best = d; bk = edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)]); }
    }
  }
  return bk;
}
function toggleSeam(k: string, on: boolean) { if (on) UVE.seams.add(k); else UVE.seams.delete(k); S.dirty = true; bus.emit('dirty'); draw3D(); }
/** Seams along the UV cuts the mesh already has (a start for unwrapping again). */
function seamsFromCuts() {
  const md = M.model; if (!md || !topo) return; const { nb, vid } = welded(md.pos); const r = range(); const keys: string[] = [];
  for (let t = r.start; t < r.start + r.count; t++) for (let e = 0; e < 3; e++) {
    const o = nb[t * 3 + e]; if (o < 0) continue;
    if (o < r.start || o >= r.start + r.count || !uvJoined(md.uv, vid, t, e, o)) keys.push(edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)]));
  }
  addSeams(keys, 'along the UV cuts');
}
export function setTool(t: typeof UVE.tool) { UVE.tool = t; renderPanel(); drawBox(); }
/** The 2D view's background (only while UV Editing is open; painting always shows the texture). */
bg2DHooks.hideTex = () => UVE.on && !UVE.tex;
// a background chosen before it moved to the 2D view's bar: carry it over once
if (oldUVBg && (!S.disp.bg2d || S.disp.bg2d === 'default')) S.disp.bg2d = oldUVBg as Bg2D;
try { localStorage.removeItem('sp.uve.bg'); } catch { /* */ }
function applyBg() { apply2DBackground(); }
/** The 2D view's background (shared with painting) and whether the texture shows under the UVs here. */
export function setBg(b: Bg2D) { S.disp.bg2d = b; applyBg(); draw2D(); renderPanel(); bus.emit('display'); }
export function setTex(on: boolean) { UVE.tex = on; try { localStorage.setItem('sp.uve.tex', on ? '1' : '0'); } catch { /* */ } applyBg(); draw2D(); renderPanel(); }
export function setView(v: typeof UVE.view) { UVE.view = v; draw2D(); draw3D(); renderPanel(); }

// ---------------------------------------------------------------- keys
const TOOL_KEYS: Record<string, typeof UVE.tool> = { q: 'select', w: 'move', e: 'rotate', r: 'scale', s: 'seam' };
function onKey(e: KeyboardEvent) {
  if (!UVE.on) return; const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (document.querySelector('.menu, .modal-back')) return;   // menus and dialogs handle their own keys
  const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey;
  const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (mod && k === 'z' && !e.shiftKey) { eat(); void undo(); }
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { eat(); void redo(); }
  else if (mod && k === 'a') { eat(); select(topo?.islands.map(keyOf) || [], 'set'); }
  else if (!mod && !e.altKey && TOOL_KEYS[k]) { eat(); setTool(TOOL_KEYS[k]); }
  else if (k === 'escape' && !mod) { eat(); if (UVE.sel.size) select([], 'set'); }
  else if (k === 'enter' && !mod) { eat(); void closeUVEditor('apply'); }
}

// ---------------------------------------------------------------- whole session
async function revertOriginal() {
  const md = M.model; const o = UVE.original; if (!md || !o || o.length !== md.uv.length) { toast('There are no original UVs to go back to.'); return; }
  const sets: number[] = []; TS.sets.forEach((t, i) => { const a = t.range.start * 6, z = (t.range.start + t.range.count) * 6; for (let j = a; j < z; j++) if (o[j] !== md.uv[j]) { sets.push(i); break; } });
  if (!sets.length) { UVE.original = null; renderPanel(); toast('The UVs are the original ones.'); return; }
  UVE.undo.push(md.uv.slice()); UVE.redo = [];
  await apply(o.slice(), sets); UVE.original = null; renderPanel(); toast('Back to the original UVs', 'ok');
}

// ---------------------------------------------------------------- open / close
const listeners: (() => void)[] = [];
export function uvEditorOpen() { return UVE.on; }
/** Open the UV Editing workspace on the current texture set. */
export function openUVEditor() {
  if (UVE.on) return; const md = M.model; if (!md) { toast('Open a mesh first.'); return; }
  if (S.mode !== 'paint') { toast('UV Editing works from Texture Painting (leave Baking first).'); return; }
  if (S.disp.viewMode === '3d') setViewMode('split', false);
  try { liveHooks.settle(); } catch { /* */ }
  UVE.on = true; UVE.start = md.uv.slice(); UVE.undo = []; UVE.redo = []; UVE.sel.clear();
  const g = defaultGaps(TS.sets[TS.cur]?.res || RES); UVE.margin = g.margin; UVE.padding = g.padding;
  if (UVE.original && UVE.original.length !== md.uv.length) UVE.original = null;
  document.body.classList.add('uv-on'); setDockApp('uv'); applyBg();
  lockTools(true);
  rebuild();
  svg = document.createElementNS(NS, 'svg') as SVGSVGElement; svg.classList.add('uve-svg'); document.body.appendChild(svg);
  window.addEventListener('pointerdown', onDown, true); window.addEventListener('keydown', onKey, true);
  const offs = [
    bus.on('viewrects', () => drawBox()), bus.on('display', () => drawBox()),
    // another texture set: what was done stays applied, and the editor goes on with the new set
    bus.on('texset-switch', () => { if (!committing && UVE.on) rebind(); }),
    bus.on('mode', () => { if (S.mode !== 'paint') void closeUVEditor('apply'); }),
    bus.on('model', () => { if (!committing) shut(); }),
  ];
  const iv = setInterval(() => { if (UVE.sel.size) drawBox(); }, 120);   // follows 2D pan / zoom
  listeners.push(...offs, () => clearInterval(iv));
  redraw(); bus.emit('uvedit');
}
function rebind() {
  const md = M.model; if (!md) return;
  dropBase(); UVE.start = md.uv.slice(); UVE.undo = []; UVE.redo = []; UVE.sel.clear(); UVE.locked.clear();
  const g = defaultGaps(TS.sets[TS.cur]?.res || RES); UVE.margin = g.margin; UVE.padding = g.padding;
  rebuild(); redraw(); bus.emit('uvedit');
}
/** While the editor is open the painting tools are off (the workspace has its own). */
function lockTools(on: boolean) {
  toolLock.on = on; toolLock.why = on ? 'Painting tools are off in UV Editing (Apply or the Texture Painting tab goes back)' : '';
  document.body.classList.toggle('tools-locked', on);
  if (!on) { const cv = document.querySelector('#gl') as HTMLElement | null; if (cv) cv.style.cursor = ''; }
  bus.emit('tool');
}
/** Leave without touching the UVs (also when the mesh went away or was replaced). */
function shut() {
  UVE.on = false; drag = null; live = null; boxRect = null; applyBg();
  document.body.classList.remove('uv-on'); try { setDockApp('main'); } catch { /* */ }
  if (toolLock.on) lockTools(false);
  window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('pointermove', onMove, true); window.removeEventListener('pointerup', onUp, true);
  for (const f of listeners.splice(0)) try { f(); } catch { /* */ }
  disposeObj(o2); disposeObj(o3); o2 = o3 = null; fill2 = null; svg?.remove(); svg = null;
  dropBase(); topo = null; status = null; UVE.start = null; UVE.undo = []; UVE.redo = [];
  requestRender(); bus.emit('uvedit');
}
/** apply: keep the UVs (the original stays for Revert) · override: they become the original · cancel: back to the start. */
export async function closeUVEditor(how: 'apply' | 'override' | 'cancel') {
  if (!UVE.on) return; const md = M.model;
  if (how === 'cancel' && md && UVE.start && !same(UVE.start, md.uv)) { await apply(UVE.start); }
  if (how === 'cancel' && md && UVE.original && same(UVE.original, md.uv)) UVE.original = null;
  if (how === 'override') { UVE.original = null; S.dirty = true; toast('These are now the mesh’s original UVs', 'ok'); }
  shut();
}
/** For the panels. */
export const session = {
  get topo() { return topo; }, get status() { return status; }, selIslands, targets, undo, redo, select, selectProblem, revertOriginal,
  islandCount: () => topo?.islands.length || 0, keyOf, COL,
};
export const _test = { baseInfo, setTool, setView, setBg, setTex, fixStretch: () => act('fix'), get topo() { return topo; }, get status() { return status; }, act, edit, undo, redo, select, revertOriginal, seamsFromCuts };

// UV editor, the workspace part: a panel over the 2D view, island overlays (status colors), the transform box, seam
// marking on the 3D model, keys, and the Apply button. Everything the rest of the app calls is in index.ts, and every
// entry point is guarded there, so a failure here closes the editor instead of breaking painting.
import * as THREE from 'three';
import { h, bus } from '../util';
import { S, toolLock, liveHooks } from '../core/state';
import { M } from '../core/model';
import { RES, requestRender, modelMesh } from '../core/core';
import { TS } from '../layers/sets';
import { clearHistory } from '../core/history';
import { v2Scene, viewRects, screenToUV, uvToScreen, setViewMode, nav } from '../viewport/viewport';
import { raycastAt } from '../painting/stroke';
import { smartUnwrap } from '../baking/unwrap';
import { showMenu } from '../ui/widgets';
import { icon } from '../ui/icons';
import { toast } from '../ui/toast';
import { UVE, defaultGaps } from './state';
import { Topo, Island, buildTopo, densities, measure, charts, edgeKey, welded, uvJoined } from './topo';
import * as OP from './ops';
import { commitUV, takeBase, dropBase, hasBase, baseInfo } from './remap';
import { saveMeshAs } from './meshout';

// ---------------------------------------------------------------- session data
let topo: Topo | null = null;
/** UVs drawn by the overlay: the mesh's, or a moved copy while dragging. */
let live: Float32Array | null = null;
let status: { rel: number[]; big: Set<number>; small: Set<number>; stretch: Set<number>; overlap: Set<number>; outside: Set<number> } | null = null;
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
  const P = md.pos, U = md.uv; const { rel } = densities(topo);
  const big = new Set<number>(), small = new Set<number>(), stretch = new Set<number>(), overlap = new Set<number>(), outside = new Set<number>();
  topo.islands.forEach((I, i) => { if (rel[i] > BIG) big.add(i); else if (rel[i] < SMALL) small.add(i); if (I.minU < -1e-4 || I.minV < -1e-4 || I.maxU > 1 + 1e-4 || I.maxV > 1 + 1e-4) outside.add(i); });
  // stretch: the area-weighted ratio of the strongest to the weakest direction per island
  topo.islands.forEach((I, i) => {
    let sum = 0, all = 0;
    for (const t of I.tris) {
      const p = t * 9, u = t * 6;
      const e1 = [P[p + 3] - P[p], P[p + 4] - P[p + 1], P[p + 5] - P[p + 2]], e2 = [P[p + 6] - P[p], P[p + 7] - P[p + 1], P[p + 8] - P[p + 2]];
      const l1 = Math.hypot(e1[0], e1[1], e1[2]); const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0]; const A3 = Math.hypot(cx, cy, cz) / 2;
      const s1u = U[u + 2] - U[u], s1v = U[u + 3] - U[u + 1], s2u = U[u + 4] - U[u], s2v = U[u + 5] - U[u + 1]; const AU = Math.abs(s1u * s2v - s1v * s2u) / 2;
      if (l1 < 1e-12 || A3 < 1e-14 || AU < 1e-14) continue;
      const q1x = l1, q2x = (e2[0] * e1[0] + e2[1] * e1[1] + e2[2] * e1[2]) / l1, q2y = (2 * A3) / l1, det = q1x * q2y;
      const j11 = (s1u * q2y) / det, j12 = (s2u * q1x - s1u * q2x) / det, j21 = (s1v * q2y) / det, j22 = (s2v * q1x - s1v * q2x) / det;
      const a = j11 * j11 + j21 * j21, b = j11 * j12 + j21 * j22, c = j12 * j12 + j22 * j22; const tr = a + c, dd = Math.sqrt(Math.max(0, (a - c) ** 2 + 4 * b * b));
      const an = Math.sqrt((tr + dd) / 2) / Math.sqrt(Math.max(1e-30, (tr - dd) / 2));
      sum += an * AU; all += AU;
    }
    if (all > 0 && sum / all > STRETCH) stretch.add(i);
  });
  // overlaps: a raster of which island covers each texel center
  const N = 512; const who = new Int32Array(N * N).fill(-1);
  topo.islands.forEach((I, i) => {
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
  status = { rel, big, small, stretch, overlap, outside };
}

// ---------------------------------------------------------------- overlays: 2D islands, 3D seams and selection
let o2: THREE.Group | null = null; let fill2: THREE.Mesh | null = null; let o3: THREE.Group | null = null;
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
  topo.islands.forEach((I, i) => { const c = islandColor(i, I); for (const t of I.tris) for (let k = 0; k < 3; k++) { pos.push(U[t * 6 + k * 2], U[t * 6 + k * 2 + 1], 0); col.push(c[0], c[1], c[2]); } });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  fill2 = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.38, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
  o2 = new THREE.Group(); o2.add(fill2);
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
  const uv = md.uv.slice();
  try { if ((await fn(uv, topo)) === false) return; } catch (e: any) { console.error(e); toast(`${label} failed: ${e?.message || e}`, 'bad'); return; }
  if (same(uv, md.uv)) { toast(`${label}: nothing changed`); return; }
  UVE.undo.push(md.uv.slice()); if (UVE.undo.length > 60) UVE.undo.shift(); UVE.redo = [];
  await apply(uv);
}
async function undo() { const md = M.model; const p = UVE.undo.pop(); if (!md || !p) return; UVE.redo.push(md.uv.slice()); await apply(p); }
async function redo() { const md = M.model; const p = UVE.redo.pop(); if (!md || !p) return; UVE.undo.push(md.uv.slice()); await apply(p); }

// ---------------------------------------------------------------- actions
const packOpts = (around?: OP.Box[]): OP.PackOpts => ({ res: TS.sets[TS.cur]?.res || RES, margin: UVE.margin, padding: UVE.padding, rotate: UVE.rotate, match: UVE.match, around });
const lockedBoxes = (T: Topo, uv: Float32Array) => T.islands.filter((I) => UVE.locked.has(keyOf(I))).map((I) => { measure(I, M.model!.pos, uv); return { minU: I.minU, minV: I.minV, maxU: I.maxU, maxV: I.maxV }; });
function act(name: string): Promise<void> | void {
  const md = M.model!; const P = md.pos;
  const T = () => targets();
  switch (name) {
    case 'rotL': case 'rotR': return edit('Rotate', (uv) => { const isl = T(); if (!isl.length) return false; const c = center(isl, uv); OP.transform(uv, isl, { rot: (name === 'rotL' ? 1 : -1) * Math.PI / 2, px: c[0], py: c[1] }); });
    case 'flipU': case 'flipV': return edit('Flip', (uv) => { const isl = T(); if (!isl.length) return false; OP.flip(uv, P, isl, name === 'flipU' ? 'u' : 'v'); });
    case 'straight': return edit('Straighten', (uv) => { const isl = T(); if (!isl.length) return false; OP.straighten(uv, P, isl); });
    case 'match': return edit('Match density', (uv, t) => { const isl = T(); if (!isl.length) return false; const { avg } = densities(t); OP.matchDensity(uv, P, isl, avg || undefined); });
    case 'pack': return edit('Pack', (uv, t) => { const isl = T(); if (!isl.length) return false; OP.pack(uv, P, isl, packOpts(lockedBoxes(t, uv))); });
    case 'stack': return edit('Stack similar', (uv) => {
      const isl = T(); let n = 0; const used = new Set<Island>();
      for (const a of isl) { if (used.has(a)) continue; for (const b of isl) if (b !== a && !used.has(b) && b.tris.length === a.tris.length && Math.abs(b.area3 - a.area3) <= 0.01 * a.area3 && OP.stackOnto(uv, b, a)) { used.add(b); n++; } used.add(a); }
      if (!n) { toast('No islands of the same shape to stack (copies of a part stack: same triangles, same order).'); return false; }
      toast(`Stacked ${n} island${n === 1 ? '' : 's'} on their copies`, 'ok');
    });
    case 'unfold': return edit('Unfold', (uv) => unfold(uv, T(), true));
    case 'unwrap': return edit('Unwrap', (uv, t) => unfold(uv, T(), false, t));
    case 'auto': return edit('Auto unwrap', async (uv) => {
      const r = range(); const sub = P.slice(r.start * 9, (r.start + r.count) * 9);
      const res = await smartUnwrap(sub, TS.sets[TS.cur]?.res || RES, UVE.margin);
      uv.set(res.uv, r.start * 6);
      toast(`Auto unwrap: ${res.charts} island${res.charts === 1 ? '' : 's'} (${res.method === 'xatlas' ? 'xatlas' : 'quick projection'})`, 'ok');
    });
  }
}
function center(isl: Island[], uv: Float32Array): [number, number] {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const I of isl) { measure(I, M.model!.pos, uv); x0 = Math.min(x0, I.minU); x1 = Math.max(x1, I.maxU); y0 = Math.min(y0, I.minV); y1 = Math.max(y1, I.maxV); }
  return [(x0 + x1) / 2, (y0 + y1) / 2];
}
/**
 * Lay islands flat (LSCM). keepCuts: relax inside the cuts they have (Unfold); otherwise cut only at seams (Unwrap),
 * scale to the set's average texel density and, when the whole set was unwrapped, pack.
 */
function unfold(uv: Float32Array, isl: Island[], keepCuts: boolean, T?: Topo) {
  const md = M.model!; const P = md.pos; if (!isl.length) return false;
  const tris = isl.flatMap((I) => I.tris);
  const avg = topo ? densities(topo).avg : 0; const all3 = (topo?.islands || []).reduce((a, I) => a + I.area3, 0);
  const dens = avg || 0.7 / Math.sqrt(Math.max(1e-12, all3));   // UV units per model unit
  const cs = charts(P, uv, tris, UVE.seams, keepCuts);
  let closed = 0, done = 0;
  for (const c of cs) {
    if (!c.open) { closed++; continue; }
    const f = OP.lscm(P, c.tris, c.corner, c.nverts);
    // the chart's old place and size (relax keeps them; unwrap uses the average density)
    let a3 = 0, au = 0, cx = 0, cy = 0, n = 0;
    for (const t of c.tris) { for (let k = 0; k < 3; k++) { cx += uv[(t * 3 + k) * 2]; cy += uv[(t * 3 + k) * 2 + 1]; n++; } }
    cx /= n; cy /= n;
    const tmp: Island = { id: 0, tris: c.tris, area3: 0, areaUV: 0, cx: 0, cy: 0, minU: 0, minV: 0, maxU: 0, maxV: 0 };
    measure(tmp, P, uv); au = tmp.areaUV; a3 = tmp.area3;
    c.tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = c.corner[q * 3 + k]; uv[(t * 3 + k) * 2] = f[v * 2]; uv[(t * 3 + k) * 2 + 1] = f[v * 2 + 1]; } });
    measure(tmp, P, uv);
    const want = keepCuts && au > 1e-12 ? Math.sqrt(au / Math.max(1e-20, tmp.areaUV)) : dens * Math.sqrt(a3 / Math.max(1e-20, tmp.areaUV));
    OP.transform(uv, [tmp], { sx: want, sy: want, px: tmp.cx, py: tmp.cy, dx: cx - tmp.cx, dy: cy - tmp.cy });
    done++;
  }
  if (closed) toast(closed === 1 ? 'One part is a closed surface: mark a seam to open it (it kept its UVs).' : `${closed} parts are closed surfaces: mark seams to open them (they kept their UVs).`, 'bad', undefined, 8000);
  if (!done) return false;
  if (!keepCuts && T && (!UVE.sel.size || UVE.sel.size === T.islands.length)) {
    const r = range(); const nt = buildTopo(md.pos, uv, r.start, r.count);
    OP.pack(uv, P, nt.islands, packOpts());
  }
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

// ---------------------------------------------------------------- pointer: 2D islands, 3D picking and seams
let drag: null | { kind: 'move' | 'scale' | 'rot' | 'band' | 'seam' | 'click3d'; id: number; x: number; y: number; u0: number; v0: number; isl: Island[]; px: number; py: number; add?: boolean; how?: 'set' | 'add' | 'toggle'; moved: boolean; seamOn?: boolean; seen?: Set<string> } = null;
const inR = (r: DOMRect | null, x: number, y: number) => !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
function onDown(e: PointerEvent) {
  if (!UVE.on || !M.model || !(e.target instanceof HTMLCanvasElement) || e.button !== 0 || e.altKey || nav.space || nav.mode) return;
  if (e.ctrlKey && e.altKey) return;
  const { r2, r3 } = viewRects();
  if (inR(r2, e.clientX, e.clientY)) {
    e.stopImmediatePropagation(); e.preventDefault();
    const q = screenToUV(e.clientX, e.clientY); if (!q) return; const p = { x: q.u, y: q.v };
    const base = { id: e.pointerId, x: e.clientX, y: e.clientY, u0: p.x, v0: p.y, moved: false };
    const hd = handleAt(e.clientX, e.clientY); const b = selBox(M.model.uv);
    const movable = selIslands().filter((I) => !UVE.locked.has(keyOf(I)));
    if (hd && b) { drag = { ...base, kind: hd === 'rot' ? 'rot' : 'scale', isl: movable, px: b.cx, py: b.cy }; }
    else {
      const I = islandAtUV(p.x, p.y);
      if (I) {
        const k = keyOf(I); const how = e.ctrlKey ? 'toggle' : e.shiftKey ? 'add' : 'set';
        if (how === 'toggle') { select([k], 'toggle'); drag = null; return; }
        if (!UVE.sel.has(k)) select([k], how);
        drag = { ...base, kind: 'move', isl: selIslands().filter((J) => !UVE.locked.has(keyOf(J))), px: 0, py: 0 };
      } else drag = { ...base, kind: 'band', isl: [], px: 0, py: 0, how: e.shiftKey ? 'add' : e.ctrlKey ? 'toggle' : 'set' };
    }
    window.addEventListener('pointermove', onMove, true); window.addEventListener('pointerup', onUp, true);
    return;
  }
  if (inR(r3, e.clientX, e.clientY)) {
    const hit = raycastAt(e.clientX, e.clientY); if (!hit) return;   // the background still orbits nothing: leave it
    e.stopImmediatePropagation(); e.preventDefault();
    if (UVE.seamTool) {
      const k = edgeNear(hit.face, hit.local); if (!k) return;
      const on = !UVE.seams.has(k); toggleSeam(k, on);
      drag = { kind: 'seam', id: e.pointerId, x: e.clientX, y: e.clientY, u0: 0, v0: 0, isl: [], px: 0, py: 0, moved: false, seamOn: on, seen: new Set([k]) };
    } else drag = { kind: 'click3d', id: e.pointerId, x: e.clientX, y: e.clientY, u0: 0, v0: 0, isl: [], px: 0, py: 0, moved: false, how: e.ctrlKey ? 'toggle' : e.shiftKey ? 'add' : 'set' };
    window.addEventListener('pointermove', onMove, true); window.addEventListener('pointerup', onUp, true);
  }
}
function onMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.id) return; e.stopImmediatePropagation();
  if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3) drag.moved = true;
  const md = M.model; if (!md) return;
  if (drag.kind === 'seam') { const hit = raycastAt(e.clientX, e.clientY); if (!hit) return; const k = edgeNear(hit.face, hit.local); if (k && !drag.seen!.has(k)) { drag.seen!.add(k); toggleSeam(k, drag.seamOn!); } return; }
  if (drag.kind === 'click3d') return;
  if (drag.kind === 'band') { boxRect = { x0: drag.x, y0: drag.y, x1: e.clientX, y1: e.clientY }; drawBox(); return; }
  const q = screenToUV(e.clientX, e.clientY); if (!q || !drag.moved || !drag.isl.length) return; const p = { x: q.u, y: q.v };
  live = md.uv.slice();
  if (drag.kind === 'move') OP.transform(live, drag.isl, { dx: p.x - drag.u0, dy: p.y - drag.v0, px: 0, py: 0 });
  else if (drag.kind === 'scale') { const f = Math.hypot(p.x - drag.px, p.y - drag.py) / Math.max(1e-9, Math.hypot(drag.u0 - drag.px, drag.v0 - drag.py)); OP.transform(live, drag.isl, { sx: f, sy: f, px: drag.px, py: drag.py }); }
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
  if (d.kind === 'seam') { draw2D(); renderPanel(); return; }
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
function toggleSeam(k: string, on: boolean) { if (on) UVE.seams.add(k); else UVE.seams.delete(k); S.dirty = true; bus.emit('dirty'); draw3D(); }
/** Seams along the UV cuts the mesh already has (a start for unwrapping again). */
function seamsFromCuts() {
  const md = M.model; if (!md || !topo) return; const { nb, vid } = welded(md.pos); const r = range(); let n = 0;
  for (let t = r.start; t < r.start + r.count; t++) for (let e = 0; e < 3; e++) {
    const o = nb[t * 3 + e]; if (o < 0) continue;
    if (o < r.start || o >= r.start + r.count || !uvJoined(md.uv, vid, t, e, o)) { const k = edgeKey(vid[t * 3 + e], vid[t * 3 + ((e + 1) % 3)]); if (!UVE.seams.has(k)) { UVE.seams.add(k); n++; } }
  }
  S.dirty = true; draw2D(); draw3D(); renderPanel(); toast(n ? `Marked ${n} seam edge${n === 1 ? '' : 's'} along the UV cuts` : 'Every UV cut is already a seam');
}

// ---------------------------------------------------------------- keys
function onKey(e: KeyboardEvent) {
  if (!UVE.on) return; const t = e.target as HTMLElement;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (document.querySelector('.menu, .modal-back, .dlg-back')) return;   // menus and dialogs handle their own keys
  const k = e.key.toLowerCase(); const mod = e.ctrlKey || e.metaKey;
  const eat = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (mod && k === 'z' && !e.shiftKey) { eat(); void undo(); }
  else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) { eat(); void redo(); }
  else if (mod && k === 'a') { eat(); select(topo?.islands.map(keyOf) || [], 'set'); }
  else if (k === 'escape' && !mod) { eat(); if (UVE.sel.size) select([], 'set'); else void closeUVEditor('apply'); }
  else if (k === 'enter' && !mod) { eat(); void closeUVEditor('apply'); }
}

// ---------------------------------------------------------------- the panel
let panel: HTMLElement | null = null;
const store = { get: (k: string, d: any) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set: (k: string, v: any) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* */ } } };
/** Where the panel sits: an offset from the 2D view's top right corner (dragged by its head), and folded or not. */
let pos: { dx: number; dy: number } = store.get('sp.uve.pos', { dx: 10, dy: 40 }); let folded: boolean = store.get('sp.uve.fold', false);
function placePanel() {
  if (!panel) return; const { r2 } = viewRects(); panel.hidden = !r2 || !UVE.on; if (!r2) return;
  const w = panel.offsetWidth || 260;
  const x = Math.max(r2.left, Math.min(r2.right - 40, r2.right - w - pos.dx)), y = Math.max(r2.top, Math.min(r2.bottom - 30, r2.top + pos.dy));
  panel.style.left = x + 'px'; panel.style.top = y + 'px'; panel.style.maxHeight = Math.max(120, r2.bottom - y - 10) + 'px';
}
function dragPanel(e: PointerEvent) {
  if (e.button !== 0 || (e.target as HTMLElement).closest('button') || !panel) return;
  e.preventDefault(); const x0 = e.clientX, y0 = e.clientY, p0 = { ...pos };
  const mv = (m: PointerEvent) => { pos = { dx: p0.dx - (m.clientX - x0), dy: p0.dy + (m.clientY - y0) }; placePanel(); };
  const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); store.set('sp.uve.pos', pos); };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
}
const b = (label: string, run: () => any, title = '', cls = '') => h('button.uve-b' + (cls ? '.' + cls : ''), { type: 'button', text: label, title, onclick: () => { try { const r = run(); if (r?.catch) r.catch((err: any) => toast(String(err?.message || err), 'bad')); } catch (err: any) { toast(String(err?.message || err), 'bad'); } } });
const num = (label: string, get: () => number, set: (v: number) => void, title: string) => {
  const i = h('input.uve-num', { type: 'number', min: 0, max: 256, step: 1, value: get(), title }) as HTMLInputElement;
  i.addEventListener('change', () => { const v = Math.max(0, Math.min(256, Math.round(+i.value || 0))); set(v); i.value = String(v); });
  i.addEventListener('keydown', (e) => e.stopPropagation());
  return h('label.uve-f', { title }, h('span', { text: label }), i, h('span.dim', { text: 'px' }));
};
const chk = (label: string, get: () => boolean, set: (v: boolean) => void, title: string) => {
  const c = h('input', { type: 'checkbox', checked: get() }) as HTMLInputElement; c.addEventListener('change', () => set(c.checked));
  return h('label.uve-c', { title }, c, h('span', { text: label }));
};
function renderPanel() {
  if (!panel || !UVE.on) return;
  const st = status; const n = topo?.islands.length || 0; const set = TS.sets[TS.cur];
  const chip = (kind: 'big' | 'small' | 'stretch' | 'overlap', label: string, c: number[], count: number, title: string) =>
    h('button.uve-chip' + (count ? '' : '.none'), { type: 'button', title: title + '\nClick: select them · Shift+click: add them', onclick: (e: MouseEvent) => selectProblem(kind, e.shiftKey) },
      h('i', { style: { background: `rgb(${c.map((x) => Math.round(x * 255)).join(',')})` } }), h('span', { text: `${label} ${count}` }));
  const ov = st ? new Set([...st.overlap, ...st.outside]).size : 0;
  const more = h('button.uve-more', { type: 'button', title: 'More ways to apply or save', html: icon('chevronDown', 12) });
  more.addEventListener('click', () => {
    const r = more.getBoundingClientRect();
    showMenu([
      { label: 'Apply (keep the original UVs to go back to)', run: () => closeUVEditor('apply') },
      { label: 'Apply as the original UVs (update this project’s mesh)', run: () => closeUVEditor('override') },
      { sep: true },
      { label: 'Save as a new mesh: OBJ…', run: () => saveMeshAs('obj') },
      { label: 'Save as a new mesh: glTF (.glb)…', run: () => saveMeshAs('glb') },
      { sep: true },
      { label: 'Cancel: back to the UVs from before this session', run: () => closeUVEditor('cancel') },
    ], r.left, r.top);
    // open upward, like the Bake button's menu
    const m = document.querySelector('.menu') as HTMLElement | null; if (m) { m.style.top = Math.max(4, r.top - m.offsetHeight - 4) + 'px'; m.style.left = Math.max(4, Math.min(innerWidth - m.offsetWidth - 4, r.right - m.offsetWidth)) + 'px'; }
  });
  panel.innerHTML = ''; panel.classList.toggle('folded', folded);
  const head = h('div.uve-head', { title: 'Drag to move the panel' }, h('button.ib.mini.uve-fold', { type: 'button', title: folded ? 'Show the tools' : 'Fold the panel (the actions stay a click away)', html: icon('chevronDown', 12), onclick: () => { folded = !folded; store.set('sp.uve.fold', folded); renderPanel(); } }),
    h('b', { text: 'UV editor' }), h('span.dim.uve-set', { text: set ? set.name : '' }), h('div.grow'),
    h('button.ib.mini', { type: 'button', title: 'Close (Apply)', html: icon('close', 12), onclick: () => closeUVEditor('apply') }));
  head.addEventListener('pointerdown', dragPanel);
  panel.append(head);
  if (folded) { panel.append(h('div.uve-foot.folded', {}, h('span.dim', { text: `${n} island${n === 1 ? '' : 's'}${UVE.sel.size ? ` · ${UVE.sel.size} sel.` : ''}` }), h('div.grow'), h('div.uve-split', {}, h('button.uve-apply', { type: 'button', text: 'Apply', onclick: () => closeUVEditor('apply') }), more))); placePanel(); return; }
  panel.append(
    h('div.uve-sec', {},
      h('div.uve-l', { text: `${n} island${n === 1 ? '' : 's'}${UVE.sel.size ? ` · ${UVE.sel.size} selected` : ''}${UVE.locked.size ? ` · ${UVE.locked.size} locked` : ''}` }),
      h('div.uve-chips', {},
        chip('big', 'Too big', COL.big, st?.big.size || 0, 'More texels per model unit than the average (×1.5 and up): sharper than the rest'),
        chip('small', 'Too small', COL.small, st?.small.size || 0, 'Fewer texels per model unit than the average (×0.67 and down): blurrier than the rest'),
        chip('stretch', 'Stretched', COL.stretch, st?.stretch.size || 0, 'Squashed one way (1.5× and up): paint smears along it'),
        chip('overlap', 'Overlapping', COL.overlap, ov, 'On top of another island or outside the 0–1 square: they share texels'))),
    h('div.uve-sec', {}, h('div.uve-t', { text: 'Select' }), h('div.uve-row', {},
      b('All', () => select(topo?.islands.map(keyOf) || [], 'set'), 'Ctrl+A'), b('None', () => select([], 'set'), 'Esc'),
      b('Invert', () => select((topo?.islands || []).map(keyOf).filter((k) => !UVE.sel.has(k)), 'set')),
      b('Lock', () => { for (const k of UVE.sel) UVE.locked.add(k); redraw(); }, 'Locked islands stay where they are: actions and packing leave them alone'),
      b('Unlock', () => { if (UVE.sel.size) for (const k of UVE.sel) UVE.locked.delete(k); else UVE.locked.clear(); redraw(); }, 'Unlock the selected islands (all when nothing is selected)'))),
    h('div.uve-sec', {}, h('div.uve-t', { text: 'Arrange' }), h('div.uve-row', {},
      b('⟲ 90°', () => act('rotL'), 'Turn left a quarter'), b('⟳ 90°', () => act('rotR'), 'Turn right a quarter'),
      b('Flip U', () => act('flipU'), 'Mirror across'), b('Flip V', () => act('flipV'), 'Mirror up and down'),
      b('Straighten', () => act('straight'), 'Turn each island to its smallest box, long side across'),
      b('Match density', () => act('match'), 'Same texels per model unit for every island (the set’s average)'),
      b('Stack similar', () => act('stack'), 'Put copies of the same part on top of each other (they share texels)'))),
    h('div.uve-sec', {}, h('div.uve-t', { text: 'Pack' }),
      h('div.uve-row', {}, num('Margin', () => UVE.margin, (v) => { UVE.margin = v; }, 'Pixels between islands at this texture set’s size'), num('Padding', () => UVE.padding, (v) => { UVE.padding = v; }, 'Pixels from the texture’s edges')),
      h('div.uve-row', {}, chk('Rotate', () => UVE.rotate, (v) => { UVE.rotate = v; }, 'Islands may turn to fit better'), chk('Match density first', () => UVE.match, (v) => { UVE.match = v; }, 'Even out texel density before packing'),
        h('div.grow'), b('Pack', () => act('pack'), 'Fit the islands (the selection, or every unlocked one) into the square, as large as they go, around locked ones', 'pri'))),
    h('div.uve-sec', {}, h('div.uve-t', { text: 'Unwrap' }),
      h('div.uve-row', {},
        h('button.uve-b' + (UVE.seamTool ? '.on' : ''), { type: 'button', text: UVE.seamTool ? 'Marking seams…' : 'Mark seams', title: 'Click or drag over the 3D model’s edges to mark seams (again to clear them). Clicking the model otherwise selects islands', onclick: () => { UVE.seamTool = !UVE.seamTool; renderPanel(); } }),
        h('span.dim', { text: `${UVE.seams.size} edge${UVE.seams.size === 1 ? '' : 's'}` }),
        b('From UV cuts', seamsFromCuts, 'Mark seams wherever the UVs are already cut'),
        b('Clear', () => { UVE.seams.clear(); S.dirty = true; draw2D(); draw3D(); renderPanel(); }, 'Remove every seam')),
      h('div.uve-row', {},
        b('Unwrap', () => act('unwrap'), 'Lay the islands flat again, cut only at seams (the whole set when nothing is selected: then packed)'),
        b('Unfold', () => act('unfold'), 'Relax the islands inside their current cuts and seams (less stretch, same place)'),
        b('Auto unwrap', () => act('auto'), 'New UVs for the whole set with xatlas, packed with the margin above'))),
    h('div.uve-foot', {},
      h('button.ib.mini', { type: 'button', title: 'Undo (Ctrl+Z)', html: icon('undo', 14), disabled: !UVE.undo.length, onclick: () => undo() }),
      h('button.ib.mini', { type: 'button', title: 'Redo (Ctrl+Shift+Z)', html: icon('redo', 14), disabled: !UVE.redo.length, onclick: () => redo() }),
      b('Revert to original', () => revertOriginal(), UVE.original ? 'Back to the UVs the mesh had before it was first edited here (paint follows)' : 'No original kept: the UVs have not been edited, or they were made the original', UVE.original ? '' : 'dis'),
      h('div.grow'),
      h('div.uve-split', {}, h('button.uve-apply', { type: 'button', text: 'Apply', title: 'Keep these UVs (Enter). The original UVs stay in the project until you make these the original', onclick: () => closeUVEditor('apply') }), more)),
    h('div.uve-tip.dim', { text: 'Drag islands to move · box handles scale, the dot turns (Shift: 15°) · Shift / Ctrl+click add / toggle · Edits here clear the paint history.' }));
  placePanel();
}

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
export function openUVEditor() {
  if (UVE.on) return; const md = M.model; if (!md) { toast('Open a mesh first.'); return; }
  if (S.mode !== 'paint') { toast('The UV editor works in painting mode.'); return; }
  if (S.disp.viewMode === '3d') setViewMode('split', false);
  try { liveHooks.settle(); } catch { /* */ }
  lockTools(true);
  UVE.on = true; UVE.start = md.uv.slice(); UVE.undo = []; UVE.redo = []; UVE.sel.clear();
  const g = defaultGaps(TS.sets[TS.cur]?.res || RES); UVE.margin = g.margin; UVE.padding = g.padding;
  if (UVE.original && UVE.original.length !== md.uv.length) UVE.original = null;
  rebuild();
  panel = h('div.uve-panel', { role: 'dialog', 'aria-label': 'UV editor' }); document.body.appendChild(panel);
  panel.addEventListener('pointerdown', (e) => e.stopPropagation());
  svg = document.createElementNS(NS, 'svg') as SVGSVGElement; svg.classList.add('uve-svg'); document.body.appendChild(svg);
  window.addEventListener('pointerdown', onDown, true); window.addEventListener('keydown', onKey, true);
  const offs = [
    bus.on('viewrects', () => { placePanel(); drawBox(); }), bus.on('display', () => { placePanel(); drawBox(); }),
    bus.on('texset-switch', () => { if (!committing) void closeUVEditor('apply'); }),
    bus.on('mode', () => { if (S.mode !== 'paint') void closeUVEditor('apply'); }),
    bus.on('model', () => { if (!committing) shut(); }),
  ];
  const tick = () => drawBox(); const iv = setInterval(() => { if (UVE.sel.size) tick(); }, 120);   // follows 2D pan / zoom
  listeners.push(...offs, () => clearInterval(iv), () => window.removeEventListener('resize', placePanel));
  window.addEventListener('resize', placePanel);
  redraw(); bus.emit('uvedit');
}
/** Leave without touching the UVs (the mesh went away or was replaced). */
/** While the editor is open the pointer is a plain pointer: no tool, no brush ring, tool buttons grayed out. */
function lockTools(on: boolean) {
  toolLock.on = on; toolLock.why = on ? 'Tools are off while the UV editor is open (Apply or Enter closes it)' : '';
  document.body.classList.toggle('tools-locked', on);
  if (!on) { const cv = document.querySelector('#gl') as HTMLElement | null; if (cv) cv.style.cursor = ''; }
  bus.emit('tool');
}
function shut() {
  if (toolLock.on) lockTools(false);
  UVE.on = false; UVE.seamTool = false; drag = null; live = null; boxRect = null;
  window.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('pointermove', onMove, true); window.removeEventListener('pointerup', onUp, true);
  for (const f of listeners.splice(0)) try { f(); } catch { /* */ }
  disposeObj(o2); disposeObj(o3); o2 = o3 = null; fill2 = null; panel?.remove(); panel = null; svg?.remove(); svg = null;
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
export const _test = { baseInfo, get topo() { return topo; }, get status() { return status; }, act, edit, undo, redo, select, revertOriginal, seamsFromCuts };

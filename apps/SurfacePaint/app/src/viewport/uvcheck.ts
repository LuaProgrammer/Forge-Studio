// UV check: overlays on the 2D view (the UV editor) that show how good the current texture set's UVs are.
//   seams    island borders: cuts through the mesh (orange) and the mesh's own open edges (gray)
//   stretch  how much each triangle is squashed one way (blue none … red strong)
//   density  texels per model unit against the set's average (blue fewer / blurrier … red more / sharper)
//   overlap  places where UV islands lie on top of each other (red): they share their texels
// Everything is worked out once per mesh and texture set; the legend in the 2D view's corner gives the numbers.
import * as THREE from 'three';
import { h, bus } from '../util';
import { M } from '../core/model';
import { RES, requestRender } from '../core/core';
import { TS } from '../layers/sets';
import { v2Scene, viewRects } from './viewport';

export type UVCheck = 'off' | 'seams' | 'stretch' | 'density' | 'overlap';
export const UV_CHECKS: { v: UVCheck; l: string; title: string }[] = [
  { v: 'off', l: 'UV check: off', title: 'No UV overlay' },
  { v: 'seams', l: 'Seams', title: 'Island borders: cuts through the mesh in orange, the mesh’s open edges in gray' },
  { v: 'stretch', l: 'Stretch', title: 'How much each triangle is squashed one way: blue none, red strong' },
  { v: 'density', l: 'Texel density', title: 'Texels per model unit against the average: blue fewer (blurrier), red more (sharper)' },
  { v: 'overlap', l: 'Overlaps', title: 'Islands lying on top of each other (they share texels): red' },
];
let mode: UVCheck = (() => { try { return (localStorage.getItem('sp.uvcheck') as UVCheck) || 'off'; } catch { return 'off'; } })();
export const uvCheck = () => mode;

let obj: THREE.Object3D | null = null; let legend: HTMLElement | null = null;
let stats: { key: string; data: Analysis } | null = null;

interface Analysis {
  tris: number[]; aniso: Float32Array; scale: Float32Array; avgScale: number; areaUV: number;
  seams: number[]; borders: number[]; islands: number; overlapPx: number; coveredPx: number; overlapTex: Uint8Array; N: number;
}

/** The triangles of the current texture set (all when there is one set). */
function setTris(): number[] {
  const md = M.model!; const T = md.uv.length / 6; const set = TS.sets.length > 1 ? TS.cur : -1; const out: number[] = [];
  for (let t = 0; t < T; t++) if (set < 0 || !md.setOf || md.setOf[t] === set) out.push(t);
  return out;
}

function analyze(): Analysis {
  const md = M.model!; const P = md.pos, U = md.uv; const tris = setTris(); const n = tris.length;
  const aniso = new Float32Array(n), scale = new Float32Array(n);
  let sumA3 = 0, sumAU = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), x = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    const t = tris[i];
    a.fromArray(P, t * 9); b.fromArray(P, t * 9 + 3); c.fromArray(P, t * 9 + 6);
    e1.subVectors(b, a); e2.subVectors(c, a);
    const l1 = e1.length(); const A3 = x.crossVectors(e1, e2).length() / 2;
    const s1u = U[t * 6 + 2] - U[t * 6], s1v = U[t * 6 + 3] - U[t * 6 + 1], s2u = U[t * 6 + 4] - U[t * 6], s2v = U[t * 6 + 5] - U[t * 6 + 1];
    const AU = Math.abs(s1u * s2v - s1v * s2u) / 2;
    if (l1 < 1e-12 || A3 < 1e-14 || AU < 1e-14) { aniso[i] = -1; scale[i] = 0; continue; }
    // the triangle laid flat (q1 on the x axis), and the map from it to UV: J = S · Q⁻¹
    const q1x = l1, q2x = e2.dot(e1) / l1, q2y = (2 * A3) / l1;
    const det = q1x * q2y;
    const j11 = (s1u * q2y) / det, j12 = (s2u * q1x - s1u * q2x) / det, j21 = (s1v * q2y) / det, j22 = (s2v * q1x - s1v * q2x) / det;
    // its two singular values: how far UV stretches along the strongest and weakest direction
    const p = j11 * j11 + j21 * j21, q = j11 * j12 + j21 * j22, r = j12 * j12 + j22 * j22;
    const tr = p + r, dd = Math.sqrt(Math.max(0, (p - r) * (p - r) + 4 * q * q));
    const smax = Math.sqrt((tr + dd) / 2), smin = Math.sqrt(Math.max(1e-30, (tr - dd) / 2));
    aniso[i] = smax / smin; scale[i] = Math.sqrt(AU / A3);
    sumA3 += A3; sumAU += AU;
  }
  const avgScale = sumA3 > 0 ? Math.sqrt(sumAU / sumA3) : 0;

  // island borders: an edge that no other triangle shares in UV; a seam when the mesh does continue across it
  const bb = new THREE.Box3(); for (const t of tris) for (let k = 0; k < 3; k++) bb.expandByPoint(a.fromArray(P, t * 9 + k * 3));
  const q3 = 1e5 / (bb.getSize(a).length() || 1);
  const pk = (t: number, k: number) => Math.round(P[t * 9 + k * 3] * q3) + ',' + Math.round(P[t * 9 + k * 3 + 1] * q3) + ',' + Math.round(P[t * 9 + k * 3 + 2] * q3);
  const uk = (t: number, k: number) => Math.round(U[t * 6 + k * 2] * 1e5) + ',' + Math.round(U[t * 6 + k * 2 + 1] * 1e5);
  const pair = (x1: string, x2: string) => (x1 < x2 ? x1 + '|' + x2 : x2 + '|' + x1);
  const cnt3 = new Map<string, number>(), cntU = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const t = tris[i];
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3;
      const e3 = pair(pk(t, k), pk(t, k2)); cnt3.set(e3, (cnt3.get(e3) || 0) + 1);
      const eu = pair(uk(t, k), uk(t, k2)); const l = cntU.get(eu); if (l) l.push(i); else cntU.set(eu, [i]);
    }
  }
  // islands: triangles joined through shared UV edges
  const par = new Int32Array(n).map((_, i) => i);
  const find = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (const l of cntU.values()) for (let j = 1; j < l.length; j++) { const ra = find(l[0]), rb = find(l[j]); if (ra !== rb) par[ra] = rb; }
  let islands = 0; for (let i = 0; i < n; i++) if (find(i) === i) islands++;
  const seams: number[] = [], borders: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = tris[i];
    for (let k = 0; k < 3; k++) {
      const k2 = (k + 1) % 3;
      if ((cntU.get(pair(uk(t, k), uk(t, k2)))?.length || 0) !== 1) continue;
      const list = (cnt3.get(pair(pk(t, k), pk(t, k2))) || 0) > 1 ? seams : borders;
      list.push(U[t * 6 + k * 2], U[t * 6 + k * 2 + 1], 0, U[t * 6 + k2 * 2], U[t * 6 + k2 * 2 + 1], 0);
    }
  }

  // overlaps: count the triangles over each texel's center (at most 1024 across)
  const N = Math.min(1024, RES); const cover = new Uint8Array(N * N);
  for (const t of tris) {
    const x0 = U[t * 6] * N, y0 = U[t * 6 + 1] * N, x1 = U[t * 6 + 2] * N, y1 = U[t * 6 + 3] * N, x2 = U[t * 6 + 4] * N, y2 = U[t * 6 + 5] * N;
    const area = (x1 - x0) * (y2 - y0) - (x2 - x0) * (y1 - y0); if (Math.abs(area) < 1e-9) continue;
    const s = area > 0 ? 1 : -1;
    const minx = Math.max(0, Math.floor(Math.min(x0, x1, x2))), maxx = Math.min(N - 1, Math.ceil(Math.max(x0, x1, x2)));
    const miny = Math.max(0, Math.floor(Math.min(y0, y1, y2))), maxy = Math.min(N - 1, Math.ceil(Math.max(y0, y1, y2)));
    for (let py = miny; py <= maxy; py++) for (let px = minx; px <= maxx; px++) {
      const cx = px + 0.5, cy = py + 0.5;
      const w0 = s * ((x1 - cx) * (y2 - cy) - (x2 - cx) * (y1 - cy)), w1 = s * ((x2 - cx) * (y0 - cy) - (x0 - cx) * (y2 - cy)), w2 = s * ((x0 - cx) * (y1 - cy) - (x1 - cx) * (y0 - cy));
      // strictly inside: a texel exactly on a shared edge is not counted twice
      if (w0 > 1e-7 && w1 > 1e-7 && w2 > 1e-7) { const o = py * N + px; if (cover[o] < 255) cover[o]++; }
    }
  }
  const tex = new Uint8Array(N * N * 4); let overlapPx = 0, coveredPx = 0;
  for (let i = 0; i < N * N; i++) {
    if (cover[i]) coveredPx++;
    if (cover[i] > 1) { overlapPx++; tex[i * 4] = 255; tex[i * 4 + 1] = 40; tex[i * 4 + 2] = 40; tex[i * 4 + 3] = 200; }
  }
  return { tris, aniso, scale, avgScale, areaUV: sumAU, seams, borders, islands, overlapPx, coveredPx, overlapTex: tex, N };
}

const ramp = (t: number, stops: [number, number, number][]) => {
  t = Math.max(0, Math.min(1, t)) * (stops.length - 1); const i = Math.min(stops.length - 2, Math.floor(t)), f = t - i;
  return stops[i].map((v, k) => v + (stops[i + 1][k] - v) * f) as [number, number, number];
};
const STRETCH: [number, number, number][] = [[0.15, 0.35, 1], [0.1, 0.8, 0.9], [0.2, 0.85, 0.3], [1, 0.85, 0.1], [1, 0.15, 0.1]];
const DENSITY: [number, number, number][] = [[0.15, 0.35, 1], [0.45, 0.7, 1], [0.85, 0.85, 0.85], [1, 0.6, 0.35], [1, 0.15, 0.1]];

function triMesh(d: Analysis, color: (i: number) => [number, number, number] | null) {
  const md = M.model!; const U = md.uv; const pos: number[] = [], col: number[] = [];
  d.tris.forEach((t, i) => {
    const c = color(i) || [0.4, 0.4, 0.4];
    for (let k = 0; k < 3; k++) { pos.push(U[t * 6 + k * 2], U[t * 6 + k * 2 + 1], 0); col.push(...c); }
  });
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.62, depthTest: false, depthWrite: false, side: THREE.DoubleSide }));
}
function lines(arr: number[], color: string, opacity = 1) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  return new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false }));
}
const pct = (x: number) => (x < 0.001 ? '0' : x < 0.01 ? '<1' : Math.round(x * 100).toString()) + ' %';

function build(): { o: THREE.Object3D; legend: HTMLElement } | null {
  const md = M.model; if (!md || mode === 'off') return null;
  const key = md.geometry?.uuid + ':' + TS.cur + ':' + RES + ':' + (md.uv.length);
  if (stats?.key !== key) stats = { key, data: analyze() };
  const d = stats.data; const g = new THREE.Group(); let leg: HTMLElement;
  if (mode === 'seams') {
    if (d.borders.length) g.add(lines(d.borders, '#9a9a9a', 0.9));
    g.add(lines(d.seams, '#ff8a1f'));
    leg = h('div', {}, h('b', { text: 'Seams' }), h('div', {}, sw('#ff8a1f'), ` Cuts: ${d.seams.length / 6} edges`), d.borders.length ? h('div', {}, sw('#9a9a9a'), ` Open mesh edges: ${d.borders.length / 6}`) : '',
      h('div.dim', { text: `${d.islands} UV island${d.islands === 1 ? '' : 's'}` }));
  } else if (mode === 'stretch') {
    g.add(triMesh(d, (i) => (d.aniso[i] < 0 ? null : ramp(Math.log(d.aniso[i]) / Math.log(3), STRETCH))));
    // share of the UV area stretched more than 1.5×
    let bad = 0, all = 0; d.tris.forEach((t, i) => { if (d.aniso[i] < 0) return; const U = M.model!.uv; const A = Math.abs((U[t * 6 + 2] - U[t * 6]) * (U[t * 6 + 5] - U[t * 6 + 1]) - (U[t * 6 + 4] - U[t * 6]) * (U[t * 6 + 3] - U[t * 6 + 1])); all += A; if (d.aniso[i] > 1.5) bad += A; });
    leg = h('div', {}, h('b', { text: 'Stretch' }), bar(STRETCH, 'none', '3× and more'), h('div.dim', { text: `${pct(all ? bad / all : 0)} of the UV area is stretched more than 1.5×` }));
  } else if (mode === 'density') {
    g.add(triMesh(d, (i) => (d.scale[i] <= 0 || !d.avgScale ? null : ramp((Math.log2(d.scale[i] / d.avgScale) + 2) / 4, DENSITY))));
    const avgPx = d.avgScale * RES; let lo = Infinity, hi = 0;
    for (const s of d.scale) if (s > 0) { lo = Math.min(lo, s); hi = Math.max(hi, s); }
    leg = h('div', {}, h('b', { text: 'Texel density' }), bar(DENSITY, '¼×', '4×'),
      h('div.dim', { text: `Average ${avgPx >= 10 ? Math.round(avgPx) : avgPx.toFixed(1)} texels per unit at ${RES} px` }),
      h('div.dim', { text: d.avgScale && isFinite(lo) ? `Range ${(lo / d.avgScale).toFixed(2)}× to ${(hi / d.avgScale).toFixed(2)}× of it` : '' }));
  } else {
    const t = new THREE.DataTexture(d.overlapTex, d.N, d.N, THREE.RGBAFormat); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    const pg = new THREE.PlaneGeometry(1, 1); pg.translate(0.5, 0.5, 0);
    g.add(new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false })));
    leg = h('div', {}, h('b', { text: 'Overlaps' }), h('div', {}, sw('#ff2828'), d.overlapPx ? ` ${pct(d.overlapPx / Math.max(1, d.coveredPx))} of the used area overlaps` : ' None: every texel belongs to one place'),
      h('div.dim', { text: d.overlapPx ? 'Painting there changes every overlapping place (fine for mirrored copies on purpose)' : '' }));
  }
  g.renderOrder = 1; g.traverse((o) => { o.renderOrder = 1; });
  return { o: g, legend: leg };
}
const sw = (c: string) => h('span.uvc-sw', { style: { background: c } });
function bar(stops: [number, number, number][], l: string, r: string) {
  const css = stops.map((s, i) => `rgb(${s.map((v) => Math.round(v * 255)).join(',')}) ${Math.round((i / (stops.length - 1)) * 100)}%`).join(',');
  return h('div.uvc-bar', {}, h('span', { text: l }), h('i', { style: { background: `linear-gradient(90deg, ${css})` } }), h('span', { text: r }));
}

/** Rebuild the overlay (after a mode, mesh or texture set change). */
export function refreshUVCheck() {
  const sc = v2Scene();
  if (obj) { sc.remove(obj); obj.traverse((o: any) => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); obj = null; }
  legend?.remove(); legend = null;
  const r = build();
  if (r) { obj = r.o; sc.add(obj); legend = h('div.uvc-legend', {}, r.legend); document.querySelector('.vp-bars')?.appendChild(legend); placeLegend(); }
  requestRender();
}
export function setUVCheck(m: UVCheck) {
  mode = m; try { localStorage.setItem('sp.uvcheck', m); } catch { /* */ }
  refreshUVCheck(); bus.emit('uvcheck');
}
/** The legend sits in the 2D view's bottom left corner. */
export function placeLegend() {
  if (!legend) return; const { r2 } = viewRects(); const host = legend.parentElement;
  legend.hidden = !r2 || !host; if (!r2 || !host) return;
  const base = host.getBoundingClientRect();
  legend.style.left = r2.left - base.left + 10 + 'px'; legend.style.top = r2.bottom - base.top - legend.offsetHeight - 34 + 'px';
}
bus.on('model', () => { stats = null; refreshUVCheck(); });
bus.on('texset-switch', refreshUVCheck);
bus.on('viewrects', placeLegend);
bus.on('display', placeLegend);
window.addEventListener('resize', placeLegend);

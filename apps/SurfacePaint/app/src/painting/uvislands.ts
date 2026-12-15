// Painting in the 2D view, island-aware: a map of which UV island covers each texel (GPU, read back once per texture
// set), and where a 2D dab that reaches an island's border continues on the island on the other side of that seam
// (found through the mesh's 3D edges). Used by dab2D in stroke.ts.
import * as THREE from 'three';
import { M, ensureAdjacency } from '../core/model';
import { TS } from '../layers/sets';
import { makeRT, renderUV, pass, readRT, RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { bus } from '../util';

/** Island id per triangle of the whole mesh (1-based; triangles joined through edges that share their UVs). */
function islandIds(): Int32Array {
  const md = M.model as any; if (md._isl2 && md._isl2.uv === md.uv) return md._isl2.ids;
  const { nb, vid } = ensureAdjacency(); const U = md.uv as Float32Array; const T = U.length / 6;
  const par = new Int32Array(T); for (let i = 0; i < T; i++) par[i] = i;
  const find = (x: number): number => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) { const o = nb[t * 3 + e]; if (o > t && joined(U, vid, t, e, o)) { const a = find(t), b = find(o); if (a !== b) par[a] = b; } }
  const map = new Map<number, number>(); const ids = new Int32Array(T);
  for (let t = 0; t < T; t++) { const r = find(t); let id = map.get(r); if (id === undefined) { id = map.size + 1; map.set(r, id); } ids[t] = id; }
  md._isl2 = { uv: md.uv, ids }; return ids;
}
const Q = 1e5;
/** Corner k of t that sits on welded vertex v. */
const cornerOf = (vid: Int32Array, t: number, v: number) => (vid[t * 3] === v ? 0 : vid[t * 3 + 1] === v ? 1 : 2);
/** Do t and o (neighbors across t's edge e) share the UVs of that edge? */
function joined(U: Float32Array, vid: Int32Array, t: number, e: number, o: number) {
  const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)];
  for (const [v, k] of [[a, e], [b, (e + 1) % 3]] as const) {
    const ko = cornerOf(vid, o, v);
    if (Math.round(U[(t * 3 + k) * 2] * Q) !== Math.round(U[(o * 3 + ko) * 2] * Q) || Math.round(U[(t * 3 + k) * 2 + 1] * Q) !== Math.round(U[(o * 3 + ko) * 2 + 1] * Q)) return false;
  }
  return true;
}

// ---------------------------------------------------------------- the island map (texel → island id; 0 = none)
const ID_FS = `varying float vId; void main(){ float i = vId; gl_FragColor = vec4(mod(i, 256.0), mod(floor(i/256.0), 256.0), floor(i/65536.0), 255.0)/255.0; }`;
const ID_VS = `attribute float aId; varying float vId; void main(){ vId = aId; gl_Position = vec4(uv*2.0-1.0, 0.0, 1.0); }`;
const matId = new THREE.ShaderMaterial({ vertexShader: ID_VS, fragmentShader: ID_FS, depthTest: false, depthWrite: false, side: THREE.DoubleSide });
/** Grow each island a few texels into the empty space around it, so its border texels count as its own. */
const matGrow = passMat(`uniform sampler2D uT; uniform vec2 uTx; varying vec2 vUv;
void main(){ vec4 c = texture2D(uT, vUv); if(c.a > 0.5){ gl_FragColor = c; return; }
  for(int i=0;i<8;i++){ float a = float(i)*0.785398; vec4 n = texture2D(uT, vUv + vec2(cos(a), sin(a))*uTx*1.5); if(n.a > 0.5){ gl_FragColor = n; return; } }
  gl_FragColor = vec4(0.0); }`, { uT: { value: null }, uTx: { value: new THREE.Vector2() } });
let map: { key: string; rt: RT; n: number; px: Uint8Array } | null = null;
const keyNow = () => { const md = M.model as any; const t = TS.sets[TS.cur]; return md ? `${(md._isl2key ||= Math.random())}|${md.uv.length}|${t ? t.range.start + ':' + t.range.count + ':' + t.res : ''}` : ''; };
bus.on('model', () => { map?.rt.dispose(); map = null; });
/** The current texture set's island map (built on first use). */
export function islandMap() {
  const md = M.model; if (!md) return null; const k = keyNow(); if (map && map.key === k) return map;
  map?.rt.dispose();
  const t = TS.sets[TS.cur]; const start = t ? t.range.start : 0, count = t ? t.range.count : md.uv.length / 6;
  const n = Math.min(2048, t?.res || 1024); const ids = islandIds();
  const g = new THREE.BufferGeometry(); const uv = md.uv.slice(start * 6, (start + count) * 6); const id = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) id[i * 3] = id[i * 3 + 1] = id[i * 3 + 2] = ids[start + i];
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 9), 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('aId', new THREE.BufferAttribute(id, 1));
  const mesh = new THREE.Mesh(g); mesh.frustumCulled = false;
  const a = makeRT(n, n, { nearest: true }), b = makeRT(n, n, { nearest: true });
  renderUV(matId, a, mesh); g.dispose();
  const u = matGrow.uniforms; u.uTx.value.set(1 / n, 1 / n);
  let src = a, dst = b; for (let i = 0; i < 3; i++) { u.uT.value = src.texture; pass(matGrow, dst); [src, dst] = [dst, src]; }
  dst.dispose();
  map = { key: k, rt: src, n, px: readRT(src) };
  return map;
}
/** The island under a UV point (0 = none). With `near`, look around it (up to that UV distance) when it is empty. */
export function islandAt(u: number, v: number, near = 0): number {
  const m = islandMap(); if (!m) return 0;
  const at = (x: number, y: number) => { if (x < 0 || y < 0 || x >= 1 || y >= 1) return 0; const i = (Math.floor(y * m.n) * m.n + Math.floor(x * m.n)) * 4; return m.px[i] + m.px[i + 1] * 256 + m.px[i + 2] * 65536; };
  let id = at(u, v); if (id || !near) return id;
  for (const f of [0.35, 0.7, 1]) for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; id = at(u + Math.cos(a) * near * f, v + Math.sin(a) * near * f); if (id) return id; }
  return 0;
}

// ---------------------------------------------------------------- crossing seams
interface SeamEdge { t: number; isl: number; oisl: number; ax: number; ay: number; bx: number; by: number; m: number[] }
let seams: { key: string; cells: SeamEdge[][]; n: number } | null = null;
/** The current set's island-border edges that continue somewhere else in the UVs, with the map that carries a point
 *  across each one (onto the other side's UVs: turn, size and, for mirrored UVs, a flip). */
function seamIndex() {
  const md = M.model; if (!md) return null; const k = keyNow(); if (seams && seams.key === k) return seams;
  const { nb, vid } = ensureAdjacency(); const U = md.uv; const ids = islandIds();
  const t0 = TS.sets[TS.cur]; const start = t0 ? t0.range.start : 0, count = t0 ? t0.range.count : U.length / 6;
  const n = 64; const cells: SeamEdge[][] = Array.from({ length: n * n }, () => []);
  const uvOf = (t: number, k2: number) => [U[(t * 3 + k2) * 2], U[(t * 3 + k2) * 2 + 1]];
  for (let t = start; t < start + count; t++) for (let e = 0; e < 3; e++) {
    const o = nb[t * 3 + e]; if (o < start || o >= start + count || joined(U, vid, t, e, o)) continue;
    const va = vid[t * 3 + e], vb = vid[t * 3 + ((e + 1) % 3)];
    const [ax, ay] = uvOf(t, e), [bx, by] = uvOf(t, (e + 1) % 3), [cx, cy] = uvOf(t, (e + 2) % 3);
    const [oax, oay] = uvOf(o, cornerOf(vid, o, va)), [obx, oby] = uvOf(o, cornerOf(vid, o, vb));
    const oc = [0, 1, 2].find((q) => vid[o * 3 + q] !== va && vid[o * 3 + q] !== vb)!; const [ocx, ocy] = uvOf(o, oc);
    const ex = bx - ax, ey = by - ay, fx = obx - oax, fy = oby - oay; const le = Math.hypot(ex, ey), lf = Math.hypot(fx, fy); if (le < 1e-9 || lf < 1e-9) continue;
    // a point p on t's side maps to oa + S·R·F·(p − a); F flips across the edge when the other side's UVs are mirrored
    const st = Math.sign(ex * (cy - ay) - ey * (cx - ax)), so = Math.sign(fx * (ocy - oay) - fy * (ocx - oax));
    const s = lf / le; const th = Math.atan2(fy, fx) - Math.atan2(ey, ex); const c = Math.cos(th) * s, sn = Math.sin(th) * s;
    let m = [c, -sn, sn, c];   // row-major 2×2
    if (st === so) {   // same side on both: flip across the edge first (reflection about the edge direction)
      const ux = ex / le, uy = ey / le; const r = [ux * ux - uy * uy, 2 * ux * uy, 2 * ux * uy, uy * uy - ux * ux];
      m = [m[0] * r[0] + m[1] * r[2], m[0] * r[1] + m[1] * r[3], m[2] * r[0] + m[3] * r[2], m[2] * r[1] + m[3] * r[3]];
    }
    const E: SeamEdge = { t, isl: ids[t], oisl: ids[o], ax, ay, bx, by, m: [...m, oax, oay] };
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) * n)), x1 = Math.min(n - 1, Math.floor(Math.max(ax, bx) * n)), y0 = Math.max(0, Math.floor(Math.min(ay, by) * n)), y1 = Math.min(n - 1, Math.floor(Math.max(ay, by) * n));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cells[y * n + x].push(E);
  }
  seams = { key: k, cells, n }; return seams;
}
export interface SeamCopy { u: number; v: number; s: number; m: [number, number, number, number]; isl: number }
/**
 * Where a dab at (u, v) of UV radius r on island `isl` continues across the seams it reaches: one copy per island on
 * the other side (from the nearest seam edge), with the map that turns the stamp the same way.
 */
export function seamCopies(u: number, v: number, r: number, isl: number): SeamCopy[] {
  const S2 = seamIndex(); if (!S2 || !isl) return [];
  const n = S2.n; const best = new Map<number, { d: number; E: SeamEdge }>();
  const x0 = Math.max(0, Math.floor((u - r) * n)), x1 = Math.min(n - 1, Math.floor((u + r) * n)), y0 = Math.max(0, Math.floor((v - r) * n)), y1 = Math.min(n - 1, Math.floor((v + r) * n));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) for (const E of S2.cells[y * n + x]) {
    if (E.isl !== isl) continue;
    const dx = E.bx - E.ax, dy = E.by - E.ay; const l2 = dx * dx + dy * dy || 1e-12;
    const f = Math.max(0, Math.min(1, ((u - E.ax) * dx + (v - E.ay) * dy) / l2)); const d = Math.hypot(E.ax + dx * f - u, E.ay + dy * f - v);
    if (d >= r) continue; const b = best.get(E.oisl); if (!b || d < b.d) best.set(E.oisl, { d, E });
  }
  const out: SeamCopy[] = [];
  for (const { E } of best.values()) {
    const [a, b, c, d, ox, oy] = E.m; const px = u - E.ax, py = v - E.ay;
    const s = Math.sqrt(Math.abs(a * d - b * c));
    // the stamp: points of the copy map back into the original's frame by the inverse
    const det = a * d - b * c; const inv: [number, number, number, number] = [(d / det) * s, (-b / det) * s, (-c / det) * s, (a / det) * s];
    out.push({ u: ox + a * px + b * py, v: oy + c * px + d * py, s, m: inv, isl: E.oisl });
  }
  return out;
}

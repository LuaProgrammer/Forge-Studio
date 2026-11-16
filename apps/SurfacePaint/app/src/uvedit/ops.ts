// UV editor, operations on a UV array (per corner: uv[(t*3+k)*2], uv[...+1]). Pure: they take arrays and return new
// coordinates, so each can be tested alone and swapped for a better one later (the packer is the obvious candidate).
import { Island, measure } from './topo';
import { cg } from './solve';

type V2 = [number, number];
const islandCorners = (I: { tris: number[] }) => { const out: number[] = []; for (const t of I.tris) out.push(t * 3, t * 3 + 1, t * 3 + 2); return out; };

// ---------------------------------------------------------------- moving islands
/** Apply an affine map (around a pivot) to the islands' corners. */
export function transform(uv: Float32Array, isl: Island[], o: { dx?: number; dy?: number; rot?: number; sx?: number; sy?: number; px: number; py: number }) {
  const c = Math.cos(o.rot || 0), s = Math.sin(o.rot || 0), sx = o.sx ?? 1, sy = o.sy ?? 1;
  for (const I of isl) for (const k of islandCorners(I)) {
    const x = (uv[k * 2] - o.px) * sx, y = (uv[k * 2 + 1] - o.py) * sy;
    uv[k * 2] = o.px + x * c - y * s + (o.dx || 0); uv[k * 2 + 1] = o.py + x * s + y * c + (o.dy || 0);
  }
}
/** The angle that turns an island to its smallest axis-aligned box (rotating calipers over the convex hull). */
export function bestAngle(uv: Float32Array, I: Island): number {
  const pts: V2[] = []; for (const k of islandCorners(I)) pts.push([uv[k * 2], uv[k * 2 + 1]]);
  const hull = convexHull(pts); if (hull.length < 3) return 0;
  let best = Infinity, ang = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length]; const th = -Math.atan2(b[1] - a[1], b[0] - a[0]);
    const c = Math.cos(th), s = Math.sin(th); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const p of hull) { const x = p[0] * c - p[1] * s, y = p[0] * s + p[1] * c; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const area = (x1 - x0) * (y1 - y0); if (area < best - 1e-12) { best = area; ang = th; }
  }
  return ang;
}
function convexHull(p: V2[]): V2[] {
  const pts = p.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (pts.length < 3) return pts;
  const cr = (o: V2, a: V2, b: V2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: V2[] = [], hi: V2[] = [];
  for (const q of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (let i = pts.length - 1; i >= 0; i--) { const q = pts[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}
/** Straighten: turn each island to its smallest box, the long side across. */
export function straighten(uv: Float32Array, pos: Float32Array, isl: Island[]) {
  for (const I of isl) {
    measure(I, pos, uv); let a = bestAngle(uv, I);
    transform(uv, [I], { rot: a, px: I.cx, py: I.cy }); measure(I, pos, uv);
    if (I.maxV - I.minV > I.maxU - I.minU) { transform(uv, [I], { rot: Math.PI / 2, px: I.cx, py: I.cy }); measure(I, pos, uv); a += Math.PI / 2; }
  }
}
/** Match density: every island gets the same texels per model unit (the average of `isl`, or `target`). */
export function matchDensity(uv: Float32Array, pos: Float32Array, isl: Island[], target?: number) {
  let a3 = 0, au = 0; for (const I of isl) { measure(I, pos, uv); a3 += I.area3; au += I.areaUV; }
  const want = target ?? (a3 > 0 ? Math.sqrt(au / a3) : 0); if (!want) return;
  for (const I of isl) { if (I.area3 <= 0 || I.areaUV <= 0) continue; const f = (want * Math.sqrt(I.area3)) / Math.sqrt(I.areaUV); transform(uv, [I], { sx: f, sy: f, px: I.cx, py: I.cy }); measure(I, pos, uv); }
}
export function flip(uv: Float32Array, pos: Float32Array, isl: Island[], axis: 'u' | 'v') {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const I of isl) { measure(I, pos, uv); x0 = Math.min(x0, I.minU); x1 = Math.max(x1, I.maxU); y0 = Math.min(y0, I.minV); y1 = Math.max(y1, I.maxV); }
  transform(uv, isl, axis === 'u' ? { sx: -1, px: (x0 + x1) / 2, py: 0 } : { sy: -1, px: 0, py: (y0 + y1) / 2 });
}

// ---------------------------------------------------------------- packing
export interface Box { minU: number; minV: number; maxU: number; maxV: number }
export interface PackOpts { res: number; margin: number; padding: number; rotate: boolean; match: boolean; /** Boxes to keep clear (locked islands). */ around?: Box[]; /** Keep the islands' size (only find room for them). */ keepSize?: boolean }
/**
 * Pack islands into the 0–1 square: margin = pixels between islands, padding = pixels from the square's edges, at
 * texture size `res`. Island boxes (turned to their smallest box first when `rotate`) go into a skyline, tallest first,
 * at the largest common scale that fits (binary search), so relative sizes (texel density) are kept.
 */
export function pack(uv: Float32Array, pos: Float32Array, isl: Island[], o: PackOpts): boolean {
  if (!isl.length) return false;
  if (o.match) matchDensity(uv, pos, isl);
  if (o.rotate) straighten(uv, pos, isl);
  for (const I of isl) measure(I, pos, uv);
  const boxes = isl.map((I) => ({ I, w: Math.max(1e-6, I.maxU - I.minU), h: Math.max(1e-6, I.maxV - I.minV) }));
  const pad = o.padding / o.res, gap = o.margin / o.res, room = 1 - 2 * pad;
  if (room <= 0) return false;
  const tryScale = o.around?.length ? (s: number) => gridTry(boxes, s, gap, pad, o.rotate, o.around!) : (s: number) => {
    // skyline: heights per column of a fine grid
    const N = 1024; const sky = new Float32Array(N);     const order = boxes.map((b, i) => i).sort((a, b) => Math.max(boxes[b].w, boxes[b].h) - Math.max(boxes[a].w, boxes[a].h));
    const res: { x: number; y: number; rot: boolean }[] = new Array(boxes.length);
    for (const i of order) {
      const b = boxes[i]; let best: { x: number; y: number; rot: boolean; top: number } | null = null;
      for (const rot of o.rotate ? [false, true] : [false]) {
        const w = (rot ? b.h : b.w) * s + gap, hh = (rot ? b.w : b.h) * s + gap;
        const cw = Math.ceil((w / room) * N); if (cw > N) continue;
        // the highest column under each window of cw columns (sliding window maximum)
        const win = slidingMax(sky, cw);
        for (let c = 0; c + cw <= N; c++) {
          const y = win[c]; const top = y + hh; if (top > room + gap + 1e-9) continue;
          if (!best || top < best.top - 1e-9 || (Math.abs(top - best.top) < 1e-9 && c < best.x)) best = { x: c, y, rot, top };
        }
      }
      if (!best) return null;
      const w = ((best.rot ? b.h : b.w) * s + gap); const cw = Math.ceil((w / room) * N);
      for (let q = best.x; q < best.x + cw; q++) sky[q] = best.top;
      res[i] = { x: (best.x / N) * room, y: best.y, rot: best.rot };
    }
    return res;
  };
  // the largest scale that fits
  let a = 0, bnd = 0; for (const b of boxes) bnd += b.w * b.h; let hi = Math.sqrt(1 / Math.max(1e-9, bnd)) * 2, lo = 0, best: ReturnType<typeof tryScale> = null;
  if (o.keepSize) { best = tryScale(1); lo = 1; }
  else for (let it = 0; it < 22; it++) { const mid = (lo + hi) / 2; const r = tryScale(mid); if (r) { lo = mid; best = r; } else hi = mid; }
  if (!best) return false; a = lo;
  const outer = !o.around?.length; // the skyline works inside the padding; the grid in whole UV space
  boxes.forEach((b, i) => {
    const p = best![i]; const I = b.I; const off = outer ? pad : 0;
    if (p.rot) { transform(uv, [I], { rot: Math.PI / 2, px: I.cx, py: I.cy }); measure(I, pos, uv); }
    const w = I.maxU - I.minU, h = I.maxV - I.minV;
    // scale around the box corner, then put the corner at its place (half a gap in from the cell)
    transform(uv, [I], { sx: a, sy: a, px: I.minU, py: I.minV, dx: off + p.x + gap / 2 - I.minU, dy: off + p.y + gap / 2 - I.minV });
    measure(I, pos, uv); void w; void h;
  });
  return true;
}

/** Placement on a grid that already has occupied boxes (locked islands): bottom-left first fit. */
function gridTry(boxes: { w: number; h: number }[], s: number, gap: number, pad: number, rotate: boolean, around: Box[]) {
  const N = 192; const cell = 1 / N; const occ = new Uint8Array(N * N);
  const fill = (x0: number, y0: number, x1: number, y1: number) => { for (let y = Math.max(0, y0); y < Math.min(N, y1); y++) for (let x = Math.max(0, x0); x < Math.min(N, x1); x++) occ[y * N + x] = 1; };
  // the padding along the edges and the locked boxes (grown by half the gap) are taken
  const pc = Math.ceil(pad / cell); fill(0, 0, N, pc); fill(0, N - pc, N, N); fill(0, 0, pc, N); fill(N - pc, 0, N, N);
  for (const b of around) fill(Math.floor((b.minU - gap / 2) / cell), Math.floor((b.minV - gap / 2) / cell), Math.ceil((b.maxU + gap / 2) / cell), Math.ceil((b.maxV + gap / 2) / cell));
  const sat = new Int32Array((N + 1) * (N + 1));
  const build = () => { for (let y = 0; y < N; y++) { let row = 0; for (let x = 0; x < N; x++) { row += occ[y * N + x]; sat[(y + 1) * (N + 1) + x + 1] = sat[y * (N + 1) + x + 1] + row; } } };
  const free = (x: number, y: number, w: number, h: number) => sat[(y + h) * (N + 1) + x + w] - sat[y * (N + 1) + x + w] - sat[(y + h) * (N + 1) + x] + sat[y * (N + 1) + x] === 0;
  build();
  const order = boxes.map((_, i) => i).sort((a, b) => Math.max(boxes[b].w, boxes[b].h) - Math.max(boxes[a].w, boxes[a].h));
  const res: { x: number; y: number; rot: boolean }[] = new Array(boxes.length);
  for (const i of order) {
    const b = boxes[i]; let got: { x: number; y: number; rot: boolean } | null = null;
    for (const rot of rotate ? [false, true] : [false]) {
      const cw = Math.ceil(((rot ? b.h : b.w) * s + gap) / cell), ch = Math.ceil(((rot ? b.w : b.h) * s + gap) / cell);
      if (cw > N || ch > N) continue;
      for (let y = 0; y + ch <= N && !got; y++) for (let x = 0; x + cw <= N; x++) if (free(x, y, cw, ch)) { got = { x, y, rot }; break; }
      if (got) { fill(got.x, got.y, got.x + cw, got.y + ch); build(); break; }
    }
    if (!got) return null;
    res[i] = { x: got.x * cell, y: got.y * cell, rot: got.rot };
  }
  return res;
}

/**
 * Stack: put `src` on top of `dst` when they are the same shape (same triangles in the same order, as copies of a
 * part are). The best similarity fit (turn, size, move; mirrored when that fits better) of the corners. Returns false
 * when they are not alike enough.
 */
export function stackOnto(uv: Float32Array, src: Island, dst: Island): boolean {
  if (src.tris.length !== dst.tris.length) return false;
  const n = src.tris.length * 3; const A = new Float64Array(n * 2), B = new Float64Array(n * 2);
  src.tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { A[(q * 3 + k) * 2] = uv[(t * 3 + k) * 2]; A[(q * 3 + k) * 2 + 1] = uv[(t * 3 + k) * 2 + 1]; } });
  dst.tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { B[(q * 3 + k) * 2] = uv[(t * 3 + k) * 2]; B[(q * 3 + k) * 2 + 1] = uv[(t * 3 + k) * 2 + 1]; } });
  let ax = 0, ay = 0, bx = 0, by = 0; for (let i = 0; i < n; i++) { ax += A[i * 2]; ay += A[i * 2 + 1]; bx += B[i * 2]; by += B[i * 2 + 1]; } ax /= n; ay /= n; bx /= n; by /= n;
  const fit = (mir: number) => {
    let a = 0, b = 0, ss = 0;
    for (let i = 0; i < n; i++) { const x = (A[i * 2] - ax) * mir, y = A[i * 2 + 1] - ay, X = B[i * 2] - bx, Y = B[i * 2 + 1] - by; a += x * X + y * Y; b += x * Y - y * X; ss += x * x + y * y; }
    if (ss < 1e-20) return null;
    const th = Math.atan2(b, a), sc = Math.hypot(a, b) / ss, c = Math.cos(th), s = Math.sin(th);
    let err = 0, size = 0; for (let i = 0; i < n; i++) { const x = (A[i * 2] - ax) * mir, y = A[i * 2 + 1] - ay; const X = bx + sc * (x * c - y * s), Y = by + sc * (x * s + y * c); err += (X - B[i * 2]) ** 2 + (Y - B[i * 2 + 1]) ** 2; size += (B[i * 2] - bx) ** 2 + (B[i * 2 + 1] - by) ** 2; }
    return { th, sc, c, s, mir, rel: Math.sqrt(err / Math.max(1e-20, size)) };
  };
  const f1 = fit(1), f2 = fit(-1); const f = !f1 ? f2 : !f2 ? f1 : f1.rel <= f2.rel ? f1 : f2;
  if (!f || f.rel > 0.05) return false;
  for (const t of src.tris) for (let k = 0; k < 3; k++) { const o = (t * 3 + k) * 2; const x = (uv[o] - ax) * f.mir, y = uv[o + 1] - ay; uv[o] = bx + f.sc * (x * f.c - y * f.s); uv[o + 1] = by + f.sc * (x * f.s + y * f.c); }
  return true;
}

function slidingMax(a: Float32Array, w: number): Float32Array {
  const n = a.length; const out = new Float32Array(Math.max(0, n - w + 1)); const dq = new Int32Array(n); let h = 0, t = 0;
  for (let i = 0; i < n; i++) {
    while (t > h && a[dq[t - 1]] <= a[i]) t--; dq[t++] = i;
    if (dq[h] <= i - w) h++;
    if (i >= w - 1) out[i - w + 1] = a[dq[h]];
  }
  return out;
}

// ---------------------------------------------------------------- unfolding (LSCM)
/**
 * Least squares conformal maps (Lévy et al. 2002): flattens a chart with as little angle distortion as possible.
 * `corner[q*3+k]` is the chart vertex of corner k of the chart's q-th triangle. Returns per chart vertex its (u, v),
 * scaled to the chart's 3D size (1 model unit = 1 UV unit) and turned to its smallest box.
 */
export function lscm(pos: Float32Array, tris: number[], corner: Int32Array, nv: number, init?: Float32Array | null, fix?: Map<number, [number, number]>): Float32Array {
  // with two or more pins they are the fixed points (and `init` is in their coordinates)
  const pinned = !!fix && fix.size >= 2;
  const out = new Float32Array(nv * 2); if (nv < 3) return out;
  // a 3D position per chart vertex, and the two vertices farthest apart (pins)
  const P = new Float64Array(nv * 3); tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = corner[q * 3 + k]; P[v * 3] = pos[t * 9 + k * 3]; P[v * 3 + 1] = pos[t * 9 + k * 3 + 1]; P[v * 3 + 2] = pos[t * 9 + k * 3 + 2]; } });
  let p0 = 0, p1 = 0, far = -1; const d2 = (a: number, b: number) => (P[a * 3] - P[b * 3]) ** 2 + (P[a * 3 + 1] - P[b * 3 + 1]) ** 2 + (P[a * 3 + 2] - P[b * 3 + 2]) ** 2;
  for (let i = 0; i < nv; i++) { const d = d2(0, i); if (d > far) { far = d; p0 = i; } } far = -1;
  for (let i = 0; i < nv; i++) { const d = d2(p0, i); if (d > far) { far = d; p1 = i; } }
  const L = Math.sqrt(far) || 1;
  // rows: per triangle two equations (real, imaginary) over 3 vertices × (u, v): 6 entries each
  const nT = tris.length; const RC = new Int32Array(nT * 2 * 6), RV = new Float64Array(nT * 2 * 6); let nr = 0;
  for (let q = 0; q < nT; q++) {
    const a = corner[q * 3], b = corner[q * 3 + 1], c = corner[q * 3 + 2];
    const ex = [P[b * 3] - P[a * 3], P[b * 3 + 1] - P[a * 3 + 1], P[b * 3 + 2] - P[a * 3 + 2]], fx = [P[c * 3] - P[a * 3], P[c * 3 + 1] - P[a * 3 + 1], P[c * 3 + 2] - P[a * 3 + 2]];
    const l1 = Math.hypot(ex[0], ex[1], ex[2]); if (l1 < 1e-12) continue;
    const x2 = l1, x3 = (ex[0] * fx[0] + ex[1] * fx[1] + ex[2] * fx[2]) / l1;
    const cx = ex[1] * fx[2] - ex[2] * fx[1], cy = ex[2] * fx[0] - ex[0] * fx[2], cz = ex[0] * fx[1] - ex[1] * fx[0]; const dT = Math.hypot(cx, cy, cz); if (dT < 1e-14) continue;
    const y3 = dT / l1; const sq = 1 / Math.sqrt(dT);
    // W_j = (x_{j+2} − x_{j+1}) + i (y_{j+2} − y_{j+1}) for the local corners (0,0), (x2,0), (x3,y3)
    const W = [[(x3 - x2) * sq, y3 * sq], [-x3 * sq, -y3 * sq], [x2 * sq, 0]]; const vs = [a, b, c];
    // real part: Σ a_j u_j − b_j v_j ; imaginary: Σ b_j u_j + a_j v_j  (unknown index: u = 2v, v = 2v+1)
    for (let j = 0; j < 3; j++) {
      RC[nr * 6 + j * 2] = vs[j] * 2; RV[nr * 6 + j * 2] = W[j][0]; RC[nr * 6 + j * 2 + 1] = vs[j] * 2 + 1; RV[nr * 6 + j * 2 + 1] = -W[j][1];
      RC[(nr + 1) * 6 + j * 2] = vs[j] * 2; RV[(nr + 1) * 6 + j * 2] = W[j][1]; RC[(nr + 1) * 6 + j * 2 + 1] = vs[j] * 2 + 1; RV[(nr + 1) * 6 + j * 2 + 1] = W[j][0];
    }
    nr += 2;
  }
  // pins: p0 at (0,0), p1 at (L,0); the rest by preconditioned CG on the normal equations
  const n = nv * 2; const fixedV = new Float64Array(n); const isFixed = new Uint8Array(n);
  if (pinned) for (const [v, [x, y]] of fix!) { isFixed[v * 2] = isFixed[v * 2 + 1] = 1; fixedV[v * 2] = x; fixedV[v * 2 + 1] = y; }
  else { isFixed[p0 * 2] = isFixed[p0 * 2 + 1] = isFixed[p1 * 2] = isFixed[p1 * 2 + 1] = 1; fixedV[p1 * 2] = L; }
  const free = new Int32Array(n).fill(-1); let m = 0; for (let i = 0; i < n; i++) if (!isFixed[i]) free[i] = m++;
  const FR = new Int32Array(nr * 6); for (let k = 0; k < nr * 6; k++) FR[k] = free[RC[k]];
  const rhs = new Float64Array(nr); for (let r = 0; r < nr; r++) { let s2 = 0; for (let k = r * 6; k < r * 6 + 6; k++) if (FR[k] < 0) s2 -= RV[k] * fixedV[RC[k]]; rhs[r] = s2; }
  const tmp = new Float64Array(nr);
  const Ax = (x: Float64Array, out2: Float64Array) => {
    for (let r = 0; r < nr; r++) { let s2 = 0; for (let k = r * 6; k < r * 6 + 6; k++) { const f = FR[k]; if (f >= 0) s2 += RV[k] * x[f]; } tmp[r] = s2; }
    out2.fill(0); for (let r = 0; r < nr; r++) { const t = tmp[r]; for (let k = r * 6; k < r * 6 + 6; k++) { const f = FR[k]; if (f >= 0) out2[f] += RV[k] * t; } }
  };
  const bvec = new Float64Array(m), diag = new Float64Array(m);
  for (let r = 0; r < nr; r++) for (let k = r * 6; k < r * 6 + 6; k++) { const f = FR[k]; if (f >= 0) { bvec[f] += RV[k] * rhs[r]; diag[f] += RV[k] * RV[k]; } }
  // start from `init` (turned and sized so the pins sit where they belong) or a flat projection, so CG has less to do
  const x = new Float64Array(m);
  if (init && pinned) { for (let v = 0; v < nv; v++) { if (free[v * 2] >= 0) x[free[v * 2]] = init[v * 2]; if (free[v * 2 + 1] >= 0) x[free[v * 2 + 1]] = init[v * 2 + 1]; } }
  else if (init) {
    const ux = init[p1 * 2] - init[p0 * 2], uy = init[p1 * 2 + 1] - init[p0 * 2 + 1]; const l = Math.hypot(ux, uy) || 1;
    const c = (ux / l) * (L / l), sn = (-uy / l) * (L / l);
    for (let v = 0; v < nv; v++) { const dx = init[v * 2] - init[p0 * 2], dy = init[v * 2 + 1] - init[p0 * 2 + 1]; const X = c * dx - sn * dy, Y = sn * dx + c * dy; if (free[v * 2] >= 0) x[free[v * 2]] = X; if (free[v * 2 + 1] >= 0) x[free[v * 2 + 1]] = Y; }
  } else { const ax = [P[p1 * 3] - P[p0 * 3], P[p1 * 3 + 1] - P[p0 * 3 + 1], P[p1 * 3 + 2] - P[p0 * 3 + 2]].map((v) => v / L);
    for (let v = 0; v < nv; v++) { const d = [P[v * 3] - P[p0 * 3], P[v * 3 + 1] - P[p0 * 3 + 1], P[v * 3 + 2] - P[p0 * 3 + 2]]; const u = d[0] * ax[0] + d[1] * ax[1] + d[2] * ax[2];
      if (free[v * 2] >= 0) x[free[v * 2]] = u; } }
  cg(m, Ax, bvec, x, Math.min(2500, 60 + m), 1e-12, diag);
  for (let i = 0; i < n; i++) out[i] = free[i] >= 0 ? x[free[i]] : fixedV[i];
  // mirrored result (most triangles clockwise): flip
  let neg = 0; tris.forEach((_, q) => { const a2 = corner[q * 3], b2 = corner[q * 3 + 1], c2 = corner[q * 3 + 2];
    const A = (out[b2 * 2] - out[a2 * 2]) * (out[c2 * 2 + 1] - out[a2 * 2 + 1]) - (out[c2 * 2] - out[a2 * 2]) * (out[b2 * 2 + 1] - out[a2 * 2 + 1]); if (A < 0) neg++; });
  if (neg > nT / 2 && !pinned) for (let v = 0; v < nv; v++) out[v * 2 + 1] = -out[v * 2 + 1];
  return out;
}

// ---------------------------------------------------------------- points
/** Apply an affine map (around a pivot) to some corners. */
export function transformCorners(uv: Float32Array, corners: ArrayLike<number>, o: { dx?: number; dy?: number; rot?: number; sx?: number; sy?: number; px: number; py: number }) {
  const c = Math.cos(o.rot || 0), s = Math.sin(o.rot || 0), sx = o.sx ?? 1, sy = o.sy ?? 1;
  for (let i = 0; i < corners.length; i++) {
    const k = corners[i]; const x = (uv[k * 2] - o.px) * sx, y = (uv[k * 2 + 1] - o.py) * sy;
    uv[k * 2] = o.px + x * c - y * s + (o.dx || 0); uv[k * 2 + 1] = o.py + x * s + y * c + (o.dy || 0);
  }
}

// ---------------------------------------------------------------- align and distribute
export type AlignHow = 'left' | 'right' | 'bottom' | 'top' | 'midU' | 'midV';
/**
 * Align islands to the edge or middle of their common box (one island: of the 0–1 square). `left` moves every island's
 * left side to the leftmost one, `midU` centers them across, and so on.
 */
export function alignIslands(uv: Float32Array, pos: Float32Array, isl: Island[], how: AlignHow) {
  for (const I of isl) measure(I, pos, uv);
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const I of isl) { x0 = Math.min(x0, I.minU); x1 = Math.max(x1, I.maxU); y0 = Math.min(y0, I.minV); y1 = Math.max(y1, I.maxV); }
  if (isl.length === 1) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
  for (const I of isl) {
    const dx = how === 'left' ? x0 - I.minU : how === 'right' ? x1 - I.maxU : how === 'midU' ? (x0 + x1) / 2 - (I.minU + I.maxU) / 2 : 0;
    const dy = how === 'bottom' ? y0 - I.minV : how === 'top' ? y1 - I.maxV : how === 'midV' ? (y0 + y1) / 2 - (I.minV + I.maxV) / 2 : 0;
    transform(uv, [I], { dx, dy, px: 0, py: 0 }); measure(I, pos, uv);
  }
}
/** Spread islands evenly across (u) or up (v): the outer two stay, the gaps between them become equal. */
export function distributeIslands(uv: Float32Array, pos: Float32Array, isl: Island[], axis: 'u' | 'v') {
  if (isl.length < 3) return false;
  for (const I of isl) measure(I, pos, uv);
  const lo = (I: Island) => (axis === 'u' ? I.minU : I.minV), hi = (I: Island) => (axis === 'u' ? I.maxU : I.maxV);
  const s = isl.slice().sort((a, b) => lo(a) + hi(a) - lo(b) - hi(b));
  const span = hi(s[s.length - 1]) - lo(s[0]); const used = s.reduce((a, I) => a + hi(I) - lo(I), 0); const gap = (span - used) / (s.length - 1);
  let at = lo(s[0]);
  for (const I of s) { const d = at - lo(I); transform(uv, [I], axis === 'u' ? { dx: d, px: 0, py: 0 } : { dy: d, px: 0, py: 0 }); at += hi(I) - lo(I) + gap; measure(I, pos, uv); }
  return true;
}
/** Align points (each a list of corners that move together) to the outermost one, or to their middle (a straight line). */
export function alignPoints(uv: Float32Array, pts: number[][], how: AlignHow) {
  if (pts.length < 2) return false;
  const u = pts.map((p) => uv[p[0] * 2]), v = pts.map((p) => uv[p[0] * 2 + 1]);
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const tu = how === 'left' ? Math.min(...u) : how === 'right' ? Math.max(...u) : how === 'midU' ? mean(u) : null;
  const tv = how === 'bottom' ? Math.min(...v) : how === 'top' ? Math.max(...v) : how === 'midV' ? mean(v) : null;
  for (const p of pts) for (const k of p) { if (tu !== null) uv[k * 2] = tu; if (tv !== null) uv[k * 2 + 1] = tv; }
  return true;
}
/** Spread points evenly between the outer two, across (u) or up (v), keeping their order. */
export function distributePoints(uv: Float32Array, pts: number[][], axis: 'u' | 'v') {
  if (pts.length < 3) return false; const o = axis === 'u' ? 0 : 1;
  const s = pts.slice().sort((a, b) => uv[a[0] * 2 + o] - uv[b[0] * 2 + o]); const a = uv[s[0][0] * 2 + o], b = uv[s[s.length - 1][0] * 2 + o];
  s.forEach((p, i) => { const x = a + ((b - a) * i) / (s.length - 1); for (const k of p) uv[k * 2 + o] = x; });
  return true;
}

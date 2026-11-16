// UV editor, the relax brush: points under the brush move toward where as-rigid-as-possible flattening wants them
// (each triangle turned to fit its true shape, each point at the weighted average its triangles ask for), with a soft
// falloff, a few rounds per brush move. Islands stay joined; pins and locked islands stay put. Pure over arrays.
import { flatTris, laplacian, arapRotations } from './solve';
import { charts, measure, type Island } from './topo';

interface Chart {
  corner: Int32Array; nv: number; nT: number; X: Float64Array; W: Float64Array; L: ReturnType<typeof laplacian>;
  /** Per chart vertex: its mesh corners (CSR), whether it is pinned. */
  cs: Int32Array; ce: Int32Array; pin: Uint8Array; u: Float64Array; R: Float64Array;
  /** Per vertex the triangles around it (CSR). */
  ts: Int32Array; te: Int32Array;
  minU: number; minV: number; maxU: number; maxV: number;
}
export interface RelaxSession { charts: Map<Island, Chart | null> }
export const relaxSession = (): RelaxSession => ({ charts: new Map() });

function prepare(pos: Float32Array, uv: Float32Array, I: Island, pins: Set<number>): Chart | null {
  measure(I, pos, uv); if (I.area3 <= 0 || I.areaUV <= 0) return null;
  const dens = Math.sqrt(I.areaUV / I.area3);
  const c = charts(pos, uv, I.tris, new Set(), true)[0]; if (!c || c.tris.length !== I.tris.length) return null;
  const nT = c.tris.length, nv = c.nverts; const { X, W } = flatTris(pos, c.tris, dens); const L = laplacian(nv, c.corner, W, nT);
  const cnt = new Int32Array(nv + 1), tcnt = new Int32Array(nv + 1);
  for (let q = 0; q < nT * 3; q++) { cnt[c.corner[q] + 1]++; tcnt[c.corner[q] + 1]++; }
  for (let i = 0; i < nv; i++) { cnt[i + 1] += cnt[i]; tcnt[i + 1] += tcnt[i]; }
  const ce = new Int32Array(nT * 3), te = new Int32Array(nT * 3); const f1 = cnt.slice(0, nv), f2 = tcnt.slice(0, nv);
  const u = new Float64Array(nv * 2); const pin = new Uint8Array(nv);
  c.tris.forEach((t, q) => { for (let k = 0; k < 3; k++) { const v = c.corner[q * 3 + k]; const m = t * 3 + k; ce[f1[v]++] = m; te[f2[v]++] = q; u[v * 2] = uv[m * 2]; u[v * 2 + 1] = uv[m * 2 + 1]; if (pins.has(m)) pin[v] = 1; } });
  return { corner: c.corner, nv, nT, X, W, L, cs: cnt, ce, pin, u, R: new Float64Array(nT * 2), ts: tcnt, te, minU: I.minU, minV: I.minV, maxU: I.maxU, maxV: I.maxV };
}

/**
 * One brush dab at (cu, cv) with radius r (UV units) and strength 0…1 on the given islands: `rounds` Jacobi rounds
 * of ARAP for the points inside. Writes into `uv`. Returns whether anything moved.
 */
export function relaxDab(S: RelaxSession, pos: Float32Array, uv: Float32Array, islands: Island[], pins: Set<number>, cu: number, cv: number, r: number, strength: number, rounds = 2): boolean {
  let moved = false; const r2 = r * r;
  for (const I of islands) {
    if (I.maxU < cu - r || I.minU > cu + r || I.maxV < cv - r || I.minV > cv + r) continue;
    let C = S.charts.get(I); if (C === undefined) { C = prepare(pos, uv, I, pins); S.charts.set(I, C); }
    if (!C) continue;
    // the points under the brush and their weights
    const idx: number[] = [], wgt: number[] = [];
    for (let v = 0; v < C.nv; v++) { if (C.pin[v]) continue; const d2 = (C.u[v * 2] - cu) ** 2 + (C.u[v * 2 + 1] - cv) ** 2; if (d2 < r2) { const f = 1 - d2 / r2; idx.push(v); wgt.push(f * f * strength); } }
    if (!idx.length) continue;
    const only = new Uint8Array(C.nT); for (const v of idx) for (let o = C.ts[v]; o < C.ts[v + 1]; o++) only[C.te[o]] = 1;
    for (let round = 0; round < rounds; round++) {
      arapRotations(C.u, C.X, C.W, C.corner, C.nT, C.R, only);
      // per point: Σ w (u_j + R (x_i − x_j)) / Σ w over the triangle edges at it
      const tx = new Float64Array(idx.length), ty = new Float64Array(idx.length), sw = new Float64Array(idx.length);
      for (let n = 0; n < idx.length; n++) {
        const v = idx[n];
        for (let o = C.ts[v]; o < C.ts[v + 1]; o++) {
          const q = C.te[o]; const c = C.R[q * 2], s = C.R[q * 2 + 1];
          for (let k = 0; k < 3; k++) {
            const a = (k + 1) % 3, b = (k + 2) % 3; const i = C.corner[q * 3 + a], j = C.corner[q * 3 + b]; if (i !== v && j !== v) continue;
            const w = C.W[q * 3 + k]; const other = i === v ? j : i; const sg = i === v ? 1 : -1;
            const dx = (C.X[q * 6 + a * 2] - C.X[q * 6 + b * 2]) * sg, dy = (C.X[q * 6 + a * 2 + 1] - C.X[q * 6 + b * 2 + 1]) * sg;
            tx[n] += w * (C.u[other * 2] + c * dx - s * dy); ty[n] += w * (C.u[other * 2 + 1] + s * dx + c * dy); sw[n] += w;
          }
        }
      }
      for (let n = 0; n < idx.length; n++) {
        if (sw[n] <= 0) continue; const v = idx[n]; const f = wgt[n];
        C.u[v * 2] += (tx[n] / sw[n] - C.u[v * 2]) * f; C.u[v * 2 + 1] += (ty[n] / sw[n] - C.u[v * 2 + 1]) * f;
      }
    }
    for (const v of idx) for (let o = C.cs[v]; o < C.cs[v + 1]; o++) { const m = C.ce[o]; uv[m * 2] = C.u[v * 2]; uv[m * 2 + 1] = C.u[v * 2 + 1]; }
    moved = true;
  }
  return moved;
}

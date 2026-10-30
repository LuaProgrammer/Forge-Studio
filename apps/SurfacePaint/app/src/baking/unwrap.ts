// UV generation: xatlas (WebAssembly, the unwrapper many Blender add-ons use) with a built-in fallback.
import { proxy, wrap } from 'comlink';
import { sleep } from '../util';

/** Weld identical positions and find triangle neighbours (used by unwrap and polygon fill). */
export function weld(pos: Float32Array) {
  const T = (pos.length / 9) | 0;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], pos[i + k]); mx[k] = Math.max(mx[k], pos[i + k]); }
  const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1; const q = diag * 1e-6;
  const vid = new Int32Array(T * 3); const map = new Map<string, number>(); let nv = 0;
  for (let i = 0; i < T * 3; i++) {
    const key = Math.round(pos[i * 3] / q) + ',' + Math.round(pos[i * 3 + 1] / q) + ',' + Math.round(pos[i * 3 + 2] / q);
    let id = map.get(key); if (id === undefined) { id = nv++; map.set(key, id); } vid[i] = id;
  }
  const nb = new Int32Array(T * 3).fill(-1); const em = new Map<number, number>();
  for (let t = 0; t < T; t++) for (let e = 0; e < 3; e++) {
    const a = vid[t * 3 + e], b = vid[t * 3 + ((e + 1) % 3)]; if (a === b) continue;
    const key = a < b ? a * nv + b : b * nv + a; const o = em.get(key);
    if (o === undefined) em.set(key, t * 3 + e);
    else if (o >= 0) { nb[t * 3 + e] = (o / 3) | 0; nb[o] = t; em.set(key, -1); }
  }
  const fn = new Float32Array(T * 3), area = new Float32Array(T);
  for (let t = 0; t < T; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    let cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx; const l = Math.hypot(cx, cy, cz);
    area[t] = l / 2; if (l > 1e-20) { cx /= l; cy /= l; cz /= l; } else { cx = 0; cy = 0; cz = 1; }
    fn[t * 3] = cx; fn[t * 3 + 1] = cy; fn[t * 3 + 2] = cz;
  }
  return { T, nb, fn, area, vid, nv };
}

/** Fallback unwrap: angle-based charts, planar projection, shelf packing. Fast and always works. */
export function quickUnwrap(pos: Float32Array, angleDeg = 62, padPx = 6, res = 1024) {
  const { T, nb, fn, area } = weld(pos);
  const cosT = Math.cos((angleDeg * Math.PI) / 180);
  const chart = new Int32Array(T).fill(-1);
  const order = Array.from({ length: T }, (_, i) => i).sort((a, b) => area[b] - area[a]);
  const charts: any[] = []; const stack: number[] = [];
  for (const seed of order) {
    if (chart[seed] >= 0) continue;
    const cid = charts.length; const sx = fn[seed * 3], sy = fn[seed * 3 + 1], sz = fn[seed * 3 + 2];
    const tris: number[] = []; chart[seed] = cid; stack.push(seed);
    while (stack.length) {
      const t = stack.pop()!; tris.push(t);
      for (let e = 0; e < 3; e++) {
        const n = nb[t * 3 + e];
        if (n >= 0 && chart[n] < 0 && fn[n * 3] * sx + fn[n * 3 + 1] * sy + fn[n * 3 + 2] * sz >= cosT) { chart[n] = cid; stack.push(n); }
      }
    }
    charts.push({ tris });
  }
  const uv = new Float32Array(T * 6);
  for (const c of charts) {
    let nx = 0, ny = 0, nz = 0;
    for (const t of c.tris) { nx += fn[t * 3] * area[t]; ny += fn[t * 3 + 1] * area[t]; nz += fn[t * 3 + 2] * area[t]; }
    let l = Math.hypot(nx, ny, nz); if (l < 1e-12) { const t = c.tris[0]; nx = fn[t * 3]; ny = fn[t * 3 + 1]; nz = fn[t * 3 + 2]; l = 1; }
    nx /= l; ny /= l; nz /= l;
    let upx = 0, upy = 1, upz = 0; if (Math.abs(ny) > 0.92) { upx = 0; upy = 0; upz = ny > 0 ? -1 : 1; }
    const d = upx * nx + upy * ny + upz * nz; let vx = upx - nx * d, vy = upy - ny * d, vz = upz - nz * d; const vl = Math.hypot(vx, vy, vz); vx /= vl; vy /= vl; vz /= vl;
    const ux = vy * nz - vz * ny, uy = vz * nx - vx * nz, uz = vx * ny - vy * nx;
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const t of c.tris) for (let k = 0; k < 3; k++) {
      const i = t * 9 + k * 3; const px = pos[i], py = pos[i + 1], pz = pos[i + 2];
      const u = px * ux + py * uy + pz * uz, v = px * vx + py * vy + pz * vz;
      uv[t * 6 + k * 2] = u; uv[t * 6 + k * 2 + 1] = v;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    c.w = u1 - u0; c.h = v1 - v0; c.u0 = u0; c.v0 = v0; c.rot = false;
    if (c.h > c.w * 1.05) { c.rot = true; const w = c.w; c.w = c.h; c.h = w; }
  }
  const place = (pad: number) => {
    const sorted = charts.slice().sort((a, b) => b.h - a.h);
    let areaSum = 0, maxW = 0; for (const c of sorted) { areaSum += (c.w + pad) * (c.h + pad); maxW = Math.max(maxW, c.w + pad); }
    let best: any = null;
    for (const f of [0.95, 1.05, 1.15, 1.3, 1.5]) {
      const W = Math.max(Math.sqrt(areaSum) * f, maxW);
      let x = 0, y = 0, sh = 0, usedW = 0; const posn = new Map();
      for (const c of sorted) {
        if (x + c.w + pad > W + 1e-9 && x > 0) { y += sh; x = 0; sh = 0; }
        posn.set(c, [x + pad / 2, y + pad / 2]); x += c.w + pad; sh = Math.max(sh, c.h + pad); usedW = Math.max(usedW, x);
      }
      const side = Math.max(usedW, y + sh);
      if (!best || side < best.side) best = { side, posn };
    }
    return best;
  };
  let p = place(0);
  const pad = (padPx / res) * p.side * 1.15;
  p = place(pad);
  const L = p.side;
  for (const c of charts) {
    const [ox, oy] = p.posn.get(c);
    for (const t of c.tris) for (let k = 0; k < 3; k++) {
      const j = t * 6 + k * 2; let u = uv[j] - c.u0, v = uv[j + 1] - c.v0;
      if (c.rot) { const nu = c.w - v; const nv = u; u = nu; v = nv; }
      uv[j] = (u + ox) / L; uv[j + 1] = (v + oy) / L;
    }
  }
  return { uv, charts: charts.length, method: 'quick' as const };
}

// ---------------------------------------------------------------- xatlas in a worker
let xatlasP: Promise<any> | null = null;
function loadXAtlas(): Promise<any> {
  if (xatlasP) return xatlasP;
  xatlasP = (async () => {
    const worker = new Worker('/app/vendor/xatlas.js', { type: 'module' });
    const Api: any = wrap(worker);
    const inst = await new Api(proxy(() => {}), proxy((path: string, dir: string) => (path === 'xatlas.wasm' ? '/app/vendor/xatlas.wasm' : dir + path)), proxy(() => {}));
    const t0 = performance.now();
    while (!(await inst.loaded)) {
      if (performance.now() - t0 > 15000) throw new Error('xatlas did not load');
      await sleep(60);
    }
    return inst;
  })();
  xatlasP.catch(() => { xatlasP = null; });
  return xatlasP;
}

/**
 * Generate UVs for a triangle soup. Tries xatlas first (better charts, less stretching); falls back to the quick unwrap.
 * Returns per-corner UVs in the same triangle order as `pos`.
 */
export async function smartUnwrap(pos: Float32Array, res = 1024, padPx = 6): Promise<{ uv: Float32Array; charts: number; method: 'xatlas' | 'quick' }> {
  const { T, vid, nv } = weld(pos);
  if (nv < 65000 && T > 0) {
    try {
      const xa = await loadXAtlas();
      const verts = new Float32Array(nv * 3);
      for (let i = 0; i < T * 3; i++) { const v = vid[i]; verts[v * 3] = pos[i * 3]; verts[v * 3 + 1] = pos[i * 3 + 1]; verts[v * 3 + 2] = pos[i * 3 + 2]; }
      const idx = new Uint16Array(T * 3); for (let i = 0; i < T * 3; i++) idx[i] = vid[i];
      await xa.createAtlas();
      await xa.addMesh(idx, verts, null, null, 'm', false, false, 1);
      const atlas = await xa.generateAtlas({ maxIterations: 2 }, { resolution: res, padding: padPx, bilinear: true, rotateCharts: true, blockAlign: false }, true);
      await xa.destroyAtlas();
      const m = atlas.meshes[0];
      if (!m || m.vertexCount > 65535 || m.index.length !== T * 3) throw new Error('xatlas result unusable');
      // xatlas keeps the triangle order, so corner i of the output maps to corner i of the input
      const uvOut = new Float32Array(T * 6);
      const c1 = m.vertex.coords1;
      for (let i = 0; i < T * 3; i++) { const v = m.index[i]; uvOut[i * 2] = c1[v * 2]; uvOut[i * 2 + 1] = c1[v * 2 + 1]; }
      // sanity: UVs inside 0-1 and not all zero
      let ok = false;
      for (let i = 0; i < uvOut.length; i++) { if (!(uvOut[i] >= -0.01 && uvOut[i] <= 1.01)) { ok = false; break; } if (uvOut[i] > 0) ok = true; }
      if (!ok) throw new Error('xatlas UVs out of range');
      return { uv: uvOut, charts: atlas.atlasCount ? (atlas as any).chartCount || 0 : 0, method: 'xatlas' };
    } catch (e) {
      console.warn('xatlas failed, using the quick unwrap:', e);
    }
  }
  return quickUnwrap(pos, 62, padPx, res);
}

// The 3D and Materials raster render (Illustrator's Render settings): the solid's faces drawn into pixels with a depth
// buffer and per-pixel lighting from normals blended across smooth surfaces (no facets, no shading steps), and with
// Ray Tracing on, shadows the solid casts on itself (a shadow map per light, softened by the light's Softness),
// ambient occlusion in its creases, and its shadow on the ground (Shadows: behind or below the object). Quality picks
// the resolution and the samples; Reduce Noise smooths the occlusion and shadow terms. Everything here is plain
// arithmetic on typed arrays: the caller turns the pixels into a picture.
import type { Vec } from '../math/matrix';
import { lightDirection, triangulateContours, type Camera, type Face3D, type Solid3DParams, type V3 } from './solid3d';

export type RenderQuality = 'low' | 'medium' | 'high';
export interface Render3D {
  /** Show only the faces' edges (vector mode: strokes, no fill). */
  wireframe: boolean;
  /** Shadows, ambient occlusion and soft light (a raster picture). */
  raytrace: boolean;
  quality: RenderQuality;
  /** Smooth the noise out of the occlusion and the soft shadows. */
  denoise: boolean;
  /** Draw as vector faces (off: a smooth raster picture, even without ray tracing). */
  vector: boolean;
}
/** Smooth (a raster picture) by default, like Illustrator; Render as Vector gives shaded vector faces. */
export const defaultRender3D = (): Render3D => ({ wireframe: false, raytrace: false, quality: 'medium', denoise: true, vector: false });

export interface Shadow3D {
  on: boolean;
  /** Behind the object (on a wall) or below it (on the floor). */
  position: 'behind' | 'below';
  /** How far the wall / floor is from the object, in document units. */
  distance: number;
  /** How dark, 0…1. */
  opacity: number;
  /** How soft its edge is, 0…1. */
  softness: number;
}
export const defaultShadow3D = (): Shadow3D => ({ on: false, position: 'below', distance: 0, opacity: 0.55, softness: 0.35 });

/** Pixels per document unit and samples per pixel for each quality. */
const QUALITY: Record<RenderQuality, { ppu: number; ss: number; ao: number; pcf: number }> = {
  low: { ppu: 1, ss: 1, ao: 6, pcf: 1 },
  medium: { ppu: 1.25, ss: 2, ao: 8, pcf: 2 },
  high: { ppu: 2, ss: 2, ao: 14, pcf: 3 },
};
const MAX_PIXELS = 4096 * 4096;

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: V3): V3 => { const l = Math.sqrt(dot(a, a)); return l < 1e-12 ? [0, 0, 1] : [a[0] / l, a[1] / l, a[2] / l]; };

/** One triangle to draw: view-space corners, their screen points and normals, and whether it's the front (art) face. */
interface Tri { p: [V3, V3, V3]; s: [Vec, Vec, Vec]; n: [V3, V3, V3] }

/** The faces as triangles with smooth normals (a corner shared by smooth faces takes their mean). */
function triangles(faces: Face3D[], cam: Camera): Tri[] {
  // Corners on one spot share a key (a number: much cheaper than strings for thousands of corners).
  const key = (v: V3) => (Math.round(v[0] * 64) * 73856093) ^ (Math.round(v[1] * 64) * 19349663) ^ (Math.round(v[2] * 64) * 83492791);
  const acc = new Map<number, V3>();
  const out: { p: V3[]; f: Face3D }[] = [];
  for (const f of faces) {
    if (f.away) continue;
    // Quads and triangles as fans; flat ends (with holes) through the ear-clipper on their screen shape.
    let tris: V3[][] = [];
    if (f.view.length === 1 && f.view[0].length <= 4) { const c = f.view[0]; for (let i = 1; i + 1 < c.length; i++) tris.push([c[0], c[i], c[i + 1]]); }
    else {
      const back = new Map<Vec, V3>();
      const proj = f.view.map((c) => c.map((v) => { const q = cam.project(v); back.set(q, v); return q; }));
      tris = triangulateContours(proj).map((t) => t.map((q) => back.get(q)!)).filter((t) => t.every(Boolean));
    }
    for (const t of tris) {
      out.push({ p: t, f });
      if (f.smooth) {
        const fn = cross(sub(t[1], t[0]), sub(t[2], t[0]));
        const w = Math.sqrt(dot(fn, fn)) || 1e-9;
        for (const v of t) { const k = key(v), a = acc.get(k) ?? [0, 0, 0]; a[0] += f.n[0] * w; a[1] += f.n[1] * w; a[2] += f.n[2] * w; acc.set(k, a); }
      }
    }
  }
  return out.map(({ p, f }) => ({
    p: p as [V3, V3, V3],
    s: p.map((v) => cam.project(v)) as [Vec, Vec, Vec],
    n: p.map((v) => { if (!f.smooth) return f.n; const a = acc.get(key(v)); const n = a ? unit(a) : f.n; return dot(n, f.n) < 0.2 ? f.n : n; }) as [V3, V3, V3],
  }));
}

export interface RenderOut { pixels: Uint8ClampedArray; width: number; height: number; x: number; y: number; w: number; h: number }

/**
 * Render a solid: faces and camera from buildSolidScene, its color (0–255), settings. The picture covers (x, y, w, h)
 * in the solid's own coordinates.
 */
export function renderSolid(faces: Face3D[], cam: Camera, color: [number, number, number], p: Solid3DParams, r: Render3D, sh: Shadow3D | null): RenderOut | null {
  const q = QUALITY[r.quality] ?? QUALITY.medium;
  const tris = triangles(faces, cam);
  if (!tris.length) return null;
  // Light directions (toward the lights), the eye, the material.
  const lights = p.lights.map((l) => ({ l, dir: lightDirection(l) }));
  // The ground: a wall behind the solid or a floor below it, in view space.
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of tris) for (let i = 0; i < 3; i++) { const s = t.s[i]; x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); x1 = Math.max(x1, s.x); y1 = Math.max(y1, s.y); }
  const ground = sh?.on ? sh : null;
  let shadowTris: [Vec, Vec, Vec][] = [];
  if (ground) {
    const drop = shadowProjector(tris, cam, p, ground);
    shadowTris = tris.map((t) => t.p.map(drop) as [Vec, Vec, Vec]);
    for (const st of shadowTris) for (const s2 of st) { x0 = Math.min(x0, s2.x); y0 = Math.min(y0, s2.y); x1 = Math.max(x1, s2.x); y1 = Math.max(y1, s2.y); }
  }
  const soft = sh?.on ? sh.softness : 0;
  const pad = 2 + (ground ? soft * Math.max(x1 - x0, y1 - y0) * 0.08 : 0);
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  let k = q.ppu * q.ss;
  const bw = x1 - x0, bh = y1 - y0;
  if (!(bw > 0 && bh > 0)) return null;
  if (bw * bh * k * k > MAX_PIXELS) k = Math.sqrt(MAX_PIXELS / (bw * bh));
  const W = Math.max(1, Math.ceil(bw * k)), H = Math.max(1, Math.ceil(bh * k));
  const N = W * H;
  // G-buffer: depth (view z, larger is nearer), normal, position.
  const zb = new Float32Array(N).fill(-Infinity), nb = new Float32Array(N * 3), pb = new Float32Array(N * 3);
  const raster = (s: [Vec, Vec, Vec], plot: (i: number, w0: number, w1: number, w2: number) => void) => {
    const A = { x: (s[0].x - x0) * k, y: (s[0].y - y0) * k }, B = { x: (s[1].x - x0) * k, y: (s[1].y - y0) * k }, C = { x: (s[2].x - x0) * k, y: (s[2].y - y0) * k };
    const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(area) < 1e-12) return;
    const minX = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x))), maxX = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
    const minY = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y))), maxY = Math.min(H - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((B.x - px) * (C.y - py) - (B.y - py) * (C.x - px)) / area, w1 = ((C.x - px) * (A.y - py) - (C.y - py) * (A.x - px)) / area, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        plot(y * W + x, w0, w1, w2);
      }
    }
  };
  // The solid into the G-buffer (inlined: this loop is most of the render's time).
  for (const t of tris) {
    const ax = (t.s[0].x - x0) * k, ay = (t.s[0].y - y0) * k, bx = (t.s[1].x - x0) * k, by = (t.s[1].y - y0) * k, cx = (t.s[2].x - x0) * k, cy = (t.s[2].y - y0) * k;
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-12) continue;
    const inv = 1 / area;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
    if (minX > maxX || minY > maxY) continue;
    const [p0, p1, p2] = t.p, [n0, n1, n2] = t.n;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv, w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const i = y * W + x, z = p0[2] * w0 + p1[2] * w1 + p2[2] * w2;
        if (z <= zb[i]) continue;
        zb[i] = z;
        const j = i * 3;
        nb[j] = n0[0] * w0 + n1[0] * w1 + n2[0] * w2; nb[j + 1] = n0[1] * w0 + n1[1] * w1 + n2[1] * w2; nb[j + 2] = n0[2] * w0 + n1[2] * w1 + n2[2] * w2;
        pb[j] = p0[0] * w0 + p1[0] * w1 + p2[0] * w2; pb[j + 1] = p0[1] * w0 + p1[1] * w1 + p2[1] * w2; pb[j + 2] = z;
      }
    }
  }
  // Ray tracing: a shadow map per light (orthographic, along the light), and occlusion from the depth buffer.
  const rt = r.raytrace;
  const shadowMaps = rt ? lights.map(({ dir, l }) => {
    const up: V3 = Math.abs(dir[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const U = unit(cross(up, dir)), V = cross(dir, U);
    let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
    for (const t of tris) for (const v of t.p) { const a = dot(v, U), b = dot(v, V); u0 = Math.min(u0, a); v0 = Math.min(v0, b); u1 = Math.max(u1, a); v1 = Math.max(v1, b); }
    const S = 768, sk = (S - 2) / Math.max(u1 - u0, v1 - v0, 1e-6), map = new Float32Array(S * S).fill(-Infinity);
    for (const t of tris) {
      const P = t.p.map((v) => ({ x: (dot(v, U) - u0) * sk + 1, y: (dot(v, V) - v0) * sk + 1, d: dot(v, dir) }));
      const area = (P[1].x - P[0].x) * (P[2].y - P[0].y) - (P[1].y - P[0].y) * (P[2].x - P[0].x);
      if (Math.abs(area) < 1e-12) continue;
      const mnx = Math.max(0, Math.floor(Math.min(P[0].x, P[1].x, P[2].x))), mxx = Math.min(S - 1, Math.ceil(Math.max(P[0].x, P[1].x, P[2].x)));
      const mny = Math.max(0, Math.floor(Math.min(P[0].y, P[1].y, P[2].y))), mxy = Math.min(S - 1, Math.ceil(Math.max(P[0].y, P[1].y, P[2].y)));
      for (let y = mny; y <= mxy; y++) for (let x = mnx; x <= mxx; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((P[1].x - px) * (P[2].y - py) - (P[1].y - py) * (P[2].x - px)) / area, w1 = ((P[2].x - px) * (P[0].y - py) - (P[2].y - py) * (P[0].x - px)) / area, w2 = 1 - w0 - w1;
        if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
        const d = P[0].d * w0 + P[1].d * w1 + P[2].d * w2, i = y * S + x;
        if (d > map[i]) map[i] = d;
      }
    }
    const bias = 1.5 / sk, rad = Math.max(0, Math.round(q.pcf * (0.5 + l.softness * 3)));
    // How lit a point is by this light, 0…1 (percentage-closer filtering softens the edge).
    return (v: V3): number => {
      const x = (dot(v, U) - u0) * sk + 1, y = (dot(v, V) - v0) * sk + 1, d = dot(v, dir);
      let lit = 0, n = 0;
      for (let j = -rad; j <= rad; j++) for (let i = -rad; i <= rad; i++) {
        const xi = Math.min(S - 1, Math.max(0, Math.floor(x) + i)), yi = Math.min(S - 1, Math.max(0, Math.floor(y) + j));
        n++; if (d >= map[yi * S + xi] - bias * (1 + Math.abs(i) + Math.abs(j))) lit++;
      }
      return n ? lit / n : 1;
    };
  }) : [];
  // Ambient occlusion: how much nearer surface surrounds each pixel (from the depth buffer, a few rings of samples).
  let ao: Float32Array | null = null;
  if (rt) {
    ao = new Float32Array(N).fill(1);
    const R = Math.max(2, Math.round(Math.min(W, H) * 0.035)), depthRange = Math.max(1e-6, (x1 - x0) * 0.08);
    const dirs = Array.from({ length: q.ao }, (_, i) => { const a = (i / q.ao) * Math.PI * 2 + 0.37; return [Math.cos(a), Math.sin(a)]; });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, z = zb[i];
      if (z === -Infinity) continue;
      let occ = 0;
      dirs.forEach(([dx, dy], s) => {
        const rr = R * (0.35 + 0.65 * ((s * 7919) % 13) / 12);
        const xs = Math.round(x + dx * rr), ys = Math.round(y + dy * rr);
        if (xs < 0 || ys < 0 || xs >= W || ys >= H) return;
        const dz = zb[ys * W + xs] - z;
        if (dz > 0.02 * depthRange && dz < depthRange * 4) occ += Math.min(1, dz / depthRange);
      });
      ao[i] = 1 - 0.75 * (occ / dirs.length);
    }
    if (r.denoise) ao = blur(ao, W, H, Math.max(1, Math.round(R / 3)), zb);
  }
  // Shade.
  const out = new Uint8ClampedArray(N * 4);
  const amb = p.ambient, metal = Math.min(1, Math.max(0, (p as Solid3DParams & { metallic?: number }).metallic ?? 0));
  const shadowTerm = new Float32Array(rt ? N * lights.length : 0);
  if (rt) {
    for (let i = 0; i < N; i++) {
      if (zb[i] === -Infinity) continue;
      const v: V3 = [pb[i * 3], pb[i * 3 + 1], pb[i * 3 + 2]];
      shadowMaps.forEach((f, li) => { shadowTerm[i * lights.length + li] = f(v); });
    }
    if (r.denoise) for (let li = 0; li < lights.length; li++) {
      const one = Float32Array.from({ length: N }, (_, i) => shadowTerm[i * lights.length + li]);
      const sm = blur(one, W, H, 1, zb);
      for (let i = 0; i < N; i++) shadowTerm[i * lights.length + li] = sm[i];
    }
  }
  const LN = lights.length, Ld = lights.map((x) => x.dir), Li = lights.map((x) => x.l.intensity), Ls = lights.map((x) => x.l.softness), Lc = lights.map((x) => x.l.color);
  const spec = p.specular, shin = p.shininess, persp = cam.eye !== null, eye = cam.eye ?? 0;
  for (let i = 0; i < N; i++) {
    if (zb[i] === -Infinity) continue;
    const j = i * 3;
    let nx = nb[j], ny = nb[j + 1], nz = nb[j + 2];
    const nl = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    let rr = 0, gg = 0, bb2 = 0, sr = 0, sg = 0, sb = 0;
    if (!p.shade) { rr = gg = bb2 = 1; }
    else {
      rr = gg = bb2 = amb * (ao ? ao[i] : 1);
      // Toward the eye: straight at the viewer, or (with perspective) toward the eye point.
      let ex = 0, ey = 0, ez = 1;
      if (persp) { ex = -pb[j]; ey = -pb[j + 1]; ez = eye - pb[j + 2]; const el = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1; ex /= el; ey /= el; ez /= el; }
      for (let li = 0; li < LN; li++) {
        const d = Ld[li], lit = rt ? shadowTerm[i * LN + li] : 1, soft = Ls[li];
        const diff = Li[li] * Math.max(0, (nx * d[0] + ny * d[1] + nz * d[2] + soft) / (1 + soft)) * lit;
        const c = Lc[li];
        rr += diff * c[0]; gg += diff * c[1]; bb2 += diff * c[2];
        if (spec > 0 && diff > 0) {
          let hx = d[0] + ex, hy = d[1] + ey, hz = d[2] + ez;
          const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1; hx /= hl; hy /= hl; hz /= hl;
          const sp = spec * Li[li] * Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), shin) * lit;
          sr += sp * c[0]; sg += sp * c[1]; sb += sp * c[2];
        }
      }
    }
    // Metal tints its highlight with its own color; plastic highlights stay white.
    const o = i * 4, w = 255 * (1 - metal);
    out[o] = color[0] * rr + sr * (w + color[0] * metal);
    out[o + 1] = color[1] * gg + sg * (w + color[1] * metal);
    out[o + 2] = color[2] * bb2 + sb * (w + color[2] * metal);
    out[o + 3] = 255;
  }
  // The ground shadow, under the solid.
  if (ground && sh) {
    let m: Float32Array = new Float32Array(N);
    for (const st of shadowTris) raster(st, (i) => { m[i] = 1; });
    const rad = Math.round(soft * Math.min(W, H) * 0.05);
    if (rad > 0) m = blur(m, W, H, rad, null);
    for (let i = 0; i < N; i++) {
      if (zb[i] !== -Infinity || m[i] <= 0) continue;
      out[i * 4] = 0; out[i * 4 + 1] = 0; out[i * 4 + 2] = 0; out[i * 4 + 3] = Math.round(255 * m[i] * sh.opacity);
    }
  }
  // Down to the output size (the supersampling is the anti-aliasing).
  const ss = q.ss;
  const ow = Math.max(1, Math.floor(W / ss)), oh = Math.max(1, Math.floor(H / ss));
  const px = new Uint8ClampedArray(ow * oh * 4);
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    let r0 = 0, g0 = 0, b0 = 0, a0 = 0;
    for (let j = 0; j < ss; j++) for (let i = 0; i < ss; i++) {
      const s = ((y * ss + j) * W + (x * ss + i)) * 4, a = out[s + 3];
      r0 += out[s] * a; g0 += out[s + 1] * a; b0 += out[s + 2] * a; a0 += a;
    }
    const d = (y * ow + x) * 4;
    if (a0 > 0) { px[d] = r0 / a0; px[d + 1] = g0 / a0; px[d + 2] = b0 / a0; }
    px[d + 3] = a0 / (ss * ss);
  }
  return { pixels: px, width: ow, height: oh, x: x0, y: y0, w: (ow * ss) / k, h: (oh * ss) / k };
}

/** A box blur (two passes), kept from bleeding across depth jumps when a depth buffer is given. */
function blur(src: Float32Array, W: number, H: number, r: number, zb: Float32Array | null): Float32Array {
  const pass = (a: Float32Array, horiz: boolean) => {
    const b = new Float32Array(a.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (zb && zb[i] === -Infinity) { b[i] = a[i]; continue; }
      let s = 0, n = 0;
      for (let d = -r; d <= r; d++) {
        const xx = horiz ? x + d : x, yy = horiz ? y : y + d;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const j = yy * W + xx;
        if (zb && (zb[j] === -Infinity || Math.abs(zb[j] - zb[i]) > 4)) continue;
        s += a[j]; n++;
      }
      b[i] = n ? s / n : a[i];
    }
    return b;
  };
  return pass(pass(src, true), false);
}

/**
 * Where the solid's shadow lands, on screen: each point dropped along the first light, away from it, onto a wall
 * behind the solid (seen face on) or a floor below it. The floor is shown as if seen a little from above (it recedes
 * up the screen behind the solid), or a floor seen exactly edge on would hide the shadow.
 */
function shadowProjector(tris: Tri[], cam: Camera, p: Solid3DParams, sh: Shadow3D): (v: V3) => Vec {
  let zMin = Infinity, zMax = -Infinity, yMax = -Infinity;
  for (const t of tris) for (const v of t.p) { zMin = Math.min(zMin, v[2]); zMax = Math.max(zMax, v[2]); yMax = Math.max(yMax, v[1]); }
  const below = sh.position === 'below', dist = Math.max(0, sh.distance);
  const at = below ? yMax + dist : zMin - dist;
  const L = p.lights[0] ? lightDirection(p.lights[0]) : ([0.5, -0.5, 0.7] as V3);
  const axis = below ? 1 : 2, d = below ? -L[1] : -L[2];
  const FLOOR_TILT = 0.4;
  return (v: V3): Vec => {
    let g: V3;
    if (below ? L[1] >= -1e-3 : L[2] <= 1e-3) { g = [...v]; g[axis] = at; }
    else { const t = (at - v[axis]) / d; g = [v[0] - L[0] * t, v[1] - L[1] * t, v[2] - L[2] * t]; }
    if (!below) return cam.project(g);
    // On the floor: farther back (smaller z) is higher on the screen.
    const q = cam.project([g[0], at, zMax]);
    return { x: q.x, y: q.y - (zMax - g[2]) * FLOOR_TILT };
  };
}

/** The outline of a solid's shadow on the ground, as screen triangles (the vector shadow unions them). */
export function groundShadowTris(faces: Face3D[], cam: Camera, p: Solid3DParams, sh: Shadow3D): [Vec, Vec, Vec][] {
  const tris = triangles(faces, cam);
  const drop = shadowProjector(tris, cam, p, sh);
  return tris.map((t) => t.p.map(drop) as [Vec, Vec, Vec]);
}

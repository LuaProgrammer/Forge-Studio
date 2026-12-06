import { lerpColor } from '../color';
import { cubicEase } from '../easing';
import { evalProp } from './motion';
import { PD, ensurePaintDef, layerPropNames } from './schema';
import { clamp, deep, lerp } from '../util';


/* ================= interpolation ================= */
export function interp(type, a, b, u) {
  if (type === 'num') return lerp(a, b, u);
  if (type === 'vec2') return [lerp(a[0], b[0], u), lerp(a[1], b[1], u)];
  if (type === 'path') {
    if (!pathsCompatible(a, b)) return u < 1 ? a : b;
    return a.map((s, si) => ({ c: s.c, p: s.p.map((v, i) => { const w = b[si].p[i], n = Math.max(v.length, w.length), o = new Array(n); for (let j = 0; j < n; j++) o[j] = lerp(v[j] || 0, w[j] || 0, u); return o; }) }));
  }
  if (type === 'color') return lerpColor(a, b, u);
  if (type === 'list') { if (!a || !b || a.length !== b.length) return u < 1 ? a : b; return a.map((x, i) => lerp(x, b[i], u)); }
  if (type === 'paint') {
    // A VectorForge fill (pattern, picture, mesh…) has no in-between: it changes at the next key.
    if (a.type !== b.type || a.type === 'vf') return u < 1 ? a : b;
    const o: any = { type: a.type, color: lerpColor(a.color, b.color, u), angle: lerp(a.angle, b.angle, u), stops: a.stops };
    if (a.f || b.f) o.f = [lerp(a.f?.[0] ?? 0, b.f?.[0] ?? 0, u), lerp(a.f?.[1] ?? 0, b.f?.[1] ?? 0, u)];
    if (a.p0 && b.p0) { o.p0 = [lerp(a.p0[0], b.p0[0], u), lerp(a.p0[1], b.p0[1], u)]; o.p1 = [lerp(a.p1[0], b.p1[0], u), lerp(a.p1[1], b.p1[1], u)]; } else if (a.p0 || b.p0) { const q = u < 1 ? a : b; if (q.p0) { o.p0 = q.p0; o.p1 = q.p1; } }
    if (a.stops.length === b.stops.length) o.stops = a.stops.map((s, i) => [lerp(s[0], b.stops[i][0], u), lerpColor(s[1], b.stops[i][1], u)]);
    return o;
  }
  return a;
}
export function pathsCompatible(a, b) { return a && b && a.length === b.length && a.every((s, i) => s.p.length === b[i].p.length); }
export function propDef(name) { return PD[name]; }
export function getProp(L, name) { return L.props[name] || (L.props[name] = { v: deep((PD[name] || ensurePaintDef(name)).def) }); }
export function isAnimated(L, name) { const p = L.props[name]; return !!(p && p.k && p.k.length); }
export function evalPropBase(L, name, t) {
  const p = L.props[name], def = PD[name] || ensurePaintDef(name);
  if (!p) return def.def;
  if (!p.k || !p.k.length) return p.v;
  const k = p.k;
  if (t <= k[0].t) return k[0].v;
  const last = k[k.length - 1]; if (t >= last.t) return last.v;
  let i = 0; while (i < k.length - 2 && k[i + 1].t <= t) i++;
  const a = k[i], b = k[i + 1];
  if (a.e === 'hold') return a.v;
  const u = cubicEase(a.e, (t - a.t) / Math.max(1e-9, b.t - a.t));
  if (name === 'position' && (a.to || b.ti)) return spatialAt(a, b, u);
  return interp(def.type, a.v, b.v, u);
}
/* curved motion path between two position keys (out tangent a.to, in tangent b.ti), arc-length parameterised */
export function spatialAt(a, b, u) {
  const p0 = a.v, p3 = b.v, t0 = a.to || [0, 0], t1 = b.ti || [0, 0];
  const seg = { p0, p1: [p0[0] + t0[0], p0[1] + t0[1]], p2: [p3[0] + t1[0], p3[1] + t1[1]], p3 };
  const pt = s => { const v = 1 - s; return [v * v * v * seg.p0[0] + 3 * v * v * s * seg.p1[0] + 3 * v * s * s * seg.p2[0] + s * s * s * seg.p3[0], v * v * v * seg.p0[1] + 3 * v * v * s * seg.p1[1] + 3 * v * s * s * seg.p2[1] + s * s * s * seg.p3[1]]; };
  const N = 32, L = [0]; let prev = pt(0);
  for (let i = 1; i <= N; i++) { const q = pt(i / N); L.push(L[i - 1] + Math.hypot(q[0] - prev[0], q[1] - prev[1])); prev = q; }
  const tot = L[N]; if (tot < 1e-6) return pt(u);
  const d = clamp(u, -0.5, 1.5) * tot; if (u <= 0 || u >= 1) return pt(u);
  let i = 1; while (i < N && L[i] < d) i++;
  const s = (i - 1 + (d - L[i - 1]) / Math.max(1e-9, L[i] - L[i - 1])) / N;
  return pt(s);
}
/** A step run on every evaluated layer after its properties (motion paths set Position from their path). */
let evalHook: ((L: any, t: number, ev: any) => void) | null = null;
export function setEvalHook(f: (L: any, t: number, ev: any) => void) { evalHook = f; }
export function evalLayer(L, t) { const o: any = {}; for (const n of layerPropNames(L)) o[n] = evalProp(L, n, t); if (evalHook && L.follow) evalHook(L, t, o); return o; }
export function keyAt(L, name, t, eps) { const p = L.props[name]; if (!p || !p.k) return null; return p.k.find(k => Math.abs(k.t - t) < eps) || null; }
export function sortKeys(p) { p.k.sort((a, b) => a.t - b.t); }

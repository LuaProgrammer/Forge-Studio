import { lerpColor } from '../color';
import { bez, cubicEase, isGraph, solveX } from '../easing';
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
    if (a.smooth || b.smooth) o.smooth = lerp(a.smooth ?? 0, b.smooth ?? 0, u);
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
  if (flowsAt(k, i) || flowsAt(k, i + 1)) { const v = flowAt(def.type, name, k, i, t); if (v !== undefined) return v; }
  const u = cubicEase(a.e, (t - a.t) / Math.max(1e-9, b.t - a.t));
  if (name === 'position' && (a.to || b.ti)) return spatialAt(a, b, u);
  return interp(def.type, a.v, b.v, u);
}
/* ---------- keyframes the motion flows through ----------
   A key with `flow` is passed without stopping: the speed coming in is the speed going out. It comes from the keys on
   both sides (a monotone spline, so the value never swings past a keyframe); where the value turns back it is 0. */
/** Does the motion run through key i? Only between two moving parts: not at the ends, nor beside a hold or a bounce. */
export function flowsAt(k: any[], i: number) {
  if (!k[i]?.flow || i < 1 || i > k.length - 2) return false;
  const a = k[i - 1].e, b = k[i].e;
  return a !== 'hold' && b !== 'hold' && !isGraph(a) && !isGraph(b);
}
/** The speed through a key, from the speeds (d0, d1) and lengths (h0, h1) of the parts before and after it. */
function through(d0: number, d1: number, h0: number, h1: number) {
  if (d0 * d1 <= 0) return 0;
  const w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
  return (w0 + w1) / (w0 / d0 + w1 / d1);
}
const gap = (k: any[], i: number) => Math.max(1e-9, k[i + 1].t - k[i].t);
/** How far part i travels, for types measured as one progress: pixels along the motion path, else 1 per part. */
const reach = (name: string, k: any[], i: number) => (name === 'position' ? spatialLength(k[i], k[i + 1]) : 1);
/** The handles of part i as [x1, y1, x2, y2] in its own progress (0…1), with the flow of its keys; `c` picks a vec2's side. */
export function flowHandles(type: string, name: string, k: any[], i: number, c = 0): [number, number, number, number] | null {
  const a = k[i], b = k[i + 1]; if (!b || a.e === 'hold' || isGraph(a.e)) return null;
  const own = (type === 'num' || type === 'vec2') && name !== 'position', of = (key) => (type === 'num' ? key.v : key.v[c]);
  const size = (j) => (own ? of(k[j + 1]) - of(k[j]) : reach(name, k, j)), d = size(i), h = gap(k, i);
  const e = a.e.slice() as [number, number, number, number];
  const y = (j) => { const m = through(size(j - 1) / gap(k, j - 1), size(j) / gap(k, j), gap(k, j - 1), gap(k, j)); return Math.abs(d) < 1e-9 ? 0 : (m * h) / 3 / d; };
  if (flowsAt(k, i)) { e[0] = 1 / 3; e[1] = y(i); }
  if (flowsAt(k, i + 1)) { e[2] = 2 / 3; e[3] = 1 - y(i + 1); }
  return e;
}
function flowAt(type: string, name: string, k: any[], i: number, t: number) {
  const a = k[i], b = k[i + 1], x = (t - a.t) / gap(k, i);
  const prog = (c = 0) => { const e = flowHandles(type, name, k, i, c); return e ? bez(solveX(e[0], e[2], x), e[1], e[3]) : undefined; };
  if (type === 'vec2' && name !== 'position') return [lerp(a.v[0], b.v[0], prog(0)), lerp(a.v[1], b.v[1], prog(1))];
  const u = prog(); if (u === undefined) return undefined;
  return name === 'position' && (a.to || b.ti) ? spatialAt(a, b, u) : interp(type, a.v, b.v, u);
}
/** How long the motion path is between two Position keyframes. */
export function spatialLength(a, b) {
  if (!a.to && !b.ti) return Math.hypot(b.v[0] - a.v[0], b.v[1] - a.v[1]);
  const t0 = a.to || [0, 0], t1 = b.ti || [0, 0]; let l = 0, p = a.v;
  for (let i = 1; i <= 24; i++) {
    const s = i / 24, v = 1 - s, q = [0, 1].map((c) => v * v * v * a.v[c] + 3 * v * v * s * (a.v[c] + t0[c]) + 3 * v * s * s * (b.v[c] + t1[c]) + s * s * s * b.v[c]);
    l += Math.hypot(q[0] - p[0], q[1] - p[1]); p = q;
  }
  return l;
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
export function evalLayer(L, t) { const o: any = {}; for (const n of layerPropNames(L)) o[n] = evalProp(L, n, t); if (evalHook && (L.follow || L.autoOrient)) evalHook(L, t, o); /* (path effects that use another layer need to know when) */ if (L.pathFx) Object.defineProperty(o, '_t', { value: t }); return o; }
export function keyAt(L, name, t, eps) { const p = L.props[name]; if (!p || !p.k) return null; return p.k.find(k => Math.abs(k.t - t) < eps) || null; }
export function sortKeys(p) { p.k.sort((a, b) => a.t - b.t); }

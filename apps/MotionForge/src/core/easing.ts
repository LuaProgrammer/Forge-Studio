/* ================= easing ================= */
export const EASES = {
  linear: [0, 0, 1, 1],
  smooth: [0.33, 0, 0.67, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.65, 0, 0.35, 1],
  backOut: [0.34, 1.56, 0.64, 1],
  backIn: [0.36, 0, 0.66, -0.56],
  bounce: graphEase('bounce', 3, 0.35),
  spring: graphEase('spring', 4, 0.28),
  elastic: graphEase('elastic', 7, 0.5),
  hold: 'hold'
} as Record<string, any>;
export const EASE_NAMES = { linear: 'Linear', smooth: 'Smooth', easeIn: 'Ease in', easeOut: 'Ease out', easeInOut: 'In-out', backOut: 'Overshoot', backIn: 'Anticipate', bounce: 'Bounce', spring: 'Spring', elastic: 'Elastic', hold: 'Hold' };
/** Keyframes the motion passes without stopping (see core/model/interp.ts). */
export const FLOW_NAME = 'Flow through (no stop)';
export function easeName(e) {
  if (e === 'hold') return 'hold';
  if (isGraph(e)) return e.g ? e.g[0] : 'custom';
  for (const k in EASES) { const p = EASES[k]; if (Array.isArray(p) && p.every((v, i) => Math.abs(v - e[i]) < 1e-3)) return k; }
  return 'custom';
}
/** A copy that can be edited without changing the original. */
export const cloneEase = (e) => (e === 'hold' ? 'hold' : JSON.parse(JSON.stringify(e)));
export function bez(t, p1, p2) { const u = 1 - t; return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t; }
export function bezD(t, p1, p2) { const u = 1 - t; return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2); }
/** The Bézier parameter at which the curve with control points x1, x2 reaches x (0…1). */
export function solveX(x1, x2, x) {
  let t = x;
  for (let i = 0; i < 8; i++) { const fx = bez(t, x1, x2) - x, d = bezD(t, x1, x2); if (Math.abs(fx) < 1e-6) return t; if (Math.abs(d) < 1e-6) break; t -= fx / d; }
  let lo = 0, hi = 1; t = x;
  for (let i = 0; i < 40; i++) { const fx = bez(t, x1, x2); if (Math.abs(fx - x) < 1e-6) break; if (fx < x) lo = t; else hi = t; t = (lo + hi) / 2; }
  return t;
}
export function cubicEase(e, x) {
  if (e === 'hold') return 0;
  if (x <= 0) return 0; if (x >= 1) return 1;
  if (isGraph(e)) return graphAt(e, x);
  const [x1, y1, x2, y2] = e;
  if (x1 === y1 && x2 === y2) return x;
  return bez(solveX(x1, x2, x), y1, y2);
}

/* ================= easing graphs =================
   An easing with as many points as you like: { p: [[x, y, inX, inY, outX, outY], …], g? }. x is time and y is progress,
   both 0…1 from one keyframe to the next (y may pass either end); the handles are absolute positions. The first point
   is (0, 0) and the last (1, 1). `g` says which generator made it and with what settings (bounce, spring, elastic),
   so they can be changed; editing a point by hand drops it. */
export type EasePoint = [number, number, number, number, number, number];
export interface EaseGraph { p: EasePoint[]; g?: [string, number, number] }
export const isGraph = (e): e is EaseGraph => !!e && typeof e === 'object' && Array.isArray((e as any).p);

function graphAt(e: EaseGraph, x: number) {
  const p = e.p; let i = 0;
  while (i < p.length - 2 && p[i + 1][0] <= x) i++;
  const a = p[i], b = p[i + 1], dx = b[0] - a[0];
  if (dx < 1e-6) return b[1];
  const cl = (v) => Math.min(1, Math.max(0, (v - a[0]) / dx)), t = solveX(cl(a[4]), cl(b[2]), (x - a[0]) / dx), u = 1 - t;
  return u * u * u * a[1] + 3 * u * u * t * a[5] + 3 * u * t * t * b[3] + t * t * t * b[1];
}
/** Any easing as a graph with the same shape, to add points to. */
export function toGraph(e): EaseGraph {
  if (isGraph(e)) return cloneEase(e);
  const [a, b, c, d] = e === 'hold' ? [0.33, 0, 0.67, 1] : e;
  return { p: [[0, 0, 0, 0, a, b], [1, 1, c, d, 1, 1]] };
}
/** Bounce: `n` bounces, each `amt` as high as the one before. Spring and elastic: `n` swings, each `amt` as wide. */
export function graphEase(kind: string, n: number, amt: number): EaseGraph {
  n = Math.max(1, Math.round(n)); amt = Math.min(0.95, Math.max(0.02, amt));
  const p: EasePoint[] = [[0, 0, 0, 0, 0, 0]], g: [string, number, number] = [kind, n, amt];
  if (kind === 'bounce') {
    // A falling ball: every arc is a parabola, so it takes the square root of its height in time.
    const hs = Array.from({ length: n }, (_, i) => Math.pow(amt, i + 1)), total = 1 + hs.reduce((s, v) => s + 2 * Math.sqrt(v), 0);
    let x = 1 / total; p[0][4] = x / 3;
    p.push([x, 1, x * 2 / 3, 1 / 3, x, 1]);
    for (const v of hs) {
      const w = Math.sqrt(v) / total, a = p[p.length - 1];
      a[4] = x + w / 3; a[5] = 1 - v * 2 / 3;
      p.push([x + w, 1 - v, x + w * 2 / 3, 1 - v, x + w * 4 / 3, 1 - v]);
      x += 2 * w;
      p.push([x, 1, x - w / 3, 1 - v * 2 / 3, x, 1]);
    }
  } else {
    const N = n + 1, w = 1 / N, c = 0.3642;
    p[0][4] = w * c;
    for (let i = 1; i <= N; i++) { const x = i * w, y = i === N ? 1 : 1 - Math.pow(-amt, i); p.push([x, y, x - w * c, y, x + w * c, y]); }
  }
  const z = p[p.length - 1]; z[0] = 1; z[1] = 1; z[4] = 1; z[5] = 1;
  return { p, g };
}

import { V } from './path';
import { clamp, lerp } from '../util';


/* ================= shape generators ================= */
export const KAPPA = 0.5522847498;
export function roundedPoly(pts, r, rInner = r, isInner = null) {
  const n = pts.length, out: any[] = [];
  for (let i = 0; i < n; i++) {
    const P = pts[i], A = pts[(i - 1 + n) % n], B = pts[(i + 1) % n];
    const rr = isInner && isInner(i) ? rInner : r;
    if (rr <= 0.01) { out.push(V(P[0], P[1])); continue; }
    let ax = A[0] - P[0], ay = A[1] - P[1], bx = B[0] - P[0], by = B[1] - P[1];
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 1e-6 || lb < 1e-6) { out.push(V(P[0], P[1])); continue; }
    ax /= la; ay /= la; bx /= lb; by /= lb;
    const theta = Math.acos(clamp(ax * bx + ay * by, -1, 1));
    if (theta > Math.PI - 1e-3) { out.push(V(P[0], P[1])); continue; }
    let d = rr / Math.tan(theta / 2); const dmax = Math.min(la, lb) * 0.5; if (d > dmax) d = dmax;
    const reff = d * Math.tan(theta / 2), sweep = Math.PI - theta, hl = 4 / 3 * Math.tan(sweep / 4) * reff;
    const T1 = [P[0] + ax * d, P[1] + ay * d], T2 = [P[0] + bx * d, P[1] + by * d];
    out.push(V(T1[0], T1[1], 0, 0, -ax * hl, -ay * hl));
    out.push(V(T2[0], T2[1], -bx * hl, -by * hl, 0, 0));
  }
  return { c: true, p: out };
}
export function ellipsePath(w, hh) {
  const rx = w / 2, ry = hh / 2, kx = rx * KAPPA, ky = ry * KAPPA;
  return { c: true, p: [V(0, -ry, -kx, 0, kx, 0), V(rx, 0, 0, -ky, 0, ky), V(0, ry, kx, 0, -kx, 0), V(-rx, 0, 0, ky, 0, -ky)] };
}
/** A pie, open arc or chord of the ellipse: `start` in degrees clockwise from 3 o'clock, `sweep` onwards from it.
    Always four curve segments, so an animated arc keeps its node count (path conversion and morphing stay smooth). */
export function ellipseArc(w, hh, start, sweep, type: string) {
  const rx = w / 2, ry = hh / 2, t0 = start * Math.PI / 180, dt = sweep * Math.PI / 180 / 4, k = 4 / 3 * Math.tan(dt / 4);
  const p: any[] = [];
  for (let i = 0; i <= 4; i++) {
    const t = t0 + i * dt, dx = -rx * Math.sin(t) * k, dy = ry * Math.cos(t) * k;
    p.push(V(rx * Math.cos(t), ry * Math.sin(t), i ? -dx : 0, i ? -dy : 0, i < 4 ? dx : 0, i < 4 ? dy : 0));
  }
  if (type === 'slice') p.unshift(V(0, 0));
  return { c: type !== 'arc', p };
}
export function starPoints(n, R, r) { const pts: any[] = []; for (let i = 0; i < n * 2; i++) { const a = -Math.PI / 2 + i * Math.PI / n, rad = i % 2 ? r : R; pts.push([Math.cos(a) * rad, Math.sin(a) * rad]); } return pts; }
export function polyPoints(n, R) { const pts: any[] = []; for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + i * 2 * Math.PI / n; pts.push([Math.cos(a) * R, Math.sin(a) * R]); } return pts; }
export function wavePath(w, amp, wl, phaseDeg, depth) {
  wl = Math.max(2, wl); const ph = phaseDeg * Math.PI / 180, step = wl / 16, x0 = -w / 2, x1 = w / 2, p: any[] = [];
  const n = Math.max(2, Math.ceil(w / step));
  for (let i = 0; i <= n; i++) { const x = lerp(x0, x1, i / n); p.push(V(x, Math.sin(2 * Math.PI * x / wl + ph) * amp)); }
  p.push(V(x1, depth)); p.push(V(x0, depth));
  return { c: true, p };
}

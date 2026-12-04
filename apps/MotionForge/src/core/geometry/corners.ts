import { V } from './path';
import { clamp } from '../util';
import { hasHandles } from '../../render/geometry';


export function expandCorners(subs) {
  if (!subs || !subs.some(s => s.p.some(v => v[6] > 0.01))) return subs;
  return subs.map(sub => {
    const p = sub.p, n = p.length; if (n < 3 && !sub.c) return sub;
    const out: any[] = [];
    for (let i = 0; i < n; i++) {
      const v = p[i], r = v[6] || 0, end = !sub.c && (i === 0 || i === n - 1);
      if (r <= 0.01 || end || hasHandles(v)) { out.push(v.slice(0, 6)); continue; }
      const A = p[(i - 1 + n) % n], B = p[(i + 1) % n];
      const ax0 = A[4] || A[5] ? A[0] + A[4] : A[0], ay0 = A[4] || A[5] ? A[1] + A[5] : A[1];
      const bx0 = B[2] || B[3] ? B[0] + B[2] : B[0], by0 = B[2] || B[3] ? B[1] + B[3] : B[1];
      let ax = ax0 - v[0], ay = ay0 - v[1], bx = bx0 - v[0], by = by0 - v[1];
      const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 1e-6 || lb < 1e-6) { out.push(v.slice(0, 6)); continue; }
      ax /= la; ay /= la; bx /= lb; by /= lb;
      const theta = Math.acos(clamp(ax * bx + ay * by, -1, 1)); if (theta > Math.PI - 1e-3 || theta < 1e-3) { out.push(v.slice(0, 6)); continue; }
      let d = r / Math.tan(theta / 2); const dmax = Math.min(Math.hypot(A[0] - v[0], A[1] - v[1]), Math.hypot(B[0] - v[0], B[1] - v[1])) * 0.5; if (d > dmax) d = dmax;
      const reff = d * Math.tan(theta / 2), hl = 4 / 3 * Math.tan((Math.PI - theta) / 4) * reff;
      out.push(V(v[0] + ax * d, v[1] + ay * d, 0, 0, -ax * hl, -ay * hl));
      out.push(V(v[0] + bx * d, v[1] + by * d, -bx * hl, -by * hl, 0, 0));
    }
    return { c: sub.c, p: out };
  });
}

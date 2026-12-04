/* ================= easing ================= */
export const EASES = {
  linear: [0, 0, 1, 1],
  smooth: [0.33, 0, 0.67, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.65, 0, 0.35, 1],
  backOut: [0.34, 1.56, 0.64, 1],
  backIn: [0.36, 0, 0.66, -0.56],
  hold: 'hold'
};
export const EASE_NAMES = { linear: 'Linear', smooth: 'Smooth', easeIn: 'Ease in', easeOut: 'Ease out', easeInOut: 'In-out', backOut: 'Overshoot', backIn: 'Anticipate', hold: 'Hold' };
export function easeName(e) { if (e === 'hold') return 'hold'; for (const k in EASES) { const p = EASES[k]; if (p !== 'hold' && p.every((v, i) => Math.abs(v - e[i]) < 1e-3)) return k; } return 'custom'; }
export function bez(t, p1, p2) { const u = 1 - t; return 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t; }
export function bezD(t, p1, p2) { const u = 1 - t; return 3 * u * u * p1 + 6 * u * t * (p2 - p1) + 3 * t * t * (1 - p2); }
export function cubicEase(e, x) {
  if (e === 'hold') return 0;
  const [x1, y1, x2, y2] = e;
  if (x <= 0) return 0; if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x;
  let t = x;
  for (let i = 0; i < 8; i++) { const fx = bez(t, x1, x2) - x, d = bezD(t, x1, x2); if (Math.abs(fx) < 1e-6) return bez(t, y1, y2); if (Math.abs(d) < 1e-6) break; t -= fx / d; }
  let lo = 0, hi = 1; t = x;
  for (let i = 0; i < 40; i++) { const fx = bez(t, x1, x2); if (Math.abs(fx - x) < 1e-6) break; if (fx < x) lo = t; else hi = t; t = (lo + hi) / 2; }
  return bez(t, y1, y2);
}

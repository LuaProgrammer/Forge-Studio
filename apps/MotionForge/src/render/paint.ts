import { easeAt } from '@forge/drawing/paint/gradops';
import { css, hex2rgba, lerpColor } from '../core/color';
import { clamp, cx, mkCanvas } from '../core/util';
import { gradPoints } from './geometry';
import { vfStyle } from './vf-fx';

/** The stops a gradient of this smoothness (0…1) is drawn with: eased into and out of each one (as easedStops in @forge/drawing). */
export function easedPairs(stops, smooth = 0) {
  if (!(smooth > 0)) return stops;
  const out = [];
  stops.forEach((q, i) => {
    const p = stops[i - 1];
    if (p && q[0] - p[0] > 1e-4) for (let k = 1; k < 12; k++) out.push([p[0] + (q[0] - p[0]) * k / 12, lerpColor(p[1], q[1], easeAt(k / 12, smooth))]);
    out.push(q);
  });
  return out;
}

export function makePaint(ctx, paint, b) {
  if (!paint || paint.type === 'none') return null;
  if (paint.type === 'solid') return css(paint.color);
  if (paint.type === 'vf') return vfStyle(ctx, paint, b);
  const stops = easedPairs([...paint.stops].sort((a, b) => a[0] - b[0]), paint.smooth);
  const { p0, p1 } = gradPoints(paint, b), vx = p1[0] - p0[0], vy = p1[1] - p0[1], r = Math.max(0.5, Math.hypot(vx, vy)), ang = Math.atan2(vy, vx);
  let g;
  if (paint.type === 'linear') g = ctx.createLinearGradient(p0[0], p0[1], p1[0], p1[1]);
  else if (paint.type === 'angular' && ctx.createConicGradient) g = ctx.createConicGradient(ang, p0[0], p0[1]);
  else if (paint.type === 'diamond') {
    const pat = ctx.createPattern(diamondTex(stops), 'no-repeat'), S2 = DIA / 2;
    pat.setTransform(new DOMMatrix().translateSelf(p0[0], p0[1]).rotateSelf(ang * 180 / Math.PI).scaleSelf(4 * r / DIA, 4 * r / DIA).translateSelf(-S2, -S2));
    return pat;
  } else {
    // An off-center focus (VectorForge's radial gradients), kept as an offset from the center.
    const f = paint.f || [0, 0];
    g = ctx.createRadialGradient(p0[0] + f[0], p0[1] + f[1], 0, p0[0], p0[1], r);
  }
  for (const s of stops) g.addColorStop(clamp(s[0], 0, 1), css(s[1]));
  if (paint.type === 'angular' && stops.length) g.addColorStop(1, css(stops[stops.length - 1][1]));
  return g;
}
/* diamond gradient texture: covers twice the box so rotated corners stay filled */
export const DIA = 256, diaCache = new Map();
export function diamondTex(stops) {
  const key = JSON.stringify(stops); let c = diaCache.get(key); if (c) return c;
  const lut = mkCanvas(256, 1), lx = cx(lut), lg = lx.createLinearGradient(0, 0, 256, 0); for (const s of stops) lg.addColorStop(clamp(s[0], 0, 1), css(s[1])); lx.fillStyle = lg; lx.fillRect(0, 0, 256, 1);
  const L = lx.getImageData(0, 0, 256, 1).data; c = mkCanvas(DIA, DIA); const x = cx(c), id = x.createImageData(DIA, DIA), d = id.data;
  for (let yy = 0; yy < DIA; yy++) for (let xx = 0; xx < DIA; xx++) { const u = Math.abs((xx + 0.5) / DIA * 2 - 1) * 2, v = Math.abs((yy + 0.5) / DIA * 2 - 1) * 2; const t = Math.min(255, Math.round(Math.max(u, v) * 255 / 1)), o = (yy * DIA + xx) * 4; const ti = Math.min(255, t) * 4; d[o] = L[ti]; d[o + 1] = L[ti + 1]; d[o + 2] = L[ti + 2]; d[o + 3] = L[ti + 3]; }
  x.putImageData(id, 0, 0); if (diaCache.size > 40) diaCache.clear(); diaCache.set(key, c); return c;
}
export const GRADIENT_PRESETS = {
  Rainbow: [[0, '#ff3b3b'], [0.17, '#ff9a1f'], [0.33, '#ffe14a'], [0.5, '#3ddc6e'], [0.67, '#33b5ff'], [0.83, '#7b61ff'], [1, '#e14bff']],
  Fire: [[0, '#fff3a0'], [0.35, '#ffb020'], [0.7, '#ff4d1a'], [1, '#8f0d0d']],
  Ice: [[0, '#ffffff'], [0.45, '#bff0ff'], [1, '#2f8fd8']],
  Neon: [[0, '#00f5ff'], [0.5, '#7b61ff'], [1, '#ff2bd6']],
  Sunset: [[0, '#ffd56b'], [0.45, '#ff7a59'], [1, '#6b2fa3']],
  Gold: [[0, '#fff4c2'], [0.4, '#f5c542'], [0.7, '#b8860b'], [1, '#fff0a8']],
  Silver: [[0, '#ffffff'], [0.45, '#b9bec7'], [0.7, '#7d848f'], [1, '#e6e9ee']],
  Ocean: [[0, '#5ef2e2'], [0.5, '#1c9ad6'], [1, '#0b2a6b']],
  Toxic: [[0, '#f4ff7a'], [0.5, '#7dff3a'], [1, '#0f7a2a']],
  Candy: [[0, '#ff9ad5'], [0.5, '#ffd1ec'], [1, '#9ad8ff']],
  Mono: [[0, '#ffffff'], [1, '#000000']],
  Fade: [[0, '#ffffff'], [1, '#ffffff00']],
};
export function presetStops(n) { return (GRADIENT_PRESETS[n] || []).map(([o, hx]) => [o, hex2rgba(hx.slice(0, 7), hx.length > 7 ? parseInt(hx.slice(7), 16) / 255 : 1)]); }
export function paintVisible(p) { if (!p || p.type === 'none') return false; if (p.type === 'solid') return p.color[3] > 0; return true; }

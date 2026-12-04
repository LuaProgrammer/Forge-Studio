import { setValue } from '../anim/keyframes';
import { evalLayer } from '../core/model/interp';
import { evalProp } from '../core/model/motion';
import { clamp } from '../core/util';
import { roundable } from '../core/geometry/live-shapes';
import { cornerCount, cornerRadius, layerWorld, shapeNodes } from '../render/geometry';
import { S } from '../state/app-state';


/* ================= on-canvas shape handles ================= */
/* per-corner radius: plain drag edits one corner, Alt+drag edits all of them */
export function setCornerRadius(L, i, r, all) {
  const ev = evalLayer(L, S.t), n = cornerCount(L, ev);
  if (all) {
    if (L.kind === 'rect' || roundable(L.kind)) setValue(L, 'radius', Math.min(r, Math.min(ev.size[0], ev.size[1]) / 2)); else { setValue(L, 'roundness', r); if (L.kind === 'star') setValue(L, 'iroundness', r); }
    if ((ev.cornerR || []).length) setValue(L, 'cornerR', []);
    return;
  }
  const arr: any[] = []; for (let k = 0; k < n; k++) arr.push(Math.round(cornerRadius(L, ev, k) * 10) / 10);
  if (L.kind === 'rect' || roundable(L.kind)) r = Math.min(r, Math.min(ev.size[0], ev.size[1]) / 2);
  arr[i] = r; setValue(L, 'cornerR', arr);
}
export function shapeHandles(L, ev) {
  if (L.type !== 'shape') return [];
  const H: any[] = [];
  const M = layerWorld(L, S.t, ev), zs = 1 / Math.max(1e-6, S.zoom * Math.hypot(M.a, M.b));
  const set = (n, v) => setValue(L, n, v);
  if (L.kind === 'star' || L.kind === 'polygon' || L.kind === 'burst' || L.kind === 'spiral') {
    const R = ev.outer, n = Math.max(3, Math.round(ev.points || 3));
    H.push({ pos: [0, -R], label: 'Outer radius', get: () => evalProp(L, 'outer', S.t), drag: q => set('outer', Math.round(Math.hypot(q[0], q[1]) * 10) / 10) });
    if (L.kind !== 'polygon') {
      const a = L.kind === 'star' ? -Math.PI / 2 + Math.PI / n : L.kind === 'burst' ? -Math.PI / 2 : -Math.PI / 2, dx = Math.cos(a), dy = Math.sin(a), r = Math.max(ev.inner, L.kind === 'star' ? 0 : 6 * zs);
      H.push({ pos: [dx * r, dy * r], label: 'Inner radius', get: () => evalProp(L, 'inner', S.t), drag: q => set('inner', Math.round(Math.max(0, q[0] * dx + q[1] * dy) * 10) / 10) });
    }
  }
  if (L.kind === 'rect' || L.kind === 'polygon' || L.kind === 'star' || roundable(L.kind)) {
    const box = roundable(L.kind);
    // A box shape's corners are the nodes its recipe rounds (the first outline is enough to grab them).
    const nodes = shapeNodes(box ? { ...L, cornerStyle: 'round' } : L, box ? { ...ev, radius: Math.max(0.02, ev.radius), cornerR: (ev.cornerR || []).length ? ev.cornerR.map((r) => Math.max(0.02, r)) : [] } : ev)[0].p, n = nodes.length;
    let corner = 0;
    for (let j = 0; j < n; j++) {
      const v = nodes[j], A = nodes[(j - 1 + n) % n], B = nodes[(j + 1) % n];
      if (box && !(v[6] > 0)) continue;
      const i = box ? corner++ : j;
      let ax = A[0] - v[0], ay = A[1] - v[1], bx = B[0] - v[0], by = B[1] - v[1]; const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by); if (la < 1e-6 || lb < 1e-6) continue;
      ax /= la; ay /= la; bx /= lb; by /= lb; let mx = ax + bx, my = ay + by; const ml = Math.hypot(mx, my); if (ml < 1e-6) continue; mx /= ml; my /= ml;
      const th = Math.acos(clamp(ax * bx + ay * by, -1, 1)), k = 1 / Math.sin(th / 2) - 1, r = Math.min(v[6] || 0, Math.min(la, lb) * 0.5 * Math.tan(th / 2)), dist = Math.max(r * k, 11 * zs);
      H.push({ pos: [v[0] + mx * dist, v[1] + my * dist], label: 'Corner ' + (i + 1), round: true, get: () => cornerRadius(L, evalLayer(L, S.t), i), drag: (q, e) => { const s = (q[0] - v[0]) * mx + (q[1] - v[1]) * my; setCornerRadius(L, i, Math.round(Math.max(0, s / Math.max(1e-6, k)) * 10) / 10, e && e.altKey); } });
    }
  }
  if (L.kind === 'wave') {
    const ph = ev.phase * Math.PI / 180, wl = ev.wavelength;
    let x0 = (Math.PI * 1.5 - ph) / (2 * Math.PI) * wl; x0 = ((x0 % wl) + wl) % wl; if (x0 > ev.width / 2) x0 -= wl;
    H.push({ pos: [x0, -ev.amplitude], label: 'Amplitude', get: () => evalProp(L, 'amplitude', S.t), drag: q => set('amplitude', Math.round(Math.max(0, -q[1]) * 10) / 10) });
    H.push({ pos: [x0 + wl, -ev.amplitude], label: 'Wavelength', get: () => evalProp(L, 'wavelength', S.t), drag: q => set('wavelength', Math.round(Math.max(2, q[0] - x0) * 10) / 10) });
    H.push({ pos: [0, ev.depth], label: 'Depth', get: () => evalProp(L, 'depth', S.t), drag: q => set('depth', Math.round(q[1] * 10) / 10) });
    H.push({ pos: [ev.width / 2, ev.depth / 2], label: 'Width', get: () => evalProp(L, 'width', S.t), drag: q => set('width', Math.max(1, Math.round(Math.abs(q[0]) * 2))) });
  }
  return H;
}

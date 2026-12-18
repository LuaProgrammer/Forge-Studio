import { setValue } from '../anim/keyframes';
import { evalProp } from '@forge/motion/core/model/motion';
import { layerWorld } from '@forge/motion/render/geometry';
import { S } from '../state/app-state';


/* ================= on-canvas shape handles ================= */
/* Size handles of the parametric shapes (corners have VectorForge's live widgets: corner-widgets.ts) */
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

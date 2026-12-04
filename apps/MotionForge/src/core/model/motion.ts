import { evalPropBase } from './interp';
import { PD, ensurePaintDef } from './schema';
import { lerp } from '../util';


/* ---- motion helpers (wiggle / pulse / spin / loop) layered on top of keyframes ---- */
export const MOD_DEFS = {
  wiggle: { label: 'Wiggle', tip: 'Random smooth shake', defs: { freq: 3, amount: 10, seed: 1 } },
  pulse: { label: 'Pulse', tip: 'Smooth back-and-forth (sine wave)', defs: { freq: 1, amount: 10, phase: 0 } },
  spin: { label: 'Constant speed', tip: 'Keeps adding at a fixed rate per second (e.g. rotation 360 = one turn per second)', defs: { rate: 360 } },
  loop: { label: 'Loop keyframes', tip: 'Repeats the keyframes after the last one', defs: { mode: 'cycle' } },
  steps: { label: 'Stepped (choppy)', tip: 'Holds values for a few frames — a hand-drawn, low-fps look', defs: { fps: 8 } },
};
export function hash1(seed, i) { const x = Math.sin(i * 127.1 + seed * 311.7) * 43758.5453; return x - Math.floor(x); }
export function noise1(seed, x) { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(hash1(seed, i), hash1(seed, i + 1), u) * 2 - 1; }
export function wiggleAt(seed, freq, t) { return (noise1(seed, t * freq) * 0.75 + noise1(seed + 17.3, t * freq * 2.03) * 0.25) / 0.85; }
export function evalProp(L, name, t) {
  const mods = L.mods && L.mods[name];
  if (!mods || !mods.length) return evalPropBase(L, name, t);
  const def = PD[name] || ensurePaintDef(name); let tt = t;
  for (const m of mods) {
    if (m.off) continue;
    if (m.type === 'steps') { const f = Math.max(0.5, m.fps || 8); tt = Math.floor(tt * f + 1e-6) / f; }
    if (m.type === 'loop') { const k = L.props[name] && L.props[name].k; if (k && k.length > 1) { const t0 = k[0].t, t1 = k[k.length - 1].t, d = t1 - t0; if (tt > t1 && d > 1e-6) { const n = Math.floor((tt - t0) / d), r = (tt - t0) - n * d; tt = m.mode === 'pingpong' && n % 2 ? t1 - r : t0 + r; } } }
  }
  let v = evalPropBase(L, name, tt);
  if (def.type !== 'num' && def.type !== 'vec2') return v;
  // Wiggle, pulse and spin run on the layer's own clock, so moving its bar moves them too.
  const lt = t - (L.shift || 0);
  const add = (i) => { let o = 0; for (const m of mods) { if (m.off) continue; const ax = m.axis || 'both'; if (def.type === 'vec2' && ((ax === 'x' && i) || (ax === 'y' && !i))) continue;
    if (m.type === 'wiggle') o += wiggleAt((m.seed || 1) * 13 + i * 71 + hashStr(L.id + name), m.freq || 1, lt) * (m.amount || 0);
    else if (m.type === 'pulse') o += Math.sin((lt * (m.freq || 1) + (m.phase || 0) / 360) * Math.PI * 2) * (m.amount || 0);
    else if (m.type === 'spin') o += (m.rate || 0) * lt; } return o; };
  if (def.type === 'num') { let r = v + add(0); if (def.min != null) r = Math.max(def.min, r); if (def.max != null) r = Math.min(def.max, r); return r; }
  return [v[0] + add(0), v[1] + add(1)];
}
export const _hs = new Map();
export function hashStr(s) { let v = _hs.get(s); if (v == null) { v = 0; for (let i = 0; i < s.length; i++) v = (v * 31 + s.charCodeAt(i)) % 9973; _hs.set(s, v); } return v; }

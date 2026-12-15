import { css, lerpColor } from '../core/color';
import { starPoints } from '../core/geometry/shape-gen';
import { flatten } from '../core/geometry/path';
import { evalLayer } from '../core/model/interp';
import { hash1, noise1 } from '../core/model/motion';
import { layerBounds, layerShape, layerWorld } from './geometry';
import { Assets, P } from '../core/model/project';
import { clamp, cx, lerp, mkCanvas, scratch } from '../core/util';


/* ---- particles: deterministic (same frame always looks the same), simulated analytically ---- */
export const PT_SHAPES = { circle: 'Circle', soft: 'Soft glow', smoke: 'Smoke puff', square: 'Square', star: 'Star', spark: 'Spark (streak)', ring: 'Ring', diamond: 'Diamond', image: 'Image (your sprite)' };
export function ptCfg(L) { return Object.assign({ mode: 'burst', count: 40, rate: 30, start: 0, burstLen: 0, shape: 'circle', emitter: 'point', speedVar: 0.5, sizeVar: 0.3, lifeVar: 0.3, drag: 0, seed: 1, prewarm: false, trail: 0, wander: 0, wanderSize: 1, orbit: 0, fadeIn: 0, gather: false, face: false, layer: null }, L.pt || {}); }
/** Soft dots and smoke puffs are drawn once per color and then stamped (a few hundred gradients a frame would be slow). */
const stamps = new Map<string, HTMLCanvasElement>();
function stamp(shape: string, variant: number, c: number[]) {
  const q = (v: number) => Math.min(255, Math.round(v / 12) * 12), key = `${shape}${variant}|${q(c[0])},${q(c[1])},${q(c[2])}`;
  let s = stamps.get(key); if (s) return s;
  if (stamps.size > 400) stamps.clear();
  s = mkCanvas(64, 64); const x = cx(s), rgb = `${q(c[0])},${q(c[1])},${q(c[2])}`;
  const blob = (px: number, py: number, r: number, a: number) => { const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, `rgba(${rgb},${a})`); g.addColorStop(0.45, `rgba(${rgb},${a * 0.55})`); g.addColorStop(1, `rgba(${rgb},0)`); x.fillStyle = g; x.fillRect(0, 0, 64, 64); };
  if (shape === 'soft') blob(32, 32, 32, 1);
  else for (let i = 0; i < 9; i++) { const a = hash1(variant + 3, i) * Math.PI * 2, d = Math.sqrt(hash1(variant + 9, i)) * 15; blob(32 + Math.cos(a) * d, 32 + Math.sin(a) * d, 9 + hash1(variant + 5, i) * 9, 0.6); }
  stamps.set(key, s); return s;
}
/** Points spread evenly along another layer's outline, where the emitter sees them. */
function outlinePoints(L, ev, c, t: number) {
  const T = c.emitter === 'layer' && c.layer && c.layer !== L.id ? P.layers.find((l) => l.id === c.layer) : null; if (!T) return null;
  const te = evalLayer(T, t); let subs = layerShape(T, te);
  if (!subs) { const b = layerBounds(T, te); subs = [{ c: true, p: [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h]].map((q) => [...q, 0, 0, 0, 0]) }] as any; }
  const m = layerWorld(L, t, ev).inverse().multiply(layerWorld(T, t, te));
  const lines = flatten(subs).map((f: any) => (f.c && f.pts.length ? [...f.pts, f.pts[0]] : f.pts)).filter((p) => p.length > 1);
  const segs: [number[], number[], number][] = []; let total = 0;
  for (const p of lines) for (let i = 1; i < p.length; i++) { const l = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); if (l > 0) { segs.push([p[i - 1], p[i], total]); total += l; } }
  if (!segs.length) return null;
  return (u: number) => { const d = u * total; let lo = 0, hi = segs.length - 1; while (lo < hi) { const k = (lo + hi + 1) >> 1; if (segs[k][2] <= d) lo = k; else hi = k - 1; } const [p, q, at] = segs[lo], f = (d - at) / Math.max(1e-9, Math.hypot(q[0] - p[0], q[1] - p[1])), w = m.transformPoint(new DOMPoint(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f)); return [w.x, w.y]; };
}
/** `at`: the moment in the composition (t is on the layer's own clock). */
export function drawParticles(ctx, L, ev, t, at = t) {
  const c = ptCfg(L), life = Math.max(0.02, ev.ptLife), seed = c.seed * 7.13;
  const D = Math.max(0.05, P.duration), loop = c.mode === 'stream' && c.prewarm, births: any[] = [];
  if (c.mode === 'stream') {
    const rate = Math.max(0.1, c.rate);
    if (loop) { const N = Math.min(3000, Math.round(D * rate)); for (let i = 0; i < N; i++) births.push([i, i / rate]); }
    else { const t0 = c.start, i0 = Math.max(0, Math.floor((t - life * 1.01 - t0) * rate)), i1 = Math.floor((t - t0) * rate); for (let i = i0; i <= i1 && births.length < 3000; i++) births.push([i, t0 + i / rate]); }
  } else for (let i = 0; i < Math.min(2000, c.count); i++) births.push([i, c.start + hash1(seed, i * 9 + 1) * (c.burstLen || 0)]);
  const edge = outlinePoints(L, ev, c, at);
  for (const [i, b] of births) {
    const r = k => hash1(seed + k * 3.7, i * 13 + k), li = life * (1 - c.lifeVar * r(1)), age = loop ? (((t - b) % D) + D) % D : t - b;
    if (age < 0 || age > li) continue;
    const u = age / li, ang = (ev.ptDir - 90 + (r(2) - 0.5) * ev.ptSpread) * Math.PI / 180, sp = ev.ptSpeed * (1 - c.speedVar * r(3));
    let ox = 0, oy = 0; const E = ev.ptEmit || 0;
    if (edge) [ox, oy] = edge(r(4));
    else if (E > 0) { if (c.emitter === 'box') { ox = (r(4) - 0.5) * E * 2; oy = (r(5) - 0.5) * E * 2; } else if (c.emitter === 'line') ox = (r(4) - 0.5) * E * 2; else if (c.emitter === 'ring') { const a2 = r(4) * Math.PI * 2; ox = Math.cos(a2) * E; oy = Math.sin(a2) * E; } else { const a2 = r(4) * Math.PI * 2, rr = Math.sqrt(r(5)) * E; ox = Math.cos(a2) * rr; oy = Math.sin(a2) * rr; } }
    const kd = c.drag || 0, vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp;
    /** Where the particle is at an age: its flight, then wandering and orbiting around the emitter. */
    const place = (a: number): [number, number] => {
      if (c.gather) a = li - a;
      const dist = kd > 0.001 ? (1 - Math.exp(-kd * a)) / kd : a;
      let x = ox + vx * dist, y = oy + vy * dist + 0.5 * ev.ptGravity * a * a;
      if (c.wander) { const f = 1.6 / Math.max(0.1, c.wanderSize), w = c.wander * Math.min(1, a / li * 3); x += noise1(i * 3.1 + seed, a * f) * w; y += noise1(i * 5.7 + seed + 40, a * f) * w; }
      if (c.orbit) { const q = c.orbit * a * Math.PI / 180, cs = Math.cos(q), sn = Math.sin(q); [x, y] = [x * cs - y * sn, x * sn + y * cs]; }
      return [x, y];
    };
    const [x, y] = place(age);
    const size = Math.max(0, lerp(ev.ptSize, ev.ptSizeEnd, u) * (1 - c.sizeVar * r(6))), col = lerpColor(ev.ptColor, ev.ptColorEnd, u);
    if (c.fadeIn > 0) col[3] *= clamp(u / c.fadeIn, 0, 1);
    if (size <= 0.01 || col[3] <= 0.004) continue;
    if (c.trail > 0 && age > 0) {
      // The way it came: thinner and fainter toward the end.
      const len = Math.min(age, c.trail), N = Math.max(3, Math.min(14, Math.ceil(len * 40)));
      ctx.save(); ctx.strokeStyle = css([col[0], col[1], col[2], 1]); ctx.lineCap = 'round'; const ga = ctx.globalAlpha; let q = [x, y];
      for (let k = 1; k <= N; k++) { const n = place(age - len * k / N), f = 1 - (k - 0.5) / N; ctx.globalAlpha = ga * clamp(col[3], 0, 1) * f * f; ctx.lineWidth = Math.max(0.3, size * 0.6 * f); ctx.beginPath(); ctx.moveTo(q[0], q[1]); ctx.lineTo(n[0], n[1]); ctx.stroke(); q = n; }
      ctx.restore();
    }
    const heading = () => { const e = li * 0.01, p0 = place(Math.max(0, age - e)), p1 = place(Math.min(li, age + e)); return Math.atan2(p1[1] - p0[1], p1[0] - p0[0]); };
    ctx.save(); ctx.translate(x, y); ctx.fillStyle = ctx.strokeStyle = css([col[0], col[1], col[2], 1]); ctx.globalAlpha *= clamp(col[3], 0, 1);
    if (c.shape === 'spark') { const a3 = heading(); ctx.rotate(a3); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.5, size / 3); ctx.beginPath(); ctx.moveTo(-size * 1.5, 0); ctx.lineTo(size * 1.5, 0); ctx.stroke(); ctx.restore(); continue; }
    if (c.face) ctx.rotate(heading() + Math.PI / 2);
    ctx.rotate(((ev.ptSpin || 0) * age + r(7) * 360 * (c.shape === 'circle' || c.face ? 0 : 1)) * Math.PI / 180);
    const s2 = size / 2;
    if (c.shape === 'soft' || c.shape === 'smoke') { ctx.drawImage(stamp(c.shape, i % 4, col), -s2, -s2, size, size); ctx.restore(); continue; }
    if (c.shape === 'image') { const a = Assets[c.asset]; if (a && a.img) { const w = size, hh = size * a.h / Math.max(1, a.w); if (c.tint) { const T = scratch('ptTint', Math.max(1, Math.ceil(Math.min(256, w * 2))), Math.max(1, Math.ceil(Math.min(256, hh * 2)))), tx = cx(T); tx.drawImage(a.img, 0, 0, T.width, T.height); tx.globalCompositeOperation = 'source-atop'; tx.globalAlpha = c.tintAmt ?? 1; tx.fillStyle = css([col[0], col[1], col[2], 1]); tx.fillRect(0, 0, T.width, T.height); ctx.drawImage(T, -w / 2, -hh / 2, w, hh); } else ctx.drawImage(a.img, -w / 2, -hh / 2, w, hh); } else { ctx.fillRect(-s2, -s2, size, size); } ctx.restore(); continue; }
    ctx.beginPath();
    if (c.shape === 'square') ctx.rect(-s2, -s2, size, size);
    else if (c.shape === 'diamond') { ctx.moveTo(0, -s2 * 1.3); ctx.lineTo(s2 * 0.8, 0); ctx.lineTo(0, s2 * 1.3); ctx.lineTo(-s2 * 0.8, 0); ctx.closePath(); }
    else if (c.shape === 'star') { const pts = starPoints(5, s2 * 1.2, s2 * 0.5); pts.forEach((q, j) => j ? ctx.lineTo(q[0], q[1]) : ctx.moveTo(q[0], q[1])); ctx.closePath(); }
    else if (c.shape === 'ring') { ctx.lineWidth = Math.max(0.5, size / 5); ctx.arc(0, 0, s2, 0, Math.PI * 2); ctx.stroke(); ctx.restore(); continue; }
    else ctx.arc(0, 0, s2, 0, Math.PI * 2);
    ctx.fill(); ctx.restore();
  }
}

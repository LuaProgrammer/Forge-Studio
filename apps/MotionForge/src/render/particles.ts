import { css, lerpColor } from '../core/color';
import { starPoints } from '../core/geometry/shape-gen';
import { hash1 } from '../core/model/motion';
import { Assets, P } from '../core/model/project';
import { clamp, cx, lerp, scratch } from '../core/util';


/* ---- particles: deterministic (same frame always looks the same), simulated analytically ---- */
export const PT_SHAPES = { circle: 'Circle', square: 'Square', star: 'Star', spark: 'Spark (streak)', ring: 'Ring', diamond: 'Diamond', image: 'Image (your sprite)' };
export function ptCfg(L) { return Object.assign({ mode: 'burst', count: 40, rate: 30, start: 0, burstLen: 0, shape: 'circle', emitter: 'point', speedVar: 0.5, sizeVar: 0.3, lifeVar: 0.3, drag: 0, seed: 1, prewarm: false }, L.pt || {}); }
export function drawParticles(ctx, L, ev, t) {
  const c = ptCfg(L), life = Math.max(0.02, ev.ptLife), seed = c.seed * 7.13;
  const D = Math.max(0.05, P.duration), loop = c.mode === 'stream' && c.prewarm, births: any[] = [];
  if (c.mode === 'stream') {
    const rate = Math.max(0.1, c.rate);
    if (loop) { const N = Math.min(3000, Math.round(D * rate)); for (let i = 0; i < N; i++) births.push([i, i / rate]); }
    else { const t0 = c.start, i0 = Math.max(0, Math.floor((t - life * 1.01 - t0) * rate)), i1 = Math.floor((t - t0) * rate); for (let i = i0; i <= i1 && births.length < 3000; i++) births.push([i, t0 + i / rate]); }
  } else for (let i = 0; i < Math.min(2000, c.count); i++) births.push([i, c.start + hash1(seed, i * 9 + 1) * (c.burstLen || 0)]);
  for (const [i, b] of births) {
    const r = k => hash1(seed + k * 3.7, i * 13 + k), li = life * (1 - c.lifeVar * r(1)), age = loop ? (((t - b) % D) + D) % D : t - b;
    if (age < 0 || age > li) continue;
    const u = age / li, ang = (ev.ptDir - 90 + (r(2) - 0.5) * ev.ptSpread) * Math.PI / 180, sp = ev.ptSpeed * (1 - c.speedVar * r(3));
    let ox = 0, oy = 0; const E = ev.ptEmit || 0;
    if (E > 0) { if (c.emitter === 'line') ox = (r(4) - 0.5) * E * 2; else if (c.emitter === 'ring') { const a2 = r(4) * Math.PI * 2; ox = Math.cos(a2) * E; oy = Math.sin(a2) * E; } else { const a2 = r(4) * Math.PI * 2, rr = Math.sqrt(r(5)) * E; ox = Math.cos(a2) * rr; oy = Math.sin(a2) * rr; } }
    const kd = c.drag || 0, dist = kd > 0.001 ? (1 - Math.exp(-kd * age)) / kd : age;
    const vx = Math.cos(ang) * sp, vy = Math.sin(ang) * sp, x = ox + vx * dist, y = oy + vy * dist + 0.5 * ev.ptGravity * age * age;
    const size = Math.max(0, lerp(ev.ptSize, ev.ptSizeEnd, u) * (1 - c.sizeVar * r(6))), col = lerpColor(ev.ptColor, ev.ptColorEnd, u);
    if (size <= 0.01 || col[3] <= 0.004) continue;
    ctx.save(); ctx.translate(x, y); ctx.fillStyle = ctx.strokeStyle = css([col[0], col[1], col[2], 1]); ctx.globalAlpha *= clamp(col[3], 0, 1);
    if (c.shape === 'spark') { const vxx = vx * (kd > 0.001 ? Math.exp(-kd * age) : 1), vyy = vy * (kd > 0.001 ? Math.exp(-kd * age) : 1) + ev.ptGravity * age, a3 = Math.atan2(vyy, vxx); ctx.rotate(a3); ctx.lineCap = 'round'; ctx.lineWidth = Math.max(0.5, size / 3); ctx.beginPath(); ctx.moveTo(-size * 1.5, 0); ctx.lineTo(size * 1.5, 0); ctx.stroke(); ctx.restore(); continue; }
    ctx.rotate(((ev.ptSpin || 0) * age + r(7) * 360 * (c.shape === 'circle' ? 0 : 1)) * Math.PI / 180);
    const s2 = size / 2;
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

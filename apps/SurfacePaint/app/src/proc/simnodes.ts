// Material Graph nodes that simulate, and the bigger generators that came with them: Reaction diffusion, Erosion,
// Crack growth, Phasor noise, Voronoi pro and Water level. The simulations work at a fixed size of their own
// (Graph.sim in engine.ts), so the cards, the previews and a 4K export all show the same result; all of them wrap round
// the tile's edges. Each node gives one of several results ("Gives"); an Other output node (graph.ts) takes another one
// from the same card, with the same settings.
import * as THREE from 'three';
import { defineOp, simResult, readFloats, CUBIC_GLSL, GLSL_LIB, hexSrgb, type Graph } from './engine';
import { makeRT, pass, renderer, FLOAT_OK, HF, type RT } from '../gl/gpu';
import { passMat } from '../gl/shaders';
import { num, int, col, sel, seed, type PSpec } from './stack';
import type { GNodeDef, GIn } from './graph';

type P = Record<string, any>;
const IN = (k: string, label: string, kind: GIn['kind'] = 'gray'): GIn => ({ k, label, kind, opt: true });
const gives = (opts: string[], title = 'What the node gives. An Other output node linked to this card gives another one, with the same settings'): PSpec => sel('out', 'Gives', 0, opts.map((l, v) => ({ v, l })), { title });
const bool = (k: string, label: string, def: boolean, o: Partial<PSpec> = {}): PSpec => ({ k, label, kind: 'bool', def, ...o });
const V = (v = 0) => ({ value: v }); const V2 = (x = 0, y = 0) => ({ value: new THREE.Vector2(x, y) }); const V3 = () => ({ value: new THREE.Vector3() }); const T = () => ({ value: null as THREE.Texture | null });
const rad = (d: number) => d * Math.PI / 180;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** Repeatable random numbers (mulberry32). */
function rng(s: number) { let a = (Math.floor(s * 1000) ^ 0x9e3779b9) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ---------------------------------------------------------------- Reaction diffusion (Gray–Scott)
// Two chemicals: A is fed in, B eats A and dies off. How fast (feed, kill) decides the pattern. The size of one feature is
// fixed in simulation pixels, so Scale only changes how big the simulated tile is.
const RD_KINDS: [string, number, number][] = [
  ['Coral (branching walls)', 0.0545, 0.062], ['Brain (thick maze)', 0.029, 0.057], ['Fingerprint (thin lines)', 0.037, 0.06], ['Spots', 0.03, 0.062],
  ['Holes (mesh)', 0.039, 0.058], ['Worms', 0.046, 0.063], ['Scattered spots', 0.098, 0.057]];
const RD_PX = 13;   // simulation pixels per feature
const rdStep = passMat(/* glsl */`uniform sampler2D uS, uBy, uMask; uniform float uHasBy, uHasMask, uTx; uniform vec2 uFK, uFK2; uniform vec3 uD; varying vec2 vUv;
  vec2 s(float x, float y){ return texture2D(uS, vUv + vec2(x, y)*uTx).rg; }
  void main(){
    vec2 c = s(0.,0.), l = s(-1.,0.), r = s(1.,0.), d = s(0.,-1.), u = s(0.,1.), ne = s(1.,1.), nw = s(-1.,1.), se = s(1.,-1.), sw = s(-1.,-1.);
    vec2 xx = (2.0/3.0)*(l + r - 2.0*c) + (nw + ne - 2.0*u + sw + se - 2.0*d)/6.0, yy = (2.0/3.0)*(d + u - 2.0*c) + (nw + sw - 2.0*l + ne + se - 2.0*r)/6.0;
    vec2 xy = 0.25*(ne + sw - nw - se);
    vec2 lap = 0.25*vec2(xx.x + yy.x, uD.x*xx.y + 2.0*uD.y*xy.y + uD.z*yy.y);   // only B spreads further one way: that lines the stripes up
    vec2 fk = uHasBy > 0.5 ? mix(uFK, uFK2, clamp(texture2D(uBy, vUv).r, 0.0, 1.0)) : uFK;
    if(uHasMask > 0.5) fk.y += 0.03*(1.0 - smoothstep(0.3, 0.7, texture2D(uMask, vUv).r));
    float ab2 = c.r*c.g*c.g;
    gl_FragColor = vec4(clamp(c.r + lap.r - ab2 + fk.x*(1.0 - c.r), 0.0, 1.0), clamp(c.g + 0.5*lap.g + ab2 - (fk.x + fk.y)*c.g, 0.0, 1.0), 0.0, 1.0);
  }`, { uS: T(), uBy: T(), uMask: T(), uHasBy: V(), uHasMask: V(), uTx: V(), uFK: V2(), uFK2: V2(), uD: V3() });
const rdInit = passMat(`${GLSL_LIB}\nuniform float uN; varying vec2 vUv; void main(){ vec2 c = floor(vUv*uN); float on = step(hash12(c + 3.0), 0.16); gl_FragColor = vec4(1.0 - 0.5*on, on*(0.25 + 0.25*hash12(c + 91.0)), 0.0, 1.0); }`, { uSeed: V(), uN: V() });
const rdKeep = passMat(`uniform sampler2D uS; varying vec2 vUv; void main(){ vec2 c = texture2D(uS, vUv).rg; gl_FragColor = vec4(clamp(c.g*2.6, 0.0, 1.0), 1.0 - c.r, 0.0, 1.0); }`, { uS: T() });
defineOp('rdout', /* glsl */`uniform sampler2D uA; uniform float uOut, uPos, uSoft, uInv; void main(){
  float v = texture2D(uA, vUv).r; float o;
  if(uOut < 0.5) o = smoothstep(uPos - 0.5*uSoft - 0.02, uPos + 0.5*uSoft + 0.02, v);
  else if(uOut < 1.5){ float w = max(fwidth(v), 1e-4); o = clamp((v - uPos)/w + 0.5, 0.0, 1.0); }
  else if(uOut < 2.5) o = 1.0 - smoothstep(0.0, 0.16, abs(v - uPos));
  else o = v;
  gl_FragColor = vec4(vec3(uInv > 0.5 ? 1.0 - o : o), 1.0); }`, { uA: T(), uOut: V(), uPos: V(0.4), uSoft: V(0.6), uInv: V() });
function reaction(g: Graph, i: P, p: P): number {
  const count = clamp(Math.round(p.scale ?? 16), 3, 64); const st = 1 + 0.8 * clamp(p.stretch ?? 0, 0, 1); const S = clamp(count * RD_PX, 48, 832);
  const fk = (k: number, f: string, kk: string): [number, number] => (k < 0 ? [p[f], p[kk]] : [RD_KINDS[k][1], RD_KINDS[k][2]]); const a = fk(p.kind ?? 0, 'feed', 'kill'), b = fk(p.kind2 ?? 3, 'feed', 'kill');
  const steps = Math.round(clamp(p.grow ?? 1, 0.02, 2) * 4000); const sd = g.seed + (p.seed || 0); const an = rad(p.angle ?? 0), c = Math.cos(an), s = Math.sin(an), e1 = 1, e2 = 1 / st;
  const D = new THREE.Vector3(e1 * c * c + e2 * s * s, (e1 - e2) * c * s, e1 * s * s + e2 * c * c);
  const n = g.sim('rd' + JSON.stringify([a, i.by != null ? b : 0, steps, sd, st, p.angle ?? 0]), S, { by: i.by, mask: i.mask }, (t) => {
    const type = FLOAT_OK ? THREE.FloatType : HF; let x = makeRT(S, S, { type, nearest: true, repeat: true }), y = makeRT(S, S, { type, nearest: true, repeat: true });
    rdInit.uniforms.uSeed.value = sd; rdInit.uniforms.uN.value = Math.max(4, Math.round(S / 5)); pass(rdInit, x);
    const u = rdStep.uniforms; u.uTx.value = 1 / S; u.uFK.value.set(...a); u.uFK2.value.set(...b); u.uD.value.copy(D); u.uBy.value = t.by || null; u.uMask.value = t.mask || null; u.uHasBy.value = t.by ? 1 : 0; u.uHasMask.value = t.mask ? 1 : 0;
    for (let k = 0; k < steps; k++) { u.uS.value = x.texture; pass(rdStep, y); const z = x; x = y; y = z; }
    u.uS.value = u.uBy.value = u.uMask.value = null; y.dispose();
    const r = makeRT(S, S, { type: HF, repeat: true }); rdKeep.uniforms.uS.value = x.texture; pass(rdKeep, r); rdKeep.uniforms.uS.value = null; x.dispose(); return r;
  });
  return g.op('rdout', { uA: n }, { uOut: p.out ?? 0, uPos: p.pos ?? 0.42, uSoft: p.soft ?? 0.6, uInv: p.inv ? 1 : 0 });
}

// ---------------------------------------------------------------- Erosion (rain drops running down the height)
// Each drop follows the slope, picks rock up where it runs fast and drops it where it slows down. On the CPU: the drops
// depend on one another, and the order keeps the result the same every time.
defineOp('erodeout', `${CUBIC_GLSL}\nuniform sampler2D uA, uE; uniform float uS, uOut, uAmt, uGain; void main(){
  vec4 e = cubicTile(uE, vUv, uS); float h = texture2D(uA, vUv).r; float o;
  if(uOut < 0.5) o = clamp(h + e.r*uAmt, 0.0, 1.0); else if(uOut < 1.5) o = clamp(e.g*uGain, 0.0, 1.0); else if(uOut < 2.5) o = clamp(e.b*uGain, 0.0, 1.0); else o = clamp(e.a*uGain, 0.0, 1.0);
  gl_FragColor = vec4(vec3(o), 1.0); }`, { uA: T(), uE: T(), uS: V(256), uOut: V(), uAmt: V(1), uGain: V(1) });
const putMat = passMat(`uniform sampler2D uD; varying vec2 vUv; void main(){ gl_FragColor = texture2D(uD, vUv); }`, { uD: T() });
const dataRT = (d: Float32Array, S: number): RT => {
  const t = new THREE.DataTexture(d, S, S, THREE.RGBAFormat, THREE.FloatType); t.magFilter = t.minFilter = THREE.NearestFilter; t.needsUpdate = true;
  const r = makeRT(S, S, { type: HF, repeat: true }); putMat.uniforms.uD.value = t; pass(putMat, r); putMat.uniforms.uD.value = null; t.dispose(); return r;
};
export function erode(h0: Float32Array, S: number, o: { rain: number; wear: number; settle: number; inertia: number; slump: number; radius: number; relief: number; rock: Float32Array | null; seed: number }): Float32Array {
  const N = S * S; const h = new Float32Array(N), flow = new Float32Array(N), dep = new Float32Array(N), cut = new Float32Array(N); const rel = o.relief; for (let i = 0; i < N; i++) h[i] = h0[i] * rel;
  const R = rng(o.seed + 1); const r0 = Math.max(1, Math.round(o.radius)); const bx: number[] = [], by: number[] = [], bw: number[] = []; let sum = 0;
  for (let y = -r0; y <= r0; y++) for (let x = -r0; x <= r0; x++) { const w = Math.max(0, o.radius + 0.5 - Math.hypot(x, y)); if (w > 0) { bx.push(x); by.push(y); bw.push(w); sum += w; } }
  for (let k = 0; k < bw.length; k++) bw[k] /= sum;
  const drops = Math.round(o.rain * N * 0.6); const life = 48;
  for (let d = 0; d < drops; d++) {
    let x = R() * S, y = R() * S, dx = 0, dy = 0, v = 1, water = 1, sed = 0;
    for (let k = 0; k < life; k++) {
      const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy; const x0 = ix % S, y0 = (iy % S) * S, x1 = (x0 + 1) % S, y1 = ((iy + 1) % S) * S;
      const a = h[y0 + x0], b = h[y0 + x1], c = h[y1 + x0], e = h[y1 + x1];
      const gx = (b - a) * (1 - fy) + (e - c) * fy, gy = (c - a) * (1 - fx) + (e - b) * fx; const hh = a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + e * fx * fy;
      dx = dx * o.inertia - gx * (1 - o.inertia); dy = dy * o.inertia - gy * (1 - o.inertia); const L = Math.hypot(dx, dy); if (L < 1e-9) break; dx /= L; dy /= L;
      const here = y0 + x0; flow[here] += water;
      let nx = x + dx, ny = y + dy; if (nx < 0) nx += S; else if (nx >= S) nx -= S; if (ny < 0) ny += S; else if (ny >= S) ny -= S;
      const jx = nx | 0, jy = ny | 0, qx = nx - jx, qy = ny - jy; const X0 = jx % S, Y0 = (jy % S) * S, X1 = (X0 + 1) % S, Y1 = ((jy + 1) % S) * S;
      const nh = h[Y0 + X0] * (1 - qx) * (1 - qy) + h[Y0 + X1] * qx * (1 - qy) + h[Y1 + X0] * (1 - qx) * qy + h[Y1 + X1] * qx * qy; const dh = nh - hh;
      const cap = Math.max(-dh, 0.002) * v * water * 5;
      if (sed > cap || dh > 0) {
        const q = dh > 0 ? Math.min(dh, sed) : (sed - cap) * 0.3 * o.settle; sed -= q;
        const A = q * (1 - fx) * (1 - fy), B = q * fx * (1 - fy), C = q * (1 - fx) * fy, E = q * fx * fy; h[y0 + x0] += A; h[y0 + x1] += B; h[y1 + x0] += C; h[y1 + x1] += E; dep[y0 + x0] += A; dep[y0 + x1] += B; dep[y1 + x0] += C; dep[y1 + x1] += E;
      } else {
        const hard = o.rock ? 1 - o.rock[here] : 1; const q = Math.min((cap - sed) * 0.3 * o.wear, -dh) * hard;
        for (let m = 0; m < bw.length; m++) { const j = ((iy + by[m] + S) % S) * S + ((ix + bx[m] + S) % S); const w = q * bw[m]; h[j] -= w; cut[j] += w; }
        sed += q;
      }
      v = Math.sqrt(Math.max(0.01, v * v - dh * 4)); water *= 0.97; x = nx; y = ny;
    }
  }
  // slumping: slopes steeper than loose rock can hold slide down
  const turns = Math.round(o.slump * 40); const talus = 0.35 / S * rel * 6;
  if (turns) { const d = new Float32Array(N); for (let k = 0; k < turns; k++) { d.fill(0);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = y * S + x; for (const j of [y * S + (x + 1) % S, ((y + 1) % S) * S + x]) { const s = h[i] - h[j]; const m = Math.abs(s) - talus; if (m > 0) { const q = m * 0.2 * Math.sign(s); d[i] -= q; d[j] += q; } } }
    for (let i = 0; i < N; i++) h[i] += d[i]; } }
  // the change of the height, and the three maps spread over 0–1 (99 % of the tile under white)
  const out = new Float32Array(N * 4); const top = (a: Float32Array) => { const s = Float32Array.from(a).sort(); return Math.max(1e-9, s[Math.floor(N * 0.99)]); };
  const lf = flow.map((x) => Math.log1p(x)); const mid = Float32Array.from(lf).sort()[N >> 1]; const fT = Math.max(1e-6, top(lf) - mid), dT = top(dep), cT = top(cut);
  for (let i = 0; i < N; i++) { out[i * 4] = h[i] / rel - h0[i]; out[i * 4 + 1] = Math.max(0, (lf[i] - mid) / fT); out[i * 4 + 2] = dep[i] / dT; out[i * 4 + 3] = cut[i] / cT; }
  return out;
}
function erosion(g: Graph, i: P, p: P): number {
  const S = Math.round(560 - 400 * clamp(p.gully ?? 0.4, 0, 1)); const h = i.a ?? g.noise(2, 5, 0.45, (p.seed || 0) + 5); const o = { rain: p.rain ?? 0.5, wear: p.wear ?? 0.6, settle: p.settle ?? 0.5, inertia: clamp(p.inertia ?? 0.15, 0, 0.95), slump: p.slump ?? 0.1, radius: p.round ?? 2, relief: (p.relief ?? 1) * S / 40, seed: g.seed + (p.seed || 0) };
  const n = g.sim('erode' + JSON.stringify(o), S, { a: h, rock: i.rock }, (t) => dataRT(erode(readFloats(t.a, S), S, { ...o, rock: t.rock ? readFloats(t.rock, S) : null }), S));
  return g.op('erodeout', { uA: h, uE: n }, { uS: S, uOut: p.out ?? 0, uAmt: p.amt ?? 1, uGain: p.gain ?? 1 });
}

// ---------------------------------------------------------------- Crack growth
// Cracks run until they meet another one, and new ones start from the sides of old ones. They are lines, not pixels: the
// same cracks are drawn sharp at any size, as the distance to the nearest one.
type Seg = { ax: number; ay: number; bx: number; by: number; w0: number; w1: number; r: number };
const CG = 768;   // the grid the cracks are grown on
export function growCracks(o: { style: number; count: number; even: number; width: number; taper: number; wobble: number; jitter: number; length: number; seed: number; cx: number; cy: number }, mask: Float32Array | null, MS: number): Seg[] {
  const R = rng(o.seed + 7); const grid = new Int32Array(CG * CG).fill(-1); const segs: Seg[] = []; type C = { pts: [number, number][]; ang: number; w: number; dead: boolean; fork: number }; const cracks: C[] = [];
  const at = (x: number, y: number) => ((Math.floor(y * CG) % CG + CG) % CG) * CG + ((Math.floor(x * CG) % CG + CG) % CG);
  const open = (x: number, y: number) => !mask || mask[((Math.floor(y * MS) % MS + MS) % MS) * MS + ((Math.floor(x * MS) % MS + MS) % MS)] > 0.5;
  const step = 0.75 / CG; const style = o.style; const maxLen = o.length >= 1 ? 4 : 0.02 + o.length * o.length * 1.2;
  const grow = (x: number, y: number, ang: number, w: number, from: number, max = maxLen, depth = 0, free = 0) => {
    const id = cracks.length; const c: C = { pts: [[x, y]], ang, w, dead: false, fork: depth }; cracks.push(c); let len = 0; let bend = (R() - 0.5) * o.wobble * (style === 1 ? 14 : 5); let a = ang; const f0 = R() * 6.283, f1 = 14 + R() * 20; let since = 0;
    while (len < max) {
      a += bend * step; if (style !== 2) a += Math.cos(f0 + len * f1) * o.wobble * step * 14 + (R() - 0.5) * o.wobble * 0.35; if (R() < 0.01) bend = (R() - 0.5) * o.wobble * (style === 1 ? 14 : 5);
      x += Math.cos(a) * step; y += Math.sin(a) * step; len += step;
      if (!open(x, y)) break;
      // another crack here (or just beside: a diagonal could slip through)? Stop on it
      let hit = false; for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) { const k = grid[at(x + ox / CG, y + oy / CG)]; if (k >= 0 && k !== id && !(k === from && len < 5 / CG) && len > free) { hit = true; break; } }
      if (hit) { x += Math.cos(a) * 1.2 / CG; y += Math.sin(a) * 1.2 / CG; c.pts.push([x, y]); c.dead = true; break; }
      grid[at(x, y)] = id; since++;
      if (since >= 5) { c.pts.push([x, y]); since = 0; }
      if (style === 3 && depth < 5 && len > 0.015 && R() < 0.0045) { const s = R() < 0.5 ? -1 : 1; forks.push([x, y, a + s * (0.45 + R() * 0.5), w * 0.65, id, max * (0.35 + R() * 0.3), depth + 1]); a -= s * 0.15; }
    }
    if (!c.dead) c.pts.push([x, y]); return id;
  };
  const forks: [number, number, number, number, number, number, number][] = [];
  const count = Math.round(o.count); const first = style === 2 ? 0 : style === 3 ? count : Math.max(2, Math.round(Math.sqrt(count) * 0.7));
  const wAt = (k: number) => o.width * (1 - o.taper * 0.8 * Math.pow(k / Math.max(1, count - 1), 0.5));
  if (style === 2) {   // glass: rays from the hit, then straight cracks between them
    const rays = Math.max(5, Math.round(Math.sqrt(count) * 1.6)); const t0 = R() * 6.283;
    for (let k = 0; k < rays; k++) grow(o.cx, o.cy, t0 + (k + (R() - 0.5) * 0.6 * (0.3 + o.jitter)) / rays * 6.2832, o.width, 0, (o.length >= 1 ? 0.9 : maxLen) * (0.55 + R() * 0.45), 0, 0.035);
  }
  let made = style === 2 ? cracks.length : 0; let tries = 0;
  while (made < count && tries++ < count * 12) {
    if (style === 3) { const L = (o.length >= 1 ? 0.7 : 0.1 + o.length * 0.6) * (0.5 + R()); let x = R(), y = R(); if (!open(x, y)) continue; const a = R() * 6.283; grow(x, y, a, wAt(made), -1, L, 0); while (forks.length) { const f = forks.shift()!; grow(...f); } made++; continue; }
    if (made < first) { const x = R(), y = R(); if (!open(x, y)) continue; const a = R() * 6.283; const id = grow(x, y, a, wAt(made), -1); grow(x, y, a + Math.PI, wAt(made), id); made++; continue; }
    // start from the side of an older crack: a spot inside a plate is picked (the roomiest of a few, so the plates come
    // out about the same size) and the new crack starts at the nearest side of that plate, running across it
    let best = -1, bx = 0, by = 0, bd = 0; const looks = 1 + Math.round(o.even * 14);
    for (let q = 0; q < looks; q++) {
      const x = R(), y = R(); if (!open(x, y)) continue; let near = 1e9, nd = 0; const t0 = R() * 6.283;
      for (let k = 0; k < 14; k++) { const t = t0 + k / 14 * 6.2832, cx = Math.cos(t) * 1.4 / CG, cy = Math.sin(t) * 1.4 / CG; let px = x, py = y, n = 0; while (n < 500 && n < near) { if (grid[at(px, py)] >= 0 || grid[at(px + 1 / CG, py)] >= 0) break; px += cx; py += cy; n++; } if (n < near) { near = n; nd = t; } }
      if (near >= 500 || near < 4) continue; const ex = Math.abs(x - o.cx), ey = Math.abs(y - o.cy); const room = style === 2 ? near * Math.exp(-3.5 * Math.hypot(Math.min(ex, 1 - ex), Math.min(ey, 1 - ey))) : near;
      if (room > best) { best = room; bx = x + Math.cos(nd) * near * 1.4 / CG; by = y + Math.sin(nd) * near * 1.4 / CG; bd = nd + Math.PI; }
    }
    if (best < 0) continue; let from = -1; for (let q = 0; q < 9 && from < 0; q++) from = grid[at(bx + (q % 3 - 1) / CG, by + (Math.floor(q / 3) - 1) / CG)]; if (from < 0) continue;
    const j = grow(bx, by, bd + (R() - 0.5) * 2 * o.jitter * 0.9, Math.min(cracks[from].w, wAt(made)), from); if (cracks[j].pts.length < 3 && cracks[j].dead) continue; made++;
  }
  for (const c of cracks) { const rr = R(); const n = c.pts.length; for (let k = 1; k < n; k++) { const t0 = (k - 1) / (n - 1), t1 = k / (n - 1); const tap = (t: number) => c.w * (c.dead ? 1 - 0.25 * t : Math.sqrt(Math.max(0, 1 - t)) * 0.95 + 0.05); segs.push({ ax: c.pts[k - 1][0], ay: c.pts[k - 1][1], bx: c.pts[k][0], by: c.pts[k][1], w0: tap(t0), w1: tap(t1), r: rr }); } }
  return segs;
}
const CK_E = 0.12;   // how far from a crack the distance is known (in the tile)
const ckMat = new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, side: THREE.DoubleSide, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  uniforms: { uOff: V2() }, vertexShader: `attribute vec4 aS; attribute vec3 aW; uniform vec2 uOff; varying vec2 vP; varying vec4 vS; varying vec3 vW; void main(){ vP = position.xy; vS = aS; vW = aW; gl_Position = vec4((position.xy + uOff)*2.0 - 1.0, 0.0, 1.0); }`,
  fragmentShader: `varying vec2 vP; varying vec4 vS; varying vec3 vW; void main(){ vec2 ab = vS.zw - vS.xy, q = vP - vS.xy; float t = clamp(dot(q, ab)/max(dot(ab, ab), 1e-12), 0.0, 1.0); float d = length(q - ab*t), w = mix(vW.x, vW.y, t); gl_FragColor = vec4(max(0.0, 0.5 + (w - d)/${(2 * CK_E).toFixed(3)}), max(0.0, 1.0 - d/max(w, 1e-5)), max(0.0, 1.0 - d/${CK_E.toFixed(3)}), 1.0); }` });
const ckScene = new THREE.Scene(); const ckCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
function drawCracks(segs: Seg[], rt: RT, reach: number) {
  const n = segs.length; const pos = new Float32Array(n * 18), aS = new Float32Array(n * 24), aW = new Float32Array(n * 18); let v = 0;
  for (const s of segs) { const L = Math.hypot(s.bx - s.ax, s.by - s.ay) || 1e-9; const e = Math.max(s.w0, s.w1) + reach; const ux = (s.bx - s.ax) / L * e, uy = (s.by - s.ay) / L * e; const nx = -uy, ny = ux;
    const c = [[s.ax - ux + nx, s.ay - uy + ny], [s.ax - ux - nx, s.ay - uy - ny], [s.bx + ux + nx, s.by + uy + ny], [s.bx + ux - nx, s.by + uy - ny]];
    for (const k of [0, 1, 2, 2, 1, 3]) { pos[v * 3] = c[k][0]; pos[v * 3 + 1] = c[k][1]; aS.set([s.ax, s.ay, s.bx, s.by], v * 4); aW.set([s.w0, s.w1, s.r], v * 3); v++; } }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aS', new THREE.BufferAttribute(aS, 4)); geo.setAttribute('aW', new THREE.BufferAttribute(aW, 3));
  const m = new THREE.Mesh(geo, ckMat); m.frustumCulled = false; ckScene.clear(); ckScene.add(m);
  let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const s of segs) { x0 = Math.min(x0, s.ax, s.bx); x1 = Math.max(x1, s.ax, s.bx); y0 = Math.min(y0, s.ay, s.by); y1 = Math.max(y1, s.ay, s.by); }
  const ac = renderer.autoClear; renderer.autoClear = false; renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(); const r = reach + 0.05;
  if (n) for (let oy = -Math.ceil(y1 + r); oy <= Math.ceil(-y0 + r) + 1; oy++) for (let ox = -Math.ceil(x1 + r); ox <= Math.ceil(-x0 + r) + 1; ox++) { if (x1 + r + ox < 0 || x0 - r + ox > 1 || y1 + r + oy < 0 || y0 - r + oy > 1) continue; ckMat.uniforms.uOff.value.set(ox, oy); renderer.render(ckScene, ckCam); }
  renderer.autoClear = ac; geo.dispose(); ckScene.clear();
}
defineOp('crackout', /* glsl */`uniform sampler2D uA, uH; uniform float uHasH, uOut, uDepth, uCurl, uEdge, uRough, uRoughS, uInv, uTx; void main(){
  vec2 w = vec2(fbm(vUv, vec2(uRoughS), 4, 0.6), fbm(vUv + 0.37, vec2(uRoughS), 4, 0.6)) - 0.5; vec4 c = texture2D(uA, vUv + w*uRough);
  float sd = (c.r - 0.5)*${(2 * CK_E).toFixed(3)}; float m = clamp(sd/max(uTx, 1e-5) + 0.5, 0.0, 1.0); float dist = (1.0 - c.b)*${CK_E.toFixed(3)}; float o;
  if(uOut < 0.5) o = m;
  else if(uOut < 1.5){ float h = uHasH > 0.5 ? texture2D(uH, vUv).r : 0.6; float e = 1.0 - clamp(-sd/max(uEdge, 1e-4), 0.0, 1.0); float lip = e*e*(3.0 - 2.0*e); h += lip*uCurl; float deep = sqrt(clamp(c.g, 0.0, 1.0)); o = mix(h, clamp(h - uDepth*(0.35 + 0.65*deep), 0.0, 1.0), m); }
  else if(uOut < 2.5) o = clamp(-sd/max(uEdge, 1e-4), 0.0, 1.0);
  else o = 1.0 - m;
  gl_FragColor = vec4(vec3(clamp(o, 0.0, 1.0)), 1.0); }`, { uA: T(), uH: T(), uHasH: V(), uOut: V(), uDepth: V(0.5), uCurl: V(), uEdge: V(0.03), uRough: V(), uRoughS: V(32), uInv: V(), uTx: V(0.001) });
function cracks(g: Graph, i: P, p: P): number {
  const o = { style: p.style ?? 0, count: p.count ?? 60, even: p.even ?? 0.5, width: (p.width ?? 0.35) * 0.012, taper: p.taper ?? 0.5, wobble: p.wobble ?? 0.35, jitter: p.jitter ?? 0.3, length: p.length ?? 1, seed: g.seed + (p.seed || 0), cx: p.cx ?? 0.5, cy: p.cy ?? 0.5 };
  const MS = 256, key = 'cracks' + JSON.stringify(o); const ins: Record<string, number> = {}; if (i.mask != null) ins.mask = i.mask;
  g.nodes.push({ op: 'custom', ins, u: {}, hf: true, key, fn: (rt) => simResult(g, key, MS, ins, (t) => growCracks(o, t.mask ? readFloats(t.mask, MS) : null, MS), (s) => drawCracks(s, rt, CK_E)) });
  return g.op('crackout', { uA: g.nodes.length - 1, uH: i.a }, { uHasH: i.a != null ? 1 : 0, uOut: p.out ?? 0, uDepth: p.depth ?? 0.5, uCurl: p.curl ?? 0.1, uEdge: p.edge ?? 0.03, uRough: (p.rough ?? 0.2) * 0.03, uRoughS: Math.round(p.roughS ?? 24), uSeed: o.seed });
}

// ---------------------------------------------------------------- Phasor noise (Tricard et al. 2019)
// Many small waves added as arrows: the angle of the sum is a clean wave that follows the direction anywhere, and any
// profile can be drawn over it.
defineOp('phasor', /* glsl */`uniform sampler2D uDir, uFreq; uniform float uHasDir, uHasFreq, uF, uAngle, uSpread, uTurn, uProfile, uSharp, uOut, uFreqK; uniform vec2 uPer;
  void main(){
    vec2 p = vUv*uPer; vec2 ip = floor(p), fp = fract(p); vec2 acc = vec2(0.0); float tot = 0.0;
    for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++){
      vec2 gc = vec2(float(x), float(y)); vec2 c = mod(ip + gc, uPer);
      for(int k = 0; k < 4; k++){
        vec2 h = hash22(c + vec2(float(k)*17.13, float(k)*5.71)), h2 = hash22(c + vec2(float(k)*3.37 + 41.0, float(k)*11.9 + 7.0));
        vec2 d = (fp - gc - h)/uPer; vec2 dc = d*uPer; float r2 = dot(dc, dc); if(r2 > 4.0) continue;
        vec2 at = (c + h)/uPer; float a = uAngle + (h2.x - 0.5)*uSpread*3.14159265; if(uHasDir > 0.5) a += texture2D(uDir, at).r*uTurn*6.2831853;
        float f = uF; if(uHasFreq > 0.5) f *= mix(1.0, 0.25 + 1.5*texture2D(uFreq, at).r, uFreqK);
        float w = exp(-r2*1.75)*smoothstep(4.0, 3.0, r2); float ph = 6.2831853*(f*dot(d, vec2(cos(a), sin(a))) + h2.y);
        acc += w*vec2(cos(ph), sin(ph)); tot += w;
      }
    }
    float len = length(acc); float t = fract(atan(acc.y, acc.x)/6.2831853 + 1.0); float o;
    if(uOut > 0.5 && uOut < 1.5) o = clamp(len/max(tot, 1e-4)*1.6, 0.0, 1.0);
    else if(uOut > 1.5) o = clamp(0.5 + 0.9*acc.x/max(tot, 1e-4), 0.0, 1.0);
    else {
      if(uProfile < 0.5) o = 0.5 - 0.5*cos(6.2831853*t);
      else if(uProfile < 1.5){ float k = mix(0.55, 0.93, uSharp); o = t < k ? smoothstep(0.0, 1.0, t/k) : 1.0 - smoothstep(0.0, 1.0, (t - k)/(1.0 - k)); }   // dune: a long rise, a steep fall
      else if(uProfile < 2.5) o = 1.0 - abs(2.0*t - 1.0);
      else if(uProfile < 3.5) o = pow(1.0 - abs(2.0*t - 1.0), 1.0 + uSharp*7.0);                              // sharp ridges
      else if(uProfile < 4.5){ float e = mix(0.2, 0.01, uSharp); o = smoothstep(0.25 - e, 0.25 + e, t)*(1.0 - smoothstep(0.75 - e, 0.75 + e, t)); }   // bars
      else o = sqrt(max(0.0, 1.0 - pow(2.0*t - 1.0, 2.0)));                                                   // round cords
      o = mix(0.5, o, smoothstep(0.0, 0.12, len/max(tot, 1e-4)));                                             // where the waves cancel out, flat
    }
    gl_FragColor = vec4(vec3(o), 1.0); }`, { uDir: T(), uFreq: T(), uHasDir: V(), uHasFreq: V(), uF: V(16), uAngle: V(), uSpread: V(), uTurn: V(), uProfile: V(), uSharp: V(0.5), uOut: V(), uFreqK: V(1), uPer: V2(8, 8) });
function phasor(g: Graph, i: P, p: P): number {
  const f = Math.max(1, p.freq ?? 18); const per = Math.max(2, Math.round(f / (0.6 + 2.4 * (p.reg ?? 0.4))));
  return g.op('phasor', { uDir: i.dir, uFreq: i.freq }, { uHasDir: i.dir != null ? 1 : 0, uHasFreq: i.freq != null ? 1 : 0, uF: f, uAngle: rad(p.angle ?? 90), uSpread: p.spread ?? 0.1, uTurn: p.turn ?? 0.25, uProfile: p.profile ?? 1, uSharp: p.sharp ?? 0.5, uOut: p.out ?? 0, uFreqK: p.freqK ?? 1, uPer: new THREE.Vector2(per, per), uSeed: g.seed + (p.seed || 0) });
}

// ---------------------------------------------------------------- Voronoi pro
defineOp('voronoi', /* glsl */`uniform sampler2D uIn, uMap; uniform float uHasIn, uHasMap, uJit, uMetric, uPow, uSmooth, uSizeRnd, uOut, uGain, uGap, uBevel, uHRnd, uDome; uniform vec2 uPer;
  float dst(vec2 r){ r = abs(r); if(uMetric < 0.5) return length(r); if(uMetric < 1.5) return r.x + r.y; if(uMetric < 2.5) return max(r.x, r.y); return pow(pow(r.x + 1e-5, uPow) + pow(r.y + 1e-5, uPow), 1.0/uPow); }
  void main(){
    vec2 p = vUv*uPer; vec2 i = floor(p), f = fract(p); float d1 = 8.0, d2 = 8.0, k1 = 64.0, k2 = 64.0, w1 = 0.0, sm = 8.0; vec2 id = vec2(0.0), m1 = vec2(0.0), g1 = vec2(0.0);
    float jit = uJit; if(uHasMap > 0.5) jit *= texture2D(uMap, vUv).r;
    for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++){
      vec2 g = vec2(float(x), float(y)), c = mod(i + g, uPer); vec2 r = g + mix(vec2(0.5), hash22(c), jit) - f; float ds = dst(r), w = uSizeRnd*0.4*hash12(c + 31.0); float d = uMetric < 0.5 ? ds*ds - w : ds - w;   // straight distance: a power diagram, so the edges stay straight
      float k = clamp(0.5 + 0.5*(sm - ds)/max(uSmooth, 1e-4), 0.0, 1.0); sm = mix(sm, ds, k) - uSmooth*k*(1.0 - k);
      if(d < k1){ k2 = k1; d2 = d1; k1 = d; d1 = ds; w1 = w; id = c; m1 = r; g1 = g; } else if(d < k2){ k2 = d; d2 = ds; }
    }
    float ed = 8.0;
    if(uMetric < 0.5){ for(int y = -2; y <= 2; y++) for(int x = -2; x <= 2; x++){ vec2 g = g1 + vec2(float(x), float(y)), c = mod(i + g, uPer); vec2 r = g + mix(vec2(0.5), hash22(c), jit) - f; if(dot(m1 - r, m1 - r) > 1e-5) ed = min(ed, (dot(r, r) - uSizeRnd*0.4*hash12(c + 31.0) - k1)*0.5/length(r - m1)); } }
    else ed = (k2 - k1)*0.5;
    vec2 at = fract((i + g1 + mix(vec2(0.5), hash22(id), jit))/uPer); float rnd = hash12(id + 7.0); vec3 o;
    if(uOut < 0.5) o = vec3((uSmooth > 0.001 ? sm : d1))*uGain;
    else if(uOut < 1.5) o = vec3(d2)*uGain*0.7;
    else if(uOut < 2.5) o = vec3(max(0.0, d2 - d1))*uGain;
    else if(uOut < 3.5) o = vec3(ed*2.0)*uGain;
    else if(uOut < 4.5){ float e = ed - uGap*0.5; float b = clamp(e/max(uBevel*0.5, 0.004), 0.0, 1.0); b = mix(b, sqrt(max(0.0, 1.0 - (1.0 - b)*(1.0 - b))), uDome); o = vec3(b*(1.0 - uHRnd*rnd)); }
    else if(uOut < 5.5) o = vec3(rnd);
    else if(uOut < 6.5) o = vec3(rnd, hash12(id + 19.0), hash12(id + 53.0));
    else if(uOut < 7.5) o = vec3(at, 0.0);
    else o = uHasIn > 0.5 ? texture2D(uIn, at).rgb : vec3(rnd);
    gl_FragColor = vec4(clamp(o, 0.0, 1.0), 1.0); }`, { uIn: T(), uMap: T(), uHasIn: V(), uHasMap: V(), uJit: V(1), uMetric: V(), uPow: V(3), uSmooth: V(), uSizeRnd: V(), uOut: V(), uGain: V(1), uGap: V(0.1), uBevel: V(0.3), uHRnd: V(), uDome: V(), uPer: V2(8, 8) });
const VO = { dist: (p: P) => (p.out ?? 0) < 4, cells: (p: P) => p.out === 4 };
function voronoi(g: Graph, i: P, p: P): number {
  return g.op('voronoi', { uIn: i.a, uMap: i.jit }, { uHasIn: i.a != null ? 1 : 0, uHasMap: i.jit != null ? 1 : 0, uPer: new THREE.Vector2(Math.max(2, Math.round(p.sx ?? 8)), Math.max(2, Math.round(p.sy ?? p.sx ?? 8))), uJit: p.jitter ?? 1, uMetric: p.metric ?? 0, uPow: p.pow ?? 3, uSmooth: p.smooth ?? 0, uSizeRnd: p.sizeRnd ?? 0,
    uOut: p.out ?? 0, uGain: p.gain ?? 1, uGap: p.gap ?? 0.1, uBevel: p.bevel ?? 0.3, uHRnd: p.hRnd ?? 0.3, uDome: p.dome ?? 0.5, uSeed: g.seed + (p.seed || 0) });
}

// ---------------------------------------------------------------- Water level
defineOp('water', /* glsl */`uniform sampler2D uA, uC, uR; uniform float uHasC, uHasR, uLevel, uSoft, uWet, uWetD, uClear, uRip, uRipS, uBreak, uFoam, uOut, uWr, uTx; uniform vec3 uShal, uDeep, uFoamC;
  void main(){
    float h = texture2D(uA, vUv).r; float lv = uLevel + (fbm(vUv, vec2(12.0), 5, 0.55) - 0.5)*uBreak*0.2;
    float m = 1.0 - smoothstep(lv - uSoft*0.5 - 0.002, lv + uSoft*0.5 + 0.002, h); float deep = clamp((lv - h)/max(uClear, 0.01), 0.0, 1.0); float wet = max(m, 1.0 - smoothstep(0.0, max(uWet, 0.001), h - lv));
    float o = 0.0; vec3 c3 = vec3(0.0);
    if(uOut < 0.5){ vec2 q = vec2(fbm(vUv, vec2(uRipS), 3, 0.5), fbm(vUv + 0.5, vec2(uRipS), 3, 0.5)) - 0.5; float r = fbm(vUv + q*0.12, vec2(uRipS), 3, 0.45) - 0.5; o = mix(h, uLevel + r*uRip*0.08, m); }
    else if(uOut < 1.5) o = m; else if(uOut < 2.5) o = deep*m; else if(uOut < 3.5) o = wet;
    else {
      float foam = uFoam*m*(1.0 - smoothstep(0.0, 0.05, lv - h + (fbm(vUv, vec2(40.0), 3, 0.6) - 0.5)*0.04));
      if(uOut < 4.5){ vec3 b = uHasC > 0.5 ? texture2D(uC, vUv).rgb : mix(vec3(0.22, 0.18, 0.13), vec3(0.45, 0.38, 0.29), h); b *= 1.0 - uWetD*wet; vec3 w = mix(b*mix(vec3(1.0), uShal*1.6, 0.6), mix(uShal, uDeep, deep), 1.0 - exp(-3.0*deep)); c3 = mix(mix(b, w, m), uFoamC, foam); }
      else { float r = uHasR > 0.5 ? texture2D(uR, vUv).r : 0.85; o = mix(mix(r, r*0.45, wet*step(0.001, uWetD)), uWr, m); o = mix(o, 0.8, foam); }
    }
    gl_FragColor = vec4(uOut > 3.5 && uOut < 4.5 ? c3 : vec3(clamp(o, 0.0, 1.0)), 1.0); }`, { uA: T(), uC: T(), uR: T(), uHasC: V(), uHasR: V(), uLevel: V(0.4), uSoft: V(0.02), uWet: V(0.1), uWetD: V(0.4), uClear: V(0.3), uRip: V(0.3), uRipS: V(10), uBreak: V(0.1), uFoam: V(), uOut: V(), uWr: V(0.05), uTx: V(0.001), uShal: V3(), uDeep: V3(), uFoamC: V3() });
function water(g: Graph, i: P, p: P): number {
  const c = (h: string) => new THREE.Vector3(...hexSrgb(h));
  return g.op('water', { uA: i.a ?? g.noise(4, 6, 0.5, 3), uC: i.c, uR: i.r }, { uHasC: i.c != null ? 1 : 0, uHasR: i.r != null ? 1 : 0, uLevel: p.level ?? 0.4, uSoft: p.soft ?? 0.02, uWet: p.wet ?? 0.1, uWetD: p.wetD ?? 0.4, uClear: p.clear ?? 0.3, uRip: p.rip ?? 0.3, uRipS: Math.max(1, Math.round(p.ripS ?? 10)), uBreak: p.brk ?? 0.1, uFoam: p.foam ?? 0, uOut: p.out ?? 0, uWr: p.wr ?? 0.05,
    uShal: c(p.shal ?? '#5c6b4a'), uDeep: c(p.deep ?? '#16231f'), uFoamC: c('#d9dccf'), uSeed: g.seed + (p.seed || 0) }, p.out !== 4);
}

const custom = (p: P) => (p.kind ?? 0) < 0 || (p.kind2 ?? 0) < 0;
const rdOpts = () => [...RD_KINDS.map(([l], v) => ({ v, l })), { v: -1, l: 'Custom (feed and kill)' }];
export const SIM_NODES: GNodeDef[] = [
  { type: 'reaction', label: 'Reaction diffusion', cat: 'Sims', icon: 'ppBranch', desc: 'Two chemicals feeding on each other, the way nature draws coral, brains, animal skin and fingerprints. It grows until it fills the tile. Link a gray into Pattern map to change from one pattern to another over the tile',
    ins: [IN('by', 'Pattern map'), IN('mask', 'Where it grows')], out: 'gray', params: [
      sel('kind', 'Pattern', 0, rdOpts()), sel('kind2', 'Pattern where the map is white', 3, rdOpts(), { title: 'Only with a gray linked into Pattern map' }),
      num('feed', 'Feed', 0.0545, 0.005, 0.1, { step: 0.0001, show: custom, title: 'How fast new food comes in' }), num('kill', 'Kill', 0.062, 0.04, 0.07, { step: 0.0001, show: custom, title: 'How fast the pattern dies off. Small changes matter: most patterns are found between 0.055 and 0.066' }),
      int('scale', 'Scale', 16, 3, 64, { title: 'About how many lines or spots across the tile' }), num('stretch', 'Line up', 0, 0, 1, { title: 'Lines the pattern up one way: zebra stripes' }), { k: 'angle', label: 'Line up angle', kind: 'angle', def: 0, min: -180, max: 180, show: (p) => (p.stretch ?? 0) > 0 },
      num('grow', 'Growth', 1, 0.02, 2, { title: 'How long it grows. Low: separate young spots and rings, high: settled and even' }),
      num('pos', 'Threshold', 0.42, 0, 1, { title: 'How much of the pattern is raised' }), num('soft', 'Roundness', 0.6, 0, 1.5, { title: '0: steep walls, 1: round ridges', show: (p) => !p.out }), bool('inv', 'Invert', false), gives(['Height', 'Mask (hard edge)', 'Outline', 'Raw']), seed()], build: reaction },
  { type: 'erosion', label: 'Erosion', cat: 'Sims', icon: 'ppRain', desc: 'Rain running down a height: it cuts gullies, carries the rock away and drops it lower down. Gives the eroded height, and maps of where water ran, where rock settled and where it wore away, for coloring',
    ins: [IN('a', 'Height'), IN('rock', 'Hard rock')], out: 'gray', params: [
      num('rain', 'Rain', 0.5, 0.02, 2, { title: 'How many drops fall. More takes longer' }), num('gully', 'Gully size', 0.4, 0, 1, { title: 'Fine rills to wide valleys' }), num('wear', 'Wear', 0.6, 0, 1, { title: 'How fast water cuts into the rock' }), num('settle', 'Settling', 0.5, 0, 1, { title: 'How fast carried rock is dropped again' }),
      num('inertia', 'Straightness', 0.15, 0, 0.9, { title: 'Low: water turns with every slope, high: it keeps its direction' }), num('round', 'Softness', 2, 1, 6, { title: 'How wide each drop cuts: higher gives smoother channels' }), num('slump', 'Slumping', 0.1, 0, 1, { title: 'Steep slopes slide down into scree' }), num('relief', 'Steepness', 1, 0.1, 4, { title: 'How tall the height is taken to be: steeper runs faster' }),
      num('amt', 'Amount', 1, 0, 2, { show: (p) => !p.out, title: 'How much of the erosion is added to the height' }), num('gain', 'Strength', 1, 0.1, 4, { show: (p) => !!p.out }), gives(['Height', 'Water flow', 'Settled rock', 'Wear']), seed()], build: erosion },
  { type: 'cracks', label: 'Crack growth', cat: 'Sims', icon: 'ppCrack', desc: 'Cracks that run until they meet another, with younger and thinner ones starting from their sides: dried mud, glaze, broken glass, split stone. Drawn as lines, so they stay sharp at any size',
    ins: [IN('a', 'Height'), IN('mask', 'Where it cracks')], out: 'gray', params: [
      sel('style', 'Style', 0, ['Dried mud', 'Glaze (curved)', 'Broken glass (from a hit)', 'Branching'].map((l, v) => ({ v, l }))), int('count', 'Amount', 60, 1, 400), num('even', 'Even plates', 0.5, 0, 1, { show: (p) => p.style !== 3, title: 'Low: big plates beside small ones, high: all about the same size' }), num('width', 'Width', 0.35, 0.02, 2), num('taper', 'Younger are thinner', 0.5, 0, 1), num('wobble', 'Wobble', 0.35, 0, 1, { show: (p) => p.style !== 2 }), num('jitter', 'Angle random', 0.3, 0, 1, { title: '0: cracks start at right angles' }),
      num('length', 'Length', 1, 0, 1, { title: '1: until they meet another crack. Lower: they can stop before' }), num('cx', 'Hit X', 0.5, 0, 1, { show: (p) => p.style === 2 }), num('cy', 'Hit Y', 0.5, 0, 1, { show: (p) => p.style === 2 }),
      num('rough', 'Ragged edges', 0.2, 0, 1), int('roughS', 'Ragged scale', 24, 1, 128),
      num('depth', 'Depth', 0.5, 0, 1, { show: (p) => p.out === 1 }), num('curl', 'Curled edges', 0.1, -0.5, 0.5, { show: (p) => p.out === 1, title: 'Raises the plates toward the cracks, like drying mud. Below 0: worn down' }), num('edge', 'Edge width', 0.03, 0.002, 0.1, { show: (p) => p.out === 1 || p.out === 2 }),
      gives(['Cracks (mask)', 'Height', 'Distance to a crack', 'Plates (mask)']), seed()], build: cracks },
  { type: 'phasor', label: 'Phasor noise', cat: 'Generators', sub: 'Noises', icon: 'ppStream', desc: 'Clean ripples that split and join like real ones and can follow a direction map: sand dunes, wood grain, muscle, fingerprints, engraving. Link a gray into Direction map to bend them',
    ins: [IN('dir', 'Direction map'), IN('freq', 'Size map')], out: 'gray', params: [
      num('freq', 'Ripples', 18, 1, 96, { step: 0.1, title: 'How many across the tile' }), { k: 'angle', label: 'Angle', kind: 'angle', def: 90, min: -180, max: 180 }, num('spread', 'Angle random', 0.1, 0, 1, { title: '0: one way, 1: every way (a maze)' }), num('reg', 'Regularity', 0.4, 0, 1, { title: 'Low: many splits and joins, high: long even lines' }),
      num('turn', 'Direction map turns', 0.25, -1, 1, { title: 'How far white turns the ripples (1: a full turn)' }), num('freqK', 'Size map amount', 1, 0, 1, { title: 'Black: wide ripples, white: fine ones' }),
      sel('profile', 'Profile', 1, ['Sine', 'Dune (steep on one side)', 'Triangle', 'Sharp ridge', 'Bars', 'Round cords'].map((l, v) => ({ v, l })), { show: (p) => !p.out }), num('sharp', 'Sharpness', 0.5, 0, 1, { show: (p) => !p.out && [1, 3, 4].includes(p.profile) }),
      gives(['Ripples', 'Strength (where they are clear)', 'Gabor noise (soft)']), seed()], build: phasor },
  { type: 'voronoi', label: 'Voronoi pro', cat: 'Generators', sub: 'Noises', icon: 'pPoly', desc: 'Cells with everything to take from them: distances to the first and second point, true edge distance, finished stones with a gap and bevel, a random gray or color per cell, or another picture’s color at each cell',
    ins: [IN('a', 'Picture per cell', 'any'), IN('jit', 'Disorder map')], out: 'same', params: [
      gives(['Distance (F1)', 'Second distance (F2)', 'F2 − F1', 'Edge distance', 'Cells (gap and bevel)', 'Random gray per cell', 'Random color per cell', 'Cell position (red / green)', 'Picture at each cell']),
      int('sx', 'Scale X', 8, 2, 128, { pairY: 'sy' }), int('sy', 'Scale Y', 8, 2, 128), num('jitter', 'Disorder', 1, 0, 1), sel('metric', 'Distance', 0, ['Straight (round)', 'Manhattan (diamonds)', 'Chebyshev (squares)', 'Minkowski'].map((l, v) => ({ v, l }))), num('pow', 'Minkowski power', 3, 0.3, 8, { show: (p) => p.metric === 3 }),
      num('sizeRnd', 'Size random', 0, 0, 1, { title: 'Some cells grow at their neighbors’ expense' }), num('smooth', 'Smoothness', 0, 0, 1, { show: (p) => !p.out, title: 'Melts the cells together' }), num('gain', 'Strength', 1, 0.1, 4, { show: VO.dist }),
      num('gap', 'Gap', 0.1, 0, 0.6, { show: VO.cells }), num('bevel', 'Bevel', 0.3, 0, 1, { show: VO.cells }), num('dome', 'Roundness', 0.5, 0, 1, { show: VO.cells }), num('hRnd', 'Height random', 0.3, 0, 1, { show: VO.cells }), seed()], build: voronoi },
  { type: 'water', label: 'Water level', cat: 'Filters', icon: 'ppPool', desc: 'Floods a material up to a level: flat water with ripples, depth color, a dark wet edge and a smooth shine. Use Other output nodes for the height, color and roughness of the same water',
    ins: [{ k: 'a', label: 'Height', kind: 'gray' }, IN('c', 'Base color', 'color'), IN('r', 'Roughness')], out: 'same', params: [
      num('level', 'Level', 0.4, 0, 1), num('soft', 'Shore softness', 0.02, 0, 0.3), num('brk', 'Uneven shore', 0.1, 0, 1), num('wet', 'Wet edge', 0.1, 0, 0.5, { title: 'How far above the water the ground is wet' }), num('wetD', 'Wet darkening', 0.4, 0, 1),
      num('clear', 'Clearness', 0.3, 0.01, 1, { title: 'How deep you can see into it' }), col('shal', 'Shallow color', '#5c6b4a'), col('deep', 'Deep color', '#16231f'), num('wr', 'Water roughness', 0.05, 0, 1), num('rip', 'Ripples', 0.3, 0, 2), int('ripS', 'Ripple scale', 10, 1, 64), num('foam', 'Foam at the shore', 0, 0, 1),
      gives(['Height', 'Water (mask)', 'Depth', 'Wet ground (mask)', 'Base color', 'Roughness']), seed()], build: water },
];
/** What these give for a chosen output, when it is not gray. */
export const SIM_KIND: Record<string, (out: number) => 'gray' | 'color' | 'in'> = { voronoi: (o) => (o === 6 || o === 7 ? 'color' : o === 8 ? 'in' : 'gray'), water: (o) => (o === 4 ? 'color' : 'gray') };

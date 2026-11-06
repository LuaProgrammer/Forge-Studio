// Physical paint, modelled on Substance Painter's particle brushes (PopcornFX emitter + receiver):
//  • EMITTER particles are thrown from the camera, dropped from above, flicked off the surface or born on it, then
//    fly with gravity, wind, drag and turbulence until they hit the mesh (BVH ray per step).
//  • on impact a RECEIVER takes over: it lives on the surface and flows with gravity (leaks, rain), sticks (splat,
//    sand), bounces (sparks), crawls with a heading and branches (veins, electric lines, fracture, burn) or grows in
//    place (puddle), painting the brush as it goes; its size and opacity change over its life.
// Surface particles walk the mesh triangle by triangle through the welded adjacency (no closest-point searches):
// moving over an edge carries them into the neighbour and turns their motion into its plane, so they follow any
// curvature, wrap round edges and drop off overhangs or open borders. Fixed time step, no allocations per step,
// stamps spaced along the path (continuous streaks at any speed).
import * as THREE from 'three';
import { S } from '../core/state';
import { M, modelScale, ensureAdjacency } from '../core/model';
import { modelMesh, requestRender, view, RES } from '../core/core';
import { live, endStroke, type Dab, type Hit } from './stroke';
import { hexToRgb, h } from '../util';

import { type ParticleSettings, normalizeParticle } from './particlepresets';
export { PARTICLE_PRESETS, presetSettings, normalizeParticle } from './particlepresets';

// ---------------------------------------------------------------- particles (plain objects, reused)
interface Pt {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  f: number;                 // face it is on (-1: flying)
  age: number; life: number; fly: number;   // receiver age / life; flight age
  s0: number; s1: number;    // size at birth / end (brush radius units)
  acc: number; bounces: number; gen: number; zig: number; hold: number;
  hx: number; hy: number; hz: number;      // heading (crawlers)
}
const parts: Pt[] = []; const pool: Pt[] = [];
const newPt = (): Pt => pool.pop() || { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, f: -1, age: 0, life: 1, fly: 0, s0: 1, s1: 1, acc: 0, bounces: 0, gen: 0, zig: 0, hold: 0, hx: 1, hy: 0, hz: 0 };
const kill = (i: number) => { pool.push(parts[i]); parts[i] = parts[parts.length - 1]; parts.pop(); };

// ---------------------------------------------------------------- mesh access (model space)
let mesh: { idx: ArrayLike<number>; pos: Float32Array; nb: Int32Array; fn: Float32Array; L: number } | null = null;
function meshData() {
  const md = M.model; const g = md?.geometry; if (!g || !g.index) return null;
  if (mesh && (mesh as any).g === g) return mesh;
  const adj = ensureAdjacency();
  const bb = md!.bbox!; const L = bb.getSize(new THREE.Vector3()).length() || 1;
  mesh = { idx: g.index.array, pos: g.attributes.position.array as Float32Array, nb: adj.nb, fn: adj.fn, L }; (mesh as any).g = g;
  return mesh;
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3(), _n2 = new THREE.Vector3();
const _quat = new THREE.Quaternion();
function corner(f: number, k: number, out: THREE.Vector3) { const m = mesh!; const v = m.idx[f * 3 + k] * 3; return out.set(m.pos[v], m.pos[v + 1], m.pos[v + 2]); }
function faceN(f: number, out: THREE.Vector3) { const fn = mesh!.fn; return out.set(fn[f * 3], fn[f * 3 + 1], fn[f * 3 + 2]); }
/** Barycentric coordinates of q in face f (q assumed in its plane). */
function bary(f: number, q: THREE.Vector3, out: number[]) {
  corner(f, 0, _a); corner(f, 1, _b); corner(f, 2, _c);
  const v0x = _b.x - _a.x, v0y = _b.y - _a.y, v0z = _b.z - _a.z, v1x = _c.x - _a.x, v1y = _c.y - _a.y, v1z = _c.z - _a.z, v2x = q.x - _a.x, v2y = q.y - _a.y, v2z = q.z - _a.z;
  const d00 = v0x * v0x + v0y * v0y + v0z * v0z, d01 = v0x * v1x + v0y * v1y + v0z * v1z, d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z, d21 = v2x * v1x + v2y * v1y + v2z * v1z; const den = d00 * d11 - d01 * d01 || 1e-30;
  const v = (d11 * d20 - d01 * d21) / den, w = (d00 * d21 - d01 * d20) / den; out[0] = 1 - v - w; out[1] = v; out[2] = w;
}
const _l0 = [0, 0, 0], _l1 = [0, 0, 0];
/** Move a surface particle by d (in its face's plane) across as many triangles as it takes. The particle's velocity
 * and heading are turned into each new face. Returns false when it ran off an open border. */
function walk(p: Pt, dx: number, dy: number, dz: number): boolean {
  const m = mesh!;
  for (let hop = 0; hop < 12; hop++) {
    _q.set(p.x + dx, p.y + dy, p.z + dz); _d.set(p.x, p.y, p.z);
    bary(p.f, _d, _l0); bary(p.f, _q, _l1);
    if (_l1[0] >= -1e-7 && _l1[1] >= -1e-7 && _l1[2] >= -1e-7) { p.x = _q.x; p.y = _q.y; p.z = _q.z; return true; }
    // first edge the move crosses: where the coordinate of the opposite corner reaches 0
    let t = 2, e = -1;
    for (let k = 0; k < 3; k++) if (_l1[k] < 0) { const tk = _l0[k] / Math.max(1e-12, _l0[k] - _l1[k]); if (tk < t) { t = tk; e = (k + 1) % 3; } }
    if (e < 0) { p.x = _q.x; p.y = _q.y; p.z = _q.z; return true; }
    t = Math.max(0, Math.min(1, t));
    p.x += dx * t; p.y += dy * t; p.z += dz * t;
    const nb = m.nb[p.f * 3 + e]; if (nb < 0) return false;
    // carry the rest of the move, the velocity and the heading over the fold
    faceN(p.f, _n); faceN(nb, _n2); _quat.setFromUnitVectors(_n, _n2);
    _d.set(dx * (1 - t), dy * (1 - t), dz * (1 - t)).applyQuaternion(_quat); dx = _d.x; dy = _d.y; dz = _d.z;
    _d.set(p.vx, p.vy, p.vz).applyQuaternion(_quat); p.vx = _d.x; p.vy = _d.y; p.vz = _d.z;
    _d.set(p.hx, p.hy, p.hz).applyQuaternion(_quat); p.hx = _d.x; p.hy = _d.y; p.hz = _d.z;
    p.f = nb;
    // nudge off the edge into the new face so rounding never leaves it outside
    corner(nb, 0, _a); corner(nb, 1, _b); corner(nb, 2, _c);
    const cx = (_a.x + _b.x + _c.x) / 3, cy = (_a.y + _b.y + _c.y) / 3, cz = (_a.z + _b.z + _c.z) / 3;
    p.x += (cx - p.x) * 1e-4; p.y += (cy - p.y) * 1e-4; p.z += (cz - p.z) * 1e-4;
    if (dx * dx + dy * dy + dz * dz < 1e-20) return true;
  }
  return true;
}

// ---------------------------------------------------------------- forces
const gvec = new THREE.Vector3(0, -1, 0); const _inv = new THREE.Matrix4();
/** Gravity direction in model space (world or screen axes), unit. */
function updateGravity(P: ParticleSettings) {
  const v = new THREE.Vector3(P.gx, P.gy, P.gz); if (v.lengthSq() < 1e-9) v.set(0, -1, 0); v.normalize();
  // screen: X right, Y up, Z towards you on the screen
  if (P.gravity === 'screen') { const m = view.camera.matrixWorld; const r = new THREE.Vector3().setFromMatrixColumn(m, 0), u = new THREE.Vector3().setFromMatrixColumn(m, 1), b = new THREE.Vector3().setFromMatrixColumn(m, 2); v.set(0, 0, 0).addScaledVector(r, P.gx).addScaledVector(u, P.gy).addScaledVector(b, P.gz); if (v.lengthSq() < 1e-9) v.copy(u).negate(); v.normalize(); }
  _inv.copy(modelMesh.matrixWorld).invert(); gvec.copy(v).transformDirection(_inv).normalize();
}
const wind = new THREE.Vector3();
/** Smooth pseudo-random field for turbulence (cheap: a few sines). */
function turbulence(x: number, y: number, z: number, t: number, sc: number, out: THREE.Vector3) {
  const a = x * sc, b = y * sc, c = z * sc;
  return out.set(Math.sin(b * 1.7 + t * 1.3) + Math.sin(c * 2.3 - t), Math.sin(c * 1.9 + t * 1.1) + Math.sin(a * 2.1 + t * 0.7), Math.sin(a * 1.5 - t * 0.9) + Math.sin(b * 2.7 + t * 1.2)).multiplyScalar(0.5);
}

// ---------------------------------------------------------------- painting
let brushR = 0.01;   // brush radius in model units (from the cursor)
function stamp(p: Pt, rMul: number, opMul: number) {
  const st = live.stroke; if (!st) return;
  faceN(p.f, _n);
  // never thinner than about a texel, or thin lines (electric, veins) break up into dots in the texture
  const minR = mesh ? (mesh.L / RES) * 0.8 : 1e-6;
  st.pending.push({ p: new THREE.Vector3(p.x, p.y, p.z), n: _n.clone(), r: Math.max(minR, brushR * S.particle.size * rMul), f: S.brush.flow * opMul } as Dab);
}
const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t));

// ---------------------------------------------------------------- emission
const cursor = { local: new THREE.Vector3(), n: new THREE.Vector3(0, 1, 0), face: -1, on: false };
let carry = 0, simT = 0, acc = 0;
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
function tangentBasis(n: THREE.Vector3, t: THREE.Vector3, b: THREE.Vector3) { const a = Math.abs(n.y) < 0.9 ? _a.set(0, 1, 0) : _a.set(1, 0, 0); t.crossVectors(a, n).normalize(); b.crossVectors(n, t); }
const _t = new THREE.Vector3(), _bb = new THREE.Vector3(), _dir = new THREE.Vector3(), _o = new THREE.Vector3();
function randomInCone(axis: THREE.Vector3, deg: number, out: THREE.Vector3) {
  tangentBasis(axis, _t, _bb); const a = rnd(0, Math.PI * 2), c = Math.cos(THREE.MathUtils.degToRad(deg)), z = rnd(c, 1), s = Math.sqrt(1 - z * z);
  return out.copy(axis).multiplyScalar(z).addScaledVector(_t, Math.cos(a) * s).addScaledVector(_bb, Math.sin(a) * s).normalize();
}
function birth(P: ParticleSettings, flying: boolean): Pt {
  const p = newPt(); const sr = 1 + (Math.random() * 2 - 1) * P.sizeRand;
  p.vx = p.vy = p.vz = 0; p.age = 0; p.fly = 0; p.life = P.life * (P.behave === 'flow' ? rnd(0.35, 1.15) : rnd(0.7, 1.15)); p.s0 = P.sizeStart * sr; p.s1 = P.sizeEnd * sr;
  p.acc = 0; p.bounces = 0; p.gen = 0; p.zig = rnd(0.3, 1); p.hold = 0; p.f = flying ? -1 : p.f; return p;
}
/** A surface particle starting at the cursor's face, moved a random way over the surface within the spread. */
function bornOnSurface(P: ParticleSettings): Pt | null {
  if (cursor.face < 0) return null;
  const p = birth(P, false); p.f = cursor.face; p.x = cursor.local.x; p.y = cursor.local.y; p.z = cursor.local.z;
  faceN(p.f, _n); tangentBasis(_n, _t, _bb); const a = rnd(0, Math.PI * 2), d = Math.sqrt(Math.random()) * brushR * P.spread;
  if (!walk(p, (_t.x * Math.cos(a) + _bb.x * Math.sin(a)) * d, (_t.y * Math.cos(a) + _bb.y * Math.sin(a)) * d, (_t.z * Math.cos(a) + _bb.z * Math.sin(a)) * d)) { pool.push(p); return null; }
  return p;
}
function emit(P: ParticleSettings, n: number) {
  const m = mesh!; const L = m.L;
  for (let i = 0; i < n && parts.length < P.max; i++) {
    if (P.emit === 'surface') { const p = bornOnSurface(P); if (p) { receive(P, p, true); } continue; }
    const p = birth(P, true);
    if (P.emit === 'camera') {
      // from the camera through the brush: start a little in front of the surface, inside a cone, with some scatter
      _o.copy(view.camera.position); modelMesh.worldToLocal(_o);
      _dir.copy(cursor.local).sub(_o).normalize();
      randomInCone(_dir, P.cone, _dir); _dir.addScaledVector(_t.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)), P.dirRand * 0.25).normalize();
      const back = P.distance * L; p.x = cursor.local.x - _dir.x * back; p.y = cursor.local.y - _dir.y * back; p.z = cursor.local.z - _dir.z * back;
      const s = P.speed * L * rnd(0.85, 1.15); p.vx = _dir.x * s; p.vy = _dir.y * s; p.vz = _dir.z * s;
    } else if (P.emit === 'above') {
      // dropped from above the brush (against gravity), spread over a disc
      tangentBasis(gvec, _t, _bb); const a = rnd(0, Math.PI * 2), d = Math.sqrt(Math.random()) * brushR * P.spread * 2.5;
      const up = P.distance * L * rnd(0.6, 1.2);
      p.x = cursor.local.x + _t.x * Math.cos(a) * d + _bb.x * Math.sin(a) * d - gvec.x * up; p.y = cursor.local.y + _t.y * Math.cos(a) * d + _bb.y * Math.sin(a) * d - gvec.y * up; p.z = cursor.local.z + _t.z * Math.cos(a) * d + _bb.z * Math.sin(a) * d - gvec.z * up;
      randomInCone(gvec, P.cone, _dir); const s = P.speed * L * rnd(0.8, 1.2); p.vx = _dir.x * s; p.vy = _dir.y * s; p.vz = _dir.z * s;
    } else {
      // flicked off the surface around the normal
      const q = bornOnSurface(P); if (!q) { pool.push(p); continue; }
      faceN(q.f, _n); p.x = q.x + _n.x * L * 0.002; p.y = q.y + _n.y * L * 0.002; p.z = q.z + _n.z * L * 0.002; pool.push(q);
      randomInCone(_n, 15 + P.dirRand * 70, _dir); const s = P.speed * L * rnd(0.5, 1.2); p.vx = _dir.x * s; p.vy = _dir.y * s; p.vz = _dir.z * s;
    }
    parts.push(p);
  }
}
/** A particle reaches the surface (or is born on it): it becomes a receiver. */
function receive(P: ParticleSettings, p: Pt, fresh: boolean) {
  faceN(p.f, _n);
  // velocity flattened onto the surface (the impact takes most of the push away)
  const vn = p.vx * _n.x + p.vy * _n.y + p.vz * _n.z; const keep = fresh ? 1 : 0.35;
  p.vx = (p.vx - _n.x * vn) * keep; p.vy = (p.vy - _n.y * vn) * keep; p.vz = (p.vz - _n.z * vn) * keep;
  if (P.behave === 'stick' || P.behave === 'bounce') { stamp(p, P.behave === 'bounce' ? p.s1 : p.s0, P.opStart); pool.push(p); return; }
  if (P.behave === 'crawl') {
    tangentBasis(_n, _t, _bb); const a = rnd(0, Math.PI * 2);
    p.hx = _t.x * Math.cos(a) + _bb.x * Math.sin(a); p.hy = _t.y * Math.cos(a) + _bb.y * Math.sin(a); p.hz = _t.z * Math.cos(a) + _bb.z * Math.sin(a);
  }
  if (P.behave === 'grow' || P.behave === 'flow' || P.behave === 'crawl') { stamp(p, p.s0, P.opStart); if (fresh) parts.push(p); return; }
  pool.push(p);
}

/** A bounce leaves a short skid mark along the surface in the direction it was travelling (sparks, debris). */
const _sk = { x: 0, y: 0, z: 0, f: 0 } as Pt;
function skid(p: Pt, vn: number, r: number, op: number, L: number) {
  let tx = p.vx - _n.x * vn, ty = p.vy - _n.y * vn, tz = p.vz - _n.z * vn; let ts = Math.hypot(tx, ty, tz);
  // a head-on hit has little sideways speed: scatter it in a random direction so the marks fan out from the impact
  const sp = Math.hypot(p.vx, p.vy, p.vz); tangentBasis(_n, _t, _bb); const a = rnd(0, Math.PI * 2), j = sp * 0.7;
  tx += (_t.x * Math.cos(a) + _bb.x * Math.sin(a)) * j; ty += (_t.y * Math.cos(a) + _bb.y * Math.sin(a)) * j; tz += (_t.z * Math.cos(a) + _bb.z * Math.sin(a)) * j;
  const tsr = ts; ts = Math.hypot(tx, ty, tz); if (ts < 1e-9) return;
  const len = rnd(0.35, 1) * Math.min(0.14 * L, 0.03 * L + tsr * 0.03); const steps = Math.min(8, Math.max(2, Math.round(len / Math.max(1e-9, brushR * S.particle.size * r * 0.5))));
  _sk.x = p.x; _sk.y = p.y; _sk.z = p.z; _sk.f = p.f; tx /= ts; ty /= ts; tz /= ts;
  for (let k = 1; k <= steps; k++) {
    const st = len / steps; if (!walk(_sk, tx * st, ty * st, tz * st)) return;
    faceN(_sk.f, _n2); const d = tx * _n2.x + ty * _n2.y + tz * _n2.z; tx -= _n2.x * d; ty -= _n2.y * d; tz -= _n2.z * d;
    const l = Math.hypot(tx, ty, tz); if (l < 1e-9) return; tx /= l; ty /= l; tz /= l;
    stamp(_sk, r * (1 - 0.6 * k / steps), op * (1 - 0.5 * k / steps));
  }
}
// ---------------------------------------------------------------- simulation step
const _bvhRay = new THREE.Ray(); const _tv = new THREE.Vector3();
function step(P: ParticleSettings, dt: number) {
  const m = mesh!; const L = m.L; const G = P.gStrength * L; simT += dt;
  wind.set(P.windX, P.windY, P.windZ).multiplyScalar(L);
  const bt = (M.model!.geometry as any).boundsTree;
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (p.f < 0) {
      // ---- flying (emitter particle, or a drop that fell off)
      p.fly += dt; if (p.fly > P.flightLife) { kill(i); continue; }
      p.vx += (gvec.x * G + wind.x) * dt; p.vy += (gvec.y * G + wind.y) * dt; p.vz += (gvec.z * G + wind.z) * dt;
      if (P.turb > 0) { turbulence(p.x, p.y, p.z, simT, P.turbScale * 6 / L, _tv); p.vx += _tv.x * P.turb * L * dt; p.vy += _tv.y * P.turb * L * dt; p.vz += _tv.z * P.turb * L * dt; }
      const dk = Math.max(0, 1 - P.drag * dt); p.vx *= dk; p.vy *= dk; p.vz *= dk;
      const sx = p.vx * dt, sy = p.vy * dt, sz = p.vz * dt; const len = Math.hypot(sx, sy, sz);
      if (len < 1e-12) continue;
      _bvhRay.origin.set(p.x, p.y, p.z); _bvhRay.direction.set(sx / len, sy / len, sz / len);
      const hit = bt ? bt.raycastFirst(_bvhRay, THREE.DoubleSide, 0, len) : null;
      if (!hit) { p.x += sx; p.y += sy; p.z += sz; if ((p.x * p.x + p.y * p.y + p.z * p.z) > 25 * L * L) kill(i); continue; }
      p.x = hit.point.x; p.y = hit.point.y; p.z = hit.point.z; p.f = hit.faceIndex;
      if (P.behave === 'bounce' && p.bounces < P.bounces) {
        p.bounces++; const rb = lerp(p.s0, p.s1, p.bounces / Math.max(1, P.bounces)); stamp(p, rb, P.opStart);
        faceN(p.f, _n); const vn = p.vx * _n.x + p.vy * _n.y + p.vz * _n.z;
        skid(p, vn, rb, P.opStart, L);
        p.vx = (p.vx - 2 * vn * _n.x) * P.restitution; p.vy = (p.vy - 2 * vn * _n.y) * P.restitution; p.vz = (p.vz - 2 * vn * _n.z) * P.restitution;
        p.x += _n.x * L * 0.001; p.y += _n.y * L * 0.001; p.z += _n.z * L * 0.001; p.f = -1; continue;
      }
      parts.splice(i, 1); p.age = p.hold ? p.age : 0; receive(P, p, false);
      if (P.behave === 'flow' || P.behave === 'grow' || P.behave === 'crawl') parts.push(p);
      continue;
    }
    // ---- on the surface (receiver)
    p.age += dt; const t = p.age / p.life;
    if (t >= 1) { kill(i); continue; }
    const r = lerp(p.s0, p.s1, t), op = lerp(P.opStart, P.opEnd, t);
    faceN(p.f, _n);
    if (P.behave === 'grow') {
      p.acc += dt; if (p.acc >= 0.06) { p.acc = 0; stamp(p, r, op * 0.6); }
      continue;
    }
    let dx = 0, dy = 0, dz = 0;
    if (P.behave === 'flow') {
      // gravity and wind along the surface, friction, a little wander; drops leave faces that hang over
      const gn = gvec.x * _n.x + gvec.y * _n.y + gvec.z * _n.z;
      let ax = (gvec.x - _n.x * gn) * G + wind.x, ay = (gvec.y - _n.y * gn) * G + wind.y, az = (gvec.z - _n.z * gn) * G + wind.z;
      if (P.surfTurb > 0) { turbulence(p.x, p.y, p.z, simT * 0.5 + p.zig * 9, 9 / L, _tv); ax += _tv.x * P.surfTurb * G * 0.6; ay += _tv.y * P.surfTurb * G * 0.6; az += _tv.z * P.surfTurb * G * 0.6; }
      const an = ax * _n.x + ay * _n.y + az * _n.z; ax -= _n.x * an; ay -= _n.y * an; az -= _n.z * an;
      p.vx += ax * dt; p.vy += ay * dt; p.vz += az * dt;
      const fr = Math.max(0, 1 - P.friction * (0.4 + p.zig * 1.2) * 6 * dt);  // each drop its own drag: runs of different lengths p.vx *= fr; p.vy *= fr; p.vz *= fr;
      const vmax = 0.8 * L; const sp = Math.hypot(p.vx, p.vy, p.vz); if (sp > vmax) { const k = vmax / sp; p.vx *= k; p.vy *= k; p.vz *= k; }
      if (P.fallOff < 1 && gn > P.fallOff && sp > 0.02 * L) { p.f = -1; p.x += _n.x * L * 0.002; p.y += _n.y * L * 0.002; p.z += _n.z * L * 0.002; p.fly = 0; p.hold = 1; continue; }
      dx = p.vx * dt; dy = p.vy * dt; dz = p.vz * dt;
    } else if (P.behave === 'crawl') {
      // keep the heading on the surface, wander, zig-zag, branch
      const hn = p.hx * _n.x + p.hy * _n.y + p.hz * _n.z; p.hx -= _n.x * hn; p.hy -= _n.y * hn; p.hz -= _n.z * hn;
      let hl = Math.hypot(p.hx, p.hy, p.hz); if (hl < 1e-9) { tangentBasis(_n, _t, _bb); p.hx = _t.x; p.hy = _t.y; p.hz = _t.z; hl = 1; }
      p.hx /= hl; p.hy /= hl; p.hz /= hl;
      const speed = P.crawlSpeed * L; const dist = speed * dt;
      let turn = THREE.MathUtils.degToRad(P.jitter) * (Math.random() * 2 - 1) * Math.sqrt(dt * 60);
      if (P.zigzag > 0) { p.zig -= dist / (brushR * 3 + 1e-9); if (p.zig <= 0) { p.zig = rnd(0.4, 1.2); turn += THREE.MathUtils.degToRad(rnd(35, 70)) * (Math.random() < 0.5 ? -1 : 1) * P.zigzag; } }
      if (turn) rotateHeading(p, _n, turn);
      if (P.branch > 0 && p.gen < 5 && parts.length < P.max && Math.random() < P.branch * dist / L) {
        const c = newPt(); Object.assign(c, p); c.gen = p.gen + 1; c.age = p.age; c.life = p.age + (p.life - p.age) * 0.85;
        c.s0 = p.s0 * P.branchScale; c.s1 = p.s1 * P.branchScale; c.acc = 0;
        rotateHeading(c, _n, THREE.MathUtils.degToRad(P.branchAngle) * (Math.random() < 0.5 ? -1 : 1)); parts.push(c);
      }
      dx = p.hx * dist; dy = p.hy * dist; dz = p.hz * dist;
    } else { kill(i); continue; }
    const moved = Math.hypot(dx, dy, dz);
    const sx = p.x, sy = p.y, sz = p.z;
    if (!walk(p, dx, dy, dz)) {
      // an open border: drops fall off it, crawlers stop
      if (P.behave === 'flow') { p.f = -1; p.fly = 0; p.hold = 1; continue; }
      kill(i); continue;
    }
    // stamps spread evenly along the way travelled this step (all at the end point they would leave a dotted line
    // whenever a step is longer than the spacing: thin electric and organic lines especially)
    const gap = Math.max(1e-9, brushR * S.particle.size * Math.max(0.05, r) * P.spacing * 2);
    let along = gap - p.acc;
    while (along <= moved) {
      const t = moved > 1e-12 ? along / moved : 1;
      _sp.x = sx + (p.x - sx) * t; _sp.y = sy + (p.y - sy) * t; _sp.z = sz + (p.z - sz) * t; _sp.f = p.f;
      stamp(_sp, r, op); along += gap;
    }
    p.acc = moved - (along - gap);
  }
}
const _sp = { x: 0, y: 0, z: 0, f: 0 } as Pt;
function rotateHeading(p: Pt, n: THREE.Vector3, a: number) {
  const c = Math.cos(a), s = Math.sin(a); const bx = n.y * p.hz - n.z * p.hy, by = n.z * p.hx - n.x * p.hz, bz = n.x * p.hy - n.y * p.hx;
  p.hx = p.hx * c + bx * s; p.hy = p.hy * c + by * s; p.hz = p.hz * c + bz * s;
}

// ---------------------------------------------------------------- drawing (preview points)
const MAXV = 6000;
const geo = new THREE.BufferGeometry(); const posArr = new Float32Array(MAXV * 3);
geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3)); geo.setDrawRange(0, 0);
const mat = new THREE.PointsMaterial({ size: 3.5, sizeAttenuation: false, color: 0xffffff, transparent: true, opacity: 0.9, depthTest: true });
const points = new THREE.Points(geo, mat); points.frustumCulled = false; points.renderOrder = 25;
function draw() {
  if (!points.parent) modelMesh.add(points);
  const n = Math.min(parts.length, MAXV);
  for (let i = 0; i < n; i++) { const p = parts[i]; posArr[i * 3] = p.x; posArr[i * 3 + 1] = p.y; posArr[i * 3 + 2] = p.z; }
  geo.setDrawRange(0, n); (geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  const [r, g, b] = S.ch.color.on ? hexToRgb(S.ch.color.v) : [1, 1, 1]; mat.color.setRGB(r, g, b);
  points.visible = n > 0; requestRender();
}

// ---------------------------------------------------------------- loop and the stroke
let last = 0, ending = false, endBy = 0;
/** Called by the viewport every frame (the same loop that draws): runs the simulation while it is active. */
export function particleFrame(now: number) {
  if (!active) return;
  try { tickInner(now); } catch (e) { console.error('particles', e); finish(); }
}
let ticks = 0;
function tickInner(now: number) {
  ticks++;
  const P = normalizeParticle(S.particle); if (!meshData()) { finish(); return; }
  updateGravity(P);
  const frame = Math.min(0.1, last ? (now - last) / 1000 : P.dt); last = now;
  // fixed steps (at most 6 a frame, so a slow frame slows the simulation down instead of stalling it)
  acc += frame; const dt = Math.max(1 / 240, Math.min(0.05, P.dt)); let steps = 0;
  while (acc >= dt && steps < 6) {
    if (cursor.on) { carry += P.rate * dt; const k = Math.floor(carry); carry -= k; if (k) emit(P, k); }
    step(P, dt); acc -= dt; steps++;
  }
  if (steps >= 6) acc = 0;
  draw(); showTimer(true);
  if (ending && (!parts.length || performance.now() > endBy)) { finish(); return; }
  requestRender();
}
let active = false;
function start() { if (!active) { active = true; last = 0; acc = 0; t0 = performance.now(); requestRender(); } }
// ---------------------------------------------------------------- the elapsed time, at the top of the 3D view while it runs
let t0 = 0; let timerEl: HTMLElement | null = null; let shownSec = -1;
function showTimer(on: boolean) {
  if (!on) { if (timerEl) timerEl.hidden = true; shownSec = -1; return; }
  if (!timerEl || !timerEl.isConnected) { timerEl = h('div.pt-timer', { role: 'status' }); document.querySelector('.viewport')?.append(timerEl); }
  const sec = (performance.now() - t0) / 1000; const k = Math.floor(sec * 10); if (k === shownSec && !timerEl.hidden) return; shownSec = k;
  timerEl.hidden = false;
  timerEl.innerHTML = `<b>Particles</b> ${sec < 60 ? sec.toFixed(1) + ' s' : Math.floor(sec / 60) + ':' + String(Math.floor(sec % 60)).padStart(2, '0')}` + `<span>${parts.length} live · Ctrl+Z stops</span>`;
}

/** The brush is over the model (called for every dab while the button is down): emission follows the cursor. */
export function spawnParticles(hit: Hit, rLocal: number) {
  if (!M.model || !meshData()) return;
  ending = false; cursor.on = true; cursor.local.copy(hit.local); cursor.n.copy(hit.n); cursor.face = hit.face; brushR = rLocal;
  start();
}
/** Mouse released: stop emitting, keep simulating until every particle has settled (at most 10 s), then close the stroke. */
export function particleRelease() { cursor.on = false; ending = true; endBy = performance.now() + 10000; if (!parts.length) finish(); else start(); }
/** Close the stroke now (a new stroke starts, or the tool changes). */
export function particleFinishNow() { if (live.stroke && (ending || parts.length || cursor.on)) finish(); }
export const particlesBusy = () => ending || parts.length > 0 || cursor.on;
function finish() {
  while (parts.length) pool.push(parts.pop()!);
  ending = false; cursor.on = false; active = false; draw(); showTimer(false);
  if (live.stroke) endStroke('particles');
}
/** For tests: how many particles, how many on the surface, their mean speed. */
export function particleDebug() {
  let surf = 0, sp = 0; for (const p of parts) { if (p.f >= 0) surf++; sp += Math.hypot(p.vx, p.vy, p.vz); }
  return { ticks, active, cursor: cursor.on, ending, n: parts.length, surf, speed: parts.length ? sp / parts.length : 0, L: mesh?.L, brushR, pending: live.stroke?.pending.length ?? -1, g: gvec.toArray() };
}
/** For tests: run the simulation for `sec` seconds right away (emitting while `holdSec` lasts), without drawing. */
export function particleRunFor(sec: number, holdSec: number) {
  const P = normalizeParticle(S.particle); if (!meshData()) return 0;
  updateGravity(P); const dt = Math.max(1 / 240, Math.min(0.05, P.dt)); let t = 0; let maxN = 0;
  while (t < sec) {
    if (t < holdSec && cursor.on) { carry += P.rate * dt; const k = Math.floor(carry); carry -= k; if (k) emit(P, k); }
    step(P, dt); t += dt; maxN = Math.max(maxN, parts.length);
  }
  return maxN;
}

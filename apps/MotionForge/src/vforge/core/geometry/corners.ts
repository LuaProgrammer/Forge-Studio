// Copied from VectorForge (src/core/geometry/corners.ts). Kept as there, so imported drawings look the same; see src/vforge/README.md.
import type { Vec } from '../math/matrix';
import type { Anchor, CornerStyle, PathData, SubPath } from '../model/types';
import { anchor, cubicAt } from './path';

/**
 * Illustrator-style Live Corners. Any anchor can carry a radius (`r`) and a style (`cs`):
 * round, inverted (concave) or chamfer. Rounding is applied when geometry is built, so the
 * original corner stays editable and the radius can be changed any time.
 */

type Cubic = [Vec, Vec, Vec, Vec];

/** Custom corner profiles by id (`custom:<id>` styles): filled from Preferences and from each opened document. */
export const CUSTOM_CORNERS = new Map<string, { name: string; pts: [number, number][] }>();
export function registerCorner(id: string, c: { name: string; pts: [number, number][] }) { CUSTOM_CORNERS.set(id, c); }
export function cornerName(cs: string) { return cs.startsWith('custom:') ? CUSTOM_CORNERS.get(cs.slice(7))?.name ?? 'Custom (missing)' : ({ round: 'Round', inverted: 'Inverted round', chamfer: 'Chamfer' } as Record<string, string>)[cs] ?? cs; }
/** A document that uses a custom corner keeps a copy of it, so the file opens the same elsewhere. */
export function keepCornerInDoc(store: { doc: { customCorners?: Record<string, { name: string; pts: [number, number][] }> } }, cs: CornerStyle) {
  if (!cs.startsWith('custom:')) return;
  const id = cs.slice(7), c = CUSTOM_CORNERS.get(id);
  if (!c || store.doc.customCorners?.[id]) return;
  store.doc.customCorners = { ...(store.doc.customCorners ?? {}), [id]: { name: c.name, pts: c.pts } };
}
/** Every style Ctrl+click cycles through: the built-ins, then the custom corners. */
export function allCornerStyles(): CornerStyle[] { return ['round', 'inverted', 'chamfer', ...[...CUSTOM_CORNERS.keys()].filter((k) => !k.startsWith('__')).map((k) => `custom:${k}` as CornerStyle)]; }
/** The style of a rectangle's corner i (tl, tr, br, bl). */
export function rectCorner(n: { cornerStyle?: CornerStyle; cornerStyles?: CornerStyle[] }, i: number): CornerStyle { return n.cornerStyles?.[i] ?? n.cornerStyle ?? 'round'; }
const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s });
const len = (a: Vec) => Math.hypot(a.x, a.y);
const norm = (a: Vec): Vec => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;

function segments(sp: SubPath): Cubic[] {
  const n = sp.nodes.length, out: Cubic[] = [];
  const count = sp.closed ? n : n - 1;
  for (let i = 0; i < count; i++) {
    const a = sp.nodes[i], b = sp.nodes[(i + 1) % n];
    out.push([{ x: a.x, y: a.y }, { x: a.ox, y: a.oy }, { x: b.ix, y: b.iy }, { x: b.x, y: b.y }]);
  }
  return out;
}

/** Arc-length table for a cubic (32 samples). */
function arcTable(c: Cubic): number[] {
  const t: number[] = [0];
  let prev = c[0];
  for (let i = 1; i <= 32; i++) { const p = cubicAt(c[0], c[1], c[2], c[3], i / 32); t.push(t[i - 1] + len(sub(p, prev))); prev = p; }
  return t;
}
function tAtLength(table: number[], s: number): number {
  const total = table[table.length - 1];
  if (s <= 0) return 0;
  if (s >= total) return 1;
  for (let i = 1; i < table.length; i++) if (table[i] >= s) { const f = (s - table[i - 1]) / (table[i] - table[i - 1] || 1); return (i - 1 + f) / 32; }
  return 1;
}
/** Sub-curve between t0 and t1 (de Casteljau). */
function subCurve(c: Cubic, t0: number, t1: number): Cubic {
  const split = (q: Cubic, t: number): [Cubic, Cubic] => {
    const L = (u: Vec, v: Vec) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
    const a = L(q[0], q[1]), b = L(q[1], q[2]), cc = L(q[2], q[3]), d = L(a, b), e = L(b, cc), f = L(d, e);
    return [[q[0], a, d, f], [f, e, cc, q[3]]];
  };
  let right = split(c, t0)[1];
  const t = t0 >= 1 ? 1 : (t1 - t0) / (1 - t0);
  right = split(right, Math.min(1, Math.max(0, t)))[0];
  return right;
}
const isLineSeg = (c: Cubic) => c[1].x === c[0].x && c[1].y === c[0].y && c[2].x === c[3].x && c[2].y === c[3].y;
/** Unit tangent at the start/end of a cubic (direction of travel). */
function tanStart(c: Cubic): Vec { for (const p of [c[1], c[2], c[3]]) if (len(sub(p, c[0])) > 1e-9) return norm(sub(p, c[0])); return { x: 1, y: 0 }; }
function tanEnd(c: Cubic): Vec { for (const p of [c[2], c[1], c[0]]) if (len(sub(c[3], p)) > 1e-9) return norm(sub(c[3], p)); return { x: 1, y: 0 }; }

export interface CornerInfo {
  /** Corner point. */
  p: Vec;
  /** Inward bisector (unit). */
  bis: Vec;
  /** Interior angle (radians). */
  theta: number;
  /** Largest radius that fits. */
  maxR: number;
  /** Effective (clamped) radius. */
  r: number;
}

/** Geometry of the corner at anchor i (null for endpoints of open paths or straight-through anchors). */
export function cornerInfo(sp: SubPath, i: number): CornerInfo | null {
  const n = sp.nodes.length;
  if (n < 2 || (!sp.closed && (i === 0 || i === n - 1))) return null;
  const segs = segments(sp);
  const sin = segs[(i - 1 + segs.length) % segs.length], sout = segs[i % segs.length];
  if (!sin || !sout) return null;
  const tin = tanEnd(sin), tout = tanStart(sout);
  const turn = Math.acos(Math.max(-1, Math.min(1, dot(tin, tout))));
  if (turn < 1e-3 || turn > Math.PI - 1e-3) return null;
  const theta = Math.PI - turn;
  const bis = norm(sub(tout, tin));
  const lin = arcTable(sin), lout = arcTable(sout);
  const dMax = 0.5 * Math.min(lin[lin.length - 1], lout[lout.length - 1]);
  const t2 = Math.tan(theta / 2);
  const maxR = dMax * t2;
  const r = Math.min(Math.max(0, sp.nodes[i].r ?? 0), maxR);
  return { p: { x: sp.nodes[i].x, y: sp.nodes[i].y }, bis, theta, maxR, r };
}

export const hasLiveCorners = (d: PathData) => d.some((sp) => sp.nodes.some((a) => (a.r ?? 0) > 0));

/** Build geometry with live corners applied. Paths without corner radii are returned unchanged. */
export function applyLiveCorners(d: PathData): PathData {
  if (!hasLiveCorners(d)) return d;
  return d.map((sp) => roundSubpath(sp));
}

function roundSubpath(sp: SubPath): SubPath {
  const n = sp.nodes.length;
  if (n < 2 || !sp.nodes.some((a) => (a.r ?? 0) > 0)) return sp;
  const segs = segments(sp);
  // Trim distance at each anchor.
  const dist = sp.nodes.map((a, i) => {
    const info = (a.r ?? 0) > 0 ? cornerInfo(sp, i) : null;
    return info && info.r > 0 ? { d: info.r / Math.tan(info.theta / 2), info } : null;
  });
  const trimmed: Cubic[] = segs.map((c, j) => {
    const ds = dist[j]?.d ?? 0, de = dist[(j + 1) % n]?.d ?? 0;
    if (!ds && !de) return c;
    if (isLineSeg(c)) {
      const L = len(sub(c[3], c[0])) || 1, u = norm(sub(c[3], c[0]));
      const a = add(c[0], mul(u, Math.min(ds, L))), b = sub(c[3], mul(u, Math.min(de, L)));
      return [a, a, b, b];
    }
    const tab = arcTable(c), total = tab[tab.length - 1];
    return subCurve(c, tAtLength(tab, ds), tAtLength(tab, total - de));
  });
  const nodes: Anchor[] = [];
  for (let i = 0; i < n; i++) {
    const a = sp.nodes[i];
    const inSeg = sp.closed || i > 0 ? trimmed[(i - 1 + segs.length) % segs.length] : null;
    const outSeg = sp.closed || i < n - 1 ? trimmed[i] : null;
    const corner = dist[i];
    if (!corner || !inSeg || !outSeg) {
      nodes.push({ x: a.x, y: a.y, ix: inSeg ? inSeg[2].x : a.x, iy: inSeg ? inSeg[2].y : a.y, ox: outSeg ? outSeg[1].x : a.x, oy: outSeg ? outSeg[1].y : a.y, smooth: a.smooth });
      continue;
    }
    const p1 = inSeg[3], p2 = outSeg[0];
    // A segment trimmed to nothing (a square whose corners meet) has no direction: use the original one.
    const flat = (c: Cubic) => c.every((p) => len(sub(p, c[0])) < 1e-6);
    const din = tanEnd(flat(inSeg) ? segs[(i - 1 + segs.length) % segs.length] : inSeg), dout = tanStart(flat(outSeg) ? segs[i] : outSeg);
    const style: CornerStyle = a.cs ?? 'round';
    let c1 = p1, c2 = p2;
    if (style === 'round') {
      const turn = Math.acos(Math.max(-1, Math.min(1, dot(din, dout))));
      const R = corner.info.r;
      const k = (4 / 3) * Math.tan(turn / 4) * R;
      c1 = add(p1, mul(din, k)); c2 = sub(p2, mul(dout, k));
    } else if (style === 'inverted') {
      // Concave arc centerd on the original corner point.
      const center = { x: a.x, y: a.y };
      const rad = corner.d;
      const ang = Math.acos(Math.max(-1, Math.min(1, dot(norm(sub(p1, center)), norm(sub(p2, center))))));
      const k = (4 / 3) * Math.tan(ang / 4) * rad;
      const perp = (v: Vec): Vec => ({ x: -v.y, y: v.x });
      let t1 = norm(perp(sub(p1, center))); if (dot(t1, sub(p2, p1)) < 0) t1 = mul(t1, -1);
      let t2 = norm(perp(sub(p2, center))); if (dot(t2, sub(p1, p2)) < 0) t2 = mul(t2, -1);
      c1 = add(p1, mul(t1, k)); c2 = add(p2, mul(t2, k));
    }
    const prof = style.startsWith('custom:') ? CUSTOM_CORNERS.get(style.slice(7))?.pts : null;
    if (prof && prof.length > 1) {
      // The tile's outer corner is the original corner; u runs toward p2 (the outgoing side), v toward p1.
      const at = (u: number, v: number) => ({ x: a.x + u * (p2.x - a.x) + v * (p1.x - a.x), y: a.y + u * (p2.y - a.y) + v * (p1.y - a.y) });
      nodes.push({ x: p1.x, y: p1.y, ix: inSeg[2].x, iy: inSeg[2].y, ox: p1.x, oy: p1.y });
      for (let k = prof.length - 2; k >= 1; k--) { const q = at(prof[k][0], prof[k][1]); nodes.push({ x: q.x, y: q.y, ix: q.x, iy: q.y, ox: q.x, oy: q.y }); }
      nodes.push({ x: p2.x, y: p2.y, ix: p2.x, iy: p2.y, ox: outSeg[1].x, oy: outSeg[1].y });
      continue;
    }
    nodes.push({ x: p1.x, y: p1.y, ix: inSeg[2].x, iy: inSeg[2].y, ox: c1.x, oy: c1.y });
    nodes.push({ x: p2.x, y: p2.y, ix: c2.x, iy: c2.y, ox: outSeg[1].x, oy: outSeg[1].y });
  }
  return { closed: sp.closed, nodes };
}

/** Live polygon / star outline centerd on the origin, first point straight up. */
export function starPath(points: number, outer: number, inner: number, star: boolean, corner = 0, cs: CornerStyle = 'round'): PathData {
  const n = Math.max(3, Math.round(points));
  const nodes: Anchor[] = [];
  const count = star ? n * 2 : n;
  for (let i = 0; i < count; i++) {
    const a = -Math.PI / 2 + (i / count) * Math.PI * 2;
    const r = star && i % 2 ? inner : outer;
    const p = anchor(Math.cos(a) * r, Math.sin(a) * r);
    if (corner > 0) { p.r = corner; p.cs = cs; }
    nodes.push(p);
  }
  return applyLiveCorners([{ closed: true, nodes }]);
}

/** Set the live-corner radius (and optionally style) of anchors, clamping nothing (clamped at build time). */
export function setCorners(sp: SubPath, idx: number[], r: number, cs?: CornerStyle) {
  for (const i of idx) { const a = sp.nodes[i]; if (!a) continue; a.r = Math.max(0, r); if (cs) a.cs = cs; if (!a.r) { delete a.r; } }
}

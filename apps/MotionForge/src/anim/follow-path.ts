// Moving a layer along another layer's outline (After Effects' motion path, made from a shape): the layer's anchor
// rides the outline of the path layer as it is at that moment (animated, hidden or not), at "Path progress" percent of
// its length, and can turn to face along it. Its own Position is not used while it follows.
//   L.follow = { path: id of the path layer, orient: turn with the path }; the progress is the keyframable
//   `pathProgress` property (0 → 100 % is one trip; a closed outline wraps, so 150 % is halfway round again).
import { EASES } from '@forge/motion/core/easing';
import { setEvalHook } from '@forge/motion/core/model/interp';
import { evalProp } from '@forge/motion/core/model/motion';
import { P } from '@forge/motion/core/model/project';
import { deep, uid } from '@forge/motion/core/util';
import { flatten } from '@forge/motion/core/geometry/path';
import { layerShape, layerWorld, parentWorld, rawBounds } from '@forge/motion/render/geometry';
import { layerById } from '../state/app-state';

/** The Move along path submenu (canvas, Layers panel and Layer menu): command ids from app/commands.ts. */
export const FOLLOW_MENU = { label: 'Move along path', sub: ['path.followFirst', 'path.followLast', '-', 'path.stop'] };
export const followTarget = (L: any) => (L?.follow?.path ? layerById(L.follow.path) : null);
/** Layers that can carry another along their outline (not itself, nor one that would loop back to it). */
export function pathCandidates(L: any) {
  const leadsTo = (a: any, b: any) => { let p = a, n = 0; while (p && n++ < 32) { if (p.id === b.id) return true; p = followTarget(p); } return false; };
  const inside = (a: any, b: any) => { let p = a, n = 0; while (p?.parent && n++ < 64) { if (p.parent === b.id) return true; p = layerById(p.parent); } return false; };
  return P.layers.filter((o: any) => o !== L && o.type !== 'null' && o.type !== 'particles' && !leadsTo(o, L) && !inside(o, L));
}

/* The path layer's outline in composition space, as a polyline with running lengths (the longest piece of it). */
const cache = new Map<string, any>();
let clearing = false;
function outline(T: any, t: number, ev: any) {
  const key = T.id + '|' + t;
  const hit = cache.get(key);
  if (hit) return hit;
  let subs = null;
  try { subs = layerShape(T, ev); } catch { subs = null; }
  if (!subs || !subs.length) {
    // Text, pictures and models: their box.
    const b = rawBounds(T, ev);
    subs = [{ c: true, p: [[b.x, b.y, 0, 0, 0, 0], [b.x + b.w, b.y, 0, 0, 0, 0], [b.x + b.w, b.y + b.h, 0, 0, 0, 0], [b.x, b.y + b.h, 0, 0, 0, 0]] }];
  }
  const m = layerWorld(T, t, ev);
  let best: any = null;
  flatten(subs).forEach((f: any, i: number) => {
    const pts = f.pts.map(([x, y]: number[]) => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x, q.y]; });
    const closed = !!subs[i]?.c;
    if (closed && pts.length > 1) pts.push(pts[0].slice());
    const L = [0];
    for (let k = 1; k < pts.length; k++) L.push(L[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
    const len = L[L.length - 1];
    if (!best || len > best.len) best = { pts, L, len, closed };
  });
  cache.set(key, best);
  // One drawing pass shares the outlines; the next one measures again (the shapes may have changed).
  if (!clearing) { clearing = true; queueMicrotask(() => { cache.clear(); clearing = false; }); }
  return best;
}
/** The point at a share `u` (0…1) of the polyline and the direction there (radians). */
function pointAt(o: any, u: number) {
  const d = Math.max(0, Math.min(1, u)) * o.len, { pts, L } = o;
  let i = 1; while (i < L.length - 1 && L[i] < d) i++;
  const a = pts[i - 1], b = pts[i], k = (d - L[i - 1]) / Math.max(1e-9, L[i] - L[i - 1]);
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) };
}

const busy = new Set<string>();
/** Called by evalLayer: put a following layer on its path. */
function applyFollow(L: any, t: number, ev: any) {
  const T = followTarget(L);
  if (!T || busy.has(L.id) || busy.has(T.id)) return;
  busy.add(L.id);
  try {
    const evT = evalLayerFn(T, t), o = outline(T, t, evT);
    if (!o || o.len < 1e-6) return;
    let u = (+ev.pathProgress || 0) / 100;
    // A closed outline goes round again past 100 % (and backward below 0); an open one stops at its ends.
    if (o.closed) u = u !== 0 && u % 1 === 0 ? 1 : ((u % 1) + 1) % 1; else u = Math.max(0, Math.min(1, u));
    const q = pointAt(o, u), inv = parentWorld(L, t).inverse(), p = inv.transformPoint(new DOMPoint(q.x, q.y));
    ev.position = [p.x, p.y];
    if (L.follow.orient) {
      // The direction in the parent's space (a turned or mirrored parent turns it too).
      const dx = Math.cos(q.angle), dy = Math.sin(q.angle), vx = inv.a * dx + inv.c * dy, vy = inv.b * dx + inv.d * dy;
      ev.rotation = (ev.rotation || 0) + Math.atan2(vy, vx) * 180 / Math.PI;
    }
  } finally { busy.delete(L.id); }
}
let evalLayerFn: (L: any, t: number) => any = () => ({});
/** Hook into evalLayer (called once at startup). */
export function initFollowPath(evalLayer: (L: any, t: number) => any) { evalLayerFn = evalLayer; setEvalHook((L, t, ev) => { if (L.follow?.path) applyFollow(L, t, ev); else if (L.autoOrient) orient(L, t, ev); }); }

/** “Turn along path”: face the way the Position keyframes move the layer (standing still, the way it last went). */
function orient(L: any, t: number, ev: any) {
  const k = L.props.position?.k; if (!k || k.length < 2) return;
  const at = (x: number) => evalProp(L, 'position', x), f = 1 / (P.fps || 30), T = Math.min(Math.max(t, k[0].t), k[k.length - 1].t);
  const way = (a: number, b: number) => { const p = at(a), q = at(b), dx = q[0] - p[0], dy = q[1] - p[1]; return Math.hypot(dx, dy) > 0.02 ? Math.atan2(dy, dx) * 180 / Math.PI : null; };
  let a = way(T - f * 0.1, T + f * 0.1);
  for (let s = f * 0.5; a === null && s < P.duration + f; s *= 1.7) a = way(T - s, T) ?? (T - s < k[0].t ? way(T, T + s) : null);
  if (a !== null) ev.rotation = (ev.rotation || 0) + a;
}

/** Make `L` follow `T`'s outline; a new follower travels the whole path over the composition (0 → 100 %). */
export function followPath(L: any, T: any, o: { orient?: boolean } = {}) {
  const had = !!L.follow?.path;
  L.follow = { path: T.id, orient: o.orient ?? L.follow?.orient ?? true };
  if (!had || !L.props.pathProgress) animateWhole(L);
}
/** Keys at the start (0 %) and the end (100 %) of the composition, linear. */
export function animateWhole(L: any, reverse = false) {
  const [a, b] = reverse ? [100, 0] : [0, 100];
  L.props.pathProgress = { v: a, k: [{ id: uid('k'), t: 0, v: a, e: deep(EASES.linear) }, { id: uid('k'), t: P.duration, v: b, e: deep(EASES.linear) }] };
}
export function stopFollowing(L: any, t: number) {
  if (!L.follow) return false;
  // It stays where it was on the path at this moment (unless its Position is animated: then that takes over).
  const at = evalLayerFn(L, t).position;
  delete L.follow; delete L.props.pathProgress;
  if (!L.props.position?.k?.length) L.props.position = { v: [Math.round(at[0] * 100) / 100, Math.round(at[1] * 100) / 100] };
  return true;
}

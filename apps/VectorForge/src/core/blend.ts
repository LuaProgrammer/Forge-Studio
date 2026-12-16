// Blends (Illustrator's Blend tool and Object › Blend): shapes in between two objects, each a step of the way in
// outline, color, stroke width and opacity. The blend is a group holding the two ends with the steps between them;
// the steps are rebuilt from the ends whenever the step count changes or Update is pressed, and Release keeps only
// the ends again.
//  • Same structure (the same number of nodes per subpath, e.g. a copy that was edited): the nodes themselves move,
//    so curves stay curves.
//  • Different shapes: both outlines are walked at even steps (the start lined up, the same direction), in between
//    points are fitted back to curves.
import type { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { Anchor, GradientStop, GroupNode, Paint, PathData, Style, SubPath, VNode } from '@forge/drawing/model/types';
import { apply, invert, multiply, type Mat, type Vec } from '@forge/drawing/math/matrix';
import { nodeGeometry } from '@forge/drawing/geometry/compute';
import { flattenPath, polygonArea, transformPath } from '@forge/drawing/geometry/path';
import { fitRing } from '@forge/drawing/geometry/fit';
import { byPaintOrder, indexInParent, topLevelSelection } from '@forge/drawing/commands';
import { hexToRgb, rgbToHex } from '@forge/drawing/renderer/paint';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function worldGeometry(s: Store, id: string): PathData | null {
  const d = nodeGeometry(s, id);
  return d?.length ? transformPath(d, s.worldMatrix(id)) : null;
}

const sameShape = (a: PathData, b: PathData) => a.length === b.length && a.every((sp, i) => sp.closed === b[i].closed && sp.nodes.length === b[i].nodes.length);

function lerpNodes(a: PathData, b: PathData, t: number): PathData {
  return a.map((sp, i) => ({ closed: sp.closed, nodes: sp.nodes.map((n, k): Anchor => {
    const m = b[i].nodes[k];
    return { x: lerp(n.x, m.x, t), y: lerp(n.y, m.y, t), ix: lerp(n.ix, m.ix, t), iy: lerp(n.iy, m.iy, t), ox: lerp(n.ox, m.ox, t), oy: lerp(n.oy, m.oy, t), smooth: !!(n.smooth && m.smooth) };
  }) }));
}

/** A polyline at `count` even steps along its length. */
function resample(pts: Vec[], closed: boolean, count: number): Vec[] {
  const ring = closed ? [...pts, pts[0]] : pts;
  const cum = [0];
  for (let i = 1; i < ring.length; i++) cum.push(cum[i - 1] + Math.hypot(ring[i].x - ring[i - 1].x, ring[i].y - ring[i - 1].y));
  const L = cum[cum.length - 1] || 1, out: Vec[] = [];
  const n = closed ? count : count - 1;
  for (let k = 0, j = 1; k < count; k++) {
    const s = (L * k) / n;
    while (j < ring.length - 1 && cum[j] < s) j++;
    const a = ring[j - 1], b = ring[j], f = cum[j] > cum[j - 1] ? (s - cum[j - 1]) / (cum[j] - cum[j - 1]) : 0;
    out.push({ x: lerp(a.x, b.x, f), y: lerp(a.y, b.y, f) });
  }
  return out;
}

/** Each outline as an even polyline, paired with the other's (biggest with biggest), closed ones lined up. */
function pairedPolylines(a: PathData, b: PathData, count: number): { closed: boolean; a: Vec[]; b: Vec[] }[] {
  const flat = (d: PathData) => flattenPath(d, 0.25).filter((r) => r.pts.length >= 2).sort((p, q) => Math.abs(polygonArea(q.pts)) - Math.abs(polygonArea(p.pts)));
  const fa = flat(a), fb = flat(b);
  const centroid = (pts: Vec[]) => ({ x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length });
  const out: { closed: boolean; a: Vec[]; b: Vec[] }[] = [];
  for (let i = 0; i < Math.max(fa.length, fb.length); i++) {
    const ra = fa[i], rb = fb[i];
    // A subpath with no partner grows from (or shrinks to) the middle of the other.
    const closed = (ra ?? rb)!.closed;
    const A = ra ? resample(ra.pts, ra.closed, count) : Array.from({ length: count }, () => centroid(rb!.pts));
    let B = rb ? resample(rb.pts, rb.closed, count) : Array.from({ length: count }, () => centroid(ra!.pts));
    if (closed && ra && rb) {
      // The same winding, then the start that keeps the points closest.
      if (Math.sign(polygonArea(A)) !== Math.sign(polygonArea(B))) B = [B[0], ...B.slice(1).reverse()];
      let best = 0, err = Infinity;
      for (let s = 0; s < count; s++) {
        let e = 0;
        for (let k = 0; k < count; k += 4) { const p = A[k], q = B[(k + s) % count]; e += (p.x - q.x) ** 2 + (p.y - q.y) ** 2; }
        if (e < err) { err = e; best = s; }
      }
      B = B.map((_, k) => B[(k + best) % count]);
    }
    out.push({ closed, a: A, b: B });
  }
  return out;
}

function lerpColor(a: string, b: string, t: number) { const x = hexToRgb(a), y = hexToRgb(b); return rgbToHex(lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t)); }
function lerpStops(a: GradientStop[], b: GradientStop[], t: number): GradientStop[] { return a.map((s, i) => ({ offset: lerp(s.offset, b[i].offset, t), color: lerpColor(s.color, b[i].color, t), alpha: lerp(s.alpha, b[i].alpha, t) })); }
/** A paint part of the way from a to b: colors and gradients mix; anything else switches halfway. */
export function lerpPaint(a: Paint, b: Paint, t: number): Paint {
  if (a.type === 'solid' && b.type === 'solid') return { type: 'solid', color: lerpColor(a.color, b.color, t), alpha: lerp(a.alpha, b.alpha, t) };
  if (a.type === 'none' && b.type === 'solid') return { ...b, alpha: b.alpha * t };
  if (a.type === 'solid' && b.type === 'none') return { ...a, alpha: a.alpha * (1 - t) };
  if (a.type === 'linear' && b.type === 'linear' && a.stops.length === b.stops.length) return { type: 'linear', x1: lerp(a.x1, b.x1, t), y1: lerp(a.y1, b.y1, t), x2: lerp(a.x2, b.x2, t), y2: lerp(a.y2, b.y2, t), stops: lerpStops(a.stops, b.stops, t), ...(a.smooth || b.smooth ? { smooth: lerp(a.smooth ?? 0, b.smooth ?? 0, t) } : {}) };
  if (a.type === 'radial' && b.type === 'radial' && a.stops.length === b.stops.length) return { type: 'radial', cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), r: lerp(a.r, b.r, t), fx: lerp(a.fx, b.fx, t), fy: lerp(a.fy, b.fy, t), stops: lerpStops(a.stops, b.stops, t), ...(a.smooth || b.smooth ? { smooth: lerp(a.smooth ?? 0, b.smooth ?? 0, t) } : {}) };
  return JSON.parse(JSON.stringify(t < 0.5 ? a : b));
}
function lerpStyle(a: Style, b: Style, t: number): Style {
  const base: Style = JSON.parse(JSON.stringify(t < 0.5 ? a : b));
  return { ...base, fill: lerpPaint(a.fill, b.fill, t), stroke: lerpPaint(a.stroke, b.stroke, t), strokeWidth: lerp(a.strokeWidth, b.strokeWidth, t), opacity: lerp(a.opacity, b.opacity, t), blur: lerp(a.blur, b.blur, t) };
}

/** Paint coordinates (gradients) live in each object's own space: move them to the page so both ends compare. */
function worldPaint(p: Paint, m: Mat): Paint {
  if (p.type === 'linear') { const a = apply(m, { x: p.x1, y: p.y1 }), b = apply(m, { x: p.x2, y: p.y2 }); return { ...p, x1: a.x, y1: a.y, x2: b.x, y2: b.y }; }
  if (p.type === 'radial') { const c = apply(m, { x: p.cx, y: p.cy }), f = apply(m, { x: p.fx, y: p.fy }), k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])); return { ...p, cx: c.x, cy: c.y, fx: f.x, fy: f.y, r: p.r * k }; }
  return p;
}
const worldStyle = (s: Store, id: string): Style => { const st = s.get(id)!.style, m = s.worldMatrix(id); return { ...st, fill: worldPaint(st.fill, m), stroke: worldPaint(st.stroke, m) }; };

/** Rebuild a blend group's steps from its two ends. */
export function rebuildBlend(s: Store, gid: string): boolean {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g || g.type !== 'group' || !g.blend) return false;
  for (const c of [...g.children]) if (s.get(c)?.generated === 'blend') s.remove(c);
  const { a, b } = g.blend, steps = Math.max(1, Math.min(256, Math.round(g.blend.steps)));
  if (!s.get(a) || !s.get(b)) return false;
  const ga = worldGeometry(s, a), gb = worldGeometry(s, b);
  if (!ga || !gb) return false;
  const toGroup = invert(s.worldMatrix(gid));
  const sa = worldStyle(s, a), sb = worldStyle(s, b);
  const same = sameShape(ga, gb);
  const count = 96;
  const pairs = same ? null : pairedPolylines(ga, gb, count);
  // The steps go between the two ends (above the lower one).
  const lower = Math.min(g.children.indexOf(a), g.children.indexOf(b));
  for (let i = 1; i <= steps; i++) {
    const t = i / (steps + 1);
    const d: PathData = same ? lerpNodes(ga, gb, t) : pairs!.map((p): SubPath => fitRing(p.a.map((q, k) => ({ x: lerp(q.x, p.b[k].x, t), y: lerp(q.y, p.b[k].y, t) })), p.closed, 0.3, 50));
    const st = lerpStyle(sa, sb, t);
    // Gradients back into the step's own (group) space.
    st.fill = worldPaint(st.fill, toGroup); st.stroke = worldPaint(st.stroke, toGroup);
    const node = createNode({ type: 'path', name: `Blend step ${i}`, d: transformPath(d, toGroup), style: st }) as VNode;
    node.generated = 'blend';
    s.insert(node, gid, lower + i);
  }
  return true;
}

/** Make a blend of two objects (the selection's two, or the ones given): a group with the steps between them. */
export function makeBlend(s: Store, steps: number, ids = byPaintOrder(s, topLevelSelection(s))): string | null {
  if (ids.length !== 2) { s.emit('status', 'Blend: select exactly two objects'); return null; }
  for (const id of ids) {
    const t = s.get(id)?.type;
    if (!t || t === 'text' || t === 'image' || t === 'group' || t === 'layer') { s.emit('status', 'Blend: shapes and paths only (convert text, ungroup groups)'); return null; }
  }
  const [a, b] = ids;
  const top = s.get(b)!;
  const g = createNode({ type: 'group', name: 'Blend' }) as GroupNode;
  g.blend = { steps, a, b };
  s.insert(g, top.parent, indexInParent(s, b) + 1);
  s.move(a, g.id);
  s.move(b, g.id);
  rebuildBlend(s, g.id);
  s.setSelection([g.id]);
  return g.id;
}

/** Back to the two ends (the steps go, the group too). */
export function releaseBlend(s: Store, gid: string): string[] {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g?.blend) return [];
  for (const c of [...g.children]) if (s.get(c)?.generated === 'blend') s.remove(c);
  const parent = g.parent, out: string[] = [];
  let idx = indexInParent(s, gid);
  for (const c of [...g.children]) { s.move(c, parent, ++idx); out.push(c); }
  s.remove(gid);
  s.setSelection(out);
  return out;
}

/** Turn a blend into a plain group (the steps become ordinary paths). */
export function expandBlend(s: Store, gid: string) {
  const g = s.get(gid) as GroupNode | undefined;
  if (!g?.blend) return;
  for (const c of g.children) { const n = s.get(c); if (n?.generated) s.update(c, { generated: undefined } as Partial<VNode>, true); }
  s.update(gid, { blend: undefined, name: 'Expanded blend' } as Partial<VNode>);
}

export const isBlend = (s: Store, id: string) => !!(s.get(id) as GroupNode | undefined)?.blend;
void multiply;

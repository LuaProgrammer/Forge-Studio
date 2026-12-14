// Resizing that never stretches a stroke. A scale left in an object's transform is drawn through by the stroke too
// (an uneven one squishes the line and its caps), so every resize goes into the geometry instead, as Inkscape does
// with paths: transforms keep position and rotation only, and the stroke width is then set on its own, from the
// “Scale stroke width” toggle.
import { apply, identity, invert, matrixToTransform, multiply, transformToMatrix, type Mat } from './math/matrix';
import { Store } from './model/store';
import { isContainer, type Paint, type PathData, type PathNode, type Style, type VNode } from './model/types';
import { bakeNode, keepGradientFit, normalizePathOrigin, normalizeScale } from './commands';
import { liveShape, shapeNode } from './geometry/shapes';
import { followFrame, isFrame } from './frames';
import type { GroupNode } from './model/types';
import { frameLayout } from './autolayout';
import { liveSpiral, pathSig } from './geometry/spiral';

const EPS = 1e-9;
const sizeOf = (m: Mat) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
const skewed = (m: Mat) => Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-7 * (Math.hypot(m[0], m[1]) * Math.hypot(m[2], m[3]) || 1);
const hasEffects = (n: VNode) => !!n.effects?.some((e) => e.on);
/** Groups that rebuild their children from a recipe: they keep their own scale. */
const rebuilt = (n: VNode) => n.type === 'group' && !!(n.radialMenu || n.solid3d);

/** The anchors through a matrix, keeping their live corners (transformPath drops them). */
function mapPath(d: PathData, m: Mat): PathData {
  return d.map((sp) => ({
    closed: sp.closed,
    nodes: sp.nodes.map((a) => {
      const p = apply(m, a), i = apply(m, { x: a.ix, y: a.iy }), o = apply(m, { x: a.ox, y: a.oy });
      return { ...a, x: p.x, y: p.y, ix: i.x, iy: i.y, ox: o.x, oy: o.y };
    }),
  }));
}

/** A pattern fill grows with a path, as it did while the path kept the scale in its transform. */
function scalePattern(p: Paint, ax: number, ay: number): Paint {
  return p.type === 'pattern' ? { ...p, scale: p.scale * ax, scaleY: (p.scaleY ?? p.scale) * ay, dx: (p.dx ?? 0) * ax, dy: (p.dy ?? 0) * ay } : p;
}

/** Move an object's own scale into its geometry (text, clones and radial arrays keep theirs). */
export function foldScale(store: Store, id: string) {
  const n = store.get(id);
  if (!n) return;
  const t = n.transform, ax = Math.abs(t.scaleX), ay = Math.abs(t.scaleY);
  if ((Math.abs(ax - 1) < EPS && Math.abs(ay - 1) < EPS) || ax < EPS || ay < EPS) return;
  const uneven = Math.abs(ax - ay) > 1e-6 * Math.max(ax, ay);
  // Path effects have sizes of their own: while the scale is even (nothing is stretched), it stays outside them.
  if (hasEffects(n) && !uneven) return;
  if (n.type === 'rect' || n.type === 'ellipse' || n.type === 'image' || liveShape(n)) { normalizeScale(store, id); return; }
  if (n.type === 'star' && uneven) { if (bakeNode(store, id, true)) foldScale(store, id); return; }
  if (n.type !== 'path' && n.type !== 'offset' && n.type !== 'star') return;
  const transform = {
    x: t.x + t.pivotX - ax * t.pivotX, y: t.y + t.pivotY - ay * t.pivotY, rotation: t.rotation,
    pivotX: t.pivotX * ax, pivotY: t.pivotY * ay, scaleX: Math.sign(t.scaleX), scaleY: Math.sign(t.scaleY),
  };
  keepGradientFit(store, id, () => {
    if (n.type === 'star') store.update(id, { outer: n.outer * ax, inner: n.inner * ax, transform } as Partial<VNode>, true);
    else if (n.type === 'offset') store.update(id, { d: mapPath(n.d, [ax, 0, 0, ay, 0, 0]), distance: n.distance * Math.sqrt(ax * ay), transform } as Partial<VNode>, true);
    else if (n.type === 'path') {
      const spiral = uneven ? null : liveSpiral(n), d = mapPath(n.d, [ax, 0, 0, ay, 0, 0]);
      const style = { fill: scalePattern(n.style.fill, ax, ay), stroke: scalePattern(n.style.stroke, ax, ay) };
      store.update(id, {
        d, transform, style,
        ...(spiral ? { spiral: { ...spiral, cx: spiral.cx * ax, cy: spiral.cy * ax, rad: spiral.rad * ax, sig: pathSig(d) } } : {}),
      } as Partial<VNode>, true);
    }
  });
}

/** Give an object the world matrix `W`, its scale and any skew going into the geometry. */
function place(store: Store, id: string, W: Mat) {
  const n = store.get(id);
  if (!n) return;
  const local = multiply(invert(store.parentWorld(id)), W);
  const skew = skewed(local), sx = Math.hypot(local[0], local[1]), sy = Math.hypot(local[2], local[3]);
  if (isContainer(n) && n.type !== 'radial' && !rebuilt(n)) {
    const unit = !skew && Math.abs(sx - 1) < EPS && Math.abs(sy - 1) < EPS;
    const keep = !skew && Math.abs(sx - sy) < 1e-6 * sx && hasEffects(n);
    if (unit || keep) {
      store.setWorldMatrix(id, W);
      for (const c of [...store.childrenOf(id)]) place(store, c, store.worldMatrix(c));
      return;
    }
    // The group keeps its place and rotation; what it was scaled by goes to the children.
    const kids = store.childrenOf(id).map((c) => [c, multiply(W, transformToMatrix(store.get(c)!.transform))] as const);
    const t = n.transform, full = matrixToTransform(local);
    const q = apply(local, { x: t.pivotX, y: t.pivotY }), px = t.pivotX * sx, py = t.pivotY * sy;
    // A frame (not mirrored or skewed): its box takes the new size and the children follow their constraints.
    const frameResize = isFrame(n) && !skew && local[0] * local[3] - local[1] * local[2] > 0;
    store.update(id, { transform: { x: q.x - px, y: q.y - py, rotation: full.rotation, scaleX: 1, scaleY: Math.sign(full.scaleY) || 1, pivotX: px, pivotY: py } } as Partial<VNode>, true);
    if (frameResize) {
      // Its world matrix now has no scale; the children's are worked out in the old (unscaled) frame space.
      for (const [c, w] of followFrame(store, id, sx, sy, store.worldMatrix(id))) place(store, c, w);
      if ((store.get(id) as GroupNode).layout) frameLayout(store, id);
      return;
    }
    for (const [c, w] of kids) place(store, c, w);
    return;
  }
  const bakeable = n.type === 'path' || n.type === 'rect' || n.type === 'ellipse' || n.type === 'star' || n.type === 'offset';
  if (skew && bakeable) {
    // The shape becomes a path (a rectangle's rounded corners carry over as live corners) and keeps its path
    // effects and everything else; only an object with no path form of its own is flattened.
    if (n.type !== 'path') bakeNode(store, id, true);
    const p = store.get<PathNode>(id)!;
    if (p.type === 'path') {
      keepGradientFit(store, id, () => store.update<PathNode>(id, { d: mapPath(p.d, local), transform: { x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, pivotX: 0, pivotY: 0 } }, true));
      normalizePathOrigin(store, id);
      return;
    }
  }
  store.setWorldMatrix(id, W);
  foldScale(store, id);
}

export interface ScaleRules { stroke: boolean; corners: boolean }

const subtree = (store: Store, id: string, out: string[] = []) => {
  out.push(id);
  for (const c of store.childrenOf(id)) subtree(store, c, out);
  return out;
};

/**
 * Apply the world-space matrix `M` (a resize, scale or skew) to objects. Stroke widths, dashes and rounded corners
 * keep the size they had on screen unless their toggle is on, in which case they scale with the object.
 * `keepLook` (settling a document): blur is carried along too.
 */
export function scaleNodes(store: Store, ids: string[], M: Mat, rules: ScaleRules, keepLook = false) {
  const k = sizeOf(M);
  const before = new Map<string, number>();
  for (const id of ids) if (store.get(id)) for (const x of subtree(store, id)) before.set(x, sizeOf(store.worldMatrix(x)));
  for (const id of ids) if (store.get(id)) place(store, id, multiply(M, store.worldMatrix(id)));
  for (const [id, was] of before) {
    const n = store.get(id);
    if (!n || n.type === 'layer') continue;
    // What the object's transforms still do to its stroke and corners.
    const now = sizeOf(store.worldMatrix(id));
    const sf = (was * (rules.stroke ? k : 1)) / now, cf = (was * (rules.corners ? k : 1)) / now;
    if (n.type !== 'group' && Math.abs(sf - 1) > 1e-9) {
      const st = n.style;
      const patch: Partial<Style> = { strokeWidth: st.strokeWidth * sf };
      if (st.strokes?.length) patch.strokes = st.strokes.map((x) => (x.width !== undefined ? { ...x, width: x.width * sf } : x));
      if (st.dash?.length) patch.dash = st.dash.map((v) => v * sf);
      if (keepLook && st.blur) { patch.blur = st.blur * sf; if (st.blurY !== undefined) patch.blurY = st.blurY * sf; }
      store.update(id, { style: patch } as Partial<VNode>, true);
    }
    if (Math.abs(cf - 1) > 1e-9) {
      if (n.type === 'rect') store.update(id, { radius: n.radius.map((r) => r * cf) } as Partial<VNode>, true);
      else if (n.type === 'star' && n.corner) store.update(id, { corner: n.corner * cf } as Partial<VNode>, true);
      else {
        const ls = liveShape(n);
        if (ls?.p.round) store.update(id, shapeNode(ls.kind, ls.w, ls.h, { ...ls.p, round: ls.p.round * cf }) as Partial<VNode>, true);
        else if (n.type === 'path' && n.d.some((sp) => sp.nodes.some((a) => a.r))) store.update<PathNode>(id, { d: n.d.map((sp) => ({ closed: sp.closed, nodes: sp.nodes.map((a) => (a.r ? { ...a, r: a.r * cf } : a)) })) }, true);
      }
    }
  }
}

/**
 * Take leftover scales out of transforms without changing how big anything is (documents saved by older versions,
 * imported SVGs). Originals of clones are left alone, as their clones would change size.
 */
export function settleScales(store: Store, ids: string[] = store.doc.root) {
  const cloned = new Set<string>();
  for (const n of Object.values(store.doc.nodes)) if (n.type === 'clone') for (const x of store.get(n.ref) ? subtree(store, n.ref) : []) cloned.add(x);
  const walk = (id: string) => {
    const n = store.get(id);
    if (!n || cloned.has(id)) return;
    const t = n.transform;
    if (Math.abs(Math.abs(t.scaleX) - 1) > EPS || Math.abs(Math.abs(t.scaleY) - 1) > EPS) {
      if (!subtree(store, id).some((x) => cloned.has(x))) { scaleNodes(store, [id], identity(), { stroke: false, corners: false }, true); return; }
    }
    for (const c of store.childrenOf(id)) walk(c);
  };
  for (const id of ids) walk(id);
}

Store.settle = (s) => settleScales(s);

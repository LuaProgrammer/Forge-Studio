// Making, undoing and moving groups: editing, so it stays in MotionForge. What a group is and how it draws is shared
// (@forge/motion/core/groups).
import { setParent } from './layer-ops';
import { P, newLayer } from '@forge/motion/core/model/project';
import { ancestorsOf, descendantsOf, isGroup, kidsOf, normalizeOrder } from '@forge/motion/core/groups';
import { layerWorld } from '@forge/motion/render/geometry';
import { S, isSel, layerById, selLayer } from '../state/app-state';
import { worldBox } from '../view/snap';

export function boxOfLayers(Ls) { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const L of Ls) { const b = worldBox(L); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); } return isFinite(x0) ? { x0, y0, x1, y1 } : { x0: 0, y0: 0, x1: P.w, y1: P.h }; }
/* wrap layers in a new group; `top` (optional) ends up first inside it */
export function groupLayers(Ls, opts: any = {}) {
  Ls = Ls.filter(Boolean); if (!Ls.length) return null;
  const ids = new Set(Ls.map(l => l.id)); Ls = Ls.filter(l => !ancestorsOf(l).some(a => ids.has(a.id)));
  const pid = opts.parent !== undefined ? opts.parent : (Ls.every(l => (l.parent || null) === (Ls[0].parent || null)) ? Ls[0].parent || null : null);
  const n = P.layers.filter(isGroup).length + 1, G = newLayer('null', { name: opts.name || 'Group ' + n, parent: pid });
  const b = boxOfLayers(Ls), c = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2], pw = pid ? layerWorld(layerById(pid), S.t) : new DOMMatrix(), q = pw.inverse().transformPoint(new DOMPoint(c[0], c[1]));
  G.props.anchor = { v: [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100] }; G.props.position = { v: [Math.round(q.x * 100) / 100, Math.round(q.y * 100) / 100] };
  const topIdx = opts.at != null ? opts.at : Math.min(...Ls.map(l => P.layers.indexOf(l)));
  P.layers.splice(topIdx, 0, G);
  const order = opts.order ? opts.order.filter(l => Ls.includes(l)) : [...Ls].sort((a, b) => P.layers.indexOf(a) - P.layers.indexOf(b));
  for (const L of order) setParent(L, G.id);
  // place children right after G in the chosen order
  for (const L of order) { P.layers.splice(P.layers.indexOf(L), 1); }
  let at = P.layers.indexOf(G) + 1; for (const L of order) P.layers.splice(at++, 0, L);
  normalizeOrder(); return G;
}
export function ungroupLayer(G) {
  if (!isGroup(G)) return false;
  const kids = kidsOf(G.id), at = P.layers.indexOf(G);
  for (const k of kids) setParent(k, G.parent || null);
  P.layers.splice(P.layers.indexOf(G), 1); void at;
  for (const l of P.layers) { if (l.matte === G.id) l.matte = null; }
  normalizeOrder(); return kids;
}
/* move layers to a new place in the tree: mode 'into' (top of a group), 'before' or 'after' a target */
export function moveLayersTo(Ls, target, mode) {
  Ls = Ls.filter(l => l !== target && !ancestorsOf(target).includes(l));
  const ids = new Set(Ls.map(l => l.id)); Ls = Ls.filter(l => !ancestorsOf(l).some(a => ids.has(a.id))); if (!Ls.length) return false;
  if (mode === 'into' && !isGroup(target)) { groupLayers([target, ...Ls], { order: [...Ls, target], parent: target.parent || null, at: P.layers.indexOf(target) }); return true; }
  const pid = mode === 'into' ? target.id : (target.parent || null);
  for (const L of Ls) if ((L.parent || null) !== pid) setParent(L, pid);
  // A group brings its layers along (left behind, they would pull it back up to where they are).
  const all = Ls.flatMap(L => [L, ...descendantsOf(L)]);
  for (const L of all) P.layers.splice(P.layers.indexOf(L), 1);
  let at;
  if (mode === 'into') at = P.layers.indexOf(target) + 1;
  else if (mode === 'before') at = P.layers.indexOf(target);
  else at = P.layers.indexOf(target) + 1 + descendantsOf(target).length;
  for (const L of all) P.layers.splice(at++, 0, L);
  normalizeOrder(); return true;
}
/* bring forward / send backward among siblings */
export function moveAmongSiblings(L, d) {
  const sib = kidsOf(L.parent || null), i = sib.indexOf(L), j = i + d; if (j < 0 || j >= sib.length) return false;
  return moveLayersTo([L], sib[j], d < 0 ? 'before' : 'after');
}
/* what a canvas click selects: the whole top group, unless you've already gone inside it (double-click) */
export function selectTarget(leaf) {
  if (!leaf) return null;
  const chain = [leaf, ...ancestorsOf(leaf)];
  for (const l of chain) if (isSel(l.id)) return l;
  const cur = selLayer(), ctxId = cur ? (cur.parent || null) : null;
  if (ctxId) { const c = chain.find(l => (l.parent || null) === ctxId); if (c) return c; }
  return chain[chain.length - 1];
}
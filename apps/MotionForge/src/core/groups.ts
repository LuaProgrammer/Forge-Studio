import { setParent } from './layer-ops';
import { evalProp } from './model/motion';
import { P, newLayer } from './model/project';
import { PD } from './model/schema';
import { clamp, deep } from './util';
import { _compG } from '../render/draw';
import { layerWorld } from '../render/geometry';
import { S, isSel, layerById, selLayer } from '../state/app-state';
import { worldBox } from '../view/snap';


/* ================= groups (folders) =================
   A group is a 'null' layer: it has a transform but draws nothing. Children point to it with L.parent.
   P.layers stays a flat list (index 0 = top) where every group is followed directly by its whole subtree. */
export const isGroup = L => !!L && L.type === 'null';
export function kidsOf(id, p = P) { return p.layers.filter(l => (l.parent || null) === (id || null)); }
export function descendantsOf(L, p = P) { const out: any[] = []; const walk = id => { for (const c of p.layers) if (c.parent === id) { out.push(c); walk(c.id); } }; walk(L.id); return out; }
export function ancestorsOf(L, p = P) { const out: any[] = []; let c = L, n = 0; while (c && c.parent && n++ < 64) { c = p.layers.find(l => l.id === c.parent); if (c) out.push(c); } return out; }
export function depthOf(L) { return ancestorsOf(L).length; }
/** Locked itself, or inside a locked group. */
export function effLocked(L) { if (L.locked) return true; for (const a of ancestorsOf(L)) if (a.locked) return true; return false; }
export function effVisible(L) { if (!L.visible) return false; for (const a of ancestorsOf(L)) if (!a.visible) return false; return true; }
/** Is time `t` inside the layer's life bar? (`out` is the first moment it is gone; unset: no limit.) */
export function alive(L, t) { const e = 0.25 / P.fps; return (L.in == null || t >= L.in - e) && (L.out == null || t < L.out - e); }
export function effAlive(L, t) { if (!alive(L, t)) return false; for (const a of ancestorsOf(L)) if (!alive(a, t)) return false; return true; }
export function groupOpacity(L, t) { let o = 1; for (const a of ancestorsOf(L)) { if (_compG.has(a.id)) break; o *= clamp(evalProp(a, 'opacity', t), 0, 100) / 100; } return o; }
/* rebuild the flat order from the tree, keeping siblings in their current relative order */
export function normalizeOrder(p = P) {
  const idx = new Map<string, number>(p.layers.map((l, i) => [l.id, i])), ids = new Set(p.layers.map(l => l.id));
  for (const l of p.layers) if (l.parent && (!ids.has(l.parent) || l.parent === l.id)) l.parent = null;
  const minIdx = new Map<string, number>(); const mi = L => { if (minIdx.has(L.id)) return minIdx.get(L.id); minIdx.set(L.id, idx.get(L.id)); let m = idx.get(L.id); for (const c of p.layers) if (c.parent === L.id) m = Math.min(m, mi(c)); minIdx.set(L.id, m); return m; };
  const out: any[] = [], seen = new Set<any>();
  const emit = (pid) => { const sib = p.layers.filter(l => (l.parent || null) === pid && !seen.has(l.id)).sort((a, b) => mi(a) - mi(b) || idx.get(a.id) - idx.get(b.id)); for (const s of sib) { seen.add(s.id); out.push(s); emit(s.id); } };
  emit(null);
  for (const l of p.layers) if (!seen.has(l.id)) { l.parent = null; out.push(l); }
  p.layers = out; return p;
}
/* old-style parenting to a visible layer becomes a group that carries that layer's transform */
export function groupify(p) {
  for (const L of [...p.layers]) {
    if (L.type === 'null') continue;
    const kids = p.layers.filter(l => l.parent === L.id); if (!kids.length) continue;
    const G = newLayer('null', { name: L.name + ' group', parent: L.parent || null });
    for (const n of ['anchor', 'position', 'rotation', 'skew', 'scale']) { G.props[n] = deep(L.props[n] || { v: deep(PD[n].def) }); }
    L.props.anchor = { v: [0, 0] }; L.props.position = { v: [0, 0] }; L.props.rotation = { v: 0 }; L.props.skew = { v: 0 }; L.props.scale = { v: [100, 100] };
    if (L.mods) { G.mods = {}; for (const n of ['anchor', 'position', 'rotation', 'skew', 'scale']) if (L.mods[n]) { G.mods[n] = L.mods[n]; delete L.mods[n]; } }
    L.parent = G.id; for (const k of kids) k.parent = G.id;
    p.layers.splice(p.layers.indexOf(L), 0, G);
  }
  return normalizeOrder(p);
}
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
/* layer + its subtree, for duplicate / copy */
export function withSubtree(Ls) { const out: any[] = [], seen = new Set<any>(); for (const L of Ls) for (const l of [L, ...descendantsOf(L)]) if (!seen.has(l.id)) { seen.add(l.id); out.push(l); } return out; }
/* what a canvas click selects: the whole top group, unless you've already gone inside it (double-click) */
export function selectTarget(leaf) {
  if (!leaf) return null;
  const chain = [leaf, ...ancestorsOf(leaf)];
  for (const l of chain) if (isSel(l.id)) return l;
  const cur = selLayer(), ctxId = cur ? (cur.parent || null) : null;
  if (ctxId) { const c = chain.find(l => (l.parent || null) === ctxId); if (c) return c; }
  return chain[chain.length - 1];
}
/* one level deeper towards `leaf`, starting from group G */
export function stepInto(G, leaf) { const chain = [leaf, ...ancestorsOf(leaf)]; return chain.find(l => l.parent === G.id) || null; }

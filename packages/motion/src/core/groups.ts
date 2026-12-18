import { evalProp } from './model/motion';
import { P, newLayer } from './model/project';
import { PD } from './model/schema';
import { clamp, deep } from './util';
import { _compG } from '../render/draw';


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
/* layer + its subtree, for duplicate / copy */
export function withSubtree(Ls) { const out: any[] = [], seen = new Set<any>(); for (const L of Ls) for (const l of [L, ...descendantsOf(L)]) if (!seen.has(l.id)) { seen.add(l.id); out.push(l); } return out; }
/* one level deeper towards `leaf`, starting from group G */
export function stepInto(G, leaf) { const chain = [leaf, ...ancestorsOf(leaf)]; return chain.find(l => l.parent === G.id) || null; }

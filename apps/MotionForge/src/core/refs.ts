// Copies of layers with ids of their own, whose references (group, mask, motion path, links) follow the copies.
import { deep, uid } from './util';

/** Fresh copies. `known`: is this layer id in the composition the copies go to? (Other references are dropped.) */
export function freshLayers(layers: any[], known: (id: string) => boolean = () => false): any[] {
  const map: Record<string, string> = {};
  const made = deep(layers).map((n) => { map[n.id] = uid('L'); n.id = map[n.id]; for (const k in n.props) n.props[k].k?.forEach((kf) => { kf.id = uid('k'); }); return n; });
  const to = (id) => map[id] || (id && known(id) ? id : null);
  for (const n of made) {
    n.parent = to(n.parent); n.matte = to(n.matte);
    if (n.follow?.path) { const p = to(n.follow.path); if (p) n.follow.path = p; else delete n.follow; }
    for (const e of n.pathFx || []) if (e.source && map[e.source]) e.source = map[e.source];
    if (n.pt?.layer) n.pt.layer = to(n.pt.layer);
    for (const k in n.links || {}) { const p = to(n.links[k].layer); if (p) n.links[k].layer = p; else delete n.links[k]; }
  }
  return made;
}
/** Move layers in time: keyframes, life bars, and what runs on the layer's own clock. */
export function shiftLayers(layers: any[], dt: number) {
  if (!dt) return;
  for (const L of layers) {
    if (L.in != null) L.in += dt;
    if (L.out != null) L.out += dt;
    L.shift = (L.shift || 0) + dt; if (Math.abs(L.shift) < 1e-9) delete L.shift;
    for (const n in L.props) L.props[n].k?.forEach((k) => { k.t += dt; });
  }
}

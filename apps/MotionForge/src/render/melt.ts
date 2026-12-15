// A group with the Metaball path effect (VectorForge's): the shapes inside it melt into one outline where they come close,
// at every frame, so moving them makes liquid drops join and part. It is painted with the group's bottom shape's fill and
// stroke; what is inside and isn't a shape (pictures, text…) is drawn over it as usual.
import { flatten } from '../core/geometry/path';
import { alive } from '../core/groups';
import { evalLayer } from '../core/model/interp';
import { P } from '../core/model/project';
import { engine } from '@forge/drawing/geometry/boolean';
import type { PathEffect } from '@forge/drawing/geometry/effects';
import { fitRing } from '@forge/drawing/geometry/fit';
import { metaballRings } from '@forge/drawing/geometry/metaball';
import { layerShape, layerWorld } from './geometry';
import { fromPathData, pathEffects } from './vf-fx';

/** The group's Metaball effect when it has one turned on. */
export const meltOf = (G: any): PathEffect | null => (G?.type === 'null' && G.pathFx?.find((e: PathEffect) => e.on && e.kind === 'metaball')) || null;

const memo = new Map<string, any[]>();
/** The group's blended outline in its own space, and the layer it is painted as; null when nothing in it has an area. */
export function meltedShape(G: any, t: number): { subs: any[]; like: any } | null {
  const e = meltOf(G); if (!e) return null;
  const inv = layerWorld(G, t).inverse(), bodies: { x: number; y: number }[][][] = []; let like: any = null;
  const walk = (id: string) => {
    for (const L of P.layers.filter((l) => l.parent === id)) {
      if (!L.visible || !alive(L, t)) continue;
      if (L.type === 'null') { walk(L.id); continue; }
      if (L.type !== 'shape' && L.type !== 'path') continue;
      const ev = evalLayer(L, t), m = inv.multiply(layerWorld(L, t, ev)), subs = (layerShape(L, ev) || []).filter((s) => s.c && s.p.length > 1); if (!subs.length) continue;
      const rings = flatten(subs).map((f) => f.pts.map(([x, y]) => ({ x: Math.round((m.a * x + m.c * y + m.e) * 100) / 100, y: Math.round((m.b * x + m.d * y + m.f) * 100) / 100 }))).filter((r) => r.length > 2);
      const body = engine().normalize(rings, L.fillRule === 'evenodd' ? 1 : 0); if (!body.length) continue;
      like = L; bodies.push(body);
    }
  };
  walk(G.id); if (!like) return null;
  const key = JSON.stringify([bodies, e.blend, e.quality, e.melt]);
  let subs = memo.get(key);
  if (!subs) {
    const rings = bodies.length > 1 ? metaballRings(bodies, e.blend ?? 20, e.quality ?? 'normal', e.melt ?? 'liquid') : bodies[0];
    subs = fromPathData(rings.filter((r) => r.length >= 3).map((r) => fitRing(engine().simplify(r, 0.05), true, 0.25)));
    if (memo.size > 48) memo.delete(memo.keys().next().value!);
    memo.set(key, subs);
  }
  // Effects listed under it (Bend, Roughen) work on the blended outline.
  const after = G.pathFx.slice(G.pathFx.indexOf(e) + 1).filter((x: PathEffect) => x.on);
  return { subs: after.length ? pathEffects(subs, after) : subs, like };
}

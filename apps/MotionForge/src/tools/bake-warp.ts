import { commit } from '../core/history';
import { evalLayer } from '@forge/motion/core/model/interp';
import { PD, layerPropNames } from '@forge/motion/core/model/schema';
import { deep } from '@forge/motion/core/util';
import { layerShape } from '@forge/motion/render/geometry';
import { warpOn } from '@forge/motion/render/warp';
import { S } from '../state/app-state';
import { toast } from '../ui/components/toast';
import { UI } from '../ui/ui';
import { View } from '../view/viewport';


export function bakeWarp(L) {
  if (!L || !warpOn(L, evalLayer(L, S.t))) return toast('Nothing to bake — warp the layer first');
  if (L.type !== 'shape' && L.type !== 'path') return toast('Baking works for shapes and paths. Use Text › Convert to shapes first for text.');
  const ev = evalLayer(L, S.t), subs = layerShape(L, ev);
  if (L.type === 'shape') { L.type = 'path'; L.kind = null; }
  L.props.path = { v: deep(subs) }; delete L.pathFx; L.warpOn = false; delete L.props.warp; for (const n of Object.keys(L.props)) if (!layerPropNames(L).includes(n)) delete L.props[n];
  for (const n of layerPropNames(L)) if (!L.props[n]) L.props[n] = { v: deep(PD[n].def) };
  commit('Bake warp'); UI.refreshAll(); View.request(); toast('Baked — the shape is now a plain path');
}

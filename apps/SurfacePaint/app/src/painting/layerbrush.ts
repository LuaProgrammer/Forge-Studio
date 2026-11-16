// Each paint layer keeps the material it is painted with (like a fill layer keeps its own): switching layers puts
// that layer's brush material back, and the one you leave remembers what it had. A new paint layer starts with the
// material in use. Decal layers have their decal's material instead (decal properties).
import { S, Layer, activeLayer, findLayer } from '../core/state';
import { bus } from '../util';

const own = (L: Layer | null | undefined) => !!L && L.type === 'paint' && !(L as any).decalLayer;
const copy = () => JSON.parse(JSON.stringify(S.ch));
let last: number | null = null;
/** The active paint layer's material as saved (the live one for the active layer). */
export function brushMaterialOf(L: Layer): any { return L.id === S.active ? copy() : (L as any).brushCh; }
function sync() {
  const id = S.active; if (id === last) return;
  const prev = last != null ? findLayer(last)?.L : null;
  if (own(prev)) (prev as any).brushCh = copy();
  last = id;
  const L = activeLayer(); if (!own(L)) return;
  const b = (L as any).brushCh;
  if (!b) { (L as any).brushCh = copy(); return; }
  for (const k of Object.keys(b)) if (k in S.ch) Object.assign((S.ch as any)[k], b[k]);
  bus.emit('brush'); bus.emit('brush-material');
}
export function initLayerBrush() {
  for (const ev of ['layers', 'layer-props', 'select']) bus.on(ev, sync);
  bus.on('project', () => { last = null; sync(); });
}

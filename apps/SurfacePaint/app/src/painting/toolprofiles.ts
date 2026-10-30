// Each tool family keeps its own brush settings and brush material: the Path tool's colour, height, size and spacing
// never change the Brush tool's, and the other way round. The live values stay in S.brush / S.ch (everything reads
// them); switching family stores them and brings the other family's back.
import { S, ToolId } from '../core/state';
import { bus } from '../util';

type Family = 'paint' | 'path';
const familyOf = (t: ToolId): Family => (t === 'path' ? 'path' : 'paint');
const stored: Partial<Record<Family, { brush: any; ch: any }>> = {};
let current: Family = familyOf(S.tool);

const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/** Make the live brush settings those of this family (the first time, it starts from the current ones). */
export function useFamily(f: Family) {
  if (f === current) return;
  const alpha = S.brush.alpha;
  stored[current] = { brush: { ...copy({ ...S.brush, alpha: null }), alpha }, ch: copy(S.ch) };
  const s = stored[f];
  if (s) { Object.assign(S.brush, copy({ ...s.brush, alpha: null }), { alpha: s.brush.alpha }); S.ch = copy(s.ch); }
  current = f;
  bus.emit('brush'); bus.emit('brush-material');
}
export const useToolProfile = (t: ToolId) => useFamily(familyOf(t));

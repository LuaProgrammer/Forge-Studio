// The transform box drawn over the views (path transform box, UV Editing's selection box): one look everywhere, the
// same as the decal frame's: a thin frame, round handles on the corners (scale) and smaller white ones on the sides
// (stretch). Rotation happens just outside a corner (ui/rotbadge.ts). Returns SVG markup for a full-window <svg>.
import { PREFS } from '../core/prefs';

export interface BoxPt { x: number; y: number }
/**
 * `quad`: the four corners in order around the box; `sides`: the four side handles (optional). Each handle gets
 * `data-h` = its id from `ids` (corners first, then sides) so hit tests can read it back from the DOM.
 */
export function boxDraggerSvg(quad: BoxPt[], o: { sides?: BoxPt[]; ids?: string[]; color?: string } = {}): string {
  const col = o.color || PREFS.decalColor || '#ffb547';
  const pts = quad.map((p) => `${p.x},${p.y}`).join(' ');
  let out = `<polygon points="${pts}" class="bxd-frame" style="stroke:${col}"/>`;
  quad.forEach((p, i) => { out += `<circle cx="${p.x}" cy="${p.y}" r="5" class="bxd-c" style="fill:${col}"${o.ids ? ` data-h="${o.ids[i]}"` : ''}/>`; });
  (o.sides || []).forEach((p, i) => { out += `<circle cx="${p.x}" cy="${p.y}" r="3.6" class="bxd-e"${o.ids ? ` data-h="${o.ids[4 + i]}"` : ''}/>`; });
  return out;
}

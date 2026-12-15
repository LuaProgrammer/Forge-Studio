// Inkscape's Object › Arrange: put the selected objects on a grid (rows × columns, gaps, alignment in each cell) or on a
// circle / ellipse (center, radius, angles, optionally turned to follow it). Pure layout maths + store moves.
import type { Store } from '@forge/drawing/model/store';
import { selectionBounds, worldBounds } from '@forge/drawing/geometry/compute';
import { byPaintOrder, topLevelSelection, translateWorld } from '@forge/drawing/commands';
import { multiply, rotate, translate, type Rect } from '@forge/drawing/math/matrix';

export interface GridArrange { rows: number; cols: number; gapX: number; gapY: number; alignX: 0 | 0.5 | 1; alignY: 0 | 0.5 | 1; equalSize: boolean; byRows: boolean }
export interface CircleArrange { cx?: number; cy?: number; rx: number; ry: number; start: number; end: number; rotate: boolean }

const items = (s: Store) => byPaintOrder(s, topLevelSelection(s)).map((id) => ({ id, b: worldBounds(s, id) })).filter((x): x is { id: string; b: Rect } => !!x.b);

/** Grid: objects keep the selection's paint order, filled row by row (or column by column) from the top left. */
export function arrangeGrid(s: Store, o: GridArrange, commit = true) {
  const list = items(s);
  if (list.length < 2) return;
  const all = selectionBounds(s, list.map((x) => x.id))!;
  const n = list.length, cols = Math.max(1, Math.min(o.cols, n)), rows = Math.max(1, Math.ceil(n / cols));
  const cell = (i: number) => (o.byRows ? { r: Math.floor(i / cols), c: i % cols } : { r: i % rows, c: Math.floor(i / rows) });
  const colW = Array(cols).fill(0), rowH = Array(rows).fill(0);
  list.forEach((x, i) => { const { r, c } = cell(i); colW[c] = Math.max(colW[c], x.b.w); rowH[r] = Math.max(rowH[r], x.b.h); });
  if (o.equalSize) { const w = Math.max(...colW), hh = Math.max(...rowH); colW.fill(w); rowH.fill(hh); }
  const x0 = [all.x], y0 = [all.y];
  for (let c = 1; c < cols; c++) x0[c] = x0[c - 1] + colW[c - 1] + o.gapX;
  for (let r = 1; r < rows; r++) y0[r] = y0[r - 1] + rowH[r - 1] + o.gapY;
  list.forEach((x, i) => {
    const { r, c } = cell(i);
    const tx = x0[c] + (colW[c] - x.b.w) * o.alignX, ty = y0[r] + (rowH[r] - x.b.h) * o.alignY;
    translateWorld(s, x.id, tx - x.b.x, ty - x.b.y);
  });
  s.emit('change');
  if (commit) s.commit('Arrange in grid');
}

/** Circle / ellipse: centers spread evenly from `start` to `end` degrees (a full circle leaves no double at the end). */
export function arrangeCircle(s: Store, o: CircleArrange, commit = true) {
  const list = items(s);
  if (list.length < 2) return;
  const all = selectionBounds(s, list.map((x) => x.id))!;
  const cx = o.cx ?? all.x + all.w / 2, cy = o.cy ?? all.y + all.h / 2;
  const span = o.end - o.start, full = Math.abs(Math.abs(span) - 360) < 1e-6;
  const step = span / (full ? list.length : Math.max(1, list.length - 1));
  list.forEach((x, i) => {
    const a = ((o.start + step * i) * Math.PI) / 180;
    const px = cx + o.rx * Math.cos(a), py = cy + o.ry * Math.sin(a);
    const c = { x: x.b.x + x.b.w / 2, y: x.b.y + x.b.h / 2 };
    if (o.rotate) {
      // Turn it to face along the circle, about its own center, then move it.
      const deg = (Math.atan2(o.ry * Math.cos(a), -o.rx * Math.sin(a)) * 180) / Math.PI; // the tangent: tops face outward
      const M = multiply(translate(px, py), multiply(rotate(deg), translate(-c.x, -c.y)));
      s.setWorldMatrix(x.id, multiply(M, s.worldMatrix(x.id)));
    } else translateWorld(s, x.id, px - c.x, py - c.y);
  });
  s.emit('change');
  if (commit) s.commit('Arrange on circle');
}

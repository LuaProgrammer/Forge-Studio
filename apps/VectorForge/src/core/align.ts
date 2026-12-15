// Align & Distribute (Inkscape's dialog): one set of settings used everywhere (the Align section, the menu commands
// and any task-bar buttons). Relative to: last / first selected, biggest / smallest object, page, drawing or the
// selection area; "as group" moves the selection as one block. Also distribute by edges, centers or gaps, exchange
// positions, randomize and remove overlaps.
import type { Store } from '@forge/drawing/model/store';
import type { Rect } from '@forge/drawing/math/matrix';
import { selectionBounds, worldBounds } from '@forge/drawing/geometry/compute';
import { topLevelSelection, translateWorld } from '@forge/drawing/commands';

export type AlignTo = 'last' | 'first' | 'biggest' | 'smallest' | 'page' | 'drawing' | 'selection';
export const ALIGN_TO: [AlignTo, string][] = [['last', 'Last selected'], ['first', 'First selected'], ['biggest', 'Biggest object'], ['smallest', 'Smallest object'], ['page', 'Page'], ['drawing', 'Drawing'], ['selection', 'Selection area']];
export interface AlignSettings { to: AlignTo; asGroup: boolean; gap: number }
export const ALIGN_DEFAULTS: AlignSettings = { to: 'selection', asGroup: false, gap: 10 };

/** Edges: `left` lines up left edges; `leftOut` puts the objects' right edges on the anchor's left edge (Inkscape). */
export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom' | 'leftOut' | 'rightOut' | 'topOut' | 'bottomOut';

/** The selection in the order it was picked (store.selection keeps that order). */
const picked = (s: Store) => { const top = new Set(topLevelSelection(s)); return s.selection.filter((id) => top.has(id)); };
const area = (b: Rect) => b.w * b.h;

/** What the objects line up against, and which object (if any) stays put. */
function anchorOf(s: Store, ids: string[], to: AlignTo): { r: Rect; keep: string | null } | null {
  // One object (relative to other objects): use the page, like Illustrator.
  if (ids.length === 1 && to !== 'drawing') return { r: { x: 0, y: 0, w: s.doc.width, h: s.doc.height }, keep: null };
  const bs = ids.map((id) => ({ id, b: worldBounds(s, id) })).filter((x): x is { id: string; b: Rect } => !!x.b);
  if (!bs.length) return null;
  switch (to) {
    case 'last': return { r: bs[bs.length - 1].b, keep: bs[bs.length - 1].id };
    case 'first': return { r: bs[0].b, keep: bs[0].id };
    case 'biggest': { const x = bs.reduce((a, c) => (area(c.b) > area(a.b) ? c : a)); return { r: x.b, keep: x.id }; }
    case 'smallest': { const x = bs.reduce((a, c) => (area(c.b) < area(a.b) ? c : a)); return { r: x.b, keep: x.id }; }
    case 'page': return { r: { x: 0, y: 0, w: s.doc.width, h: s.doc.height }, keep: null };
    case 'drawing': { const all = s.doc.root.flatMap((id) => (s.get(id)?.type === 'layer' ? (s.get(id) as { children: string[] }).children : [id])); const r = selectionBounds(s, all); return r ? { r, keep: null } : null; }
    default: return { r: selectionBounds(s, ids)!, keep: null };
  }
}

function delta(mode: AlignMode, t: Rect, b: Rect): [number, number] {
  switch (mode) {
    case 'left': return [t.x - b.x, 0];
    case 'hcenter': return [t.x + t.w / 2 - (b.x + b.w / 2), 0];
    case 'right': return [t.x + t.w - (b.x + b.w), 0];
    case 'leftOut': return [t.x - (b.x + b.w), 0];
    case 'rightOut': return [t.x + t.w - b.x, 0];
    case 'top': return [0, t.y - b.y];
    case 'vcenter': return [0, t.y + t.h / 2 - (b.y + b.h / 2)];
    case 'bottom': return [0, t.y + t.h - (b.y + b.h)];
    case 'topOut': return [0, t.y - (b.y + b.h)];
    case 'bottomOut': return [0, t.y + t.h - b.y];
  }
}

export function alignSelection(s: Store, mode: AlignMode, o: AlignSettings) {
  const ids = picked(s);
  if (!ids.length) return;
  const a = anchorOf(s, ids, o.to);
  if (!a) return;
  if (o.asGroup) {
    // The whole selection moves as one block (the anchor object, if any, is left out of it).
    const move = ids.filter((id) => id !== a.keep);
    const b = selectionBounds(s, move);
    if (!b) return;
    const [dx, dy] = delta(mode, a.r, b);
    for (const id of move) translateWorld(s, id, dx, dy);
  } else for (const id of ids) {
    if (id === a.keep) continue;
    const b = worldBounds(s, id);
    if (!b) continue;
    const [dx, dy] = delta(mode, a.r, b);
    translateWorld(s, id, dx, dy);
  }
  s.emit('change');
  s.commit('Align');
}

export type DistMode = 'left' | 'hcenter' | 'right' | 'hgap' | 'top' | 'vcenter' | 'bottom' | 'vgap';
/** Even spacing between the outermost objects (by edge or center), or a fixed gap (o.gap, from the first one). */
export function distributeSelection(s: Store, mode: DistMode, o: AlignSettings, fixedGap = false) {
  const ids = picked(s);
  const x = mode === 'left' || mode === 'hcenter' || mode === 'right' || mode === 'hgap';
  const items = ids.map((id) => ({ id, b: worldBounds(s, id)! })).filter((i) => i.b).sort((a, b) => (x ? a.b.x - b.b.x : a.b.y - b.b.y));
  const gapMode = mode === 'hgap' || mode === 'vgap';
  if (items.length < (gapMode && fixedGap ? 2 : 3)) return;
  const lo = (b: Rect) => (x ? b.x : b.y), size = (b: Rect) => (x ? b.w : b.h);
  if (gapMode) {
    const first = items[0].b, last = items[items.length - 1].b;
    const total = items.reduce((acc, i) => acc + size(i.b), 0);
    const gap = fixedGap ? o.gap : (lo(last) + size(last) - lo(first) - total) / (items.length - 1);
    let cur = lo(first);
    for (const it of items) { const d = cur - lo(it.b); translateWorld(s, it.id, x ? d : 0, x ? 0 : d); cur += size(it.b) + gap; }
  } else {
    const k = mode === 'left' || mode === 'top' ? 0 : mode === 'hcenter' || mode === 'vcenter' ? 0.5 : 1;
    const pos = (b: Rect) => lo(b) + size(b) * k;
    const a = pos(items[0].b), z = pos(items[items.length - 1].b);
    items.forEach((it, i) => { const d = a + ((z - a) * i) / (items.length - 1) - pos(it.b); translateWorld(s, it.id, x ? d : 0, x ? 0 : d); });
  }
  s.emit('change');
  s.commit('Distribute');
}

/** Exchange positions (Inkscape): each object moves to the next one's place, in the order they were selected. */
export function exchangePositions(s: Store) {
  const ids = picked(s);
  if (ids.length < 2) return;
  const cs = ids.map((id) => { const b = worldBounds(s, id)!; return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; });
  ids.forEach((id, i) => { const to = cs[(i + 1) % ids.length], from = cs[i]; translateWorld(s, id, to.x - from.x, to.y - from.y); });
  s.emit('change');
  s.commit('Exchange positions');
}

/** Randomize centers within the selection's area. */
export function randomizePositions(s: Store) {
  const ids = picked(s);
  const all = selectionBounds(s, ids);
  if (!all || ids.length < 2) return;
  for (const id of ids) {
    const b = worldBounds(s, id)!;
    const nx = all.x + b.w / 2 + Math.random() * Math.max(0, all.w - b.w), ny = all.y + b.h / 2 + Math.random() * Math.max(0, all.h - b.h);
    translateWorld(s, id, nx - (b.x + b.w / 2), ny - (b.y + b.h / 2));
  }
  s.emit('change');
  s.commit('Randomize positions');
}

/** Remove overlaps: push overlapping boxes apart (keeping at least o.gap between them) along the smaller overlap. */
export function removeOverlaps(s: Store, o: AlignSettings) {
  const ids = picked(s);
  if (ids.length < 2) return;
  const bs = ids.map((id) => ({ id, b: { ...worldBounds(s, id)! }, dx: 0, dy: 0 }));
  const g = Math.max(0, o.gap);
  for (let pass = 0; pass < 60; pass++) {
    let moved = false;
    for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) {
      const A = bs[i].b, B = bs[j].b;
      const ox = Math.min(A.x + A.w, B.x + B.w) - Math.max(A.x, B.x) + g, oy = Math.min(A.y + A.h, B.y + B.h) - Math.max(A.y, B.y) + g;
      if (ox <= 0.01 || oy <= 0.01) continue;
      moved = true;
      const ax = A.x + A.w / 2, bx = B.x + B.w / 2, ay = A.y + A.h / 2, by = B.y + B.h / 2;
      if (ox < oy) { const d = (ox / 2) * (bx >= ax ? 1 : -1); A.x -= d; B.x += d; bs[i].dx -= d; bs[j].dx += d; }
      else { const d = (oy / 2) * (by >= ay ? 1 : -1); A.y -= d; B.y += d; bs[i].dy -= d; bs[j].dy += d; }
    }
    if (!moved) break;
  }
  for (const x of bs) if (x.dx || x.dy) translateWorld(s, x.id, x.dx, x.dy);
  s.emit('change');
  s.commit('Remove overlaps');
}

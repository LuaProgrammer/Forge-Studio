// The document's own patterns, like Inkscape's: Object › Pattern › Objects to Pattern turns the selection into a
// pattern (kept in the document and listed with the presets in a fill or stroke's Pattern mode) and puts a rectangle
// filled with it where the objects were. Pattern to Objects gives the objects back. From the pattern list each one
// can be updated from the selection, renamed or deleted; every paint made from it follows an update or a rename.
import type { Editor } from '../core/editor';
import { byPaintOrder, topLevelSelection, translateWorld } from '@forge/drawing/commands';
import { createNode, defaultStyle, uid } from '@forge/drawing/model/factory';
import type { DocPattern, Paint, PatternPaint, Style, VNode } from '@forge/drawing/model/types';
import type { Store } from '@forge/drawing/model/store';
import { svgPattern } from '@forge/drawing/paint/patterns';
import { captureNodes, placeNodes } from '@forge/drawing/placement';
import { visualSelectionBounds } from '../core/geometry/visualbounds';
import { localBounds } from '@forge/drawing/geometry/compute';
import { apply } from '@forge/drawing/math/matrix';
import { exportSVG } from '@forge/drawing/io/svg-export';

export const docPatterns = (s: Store): DocPattern[] => s.doc.patterns ?? [];

/** A paint from one of the document's patterns (keeping the tile settings of `base`). */
export function docPatternPaint(e: DocPattern, base?: Partial<PatternPaint>): PatternPaint {
  const p = svgPattern(e.svg, e.name, base)!;
  return { ...p, ref: e.id };
}

/** The tile of some objects: their SVG cut to what they paint (strokes included), and where that is. */
function tileOf(s: Store, ids: string[]) {
  const b = visualSelectionBounds(s, ids);
  if (!b || !(b.w > 0 && b.h > 0)) return null;
  const svg = exportSVG(s, { ids: byPaintOrder(s, ids), inkscape: false, bounds: b });
  return { svg: svg.replace(/^<\?xml[^>]*>\s*/, ''), b, src: captureNodes(s, ids) };
}

/** Every paint in the document, changed by `f` (returning a new paint, or undefined to leave it). */
function mapPaints(s: Store, f: (p: Paint) => Paint | undefined) {
  for (const n of Object.values(s.doc.nodes)) {
    const st = n.style;
    if (!st) continue;
    let patch: Partial<Style> | null = null;
    const one = (p: Paint) => f(p);
    const nf = one(st.fill), ns = one(st.stroke);
    if (nf) (patch ??= {}).fill = nf;
    if (ns) (patch ??= {}).stroke = ns as Style['stroke'];
    if (st.fills?.some((x) => f(x.paint))) (patch ??= {}).fills = st.fills.map((x) => ({ ...x, paint: f(x.paint) ?? x.paint }));
    if (st.strokes?.some((x) => f(x.paint))) (patch ??= {}).strokes = st.strokes.map((x) => ({ ...x, paint: (f(x.paint) ?? x.paint) as typeof x.paint }));
    if (patch) s.update(n.id, { style: patch } as Partial<VNode>, true);
  }
}

/** Object › Pattern › Objects to Pattern (Inkscape Alt+I). Returns the new pattern, or null with nothing to make one of. */
export function objectsToPattern(ed: Editor): DocPattern | null {
  const s = ed.store, ids = topLevelSelection(s).filter((id) => !s.isLocked(id));
  if (!ids.length) return null;
  const t = tileOf(s, ids);
  if (!t) return null;
  const n = docPatterns(s).length + 1;
  const name = ids.length === 1 ? s.get(ids[0])!.name : `Pattern ${n}`;
  const e: DocPattern = { id: uid('pat'), name: docPatterns(s).some((x) => x.name === name) ? `${name} ${n}` : name, svg: t.svg, w: t.b.w, h: t.b.h, src: t.src };
  s.doc.patterns = [...docPatterns(s), e];
  // A rectangle filled with it where the objects were (in the place of the topmost one), lining up exactly.
  const order = byPaintOrder(s, ids), top = order[order.length - 1], parent = s.get(top)!.parent;
  const list = parent ? (s.get(parent) as { children: string[] }).children : s.doc.root;
  const rect = createNode({ type: 'rect', w: t.b.w, h: t.b.h, name: e.name, style: defaultStyle({ fill: { ...docPatternPaint(e), align: 0 }, stroke: { type: 'none' } as Style['stroke'], strokeWidth: 0 }) });
  s.insert(rect, parent, list.indexOf(top) + 1);
  s.setWorldMatrix(rect.id, [1, 0, 0, 1, t.b.x, t.b.y]);
  for (const id of ids) s.remove(id);
  s.setSelection([rect.id]);
  s.emit('structure'); s.emit('change');
  s.commit('Objects to Pattern');
  return e;
}

/** The selected objects' document pattern (the first one found in their fills and strokes). */
function patternIn(s: Store, id: string): { e: DocPattern; p: PatternPaint } | null {
  const st = s.get(id)?.style;
  if (!st) return null;
  for (const p of [st.fill, st.stroke, ...(st.fills ?? []).map((x) => x.paint), ...(st.strokes ?? []).map((x) => x.paint)]) {
    if (p.type !== 'pattern') continue;
    const e = p.ref ? docPatterns(s).find((x) => x.id === p.ref) : undefined;
    if (e?.src) return { e, p };
  }
  return null;
}
export const canPatternToObjects = (s: Store) => topLevelSelection(s).some((id) => !!patternIn(s, id));

/** Object › Pattern › Pattern to Objects (Inkscape Shift+Alt+I): the pattern's objects, placed on its first tile. */
export function patternToObjects(ed: Editor): boolean {
  const s = ed.store, out: string[] = [];
  for (const id of topLevelSelection(s)) {
    const f = patternIn(s, id);
    if (!f) continue;
    const lb = localBounds(s, id);
    const placed = placeNodes(s, f.e.src!);
    const now = visualSelectionBounds(s, placed);
    if (lb && now) {
      // Onto the tile the object starts with (its top-left one, moved like the pattern is).
      const at = apply(s.worldMatrix(id), { x: lb.x + (f.p.dx ?? 0), y: lb.y + (f.p.dy ?? 0) });
      for (const pid of placed) translateWorld(s, pid, at.x - now.x, at.y - now.y);
    }
    out.push(...placed);
  }
  if (!out.length) return false;
  s.setSelection(out);
  s.emit('structure'); s.emit('change');
  s.commit('Pattern to Objects');
  return true;
}

/** Make the pattern the selected objects instead; every paint made from it changes too. */
export function updatePatternFromSelection(ed: Editor, pid: string): boolean {
  const s = ed.store, e = docPatterns(s).find((x) => x.id === pid);
  const ids = topLevelSelection(s).filter((id) => patternIn(s, id)?.e.id !== pid);
  if (!e || !ids.length) return false;
  const t = tileOf(s, ids);
  if (!t) return false;
  const ne: DocPattern = { ...e, svg: t.svg, w: t.b.w, h: t.b.h, src: t.src };
  s.doc.patterns = docPatterns(s).map((x) => (x.id === pid ? ne : x));
  mapPaints(s, (p) => (p.type === 'pattern' && p.ref === pid ? { ...p, svg: ne.svg, w: ne.w, h: ne.h } : undefined));
  s.emit('change');
  s.commit('Update pattern');
  return true;
}

export function renamePattern(s: Store, pid: string, name: string) {
  if (!name.trim()) return;
  s.doc.patterns = docPatterns(s).map((x) => (x.id === pid ? { ...x, name: name.trim() } : x));
  mapPaints(s, (p) => (p.type === 'pattern' && p.ref === pid ? { ...p, name: name.trim() } : undefined));
  s.emit('change');
  s.commit('Rename pattern');
}

/** Take it off the list: what's painted with it keeps its own copy of the tile. */
export function deletePattern(s: Store, pid: string) {
  s.doc.patterns = docPatterns(s).filter((x) => x.id !== pid);
  mapPaints(s, (p) => (p.type === 'pattern' && p.ref === pid ? { ...p, ref: undefined } : undefined));
  s.emit('change');
  s.commit('Delete pattern');
}

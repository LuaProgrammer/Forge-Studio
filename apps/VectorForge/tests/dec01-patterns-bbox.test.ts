// @vitest-environment happy-dom
// Dec 1: Objects to Pattern (the document's own patterns), the visual bounding box, and double-clicking one of several
// picked corners.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode, defaultStyle } from '@forge/drawing/model/factory';
import type { Editor } from '../src/core/editor';
import type { PatternPaint } from '@forge/drawing/model/types';
import { canPatternToObjects, deletePattern, objectsToPattern, patternToObjects, renamePattern, updatePatternFromSelection } from '../src/ui/docpatterns';
import { visualWorldBounds } from '../src/core/geometry/visualbounds';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { cornerDoubleClick, cornerPress, cornerRelease, cornerSel, wkey, type Widget } from '../src/core/tools/corner-widgets';

const solid = (color: string) => ({ type: 'solid' as const, color, alpha: 1 });
function doc() {
  const s = new Store();
  const a = createNode({ type: 'rect', name: 'A', w: 20, h: 10, style: defaultStyle({ fill: solid('#ff0000'), stroke: solid('#000000'), strokeWidth: 4 }) });
  a.transform = { ...a.transform, x: 100, y: 50 };
  const b = createNode({ type: 'rect', name: 'B', w: 10, h: 10, style: defaultStyle({ fill: solid('#00ff00'), stroke: { type: 'none' } as never }) });
  b.transform = { ...b.transform, x: 130, y: 50 };
  const p = s.insertionParent();
  s.insert(a, p); s.insert(b, p);
  s.commit('setup');
  return { s, a: a.id, b: b.id, ed: { store: s } as unknown as Editor };
}

describe('visual bounding box', () => {
  it('goes round the stroke, the geometric one round the outline', () => {
    const { s, a } = doc();
    expect(worldBounds(s, a)).toEqual({ x: 100, y: 50, w: 20, h: 10 });
    const v = visualWorldBounds(s, a)!;
    // Miter corners of a rectangle: half the stroke each side.
    expect(v.x).toBeCloseTo(98); expect(v.y).toBeCloseTo(48); expect(v.w).toBeCloseTo(24); expect(v.h).toBeCloseTo(14);
  });
  it('an open line with butt caps reaches sideways, not past its ends; round caps reach past them', () => {
    const s = new Store();
    const l = createNode({ type: 'path', d: [{ closed: false, nodes: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: 100, y: 0, ix: 100, iy: 0, ox: 100, oy: 0 }] }] as never, style: defaultStyle({ fill: { type: 'none' } as never, stroke: solid('#000'), strokeWidth: 10, lineCap: 'butt' }) });
    s.insert(l, s.insertionParent());
    const v = visualWorldBounds(s, l.id)!;
    expect(v.x).toBeCloseTo(0); expect(v.w).toBeCloseTo(100); expect(v.y).toBeCloseTo(-5); expect(v.h).toBeCloseTo(10);
    s.update(l.id, { style: { lineCap: 'round' } });
    const r = visualWorldBounds(s, l.id)!;
    expect(r.x).toBeCloseTo(-5); expect(r.w).toBeCloseTo(110);
  });
});

describe('Objects to Pattern', () => {
  it('turns the selection into a rectangle filled with a new document pattern, the stroke inside the tile', () => {
    const { s, a, b, ed } = doc();
    s.setSelection([a, b]);
    const e = objectsToPattern(ed)!;
    expect(e).toBeTruthy();
    expect(s.doc.patterns).toHaveLength(1);
    expect(s.get(a)).toBeUndefined(); expect(s.get(b)).toBeUndefined();
    const r = s.get(s.selection[0])!;
    expect(r.type).toBe('rect');
    const f = r.style.fill as PatternPaint;
    expect(f.type).toBe('pattern'); expect(f.ref).toBe(e.id);
    // From the stroke's outer edge (98, 48) to B's right side (140, 60).
    expect(e.w).toBeCloseTo(42); expect(e.h).toBeCloseTo(14);
    expect(worldBounds(s, r.id)!.x).toBeCloseTo(98);
    // Undo brings the objects back and takes the pattern off the list.
    s.undo();
    expect(s.get(a)).toBeTruthy(); expect(s.doc.patterns ?? []).toHaveLength(0);
  });
  it('Pattern to Objects puts the objects back where they were; rename, update and delete follow every paint', () => {
    const { s, a, b, ed } = doc();
    s.setSelection([a, b]);
    const e = objectsToPattern(ed)!;
    const rect = s.selection[0];
    expect(canPatternToObjects(s)).toBe(true);
    expect(patternToObjects(ed)).toBe(true);
    const back = s.selection;
    expect(back).toHaveLength(2);
    const xs = back.map((id) => worldBounds(s, id)!.x).sort((p, q) => p - q);
    expect(xs[0]).toBeCloseTo(100); expect(xs[1]).toBeCloseTo(130);
    renamePattern(s, e.id, 'Bricks');
    expect((s.get(rect)!.style.fill as PatternPaint).name).toBe('Bricks');
    // Update from just one of the objects: the tile changes everywhere it's used.
    s.setSelection([back[0]]);
    expect(updatePatternFromSelection(ed, e.id)).toBe(true);
    const w = (s.get(rect)!.style.fill as PatternPaint).w;
    expect(w).toBe(s.doc.patterns![0].w);
    expect(w).toBeLessThan(42);
    deletePattern(s, e.id);
    expect(s.doc.patterns).toHaveLength(0);
    expect((s.get(rect)!.style.fill as PatternPaint).ref).toBeUndefined();
    expect((s.get(rect)!.style.fill as PatternPaint).svg).toContain('<svg');
  });
});

describe('double-clicking one of several picked corners', () => {
  const w = (i: number) => ({ node: 'r', sub: -1, i }) as unknown as Widget;
  it('keeps them all for the Corners window', () => {
    const all = [w(0), w(1), w(2), w(3)];
    cornerSel.clear(); cornerSel.add(wkey(all[0])); cornerSel.add(wkey(all[2]));
    // First click of the double-click: a click on a picked corner narrows the pick to it…
    const d = cornerPress(all[2], all, false)!;
    cornerRelease(d);
    expect(cornerSel.size).toBe(1);
    // …the second brings the others back and edits them together.
    const t = cornerDoubleClick(all[2], all, [all[2]]);
    expect(t.map((x) => x.i).sort()).toEqual([0, 2]);
    expect(cornerSel.size).toBe(2);
  });
  it('a corner on its own still opens for itself', () => {
    const all = [w(0), w(1)];
    cornerSel.clear();
    const d = cornerPress(all[1], all, false)!;
    cornerRelease(d);
    expect(cornerDoubleClick(all[1], all, [all[1]]).map((x) => x.i)).toEqual([1]);
  });
});

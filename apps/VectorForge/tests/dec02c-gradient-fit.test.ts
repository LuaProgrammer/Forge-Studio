// Dec 2: a gradient given to a new object (the current fill, or a Shape Builder piece) is laid across that object,
// not left at the size of the box it was picked in.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { Editor } from '../src/core/editor';
import { refitStyle, refitPaint, DEFAULT_FIT_BOX } from '@forge/drawing/paint/refit';
import { localBounds } from '@forge/drawing/geometry/compute';
import type { Paint, Style } from '@forge/drawing/model/types';

const grad = (x2: number): Paint => ({ type: 'linear', x1: 0, y1: 50, x2, y2: 50, stops: [{ offset: 0, color: '#ff0000', alpha: 1 }, { offset: 1, color: '#0000ff', alpha: 1 }] });
const lin = (p: Paint) => p as Extract<Paint, { type: 'linear' }>;

describe('refit', () => {
  it('moves a gradient from one box to another', () => {
    const g = lin(refitPaint(grad(100), DEFAULT_FIT_BOX, { x: 0, y: 0, w: 400, h: 200 }));
    expect([g.x1, g.y1, g.x2, g.y2]).toEqual([0, 100, 400, 100]);
  });
  it('fits fill, stroke and the extra paints; leaves solid paints alone', () => {
    const st = { ...createNode({ type: 'rect', w: 1, h: 1 }).style, fill: grad(100), stroke: { type: 'solid', color: '#000000', alpha: 1 } as Paint, fills: [{ paint: grad(100) }] } as unknown as Style;
    const out = refitStyle(st, {}, { x: 0, y: 0, w: 300, h: 100 });
    expect(lin(out.fill).x2).toBe(300);
    expect(out.stroke).toBe(st.stroke);
    expect(lin(out.fills![0].paint).x2).toBe(300);
  });
});

describe('Editor.fitFresh', () => {
  it('fits a new shape made with a gradient to its size, as it grows and at commit', () => {
    const s = new Store(), layer = s.insertionParent();
    const r = createNode({ type: 'rect', w: 10, h: 10 });
    r.style = { ...r.style, fill: grad(100), fitBox: { fill: DEFAULT_FIT_BOX, stroke: DEFAULT_FIT_BOX } };
    s.insert(r, layer);
    const fit = (id: string) => Editor.prototype.fitFresh.call({ store: s } as unknown as Editor, id);
    expect(fit(r.id)).toBe(true);
    expect(lin(s.get(r.id)!.style.fill).x2).toBe(10);
    s.update(r.id, { w: 250, h: 80 } as never, true);
    fit(r.id);
    const g = lin(s.get(r.id)!.style.fill), b = localBounds(s, r.id)!;
    expect([g.x1, g.x2, g.y1]).toEqual([0, b.w, b.h / 2]);
    expect(b.w).toBe(250);
  });
  it('does nothing for an object whose gradient is its own', () => {
    const s = new Store(), layer = s.insertionParent();
    const r = createNode({ type: 'rect', w: 10, h: 10 });
    r.style = { ...r.style, fill: grad(100) };
    s.insert(r, layer);
    expect(Editor.prototype.fitFresh.call({ store: s } as unknown as Editor, r.id)).toBe(false);
    expect(lin(s.get(r.id)!.style.fill).x2).toBe(100);
  });
});

describe('Shape Builder pieces', () => {
  it('come out with the gradient fitted to the piece, not to the old box', async () => {
    const { ShapeBuilderTool } = await import('../src/core/tools/shape-builder');
    const s = new Store(), layer = s.insertionParent();
    const ids = [0, 50].map((x) => {
      const r = createNode({ type: 'rect', w: 100, h: 100 });
      r.transform = { ...r.transform, x, y: 0 } as never;
      r.style = { ...r.style, fill: grad(100) };
      s.insert(r, layer);
      return r.id;
    });
    s.setSelection(ids);
    const ed = { store: s, status() {}, requestRender() {}, sceneSkip: null, sceneOpacity: 1, currentStyle: { ...createNode({ type: 'rect', w: 1, h: 1 }).style, fill: grad(100) }, currentBoxes: { fill: DEFAULT_FIT_BOX, stroke: DEFAULT_FIT_BOX }, hooks: {}, setTool() {} } as unknown as Editor;
    const t = new ShapeBuilderTool(ed);
    t.opts.keepUntouched = true;
    t.activate();
    const i = t.pieceAt({ x: 75, y: 50 });
    t.pieces[i] = { ...t.pieces[i], merged: true };
    (t as unknown as { undoStack: unknown[] }).undoStack.push([]);
    t.apply();
    const paths = Object.values(s.doc.nodes).filter((n) => n.type === 'path');
    expect(paths.length).toBe(3);
    for (const n of paths) {
      expect(n.style.fitBox).toBeTruthy();
      Editor.prototype.fitFresh.call({ store: s } as unknown as Editor, n.id);
      const b = localBounds(s, n.id)!, g = lin(n.style.fill);
      expect(g.x2 - g.x1).toBeCloseTo(b.w, 4);
    }
  });
});

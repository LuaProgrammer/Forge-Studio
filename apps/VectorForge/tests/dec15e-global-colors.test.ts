// Global colors: linked paints follow their global color (fills, strokes, gradient stops), tints, the link breaks
// when a paint is given another color, undo brings the old color back.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { Paint, RectNode } from '@forge/drawing/model/types';
import { linkedPaint, linkMatching, syncGlobal, tinted, unlinkGlobal, usersOf } from '../src/core/globalcolors';

const solid = (color: string): Paint => ({ type: 'solid', color, alpha: 1 });
function setup() {
  const s = new Store();
  s.doc.swatches = [{ id: 'g1', name: 'Brand', paint: solid('#3366ff'), global: true }];
  const a = createNode({ type: 'rect', w: 10, h: 10 }), b = createNode({ type: 'rect', w: 10, h: 10 }), c = createNode({ type: 'rect', w: 10, h: 10 });
  a.style = { ...a.style, fill: linkedPaint(s.doc.swatches[0]) };
  b.style = { ...b.style, fill: linkedPaint(s.doc.swatches[0], 0.5), stroke: solid('#3366FF') };
  c.style = { ...c.style, fill: { type: 'linear', x1: 0, y1: 0, x2: 1, y2: 0, stops: [{ offset: 0, color: '#3366ff', alpha: 1 }, { offset: 1, color: '#000000', alpha: 1 }] } };
  for (const n of [a, b, c]) s.insert(n, s.insertionParent());
  s.commit('setup');
  return { s, a: a.id, b: b.id, c: c.id };
}
const fill = (s: Store, id: string) => (s.get(id) as RectNode).style.fill as Extract<Paint, { type: 'solid' }>;

describe('global colors', () => {
  it('tints toward white', () => {
    expect(tinted('#3366ff', 1)).toBe('#3366ff');
    expect(tinted('#000000', 0.5)).toBe('#808080');
    expect(tinted('#3366ff', 0)).toBe('#ffffff');
  });
  it('links matching colors (stops too), follows changes, keeps tints, undoes', () => {
    const { s, a, b, c } = setup();
    expect(tinted('#3366ff', 0.5)).toBe(fill(s, b).color);
    expect(linkMatching(s, 'g1')).toBe(2); // b's stroke and c's first stop
    expect(usersOf(s, 'g1').sort()).toEqual([a, b, c].sort());
    s.commit('link');
    s.doc.swatches = [{ ...s.doc.swatches![0], paint: solid('#ff0000') }];
    expect(syncGlobal(s, 'g1')).toBe(3);
    s.commit('recolor');
    expect(fill(s, a).color).toBe('#ff0000');
    expect(fill(s, b).color).toBe('#ff8080');
    expect(((s.get(b) as RectNode).style.stroke as { color: string }).color).toBe('#ff0000');
    expect(((s.get(c) as RectNode).style.fill as { stops: { color: string }[] }).stops[0].color).toBe('#ff0000');
    s.undo();
    expect(fill(s, a).color).toBe('#3366ff');
  });
  it('a paint given another color stops following', () => {
    const { s, a } = setup();
    s.update(a, { style: { fill: { ...fill(s, a), color: '#00ff00' } } });
    expect(fill(s, a).ref).toBeUndefined();
    s.update(a, { style: { fill: linkedPaint(s.doc.swatches![0], 0.25) } });
    expect(fill(s, a).ref).toBe('g1');
    expect(unlinkGlobal(s, 'g1')).toBeGreaterThan(0);
    expect(fill(s, a).ref).toBeUndefined();
  });
});

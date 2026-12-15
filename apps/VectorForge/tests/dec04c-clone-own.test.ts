// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createDocument, createNode, defaultStyle, solid } from '@forge/drawing/model/factory';
import { Store } from '@forge/drawing/model/store';
import type { CloneNode, GroupNode, RectNode, VNode } from '@forge/drawing/model/types';
import { cloneSelection, unlinkClone } from '@forge/drawing/commands';
import { effectiveStyle, setCloneOwn, withCloneStyles, wrapperStyle } from '@forge/drawing/cloneown';
import { exportSVG } from '@forge/drawing/io/svg-export';

// Clones can exclude properties from the replication (Inkscape's Clone Original, per property).

function setup() {
  const s = new Store(createDocument());
  const r = createNode({ type: 'rect', w: 40, h: 30 }) as RectNode;
  r.style = defaultStyle({ fill: solid('#ff0000'), stroke: solid('#000000'), strokeWidth: 2 });
  s.insert(r, s.doc.root[0]);
  s.setSelection([r.id]);
  cloneSelection(s);
  const c = s.get(s.selection[0]) as CloneNode;
  return { s, r, c };
}
const fillOf = (st: { fill: { type: string; color?: string } }) => (st.fill as { color?: string }).color;

describe('clone property exclusion', () => {
  it('replicates everything by default and shows the original style', () => {
    const { s, r, c } = setup();
    expect(c.own).toBeUndefined();
    expect(fillOf(effectiveStyle(s, c.id))).toBe('#ff0000');
    s.update(r.id, { style: { fill: solid('#00ff00') } });
    expect(fillOf(effectiveStyle(s, c.id))).toBe('#00ff00');
  });

  it('keeps an excluded property as the clone\'s own, starting from what it showed', () => {
    const { s, r, c } = setup();
    setCloneOwn(s, c.id, 'fill', true);
    expect(c.own).toEqual(['fill']);
    expect(fillOf(c.style)).toBe('#ff0000');
    s.update(r.id, { style: { fill: solid('#00ff00'), strokeWidth: 5 } });
    const eff = effectiveStyle(s, c.id);
    expect(fillOf(eff)).toBe('#ff0000'); // own
    expect(eff.strokeWidth).toBe(5); // still replicated
  });

  it('editing a replicated property on a clone makes it the clone\'s own', () => {
    const { s, r, c } = setup();
    s.update(c.id, { style: { fill: solid('#0000ff') } });
    expect(c.own).toEqual(['fill']);
    expect(fillOf(effectiveStyle(s, c.id))).toBe('#0000ff');
    expect(fillOf(r.style)).toBe('#ff0000');
    // Writing back an unchanged value detaches nothing.
    s.update(c.id, { style: { strokeWidth: 2 } });
    expect(c.own).toEqual(['fill']);
  });

  it('draws the original with the clone\'s own values, then puts them back', () => {
    const { s, r, c } = setup();
    s.update(c.id, { style: { fill: solid('#0000ff'), opacity: 0.5 } });
    const seen = withCloneStyles(s, c, () => ({ fill: fillOf(s.get(r.id)!.style), op: s.get(r.id)!.style.opacity }));
    expect(seen).toEqual({ fill: '#0000ff', op: 0.5 });
    expect(fillOf(r.style)).toBe('#ff0000');
    expect(r.style.opacity).toBe(1);
    // The excluded opacity is drawn on the original, not again around the clone.
    expect(wrapperStyle(c).opacity).toBe(1);
  });

  it('reaches every shape of a cloned group', () => {
    const s = new Store(createDocument());
    const g = createNode({ type: 'group', name: 'G' }) as GroupNode;
    s.insert(g, s.doc.root[0]);
    const a = createNode({ type: 'rect', w: 10, h: 10 }) as VNode, b = createNode({ type: 'ellipse', w: 10, h: 10 }) as VNode;
    a.style = defaultStyle({ fill: solid('#111111') }); b.style = defaultStyle({ fill: solid('#222222') });
    s.insert(a, g.id); s.insert(b, g.id);
    s.setSelection([g.id]); cloneSelection(s);
    const c = s.get(s.selection[0]) as CloneNode;
    s.update(c.id, { style: { fill: solid('#abcdef') } });
    const fills = withCloneStyles(s, c, () => [a, b].map((n) => fillOf(s.get(n.id)!.style)));
    expect(fills).toEqual(['#abcdef', '#abcdef']);
  });

  it('replicating again drops the clone\'s own opacity', () => {
    const { s, c } = setup();
    s.update(c.id, { style: { opacity: 0.3 } });
    setCloneOwn(s, c.id, 'opacity', false);
    expect(c.own).toBeUndefined();
    expect(c.style.opacity).toBe(1);
  });

  it('unlinking keeps how the clone looked', () => {
    const { s, c } = setup();
    s.update(c.id, { style: { fill: solid('#0000ff') } });
    const id = unlinkClone(s, c.id)!;
    expect(fillOf(s.get(id)!.style)).toBe('#0000ff');
  });

  it('exports the clone\'s own values', () => {
    const { s, c } = setup();
    s.update(c.id, { style: { fill: solid('#0000ff') } });
    const svg = exportSVG(s, { inkscape: false });
    expect(svg).toMatch(/#0000ff/i);
    expect(svg).toMatch(/#ff0000/i);
    // Ids stay unique.
    const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { shapeTextLayout } from '@forge/drawing/geometry/textshape';
import { textGlyphs } from '@forge/drawing/geometry/textglyphs';
import { worldBounds } from '@forge/drawing/geometry/compute';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { flowIntoShape, releaseFromShape } from '../src/core/textinshape';
import type { TextNode } from '@forge/drawing/model/types';

const LOREM = 'How to flow text inside a frame in an easy way just like with this cat image and some more words to fill it';
function setup(shape: 'rect' | 'ellipse' = 'rect') {
  const s = new Store(), L = s.doc.root[0];
  const r = createNode({ type: shape, w: 200, h: 120 }); r.transform.x = 50; r.transform.y = 40;
  const t = createNode({ type: 'text', text: LOREM }) as TextNode; t.fontSize = 16;
  s.insert(r, L); s.insert(t, L);
  s.setSelection([t.id, r.id]);
  flowIntoShape(s);
  return { s, r, t: s.get<TextNode>(t.id)! };
}

describe('text inside a shape', () => {
  it('flows into the shape: every line inside it, the text follows it', () => {
    const { s, r, t } = setup();
    expect(t.inShape?.ref).toBe(r.id);
    const lay = shapeTextLayout(s, t)!;
    expect(lay.spans.length).toBeGreaterThan(2);
    for (const sp of lay.spans) { expect(sp.x).toBeGreaterThanOrEqual(-0.01); expect(sp.x + sp.w).toBeLessThanOrEqual(200.01); }
    // The whole text shows, in order, wrapped only at spaces.
    expect(lay.spans.map((sp) => LOREM.slice(sp.a, sp.b).trim()).join(' ')).toBe(LOREM);
    const b0 = worldBounds(s, t.id)!;
    s.update(r.id, { transform: { ...r.transform, x: 150 } });
    const b1 = worldBounds(s, t.id)!;
    expect(b1.x - b0.x).toBeCloseTo(100, 3);
  });
  it('a narrower shape (an ellipse) gives shorter lines at the top; overflow is cut', () => {
    const { s, t } = setup('ellipse');
    const lay = shapeTextLayout(s, t)!;
    const mid = lay.spans.reduce((a, b) => (b.w > a.w ? b : a));
    expect(lay.spans[0].w).toBeLessThan(mid.w);
    s.update(t.id, { fontSize: 40 } as Partial<TextNode>);
    expect(shapeTextLayout(s, s.get<TextNode>(t.id)!)!.overflow).toBe(true);
  });
  it('padding keeps the lines off the edge; glyph runs and SVG export use the layout', () => {
    const { s, t } = setup();
    s.update(t.id, { inShape: { ...t.inShape!, padding: 20 } } as Partial<TextNode>);
    const t2 = s.get<TextNode>(t.id)!, lay = shapeTextLayout(s, t2)!;
    for (const sp of lay.spans) { expect(sp.x).toBeGreaterThanOrEqual(19.9); expect(sp.x + sp.w).toBeLessThanOrEqual(180.1); }
    expect(textGlyphs(s, t2).runs.length).toBe(lay.spans.length);
    const svg = exportSVG(s);
    expect(svg).toContain(`data-vf-shape="${t2.inShape!.ref}"`);
    expect((svg.match(/<tspan x=/g) ?? []).length).toBe(lay.spans.length);
  });
  it('flows into a group of shapes; release makes a text box', () => {
    const s = new Store(), L = s.doc.root[0];
    const g = createNode({ type: 'group' });
    const a = createNode({ type: 'rect', w: 100, h: 200 }), b = createNode({ type: 'rect', w: 100, h: 200 }); b.transform.x = 100;
    const t = createNode({ type: 'text', text: LOREM }) as TextNode;
    s.insert(g, L); s.insert(a, g.id); s.insert(b, g.id); s.insert(t, L);
    s.setSelection([t.id, g.id]);
    flowIntoShape(s);
    const lay = shapeTextLayout(s, s.get<TextNode>(t.id)!)!;
    expect(lay.region.w).toBeCloseTo(200, 0);
    expect(Math.max(...lay.spans.map((x) => x.w))).toBeGreaterThan(100);
    s.setSelection([t.id]);
    expect(releaseFromShape(s)).toBe(1);
    const r = s.get<TextNode>(t.id)!;
    expect(r.inShape).toBeUndefined();
    expect(r.boxWidth).toBeCloseTo(200, 0);
  });
});

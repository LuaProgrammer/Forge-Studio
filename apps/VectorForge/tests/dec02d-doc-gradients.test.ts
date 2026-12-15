// @vitest-environment happy-dom
// Dec 2: the gradient tab lists every gradient the document uses (Inkscape's gradient list) and lays the picked one
// across the object being edited.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { documentGradients, gradientInBox, gradientKey } from '../src/core/paint/docgradients';
import { localBounds } from '@forge/drawing/geometry/compute';
import type { Paint } from '@forge/drawing/model/types';
import { GradientBody } from '../src/ui/components/colorselector/gradient';
import type { PaintHost } from '../src/ui/components/painthost';
import type { Editor } from '../src/core/editor';

const two = (a: string, b: string, x2 = 100): Paint => ({ type: 'linear', x1: 0, y1: 25, x2, y2: 25, stops: [{ offset: 0, color: a, alpha: 1 }, { offset: 1, color: b, alpha: 1 }] });
const make = () => {
  const s = new Store(), layer = s.insertionParent();
  const add = (w: number, fill: Paint) => { const r = createNode({ type: 'rect', w, h: 50 }); r.style = { ...r.style, fill }; s.insert(r, layer); return r.id; };
  const a = add(100, two('#ff0000', '#0000ff')), b = add(300, two('#ff0000', '#0000ff', 300)), c = add(80, two('#00ff00', '#ffffff', 80));
  add(10, { type: 'solid', color: '#123456', alpha: 1 });
  return { s, a, b, c };
};

describe('documentGradients', () => {
  it('lists each gradient once, most used first, ignoring where it sits', () => {
    const { s } = make();
    const all = documentGradients(s.doc, (id) => localBounds(s, id));
    expect(all.length).toBe(2);
    expect(all[0].uses).toBe(2);
    expect(all[1].uses).toBe(1);
    expect(all[0].key).toBe(gradientKey(two('#ff0000', '#0000ff', 5)));
  });
  it('lays a picked gradient across another box', () => {
    const { s } = make();
    const g = documentGradients(s.doc, (id) => localBounds(s, id))[0];
    const p = gradientInBox(g, { x: 0, y: 0, w: 500, h: 200 }) as Extract<Paint, { type: 'linear' }>;
    expect([p.x1, p.x2, p.y1]).toEqual([0, 500, 100]);
  });
});

describe('the gradient tab', () => {
  it('has the document list, shows the current gradient as picked, and applies a pick', () => {
    const { s } = make();
    let cur: Paint = two('#00ff00', '#ffffff', 80);
    const ed = { store: s, gradStop: 0, gradLayer: 0, requestRender() {} } as unknown as Editor;
    const host: PaintHost = { label: 'Fill', ed, get: () => cur, set: (p) => { cur = p; }, bounds: () => ({ x: 0, y: 0, w: 400, h: 100 }) };
    const body = new GradientBody(host);
    const dd = body.el.querySelector('.cg-doc select') as HTMLSelectElement;
    expect(dd).toBeTruthy();
    const opts = Array.from(dd.options).filter((o) => !o.disabled);
    expect(opts.length).toBe(2);
    // The current gradient is the second one of the list (used once).
    expect(dd.value).toBe(opts[1].value);
    dd.value = opts[0].value;
    dd.dispatchEvent(new Event('change'));
    const p = cur as Extract<Paint, { type: 'linear' }>;
    expect(p.stops[0].color).toBe('#ff0000');
    expect(p.x2).toBe(400);
  });
});

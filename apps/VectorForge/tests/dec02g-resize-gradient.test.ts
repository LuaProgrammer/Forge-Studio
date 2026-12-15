// @vitest-environment happy-dom
// Dec 2: a gradient stretches with its object when the object is resized (width/height or folded scale).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { normalizeScale } from '@forge/drawing/commands';
import { resizeSelection } from '../src/ui/controlbar';
import type { Paint, RectNode } from '@forge/drawing/model/types';

const grad: Paint = { type: 'linear', x1: 0, y1: 25, x2: 100, y2: 25, stops: [{ offset: 0, color: '#f00', alpha: 1 }, { offset: 1, color: '#00f', alpha: 1 }] };
const make = () => {
  const s = new Store(), layer = s.insertionParent();
  const r = createNode({ type: 'rect', w: 100, h: 50 });
  r.style = { ...r.style, fill: grad };
  s.insert(r, layer);
  return { s, id: r.id };
};
const x2 = (s: Store, id: string) => (s.get<RectNode>(id)!.style.fill as Extract<Paint, { type: 'linear' }>).x2;

describe('resizing keeps the gradient across the object', () => {
  it('folded scale (selection-tool drag)', () => {
    const { s, id } = make();
    s.update(id, { transform: { scaleX: 3, scaleY: 1 } }, true);
    normalizeScale(s, id);
    expect(s.get<RectNode>(id)!.w).toBeCloseTo(300);
    expect(x2(s, id)).toBeCloseTo(300);
  });
  it('W field', () => {
    const { s, id } = make();
    resizeSelection(s, [id], 'w', 250, false);
    expect(x2(s, id)).toBeCloseTo(250);
  });
});

// @vitest-environment happy-dom
// Stroke to Path with everything the stroke is drawn with; extension-made groups pivot on their middle.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { strokeToPath } from '../src/core/pathfinder';
import { worldBounds } from '@forge/drawing/geometry/compute';

function rectWithStroke(extra: Record<string, unknown> = {}) {
  const s = new Store();
  const r = createNode({ type: 'rect', w: 200, h: 200 });
  r.style = { ...r.style, fill: { type: 'solid', color: '#ffffff', alpha: 1 }, stroke: { type: 'solid', color: '#000000', alpha: 1 }, strokeWidth: 20, ...extra };
  s.insert(r, s.insertionParent());
  s.setSelection([r.id]);
  return { s, r };
}
const stroke = (s: Store) => Object.values(s.doc.nodes).find((n) => n.name.startsWith('Stroke'))!;

describe('Stroke to Path bakes what the stroke is drawn with', () => {
  it('display inside', () => {
    const { s } = rectWithStroke({ strokeAlign: 'inside' });
    strokeToPath(s);
    const b = worldBounds(s, stroke(s).id)!;
    expect(b.x).toBeCloseTo(0, 0); expect(b.w).toBeCloseTo(200, 0);
  });
  it('its own Offset Path effect (an inward stroke to cut with)', () => {
    const { s } = rectWithStroke({ strokeAlign: 'inside', strokeFx: [{ id: 'f', kind: 'offset', on: true, distance: -12 }] });
    strokeToPath(s);
    const b = worldBounds(s, stroke(s).id)!;
    expect(b.x).toBeCloseTo(12, 0); expect(b.w).toBeCloseTo(176, 0);
    expect(Object.values(s.doc.nodes).find((n) => n.name === 'Fill')).toBeTruthy();
  });
  it('its Transform effect and the extra strokes', () => {
    const { s } = rectWithStroke({ strokeFx: [{ id: 'f', kind: 'transform', on: true, dx: 50, dy: 0, scale: 100, rotate: 0 }], strokes: [{ paint: { type: 'solid', color: '#ff0000', alpha: 1 }, width: 4 }] });
    strokeToPath(s);
    const all = Object.values(s.doc.nodes).filter((n) => n.name.startsWith('Stroke'));
    expect(all.length).toBe(2);
    const moved = worldBounds(s, all[0].id)!;
    expect(moved.x).toBeCloseTo(40, 0);
  });
});

import { centerNewPivots } from '@forge/drawing/commands';
describe('rotation centers of made objects', () => {
  it('a new group of shapes pivots on its middle', () => {
    const s = new Store();
    const a = createNode({ type: 'rect', w: 100, h: 100 }); a.transform = { ...a.transform, x: 300, y: 200 };
    s.insert(a, s.insertionParent());
    const g = createNode({ type: 'group', name: 'G' });
    s.insert(g, s.insertionParent()); s.move(a.id, g.id);
    centerNewPivots(s, s.newSinceCommit());
    const n = s.get(g.id)!;
    expect(n.transform.x + n.transform.pivotX).toBeCloseTo(350); expect(n.transform.y + n.transform.pivotY).toBeCloseTo(250);
    expect(worldBounds(s, a.id)!.x).toBeCloseTo(300);
  });
});

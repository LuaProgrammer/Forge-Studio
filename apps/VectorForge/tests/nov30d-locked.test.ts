// Nov 30 (d): locked layers take nothing new and give nothing up.
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import { addLayer } from '@forge/drawing/commands';

const setup = () => {
  const s = new Store();
  const a = s.insertionParent()!;          // Layer 1
  const b = addLayer(s);                    // Layer 2, active
  return { s, a, b };
};

describe('locked layers', () => {
  it('nothing is added to a locked active layer: it goes to the top unlocked layer, with a notice', () => {
    const { s, a, b } = setup();
    s.update(b, { locked: true } as never);
    const notes: string[] = [];
    s.on('notice', (m) => notes.push(String(m)));
    expect(s.targetLocked()).toBe(s.get(b)!.name);
    const p = s.insertionParent();
    expect(p).toBe(a);
    expect(s.activeLayer).toBe(a);
    expect(notes[0]).toMatch(/is locked/);
    const r = createNode({ type: 'rect', w: 10, h: 10 });
    s.insert(r, s.insertionParent());
    expect(s.get(r.id)!.parent).toBe(a);
    expect(s.childrenOf(b)).not.toContain(r.id);
  });
  it('when every layer is locked, a new layer takes it', () => {
    const { s, a, b } = setup();
    s.update(a, { locked: true } as never); s.update(b, { locked: true } as never);
    const p = s.insertionParent()!;
    expect(p).not.toBe(a); expect(p).not.toBe(b);
    expect(s.get(p)!.type).toBe('layer');
    expect(s.get(p)!.locked).toBeFalsy();
  });
  it('an unlocked active layer is used as before', () => {
    const { s, b } = setup();
    expect(s.targetLocked()).toBeNull();
    expect(s.insertionParent()).toBe(b);
  });
  it('objects can not be moved into or out of a locked layer, and are not selectable there', () => {
    const { s, a, b } = setup();
    const r = createNode({ type: 'rect', w: 10, h: 10 }), q = createNode({ type: 'rect', w: 10, h: 10 });
    s.insert(r, a); s.insert(q, b);
    s.update(b, { locked: true } as never);
    s.move(r.id, b);
    expect(s.get(r.id)!.parent).toBe(a);
    s.move(q.id, a);
    expect(s.get(q.id)!.parent).toBe(b);
    s.setSelection([q.id]);
    expect(s.selection).toEqual([]);
  });
});

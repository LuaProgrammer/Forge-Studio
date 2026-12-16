// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { createDocument, createNode, defaultStyle, solid } from '@forge/drawing/model/factory';
import { Store } from '@forge/drawing/model/store';
import type { RectNode } from '@forge/drawing/model/types';
import { bakeSelection, cloneSelection } from '@forge/drawing/commands';

// Object to Path on a clone unlinks it and leaves a plain path, still selected.
describe('Object to Path on a clone', () => {
  it('turns a clone of a rectangle into a plain, selected path', () => {
    const s = new Store(createDocument());
    const r = createNode({ type: 'rect', w: 40, h: 30 }) as RectNode;
    r.style = defaultStyle({ fill: solid('#ff0000') });
    s.insert(r, s.doc.root[0]);
    s.setSelection([r.id]);
    cloneSelection(s);
    const cloneId = s.selection[0];
    expect(s.get(cloneId)?.type).toBe('clone');
    bakeSelection(s);
    expect(s.get(cloneId)).toBeUndefined();
    expect(Object.values(s.doc.nodes).some((n) => n.type === 'clone')).toBe(false);
    expect(s.selection).toHaveLength(1);
    expect(s.get(s.selection[0])?.type).toBe('path');
    expect(s.get(r.id)?.type).toBe('rect'); // the original is untouched
  });
});

// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '../src/core/model/store';
import { addLayer, deleteLayers, deleteSelection, duplicateLayers, setLocked } from '../src/core/commands';
import { createNode } from '../src/core/model/factory';
import { LAYER_COLORS, normalizeLayers } from '../src/core/model/layers';

const withArt = () => {
  const s = new Store();
  const L = s.doc.root[0];
  const r = createNode({ type: 'rect' });
  s.insert(r, L);
  return { s, L, r: r.id };
};

describe('layers', () => {
  it('new layers sit at the top level with their own tag color', () => {
    const { s, L } = withArt();
    expect(s.get(L)!.tag).toBe(LAYER_COLORS[0]);
    const L2 = addLayer(s);
    expect(s.doc.root).toEqual([L, L2]);
    expect(s.get(L2)!.parent).toBeNull();
    expect(s.get(L2)!.tag).toBe(LAYER_COLORS[1]);
  });

  it('duplicates layers with their contents, right above the original', () => {
    const { s, L } = withArt();
    const [copy] = duplicateLayers(s, [L]);
    expect(s.doc.root).toEqual([L, copy]);
    expect(s.get(copy)!.name).toBe('Layer 1 copy');
    expect((s.get(copy) as { children: string[] }).children.length).toBe(1);
  });

  it('deletes layers, even the last one (layers are optional)', () => {
    const { s, L } = withArt();
    const L2 = addLayer(s);
    expect(deleteLayers(s, [L, L2])).toBe(2);
    expect(s.doc.root.length).toBe(0);
    expect(s.activeLayer).toBeNull();
    expect(s.insertionParent()).toBeNull();
  });

  it('the Delete key removes layers picked in the panel', () => {
    const { s, L } = withArt();
    const L2 = addLayer(s);
    s.setSelection([]);
    s.layerPicks.add(L2);
    deleteSelection(s);
    expect(s.doc.root).toEqual([L]);
  });

  it('nothing inside a locked layer can be selected', () => {
    const { s, L, r } = withArt();
    s.setSelection([r]);
    setLocked(s, [L], true);
    expect(s.selection).toEqual([]);
    s.setSelection([r]);
    expect(s.selection).toEqual([]);
    setLocked(s, [L], false);
    s.setSelection([r]);
    expect(s.selection).toEqual([r]);
  });

  it('turns nested layers into groups and drops tags from anything but layers', () => {
    const { s, L, r } = withArt();
    const doc = JSON.parse(JSON.stringify(s.doc));
    const sub = { ...doc.nodes[L], id: 'sub', parent: L, children: [], tag: '#f0f' };
    doc.nodes.sub = sub; doc.nodes[L].children.push('sub');
    doc.nodes[r].tag = '#0f0';
    delete doc.nodes[L].tag;
    expect(normalizeLayers(doc)).toBe(true);
    expect(doc.nodes.sub.type).toBe('group');
    expect(doc.nodes.sub.tag).toBeUndefined();
    expect(doc.nodes[r].tag).toBeUndefined();
    expect(doc.nodes[L].tag).toBeTruthy();
  });
});

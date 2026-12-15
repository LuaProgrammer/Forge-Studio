// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { addLayer, deleteLayers, deleteSelection, duplicate, duplicateLayers, duplicateSettings, setLocked } from '@forge/drawing/commands';
import { createNode } from '@forge/drawing/model/factory';
import { LAYER_COLORS, normalizeLayers } from '@forge/drawing/model/layers';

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

describe('duplicate placement (Preferences › Editing › Duplicates go)', () => {
  const setup = () => {
    const s = new Store();
    const L = s.doc.root[0];
    const [a, b, c] = ['A', 'B', 'C'].map((name) => { const n = createNode({ type: 'rect', w: 10, h: 10, name }); s.insert(n, L); return n.id; });
    return { s, L, a, b, c };
  };
  it('by default goes to the top of its layer, above everything', () => {
    const { s, L, a, c } = setup();
    duplicateSettings.place = 'top';
    s.setSelection([a]); duplicate(s);
    const kids = s.childrenOf(L);
    expect(kids[kids.length - 1]).toBe(s.selection[0]);
    expect(kids[kids.length - 2]).toBe(c);
  });
  it('right above the selection when asked', () => {
    const { s, L, a } = setup();
    duplicateSettings.place = 'above';
    s.setSelection([a]); duplicate(s);
    expect(s.childrenOf(L).indexOf(s.selection[0])).toBe(s.childrenOf(L).indexOf(a) + 1);
    duplicateSettings.place = 'top';
  });
});

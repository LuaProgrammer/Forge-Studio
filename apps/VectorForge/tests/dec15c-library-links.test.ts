// @vitest-environment happy-dom
// Linked Library copies (core/liblink.ts), library groups / order / files (io/library.ts).
import { describe, expect, it } from 'vitest';
import { Store } from '@forge/drawing/model/store';
import { createNode } from '@forge/drawing/model/factory';
import type { GroupNode, RectNode, VNode } from '@forge/drawing/model/types';
import { captureNodes, placeNodes } from '@forge/drawing/placement';
import { selectionBounds } from '@forge/drawing/geometry/compute';
import { captureForItem, linkedCopies, placeLinked, refreshItem, staleCopies, unlink } from '../src/core/liblink';
import { addGroup, addItem, groupsOf, importLibraryText, libraries, libraryFileText, removeGroup, reorderItem, updateItem } from '../src/io/library';
import { exportSVG } from '@forge/drawing/io/svg-export';
import { svgToDocument } from '../src/io/svg-import';

function rectDoc(w: number, h: number, color: string) {
  const s = new Store();
  const r = createNode({ type: 'rect', w, h });
  r.style = { ...r.style, fill: { type: 'solid', color, alpha: 1 } };
  r.transform = { ...r.transform, x: 500, y: 300 };
  s.insert(r, s.insertionParent());
  return { s, bundle: captureNodes(s, [r.id]) };
}
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe('linked library copies', () => {
  it('places a copy centered where it is dropped and refreshes it, keeping its move and turn', () => {
    const { bundle } = rectDoc(40, 20, '#ff0000');
    const s = new Store();
    const gid = placeLinked(s, { id: 'it1', name: 'Card', ver: 1, data: bundle }, { x: 100, y: 100 });
    const g = s.get(gid) as GroupNode;
    expect(g.libLink).toEqual({ item: 'it1', ver: 1, name: 'Card' });
    let bb = selectionBounds(s, [gid])!;
    near(bb.x + bb.w / 2, 100); near(bb.y + bb.h / 2, 100); near(bb.w, 40);
    // Moved and turned 90°: the new version (a wider, blue rectangle) comes in the same place and turn.
    s.update(gid, { transform: { ...g.transform, x: 200, rotation: 90 } });
    const { bundle: b2 } = rectDoc(60, 20, '#0000ff');
    expect(refreshItem(s, { id: 'it1', name: 'Card', ver: 2, data: b2 })).toBe(1);
    const g2 = s.get(gid) as GroupNode;
    expect(g2.libLink!.ver).toBe(2);
    expect(g2.children.length).toBe(1);
    expect((s.get(g2.children[0]) as RectNode).style.fill).toMatchObject({ color: '#0000ff' });
    bb = selectionBounds(s, [gid])!;
    near(bb.x + bb.w / 2, 200); near(bb.y + bb.h / 2, 100); near(bb.w, 20); near(bb.h, 60);
  });

  it('finds stale copies, captures a lone copy as its own objects, unlinks', () => {
    const { bundle } = rectDoc(10, 10, '#00ff00');
    const s = new Store();
    const a = placeLinked(s, { id: 'x', name: 'X', ver: 1, data: bundle }, { x: 0, y: 0 });
    placeLinked(s, { id: 'y', name: 'Y', ver: 3, data: bundle }, { x: 50, y: 0 });
    expect(linkedCopies(s).length).toBe(2);
    const stale = staleCopies(s, (id) => (id === 'x' ? { id, name: 'X', ver: 2, data: bundle } : { id, name: 'Y', ver: 3, data: bundle }));
    expect(stale.map((x) => x.id)).toEqual([a]);
    const cap = captureForItem(s, [a], 'x');
    expect(cap.nodes.length).toBe(1);
    expect(cap.nodes[0].type).toBe('rect');
    expect(unlink(s, [a])).toBe(1);
    expect(linkedCopies(s, 'x')).toEqual([]);
  });

  it('keeps the link through SVG', () => {
    const { bundle } = rectDoc(10, 10, '#00ff00');
    const s = new Store();
    placeLinked(s, { id: 'abc', name: 'Badge', ver: 4, data: bundle }, { x: 30, y: 30 });
    const svg = exportSVG(s);
    expect(svg).toContain('data-vf-lib="abc|4|Badge"');
    const doc = svgToDocument(svg);
    const g = Object.values(doc.nodes).find((n) => n.type === 'group' && n.libLink) as GroupNode | undefined;
    expect(g?.libLink).toEqual({ item: 'abc', ver: 4, name: 'Badge' });
  });
});

describe('library groups, order and files', () => {
  it('groups, reorders, versions and round-trips a library file', () => {
    const lib = libraries()[0].id;
    const data = { nodes: [], roots: [], assets: {} };
    const a = addItem(lib, { name: 'A', thumb: '', w: 1, h: 1, data, ver: 1 });
    const b = addItem(lib, { name: 'B', thumb: '', w: 1, h: 1, data, ver: 1 });
    const c = addItem(lib, { name: 'C', thumb: '', w: 1, h: 1, data, ver: 1 });
    const order = () => libraries()[0].items.map((x) => x.name).filter((n) => 'ABC'.includes(n)).join('');
    expect(order()).toBe('CBA');
    reorderItem(lib, a.id, c.id);
    expect(order()).toBe('ACB');
    addGroup(lib, 'Icons');
    reorderItem(lib, b.id, null, 'Icons');
    expect(b.group).toBe('Icons');
    expect(groupsOf(lib)).toContain('Icons');
    expect(updateItem(lib, a.id, { data })!.ver).toBe(2);
    expect(updateItem(lib, a.id, { name: 'A2' })!.ver).toBe(2);
    const text = libraryFileText(lib);
    const n0 = libraries().length;
    const copy = importLibraryText(text);
    expect(libraries().length).toBe(n0 + 1);
    expect(copy.name).not.toBe(libraries()[0].name);
    expect(copy.items.length).toBe(libraries()[0].items.length);
    expect(copy.groups).toContain('Icons');
    // Ids already here get new ones, so the copies are separate items.
    expect(copy.items.some((x) => x.id === a.id)).toBe(false);
    removeGroup(lib, 'Icons');
    expect(b.group).toBeUndefined();
    expect(() => importLibraryText('{"format":"nope"}')).toThrow();
  });
});

describe('clones in captured objects', () => {
  it('keep pointing at their copied original, carry an outside original along, reuse it in the same document', () => {
    const s = new Store();
    const L = s.insertionParent();
    const orig = createNode({ type: 'rect', w: 10, h: 10 });
    const g = createNode({ type: 'group' }) as GroupNode;
    s.insert(g, L);
    s.insert(orig, g.id);
    const c1 = createNode({ type: 'clone', ref: orig.id } as never) as VNode;
    s.insert(c1, g.id);
    const outside = createNode({ type: 'ellipse', w: 5, h: 5 });
    s.insert(outside, L);
    const c2 = createNode({ type: 'clone', ref: outside.id } as never) as VNode;
    s.insert(c2, L);
    const b = captureNodes(s, [g.id, c2.id]);
    expect(b.masters).toEqual([outside.id]);
    // Into another document: the group's clone points at the group's own copy; the outside original comes hidden.
    const t = new Store();
    placeNodes(t, b);
    const clones = Object.values(t.doc.nodes).filter((n) => n.type === 'clone') as { ref: string }[];
    expect(clones.length).toBe(2);
    for (const c of clones) expect(t.get(c.ref)).toBeTruthy();
    const master = Object.values(t.doc.nodes).find((n) => n.type === 'ellipse')!;
    expect(master.parent).toBeNull();
    expect(t.doc.root.includes(master.id)).toBe(false);
    // Back into the same document: no second hidden original, the clone points at the one there.
    const before = Object.keys(s.doc.nodes).length;
    placeNodes(s, b);
    const added = Object.values(s.doc.nodes).filter((n) => n.type === 'ellipse');
    expect(added.length).toBe(1);
    expect(Object.keys(s.doc.nodes).length - before).toBe(4);
  });
});

import { describe, expect, it } from 'vitest';
import { bundleToDocument, drawingOn, embedBundle, extractBundle, keepChanges, recolorBundle, same, stripBundle, type NodeBundle } from '@forge/drawing/exchange';
import { createDocument, createNode, defaultStyle, solid } from '@forge/drawing/model/factory';
import { Store } from '@forge/drawing/model/store';
import { captureNodes } from '@forge/drawing/placement';

const bundle = (): NodeBundle => {
  const s = new Store(createDocument()), n = createNode({ type: 'rect', name: 'Plate', style: defaultStyle({ fill: solid('#FF0000'), strokes: [{ paint: solid('#00ff00'), width: 3 }] }), data: { motionforge: { color: '#ff0000' } } });
  n.parent = s.doc.root[0]; n.transform.x = 20;
  s.doc.nodes[n.id] = n; s.childrenOf(s.doc.root[0]).push(n.id);
  return captureNodes(s, [n.id]);
};

describe('the suite’s drawing exchange', () => {
  it('carries the objects inside an SVG, and can take them out again', () => {
    const b = bundle(), svg = embedBundle('<svg><rect/></svg>', b);
    expect(extractBundle(svg)).toEqual(b);
    expect(stripBundle(svg)).toBe('<svg><rect/></svg>');
    expect(extractBundle('<svg/>')).toBeNull();
  });
  it('takes the clipboard text that carries objects', () => {
    const svg = embedBundle('<svg></svg>', bundle()), clip = (o: Record<string, string>) => ({ getData: (t: string) => o[t] ?? '' });
    expect(drawingOn(clip({ 'image/svg+xml': '<svg></svg>', 'text/plain': svg }))).toBe(svg);
    expect(drawingOn(clip({ 'text/plain': 'hello' }))).toBe('hello');
  });
  it('makes a document of its own, with the objects where they were', () => {
    const d = bundleToDocument(bundle()), n = d.nodes[d.root[0]];
    expect([n.name, n.parent, n.transform.x]).toEqual(['Plate', null, 20]);
  });
  it('swaps colors in paints, not in what an app keeps for itself', () => {
    const n = recolorBundle(bundle(), { '#ff0000': '#123456' }).nodes[0];
    expect(n.style.fill).toMatchObject({ color: '#123456' });
    expect(n.data).toEqual({ motionforge: { color: '#ff0000' } });
  });
  it('puts an original back with only what changed while it was away', () => {
    const original = { name: 'A', fill: { type: 'solid', color: '#111111', cmyk: [1, 2, 3, 4] }, x: 10.123, secret: { keys: [1, 2] } };
    const was = { name: 'A', fill: { type: 'solid', color: '#111111' }, x: 10.12 };
    expect(keepChanges(original, was, { ...was })).toEqual(original);
    expect(keepChanges(original, was, { name: 'B', fill: { type: 'solid', color: '#222222' }, x: 10.12 })).toEqual({ ...original, name: 'B', fill: { type: 'solid', color: '#222222', cmyk: [1, 2, 3, 4] } });
    expect(same({ a: 1, b: undefined }, { a: 1.005 })).toBe(true);
    expect(same({ a: 1 }, { a: 1.1 })).toBe(false);
  });
  it('only reads a document opened as it is', () => {
    const d = createDocument(), g = createNode({ type: 'group', tag: '#ff9f43' });
    d.nodes[g.id] = g; d.root.push(g.id);
    expect(new Store(d, true).doc.nodes[g.id].tag).toBe('#ff9f43');
    expect(new Store(d).doc.nodes[g.id].tag).toBeUndefined();
  });
});
